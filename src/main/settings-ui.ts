import {
  broadcastRuntimeCounts,
  getPublicSettingsSnapshot,
  getRuntimeLoadProgress,
  isGmUserScriptEnvironment,
  subscribeRuntimeCounts,
  subscribeRuntimeLoadProgress,
  testConnectionViaExtension,
  updatePluginSettings,
} from '../shared/bridge-core.ts';
import {
  BRIDGE_CHANNEL,
  type CustomModelProfile,
  DEFAULT_MODELS,
  findModelProfile,
  generateByokProfileId,
  type LlmApiType,
  normalizeApiType,
  type PluginSettingsPatch,
  type ReasoningEffort,
  type RuntimeLoadProgress,
  type ShellRuntimeType,
  type ToolToggles,
  type VerbosityLevel,
} from '../shared/protocol.ts';
import { authPluginGate } from './auth-state.ts';
import { apiTypeBadgeLabel } from './config.ts';
import { pageWin } from './page-window.ts';

const HOST_ELEMENT_ID = 'reados-byok-plugin-root';

const TOOL_LABELS: Array<{ key: keyof ToolToggles; label: string }> = [
  { key: 'files', label: '文件读写 / PDF 解析' },
  { key: 'shell', label: '沙盒终端 (bash + pdf/km/dil)' },
  { key: 'webSearch', label: '扩展联网搜索 / 网页抓取' },
  { key: 'subagent', label: '子智能体并发调研' },
  { key: 'imageGen', label: '图像生成 (generate_image)' },
  { key: 'visualize', label: '交互式可视化 (DIL + HTML)' },
  { key: 'runJs', label: '隔离 JS 计算 (Worker)' },
  { key: 'cloudWriteBack', label: '文件与 PDF 结构写回云端' },
  { key: 'memory', label: '用户长期记忆' },
];

const API_TYPE_OPTIONS: Array<{ value: LlmApiType; label: string }> = [
  { value: 'chat_completions', label: 'Chat Completions (/v1/chat/completions)' },
  { value: 'anthropic', label: 'Anthropic Messages (/v1/messages)' },
  { value: 'responses', label: 'OpenAI Responses (/v1/responses)' },
];

interface DraftModelItem {
  id: string;
  displayName: string;
  apiType: LlmApiType;
  model: string;
  endpoint: string;
  apiKeyInput: string;
  hasCustomKey: boolean;
  clearCustomKey?: boolean;
  defaultReasoningEffort?: ReasoningEffort | null;
}

interface ModalDraftState {
  shellRuntime: ShellRuntimeType;
  models: DraftModelItem[];
  activeModelId: string;
  globalApiType: LlmApiType;
  globalEndpoint: string;
  globalApiKeyInput: string;
  showQuickKey: boolean;
  effort: ReasoningEffort;
  verbosity: VerbosityLevel;
  maxRounds: number;
  imageEndpoint: string;
  imageModel: string;
  enableReadexPersona: boolean;
  enableIntelligentUi: boolean;
  customSystemPrompt: string;
  userscriptAssetsUrl: string;
  tools: ToolToggles;
}

function detectQuickJspi(): { jspi: boolean; isolated: boolean } {
  const w = pageWin as unknown as {
    WebAssembly?: { Suspending?: unknown; promising?: unknown };
    crossOriginIsolated?: boolean;
  };
  const wa = (w.WebAssembly || (typeof WebAssembly !== 'undefined' ? WebAssembly : undefined)) as
    | { Suspending?: unknown; promising?: unknown }
    | undefined;
  const jspi = Boolean(wa && typeof wa.Suspending === 'function' && typeof wa.promising === 'function');
  const isolated = Boolean(w.crossOriginIsolated);
  return { jspi, isolated };
}

function isPageDarkMode(): boolean {
  try {
    const doc = pageWin.document;
    const html = doc.documentElement;
    if (html.classList.contains('dark') || html.getAttribute('data-theme') === 'dark') return true;
    const bg = pageWin.getComputedStyle(doc.body || html).backgroundColor;
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)/.exec(bg || '');
    if (m) {
      const lum = (Number(m[1]) * 299 + Number(m[2]) * 587 + Number(m[3]) * 114) / 1000;
      return lum < 128;
    }
    return Boolean(pageWin.matchMedia?.('(prefers-color-scheme: dark)').matches);
  } catch {
    return false;
  }
}

const STYLES = `
:host {
  all: initial;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  --bg: #ffffff;
  --bg-sub: #f7faf8;
  --bg-card: #fbfdfb;
  --ink: #1a241f;
  --ink-soft: #56665e;
  --line: #dce5df;
  --accent: #3d6d58;
  --accent-hover: #315a48;
  --accent-soft: #e6f2ec;
  --accent-ink: #224b39;
  --warn-bg: #fdf5e4;
  --warn-line: #ebd29d;
  --warn-ink: #724f0c;
  --err-bg: #fdf1f1;
  --err-line: #f2cfcf;
  --err-ink: #8f2626;
  color: var(--ink);
}
:host([data-theme="dark"]) {
  --bg: #181c1a;
  --bg-sub: #202623;
  --bg-card: #222925;
  --ink: #ecf2ee;
  --ink-soft: #a4b3ab;
  --line: #323c36;
  --accent: #5fa382;
  --accent-hover: #73b695;
  --accent-soft: rgba(95, 163, 130, 0.16);
  --accent-ink: #9ed8bc;
  --warn-bg: rgba(196, 139, 34, 0.15);
  --warn-line: rgba(224, 174, 78, 0.32);
  --warn-ink: #f0ca82;
  --err-bg: rgba(185, 58, 58, 0.16);
  --err-line: rgba(220, 100, 100, 0.34);
  --err-ink: #f49b9b;
}
.byok-launcher {
  pointer-events: auto;
  position: fixed;
  top: 7px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 2147483000;
  display: inline-flex;
  align-items: center;
  gap: 8px;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  border: 1px solid var(--line);
  background: color-mix(in srgb, var(--bg) 92%, transparent);
  backdrop-filter: blur(12px);
  color: var(--ink);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.12);
  max-width: min(440px, 84vw);
  overflow: hidden;
}
.byok-launcher.is-active {
  border-color: color-mix(in srgb, var(--accent) 55%, transparent);
}
.byok-launcher.is-loading {
  border-color: var(--accent);
}
.byok-launcher-progress {
  position: absolute;
  left: 0;
  bottom: 0;
  height: 2.5px;
  background: var(--accent);
  transition: width 0.2s ease;
}
.byok-launcher-tag {
  font-size: 10.5px;
  font-weight: 700;
  padding: 1px 7px;
  border-radius: 999px;
  background: var(--bg-sub);
  color: var(--ink-soft);
  border: 1px solid var(--line);
  flex-shrink: 0;
}
.byok-launcher.is-active .byok-launcher-tag,
.byok-launcher.is-loading .byok-launcher-tag {
  background: var(--accent-soft);
  color: var(--accent-ink);
  border-color: color-mix(in srgb, var(--accent) 30%, transparent);
}
.byok-launcher-tag.is-warn {
  background: var(--warn-bg);
  color: var(--warn-ink);
  border-color: var(--warn-line);
}
.byok-launcher-tag.is-err {
  background: var(--err-bg);
  color: var(--err-ink);
  border-color: var(--err-line);
}
.byok-launcher-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.byok-backdrop {
  pointer-events: auto;
  position: fixed;
  inset: 0;
  z-index: 2147483100;
  background: rgba(8, 12, 10, 0.56);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 14px;
}
.byok-modal {
  width: min(760px, 100%);
  max-height: min(90vh, 840px);
  display: flex;
  flex-direction: column;
  background: var(--bg);
  color: var(--ink);
  border-radius: 14px;
  border: 1px solid var(--line);
  box-shadow: 0 24px 64px rgba(0, 0, 0, 0.34);
  overflow: hidden;
}
.byok-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 13px 18px;
  border-bottom: 1px solid var(--line);
  background: var(--bg-sub);
  gap: 10px;
}
.byok-title-wrap { display: flex; flex-direction: column; gap: 2px; }
.byok-title { font-size: 15px; font-weight: 700; margin: 0; }
.byok-subtitle { font-size: 12px; color: var(--ink-soft); }
.byok-close {
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--ink);
  border-radius: 8px;
  padding: 5px 11px;
  font-size: 12px;
  cursor: pointer;
}
.byok-close:hover { border-color: var(--accent); }
.byok-body {
  padding: 15px 18px;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.byok-progress-card {
  border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--line));
  background: var(--accent-soft);
  color: var(--accent-ink);
  border-radius: 10px;
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.byok-progress-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  font-weight: 600;
}
.byok-progress-track {
  width: 100%;
  height: 6px;
  border-radius: 999px;
  background: color-mix(in srgb, var(--ink) 12%, transparent);
  overflow: hidden;
}
.byok-progress-fill {
  height: 100%;
  background: var(--accent);
  border-radius: 999px;
  transition: width 0.2s ease;
}
.byok-stats {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 8px;
}
.byok-stat {
  background: var(--bg-sub);
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 8px 10px;
}
.byok-stat-k { font-size: 11px; color: var(--ink-soft); }
.byok-stat-v { font-size: 12.5px; font-weight: 600; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.byok-section {
  border: 1px solid var(--line);
  border-radius: 11px;
  padding: 12px 14px;
  background: var(--bg-card);
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.byok-section.is-highlight {
  border-color: color-mix(in srgb, var(--accent) 45%, var(--line));
}
.byok-sec-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.byok-step-title {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 0;
  font-size: 13px;
  font-weight: 700;
}
.byok-step-num {
  font-size: 10.5px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent-ink);
}
.byok-hint { font-size: 11.5px; color: var(--ink-soft); margin: 0; }
.byok-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.byok-grid-3 { display: grid; grid-template-columns: 1.1fr 1fr 1fr; gap: 8px; }
.byok-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.byok-field label { font-size: 11.5px; color: var(--ink-soft); font-weight: 600; }
.byok-input-wrap { display: flex; align-items: center; gap: 6px; }
.byok-input, .byok-select, .byok-textarea {
  box-sizing: border-box;
  width: 100%;
  padding: 7px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  font-size: 12.5px;
  font-family: inherit;
  color: var(--ink);
  background: var(--bg);
}
.byok-textarea {
  min-height: 64px;
  resize: vertical;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
}
.byok-input:focus, .byok-select:focus, .byok-textarea:focus {
  outline: none;
  border-color: var(--accent);
}
.byok-runtime-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 10px;
}
.byok-runtime-card {
  text-align: left;
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 11px 12px;
  background: var(--bg);
  color: var(--ink);
  cursor: pointer;
  display: flex;
  flex-direction: column;
  gap: 5px;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}
.byok-runtime-card:hover { border-color: var(--accent); }
.byok-runtime-card.is-selected {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.byok-runtime-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}
.byok-runtime-name { font-size: 13px; font-weight: 700; }
.byok-runtime-badge {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 7px;
  border-radius: 999px;
  background: var(--bg-sub);
  border: 1px solid var(--line);
  color: var(--ink-soft);
}
.byok-runtime-card.is-selected .byok-runtime-badge {
  background: var(--accent);
  color: #ffffff;
  border-color: transparent;
}
.byok-runtime-desc { font-size: 11.5px; color: var(--ink-soft); line-height: 1.45; }
.byok-runtime-probe { font-size: 11px; color: var(--accent-ink); font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.byok-details {
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--bg-card);
  overflow: hidden;
}
.byok-details > summary {
  padding: 10px 14px;
  font-size: 12.5px;
  font-weight: 700;
  color: var(--ink);
  cursor: pointer;
  background: var(--bg-sub);
  user-select: none;
}
.byok-details-body {
  padding: 12px 14px;
  display: flex;
  flex-direction: column;
  gap: 10px;
  border-top: 1px solid var(--line);
}
.byok-model-list { display: flex; flex-direction: column; gap: 10px; }
.byok-model-card {
  border: 1px solid var(--line);
  border-radius: 10px;
  padding: 10px 12px;
  background: var(--bg);
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.byok-model-card.is-active {
  border-color: var(--accent);
  background: var(--accent-soft);
}
.byok-model-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.byok-model-card-left { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.byok-pill-active {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent);
  color: #ffffff;
}
.byok-pill-id {
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 10.5px;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--bg-sub);
  color: var(--ink-soft);
}
.byok-pill-proto {
  font-size: 10.5px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--accent-soft);
  color: var(--accent-ink);
}
.byok-toggles { display: grid; grid-template-columns: 1fr 1fr; gap: 6px 12px; }
.byok-check {
  display: flex;
  align-items: center;
  gap: 7px;
  font-size: 12px;
  cursor: pointer;
}
.byok-row-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.byok-btn {
  border: 1px solid var(--line);
  background: var(--bg);
  color: var(--ink);
  border-radius: 8px;
  padding: 6px 11px;
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.byok-btn:hover { border-color: var(--accent); }
.byok-btn-xs { padding: 4px 8px; font-size: 11.5px; border-radius: 6px; font-weight: 500; }
.byok-btn-danger { color: var(--err-ink); border-color: var(--err-line); }
.byok-btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}
.byok-btn-primary:hover { background: var(--accent-hover); }
.byok-notice {
  font-size: 12px;
  padding: 8px 11px;
  border-radius: 8px;
  background: var(--accent-soft);
  color: var(--accent-ink);
  border: 1px solid color-mix(in srgb, var(--accent) 32%, transparent);
}
.byok-notice.error {
  background: var(--err-bg);
  color: var(--err-ink);
  border-color: var(--err-line);
}
.byok-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 12px 18px;
  border-top: 1px solid var(--line);
  background: var(--bg-sub);
  gap: 8px;
  flex-wrap: wrap;
}
@media (max-width: 620px) {
  .byok-stats, .byok-grid-2, .byok-grid-3, .byok-toggles, .byok-runtime-grid {
    grid-template-columns: 1fr;
  }
}
`;

function createDraftFromSettings(): ModalDraftState {
  const s = getPublicSettingsSnapshot();
  return {
    shellRuntime: s.shellRuntime,
    models: s.models.map((m) => ({
      id: m.id,
      displayName: m.displayName || m.model || m.id,
      apiType: normalizeApiType(m.apiType ?? s.apiType),
      model: m.model || m.id,
      endpoint: m.endpoint || '',
      apiKeyInput: '',
      hasCustomKey: Boolean(m.hasCustomKey),
      defaultReasoningEffort: m.defaultReasoningEffort,
    })),
    activeModelId: s.model,
    globalApiType: normalizeApiType(s.apiType),
    globalEndpoint: s.endpoint,
    globalApiKeyInput: '',
    showQuickKey: false,
    effort: s.effort,
    verbosity: s.verbosity,
    maxRounds: s.maxRounds,
    imageEndpoint: s.imageEndpoint,
    imageModel: s.imageModel,
    enableReadexPersona: s.enableReadexPersona,
    enableIntelligentUi: s.enableIntelligentUi,
    customSystemPrompt: s.customSystemPrompt,
    userscriptAssetsUrl: s.userscriptAssetsUrl,
    tools: { ...s.tools },
  };
}

class InPagePluginUiController {
  private hostEl: HTMLDivElement | null = null;
  private shadow: ShadowRoot | null = null;
  private modalOpen = false;
  private modelsExpanded = false;
  private draft: ModalDraftState | null = null;
  private statusNotice: { text: string; error?: boolean } | null = null;
  private loadProgress: RuntimeLoadProgress = getRuntimeLoadProgress();
  private runtimeCounts = { cloudFilesCount: 0, cloudFoldersCount: 0, localThreadsCount: 0 };

  init(): void {
    authPluginGate.subscribe(() => {
      this.mountOrUpdate();
    });
    subscribeRuntimeLoadProgress((p) => {
      this.loadProgress = p;
      if (authPluginGate.isAuthenticatedInApp()) {
        this.mountOrUpdate();
      }
    });
    subscribeRuntimeCounts((c) => {
      this.runtimeCounts = c;
      if (this.modalOpen && authPluginGate.isAuthenticatedInApp()) {
        this.mountOrUpdate();
      }
    });
  }

  openSettings(options?: { expandModels?: boolean }): void {
    if (!authPluginGate.isAuthenticatedInApp()) {
      pageWin.alert('请先登录 https://reados.ai/ 进入工作区后，再配置 BYOK 免费版设置。');
      return;
    }
    this.modalOpen = true;
    if (options?.expandModels) {
      this.modelsExpanded = true;
    }
    this.draft = createDraftFromSettings();
    this.statusNotice = null;
    this.mountOrUpdate();
  }

  private ensureHost(): ShadowRoot | null {
    const doc = pageWin.document;
    if (!doc.body && !doc.documentElement) return null;
    if (this.hostEl && doc.contains(this.hostEl) && this.shadow) {
      return this.shadow;
    }
    const existing = doc.getElementById(HOST_ELEMENT_ID) as HTMLDivElement | null;
    if (existing && existing.shadowRoot) {
      this.hostEl = existing;
      this.shadow = existing.shadowRoot;
      return this.shadow;
    }
    const host = doc.createElement('div');
    host.id = HOST_ELEMENT_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    (doc.body || doc.documentElement).appendChild(host);
    this.hostEl = host;
    this.shadow = shadow;
    return shadow;
  }

  private unmount(): void {
    this.modalOpen = false;
    this.draft = null;
    this.statusNotice = null;
    if (this.hostEl) {
      this.hostEl.remove();
      this.hostEl = null;
      this.shadow = null;
    }
  }

  private mountOrUpdate(): void {
    // Strictly silent when unauthenticated or outside workspace!
    if (!authPluginGate.isAuthenticatedInApp()) {
      this.unmount();
      return;
    }
    const run = () => {
      if (!authPluginGate.isAuthenticatedInApp()) return;
      const shadow = this.ensureHost();
      if (!shadow) return;
      if (this.hostEl) {
        this.hostEl.setAttribute('data-theme', isPageDarkMode() ? 'dark' : 'light');
      }
      this.render(shadow);
    };
    if (pageWin.document.body) {
      run();
    } else {
      pageWin.document.addEventListener('DOMContentLoaded', run, { once: true });
    }
  }

  private addDraftModel(template: {
    displayName: string;
    apiType: LlmApiType;
    model: string;
    endpoint?: string;
  }): void {
    if (!this.draft) return;
    const newId = generateByokProfileId();
    this.draft.models.push({
      id: newId,
      displayName: template.displayName,
      apiType: template.apiType,
      model: template.model,
      endpoint: template.endpoint || '',
      apiKeyInput: '',
      hasCustomKey: false,
    });
    this.draft.activeModelId = newId;
    this.modelsExpanded = true;
  }

  private buildPatchFromDraft(draft: ModalDraftState, enabled?: boolean): PluginSettingsPatch {
    const models: Array<CustomModelProfile & { clearCustomKey?: boolean }> = draft.models
      .map((item) => {
        const displayName = item.displayName.trim() || item.model.trim() || item.id;
        const upstreamModel = item.model.trim() || item.id;
        return {
          id: item.id || generateByokProfileId(),
          displayName,
          apiType: normalizeApiType(item.apiType),
          model: upstreamModel,
          ...(item.defaultReasoningEffort !== undefined ? { defaultReasoningEffort: item.defaultReasoningEffort } : {}),
          ...(item.endpoint.trim() ? { endpoint: item.endpoint.trim() } : {}),
          ...(item.apiKeyInput.trim() ? { apiKey: item.apiKeyInput.trim() } : {}),
          ...(item.clearCustomKey ? { clearCustomKey: true } : {}),
        };
      })
      .filter((m) => Boolean(m.displayName || m.model));

    const validModels = models.length > 0 ? models : DEFAULT_MODELS;
    const activeExists = validModels.some((m) => m.id === draft.activeModelId);
    const chosenModelId = activeExists ? draft.activeModelId : validModels[0].id;

    return {
      ...(enabled !== undefined ? { enabled } : {}),
      shellRuntime: draft.shellRuntime,
      apiType: draft.globalApiType,
      endpoint: draft.globalEndpoint.trim(),
      ...(draft.globalApiKeyInput.trim() ? { apiKey: draft.globalApiKeyInput.trim() } : {}),
      model: chosenModelId,
      models: validModels,
      imageEndpoint: draft.imageEndpoint.trim(),
      imageModel: draft.imageModel.trim() || 'gpt-image-2',
      effort: draft.effort,
      verbosity: draft.verbosity,
      maxRounds: Number.isFinite(draft.maxRounds) ? draft.maxRounds : 40,
      enableReadexPersona: draft.enableReadexPersona,
      enableIntelligentUi: draft.enableIntelligentUi,
      customSystemPrompt: draft.customSystemPrompt,
      userscriptAssetsUrl: draft.userscriptAssetsUrl.trim(),
      tools: { ...draft.tools },
    };
  }

  private async requestCloudSync(): Promise<{ filesCount: number; foldersCount: number }> {
    const reqId = `sync-${Date.now().toString(36)}`;
    return await new Promise((resolve, reject) => {
      const timer = pageWin.setTimeout(() => {
        pageWin.removeEventListener('message', onMsg);
        reject(new Error('同步云端索引超时，请先开启 BYOK 免费版'));
      }, 15000);
      const onMsg = (ev: MessageEvent) => {
        if (ev.source !== pageWin || ev.origin !== pageWin.location.origin) return;
        const d = ev.data;
        if (!d || typeof d !== 'object' || d.channel !== BRIDGE_CHANNEL || d.kind !== 'SYNC_CATALOG_RES' || d.reqId !== reqId) {
          return;
        }
        pageWin.clearTimeout(timer);
        pageWin.removeEventListener('message', onMsg);
        if (!d.ok) reject(new Error(String(d.error || '同步失败')));
        else resolve({ filesCount: Number(d.filesCount) || 0, foldersCount: Number(d.foldersCount) || 0 });
      };
      pageWin.addEventListener('message', onMsg);
      pageWin.postMessage(
        { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'SYNC_CATALOG_REQ', reqId },
        pageWin.location.origin,
      );
    });
  }

  private notifyAfterSave(savedModelId: string): void {
    try {
      pageWin.localStorage.setItem('reados.model', JSON.stringify(savedModelId));
    } catch {
      // ignore
    }
    try {
      pageWin.dispatchEvent(new pageWin.Event('reados:model-access-refresh'));
      pageWin.postMessage({ channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'REFRESH_MODELS_DOM' }, pageWin.location.origin);
    } catch {
      // ignore
    }
  }

  private render(shadow: ShadowRoot): void {
    const user = authPluginGate.getUser();
    const settings = getPublicSettingsSnapshot();
    const activeProfile = findModelProfile(settings.models, settings.model) || settings.models[0];
    const hasEffectiveKey = Boolean(settings.hasApiKey || activeProfile?.hasCustomKey);
    const activeDisplay = activeProfile?.displayName || settings.model;
    const activeProto = activeProfile?.apiType || settings.apiType;
    const lp = this.loadProgress;
    const isBusyLoading = lp.phase === 'loading-engine' || lp.phase === 'loading-kernel' || lp.phase === 'mounting-vfs';

    shadow.replaceChildren();
    const style = document.createElement('style');
    style.textContent = STYLES;
    shadow.appendChild(style);

    // Top-center compact pill
    const launcher = document.createElement('button');
    launcher.type = 'button';
    launcher.className = `byok-launcher${isBusyLoading ? ' is-loading' : settings.enabled ? ' is-active' : ''}`;
    launcher.title = '打开 ReadOS BYOK 设置（填写 Key / 选择 JS vs Kernel 运行时 / 开关免费版）';

    const tagSpan = document.createElement('span');
    tagSpan.className = 'byok-launcher-tag';
    const nameSpan = document.createElement('span');
    nameSpan.className = 'byok-launcher-name';

    if (isBusyLoading) {
      tagSpan.textContent = `${lp.progress}%`;
      nameSpan.textContent = lp.message || '正在懒加载引擎...';
    } else if (lp.phase === 'error') {
      tagSpan.className += ' is-err';
      tagSpan.textContent = '加载异常';
      nameSpan.textContent = lp.message || '点击查看详情';
    } else if (!settings.enabled) {
      tagSpan.textContent = '原生模式';
      nameSpan.textContent = '开启免费 BYOK · 填 Key';
    } else if (!hasEffectiveKey) {
      tagSpan.className += ' is-warn';
      tagSpan.textContent = '未填 Key';
      nameSpan.textContent = `${activeDisplay} · 点此填写 API Key`;
    } else {
      tagSpan.textContent = 'BYOK';
      const rtLabel = settings.shellRuntime === 'kernel' ? 'Kernel' : 'JS';
      nameSpan.textContent =
        activeProto === 'chat_completions'
          ? `${activeDisplay} · ${rtLabel}`
          : `${activeDisplay} · ${apiTypeBadgeLabel(activeProto)} · ${rtLabel}`;
    }

    launcher.append(tagSpan, nameSpan);
    if (isBusyLoading) {
      const bar = document.createElement('div');
      bar.className = 'byok-launcher-progress';
      bar.style.width = `${Math.max(8, Math.min(100, lp.progress))}%`;
      launcher.appendChild(bar);
    }

    launcher.addEventListener('click', () => {
      this.modalOpen = true;
      this.draft = createDraftFromSettings();
      this.statusNotice = null;
      this.render(shadow);
    });
    shadow.appendChild(launcher);

    if (!this.modalOpen) return;
    if (!this.draft) this.draft = createDraftFromSettings();
    const draft = this.draft;

    const backdrop = document.createElement('div');
    backdrop.className = 'byok-backdrop';
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) {
        this.modalOpen = false;
        this.draft = null;
        this.render(shadow);
      }
    });

    const modal = document.createElement('div');
    modal.className = 'byok-modal';

    // Header
    const header = document.createElement('div');
    header.className = 'byok-header';
    const titleWrap = document.createElement('div');
    titleWrap.className = 'byok-title-wrap';
    const h2 = document.createElement('h2');
    h2.className = 'byok-title';
    h2.textContent = 'ReadOS BYOK 免费版设置与运行时控制台';
    const sub = document.createElement('div');
    sub.className = 'byok-subtitle';
    sub.textContent = `账号: ${user?.name || ''} (${user?.email || ''}) · ${settings.enabled ? '当前：BYOK 免费版已开启（零官方额度消耗）' : '当前：原生 ReadOS 正常模式（零引擎加载开销）'}`;
    titleWrap.append(h2, sub);
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'byok-close';
    closeBtn.textContent = '关闭';
    closeBtn.addEventListener('click', () => {
      this.modalOpen = false;
      this.draft = null;
      this.render(shadow);
    });
    header.append(titleWrap, closeBtn);

    const body = document.createElement('div');
    body.className = 'byok-body';

    // Visible lazy-loading bar inside modal whenever loading/error
    if (isBusyLoading || lp.phase === 'error' || (settings.enabled && lp.detail)) {
      const pCard = document.createElement('div');
      pCard.className = 'byok-progress-card';
      const pHead = document.createElement('div');
      pHead.className = 'byok-progress-head';
      const pLabel = document.createElement('span');
      pLabel.textContent = lp.message || (settings.enabled ? 'BYOK 运行时状态' : '待机');
      const pPct = document.createElement('span');
      pPct.textContent = `${lp.progress}%`;
      pHead.append(pLabel, pPct);
      const track = document.createElement('div');
      track.className = 'byok-progress-track';
      const fill = document.createElement('div');
      fill.className = 'byok-progress-fill';
      fill.style.width = `${Math.max(4, Math.min(100, lp.progress))}%`;
      track.appendChild(fill);
      pCard.append(pHead, track);
      if (lp.detail) {
        const dEl = document.createElement('div');
        dEl.style.fontSize = '11px';
        dEl.textContent = lp.detail;
        pCard.appendChild(dEl);
      }
      body.appendChild(pCard);
    }

    // Status summary
    const stats = document.createElement('div');
    stats.className = 'byok-stats';
    const statItems = [
      { k: '运行模式', v: settings.enabled ? 'BYOK 免费版 (已开启)' : '原生 ReadOS (默认正常)' },
      { k: 'API Key 状态', v: hasEffectiveKey ? (settings.hasApiKey ? `已配置 (${settings.apiKeyMask})` : '已配置 (模型独立 Key)') : '未填写（请先在下方填写）' },
      {
        k: '终端引擎 / 云端索引',
        v: `${settings.shellRuntime === 'kernel' ? 'Kernel (unkernel)' : 'JS Runtime (just-bash)'}${this.runtimeCounts.cloudFilesCount ? ` · ${this.runtimeCounts.cloudFilesCount} 文件` : ''}`,
      },
    ];
    for (const s of statItems) {
      const box = document.createElement('div');
      box.className = 'byok-stat';
      const kEl = document.createElement('div');
      kEl.className = 'byok-stat-k';
      kEl.textContent = s.k;
      const vEl = document.createElement('div');
      vEl.className = 'byok-stat-v';
      vEl.textContent = s.v;
      box.append(kEl, vEl);
      stats.appendChild(box);
    }
    body.appendChild(stats);

    // ==================== STEP 1: Quick API Key & Active Model ====================
    const step1 = document.createElement('div');
    step1.className = 'byok-section is-highlight';

    const s1Head = document.createElement('div');
    s1Head.className = 'byok-sec-head';
    const s1Title = document.createElement('h3');
    s1Title.className = 'byok-step-title';
    s1Title.innerHTML = `<span class="byok-step-num">第 1 步</span><span>填写 API Key 与连接（仅保存在本地私有存储）</span>`;
    s1Head.appendChild(s1Title);
    step1.appendChild(s1Head);

    const activeDraft = draft.models.find((m) => m.id === draft.activeModelId) || draft.models[0];

    const presetRow = document.createElement('div');
    presetRow.className = 'byok-row-actions';
    const presets: Array<{ label: string; endpoint: string; apiType: LlmApiType; model: string; displayName: string }> = [
      { label: 'DeepSeek 官方', endpoint: 'https://api.deepseek.com/v1', apiType: 'chat_completions', model: 'deepseek-chat', displayName: 'DeepSeek Chat (V3)' },
      { label: 'OpenAI 官方', endpoint: 'https://api.openai.com/v1', apiType: 'chat_completions', model: 'gpt-4.1', displayName: 'OpenAI GPT-4.1' },
      { label: 'Anthropic 官方', endpoint: 'https://api.anthropic.com', apiType: 'anthropic', model: 'claude-sonnet-4-5', displayName: 'Claude 4.5 (Anthropic)' },
      { label: 'OpenAI Responses', endpoint: 'https://api.openai.com/v1', apiType: 'responses', model: 'gpt-5.4', displayName: 'GPT-5.4 (Responses)' },
      { label: '本地网关 (8787)', endpoint: 'http://127.0.0.1:8787/v1', apiType: 'chat_completions', model: 'workbuddy/glm-5.3-flash', displayName: '本地网关模型' },
    ];

    const quickEndpointInput = document.createElement('input');
    quickEndpointInput.className = 'byok-input';
    quickEndpointInput.id = 'quickEndpointInput';
    quickEndpointInput.type = 'text';
    quickEndpointInput.value = activeDraft?.endpoint || draft.globalEndpoint;
    quickEndpointInput.placeholder = 'https://api.deepseek.com/v1';
    quickEndpointInput.addEventListener('input', () => {
      draft.globalEndpoint = quickEndpointInput.value;
      if (activeDraft) {
        activeDraft.endpoint = quickEndpointInput.value;
      }
    });

    const quickKeyInput = document.createElement('input');
    quickKeyInput.className = 'byok-input';
    quickKeyInput.id = 'quickApiKeyInput';
    quickKeyInput.type = draft.showQuickKey ? 'text' : 'password';
    quickKeyInput.value = draft.globalApiKeyInput || activeDraft?.apiKeyInput || '';
    quickKeyInput.placeholder = settings.hasApiKey
      ? `已保存 (${settings.apiKeyMask})，留空保持不变`
      : activeDraft?.hasCustomKey
        ? '已保存独立 Key，留空保持不变'
        : '在此粘贴你的 sk-... 密钥';
    quickKeyInput.addEventListener('input', () => {
      draft.globalApiKeyInput = quickKeyInput.value;
      if (activeDraft?.hasCustomKey) {
        activeDraft.apiKeyInput = quickKeyInput.value;
      }
    });

    const toggleEyeBtn = document.createElement('button');
    toggleEyeBtn.type = 'button';
    toggleEyeBtn.className = 'byok-btn byok-btn-xs';
    toggleEyeBtn.textContent = draft.showQuickKey ? '隐藏' : '显示';
    toggleEyeBtn.addEventListener('click', () => {
      draft.showQuickKey = !draft.showQuickKey;
      quickKeyInput.type = draft.showQuickKey ? 'text' : 'password';
      toggleEyeBtn.textContent = draft.showQuickKey ? '隐藏' : '显示';
    });

    const quickProtoSelect = document.createElement('select');
    quickProtoSelect.className = 'byok-select';
    for (const opt of API_TYPE_OPTIONS) {
      const o = document.createElement('option');
      o.value = opt.value;
      o.textContent = opt.label;
      o.selected = (activeDraft?.apiType || draft.globalApiType) === opt.value;
      quickProtoSelect.appendChild(o);
    }
    quickProtoSelect.addEventListener('change', () => {
      const nextProto = normalizeApiType(quickProtoSelect.value);
      draft.globalApiType = nextProto;
      if (activeDraft) activeDraft.apiType = nextProto;
    });

    const quickModelInput = document.createElement('input');
    quickModelInput.className = 'byok-input';
    quickModelInput.type = 'text';
    quickModelInput.value = activeDraft?.model || '';
    quickModelInput.placeholder = 'deepseek-chat / claude-sonnet-4-5';
    quickModelInput.addEventListener('input', () => {
      if (activeDraft) activeDraft.model = quickModelInput.value;
    });

    const quickNameInput = document.createElement('input');
    quickNameInput.className = 'byok-input';
    quickNameInput.type = 'text';
    quickNameInput.value = activeDraft?.displayName || '';
    quickNameInput.placeholder = '模型列表展示名';
    quickNameInput.addEventListener('input', () => {
      if (activeDraft) activeDraft.displayName = quickNameInput.value;
    });

    for (const p of presets) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'byok-btn byok-btn-xs';
      b.textContent = p.label;
      b.addEventListener('click', () => {
        draft.globalEndpoint = p.endpoint;
        draft.globalApiType = p.apiType;
        if (activeDraft) {
          activeDraft.endpoint = p.endpoint;
          activeDraft.apiType = p.apiType;
          activeDraft.model = p.model;
          activeDraft.displayName = p.displayName;
        }
        quickEndpointInput.value = p.endpoint;
        quickProtoSelect.value = p.apiType;
        quickModelInput.value = p.model;
        quickNameInput.value = p.displayName;
      });
      presetRow.appendChild(b);
    }
    step1.appendChild(presetRow);

    const g1RowA = document.createElement('div');
    g1RowA.className = 'byok-grid-2';
    const fEp = document.createElement('div');
    fEp.className = 'byok-field';
    fEp.innerHTML = `<label>API Base URL</label>`;
    fEp.appendChild(quickEndpointInput);
    const fKey = document.createElement('div');
    fKey.className = 'byok-field';
    fKey.innerHTML = `<label>API Key（必填）</label>`;
    const keyWrap = document.createElement('div');
    keyWrap.className = 'byok-input-wrap';
    keyWrap.append(quickKeyInput, toggleEyeBtn);
    fKey.appendChild(keyWrap);
    g1RowA.append(fEp, fKey);
    step1.appendChild(g1RowA);

    const g1RowB = document.createElement('div');
    g1RowB.className = 'byok-grid-3';
    const fPr = document.createElement('div');
    fPr.className = 'byok-field';
    fPr.innerHTML = `<label>接口协议</label>`;
    fPr.appendChild(quickProtoSelect);
    const fMd = document.createElement('div');
    fMd.className = 'byok-field';
    fMd.innerHTML = `<label>上游模型名 (model)</label>`;
    fMd.appendChild(quickModelInput);
    const fDn = document.createElement('div');
    fDn.className = 'byok-field';
    fDn.innerHTML = `<label>显示名称</label>`;
    fDn.appendChild(quickNameInput);
    g1RowB.append(fPr, fMd, fDn);
    step1.appendChild(g1RowB);

    const quickTestRow = document.createElement('div');
    quickTestRow.className = 'byok-row-actions';
    const quickTestBtn = document.createElement('button');
    quickTestBtn.type = 'button';
    quickTestBtn.className = 'byok-btn byok-btn-xs';
    quickTestBtn.textContent = '测试当前 Key 与连通性';
    quickTestBtn.addEventListener('click', async () => {
      const targetModel = quickModelInput.value.trim() || activeDraft?.model || 'deepseek-chat';
      this.statusNotice = { text: `正在测试 ${targetModel} ...` };
      this.render(shadow);
      const res = await testConnectionViaExtension({
        profileId: activeDraft?.id,
        apiType: normalizeApiType(quickProtoSelect.value),
        endpoint: quickEndpointInput.value.trim(),
        ...(quickKeyInput.value.trim() ? { apiKey: quickKeyInput.value.trim() } : {}),
        model: targetModel,
      });
      this.statusNotice = res.ok
        ? { text: `连接成功 (${res.latencyMs}ms · ${res.model}): ${res.replyPreview || 'OK'}` }
        : { text: `连接失败 (${res.latencyMs}ms): ${res.error || '未知错误'}`, error: true };
      this.render(shadow);
    });
    const quickTip = document.createElement('span');
    quickTip.className = 'byok-hint';
    quickTip.textContent = '填完 Endpoint 与 Key 即可启用；如需配置多个不同厂商的模型，可展开下方「多模型清单」。';
    quickTestRow.append(quickTestBtn, quickTip);
    step1.appendChild(quickTestRow);

    body.appendChild(step1);

    // ==================== STEP 2: Runtime Selection (JS vs Kernel) ====================
    const step2 = document.createElement('div');
    step2.className = 'byok-section';
    const s2Title = document.createElement('h3');
    s2Title.className = 'byok-step-title';
    s2Title.innerHTML = `<span class="byok-step-num">第 2 步</span><span>选择工作区运行时（JS Runtime vs Kernel Runtime）</span>`;
    step2.appendChild(s2Title);

    const jspiStatus = detectQuickJspi();
    const rtGrid = document.createElement('div');
    rtGrid.className = 'byok-runtime-grid';

    const jsCard = document.createElement('button');
    jsCard.type = 'button';
    jsCard.className = `byok-runtime-card${draft.shellRuntime === 'js' ? ' is-selected' : ''}`;
    jsCard.setAttribute('data-runtime-choice', 'js');
    jsCard.innerHTML = `
      <div class="byok-runtime-top">
        <span class="byok-runtime-name">JS Runtime · 轻量极速</span>
        <span class="byok-runtime-badge">${draft.shellRuntime === 'js' ? '已选择 · 推荐' : '点击选择'}</span>
      </div>
      <div class="byok-runtime-desc">just-bash + Worker JS，零 Wasm 下载，毫秒级懒加载且不拖慢页面；完整支持 /workspace 云端资料库、pdf/km/dil。</div>
      <div class="byok-runtime-probe">状态：浏览器原生 100% 兼容（默认推荐）</div>
    `;
    jsCard.addEventListener('click', () => {
      draft.shellRuntime = 'js';
      this.render(shadow);
    });

    const kernelCard = document.createElement('button');
    kernelCard.type = 'button';
    kernelCard.className = `byok-runtime-card${draft.shellRuntime === 'kernel' ? ' is-selected' : ''}`;
    kernelCard.setAttribute('data-runtime-choice', 'kernel');
    kernelCard.innerHTML = `
      <div class="byok-runtime-top">
        <span class="byok-runtime-name">Kernel Runtime · Linux Wasm</span>
        <span class="byok-runtime-badge">${draft.shellRuntime === 'kernel' ? '已选择' : '可选重型'}</span>
      </div>
      <div class="byok-runtime-desc">unkernel Linux 7.x Wasm 内核（约 11 MB），启用后按需下载并在后台 Worker 编译，顶部实时显示加载进度。</div>
      <div class="byok-runtime-probe">${jspiStatus.jspi ? (jspiStatus.isolated ? '环境：JSPI + COOP/COEP 完整就绪' : '环境：JSPI 就绪（Worker 消息通道模式可启动）') : '环境：当前浏览器不支持 WebAssembly JSPI（将自动回退 JS）'}</div>
    `;
    kernelCard.addEventListener('click', () => {
      draft.shellRuntime = 'kernel';
      this.render(shadow);
    });

    rtGrid.append(jsCard, kernelCard);
    step2.appendChild(rtGrid);
    body.appendChild(step2);

    // ==================== Collapsible: Multi-model & Multi-protocol ====================
    const modelsDetails = document.createElement('details');
    modelsDetails.className = 'byok-details';
    modelsDetails.open = this.modelsExpanded;
    modelsDetails.addEventListener('toggle', () => {
      this.modelsExpanded = modelsDetails.open;
    });
    const modelsSummary = document.createElement('summary');
    modelsSummary.textContent = `高级 · 管理多模型与多协议清单 (${draft.models.length})（在 ReadOS 模型选择器右侧并列展示）`;
    modelsDetails.appendChild(modelsSummary);

    const modelsInner = document.createElement('div');
    modelsInner.className = 'byok-details-body';

    const listHead = document.createElement('div');
    listHead.className = 'byok-sec-head';
    const hintEl = document.createElement('p');
    hintEl.className = 'byok-hint';
    hintEl.textContent = '每条模型的「显示名称」会同步出现在 ReadOS 模型菜单右侧 BYOK 列；留空 Endpoint/Key 则复用第 1 步默认配置。';
    const addBtnsWrap = document.createElement('div');
    addBtnsWrap.className = 'byok-row-actions';
    const addPresets: Array<{ label: string; displayName: string; apiType: LlmApiType; model: string; endpoint?: string }> = [
      { label: '+ Chat Completions', displayName: '新模型 (Chat)', apiType: 'chat_completions', model: 'deepseek-chat', endpoint: '' },
      { label: '+ Anthropic', displayName: 'Claude (Anthropic)', apiType: 'anthropic', model: 'claude-sonnet-4-5', endpoint: 'https://api.anthropic.com' },
      { label: '+ Responses API', displayName: 'OpenAI (Responses)', apiType: 'responses', model: 'gpt-5.4', endpoint: 'https://api.openai.com/v1' },
    ];
    for (const p of addPresets) {
      const addBtn = document.createElement('button');
      addBtn.type = 'button';
      addBtn.className = 'byok-btn byok-btn-xs';
      addBtn.textContent = p.label;
      addBtn.addEventListener('click', () => {
        this.addDraftModel(p);
        this.render(shadow);
      });
      addBtnsWrap.appendChild(addBtn);
    }
    listHead.append(hintEl, addBtnsWrap);
    modelsInner.appendChild(listHead);

    const cardsWrap = document.createElement('div');
    cardsWrap.className = 'byok-model-list';

    draft.models.forEach((item, index) => {
      const isActive = draft.activeModelId === item.id;
      const card = document.createElement('div');
      card.className = `byok-model-card${isActive ? ' is-active' : ''}`;
      card.setAttribute('data-draft-model-id', item.id);

      const cardHead = document.createElement('div');
      cardHead.className = 'byok-model-card-head';
      const cardLeft = document.createElement('div');
      cardLeft.className = 'byok-model-card-left';

      if (isActive) {
        const badge = document.createElement('span');
        badge.className = 'byok-pill-active';
        badge.textContent = '当前启用';
        cardLeft.appendChild(badge);
      } else {
        const setBtn = document.createElement('button');
        setBtn.type = 'button';
        setBtn.className = 'byok-btn byok-btn-xs';
        setBtn.textContent = '设为当前';
        setBtn.addEventListener('click', () => {
          draft.activeModelId = item.id;
          this.render(shadow);
        });
        cardLeft.appendChild(setBtn);
      }

      const protoBadge = document.createElement('span');
      protoBadge.className = 'byok-pill-proto';
      protoBadge.textContent = apiTypeBadgeLabel(item.apiType);
      const idBadge = document.createElement('span');
      idBadge.className = 'byok-pill-id';
      idBadge.textContent = `ID: ${item.id}`;
      cardLeft.append(protoBadge, idBadge);

      const cardActions = document.createElement('div');
      cardActions.className = 'byok-row-actions';

      const testOneBtn = document.createElement('button');
      testOneBtn.type = 'button';
      testOneBtn.className = 'byok-btn byok-btn-xs';
      testOneBtn.textContent = '测试此模型';
      testOneBtn.addEventListener('click', async () => {
        this.statusNotice = { text: `正在测试 ${item.displayName || item.model} [${apiTypeBadgeLabel(item.apiType)}]...` };
        this.render(shadow);
        const res = await testConnectionViaExtension({
          profileId: item.id,
          apiType: item.apiType,
          endpoint: item.endpoint.trim() || draft.globalEndpoint.trim(),
          ...(item.apiKeyInput.trim()
            ? { apiKey: item.apiKeyInput.trim() }
            : !item.hasCustomKey && draft.globalApiKeyInput.trim()
              ? { apiKey: draft.globalApiKeyInput.trim() }
              : {}),
          model: item.model.trim() || item.id,
        });
        this.statusNotice = res.ok
          ? { text: `${item.displayName || item.model} 连接成功 (${res.latencyMs}ms): ${res.replyPreview || 'OK'}` }
          : { text: `${item.displayName || item.model} 连接失败 (${res.latencyMs}ms): ${res.error || '未知错误'}`, error: true };
        this.render(shadow);
      });
      cardActions.appendChild(testOneBtn);

      if (index > 0) {
        const upBtn = document.createElement('button');
        upBtn.type = 'button';
        upBtn.className = 'byok-btn byok-btn-xs';
        upBtn.textContent = '上移';
        upBtn.addEventListener('click', () => {
          const prev = draft.models[index - 1];
          draft.models[index - 1] = item;
          draft.models[index] = prev;
          this.render(shadow);
        });
        cardActions.appendChild(upBtn);
      }

      if (draft.models.length > 1) {
        const delBtn = document.createElement('button');
        delBtn.type = 'button';
        delBtn.className = 'byok-btn byok-btn-xs byok-btn-danger';
        delBtn.textContent = '删除';
        delBtn.addEventListener('click', () => {
          draft.models.splice(index, 1);
          if (draft.activeModelId === item.id && draft.models[0]) {
            draft.activeModelId = draft.models[0].id;
          }
          this.render(shadow);
        });
        cardActions.appendChild(delBtn);
      }

      cardHead.append(cardLeft, cardActions);
      card.appendChild(cardHead);

      const row1 = document.createElement('div');
      row1.className = 'byok-grid-3';

      const fName = document.createElement('div');
      fName.className = 'byok-field';
      fName.innerHTML = `<label>显示名称（DOM 清单展示）</label>`;
      const nameInput = document.createElement('input');
      nameInput.className = 'byok-input';
      nameInput.type = 'text';
      nameInput.value = item.displayName;
      nameInput.addEventListener('input', () => {
        item.displayName = nameInput.value;
      });
      fName.appendChild(nameInput);

      const fProto = document.createElement('div');
      fProto.className = 'byok-field';
      fProto.innerHTML = `<label>接口协议</label>`;
      const protoSelect = document.createElement('select');
      protoSelect.className = 'byok-select';
      for (const opt of API_TYPE_OPTIONS) {
        const o = document.createElement('option');
        o.value = opt.value;
        o.textContent = opt.label;
        o.selected = item.apiType === opt.value;
        protoSelect.appendChild(o);
      }
      protoSelect.addEventListener('change', () => {
        item.apiType = normalizeApiType(protoSelect.value);
        protoBadge.textContent = apiTypeBadgeLabel(item.apiType);
      });
      fProto.appendChild(protoSelect);

      const fUpstream = document.createElement('div');
      fUpstream.className = 'byok-field';
      fUpstream.innerHTML = `<label>上游模型名 (model)</label>`;
      const upstreamInput = document.createElement('input');
      upstreamInput.className = 'byok-input';
      upstreamInput.type = 'text';
      upstreamInput.value = item.model;
      upstreamInput.addEventListener('input', () => {
        item.model = upstreamInput.value;
      });
      fUpstream.appendChild(upstreamInput);

      row1.append(fName, fProto, fUpstream);
      card.appendChild(row1);

      const row2 = document.createElement('div');
      row2.className = 'byok-grid-2';

      const fCustomEp = document.createElement('div');
      fCustomEp.className = 'byok-field';
      fCustomEp.innerHTML = `<label>独立 API Base URL（留空复用默认网关）</label>`;
      const customEpInput = document.createElement('input');
      customEpInput.className = 'byok-input';
      customEpInput.type = 'text';
      customEpInput.value = item.endpoint;
      customEpInput.placeholder = draft.globalEndpoint || 'https://api.deepseek.com/v1';
      customEpInput.addEventListener('input', () => {
        item.endpoint = customEpInput.value;
      });
      fCustomEp.appendChild(customEpInput);

      const fCustomKey = document.createElement('div');
      fCustomKey.className = 'byok-field';
      fCustomKey.innerHTML = `<label>独立 API Key（留空复用全局 Key）</label>`;
      const customKeyInput = document.createElement('input');
      customKeyInput.className = 'byok-input';
      customKeyInput.type = 'password';
      customKeyInput.value = item.apiKeyInput;
      customKeyInput.placeholder = item.hasCustomKey ? '已保存独立 Key（留空保持不变）' : '留空复用默认 Key';
      customKeyInput.addEventListener('input', () => {
        item.apiKeyInput = customKeyInput.value;
        if (item.apiKeyInput.trim()) item.clearCustomKey = false;
      });
      fCustomKey.appendChild(customKeyInput);

      row2.append(fCustomEp, fCustomKey);
      card.appendChild(row2);
      cardsWrap.appendChild(card);
    });

    modelsInner.appendChild(cardsWrap);
    modelsDetails.appendChild(modelsInner);
    body.appendChild(modelsDetails);

    // ==================== Collapsible: Tools, Prompts, Image, Assets ====================
    const advDetails = document.createElement('details');
    advDetails.className = 'byok-details';
    const advSummary = document.createElement('summary');
    advSummary.textContent = '高级 · 工具权限、推理参数、生图接口与提示词设置';
    advDetails.appendChild(advSummary);

    const advBody = document.createElement('div');
    advBody.className = 'byok-details-body';

    const gridVer = document.createElement('div');
    gridVer.className = 'byok-grid-3';

    const effortSelect = document.createElement('select');
    effortSelect.className = 'byok-select';
    for (const opt of ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']) {
      const o = document.createElement('option');
      o.value = opt;
      o.textContent = opt;
      o.selected = draft.effort === opt;
      effortSelect.appendChild(o);
    }
    effortSelect.addEventListener('change', () => {
      draft.effort = effortSelect.value as ReasoningEffort;
    });
    const fEff = document.createElement('div');
    fEff.className = 'byok-field';
    fEff.innerHTML = `<label>思考强度</label>`;
    fEff.appendChild(effortSelect);

    const verbositySelect = document.createElement('select');
    verbositySelect.className = 'byok-select';
    for (const v of ['low', 'medium', 'high']) {
      const o = document.createElement('option');
      o.value = v;
      o.textContent = v;
      o.selected = draft.verbosity === v;
      verbositySelect.appendChild(o);
    }
    verbositySelect.addEventListener('change', () => {
      draft.verbosity = verbositySelect.value as VerbosityLevel;
    });
    const fV = document.createElement('div');
    fV.className = 'byok-field';
    fV.innerHTML = `<label>输出详略</label>`;
    fV.appendChild(verbositySelect);

    const maxRoundsInput = document.createElement('input');
    maxRoundsInput.className = 'byok-input';
    maxRoundsInput.type = 'number';
    maxRoundsInput.min = '4';
    maxRoundsInput.max = '100';
    maxRoundsInput.value = String(draft.maxRounds);
    maxRoundsInput.addEventListener('input', () => {
      draft.maxRounds = Number.parseInt(maxRoundsInput.value, 10) || 40;
    });
    const fR = document.createElement('div');
    fR.className = 'byok-field';
    fR.innerHTML = `<label>最大工具轮次</label>`;
    fR.appendChild(maxRoundsInput);

    gridVer.append(fEff, fV, fR);
    advBody.appendChild(gridVer);

    const gridImg = document.createElement('div');
    gridImg.className = 'byok-grid-2';
    const imgEpInput = document.createElement('input');
    imgEpInput.className = 'byok-input';
    imgEpInput.value = draft.imageEndpoint;
    imgEpInput.placeholder = '留空复用默认网关';
    imgEpInput.addEventListener('input', () => {
      draft.imageEndpoint = imgEpInput.value;
    });
    const imgModelInput = document.createElement('input');
    imgModelInput.className = 'byok-input';
    imgModelInput.value = draft.imageModel;
    imgModelInput.placeholder = 'gpt-image-2';
    imgModelInput.addEventListener('input', () => {
      draft.imageModel = imgModelInput.value;
    });
    const fImg1 = document.createElement('div');
    fImg1.className = 'byok-field';
    fImg1.innerHTML = `<label>生图 Endpoint（可选）</label>`;
    fImg1.appendChild(imgEpInput);
    const fImg2 = document.createElement('div');
    fImg2.className = 'byok-field';
    fImg2.innerHTML = `<label>生图模型名</label>`;
    fImg2.appendChild(imgModelInput);
    gridImg.append(fImg1, fImg2);
    advBody.appendChild(gridImg);

    const personaCheck = document.createElement('input');
    personaCheck.type = 'checkbox';
    personaCheck.checked = draft.enableReadexPersona;
    personaCheck.addEventListener('change', () => {
      draft.enableReadexPersona = personaCheck.checked;
    });
    const uiCheck = document.createElement('input');
    uiCheck.type = 'checkbox';
    uiCheck.checked = draft.enableIntelligentUi;
    uiCheck.addEventListener('change', () => {
      draft.enableIntelligentUi = uiCheck.checked;
    });

    const pRow = document.createElement('div');
    pRow.className = 'byok-toggles';
    const lPersona = document.createElement('label');
    lPersona.className = 'byok-check';
    lPersona.append(personaCheck, document.createTextNode('启用 Readex 助教提示词'));
    const lUi = document.createElement('label');
    lUi.className = 'byok-check';
    lUi.append(uiCheck, document.createTextNode('启用 Intelligent UI (DIL) 手册'));
    pRow.append(lPersona, lUi);
    advBody.appendChild(pRow);

    const customPromptArea = document.createElement('textarea');
    customPromptArea.className = 'byok-textarea';
    customPromptArea.value = draft.customSystemPrompt;
    customPromptArea.placeholder = '可选追加自定义 System Prompt...';
    customPromptArea.addEventListener('input', () => {
      draft.customSystemPrompt = customPromptArea.value;
    });
    const fCustomP = document.createElement('div');
    fCustomP.className = 'byok-field';
    fCustomP.innerHTML = `<label>追加自定义系统指令</label>`;
    fCustomP.appendChild(customPromptArea);
    advBody.appendChild(fCustomP);

    if (isGmUserScriptEnvironment()) {
      const userscriptAssetsInput = document.createElement('input');
      userscriptAssetsInput.className = 'byok-input';
      userscriptAssetsInput.type = 'text';
      userscriptAssetsInput.value = draft.userscriptAssetsUrl;
      userscriptAssetsInput.placeholder = '留空则自动从安装页来源推断，如 http://127.0.0.1:4173/assets/agent-sdk/';
      userscriptAssetsInput.addEventListener('input', () => {
        draft.userscriptAssetsUrl = userscriptAssetsInput.value;
      });
      const fAssets = document.createElement('div');
      fAssets.className = 'byok-field';
      fAssets.innerHTML = `<label>油猴扩展资源目录（懒加载运行时 / PDF / Kernel WASM）</label>`;
      fAssets.appendChild(userscriptAssetsInput);
      advBody.appendChild(fAssets);
    }

    const toolGrid = document.createElement('div');
    toolGrid.className = 'byok-toggles';
    for (const item of TOOL_LABELS) {
      const lbl = document.createElement('label');
      lbl.className = 'byok-check';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = draft.tools[item.key];
      cb.addEventListener('change', () => {
        draft.tools[item.key] = cb.checked;
      });
      lbl.append(cb, document.createTextNode(item.label));
      toolGrid.appendChild(lbl);
    }
    advBody.appendChild(toolGrid);
    advDetails.appendChild(advBody);
    body.appendChild(advDetails);

    if (this.statusNotice) {
      const notice = document.createElement('div');
      notice.className = `byok-notice${this.statusNotice.error ? ' error' : ''}`;
      notice.textContent = this.statusNotice.text;
      body.appendChild(notice);
    }

    // ==================== STEP 3 Footer ====================
    const footer = document.createElement('div');
    footer.className = 'byok-footer';
    const leftBtns = document.createElement('div');
    leftBtns.className = 'byok-row-actions';

    if (settings.enabled) {
      const syncBtn = document.createElement('button');
      syncBtn.type = 'button';
      syncBtn.className = 'byok-btn';
      syncBtn.textContent = '同步云端索引';
      syncBtn.addEventListener('click', async () => {
        try {
          const idx = await this.requestCloudSync();
          broadcastRuntimeCounts({
            cloudFilesCount: idx.filesCount,
            cloudFoldersCount: idx.foldersCount,
            localThreadsCount: this.runtimeCounts.localThreadsCount,
          });
          this.statusNotice = { text: `同步完成: ${idx.filesCount} 个云端文件，${idx.foldersCount} 个文件夹` };
        } catch (e) {
          this.statusNotice = { text: e instanceof Error ? e.message : String(e), error: true };
        }
        this.render(shadow);
      });

      const disableBtn = document.createElement('button');
      disableBtn.type = 'button';
      disableBtn.className = 'byok-btn byok-btn-danger';
      disableBtn.textContent = '退出免费版（恢复原生 ReadOS）';
      disableBtn.addEventListener('click', async () => {
        await updatePluginSettings({ enabled: false });
        pageWin.postMessage({ channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'DEACTIVATE_RUNTIME' }, pageWin.location.origin);
        pageWin.dispatchEvent(new pageWin.Event('reados:model-access-refresh'));
        this.modalOpen = false;
        this.draft = null;
        this.render(shadow);
      });
      leftBtns.append(syncBtn, disableBtn);
    } else {
      const saveOnlyBtn = document.createElement('button');
      saveOnlyBtn.type = 'button';
      saveOnlyBtn.className = 'byok-btn';
      saveOnlyBtn.textContent = '仅保存草稿（保持原生）';
      saveOnlyBtn.addEventListener('click', async () => {
        try {
          await updatePluginSettings(this.buildPatchFromDraft(draft, false));
          this.draft = createDraftFromSettings();
          this.statusNotice = { text: '已保存配置！当前仍为原生 ReadOS 模式（随时点击右侧绿色按钮开启免费版）。' };
        } catch (e) {
          this.statusNotice = { text: e instanceof Error ? e.message : String(e), error: true };
        }
        this.render(shadow);
      });
      leftBtns.append(saveOnlyBtn);
    }

    const saveEnableBtn = document.createElement('button');
    saveEnableBtn.type = 'button';
    saveEnableBtn.className = 'byok-btn byok-btn-primary';
    saveEnableBtn.textContent = settings.enabled
      ? '保存设置并同步目录'
      : '保存并开启 BYOK 免费版（懒加载引擎）';
    saveEnableBtn.addEventListener('click', async () => {
      try {
        const saved = await updatePluginSettings(this.buildPatchFromDraft(draft, true));
        this.notifyAfterSave(saved.model);
        this.draft = createDraftFromSettings();
        this.statusNotice = {
          text:
            saved.shellRuntime === 'kernel'
              ? '已保存并开启免费版！正在后台按需加载 Linux Kernel 内核（可关闭弹窗查看顶部进度条）。'
              : '已保存并开启 BYOK 免费版 (JS Runtime)！ReadOS 模型选择器已同步 BYOK 清单。',
        };
      } catch (e) {
        this.statusNotice = { text: e instanceof Error ? e.message : String(e), error: true };
      }
      this.render(shadow);
    });

    footer.append(leftBtns, saveEnableBtn);
    modal.append(header, body, footer);
    backdrop.appendChild(modal);
    shadow.appendChild(backdrop);
  }
}

export const inPagePluginUi = new InPagePluginUiController();
