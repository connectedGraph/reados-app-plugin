import type { CompletionUsage, ToolCall } from '@chuqing/jsa-core';
import { pageWin } from '../main/page-window.ts';
import {
  getAssetsBaseUrl,
  getPublicSettingsSnapshot,
  nextBridgeSeq,
  rpcCall,
  subscribeBridgeToMainMessages,
} from './bridge-core.ts';
import {
  BRIDGE_CHANNEL,
  findModelProfile,
  type LlmApiType,
  normalizeApiType,
  type WebSearchResultItem,
} from './protocol.ts';
import { MultiProtocolStreamCollector } from './sse-parsers.ts';

interface PendingStream {
  collector: MultiProtocolStreamCollector;
  controller: AbortController;
  onUpdate: (state: { content: string; reasoning: string; toolCalls: ToolCall[] }) => void;
  setCollector: (apiType: LlmApiType) => void;
  resolve: (result: { content: string; reasoning: string; toolCalls: ToolCall[]; usage?: CompletionUsage }) => void;
  reject: (err: Error) => void;
}

interface PendingAssetFetch {
  onProgress?: (loaded: number, total: number) => void;
  resolve: (bytes: Uint8Array) => void;
  reject: (err: Error) => void;
}

const pendingStreams = new Map<string, PendingStream>();
const pendingAssetFetches = new Map<string, PendingAssetFetch>();
let streamSubInstalled = false;

function ensureStreamSubscription(): void {
  if (streamSubInstalled) return;
  streamSubInstalled = true;
  subscribeBridgeToMainMessages((data) => {
    if (data.kind === 'ASSET_PROGRESS' && typeof data.reqId === 'string') {
      const pending = pendingAssetFetches.get(data.reqId);
      pending?.onProgress?.(Number(data.loaded) || 0, Number(data.total) || 0);
      return;
    }
    if (data.kind === 'ASSET_RESULT' && typeof data.reqId === 'string') {
      const pending = pendingAssetFetches.get(data.reqId);
      if (!pending) return;
      pendingAssetFetches.delete(data.reqId);
      if (!data.ok) {
        pending.reject(new Error(String(data.error || '加载资源失败')));
        return;
      }
      if (data.buffer instanceof ArrayBuffer) {
        pending.resolve(new Uint8Array(data.buffer));
      } else if (ArrayBuffer.isView(data.buffer)) {
        const view = data.buffer as ArrayBufferView;
        pending.resolve(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
      } else {
        pending.reject(new Error('资源响应格式无效'));
      }
      return;
    }
    if (data.kind === 'STREAM_EVENT' && data.payload && typeof data.payload === 'object') {
      const ev = data.payload as {
        type?: string;
        requestId?: string;
        apiType?: LlmApiType;
        text?: string;
        error?: string;
        status?: number;
      };
      if (ev.type === 'PORT_DISCONNECTED') {
        for (const [id, entry] of pendingStreams.entries()) {
          pendingStreams.delete(id);
          entry.reject(new Error('与后台扩展服务的流式连接已断开'));
        }
        return;
      }
      if (!ev.requestId) return;
      const entry = pendingStreams.get(ev.requestId);
      if (!entry) return;
      try {
        if (ev.type === 'META' && ev.apiType) {
          entry.setCollector(normalizeApiType(ev.apiType));
          return;
        }
        if (ev.type === 'CHUNK' && typeof ev.text === 'string') {
          entry.collector.push(ev.text);
          return;
        }
        if (ev.type === 'DONE') {
          pendingStreams.delete(ev.requestId);
          const result = entry.collector.result();
          entry.resolve({
            content: result.content,
            reasoning: result.reasoning,
            toolCalls: result.tool_calls,
            usage: result.usage,
          });
          return;
        }
        if (ev.type === 'ABORTED') {
          pendingStreams.delete(ev.requestId);
          entry.reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        if (ev.type === 'ERROR') {
          pendingStreams.delete(ev.requestId);
          entry.reject(new Error(ev.error || `流式请求失败 HTTP ${ev.status || 500}`));
        }
      } catch (err) {
        pendingStreams.delete(ev.requestId);
        entry.reject(err instanceof Error ? err : new Error(String(err)));
      }
    }
  });
}

export async function webSearchViaExtension(query: string, maxResults = 6): Promise<{ results: WebSearchResultItem[]; source: string }> {
  const res = await rpcCall<{ ok: boolean; results?: WebSearchResultItem[]; source?: string; error?: string }>({
    type: 'WEB_SEARCH',
    query,
    maxResults,
  });
  if (!res?.ok) throw new Error(res?.error || '联网搜索失败');
  return {
    results: res.results || [],
    source: res.source || 'web',
  };
}

export async function webFetchViaExtension(url: string, maxChars = 18000): Promise<{ url: string; title: string; contentType: string; text: string }> {
  const res = await rpcCall<{ ok: boolean; url?: string; title?: string; contentType?: string; text?: string; error?: string }>({
    type: 'WEB_FETCH',
    url,
    maxChars,
  });
  if (!res?.ok) throw new Error(res?.error || '抓取网页失败');
  return {
    url: res.url || url,
    title: res.title || url,
    contentType: res.contentType || 'text/plain',
    text: res.text || '',
  };
}

export async function generateImageViaExtension(
  prompt: string,
  size?: '1024x1024' | '1024x1536' | '1536x1024',
): Promise<{ b64: string; mimeType: string; revisedPrompt?: string }> {
  const res = await rpcCall<{ ok: boolean; b64?: string; mimeType?: string; revisedPrompt?: string; error?: string }>(
    { type: 'GENERATE_IMAGE', prompt, size },
    95000,
  );
  if (!res?.ok || !res.b64) {
    throw new Error(res?.error || '生图失败');
  }
  return {
    b64: res.b64,
    mimeType: res.mimeType || 'image/png',
    revisedPrompt: res.revisedPrompt,
  };
}

export async function fetchAssetBytesViaBridge(
  url: string,
  nativeFetch: typeof fetch,
  options?: {
    signal?: AbortSignal;
    onProgress?: (loaded: number, total: number) => void;
  },
): Promise<Uint8Array> {
  const isGmHost = pageWin.document?.documentElement?.dataset?.readosPluginHost === 'userscript';
  if (!isGmHost || url.startsWith('chrome-extension://') || url.startsWith('blob:') || url.startsWith(pageWin.location.origin)) {
    const resp = await nativeFetch(url, { signal: options?.signal });
    if (!resp.ok) throw new Error(`加载资源失败 HTTP ${resp.status}: ${url}`);
    const total = Number(resp.headers.get('content-length') || '0') || 0;
    if (!resp.body || !options?.onProgress) {
      return new Uint8Array(await resp.arrayBuffer());
    }
    const reader = resp.body.getReader();
    const chunks: Uint8Array[] = [];
    let loaded = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        options.onProgress(loaded, total);
      }
    }
    const out = new Uint8Array(loaded);
    let offset = 0;
    for (const c of chunks) {
      out.set(c, offset);
      offset += c.byteLength;
    }
    return out;
  }

  ensureStreamSubscription();
  const reqId = nextBridgeSeq('asset');
  return new Promise<Uint8Array>((resolve, reject) => {
    if (options?.signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const onAbort = () => {
      pendingAssetFetches.delete(reqId);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    options?.signal?.addEventListener('abort', onAbort, { once: true });
    pendingAssetFetches.set(reqId, {
      onProgress: options?.onProgress,
      resolve: (bytes) => {
        options?.signal?.removeEventListener('abort', onAbort);
        resolve(bytes);
      },
      reject: (err) => {
        options?.signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    });
    pageWin.postMessage(
      {
        channel: BRIDGE_CHANNEL,
        direction: 'to-isolated',
        kind: 'FETCH_ASSET_BYTES',
        reqId,
        url,
      },
      pageWin.location.origin,
    );
  });
}

export function createBridgedSdkAssetLoader(
  nativeFetch: typeof fetch,
  inlineScriptWorker?: string,
) {
  const modules = new Map<string, unknown>();
  const sources = new Map<string, Uint8Array>();

  const loadBytes = async (name: string, signal?: AbortSignal): Promise<Uint8Array> => {
    signal?.throwIfAborted();
    const existing = sources.get(name);
    if (existing) return existing;
    const baseUrl = getAssetsBaseUrl();
    if (!baseUrl) {
      if (name === 'script-worker.mjs' && inlineScriptWorker) {
        const bytes = new TextEncoder().encode(inlineScriptWorker);
        sources.set(name, bytes);
        return bytes;
      }
      throw new Error(`未配置扩展资源目录，无法加载 ${name}`);
    }
    const fullUrl = new URL(name, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).href;
    try {
      const bytes = await fetchAssetBytesViaBridge(fullUrl, nativeFetch, { signal });
      sources.set(name, bytes);
      return bytes;
    } catch (err) {
      if (name === 'script-worker.mjs' && inlineScriptWorker) {
        return new TextEncoder().encode(inlineScriptWorker);
      }
      throw err;
    }
  };

  return {
    source: loadBytes,
    async module(name: string, signal?: AbortSignal): Promise<unknown> {
      signal?.throwIfAborted();
      if (modules.has(name)) return modules.get(name);
      const bytes = await loadBytes(name, signal);
      const blobUrl = pageWin.URL.createObjectURL(new pageWin.Blob([bytes as unknown as BlobPart], { type: 'text/javascript' }));
      try {
        const mod = await import(/* @vite-ignore */ blobUrl);
        signal?.throwIfAborted();
        modules.set(name, mod);
        return mod;
      } finally {
        pageWin.setTimeout(() => pageWin.URL.revokeObjectURL(blobUrl), 120000);
      }
    },
  };
}

function resolveInitialApiType(model: string): LlmApiType {
  const pub = getPublicSettingsSnapshot();
  const profile = findModelProfile(pub.models, model) || findModelProfile(pub.models, pub.model);
  return normalizeApiType(profile?.apiType ?? pub.apiType);
}

export async function streamChatCompletion(options: {
  model: string;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  onUpdate?: (state: { content: string; reasoning: string; toolCalls: ToolCall[] }) => void;
}): Promise<{ content: string; reasoning: string; toolCalls: ToolCall[]; usage?: CompletionUsage }> {
  ensureStreamSubscription();
  const initialApiType = resolveInitialApiType(options.model);
  const requestId = nextBridgeSeq('stream');
  const controller = new AbortController();

  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }

    const onAbort = () => {
      pendingStreams.delete(requestId);
      pageWin.postMessage(
        {
          channel: BRIDGE_CHANNEL,
          direction: 'to-isolated',
          kind: 'STREAM_CMD',
          payload: { type: 'ABORT_STREAM', requestId },
        },
        pageWin.location.origin,
      );
      reject(new DOMException('Aborted', 'AbortError'));
    };

    options.signal?.addEventListener('abort', onAbort, { once: true });

    const makeCollector = (apiType: LlmApiType) =>
      new MultiProtocolStreamCollector(apiType, (state) => {
        options.onUpdate?.(state);
      });

    const entry: PendingStream = {
      collector: makeCollector(initialApiType),
      controller,
      onUpdate: options.onUpdate || (() => {}),
      setCollector(apiType: LlmApiType) {
        entry.collector = makeCollector(apiType);
      },
      resolve: (res) => {
        options.signal?.removeEventListener('abort', onAbort);
        resolve(res);
      },
      reject: (err) => {
        options.signal?.removeEventListener('abort', onAbort);
        reject(err);
      },
    };
    pendingStreams.set(requestId, entry);

    pageWin.postMessage(
      {
        channel: BRIDGE_CHANNEL,
        direction: 'to-isolated',
        kind: 'STREAM_CMD',
        payload: {
          type: 'START_STREAM',
          requestId,
          model: options.model,
          body: options.body,
        },
      },
      pageWin.location.origin,
    );
  });
}
