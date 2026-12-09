import type { User } from '../contracts/index.ts';
import type {
  LlmApiType,
  PluginSettingsPatch,
  PublicPluginSettings,
  RuntimeLoadProgress,
  RuntimeStatusSnapshot,
  ShellRuntimeType,
  WebSearchResultItem,
} from './protocol.ts';

export interface StreamEventMessage {
  type: 'META' | 'CHUNK' | 'DONE' | 'ABORTED' | 'ERROR' | 'PORT_DISCONNECTED';
  requestId?: string;
  apiType?: LlmApiType;
  model?: string;
  text?: string;
  error?: string;
  status?: number;
}

export interface HostRuntimeBridge {
  readonly isGm: boolean;
  getUser(): User | null;
  getPublicSettings(): PublicPluginSettings;
  subscribeUser(cb: (user: User | null) => void): () => void;
  subscribeSettings(cb: (settings: PublicPluginSettings) => void): () => void;
  refreshPublicSettings(): Promise<PublicPluginSettings>;
  updateSettings(patch: PluginSettingsPatch): Promise<PublicPluginSettings>;
  testConnection(overrides?: {
    profileId?: string;
    apiType?: LlmApiType;
    endpoint?: string;
    apiKey?: string;
    model?: string;
  }): Promise<{ ok: boolean; latencyMs: number; model: string; replyPreview?: string; error?: string }>;
  webSearch(query: string, maxResults?: number): Promise<{ results: WebSearchResultItem[]; source: string }>;
  webFetch(url: string, maxChars?: number): Promise<{ url: string; title: string; contentType: string; text: string }>;
  generateImage(
    prompt: string,
    size?: '1024x1024' | '1024x1536' | '1536x1024',
  ): Promise<{ b64: string; mimeType: string; revisedPrompt?: string }>;
  fetchAssetBytes(
    url: string,
    options?: {
      signal?: AbortSignal;
      onProgress?: (loaded: number, total: number) => void;
    },
  ): Promise<Uint8Array>;
  reportTabState(snapshot: RuntimeStatusSnapshot): Promise<void>;
  getNativeFetch(): typeof fetch;
  getAssetsBaseUrl(): string;
  getVendorBaseUrl(): string;
  getKernelRuntimeUrl(): string;
  getKernelWasmUrl(): string;
  getInlineScriptWorker(): string | undefined;
  setLoadProgress(progress: RuntimeLoadProgress): void;
  openSettings(options?: { expandModels?: boolean }): void;
  updateRuntimeSummary(summary: {
    cloudFilesCount?: number;
    cloudFoldersCount?: number;
    localThreadsCount?: number;
    activeRuntimeDetail?: string;
  }): void;
}

export interface LoadedByokRuntimeApi {
  readonly version: string;
  activate(host: HostRuntimeBridge): Promise<void>;
  deactivate(): void;
  onSettingsChanged(settings: PublicPluginSettings): void;
  onUserChanged(user: User | null): void;
  handleFetch(url: URL, method: string, input: RequestInfo | URL, init?: RequestInit): Promise<Response | null>;
  createEventSource(
    target: typeof EventSource,
    args: [string | URL, EventSourceInit?],
    newTarget: Function,
  ): EventSource | null;
  handleXhrSend(
    xhr: XMLHttpRequest & { __byokMethod?: string; __byokUrl?: string },
    body?: Document | XMLHttpRequestBodyInit | null,
  ): boolean;
  patchSrcdoc(html: string): string;
  syncCloudCatalogNow(): Promise<{ filesCount: number; foldersCount: number }>;
  refreshModelsDomNow(): void;
  switchShellRuntime(runtime: ShellRuntimeType): Promise<void>;
  getKernelStatusSummary(): {
    status: string;
    detail: string;
    runtime: ShellRuntimeType;
  };
}

export interface KernelBootProgress {
  stage: string;
  loaded?: number;
  total?: number;
  detail?: string;
}

export interface KernelExecResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  truncated?: boolean;
}

export interface KernelVfsLike {
  readFile(path: string): Promise<{ path: string; type: string; content: string; data?: Uint8Array | ArrayBuffer; isBinary: boolean; updatedAt: number; mode?: number; mtime?: number; target?: string } | undefined>;
  readBytes(path: string): Promise<Uint8Array | undefined>;
  writeFiles(inputs: Array<Record<string, unknown>>, signal?: AbortSignal): Promise<unknown[]>;
  listNodes(): Promise<Array<{ path: string; size: number; type: string; isBinary: boolean; updatedAt: number; mode?: number; mtime?: number; target?: string }>>;
  totalSize(): Promise<number>;
  descriptor(file: Record<string, unknown>): { path: string; size: number; type: string; isBinary: boolean; updatedAt: number; mode?: number; mtime?: number; target?: string };
  onFilesChanged(listener: (files: Array<Record<string, unknown>>) => void): () => void;
  getBackend(): string;
}

export interface LoadedKernelRuntimeApi {
  probeSupport(): Promise<{
    ok: boolean;
    wasm: boolean;
    bigint: boolean;
    jspi: boolean;
    memory64: boolean;
    crossOriginIsolated: boolean;
    problems: string[];
  }>;
  createKernelSession(options: {
    vfs: KernelVfsLike;
    wasmBytes: Uint8Array;
    getWorkspaceInfo: () => Record<string, unknown>;
    onProgress: (p: KernelBootProgress) => void;
    onLog?: (line: string) => void;
    signal?: AbortSignal;
  }): Promise<{
    transport: string;
    memoryMiB: number;
    exec(command: string, execOptions?: { cwd?: string; timeout_ms?: number; signal?: AbortSignal }): Promise<KernelExecResult>;
    dispose(): void;
  }>;
}
