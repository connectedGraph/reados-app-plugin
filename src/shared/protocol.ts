export type ReasoningEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max' | 'ultra';
export type VerbosityLevel = 'low' | 'medium' | 'high';
export type LlmApiType = 'chat_completions' | 'anthropic' | 'responses';
export type ShellRuntimeType = 'js' | 'kernel';

export function normalizeShellRuntime(raw: unknown): ShellRuntimeType {
  return raw === 'kernel' ? 'kernel' : 'js';
}

export interface RuntimeLoadProgress {
  phase: 'idle' | 'loading-engine' | 'loading-kernel' | 'mounting-vfs' | 'ready' | 'error';
  progress: number;
  runtime: ShellRuntimeType;
  message: string;
  detail?: string;
  error?: string;
}

export function normalizeApiType(raw: unknown): LlmApiType {
  if (raw === 'anthropic' || raw === 'responses' || raw === 'chat_completions') {
    return raw;
  }
  return 'chat_completions';
}

export function generateByokProfileId(): string {
  try {
    if (typeof globalThis.crypto?.randomUUID === 'function') {
      return `byok-${globalThis.crypto.randomUUID().slice(0, 8)}`;
    }
  } catch {
    // ignore
  }
  return `byok-${Date.now().toString(36).slice(-4)}${Math.random().toString(36).slice(2, 6)}`;
}

export interface CustomModelProfile {
  /** Auto-generated or preserved unique profile ID */
  id: string;
  /** User-facing display name in BYOK & ReadOS model lists */
  displayName: string;
  /** Protocol adapter type */
  apiType?: LlmApiType;
  /** Upstream model name sent to API (defaults to `id` when omitted) */
  model?: string;
  description?: string;
  contextWindow?: number;
  defaultReasoningEffort?: ReasoningEffort | null;
  supportedReasoningEfforts?: ReasoningEffort[];
  endpoint?: string;
  apiKey?: string;
}

export interface ToolToggles {
  shell: boolean;
  files: boolean;
  webSearch: boolean;
  subagent: boolean;
  imageGen: boolean;
  visualize: boolean;
  runJs: boolean;
  cloudWriteBack: boolean;
  memory: boolean;
}

export interface PluginSettings {
  enabled: boolean;
  shellRuntime: ShellRuntimeType;
  apiType: LlmApiType;
  endpoint: string;
  apiKey: string;
  model: string;
  models: CustomModelProfile[];
  imageEndpoint: string;
  imageApiKey: string;
  imageModel: string;
  imageSize: '1024x1024' | '1024x1536' | '1536x1024';
  effort: ReasoningEffort;
  verbosity: VerbosityLevel;
  maxRounds: number;
  enableReadexPersona: boolean;
  enableIntelligentUi: boolean;
  customSystemPrompt: string;
  userscriptAssetsUrl: string;
  tools: ToolToggles;
}

export interface PublicModelProfile {
  id: string;
  displayName: string;
  apiType?: LlmApiType;
  model?: string;
  description?: string;
  contextWindow?: number;
  defaultReasoningEffort?: ReasoningEffort | null;
  supportedReasoningEfforts?: ReasoningEffort[];
  endpoint?: string;
  hasCustomKey?: boolean;
}

/**
 * Redacted view sent to webpage scripts (`MAIN` world).
 * Never exposes `apiKey` or `imageApiKey` strings to page JS.
 */
export interface PublicPluginSettings {
  enabled: boolean;
  shellRuntime: ShellRuntimeType;
  apiType: LlmApiType;
  endpoint: string;
  hasApiKey: boolean;
  apiKeyMask: string;
  model: string;
  models: PublicModelProfile[];
  imageEndpoint: string;
  hasImageApiKey: boolean;
  imageApiKeyMask: string;
  imageModel: string;
  imageSize: '1024x1024' | '1024x1536' | '1536x1024';
  effort: ReasoningEffort;
  verbosity: VerbosityLevel;
  maxRounds: number;
  enableReadexPersona: boolean;
  enableIntelligentUi: boolean;
  customSystemPrompt: string;
  userscriptAssetsUrl: string;
  tools: ToolToggles;
}

export interface PluginSettingsPatch {
  enabled?: boolean;
  shellRuntime?: ShellRuntimeType;
  apiType?: LlmApiType;
  endpoint?: string;
  apiKey?: string;
  clearApiKey?: boolean;
  model?: string;
  models?: CustomModelProfile[];
  imageEndpoint?: string;
  imageApiKey?: string;
  clearImageApiKey?: boolean;
  imageModel?: string;
  imageSize?: '1024x1024' | '1024x1536' | '1536x1024';
  effort?: ReasoningEffort;
  verbosity?: VerbosityLevel;
  maxRounds?: number;
  enableReadexPersona?: boolean;
  enableIntelligentUi?: boolean;
  customSystemPrompt?: string;
  userscriptAssetsUrl?: string;
  tools?: Partial<ToolToggles>;
}

export interface RuntimeStatusSnapshot {
  url: string;
  pathname: string;
  authenticated: boolean;
  active: boolean;
  userId?: string;
  userName?: string;
  userEmail?: string;
  cloudFilesCount: number;
  cloudFoldersCount: number;
  localThreadsCount: number;
  cachedBlobsCount: number;
  dilExtendedLoaded: boolean;
  updatedAt: number;
}

export const DEFAULT_TOOL_TOGGLES: ToolToggles = {
  shell: true,
  files: true,
  webSearch: true,
  subagent: true,
  imageGen: true,
  visualize: true,
  runJs: true,
  cloudWriteBack: true,
  memory: true,
};

export const DEFAULT_MODELS: CustomModelProfile[] = [
  {
    id: 'deepseek-chat',
    model: 'deepseek-chat',
    displayName: 'DeepSeek Chat (V3)',
    apiType: 'chat_completions',
    description: '通用快速推理模型（OpenAI 兼容接口）',
    contextWindow: 128000,
    defaultReasoningEffort: null,
  },
  {
    id: 'deepseek-reasoner',
    model: 'deepseek-reasoner',
    displayName: 'DeepSeek Reasoner (R1)',
    apiType: 'chat_completions',
    description: '深度推理模型，支持思考过程展示',
    contextWindow: 128000,
    defaultReasoningEffort: 'high',
    supportedReasoningEfforts: ['low', 'medium', 'high'],
  },
];

export const DEFAULT_PLUGIN_SETTINGS: PluginSettings = {
  enabled: false,
  shellRuntime: 'js',
  apiType: 'chat_completions',
  endpoint: 'https://api.deepseek.com/v1',
  apiKey: '',
  model: 'deepseek-chat',
  models: DEFAULT_MODELS,
  imageEndpoint: '',
  imageApiKey: '',
  imageModel: 'gpt-image-2',
  imageSize: '1024x1024',
  effort: 'medium',
  verbosity: 'medium',
  maxRounds: 40,
  enableReadexPersona: true,
  enableIntelligentUi: true,
  customSystemPrompt: '',
  userscriptAssetsUrl: '',
  tools: { ...DEFAULT_TOOL_TOGGLES },
};

export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***`;
  return `${trimmed.slice(0, 5)}...${trimmed.slice(-4)}`;
}

export function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function findModelProfile<T extends { id: string; displayName?: string; model?: string }>(
  models: readonly T[],
  requested: string | undefined,
): T | undefined {
  const key = (requested || '').trim();
  if (!key) return undefined;
  return (
    models.find((m) => m.id === key) ||
    models.find((m) => m.model === key) ||
    models.find((m) => m.displayName === key)
  );
}

export function normalizePluginSettings(raw: unknown): PluginSettings {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const toolsObj = obj.tools && typeof obj.tools === 'object' ? (obj.tools as Record<string, unknown>) : {};
  const fallbackApiType = normalizeApiType(obj.apiType);
  const rawModels = Array.isArray(obj.models) ? obj.models : DEFAULT_MODELS;
  const models: CustomModelProfile[] = [];
  const seenIds = new Set<string>();
  for (const item of rawModels) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const rawId = typeof rec.id === 'string' ? rec.id.trim() : '';
    const rawModel = typeof rec.model === 'string' ? rec.model.trim() : '';
    const rawName = typeof rec.displayName === 'string' ? rec.displayName.trim() : '';
    if (!rawId && !rawModel && !rawName) continue;
    let id = rawId || generateByokProfileId();
    while (seenIds.has(id)) {
      id = generateByokProfileId();
    }
    seenIds.add(id);
    const upstreamModel = rawModel || rawId || rawName;
    const displayName = rawName || upstreamModel;
    const supported = Array.isArray(rec.supportedReasoningEfforts)
      ? rec.supportedReasoningEfforts.filter((e): e is ReasoningEffort =>
          ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(String(e)),
        )
      : undefined;
    models.push({
      id,
      model: upstreamModel,
      displayName,
      apiType: rec.apiType !== undefined ? normalizeApiType(rec.apiType) : fallbackApiType,
      description: typeof rec.description === 'string' ? rec.description : undefined,
      contextWindow: typeof rec.contextWindow === 'number' && Number.isFinite(rec.contextWindow) ? rec.contextWindow : 128000,
      defaultReasoningEffort:
        rec.defaultReasoningEffort === null
          ? null
          : typeof rec.defaultReasoningEffort === 'string' &&
              ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(rec.defaultReasoningEffort)
            ? (rec.defaultReasoningEffort as ReasoningEffort)
            : undefined,
      ...(supported && supported.length > 0 ? { supportedReasoningEfforts: supported } : {}),
      ...(typeof rec.endpoint === 'string' && rec.endpoint.trim() ? { endpoint: normalizeBaseUrl(rec.endpoint) } : {}),
      ...(typeof rec.apiKey === 'string' && rec.apiKey.trim() ? { apiKey: rec.apiKey.trim() } : {}),
    });
  }
  const effortRaw = typeof obj.effort === 'string' ? obj.effort : DEFAULT_PLUGIN_SETTINGS.effort;
  const effort: ReasoningEffort = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(effortRaw)
    ? (effortRaw as ReasoningEffort)
    : 'medium';
  const verbosityRaw = typeof obj.verbosity === 'string' ? obj.verbosity : DEFAULT_PLUGIN_SETTINGS.verbosity;
  const verbosity: VerbosityLevel = ['low', 'medium', 'high'].includes(verbosityRaw)
    ? (verbosityRaw as VerbosityLevel)
    : 'medium';
  const imageSizeRaw = typeof obj.imageSize === 'string' ? obj.imageSize : DEFAULT_PLUGIN_SETTINGS.imageSize;
  const imageSize =
    imageSizeRaw === '1024x1536' || imageSizeRaw === '1536x1024' || imageSizeRaw === '1024x1024'
      ? imageSizeRaw
      : '1024x1024';

  const maxRounds =
    typeof obj.maxRounds === 'number' && Number.isFinite(obj.maxRounds)
      ? Math.max(4, Math.min(100, Math.floor(obj.maxRounds)))
      : DEFAULT_PLUGIN_SETTINGS.maxRounds;

  const normalizedModels = models.length > 0 ? models : DEFAULT_MODELS.map((m) => ({ ...m }));
  const model =
    typeof obj.model === 'string' && obj.model.trim()
      ? obj.model.trim()
      : normalizedModels[0]?.id || DEFAULT_PLUGIN_SETTINGS.model;

  if (!Array.isArray(obj.models) && model && !findModelProfile(normalizedModels, model)) {
    normalizedModels.unshift({
      id: model,
      model,
      displayName: model,
      apiType: fallbackApiType,
      description: `自定义模型 (${model})`,
      contextWindow: 128000,
    });
  }

  return {
    enabled: obj.enabled === true,
    shellRuntime: normalizeShellRuntime(obj.shellRuntime),
    apiType: fallbackApiType,
    endpoint:
      typeof obj.endpoint === 'string' && obj.endpoint.trim()
        ? normalizeBaseUrl(obj.endpoint)
        : DEFAULT_PLUGIN_SETTINGS.endpoint,
    apiKey: typeof obj.apiKey === 'string' ? obj.apiKey.trim() : '',
    model,
    models: normalizedModels,
    imageEndpoint: typeof obj.imageEndpoint === 'string' ? normalizeBaseUrl(obj.imageEndpoint) : '',
    imageApiKey: typeof obj.imageApiKey === 'string' ? obj.imageApiKey.trim() : '',
    imageModel:
      typeof obj.imageModel === 'string' && obj.imageModel.trim()
        ? obj.imageModel.trim()
        : DEFAULT_PLUGIN_SETTINGS.imageModel,
    imageSize,
    effort,
    verbosity,
    maxRounds,
    enableReadexPersona: obj.enableReadexPersona !== false,
    enableIntelligentUi: obj.enableIntelligentUi !== false,
    customSystemPrompt: typeof obj.customSystemPrompt === 'string' ? obj.customSystemPrompt : '',
    userscriptAssetsUrl: typeof obj.userscriptAssetsUrl === 'string' ? obj.userscriptAssetsUrl.trim() : '',
    tools: {
      shell: toolsObj.shell !== false,
      files: toolsObj.files !== false,
      webSearch: toolsObj.webSearch !== false,
      subagent: toolsObj.subagent !== false,
      imageGen: toolsObj.imageGen !== false,
      visualize: toolsObj.visualize !== false,
      runJs: toolsObj.runJs !== false,
      cloudWriteBack: toolsObj.cloudWriteBack !== false,
      memory: toolsObj.memory !== false,
    },
  };
}

export function toPublicPluginSettings(settings: PluginSettings): PublicPluginSettings {
  return {
    enabled: settings.enabled,
    shellRuntime: settings.shellRuntime,
    apiType: settings.apiType,
    endpoint: settings.endpoint,
    hasApiKey: settings.apiKey.length > 0,
    apiKeyMask: maskSecret(settings.apiKey),
    model: settings.model,
    models: settings.models.map((m) => ({
      id: m.id,
      model: m.model || m.id,
      displayName: m.displayName || m.model || m.id,
      apiType: m.apiType || settings.apiType,
      description: m.description,
      contextWindow: m.contextWindow,
      defaultReasoningEffort: m.defaultReasoningEffort,
      supportedReasoningEfforts: m.supportedReasoningEfforts,
      endpoint: m.endpoint,
      hasCustomKey: Boolean(m.apiKey),
    })),
    imageEndpoint: settings.imageEndpoint,
    hasImageApiKey: settings.imageApiKey.length > 0,
    imageApiKeyMask: maskSecret(settings.imageApiKey),
    imageModel: settings.imageModel,
    imageSize: settings.imageSize,
    effort: settings.effort,
    verbosity: settings.verbosity,
    maxRounds: settings.maxRounds,
    enableReadexPersona: settings.enableReadexPersona,
    enableIntelligentUi: settings.enableIntelligentUi,
    customSystemPrompt: settings.customSystemPrompt,
    userscriptAssetsUrl: settings.userscriptAssetsUrl,
    tools: { ...settings.tools },
  };
}

export function mergePluginSettings(current: PluginSettings, patch: PluginSettingsPatch): PluginSettings {
  const nextRaw: Record<string, unknown> = { ...current };
  if (typeof patch.enabled === 'boolean') nextRaw.enabled = patch.enabled;
  if (patch.shellRuntime) nextRaw.shellRuntime = normalizeShellRuntime(patch.shellRuntime);
  if (patch.apiType) nextRaw.apiType = normalizeApiType(patch.apiType);
  if (typeof patch.endpoint === 'string') nextRaw.endpoint = normalizeBaseUrl(patch.endpoint);
  if (patch.clearApiKey) {
    nextRaw.apiKey = '';
  } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
    nextRaw.apiKey = patch.apiKey.trim();
  }
  if (typeof patch.model === 'string' && patch.model.trim()) nextRaw.model = patch.model.trim();
  if (Array.isArray(patch.models)) {
    const prevById = new Map(current.models.map((m) => [m.id, m]));
    nextRaw.models = patch.models.map((incoming) => {
      const prev = incoming.id ? prevById.get(incoming.id) : undefined;
      const explicitClear = Boolean((incoming as unknown as { clearCustomKey?: boolean }).clearCustomKey);
      const nextKey = explicitClear
        ? undefined
        : typeof incoming.apiKey === 'string' && incoming.apiKey.trim()
          ? incoming.apiKey.trim()
          : prev?.apiKey;
      return {
        ...incoming,
        ...(nextKey ? { apiKey: nextKey } : { apiKey: undefined }),
      };
    });
  }
  if (typeof patch.imageEndpoint === 'string') nextRaw.imageEndpoint = normalizeBaseUrl(patch.imageEndpoint);
  if (patch.clearImageApiKey) {
    nextRaw.imageApiKey = '';
  } else if (typeof patch.imageApiKey === 'string' && patch.imageApiKey.trim()) {
    nextRaw.imageApiKey = patch.imageApiKey.trim();
  }
  if (typeof patch.imageModel === 'string' && patch.imageModel.trim()) nextRaw.imageModel = patch.imageModel.trim();
  if (patch.imageSize) nextRaw.imageSize = patch.imageSize;
  if (patch.effort) nextRaw.effort = patch.effort;
  if (patch.verbosity) nextRaw.verbosity = patch.verbosity;
  if (typeof patch.maxRounds === 'number') nextRaw.maxRounds = patch.maxRounds;
  if (typeof patch.enableReadexPersona === 'boolean') nextRaw.enableReadexPersona = patch.enableReadexPersona;
  if (typeof patch.enableIntelligentUi === 'boolean') nextRaw.enableIntelligentUi = patch.enableIntelligentUi;
  if (typeof patch.customSystemPrompt === 'string') nextRaw.customSystemPrompt = patch.customSystemPrompt;
  if (typeof patch.userscriptAssetsUrl === 'string') nextRaw.userscriptAssetsUrl = patch.userscriptAssetsUrl.trim();
  if (patch.tools) nextRaw.tools = { ...current.tools, ...patch.tools };
  return normalizePluginSettings(nextRaw);
}

export const BRIDGE_CHANNEL = 'reados-byok-plugin-bridge-v1';

export type RpcAction =
  | { type: 'GET_PUBLIC_SETTINGS' }
  | { type: 'UPDATE_SETTINGS'; patch: PluginSettingsPatch }
  | {
      type: 'TEST_CONNECTION';
      overrides?: { profileId?: string; apiType?: LlmApiType; endpoint?: string; apiKey?: string; model?: string };
    }
  | { type: 'GENERATE_IMAGE'; prompt: string; size?: '1024x1024' | '1024x1536' | '1536x1024' }
  | { type: 'WEB_SEARCH'; query: string; maxResults?: number }
  | { type: 'WEB_FETCH'; url: string; maxChars?: number }
  | { type: 'REPORT_TAB_STATE'; snapshot: RuntimeStatusSnapshot };

export type LlmStreamRequest = {
  requestId: string;
  model: string;
  body: Record<string, unknown>;
};

export interface WebSearchResultItem {
  title: string;
  url: string;
  snippet: string;
  domain: string;
}
