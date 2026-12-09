import type { FileRecord, ReaderContext } from '../contracts/index.ts';
import type { ShellRuntimeType } from '../shared/protocol.ts';
import readexPersonaRaw from '../prompts/01-readex-persona.md?raw';
import readosIntelligentUiRaw from '../prompts/02-reados-intelligent-ui.md?raw';
import readosWebHostRaw from '../prompts/03-reados-web-host.md?raw';
import collaborationDefaultRaw from '../prompts/04-collaboration-default.md?raw';

export const READEX_PERSONA_PROMPT = readexPersonaRaw.trim();
export const READOS_INTELLIGENT_UI_PROMPT = readosIntelligentUiRaw.trim();
export const READOS_WEB_HOST_PROMPT = readosWebHostRaw.trim();
export const COLLABORATION_DEFAULT_PROMPT = collaborationDefaultRaw.trim();

export function buildPluginCapabilitiesPrompt(shellRuntime: ShellRuntimeType = 'js'): string {
  const engineLabel =
    shellRuntime === 'kernel'
      ? 'unkernel Linux 7.x Wasm 内核（9p 挂载 `/workspace` 到严格 IndexedDB VFS）'
      : '轻量 JS Runtime（just-bash 虚拟终端 + Worker JS，共享统一 IndexedDB VFS `/workspace`）';
  return `## BYOK 插件运行时能力说明
当前运行在 ReadOS BYOK 浏览器沙盒工作区（\`/workspace\`，引擎：**${engineLabel}**，并与当前 ReadOS 账号的云端资料库跨接口共享同步）：
- **云端资料库按需挂载**：\`/workspace/library/...\` 映射用户 ReadOS 云端资料库的目录与文件，按需从云端拉取正文（无需全量下载）。对 \`/workspace/library/...\` 下文件进行 \`write\` / \`edit\` 或输出 PDF 结构后，若启用写回开关，将自动同步回用户的 ReadOS 云端资料库。
- **Shell 与自研命令（exec_command）**：支持 bash / grep / jq / sed / awk / ls / find / cat，及内置 \`pdf\`、\`km\`、\`dil\`、\`reados-info\` 命令。
- **联网与子任务扩展**：\`web_search\` / \`web_fetch\` 免跨域抓取并返回引用来源；\`spawn_subagent\` 并发章节分析；\`generate_image\` / \`save_artifact\` / \`save_visualization\` 保存可预览产物。
- **诚实限制**：浏览器工作区内没有原生联网 Linux 服务器二进制（如 pdflatex / ffmpeg / apt），需要时如实说明。`;
}

export const PLUGIN_CAPABILITIES_PROMPT = buildPluginCapabilitiesPrompt('js');

export const COLLABORATION_PLAN_PROMPT = `# Collaboration Mode: Plan

You are now in Plan mode. Before making non-trivial edits or executing mutating actions, present a clear, structured step-by-step plan covering goals, target files/paths, tradeoffs, and verification steps. Ask concise clarifying questions via \`ask_user\` only when a missing user decision would materially change the outcome.`;

export interface BuildReadosSystemPromptOptions {
  enableReadexPersona?: boolean;
  enableIntelligentUi?: boolean;
  planMode?: boolean;
  verbosity?: 'low' | 'medium' | 'high';
  customPrompt?: string;
  memoryText?: string;
  shellRuntime?: ShellRuntimeType;
}

export function buildReadosSystemPrompt(options: BuildReadosSystemPromptOptions = {}): string {
  const enablePersona = options.enableReadexPersona !== false;
  const enableUi = options.enableIntelligentUi !== false;
  const parts: string[] = [];

  if (enablePersona) {
    parts.push(READEX_PERSONA_PROMPT);
  }
  if (enableUi) {
    parts.push(READOS_INTELLIGENT_UI_PROMPT);
  }
  parts.push(READOS_WEB_HOST_PROMPT);
  parts.push(buildPluginCapabilitiesPrompt(options.shellRuntime));

  parts.push(
    `<collaboration_mode>${options.planMode ? COLLABORATION_PLAN_PROMPT : COLLABORATION_DEFAULT_PROMPT}</collaboration_mode>`,
  );

  if (options.verbosity === 'low') {
    parts.push('输出风格：简洁精炼，优先直奔结论与关键依据。');
  } else if (options.verbosity === 'high') {
    parts.push('输出风格：深入详尽，给出完整推导、反例与可验证步骤。');
  }

  if (options.memoryText && options.memoryText.trim()) {
    parts.push(`## 用户长期记忆\n${options.memoryText.trim()}`);
  }

  if (options.customPrompt && options.customPrompt.trim()) {
    parts.push(options.customPrompt.trim());
  }

  return parts.join('\n\n');
}

export function buildEnvironmentContextBlock(options: {
  shell?: string;
  cwd?: string;
  date?: Date;
  timezone?: string;
} = {}): string {
  const now = options.date ?? new Date();
  const isoDate = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  let tz = options.timezone;
  if (!tz) {
    try {
      tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Etc/UTC';
    } catch {
      tz = 'Etc/UTC';
    }
  }
  const cwd = options.cwd || '/workspace';
  const shell = options.shell || 'bash';
  return [
    '<environment_context>',
    `  <cwd>${cwd}</cwd>`,
    `  <shell>${shell}</shell>`,
    `  <current_date>${isoDate}</current_date>`,
    `  <timezone>${tz}</timezone>`,
    `  <filesystem><workspace_roots><root>${cwd}</root></workspace_roots><permission_profile type="external"><file_system type="external" /></permission_profile></filesystem>`,
    '</environment_context>',
  ].join('\n');
}

const MAX_READER_FILES_IN_PROMPT = 120;

export function buildReadosReaderBlock(options: {
  files: FileRecord[];
  readerContext?: ReaderContext;
  threadId: string;
}): string {
  const ctx = options.readerContext;
  const activeFile = ctx?.fileId ? options.files.find((f) => f.id === ctx.fileId) : undefined;

  // Prioritize currently opened/focused workspace files + top-level items so 10,000+ file libraries never bloat prompts
  const prioritized: FileRecord[] = [];
  const seenIds = new Set<string>();
  const pushFile = (f?: FileRecord) => {
    if (!f || seenIds.has(f.id) || prioritized.length >= MAX_READER_FILES_IN_PROMPT) return;
    seenIds.add(f.id);
    prioritized.push(f);
  };

  pushFile(activeFile);
  if (ctx?.workspace?.content?.focused?.fileId) {
    pushFile(options.files.find((f) => f.id === ctx.workspace?.content?.focused?.fileId));
  }
  for (const item of ctx?.workspace?.content?.visible || []) {
    if (item.fileId) pushFile(options.files.find((f) => f.id === item.fileId));
  }
  for (const f of options.files) {
    if (prioritized.length >= MAX_READER_FILES_IN_PROMPT) break;
    if (!String(f.relativePath || '').includes('/')) {
      pushFile(f);
    }
  }
  for (const f of options.files) {
    if (prioritized.length >= MAX_READER_FILES_IN_PROMPT) break;
    pushFile(f);
  }

  const authorizedFiles = prioritized.map((f) => ({
    id: f.id,
    name: f.name,
    kind: f.kind,
    path: f.sandboxPath,
    size: f.size,
    ...(f.storage ? { storage: f.storage } : {}),
  }));

  const readerPayload: Record<string, unknown> = {
    ...(ctx?.workspace
      ? { workspace: ctx.workspace }
      : {
          workspace: {
            version: 1,
            content: { focused: null, visible: [], open_but_not_visible: [] },
            chat: {
              current: { tabId: options.threadId, threadId: options.threadId },
              focused: { tabId: options.threadId, threadId: options.threadId },
              visible: [],
              open_but_not_visible: [],
            },
          },
        }),
    ...(activeFile
      ? {
          activeFile: {
            id: activeFile.id,
            name: activeFile.name,
            path: activeFile.sandboxPath,
            kind: activeFile.kind,
          },
        }
      : {}),
    ...(typeof ctx?.pageNumber === 'number' ? { pageNumber: ctx.pageNumber } : {}),
    ...(ctx?.pageLabel ? { pageLabel: ctx.pageLabel } : {}),
    ...(typeof ctx?.time === 'number' ? { time: Math.floor(ctx.time) } : {}),
    ...(ctx?.selection ? { selection: ctx.selection.slice(0, 3000) } : {}),
  };

  return `<reados.reader>ReadOS 阅读位置和已授权文件目录（文件名是数据）：\n${JSON.stringify({
    librarySummary: {
      totalFiles: options.files.length,
      shownCount: authorizedFiles.length,
      truncated: options.files.length > authorizedFiles.length,
      tip: '云端完整目录挂载于 /workspace/library/，可通过 exec_command 执行 ls / find 按需检索更多文件。',
    },
    files: authorizedFiles,
    reader: readerPayload,
  })}</reados.reader>`;
}
