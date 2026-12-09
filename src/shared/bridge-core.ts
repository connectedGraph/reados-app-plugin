import { pageWin } from '../main/page-window.ts';
import {
  BRIDGE_CHANNEL,
  DEFAULT_PLUGIN_SETTINGS,
  type LlmApiType,
  type PluginSettingsPatch,
  type PublicPluginSettings,
  type RpcAction,
  type RuntimeLoadProgress,
  type RuntimeStatusSnapshot,
} from './protocol.ts';
import { toPublicPluginSettings } from './protocol.ts';

interface PendingRpc {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: number;
}

type LocalRpcExecutor = (action: RpcAction) => Promise<unknown>;

const pendingRpcs = new Map<string, PendingRpc>();
const settingsListeners = new Set<(settings: PublicPluginSettings) => void>();
const openSettingsListeners = new Set<(opts?: { expandModels?: boolean }) => void>();
const loadProgressListeners = new Set<(progress: RuntimeLoadProgress) => void>();
const runtimeCountsListeners = new Set<(counts: { cloudFilesCount: number; cloudFoldersCount: number; localThreadsCount: number }) => void>();
const userUpdatedListeners = new Set<(user: unknown) => void>();

let localRpcExecutor: LocalRpcExecutor | null = null;
let gmHostFlag = false;
let bridgeListenerInstalled = false;
let rpcSeq = 0;
const BUNDLE_ID = `${Math.random().toString(36).slice(2, 8)}-${Date.now().toString(36)}`;

export function setIsGmUserScriptEnvironment(isGm: boolean): void {
  gmHostFlag = isGm;
  try {
    if (pageWin.document?.documentElement) {
      pageWin.document.documentElement.dataset.readosPluginHost = isGm ? 'userscript' : 'extension';
    }
  } catch {
    // ignore
  }
}

export function isGmUserScriptEnvironment(): boolean {
  if (gmHostFlag) return true;
  try {
    return pageWin.document?.documentElement?.dataset?.readosPluginHost === 'userscript';
  } catch {
    return false;
  }
}

let currentSettings: PublicPluginSettings = (() => {
  const raw = pageWin.document?.documentElement?.dataset?.readosPluginSettings;
  if (raw) {
    try {
      return JSON.parse(raw) as PublicPluginSettings;
    } catch {
      // fall back to default
    }
  }
  return toPublicPluginSettings(DEFAULT_PLUGIN_SETTINGS);
})();

let currentLoadProgress: RuntimeLoadProgress = {
  phase: 'idle',
  progress: 0,
  runtime: currentSettings.shellRuntime,
  message: '',
};

export function registerLocalRpcExecutor(executor: LocalRpcExecutor | null): void {
  localRpcExecutor = executor;
}

export function notifySettingsListeners(next: PublicPluginSettings): void {
  currentSettings = next;
  try {
    if (pageWin.document?.documentElement) {
      pageWin.document.documentElement.dataset.readosPluginSettings = JSON.stringify(next);
    }
  } catch {
    // ignore readonly dataset
  }
  for (const listener of settingsListeners) {
    try {
      listener(currentSettings);
    } catch {
      // ignore
    }
  }
}

export function setRuntimeLoadProgress(next: RuntimeLoadProgress, broadcast = true): void {
  currentLoadProgress = next;
  for (const listener of loadProgressListeners) {
    try {
      listener(currentLoadProgress);
    } catch {
      // ignore
    }
  }
  if (broadcast) {
    try {
      pageWin.postMessage(
        { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'LOAD_PROGRESS', progress: next, senderBundleId: BUNDLE_ID },
        pageWin.location.origin,
      );
    } catch {
      // ignore
    }
  }
}

export function broadcastOpenSettings(opts?: { expandModels?: boolean }): void {
  emitOpenSettings(opts);
  try {
    pageWin.postMessage(
      { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'OPEN_SETTINGS', options: opts, senderBundleId: BUNDLE_ID },
      pageWin.location.origin,
    );
  } catch {
    // ignore
  }
}

export function broadcastRuntimeCounts(counts: {
  cloudFilesCount: number;
  cloudFoldersCount: number;
  localThreadsCount: number;
}): void {
  for (const listener of runtimeCountsListeners) {
    try {
      listener(counts);
    } catch {
      // ignore
    }
  }
  try {
    pageWin.postMessage(
      { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'RUNTIME_COUNTS', counts, senderBundleId: BUNDLE_ID },
      pageWin.location.origin,
    );
  } catch {
    // ignore
  }
}

export function subscribeRuntimeCounts(
  listener: (counts: { cloudFilesCount: number; cloudFoldersCount: number; localThreadsCount: number }) => void,
): () => void {
  runtimeCountsListeners.add(listener);
  return () => {
    runtimeCountsListeners.delete(listener);
  };
}

export function subscribeUserUpdates(listener: (user: unknown) => void): () => void {
  userUpdatedListeners.add(listener);
  return () => {
    userUpdatedListeners.delete(listener);
  };
}

export function getRuntimeLoadProgress(): RuntimeLoadProgress {
  return currentLoadProgress;
}

export function subscribeRuntimeLoadProgress(listener: (p: RuntimeLoadProgress) => void): () => void {
  loadProgressListeners.add(listener);
  try {
    listener(currentLoadProgress);
  } catch {
    // ignore
  }
  return () => {
    loadProgressListeners.delete(listener);
  };
}

export function emitOpenSettings(opts?: { expandModels?: boolean }): void {
  for (const listener of openSettingsListeners) {
    try {
      listener(opts);
    } catch {
      // ignore
    }
  }
}

export function nextBridgeSeq(prefix = 'rpc'): string {
  return `${prefix}-${++rpcSeq}-${Date.now().toString(36)}`;
}

const extraBridgeHandlers = new Set<(data: Record<string, unknown>) => void>();

export function subscribeBridgeToMainMessages(handler: (data: Record<string, unknown>) => void): () => void {
  ensureBridgeListenerInstalled();
  extraBridgeHandlers.add(handler);
  return () => {
    extraBridgeHandlers.delete(handler);
  };
}

export function ensureBridgeListenerInstalled(): void {
  // Each independent bundle (Tier-1 shell vs lazy Tier-2 byok-runtime) maintains its own
  // listener & handler tables (`pendingRpcs`, `extraBridgeHandlers`, `settingsListeners`, etc.).
  if (bridgeListenerInstalled) return;
  bridgeListenerInstalled = true;

  pageWin.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== pageWin || event.origin !== pageWin.location.origin) return;
    const data = event.data;
    if (!data || typeof data !== 'object' || data.channel !== BRIDGE_CHANNEL || data.direction !== 'to-main') {
      return;
    }

    if (data.kind === 'SETTINGS_UPDATED' && data.settings) {
      notifySettingsListeners(data.settings as PublicPluginSettings);
      return;
    }

    if (data.kind === 'OPEN_SETTINGS') {
      if (data.senderBundleId === BUNDLE_ID) return;
      emitOpenSettings(data.options as { expandModels?: boolean } | undefined);
      return;
    }

    if (data.kind === 'LOAD_PROGRESS' && data.progress) {
      if (data.senderBundleId === BUNDLE_ID) return;
      setRuntimeLoadProgress(data.progress as RuntimeLoadProgress, false);
      return;
    }

    if (data.kind === 'RUNTIME_COUNTS' && data.counts) {
      if (data.senderBundleId === BUNDLE_ID) return;
      for (const l of runtimeCountsListeners) {
        try {
          l(data.counts as { cloudFilesCount: number; cloudFoldersCount: number; localThreadsCount: number });
        } catch {
          // ignore
        }
      }
      return;
    }

    if (data.kind === 'USER_UPDATED' && 'user' in data) {
      for (const l of userUpdatedListeners) {
        try {
          l(data.user);
        } catch {
          // ignore
        }
      }
      return;
    }

    if (data.kind === 'RPC_RESULT' && typeof data.reqId === 'string') {
      const pending = pendingRpcs.get(data.reqId);
      if (!pending) return;
      pageWin.clearTimeout(pending.timer);
      pendingRpcs.delete(data.reqId);
      pending.resolve(data.result);
      return;
    }

    for (const handler of extraBridgeHandlers) {
      try {
        handler(data as Record<string, unknown>);
      } catch {
        // ignore handler error
      }
    }
  });
}

ensureBridgeListenerInstalled();

export function getPublicSettingsSnapshot(): PublicPluginSettings {
  const raw = pageWin.document?.documentElement?.dataset?.readosPluginSettings;
  if (raw) {
    try {
      currentSettings = JSON.parse(raw) as PublicPluginSettings;
    } catch {
      // keep current
    }
  }
  return currentSettings;
}

export function subscribeSettingsUpdates(listener: (settings: PublicPluginSettings) => void): () => void {
  settingsListeners.add(listener);
  return () => {
    settingsListeners.delete(listener);
  };
}

export function subscribeOpenSettingsRequests(listener: (opts?: { expandModels?: boolean }) => void): () => void {
  openSettingsListeners.add(listener);
  return () => {
    openSettingsListeners.delete(listener);
  };
}

export function getAssetsBaseUrl(): string {
  return pageWin.document?.documentElement?.dataset?.readosPluginAssets || '';
}

export function getVendorBaseUrl(): string {
  return pageWin.document?.documentElement?.dataset?.readosPluginVendor || '';
}

export function getRuntimeScriptUrl(): string {
  return pageWin.document?.documentElement?.dataset?.readosPluginRuntimeUrl || '';
}

export function getKernelScriptUrl(): string {
  return pageWin.document?.documentElement?.dataset?.readosPluginKernelUrl || '';
}

export function getKernelWasmUrl(): string {
  return pageWin.document?.documentElement?.dataset?.readosPluginKernelWasmUrl || '';
}

export async function rpcCall<T = Record<string, unknown>>(action: RpcAction, timeoutMs = 45000): Promise<T> {
  if (localRpcExecutor) {
    return (await localRpcExecutor(action)) as T;
  }
  ensureBridgeListenerInstalled();
  const reqId = nextBridgeSeq('rpc');
  return new Promise<T>((resolve, reject) => {
    const timer = pageWin.setTimeout(() => {
      pendingRpcs.delete(reqId);
      reject(new Error(`扩展通信超时 (${action.type})`));
    }, timeoutMs);
    pendingRpcs.set(reqId, { resolve, reject, timer });
    pageWin.postMessage(
      {
        channel: BRIDGE_CHANNEL,
        direction: 'to-isolated',
        kind: 'RPC',
        reqId,
        action,
      },
      pageWin.location.origin,
    );
  });
}

export async function refreshPublicSettings(): Promise<PublicPluginSettings> {
  const res = await rpcCall<{ ok: boolean; settings?: PublicPluginSettings }>({ type: 'GET_PUBLIC_SETTINGS' });
  if (res?.ok && res.settings) {
    notifySettingsListeners(res.settings);
  }
  return currentSettings;
}

export async function updatePluginSettings(patch: PluginSettingsPatch): Promise<PublicPluginSettings> {
  const res = await rpcCall<{ ok: boolean; publicSettings?: PublicPluginSettings; error?: string }>({
    type: 'UPDATE_SETTINGS',
    patch,
  });
  if (!res?.ok) throw new Error(res?.error || '保存插件设置失败');
  if (res.publicSettings) {
    notifySettingsListeners(res.publicSettings);
  }
  return currentSettings;
}

export async function reportTabState(snapshot: RuntimeStatusSnapshot): Promise<void> {
  if (localRpcExecutor) return;
  try {
    await rpcCall({ type: 'REPORT_TAB_STATE', snapshot }, 5000);
  } catch {
    // Non-fatal telemetry
  }
}

export async function testConnectionViaExtension(overrides?: {
  profileId?: string;
  apiType?: LlmApiType;
  endpoint?: string;
  apiKey?: string;
  model?: string;
}): Promise<{ ok: boolean; latencyMs: number; model: string; replyPreview?: string; error?: string }> {
  return await rpcCall({ type: 'TEST_CONNECTION', overrides }, 25000);
}
