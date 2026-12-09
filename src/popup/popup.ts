import {
  type CustomModelProfile,
  DEFAULT_MODELS,
  findModelProfile,
  generateByokProfileId,
  type LlmApiType,
  normalizeApiType,
  normalizeShellRuntime,
  type PluginSettings,
  type ReasoningEffort,
  type RuntimeStatusSnapshot,
  type ShellRuntimeType,
} from '../shared/protocol.ts';

function $<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing #${id}`);
  return el as T;
}

const statusBadge = $<HTMLDivElement>('statusBadge');
const tabStatusText = $<HTMLDivElement>('tabStatusText');
const enabledToggle = $<HTMLInputElement>('enabledToggle');
const openInPageBtn = $<HTMLButtonElement>('openInPageBtn');

const rtJsBtn = $<HTMLButtonElement>('rtJsBtn');
const rtKernelBtn = $<HTMLButtonElement>('rtKernelBtn');

const profileCount = $<HTMLSpanElement>('profileCount');
const profileSelect = $<HTMLSelectElement>('profileSelect');
const addProfileBtn = $<HTMLButtonElement>('addProfileBtn');
const deleteProfileBtn = $<HTMLButtonElement>('deleteProfileBtn');
const profileIdLabel = $<HTMLSpanElement>('profileIdLabel');

const displayNameInput = $<HTMLInputElement>('displayNameInput');
const apiTypeSelect = $<HTMLSelectElement>('apiTypeSelect');
const endpointInput = $<HTMLInputElement>('endpointInput');
const apiKeyInput = $<HTMLInputElement>('apiKeyInput');
const toggleKeyBtn = $<HTMLButtonElement>('toggleKeyBtn');
const modelInput = $<HTMLInputElement>('modelInput');
const effortSelect = $<HTMLSelectElement>('effortSelect');
const globalEndpointInput = $<HTMLInputElement>('globalEndpointInput');
const globalApiKeyInput = $<HTMLInputElement>('globalApiKeyInput');
const feedbackMsg = $<HTMLDivElement>('feedbackMsg');

let activeTabId: number | null = null;
let loadedSettings: PluginSettings | null = null;
let draftModels: CustomModelProfile[] = [];
let selectedProfileId = '';
let selectedRuntime: ShellRuntimeType = 'js';

function apiTypeShort(t?: LlmApiType): string {
  if (t === 'anthropic') return 'Anthropic';
  if (t === 'responses') return 'Responses';
  return 'Chat';
}

function showFeedback(text: string, error = false): void {
  feedbackMsg.textContent = text;
  feedbackMsg.className = `msg${error ? ' error' : ''}`;
  feedbackMsg.style.display = 'block';
}

function renderRuntimeButtons(): void {
  rtJsBtn.classList.toggle('is-active', selectedRuntime === 'js');
  rtKernelBtn.classList.toggle('is-active', selectedRuntime === 'kernel');
}

function commitCurrentFieldsToDraft(): void {
  const profile = draftModels.find((m) => m.id === selectedProfileId);
  if (!profile) return;
  const upstreamModel = modelInput.value.trim();
  const displayName = displayNameInput.value.trim();
  profile.displayName = displayName || upstreamModel || profile.id;
  profile.apiType = normalizeApiType(apiTypeSelect.value);
  profile.model = upstreamModel || profile.model || profile.id;
  const ep = endpointInput.value.trim();
  if (ep) profile.endpoint = ep;
  else delete profile.endpoint;
  const key = apiKeyInput.value.trim();
  if (key) profile.apiKey = key;
}

function renderProfileSelect(): void {
  profileCount.textContent = String(draftModels.length);
  profileSelect.replaceChildren();
  for (const m of draftModels) {
    const opt = document.createElement('option');
    opt.value = m.id;
    opt.textContent = `${m.displayName || m.model || m.id} [${apiTypeShort(m.apiType)}]`;
    opt.selected = m.id === selectedProfileId;
    profileSelect.appendChild(opt);
  }
  deleteProfileBtn.disabled = draftModels.length <= 1;
}

function loadSelectedProfileToInputs(): void {
  const profile = draftModels.find((m) => m.id === selectedProfileId) || draftModels[0];
  if (!profile) return;
  selectedProfileId = profile.id;
  profileIdLabel.textContent = profile.id;
  displayNameInput.value = profile.displayName || profile.model || profile.id;
  apiTypeSelect.value = normalizeApiType(profile.apiType ?? loadedSettings?.apiType);
  modelInput.value = profile.model || profile.id;
  endpointInput.value = profile.endpoint || loadedSettings?.endpoint || '';
  apiKeyInput.value = profile.apiKey || '';
  apiKeyInput.placeholder = profile.apiKey
    ? '已填独立 Key（留空保持不变）'
    : loadedSettings?.apiKey
      ? '留空复用默认网关 Key，或填写独立 Key'
      : '输入 sk-...';
}

async function initPopup(): Promise<void> {
  const [settingsRes, tabRes] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'GET_FULL_SETTINGS' }) as Promise<{ ok: boolean; settings?: PluginSettings }>,
    chrome.runtime.sendMessage({ type: 'GET_TAB_STATE' }) as Promise<{
      ok: boolean;
      tabId?: number | null;
      tabUrl?: string;
      snapshot?: RuntimeStatusSnapshot | null;
    }>,
  ]);

  activeTabId = typeof tabRes?.tabId === 'number' ? tabRes.tabId : null;

  if (settingsRes?.ok && settingsRes.settings) {
    const s = settingsRes.settings;
    loadedSettings = s;
    enabledToggle.checked = s.enabled;
    selectedRuntime = normalizeShellRuntime(s.shellRuntime);
    renderRuntimeButtons();
    globalEndpointInput.value = s.endpoint;
    globalApiKeyInput.value = s.apiKey;
    effortSelect.value = s.effort;

    draftModels = (s.models.length > 0 ? s.models : DEFAULT_MODELS).map((m) => ({ ...m }));
    const active = findModelProfile(draftModels, s.model) || draftModels[0];
    selectedProfileId = active.id;
    renderProfileSelect();
    loadSelectedProfileToInputs();
  }

  const snap = tabRes?.snapshot;
  const tabUrl = tabRes?.tabUrl || '';
  const isWorkspacePath = Boolean(snap && snap.pathname !== '/admin' && !snap.pathname.startsWith('/admin/'));
  if (snap && snap.active) {
    statusBadge.textContent = 'BYOK 已激活';
    statusBadge.className = 'badge active';
    tabStatusText.textContent = `账号 ${snap.userName || ''} (${snap.userEmail || ''}) · 云端 ${snap.cloudFilesCount} 文件 · 本地对话 ${snap.localThreadsCount} 条`;
    openInPageBtn.disabled = false;
  } else if (snap && snap.authenticated && isWorkspacePath) {
    statusBadge.textContent = '原生模式';
    statusBadge.className = 'badge';
    tabStatusText.textContent = '当前为原生 ReadOS 模式（已自动加速超大资料库）；勾选上方「开启 BYOK 免费版」或点击保存即可懒加载切换。';
    openInPageBtn.disabled = false;
  } else if (snap && !snap.authenticated && tabUrl.includes('reados.ai')) {
    statusBadge.textContent = '静默 (未登录)';
    statusBadge.className = 'badge';
    tabStatusText.textContent = '当前未登录 ReadOS，插件完全静默；登录后在 reados.ai 任意工作区页面生效。';
    openInPageBtn.disabled = true;
  } else if (tabUrl.includes('reados.ai')) {
    statusBadge.textContent = '静默';
    statusBadge.className = 'badge';
    tabStatusText.textContent = '当前处于非工作区页面。进入 https://reados.ai/ 并登录后生效。';
    openInPageBtn.disabled = true;
  } else {
    statusBadge.textContent = '待机';
    statusBadge.className = 'badge';
    tabStatusText.textContent = '当前标签页非 reados.ai。';
    openInPageBtn.disabled = true;
  }
}

rtJsBtn.addEventListener('click', () => {
  selectedRuntime = 'js';
  renderRuntimeButtons();
});

rtKernelBtn.addEventListener('click', () => {
  selectedRuntime = 'kernel';
  renderRuntimeButtons();
});

toggleKeyBtn.addEventListener('click', () => {
  const show = apiKeyInput.type === 'password';
  apiKeyInput.type = show ? 'text' : 'password';
  toggleKeyBtn.textContent = show ? '隐藏' : '显示';
});

profileSelect.addEventListener('change', () => {
  commitCurrentFieldsToDraft();
  renderProfileSelect();
  selectedProfileId = profileSelect.value;
  loadSelectedProfileToInputs();
});

addProfileBtn.addEventListener('click', () => {
  commitCurrentFieldsToDraft();
  const newId = generateByokProfileId();
  const currentProto = normalizeApiType(apiTypeSelect.value);
  draftModels.push({
    id: newId,
    displayName: `自定义模型 ${draftModels.length + 1}`,
    apiType: currentProto,
    model: currentProto === 'anthropic' ? 'claude-sonnet-4-5' : currentProto === 'responses' ? 'gpt-5.4' : 'deepseek-chat',
    endpoint: endpointInput.value.trim() || globalEndpointInput.value.trim(),
  });
  selectedProfileId = newId;
  renderProfileSelect();
  loadSelectedProfileToInputs();
  displayNameInput.focus();
  displayNameInput.select();
});

deleteProfileBtn.addEventListener('click', () => {
  if (draftModels.length <= 1) return;
  draftModels = draftModels.filter((m) => m.id !== selectedProfileId);
  selectedProfileId = draftModels[0].id;
  renderProfileSelect();
  loadSelectedProfileToInputs();
});

$('presetDeepSeek').addEventListener('click', () => {
  apiTypeSelect.value = 'chat_completions';
  endpointInput.value = 'https://api.deepseek.com/v1';
  modelInput.value = 'deepseek-chat';
  if (!displayNameInput.value.trim() || displayNameInput.value.startsWith('自定义模型')) {
    displayNameInput.value = 'DeepSeek Chat';
  }
});
$('presetOpenAI').addEventListener('click', () => {
  apiTypeSelect.value = 'chat_completions';
  endpointInput.value = 'https://api.openai.com/v1';
  modelInput.value = 'gpt-4.1';
  if (!displayNameInput.value.trim() || displayNameInput.value.startsWith('自定义模型')) {
    displayNameInput.value = 'OpenAI GPT-4.1';
  }
});
$('presetAnthropic').addEventListener('click', () => {
  apiTypeSelect.value = 'anthropic';
  endpointInput.value = 'https://api.anthropic.com';
  modelInput.value = 'claude-sonnet-4-5';
  if (!displayNameInput.value.trim() || displayNameInput.value.startsWith('自定义模型')) {
    displayNameInput.value = 'Claude (Anthropic)';
  }
});
$('presetResponses').addEventListener('click', () => {
  apiTypeSelect.value = 'responses';
  endpointInput.value = 'https://api.openai.com/v1';
  modelInput.value = 'gpt-5.4';
  if (!displayNameInput.value.trim() || displayNameInput.value.startsWith('自定义模型')) {
    displayNameInput.value = 'GPT-5.4 (Responses)';
  }
});
$('presetLocal').addEventListener('click', () => {
  endpointInput.value = apiTypeSelect.value === 'anthropic' ? 'http://127.0.0.1:8787' : 'http://127.0.0.1:8787/v1';
  if (!modelInput.value.trim() || modelInput.value === 'deepseek-chat') {
    modelInput.value = 'workbuddy/glm-5.3-flash';
  }
});

enabledToggle.addEventListener('change', async () => {
  await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    patch: { enabled: enabledToggle.checked, shellRuntime: selectedRuntime },
  });
  await initPopup();
});

openInPageBtn.addEventListener('click', async () => {
  if (!activeTabId) return;
  await chrome.tabs.sendMessage(activeTabId, { type: 'OPEN_BYOK_SETTINGS' }).catch(() => undefined);
  window.close();
});

$('saveBtn').addEventListener('click', async () => {
  commitCurrentFieldsToDraft();
  renderProfileSelect();

  const globalEp = globalEndpointInput.value.trim() || endpointInput.value.trim();
  const globalKey = globalApiKeyInput.value.trim() || apiKeyInput.value.trim();
  const res = (await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    patch: {
      enabled: enabledToggle.checked,
      shellRuntime: selectedRuntime,
      apiType: normalizeApiType(apiTypeSelect.value),
      endpoint: globalEp,
      ...(globalKey ? { apiKey: globalKey } : { clearApiKey: true }),
      model: selectedProfileId,
      models: draftModels,
      effort: effortSelect.value as ReasoningEffort,
    },
  })) as { ok?: boolean; error?: string; settings?: PluginSettings };
  if (res?.ok) {
    if (res.settings) loadedSettings = res.settings;
    showFeedback(enabledToggle.checked ? '已保存并同步（BYOK 已开启）' : '已保存配置');
  } else {
    showFeedback(res?.error || '保存失败', true);
  }
});

$('testBtn').addEventListener('click', async () => {
  commitCurrentFieldsToDraft();
  showFeedback('正在测试连接...');
  const res = (await chrome.runtime.sendMessage({
    type: 'TEST_CONNECTION',
    overrides: {
      profileId: selectedProfileId,
      apiType: normalizeApiType(apiTypeSelect.value),
      endpoint: endpointInput.value.trim() || globalEndpointInput.value.trim(),
      apiKey: apiKeyInput.value.trim() || globalApiKeyInput.value.trim(),
      model: modelInput.value.trim(),
    },
  })) as { ok?: boolean; latencyMs?: number; model?: string; replyPreview?: string; error?: string };
  if (res?.ok) {
    showFeedback(`连接成功 (${res.latencyMs}ms · ${res.model}): ${res.replyPreview || 'OK'}`);
  } else {
    showFeedback(`连接失败: ${res?.error || '未知错误'}`, true);
  }
});

$('openAppBtn').addEventListener('click', () => {
  void chrome.tabs.create({ url: 'https://reados.ai/' });
});

void initPopup();
