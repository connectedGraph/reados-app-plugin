import {
  openChatStreamResponse,
  performImageGeneration,
  performWebFetch,
  performWebSearch,
  resolveChatEndpoint,
  testLlmConnection,
} from '../shared/net-ops.ts';
import {
  DEFAULT_PLUGIN_SETTINGS,
  type LlmApiType,
  mergePluginSettings,
  normalizePluginSettings,
  type PluginSettings,
  type PluginSettingsPatch,
  type PublicPluginSettings,
  toPublicPluginSettings,
} from '../shared/protocol.ts';

declare const GM_getValue: (<T>(key: string, fallback?: T) => T) | undefined;
declare const GM_setValue: ((key: string, value: unknown) => void) | undefined;
declare const GM_registerMenuCommand: ((label: string, callback: () => void) => void) | undefined;
declare const GM_xmlhttpRequest: ((details: Record<string, unknown>) => { abort: () => void }) | undefined;
declare const GM_info:
  | {
      script?: {
        downloadURL?: string;
        updateURL?: string;
        namespace?: string;
        version?: string;
      };
    }
  | undefined;

const GM_SETTINGS_KEY = 'reados_byok_plugin_settings_v1';

export function isGmRuntime(): boolean {
  return typeof GM_xmlhttpRequest === 'function' || typeof GM_getValue === 'function';
}

export function gmRegisterMenu(label: string, callback: () => void): void {
  try {
    GM_registerMenuCommand?.(label, callback);
  } catch {
    // ignore unsupported menu host
  }
}

export function gmLoadSettings(): PluginSettings {
  if (typeof GM_getValue !== 'function') {
    return normalizePluginSettings(DEFAULT_PLUGIN_SETTINGS);
  }
  try {
    const raw = GM_getValue<unknown>(GM_SETTINGS_KEY, DEFAULT_PLUGIN_SETTINGS);
    return normalizePluginSettings(raw);
  } catch {
    return normalizePluginSettings(DEFAULT_PLUGIN_SETTINGS);
  }
}

export function gmSaveSettings(patch: PluginSettingsPatch): {
  full: PluginSettings;
  pub: PublicPluginSettings;
} {
  const current = gmLoadSettings();
  const next = mergePluginSettings(current, patch);
  if (typeof GM_setValue === 'function') {
    GM_setValue(GM_SETTINGS_KEY, next);
  }
  return {
    full: next,
    pub: toPublicPluginSettings(next),
  };
}

export function resolveUserscriptRootBase(settings?: Pick<PluginSettings, 'userscriptAssetsUrl'>): string {
  const custom = (settings?.userscriptAssetsUrl?.trim() || gmLoadSettings().userscriptAssetsUrl).trim();
  if (custom && /^https?:\/\//i.test(custom)) {
    const norm = custom.endsWith('/') ? custom : `${custom}/`;
    try {
      if (norm.endsWith('/assets/agent-sdk/')) {
        return new URL('../../', norm).href;
      }
      if (norm.endsWith('/assets/')) {
        return new URL('../', norm).href;
      }
      return norm;
    } catch {
      return norm;
    }
  }
  try {
    const dl = GM_info?.script?.downloadURL || GM_info?.script?.updateURL || '';
    if (dl && /^https?:\/\//i.test(dl)) {
      return new URL('./', dl).href;
    }
  } catch {
    // ignore
  }
  const embedded = typeof __EMBEDDED_RUNTIME_BASE__ === 'string' ? __EMBEDDED_RUNTIME_BASE__.trim() : '';
  if (embedded && !embedded.includes('PLACEHOLDER') && /^https?:\/\//i.test(embedded)) {
    return embedded.endsWith('/') ? embedded : `${embedded}/`;
  }
  return '';
}

export function gmResolveAssetsBaseUrl(settings?: Pick<PluginSettings, 'userscriptAssetsUrl'>): string {
  const root = resolveUserscriptRootBase(settings);
  return root ? new URL('assets/agent-sdk/', root).href : '';
}

export function gmResolveVendorBaseUrl(settings?: Pick<PluginSettings, 'userscriptAssetsUrl'>): string {
  const root = resolveUserscriptRootBase(settings);
  return root ? new URL('vendor/reados/', root).href : '';
}

export function gmResolveRuntimeScriptUrl(settings?: Pick<PluginSettings, 'userscriptAssetsUrl'>): string {
  const root = resolveUserscriptRootBase(settings);
  return root ? new URL('assets/byok-runtime.js', root).href : '';
}

export function gmResolveKernelScriptUrl(settings?: Pick<PluginSettings, 'userscriptAssetsUrl'>): string {
  const root = resolveUserscriptRootBase(settings);
  return root ? new URL('assets/kernel-runtime.js', root).href : '';
}

export function gmResolveKernelWasmUrl(settings?: Pick<PluginSettings, 'userscriptAssetsUrl'>): string {
  const root = resolveUserscriptRootBase(settings);
  return root ? new URL('assets/unkernel/unkernel.wasm', root).href : '';
}

function parseGmResponseHeaders(raw: unknown): Headers {
  const headers = new Headers();
  if (typeof raw !== 'string') return headers;
  for (const line of raw.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx > 0) {
      headers.set(line.slice(0, idx).trim(), line.slice(idx + 1).trim());
    }
  }
  return headers;
}

export function createGmFetch(): typeof fetch {
  const encoder = new TextEncoder();
  return ((input: RequestInfo | URL, init: RequestInit = {}) =>
    new Promise<Response>((resolve, reject) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const signal = init.signal ?? undefined;
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      if (typeof GM_xmlhttpRequest !== 'function') {
        void fetch(input, init).then(resolve, reject);
        return;
      }

      const headers: Record<string, string> = {};
      const rawHeaders = init.headers as unknown;
      if (rawHeaders) {
        if (typeof Headers !== 'undefined' && rawHeaders instanceof Headers) {
          rawHeaders.forEach((v, k) => {
            headers[k] = v;
          });
        } else if (Array.isArray(rawHeaders)) {
          for (const [k, v] of rawHeaders as Array<[string, string]>) headers[k] = v;
        } else if (typeof rawHeaders === 'object') {
          Object.assign(headers, rawHeaders);
        }
      }

      const acceptHeader = String(headers.Accept || headers.accept || '').toLowerCase();
      const wantsStream = acceptHeader.includes('text/event-stream');

      let router: { abort: () => void } | undefined;
      let aborted = false;

      if (!wantsStream) {
        const details: Record<string, unknown> = {
          method: (init.method || 'GET').toUpperCase(),
          url,
          headers,
          responseType: 'arraybuffer',
          data: typeof init.body === 'string' ? init.body : undefined,
          timeout: 90000,
          onload(event: any) {
            if (aborted) return;
            const status = Number(event?.status) || 200;
            const buf = event?.response instanceof ArrayBuffer
              ? event.response
              : encoder.encode(String(event?.responseText ?? '')).buffer;
            resolve(
              new Response(status === 204 || status === 304 ? null : buf, {
                status: status >= 200 && status <= 599 ? status : 200,
                headers: parseGmResponseHeaders(event?.responseHeaders),
              }),
            );
          },
          onerror() {
            if (!aborted) reject(new Error(`GM_xmlhttpRequest 请求失败: ${url}`));
          },
          ontimeout() {
            if (!aborted) reject(new Error(`GM_xmlhttpRequest 请求超时: ${url}`));
          },
          onabort() {
            if (!aborted) reject(new DOMException('Aborted', 'AbortError'));
          },
        };
        try {
          router = GM_xmlhttpRequest(details);
        } catch (err) {
          reject(err instanceof Error ? err : new Error(String(err)));
          return;
        }
        signal?.addEventListener(
          'abort',
          () => {
            aborted = true;
            try {
              router?.abort();
            } catch {
              // ignore
            }
            reject(new DOMException('Aborted', 'AbortError'));
          },
          { once: true },
        );
        return;
      }

      let offset = 0;
      let started = false;
      let finished = false;
      let controller: ReadableStreamDefaultController<Uint8Array> | undefined;
      const stream = new ReadableStream<Uint8Array>({
        start(c) {
          controller = c;
        },
      });
      const enqueue = (text: string) => {
        if (!text || text.length <= offset || !controller) return;
        const delta = text.slice(offset);
        offset = text.length;
        try {
          controller.enqueue(encoder.encode(delta));
        } catch {
          // ignore
        }
      };
      const begin = (event: any) => {
        if (started) return;
        started = true;
        const status = Number(event?.status) || 200;
        resolve(
          new Response(status === 204 || status === 304 ? null : (stream as unknown as BodyInit), {
            status: status >= 200 && status <= 599 ? status : 200,
            headers: parseGmResponseHeaders(event?.responseHeaders),
          }),
        );
      };
      const close = () => {
        if (finished) return;
        finished = true;
        try {
          controller?.close();
        } catch {
          // ignore
        }
      };
      const fail = (error: Error) => {
        if (!started) {
          started = true;
          finished = true;
          reject(error);
          return;
        }
        try {
          controller?.error(error);
        } catch {
          // ignore
        }
        finished = true;
      };

      const details: Record<string, unknown> = {
        method: (init.method || 'GET').toUpperCase(),
        url,
        headers,
        data: typeof init.body === 'string' ? init.body : undefined,
        timeout: 180000,
        onprogress(event: any) {
          begin(event);
          enqueue(String(event?.responseText ?? ''));
        },
        onreadystatechange(event: any) {
          const state = Number(event?.readyState) || 0;
          if (state >= 3 && state < 4) {
            begin(event);
            enqueue(String(event?.responseText ?? ''));
          }
        },
        onload(event: any) {
          begin(event);
          enqueue(String(event?.responseText ?? ''));
          close();
        },
        onerror() {
          fail(new Error('模型接口请求失败（请检查 Endpoint、网络或 Tampermonkey @connect 放行）'));
        },
        ontimeout() {
          fail(new Error('模型接口请求超时'));
        },
        onabort() {
          fail(new DOMException('Aborted', 'AbortError'));
        },
      };

      try {
        router = GM_xmlhttpRequest(details);
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
        return;
      }
      signal?.addEventListener(
        'abort',
        () => {
          aborted = true;
          try {
            router?.abort();
          } catch {
            // ignore
          }
          fail(new DOMException('Aborted', 'AbortError'));
        },
        { once: true },
      );
    })) as typeof fetch;
}

const gmFetchInstance = createGmFetch();

export function getGmFetch(): typeof fetch {
  return gmFetchInstance;
}

export function gmFetchBytesWithProgress(
  url: string,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    if (typeof GM_xmlhttpRequest !== 'function') {
      void fetch(url, { signal })
        .then(async (resp) => {
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          return new Uint8Array(await resp.arrayBuffer());
        })
        .then(resolve, reject);
      return;
    }
    let aborted = false;
    const req = GM_xmlhttpRequest({
      method: 'GET',
      url,
      responseType: 'arraybuffer',
      timeout: 120000,
      onprogress(ev: any) {
        if (!aborted && typeof ev?.loaded === 'number') {
          onProgress?.(ev.loaded, Number(ev.total) || 0);
        }
      },
      onload(ev: any) {
        if (aborted) return;
        const status = Number(ev?.status) || 200;
        if (status < 200 || status >= 400) {
          reject(new Error(`加载资源失败 HTTP ${status}: ${url}`));
          return;
        }
        const buf =
          ev?.response instanceof ArrayBuffer
            ? new Uint8Array(ev.response)
            : new TextEncoder().encode(String(ev?.responseText ?? ''));
        onProgress?.(buf.byteLength, buf.byteLength);
        resolve(buf);
      },
      onerror() {
        if (!aborted) reject(new Error(`加载资源失败: ${url}`));
      },
      ontimeout() {
        if (!aborted) reject(new Error(`加载资源超时: ${url}`));
      },
      onabort() {
        if (!aborted) reject(new DOMException('Aborted', 'AbortError'));
      },
    });
    signal?.addEventListener(
      'abort',
      () => {
        aborted = true;
        try {
          req?.abort();
        } catch {
          // ignore
        }
        reject(new DOMException('Aborted', 'AbortError'));
      },
      { once: true },
    );
  });
}

export async function gmTestConnection(overrides?: {
  profileId?: string;
  apiType?: LlmApiType;
  endpoint?: string;
  apiKey?: string;
  model?: string;
}) {
  return await testLlmConnection(gmFetchInstance, gmLoadSettings(), overrides);
}

export function gmResolveChatApiType(model?: string): LlmApiType {
  return resolveChatEndpoint(gmLoadSettings(), model).apiType;
}

export async function gmWebSearch(query: string, maxResults = 6) {
  return await performWebSearch(gmFetchInstance, query, maxResults);
}

export async function gmWebFetch(url: string, maxChars = 18000) {
  return await performWebFetch(gmFetchInstance, url, maxChars);
}

export async function gmGenerateImage(prompt: string, size?: '1024x1024' | '1024x1536' | '1536x1024') {
  const settings = gmLoadSettings();
  return await performImageGeneration(gmFetchInstance, settings, prompt, size || settings.imageSize || '1024x1024');
}

export async function gmOpenChatStreamResponse(
  model: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<Response> {
  return await openChatStreamResponse(gmFetchInstance, gmLoadSettings(), model, body, signal);
}
