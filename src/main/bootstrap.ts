import {
  getPublicSettingsSnapshot,
  getRuntimeScriptUrl,
  refreshPublicSettings,
  setIsGmUserScriptEnvironment,
  setRuntimeLoadProgress,
} from '../shared/bridge-core.ts';
import type { LoadedByokRuntimeApi } from '../shared/runtime-host-contract.ts';
import { authPluginGate } from './auth-state.ts';
import { pageWin } from './page-window.ts';
import { getLoadedRuntimeApi, installLightweightHooks } from './runtime-hooks.ts';
import { inPagePluginUi } from './settings-ui.ts';

setIsGmUserScriptEnvironment(false);

let runtimeLoadPromise: Promise<LoadedByokRuntimeApi | null> | null = null;
let runtimeActivated = false;

async function waitForRuntimeScriptUrl(timeoutMs = 3000): Promise<string> {
  const existing = getRuntimeScriptUrl();
  if (existing) return existing;
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    await new Promise((r) => setTimeout(r, 25));
    const u = getRuntimeScriptUrl();
    if (u) return u;
  }
  return '';
}

async function ensureExtensionRuntimeLoaded(): Promise<LoadedByokRuntimeApi | null> {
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
    const settings = getPublicSettingsSnapshot();
    try {
      setRuntimeLoadProgress({
        phase: 'loading-engine',
        progress: 22,
        runtime: settings.shellRuntime,
        message: '正在按需加载 BYOK 引擎...',
        detail: settings.shellRuntime === 'kernel' ? '准备加载核心引擎与 Linux Wasm 内核' : '轻量 JS Runtime (just-bash)',
      });

      const runtimeUrl = await waitForRuntimeScriptUrl();
      if (!runtimeUrl) {
        throw new Error('扩展未注入 runtime 脚本地址，请刷新页面重试');
      }

      const w = pageWin as unknown as Record<string, unknown>;
      w.__readosByokBootstrapSeed = {
        user: authPluginGate.getUser(),
        settings,
      };

      const apiPromise = new Promise<LoadedByokRuntimeApi>((resolve, reject) => {
        const timer = pageWin.setTimeout(() => {
          reject(new Error('加载 byok-runtime.js 超时'));
        }, 20000);
        w.__readosByokResolveRuntime = (loaded: LoadedByokRuntimeApi) => {
          pageWin.clearTimeout(timer);
          resolve(loaded);
        };
      });

      setRuntimeLoadProgress({
        phase: 'loading-engine',
        progress: 65,
        runtime: settings.shellRuntime,
        message: '正在初始化 BYOK 工作区挂载...',
      });

      const script = pageWin.document.createElement('script');
      script.src = runtimeUrl;
      script.async = true;
      script.onerror = () => {
        const resolver = w.__readosByokResolveRuntime as ((api: LoadedByokRuntimeApi) => void) | undefined;
        if (resolver) delete w.__readosByokResolveRuntime;
        setRuntimeLoadProgress({
          phase: 'error',
          progress: 0,
          runtime: settings.shellRuntime,
          message: '加载引擎失败',
          error: `无法加载 ${runtimeUrl}`,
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

installLightweightHooks(ensureExtensionRuntimeLoaded);
inPagePluginUi.init();

authPluginGate.subscribe(({ active }) => {
  if (active) {
    void ensureExtensionRuntimeLoaded();
  } else {
    const rt = getLoadedRuntimeApi();
    if (rt && runtimeActivated) {
      runtimeActivated = false;
      rt.deactivate();
    }
  }
});

void refreshPublicSettings().then(() => authPluginGate.pushTelemetry());
