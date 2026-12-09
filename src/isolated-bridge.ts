import { BRIDGE_CHANNEL } from './shared/protocol.ts';

(() => {
  const ORIGIN = window.location.origin;
  const root = document.documentElement;
  root.dataset.readosPluginHost = 'extension';
  root.dataset.readosPluginAssets = chrome.runtime.getURL('assets/agent-sdk/');
  root.dataset.readosPluginVendor = chrome.runtime.getURL('vendor/reados/');
  root.dataset.readosPluginRuntimeUrl = chrome.runtime.getURL('assets/byok-runtime.js');
  root.dataset.readosPluginKernelUrl = chrome.runtime.getURL('assets/kernel-runtime.js');
  root.dataset.readosPluginKernelWasmUrl = chrome.runtime.getURL('assets/unkernel/unkernel.wasm');

  let streamPort: chrome.runtime.Port | null = null;

  function ensureStreamPort(): chrome.runtime.Port {
    if (streamPort) return streamPort;
    const port = chrome.runtime.connect({ name: 'reados-llm-stream' });
    port.onMessage.addListener((msg) => {
      window.postMessage({ channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'STREAM_EVENT', payload: msg }, ORIGIN);
    });
    port.onDisconnect.addListener(() => {
      streamPort = null;
      window.postMessage(
        {
          channel: BRIDGE_CHANNEL,
          direction: 'to-main',
          kind: 'STREAM_EVENT',
          payload: { type: 'PORT_DISCONNECTED' },
        },
        ORIGIN,
      );
    });
    streamPort = port;
    return port;
  }

  // Push initial non-secret public settings immediately at document_start.
  chrome.runtime
    .sendMessage({ type: 'GET_PUBLIC_SETTINGS' })
    .then((res: { ok?: boolean; settings?: unknown } | undefined) => {
      if (res?.ok && res.settings) {
        root.dataset.readosPluginSettings = JSON.stringify(res.settings);
        window.postMessage(
          { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'SETTINGS_UPDATED', settings: res.settings },
          ORIGIN,
        );
      }
    })
    .catch(() => undefined);

  chrome.runtime.onMessage.addListener((msg: unknown) => {
    if (!msg || typeof msg !== 'object') return;
    const rec = msg as { type?: string; settings?: unknown };
    if (rec.type === 'SETTINGS_UPDATED' && rec.settings) {
      root.dataset.readosPluginSettings = JSON.stringify(rec.settings);
      window.postMessage(
        { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'SETTINGS_UPDATED', settings: rec.settings },
        ORIGIN,
      );
    } else if (rec.type === 'OPEN_BYOK_SETTINGS') {
      window.postMessage(
        { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'OPEN_SETTINGS' },
        ORIGIN,
      );
    }
  });

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window || event.origin !== ORIGIN) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.channel !== BRIDGE_CHANNEL || data.direction !== 'to-isolated') {
      return;
    }

    if (data.kind === 'RPC') {
      const reqId = data.reqId;
      chrome.runtime
        .sendMessage(data.action)
        .then((result) => {
          window.postMessage({ channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'RPC_RESULT', reqId, result }, ORIGIN);
        })
        .catch((err) => {
          window.postMessage(
            {
              channel: BRIDGE_CHANNEL,
              direction: 'to-main',
              kind: 'RPC_RESULT',
              reqId,
              result: { ok: false, error: err instanceof Error ? err.message : String(err) },
            },
            ORIGIN,
          );
        });
      return;
    }

    if (data.kind === 'STREAM_CMD') {
      try {
        const port = ensureStreamPort();
        port.postMessage(data.payload);
      } catch (err) {
        const reqId = (data.payload as { requestId?: string })?.requestId;
        window.postMessage(
          {
            channel: BRIDGE_CHANNEL,
            direction: 'to-main',
            kind: 'STREAM_EVENT',
            payload: {
              type: 'ERROR',
              requestId: reqId,
              status: 500,
              error: err instanceof Error ? err.message : String(err),
            },
          },
          ORIGIN,
        );
      }
    }
  });
})();
