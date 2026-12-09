import type { User } from '../contracts/index.ts';
import dilHostExtFallback from '../../public/vendor/reados/reados-dil-host-extensions.js?raw';
import {
  broadcastOpenSettings,
  fetchAssetBytesViaBridge,
  getPublicSettingsSnapshot,
  getVendorBaseUrl,
  notifySettingsListeners,
  setRuntimeLoadProgress,
  subscribeBridgeToMainMessages,
  subscribeSettingsUpdates,
} from './bridge-client.ts';
import {
  BRIDGE_CHANNEL,
  type PublicPluginSettings,
  type ShellRuntimeType,
} from '../shared/protocol.ts';
import type { LoadedByokRuntimeApi } from '../shared/runtime-host-contract.ts';
import { agentRuntime } from './agent-runtime.ts';
import { decodeLocalMediaTicket, resolveUrlToDataUrlForIframe, routeLocalPluginRequest } from './api-router.ts';
import { authPluginGate } from './auth-state.ts';
import { getCloudCatalog, getNativeFetch, getOrCreateCloudVfs, refreshCloudCatalog, setNativeFetch, updateCloudCatalog } from './cloud-vfs-bridge.ts';
import { LocalThreadEventSource, sharedThreadEventBus } from './event-bus.ts';
import { modelPickerDom } from './model-picker-dom.ts';
import { pageWin } from './page-window.ts';
import { getCapturedNativeFetch } from './runtime-hooks.ts';
import { saveChatAttachment } from './storage.ts';

let dilIconsExtSource = '';
let dilHostExtSource = dilHostExtFallback || '';
let dilPreloaded = false;
let iframeMsgListenerInstalled = false;
let bridgeSyncListenerInstalled = false;

async function preloadDilExtensionsOnce(): Promise<void> {
  if (dilPreloaded) return;
  dilPreloaded = true;
  if (dilHostExtSource) {
    authPluginGate.setDilExtendedLoaded(true);
  }
  const vendorBase = getVendorBaseUrl();
  if (!vendorBase) return;
  const nativeFetch = getNativeFetch();
  const dec = new TextDecoder('utf-8', { fatal: false });
  try {
    const [iconsBytes, hostBytes] = await Promise.all([
      fetchAssetBytesViaBridge(new URL('reados-dil-icons-extended.js', vendorBase).href, nativeFetch).catch(() => null),
      fetchAssetBytesViaBridge(new URL('reados-dil-host-extensions.js', vendorBase).href, nativeFetch).catch(() => null),
    ]);
    if (iconsBytes) dilIconsExtSource = dec.decode(iconsBytes);
    if (hostBytes) dilHostExtSource = dec.decode(hostBytes);
    if (dilIconsExtSource || dilHostExtSource) {
      authPluginGate.setDilExtendedLoaded(true);
    }
  } catch {
    // Non-fatal
  }
}

function buildIframeBridgeScript(): string {
  const safeExtIcons = dilIconsExtSource.replace(/<\/script/gi, '<\\/script');
  const safeExtHost = dilHostExtSource.replace(/<\/script/gi, '<\\/script');
  return `<script data-reados-byok-frame="1">
(function(){
  if(window.__readosByokFrameBridge)return;
  window.__readosByokFrameBridge=true;
  var pending=new Map(),seq=0;
  function requestDataUrl(url){
    return new Promise(function(resolve){
      var id='m-'+(++seq)+'-'+Date.now().toString(36);
      var timer=setTimeout(function(){pending.delete(id);resolve(null);},8000);
      pending.set(id,function(dataUrl){clearTimeout(timer);resolve(dataUrl);});
      try{window.parent.postMessage({channel:'reados-byok-media-v1',reqId:id,url:url},'*');}catch{clearTimeout(timer);resolve(null);}
    });
  }
  window.addEventListener('message',function(ev){
    var d=ev.data;
    if(!d||typeof d!=='object'||d.channel!=='reados-byok-media-v1')return;
    var cb=pending.get(d.reqId);
    if(cb){pending.delete(d.reqId);cb(d.dataUrl||null);}
  });
  function rewriteMedia(el){
    if(!el||el.nodeType!==1)return;
    var src=el.getAttribute('src')||'';
    if(!src)return;
    if(src.indexOf('/api/media/local_')!==-1||src.indexOf('/api/artifacts/content')!==-1){
      if(el.dataset.byokResolved===src)return;
      el.dataset.byokResolved=src;
      requestDataUrl(src).then(function(dataUrl){if(dataUrl)el.setAttribute('src',dataUrl);});
    }
  }
  function scanTree(root){
    if(!root||!root.querySelectorAll)return;
    var els=root.querySelectorAll('img[src],video[src],audio[src],source[src]');
    for(var i=0;i<els.length;i++)rewriteMedia(els[i]);
  }
  document.addEventListener('DOMContentLoaded',function(){
    try{${safeExtIcons}}catch(e){console.warn('[reados-plugin] dil-icons-ext err',e);}
    try{${safeExtHost}}catch(e){console.warn('[reados-plugin] dil-host-ext err',e);}
    scanTree(document);
    try{
      var obs=new MutationObserver(function(muts){
        for(var i=0;i<muts.length;i++){
          var m=muts[i];
          if(m.type==='attributes'&&m.target)rewriteMedia(m.target);
          if(m.addedNodes){for(var j=0;j<m.addedNodes.length;j++)scanTree(m.addedNodes[j]);}
        }
      });
      obs.observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['src']});
    }catch{}
  });
})();
</script>`;
}

function patchSrcdocHtml(html: string): string {
  if (!authPluginGate.isActive()) return html;
  if (!html || typeof html !== 'string') return html;
  if (!html.includes('reados') && !html.includes('/api/media/') && !html.includes('/api/artifacts/')) {
    return html;
  }
  if (html.includes('data-reados-byok-frame="1"')) return html;
  const snippet = buildIframeBridgeScript();
  const headMatch = /<head[^>]*>/i.exec(html);
  if (headMatch) {
    const idx = headMatch.index + headMatch[0].length;
    return html.slice(0, idx) + snippet + html.slice(idx);
  }
  return snippet + html;
}

function ensureIframeMediaListener(): void {
  if (iframeMsgListenerInstalled) return;
  iframeMsgListenerInstalled = true;
  pageWin.addEventListener('message', (ev: MessageEvent) => {
    const data = ev.data;
    if (!data || typeof data !== 'object' || data.channel !== 'reados-byok-media-v1' || typeof data.url !== 'string') {
      return;
    }
    if (!authPluginGate.isActive()) return;
    void resolveUrlToDataUrlForIframe(data.url).then((dataUrl) => {
      try {
        (ev.source as Window | null)?.postMessage(
          {
            channel: 'reados-byok-media-v1',
            reqId: data.reqId,
            dataUrl,
          },
          '*',
        );
      } catch {
        // Ignore detached iframe
      }
    });
  });
}

let unsubSettingsInRuntime: (() => void) | null = null;
let lastObservedRuntime: ShellRuntimeType = getPublicSettingsSnapshot().shellRuntime;

function syncBootstrapSeed(): void {
  const w = pageWin as unknown as Record<string, unknown>;
  const seed = w.__readosByokBootstrapSeed as { user?: User | null; settings?: PublicPluginSettings } | undefined;
  if (seed?.settings) {
    notifySettingsListeners(seed.settings);
    lastObservedRuntime = seed.settings.shellRuntime;
  }
  if (seed?.user) {
    authPluginGate.setUser(seed.user, false);
  }
}

const runtimeApi: LoadedByokRuntimeApi = {
  version: '0.2.0',

  async activate() {
    setNativeFetch(getCapturedNativeFetch());
    syncBootstrapSeed();
    ensureIframeMediaListener();

    if (!bridgeSyncListenerInstalled) {
      bridgeSyncListenerInstalled = true;
      subscribeBridgeToMainMessages((data) => {
        if (data.kind === 'SYNC_CATALOG_REQ') {
          void runtimeApi
            .syncCloudCatalogNow()
            .then((counts) => {
              pageWin.postMessage(
                { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'SYNC_CATALOG_RES', reqId: data.reqId, ok: true, ...counts },
                pageWin.location.origin,
              );
            })
            .catch((err) => {
              pageWin.postMessage(
                {
                  channel: BRIDGE_CHANNEL,
                  direction: 'to-main',
                  kind: 'SYNC_CATALOG_RES',
                  reqId: data.reqId,
                  ok: false,
                  error: err instanceof Error ? err.message : String(err),
                },
                pageWin.location.origin,
              );
            });
        } else if (data.kind === 'REFRESH_MODELS_DOM') {
          runtimeApi.refreshModelsDomNow();
        } else if (data.kind === 'DEACTIVATE_RUNTIME') {
          runtimeApi.deactivate();
        }
      });
    }

    if (!unsubSettingsInRuntime) {
      unsubSettingsInRuntime = subscribeSettingsUpdates((next) => {
        if (!next.enabled) {
          runtimeApi.deactivate();
          return;
        }
        if (next.shellRuntime !== lastObservedRuntime) {
          lastObservedRuntime = next.shellRuntime;
          void runtimeApi.switchShellRuntime(next.shellRuntime);
        }
      });
    }

    void preloadDilExtensionsOnce();
    modelPickerDom.init(() => broadcastOpenSettings({ expandModels: true }));
    modelPickerDom.refreshNow();

    const user = authPluginGate.getUser();
    const settings = getPublicSettingsSnapshot();
    lastObservedRuntime = settings.shellRuntime;

    if (user && !getCloudCatalog(user.id)) {
      const cachedLib = (pageWin as unknown as {
        __readosLastCloudLibrary?: { userId?: string; view?: import('../contracts/index.ts').LibraryView };
      }).__readosLastCloudLibrary;
      if (cachedLib?.view && (!cachedLib.userId || cachedLib.userId === user.id)) {
        const idx = updateCloudCatalog(user.id, cachedLib.view);
        authPluginGate.updateRuntimeCounts({
          cloudFilesCount: idx.files.length,
          cloudFoldersCount: idx.folders.length,
        });
      } else {
        void refreshCloudCatalog(user.id)
          .then((idx) => {
            authPluginGate.updateRuntimeCounts({
              cloudFilesCount: idx.files.length,
              cloudFoldersCount: idx.folders.length,
            });
          })
          .catch(() => undefined);
      }
    }

    if (settings.shellRuntime === 'kernel' && user && authPluginGate.isActive()) {
      const vfs = getOrCreateCloudVfs(user);
      void agentRuntime.ensureKernelBooted(user, vfs);
    } else {
      setRuntimeLoadProgress({
        phase: 'ready',
        progress: 100,
        runtime: settings.shellRuntime,
        message: 'BYOK 免费版已激活 (JS Runtime)',
        detail: '轻量 just-bash 运行时就绪 · 按需共享云端资料库',
      });
    }
  },

  deactivate() {
    modelPickerDom.destroy();
    agentRuntime.disposeAll();
    setRuntimeLoadProgress({
      phase: 'idle',
      progress: 0,
      runtime: getPublicSettingsSnapshot().shellRuntime,
      message: '',
    });
  },

  onSettingsChanged(settings) {
    notifySettingsListeners(settings);
  },

  onUserChanged(user) {
    authPluginGate.setUser(user, false);
  },

  async handleFetch(url, method, input, init) {
    return await routeLocalPluginRequest(url, method, input, init);
  },

  createEventSource(target, args, newTarget) {
    const [url] = args;
    const rawUrl = typeof url === 'string' ? url : url.toString();
    let parsed: URL | null = null;
    try {
      parsed = new URL(rawUrl, pageWin.location.origin);
    } catch {
      parsed = null;
    }
    if (parsed && parsed.origin === pageWin.location.origin) {
      const m = /^\/api\/threads\/([^/]+)\/events$/.exec(parsed.pathname);
      if (m) {
        const threadId = decodeURIComponent(m[1]);
        const after = parsed.searchParams.get('after');
        return new LocalThreadEventSource(rawUrl, sharedThreadEventBus, threadId, after);
      }
    }
    return null;
  },

  handleXhrSend(xhr, body) {
    if (xhr.__byokMethod !== 'POST' || !xhr.__byokUrl) return false;
    let parsed: URL | null = null;
    try {
      parsed = new URL(xhr.__byokUrl, pageWin.location.origin);
    } catch {
      parsed = null;
    }
    if (parsed && parsed.origin === pageWin.location.origin && parsed.pathname === '/api/chat-attachments' && body instanceof FormData) {
      const fileEntry = body.get('file');
      const user = authPluginGate.getUser();
      if (fileEntry instanceof File && user) {
        void (async () => {
          try {
            const bytes = new Uint8Array(await fileEntry.arrayBuffer());
            const parts: string[] = [];
            for (let i = 0; i < bytes.length; i += 8192) {
              parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
            }
            const b64 = btoa(parts.join(''));
            const id = `att-${crypto.randomUUID()}`;
            const mimeType = fileEntry.type || 'application/octet-stream';
            const sandboxPath = `/workspace/attachments/${id}/${fileEntry.name}`;
            await saveChatAttachment({
              id,
              userId: user.id,
              name: fileEntry.name,
              mimeType,
              size: fileEntry.size,
              sandboxPath,
              b64,
              createdAt: Date.now(),
            });
            await getOrCreateCloudVfs(user).writeBinary(`attachments/${id}/${fileEntry.name}`, bytes, mimeType);
            const payload = JSON.stringify({
              file: {
                id,
                name: fileEntry.name,
                mimeType,
                size: fileEntry.size,
                kind: mimeType.startsWith('image/')
                  ? 'image'
                  : mimeType === 'application/pdf'
                    ? 'pdf'
                    : mimeType.startsWith('text/')
                      ? 'text'
                      : 'other',
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
                relativePath: `attachments/${id}/${fileEntry.name}`,
                contentRevision: 'local-1',
                sandboxPath,
                storage: 'chat_attachment',
              },
            });
            xhr.upload?.dispatchEvent?.(new pageWin.ProgressEvent('progress', { loaded: fileEntry.size, total: fileEntry.size, lengthComputable: true }));
            Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
            Object.defineProperty(xhr, 'status', { value: 201, configurable: true });
            Object.defineProperty(xhr, 'statusText', { value: 'Created', configurable: true });
            Object.defineProperty(xhr, 'responseText', { value: payload, configurable: true });
            Object.defineProperty(xhr, 'response', { value: payload, configurable: true });
            xhr.onreadystatechange?.(new pageWin.Event('readystatechange'));
            xhr.onload?.(new pageWin.ProgressEvent('load'));
            xhr.dispatchEvent(new pageWin.ProgressEvent('load'));
          } catch {
            Object.defineProperty(xhr, 'readyState', { value: 4, configurable: true });
            Object.defineProperty(xhr, 'status', { value: 500, configurable: true });
            xhr.onerror?.(new pageWin.ProgressEvent('error'));
          }
        })();
        return true;
      }
    }
    return false;
  },

  patchSrcdoc(html) {
    return patchSrcdocHtml(html);
  },

  async syncCloudCatalogNow() {
    const user = authPluginGate.getUser();
    if (!user) return { filesCount: 0, foldersCount: 0 };
    const idx = await refreshCloudCatalog(user.id);
    authPluginGate.updateRuntimeCounts({
      cloudFilesCount: idx.files.length,
      cloudFoldersCount: idx.folders.length,
    });
    return { filesCount: idx.files.length, foldersCount: idx.folders.length };
  },

  refreshModelsDomNow() {
    modelPickerDom.refreshNow();
  },

  async switchShellRuntime(runtime) {
    const user = authPluginGate.getUser();
    if (runtime === 'js') {
      agentRuntime.disposeKernelSession();
      setRuntimeLoadProgress({
        phase: 'ready',
        progress: 100,
        runtime: 'js',
        message: '已切换为 JS Runtime (just-bash 轻量极速)',
      });
      return;
    }
    if (runtime === 'kernel' && user && authPluginGate.isActive()) {
      const vfs = getOrCreateCloudVfs(user);
      await agentRuntime.ensureKernelBooted(user, vfs);
    }
  },

  getKernelStatusSummary() {
    return agentRuntime.getKernelStatusSummary();
  },
};

const w = pageWin as unknown as Record<string, unknown>;
w.__readosByokLoadedRuntime = runtimeApi;
const resolveWaiter = w.__readosByokResolveRuntime as ((api: LoadedByokRuntimeApi) => void) | undefined;
if (typeof resolveWaiter === 'function') {
  delete w.__readosByokResolveRuntime;
  resolveWaiter(runtimeApi);
}

export { decodeLocalMediaTicket };
