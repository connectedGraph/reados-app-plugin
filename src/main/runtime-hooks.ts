import type { User } from '../contracts/index.ts';
import type { LoadedByokRuntimeApi } from '../shared/runtime-host-contract.ts';
import { authPluginGate } from './auth-state.ts';
import { wrapLibraryResponse } from './library-accelerator.ts';
import { pageWin } from './page-window.ts';

type EnsureRuntimeFn = () => Promise<LoadedByokRuntimeApi | null>;

async function observeAuthResponse(url: URL, method: string, resp: Response): Promise<void> {
  const p = url.pathname;
  const upper = method.toUpperCase();
  if (p === '/api/auth/logout' && upper === 'POST') {
    if (resp.ok) {
      authPluginGate.setUser(null);
    }
    return;
  }

  if (
    (p === '/api/auth/me' && upper === 'GET') ||
    (p === '/api/auth/login' && upper === 'POST') ||
    (p === '/api/auth/register/verify' && upper === 'POST')
  ) {
    try {
      const json = (await resp.clone().json()) as { user?: User | null } | null;
      if (json && 'user' in json) {
        authPluginGate.setUser(json.user ?? null);
      }
    } catch {
      // ignore non-json responses
    }
  }
}

export function getCapturedNativeFetch(): typeof fetch {
  const w = pageWin as unknown as Record<string, unknown>;
  const captured = w.__readosByokNativeFetch as typeof fetch | undefined;
  return captured || pageWin.fetch.bind(pageWin);
}

export function getLoadedRuntimeApi(): LoadedByokRuntimeApi | null {
  const w = pageWin as unknown as Record<string, unknown>;
  return (w.__readosByokLoadedRuntime as LoadedByokRuntimeApi | undefined) || null;
}

/**
 * Installs lightweight `document_start` hooks that pass everything through untouched
 * (`~0ms` overhead) whenever `!authPluginGate.isActive()`.
 * Only when authenticated inside `/app` AND user opted into Free BYOK Mode (`enabled: true`)
 * does it lazily load Tier 2 (`assets/byok-runtime.js`) and delegate `/api/*` interception.
 */
export function installLightweightHooks(ensureRuntimeLoaded: EnsureRuntimeFn): void {
  const w = pageWin as unknown as Record<string, unknown>;
  if (w.__readosPluginInterceptorsInstalled) return;
  w.__readosPluginInterceptorsInstalled = true;

  const origFetch = pageWin.fetch.bind(pageWin);
  w.__readosByokNativeFetch = origFetch;

  // 1. Lightweight window.fetch hook
  pageWin.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    let parsed: URL;
    try {
      parsed = new URL(rawUrl, pageWin.location.origin);
    } catch {
      return origFetch(input, init);
    }

    if (parsed.origin !== pageWin.location.origin) {
      return origFetch(input, init);
    }

    const method = (init?.method || (input instanceof Request ? input.method : 'GET')).toUpperCase();

    if (parsed.pathname.startsWith('/api/auth/')) {
      const resp = await origFetch(input, init);
      await observeAuthResponse(parsed, method, resp);
      return resp;
    }

    // Strict Opt-In Gate: untouched native ReadOS when disabled or unauthenticated!
    if (authPluginGate.isActive() && parsed.pathname.startsWith('/api/')) {
      const rt = getLoadedRuntimeApi() || (await ensureRuntimeLoaded());
      if (rt && authPluginGate.isActive()) {
        const handled = await rt.handleFetch(parsed, method, input, init);
        if (handled) return handled;
      }
    }

    // Invalidate cached cloud library snapshot on any real cloud file/folder mutation
    if (
      method !== 'GET' &&
      method !== 'HEAD' &&
      (parsed.pathname.startsWith('/api/files') || parsed.pathname.startsWith('/api/library'))
    ) {
      delete w.__readosLastCloudLibrary;
    }

    const resp = await origFetch(input, init);

    // Zero-overhead O(1) accelerator for ReadOS `/api/library*` payloads (works in BOTH Native & BYOK modes!)
    if (resp.ok && (parsed.pathname === '/api/library' || parsed.pathname.startsWith('/api/library/'))) {
      const isLibraryGet = parsed.pathname === '/api/library' && method === 'GET';
      return wrapLibraryResponse(
        resp,
        isLibraryGet
          ? (data) => {
              if (data && typeof data === 'object' && Array.isArray((data as { files?: unknown }).files)) {
                w.__readosLastCloudLibrary = {
                  userId: authPluginGate.getUser()?.id || '',
                  view: data,
                  fetchedAt: Date.now(),
                };
              }
            }
          : undefined,
      );
    }

    return resp;
  };

  // 2. Lightweight EventSource proxy
  const OrigEventSource = pageWin.EventSource;
  pageWin.EventSource = new Proxy(OrigEventSource, {
    construct(target, args: [string | URL, EventSourceInit?], newTarget) {
      const [url, eventSourceInitDict] = args;
      const rawUrl = typeof url === 'string' ? url : url.toString();
      if (authPluginGate.isActive()) {
        const rt = getLoadedRuntimeApi();
        if (rt) {
          const customEs = rt.createEventSource(target, args, newTarget);
          if (customEs) return customEs;
        }
      }
      return Reflect.construct(target, [rawUrl, eventSourceInitDict], newTarget);
    },
  });

  // 3. Lightweight XMLHttpRequest wrapper (active ONLY for BYOK chat attachment uploads)
  const PageXHR = pageWin.XMLHttpRequest;
  const origXhrOpen = PageXHR.prototype.open;
  const origXhrSend = PageXHR.prototype.send;

  PageXHR.prototype.open = function (
    this: XMLHttpRequest & { __byokMethod?: string; __byokUrl?: string },
    method: string,
    url: string | URL,
    async?: boolean,
    username?: string | null,
    password?: string | null,
  ) {
    this.__byokMethod = method.toUpperCase();
    this.__byokUrl = typeof url === 'string' ? url : url.toString();
    return origXhrOpen.call(this, method, url as string, async ?? true, username, password);
  };

  PageXHR.prototype.send = function (
    this: XMLHttpRequest & { __byokMethod?: string; __byokUrl?: string },
    body?: Document | XMLHttpRequestBodyInit | null,
  ) {
    if (authPluginGate.isActive() && this.__byokMethod === 'POST' && this.__byokUrl) {
      const rt = getLoadedRuntimeApi();
      if (rt && rt.handleXhrSend(this, body)) {
        return;
      }
    }
    return origXhrSend.call(this, body);
  };

  // 4. Lightweight HTMLIFrameElement srcdoc patch (no-op unless active runtime loaded)
  const srcdocDesc = Object.getOwnPropertyDescriptor(pageWin.HTMLIFrameElement.prototype, 'srcdoc');
  if (srcdocDesc && srcdocDesc.set && srcdocDesc.get) {
    const origSet = srcdocDesc.set;
    const origGet = srcdocDesc.get;
    Object.defineProperty(pageWin.HTMLIFrameElement.prototype, 'srcdoc', {
      configurable: true,
      enumerable: srcdocDesc.enumerable ?? true,
      get() {
        return origGet.call(this);
      },
      set(val: string) {
        const rt = authPluginGate.isActive() ? getLoadedRuntimeApi() : null;
        return origSet.call(this, rt ? rt.patchSrcdoc(val) : val);
      },
    });
  }

  const origSetAttribute = pageWin.Element.prototype.setAttribute;
  pageWin.Element.prototype.setAttribute = function (name: string, value: string) {
    if (authPluginGate.isActive() && this instanceof pageWin.HTMLIFrameElement && name.toLowerCase() === 'srcdoc') {
      const rt = getLoadedRuntimeApi();
      if (rt) {
        return origSetAttribute.call(this, name, rt.patchSrcdoc(value));
      }
    }
    return origSetAttribute.call(this, name, value);
  };
}
