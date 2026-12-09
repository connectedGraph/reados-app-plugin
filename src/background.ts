import {
  openChatStreamResponse,
  performImageGeneration,
  performWebFetch,
  performWebSearch,
  resolveChatEndpoint,
  testLlmConnection,
} from './shared/net-ops.ts';
import {
  DEFAULT_PLUGIN_SETTINGS,
  type LlmApiType,
  type LlmStreamRequest,
  mergePluginSettings,
  normalizePluginSettings,
  type PluginSettings,
  type PluginSettingsPatch,
  type RuntimeStatusSnapshot,
  toPublicPluginSettings,
} from './shared/protocol.ts';

const SETTINGS_STORAGE_KEY = 'reados_plugin_settings_v1';
const tabSnapshots = new Map<number, RuntimeStatusSnapshot>();
const activeStreamControllers = new Map<string, AbortController>();

function isExtensionSender(sender: chrome.runtime.MessageSender): boolean {
  return Boolean(sender.id === chrome.runtime.id && sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`));
}

async function loadSettings(): Promise<PluginSettings> {
  const result = await chrome.storage.local.get(SETTINGS_STORAGE_KEY);
  return normalizePluginSettings(result[SETTINGS_STORAGE_KEY] ?? DEFAULT_PLUGIN_SETTINGS);
}

async function saveSettings(next: PluginSettings): Promise<PluginSettings> {
  const normalized = normalizePluginSettings(next);
  await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: normalized });
  const pub = toPublicPluginSettings(normalized);
  const tabs = await chrome.tabs.query({ url: ['https://reados.ai/*', 'https://www.reados.ai/*'] });
  await Promise.allSettled(
    tabs.map((tab) => (tab.id ? chrome.tabs.sendMessage(tab.id, { type: 'SETTINGS_UPDATED', settings: pub }) : Promise.resolve())),
  );
  return normalized;
}

async function handleStreamPort(port: chrome.runtime.Port): Promise<void> {
  if (port.name !== 'reados-llm-stream') return;
  const tabId = port.sender?.tab?.id;
  if (!tabId) {
    port.disconnect();
    return;
  }

  let disconnected = false;
  port.onDisconnect.addListener(() => {
    disconnected = true;
    for (const [reqId, controller] of activeStreamControllers.entries()) {
      if (reqId.startsWith(`${tabId}:`)) {
        controller.abort();
        activeStreamControllers.delete(reqId);
      }
    }
  });

  port.onMessage.addListener(async (msg: unknown) => {
    if (!msg || typeof msg !== 'object') return;
    const rec = msg as { type?: string } & Partial<LlmStreamRequest>;
    if (rec.type === 'ABORT_STREAM' && typeof rec.requestId === 'string') {
      const key = `${tabId}:${rec.requestId}`;
      activeStreamControllers.get(key)?.abort();
      activeStreamControllers.delete(key);
      return;
    }
    if (rec.type !== 'START_STREAM' || typeof rec.requestId !== 'string' || !rec.body) {
      return;
    }

    const requestId = rec.requestId;
    const key = `${tabId}:${requestId}`;
    const controller = new AbortController();
    activeStreamControllers.set(key, controller);

    const safePost = (payload: Record<string, unknown>) => {
      if (disconnected) return;
      try {
        port.postMessage(payload);
      } catch {
        disconnected = true;
      }
    };

    try {
      const settings = await loadSettings();
      const requestedModel = typeof rec.model === 'string' && rec.model.trim() ? rec.model.trim() : settings.model;
      const target = resolveChatEndpoint(settings, requestedModel);
      safePost({ type: 'META', requestId, apiType: target.apiType, model: target.model });
      const resp = await openChatStreamResponse(fetch, settings, requestedModel, rec.body, controller.signal);

      if (!resp.ok) {
        const errText = await resp.text().catch(() => '');
        safePost({
          type: 'ERROR',
          requestId,
          status: resp.status,
          error: `模型接口返回 HTTP ${resp.status}: ${errText.slice(0, 600)}`,
        });
        return;
      }

      if (!resp.body) {
        const fullText = await resp.text().catch(() => '');
        if (fullText) safePost({ type: 'CHUNK', requestId, text: fullText });
        safePost({ type: 'DONE', requestId });
        return;
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const text = decoder.decode(value, { stream: true });
        if (text) safePost({ type: 'CHUNK', requestId, text });
      }
      const tail = decoder.decode();
      if (tail) safePost({ type: 'CHUNK', requestId, text: tail });
      safePost({ type: 'DONE', requestId });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        safePost({ type: 'ABORTED', requestId });
      } else {
        safePost({
          type: 'ERROR',
          requestId,
          status: 500,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      activeStreamControllers.delete(key);
    }
  });
}

chrome.runtime.onConnect.addListener((port) => {
  void handleStreamPort(port);
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabSnapshots.delete(tabId);
});

chrome.runtime.onMessage.addListener((message: unknown, sender, sendResponse) => {
  const msg = message && typeof message === 'object' ? (message as Record<string, unknown>) : {};
  const action = typeof msg.type === 'string' ? msg.type : '';

  const run = async () => {
    switch (action) {
      case 'GET_FULL_SETTINGS': {
        if (!isExtensionSender(sender)) return { ok: false, error: 'FORBIDDEN' };
        return { ok: true, settings: await loadSettings() };
      }
      case 'GET_PUBLIC_SETTINGS': {
        return { ok: true, settings: toPublicPluginSettings(await loadSettings()) };
      }
      case 'UPDATE_SETTINGS': {
        const current = await loadSettings();
        const saved = await saveSettings(mergePluginSettings(current, (msg.patch || {}) as PluginSettingsPatch));
        return {
          ok: true,
          settings: isExtensionSender(sender) ? saved : toPublicPluginSettings(saved),
          publicSettings: toPublicPluginSettings(saved),
        };
      }
      case 'TEST_CONNECTION': {
        const settings = await loadSettings();
        const overrides = (msg.overrides || undefined) as
          | { profileId?: string; apiType?: LlmApiType; endpoint?: string; apiKey?: string; model?: string }
          | undefined;
        return await testLlmConnection(fetch, settings, overrides);
      }
      case 'GENERATE_IMAGE': {
        const settings = await loadSettings();
        const prompt = String(msg.prompt || '').trim();
        if (!prompt) return { ok: false, error: '缺少 prompt' };
        const size = (msg.size || settings.imageSize || '1024x1024') as '1024x1024' | '1024x1536' | '1536x1024';
        const data = await performImageGeneration(fetch, settings, prompt, size);
        return { ok: true, ...data };
      }
      case 'WEB_SEARCH': {
        const query = String(msg.query || '').trim();
        if (!query) return { ok: false, error: '缺少 query' };
        const maxResults = typeof msg.maxResults === 'number' ? msg.maxResults : 6;
        return { ok: true, ...(await performWebSearch(fetch, query, maxResults)) };
      }
      case 'WEB_FETCH': {
        const url = String(msg.url || '').trim();
        const maxChars = typeof msg.maxChars === 'number' ? msg.maxChars : 18000;
        return { ok: true, ...(await performWebFetch(fetch, url, maxChars)) };
      }
      case 'REPORT_TAB_STATE': {
        const tabId = sender.tab?.id;
        if (tabId && msg.snapshot && typeof msg.snapshot === 'object') {
          tabSnapshots.set(tabId, msg.snapshot as RuntimeStatusSnapshot);
        }
        return { ok: true };
      }
      case 'GET_TAB_STATE': {
        if (!isExtensionSender(sender)) return { ok: false, error: 'FORBIDDEN' };
        const requestedTabId = typeof msg.tabId === 'number' ? msg.tabId : undefined;
        if (requestedTabId) {
          return { ok: true, snapshot: tabSnapshots.get(requestedTabId) ?? null };
        }
        const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
        return {
          ok: true,
          tabId: activeTab?.id ?? null,
          tabUrl: activeTab?.url ?? '',
          snapshot: activeTab?.id ? tabSnapshots.get(activeTab.id) ?? null : null,
        };
      }
      default:
        return { ok: false, error: `UNKNOWN_ACTION:${action}` };
    }
  };

  run()
    .then((res) => sendResponse(res))
    .catch((err) => {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    });

  return true;
});
