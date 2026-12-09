import { authPluginGate } from '../main/auth-state.ts';
import { pageWin } from '../main/page-window.ts';
import { getLoadedRuntimeApi, installLightweightHooks } from '../main/runtime-hooks.ts';
import { inPagePluginUi } from '../main/settings-ui.ts';
import {
  getPublicSettingsSnapshot,
  notifySettingsListeners,
  registerLocalRpcExecutor,
  setIsGmUserScriptEnvironment,
  setRuntimeLoadProgress,
  updatePluginSettings,
} from '../shared/bridge-core.ts';
import {
  BRIDGE_CHANNEL,
  type LlmStreamRequest,
  type PluginSettingsPatch,
  type PublicPluginSettings,
  type RpcAction,
  toPublicPluginSettings,
} from '../shared/protocol.ts';
import type { LoadedByokRuntimeApi } from '../shared/runtime-host-contract.ts';
import {
  gmFetchBytesWithProgress,
  gmGenerateImage,
  gmLoadSettings,
  gmOpenChatStreamResponse,
  gmRegisterMenu,
  gmResolveAssetsBaseUrl,
  gmResolveChatApiType,
  gmResolveKernelScriptUrl,
  gmResolveKernelWasmUrl,
  gmResolveRuntimeScriptUrl,
  gmResolveVendorBaseUrl,
  gmSaveSettings,
  gmTestConnection,
  gmWebFetch,
  gmWebSearch,
} from './gm-bridge.ts';

setIsGmUserScriptEnvironment(true);

const activeStreamControllers = new Map<string, AbortController>();

function syncDatasetUrls(): void {
  try {
    const docEl = pageWin.document?.documentElement;
    if (!docEl) return;
    const full = gmLoadSettings();
    const pub = toPublicPluginSettings(full);
    docEl.dataset.readosPluginHost = 'userscript';
    docEl.dataset.readosPluginSettings = JSON.stringify(pub);
    docEl.dataset.readosPluginAssets = gmResolveAssetsBaseUrl(full);
    docEl.dataset.readosPluginVendor = gmResolveVendorBaseUrl(full);
    docEl.dataset.readosPluginRuntimeUrl = gmResolveRuntimeScriptUrl(full);
    docEl.dataset.readosPluginKernelUrl = gmResolveKernelScriptUrl(full);
    docEl.dataset.readosPluginKernelWasmUrl = gmResolveKernelWasmUrl(full);
  } catch {
    // ignore before root ready
  }
}

syncDatasetUrls();
if (!pageWin.document?.documentElement) {
  pageWin.addEventListener('DOMContentLoaded', syncDatasetUrls, { once: true });
}

function broadcastPublicSettings(pub: PublicPluginSettings): void {
  syncDatasetUrls();
  notifySettingsListeners(pub);
  try {
    pageWin.postMessage(
      { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'SETTINGS_UPDATED', settings: pub },
      pageWin.location.origin,
    );
  } catch {
    // ignore
  }
}

async function executeGmAction(action: RpcAction): Promise<Record<string, unknown>> {
  switch (action.type) {
    case 'GET_PUBLIC_SETTINGS': {
      return { ok: true, settings: toPublicPluginSettings(gmLoadSettings()) };
    }
    case 'UPDATE_SETTINGS': {
      const { pub } = gmSaveSettings((action.patch || {}) as PluginSettingsPatch);
      broadcastPublicSettings(pub);
      return { ok: true, settings: pub, publicSettings: pub };
    }
    case 'TEST_CONNECTION': {
      return await gmTestConnection(action.overrides);
    }
    case 'WEB_SEARCH': {
      const data = await gmWebSearch(action.query, action.maxResults ?? 6);
      return { ok: true, ...data };
    }
    case 'WEB_FETCH': {
      const data = await gmWebFetch(action.url, action.maxChars ?? 18000);
      return { ok: true, ...data };
    }
    case 'GENERATE_IMAGE': {
      const data = await gmGenerateImage(action.prompt, action.size);
      return { ok: true, ...data };
    }
    case 'REPORT_TAB_STATE': {
      return { ok: true };
    }
    default:
      return { ok: false, error: `UNKNOWN_GM_ACTION:${(action as { type?: string }).type || ''}` };
  }
}

registerLocalRpcExecutor(executeGmAction);

// Serve BRIDGE_CHANNEL requests from MAIN-world loaded `byok-runtime.js`!
(() => {
  const w = pageWin as unknown as Record<string, unknown>;
  if (w.__readosGmHostBridgeInstalled) return;
  w.__readosGmHostBridgeInstalled = true;

  pageWin.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== pageWin || event.origin !== pageWin.location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.channel !== BRIDGE_CHANNEL || data.direction !== 'to-isolated') {
      return;
    }

    if (data.kind === 'RPC' && typeof data.reqId === 'string') {
      void executeGmAction(data.action as RpcAction)
        .then((result) => {
          pageWin.postMessage(
            { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'RPC_RESULT', reqId: data.reqId, result },
            pageWin.location.origin,
          );
        })
        .catch((err) => {
          pageWin.postMessage(
            {
              channel: BRIDGE_CHANNEL,
              direction: 'to-main',
              kind: 'RPC_RESULT',
              reqId: data.reqId,
              result: { ok: false, error: err instanceof Error ? err.message : String(err) },
            },
            pageWin.location.origin,
          );
        });
      return;
    }

    if (data.kind === 'FETCH_ASSET_BYTES' && typeof data.reqId === 'string' && typeof data.url === 'string') {
      const reqId = data.reqId as string;
      void gmFetchBytesWithProgress(data.url, (loaded, total) => {
        pageWin.postMessage(
          { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'ASSET_PROGRESS', reqId, loaded, total },
          pageWin.location.origin,
        );
      })
        .then((bytes) => {
          const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
          pageWin.postMessage(
            { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'ASSET_RESULT', reqId, ok: true, buffer: buf },
            pageWin.location.origin,
            [buf],
          );
        })
        .catch((err) => {
          pageWin.postMessage(
            {
              channel: BRIDGE_CHANNEL,
              direction: 'to-main',
              kind: 'ASSET_RESULT',
              reqId,
              ok: false,
              error: err instanceof Error ? err.message : String(err),
            },
            pageWin.location.origin,
          );
        });
      return;
    }

    if (data.kind === 'STREAM_CMD' && data.payload && typeof data.payload === 'object') {
      const cmd = data.payload as { type?: string } & Partial<LlmStreamRequest>;
      if (cmd.type === 'ABORT_STREAM' && typeof cmd.requestId === 'string') {
        activeStreamControllers.get(cmd.requestId)?.abort();
        activeStreamControllers.delete(cmd.requestId);
        return;
      }
      if (cmd.type !== 'START_STREAM' || typeof cmd.requestId !== 'string' || !cmd.body) {
        return;
      }

      const requestId = cmd.requestId;
      const controller = new AbortController();
      activeStreamControllers.set(requestId, controller);

      const postEv = (payload: Record<string, unknown>) => {
        pageWin.postMessage(
          { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'STREAM_EVENT', payload },
          pageWin.location.origin,
        );
      };

      void (async () => {
        try {
          const requestedModel = typeof cmd.model === 'string' && cmd.model.trim() ? cmd.model.trim() : gmLoadSettings().model;
          const apiType = gmResolveChatApiType(requestedModel);
          postEv({ type: 'META', requestId, apiType, model: requestedModel });

          const resp = await gmOpenChatStreamResponse(requestedModel, cmd.body!, controller.signal);
          if (!resp.ok) {
            const errText = await resp.text().catch(() => '');
            postEv({
              type: 'ERROR',
              requestId,
              status: resp.status,
              error: `模型接口返回 HTTP ${resp.status}: ${errText.slice(0, 600)}`,
            });
            return;
          }
          if (!resp.body) {
            const fullText = await resp.text().catch(() => '');
            if (fullText) postEv({ type: 'CHUNK', requestId, text: fullText });
            postEv({ type: 'DONE', requestId });
            return;
          }
          const reader = resp.body.getReader();
          const decoder = new TextDecoder();
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            const text = decoder.decode(value, { stream: true });
            if (text) postEv({ type: 'CHUNK', requestId, text });
          }
          const tail = decoder.decode();
          if (tail) postEv({ type: 'CHUNK', requestId, text: tail });
          postEv({ type: 'DONE', requestId });
        } catch (err) {
          if ((err as { name?: string })?.name === 'AbortError') {
            postEv({ type: 'ABORTED', requestId });
          } else {
            postEv({
              type: 'ERROR',
              requestId,
              status: 500,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        } finally {
          activeStreamControllers.delete(requestId);
        }
      })();
    }
  });
})();

let runtimeLoadPromise: Promise<LoadedByokRuntimeApi | null> | null = null;
let runtimeActivated = false;

async function ensureUserscriptRuntimeLoaded(): Promise<LoadedByokRuntimeApi | null> {
  const existing = getLoadedRuntimeApi();
  if (existing) {
    if (!runtimeActivated && authPluginGate.isActive()) {
      runtimeActivated = true;
      (pageWin as unknown as Record<string, unknown>).__readosByokBootstrapSeed = {
        user: authPluginGate.getUser(),
        settings: getPublicSettingsSnapshot(),
      };
      await existing.activate({} as never);
    }
    return existing;
  }
  if (runtimeLoadPromise) return runtimeLoadPromise;

  runtimeLoadPromise = (async () => {
    const settings = gmLoadSettings();
    const pub = toPublicPluginSettings(settings);
    try {
      syncDatasetUrls();
      const runtimeUrl = gmResolveRuntimeScriptUrl(settings);
      if (!runtimeUrl) {
        throw new Error('未检测到油猴扩展资源地址：请在「高级 -> 油猴扩展资源目录」填写安装页地址');
      }

      setRuntimeLoadProgress({
        phase: 'loading-engine',
        progress: 12,
        runtime: settings.shellRuntime,
        message: '正在按需拉取 BYOK 引擎...',
        detail: runtimeUrl,
      });

      const bytes = await gmFetchBytesWithProgress(runtimeUrl, (loaded, total) => {
        const pct = total > 0 ? Math.min(72, 12 + Math.round((loaded / total) * 60)) : 45;
        setRuntimeLoadProgress({
          phase: 'loading-engine',
          progress: pct,
          runtime: settings.shellRuntime,
          message: `正在拉取 BYOK 引擎 (${pct}%)`,
        });
      });

      const w = pageWin as unknown as Record<string, unknown>;
      w.__readosByokBootstrapSeed = {
        user: authPluginGate.getUser(),
        settings: pub,
      };

      const apiPromise = new Promise<LoadedByokRuntimeApi>((resolve, reject) => {
        const timer = pageWin.setTimeout(() => {
          reject(new Error('初始化 byok-runtime.js 超时'));
        }, 20000);
        w.__readosByokResolveRuntime = (loaded: LoadedByokRuntimeApi) => {
          pageWin.clearTimeout(timer);
          resolve(loaded);
        };
      });

      setRuntimeLoadProgress({
        phase: 'loading-engine',
        progress: 82,
        runtime: settings.shellRuntime,
        message: '正在加载工作区引擎到页面...',
      });

      const blobUrl = pageWin.URL.createObjectURL(
        new pageWin.Blob([bytes as unknown as BlobPart], { type: 'text/javascript' }),
      );
      const script = pageWin.document.createElement('script');
      script.src = blobUrl;
      script.async = true;
      script.onload = () => {
        pageWin.setTimeout(() => pageWin.URL.revokeObjectURL(blobUrl), 60000);
      };
      script.onerror = () => {
        pageWin.URL.revokeObjectURL(blobUrl);
        const resolver = w.__readosByokResolveRuntime as ((api: LoadedByokRuntimeApi) => void) | undefined;
        if (resolver) delete w.__readosByokResolveRuntime;
        setRuntimeLoadProgress({
          phase: 'error',
          progress: 0,
          runtime: settings.shellRuntime,
          message: '执行 BYOK 引擎失败',
          error: `脚本加载失败: ${runtimeUrl}`,
        });
      };
      (pageWin.document.head || pageWin.document.documentElement).appendChild(script);

      const loaded = await apiPromise;
      runtimeActivated = true;
      await loaded.activate({} as never);
      try {
        pageWin.dispatchEvent(new pageWin.Event('reados:model-access-refresh'));
      } catch {
        // ignore
      }
      return loaded;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setRuntimeLoadProgress({
        phase: 'error',
        progress: 0,
        runtime: settings.shellRuntime,
        message: '加载 BYOK 引擎失败',
        error: msg,
      });
      return null;
    } finally {
      runtimeLoadPromise = null;
    }
  })();

  return runtimeLoadPromise;
}

const initialPub = toPublicPluginSettings(gmLoadSettings());
notifySettingsListeners(initialPub);

installLightweightHooks(ensureUserscriptRuntimeLoaded);
inPagePluginUi.init();

authPluginGate.subscribe(({ active }) => {
  if (active) {
    void ensureUserscriptRuntimeLoaded();
  } else {
    const rt = getLoadedRuntimeApi();
    if (rt && runtimeActivated) {
      runtimeActivated = false;
      rt.deactivate();
    }
  }
});

gmRegisterMenu('打开 ReadOS BYOK 设置', () => {
  inPagePluginUi.openSettings();
});

gmRegisterMenu('开启 ReadOS BYOK 免费版', () => {
  void updatePluginSettings({ enabled: true });
});

gmRegisterMenu('退出免费版（恢复原生 ReadOS）', () => {
  void updatePluginSettings({ enabled: false });
});
