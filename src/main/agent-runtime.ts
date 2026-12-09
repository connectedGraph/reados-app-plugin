import {
  type AgentTool,
  COMPACT_SYSTEM_PROMPT,
  compactEnvelope,
  compactRequest,
  createFileTools,
  createIsolatedRunner,
  createShellPort,
  createToolRegistry,
  estimateMessages,
  parseToolArguments,
  planBatchSegments,
  runAgentLoop,
  runLimited,
  type ToolCall,
  toolEnvelope,
  unwrapToolEnvelope,
} from '@chuqing/jsa-core';
import type {
  AcceptedConversationAttachment,
  AcceptedMarkdownSelectionAnnotation,
  ChatMessage,
  CodexItem,
  FileRecord,
  KnowledgeMap,
  OutlineEntry,
  PDFPageLabelRule,
  ReaderContext,
  ResponseAnnotation,
  UsageRecord,
  User,
} from '../contracts/index.ts';
import type { ReasoningEffort, ServiceTier, ThreadDetail } from './types.ts';
import {
  createBridgedSdkAssetLoader,
  fetchAssetBytesViaBridge,
  generateImageViaExtension,
  getKernelScriptUrl,
  getKernelWasmUrl,
  getPublicSettingsSnapshot,
  setRuntimeLoadProgress,
  streamChatCompletion,
  webFetchViaExtension,
  webSearchViaExtension,
} from './bridge-client.ts';
import {
  type CloudLazyVfsPort,
  getCloudCatalog,
  getNativeFetch,
  getOrCreateCloudVfs,
  normalizeSandboxPath,
  refreshCloudCatalog,
  saveCloudPdfStructure,
  toGuestPath,
} from './cloud-vfs-bridge.ts';
import { waitPendingBackgroundCatalog } from './api-router.ts';
import { createCustomReadosCommands } from './custom-commands.ts';
import { sharedThreadEventBus } from './event-bus.ts';
import { pageWin } from './page-window.ts';
import { buildEnvironmentContextBlock, buildReadosReaderBlock, buildReadosSystemPrompt } from './prompts.ts';
import { protocolRoutePath } from '../shared/net-ops.ts';
import { findModelProfile, normalizeApiType, type ShellRuntimeType } from '../shared/protocol.ts';
import type { LoadedKernelRuntimeApi } from '../shared/runtime-host-contract.ts';
import {
  appendUsageRecord,
  getLocalThreadData,
  getLocalThreadMeta,
  getUserMemory,
  saveArtifact,
  saveLocalThreadData,
  saveLocalThreadMeta,
  setUserMemory,
  type StoredThreadData,
} from './storage.ts';

export interface StartTurnInput {
  message?: string;
  text?: string;
  attachments?: AcceptedConversationAttachment[];
  model?: string;
  effort?: ReasoningEffort | null;
  serviceTier?: ServiceTier | null;
  fastMode?: boolean;
  planMode?: boolean;
  collaborationMode?: string;
  readerContext?: ReaderContext;
  submissionId?: string;
  readexWebMarkdownAnnotations?: AcceptedMarkdownSelectionAnnotation[];
  responseAnnotations?: ResponseAnnotation[];
}

interface PendingQuestionWaiter {
  requestId: string;
  itemId: string;
  resolve: (answers: Record<string, { answers: string[] }>) => void;
  reject: (err: Error) => void;
}

interface ActiveTurnRun {
  turnId: string;
  threadId: string;
  controller: AbortController;
  pendingQuestion?: PendingQuestionWaiter;
}

type WireMessage = StoredThreadData['history'][number];

function genId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return btoa(parts.join(''));
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function extractBase64Images(value: unknown): Array<{ mimeType: string; b64: string; url: string }> {
  const found: Array<{ mimeType: string; b64: string; url: string }> = [];
  const pushUrl = (dataUrl: string) => {
    const m = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
    if (m) {
      found.push({ mimeType: m[1], b64: m[2], url: dataUrl });
    }
  };
  const scan = (node: unknown) => {
    if (!node) return;
    if (typeof node === 'string') {
      if (node.startsWith('data:image/')) pushUrl(node);
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) scan(item);
      return;
    }
    if (typeof node === 'object') {
      const obj = node as Record<string, unknown>;
      if (typeof obj.dataUrl === 'string' && obj.dataUrl.startsWith('data:image/')) pushUrl(obj.dataUrl);
      if (typeof obj.url === 'string' && obj.url.startsWith('data:image/')) pushUrl(obj.url);
      if (typeof obj.image_url === 'string' && obj.image_url.startsWith('data:image/')) pushUrl(obj.image_url);
      if (obj.image_url && typeof obj.image_url === 'object') {
        const u = (obj.image_url as { url?: string }).url;
        if (typeof u === 'string' && u.startsWith('data:image/')) pushUrl(u);
      }
      for (const k of Object.keys(obj)) {
        if (k === 'images' || k === 'frames' || k === 'image') {
          scan(obj[k]);
        }
      }
    }
  };
  scan(value);
  return found.slice(0, 6);
}

function stripImagesForToolText(value: unknown): string {
  const sanitized = JSON.stringify(value, (key, val) => {
    if (typeof val === 'string' && val.startsWith('data:image/') && val.length > 200) {
      return `[image base64 omitted, len=${val.length}]`;
    }
    if (key === 'b64' && typeof val === 'string' && val.length > 200) {
      return `[base64 omitted, len=${val.length}]`;
    }
    return val;
  });
  return sanitized.length > 28000 ? `${sanitized.slice(0, 28000)}...(truncated)` : sanitized;
}

function buildMultimodalUserContent(
  textBlock: string,
  images: Array<{ url: string; label?: string }>,
): string | Array<Record<string, unknown>> {
  if (images.length === 0) return textBlock;
  const parts: Array<Record<string, unknown>> = [{ type: 'text', text: textBlock }];
  for (const img of images.slice(0, 4)) {
    parts.push({
      type: 'image_url',
      image_url: { url: img.url, detail: 'auto' },
    });
  }
  return parts;
}

class ReadOSPluginAgentRuntime {
  private readonly activeTurns = new Map<string, ActiveTurnRun>();
  private readonly jsShellByUser = new Map<string, { revision: number; port: ReturnType<typeof createShellPort> }>();
  private kernelSessionPromise: Promise<Awaited<ReturnType<LoadedKernelRuntimeApi['createKernelSession']>> | null> | null = null;
  private kernelSessionInstance: Awaited<ReturnType<LoadedKernelRuntimeApi['createKernelSession']>> | null = null;
  private kernelStatusSummary: { status: string; detail: string; runtime: ShellRuntimeType } = {
    status: 'idle',
    detail: '按需懒加载',
    runtime: 'js',
  };

  getKernelStatusSummary() {
    return this.kernelStatusSummary;
  }

  disposeAll(): void {
    for (const run of this.activeTurns.values()) {
      run.controller.abort();
    }
    this.activeTurns.clear();
    for (const cached of this.jsShellByUser.values()) {
      cached.port.dispose?.();
    }
    this.jsShellByUser.clear();
    this.disposeKernelSession();
  }

  disposeKernelSession(): void {
    this.kernelSessionInstance?.dispose();
    this.kernelSessionInstance = null;
    this.kernelSessionPromise = null;
    this.kernelStatusSummary = {
      status: 'idle',
      detail: '已休眠',
      runtime: getPublicSettingsSnapshot().shellRuntime,
    };
  }

  private async loadKernelModule(): Promise<LoadedKernelRuntimeApi> {
    const winAny = pageWin as unknown as Record<string, unknown>;
    const existing = winAny.__readosByokKernelRuntime as LoadedKernelRuntimeApi | undefined;
    if (existing) return existing;

    const kernelJsUrl = getKernelScriptUrl();
    if (!kernelJsUrl) {
      throw new Error('缺少 kernel-runtime.js 资源地址');
    }

    setRuntimeLoadProgress({
      phase: 'loading-kernel',
      progress: 12,
      runtime: 'kernel',
      message: '正在按需拉取 Kernel 运行时模块...',
      detail: kernelJsUrl,
    });

    const bytes = await fetchAssetBytesViaBridge(kernelJsUrl, getNativeFetch(), {
      onProgress: (loaded, total) => {
        const pct = total > 0 ? Math.min(28, 12 + Math.round((loaded / total) * 16)) : 20;
        setRuntimeLoadProgress({
          phase: 'loading-kernel',
          progress: pct,
          runtime: 'kernel',
          message: `正在拉取 Kernel 模块 (${pct}%)`,
        });
      },
    });

    const blobUrl = pageWin.URL.createObjectURL(new pageWin.Blob([bytes as unknown as BlobPart], { type: 'text/javascript' }));
    await new Promise<void>((resolve, reject) => {
      const script = pageWin.document.createElement('script');
      script.src = blobUrl;
      script.async = true;
      script.onload = () => {
        pageWin.URL.revokeObjectURL(blobUrl);
        resolve();
      };
      script.onerror = () => {
        pageWin.URL.revokeObjectURL(blobUrl);
        reject(new Error('执行 kernel-runtime.js 失败'));
      };
      (pageWin.document.head || pageWin.document.documentElement).appendChild(script);
    });

    const loaded = (pageWin as unknown as Record<string, unknown>).__readosByokKernelRuntime as LoadedKernelRuntimeApi | undefined;
    if (!loaded) {
      throw new Error('kernel-runtime.js 未注册内核入口');
    }
    return loaded;
  }

  async ensureKernelBooted(user: User, vfs: CloudLazyVfsPort): Promise<Awaited<ReturnType<LoadedKernelRuntimeApi['createKernelSession']>> | null> {
    if (this.kernelSessionInstance) return this.kernelSessionInstance;
    if (this.kernelSessionPromise) return this.kernelSessionPromise;

    this.kernelSessionPromise = (async () => {
      try {
        this.kernelStatusSummary = { status: 'booting', detail: '检查 WebAssembly JSPI 支持...', runtime: 'kernel' };
        const kernelMod = await this.loadKernelModule();
        const support = await kernelMod.probeSupport();
        if (!support.ok) {
          const reason = support.problems.join('；') || '当前浏览器不支持 WebAssembly JSPI';
          this.kernelStatusSummary = { status: 'fallback', detail: `已回退 JS Runtime：${reason}`, runtime: 'js' };
          setRuntimeLoadProgress({
            phase: 'ready',
            progress: 100,
            runtime: 'js',
            message: 'BYOK 已就绪 (已自动回退 JS Runtime)',
            detail: reason,
          });
          return null;
        }

        const wasmUrl = getKernelWasmUrl();
        if (!wasmUrl) {
          throw new Error('未找到 unkernel.wasm 资源路径（请在设置页确认扩展资源基址）');
        }

        setRuntimeLoadProgress({
          phase: 'loading-kernel',
          progress: 30,
          runtime: 'kernel',
          message: '正在按需下载 Linux 内核 (unkernel.wasm)...',
        });

        const wasmBytes = await fetchAssetBytesViaBridge(wasmUrl, getNativeFetch(), {
          onProgress: (loaded, total) => {
            const mb = (loaded / (1024 * 1024)).toFixed(1);
            const totalMb = total > 0 ? (total / (1024 * 1024)).toFixed(1) : '11.0';
            const pct = total > 0 ? Math.min(78, 30 + Math.round((loaded / total) * 48)) : 55;
            const msg = `下载 Linux 内核 ${mb} / ${totalMb} MB (${pct}%)`;
            this.kernelStatusSummary = { status: 'booting', detail: msg, runtime: 'kernel' };
            setRuntimeLoadProgress({
              phase: 'loading-kernel',
              progress: pct,
              runtime: 'kernel',
              message: msg,
            });
          },
        });

        const session = await kernelMod.createKernelSession({
          vfs: vfs as never,
          wasmBytes,
          getWorkspaceInfo: () => {
            const c = getCloudCatalog(user.id);
            return {
              user: { id: user.id, name: user.name },
              cloudFilesCount: c?.files.length ?? 0,
              cloudFoldersCount: c?.folders.length ?? 0,
            };
          },
          onProgress: (p) => {
            const stageLabels: Record<string, string> = {
              'mounting-vfs': '正在挂载云端 /workspace 9p 目录...',
              compile: '后台 Worker 编译 Wasm 内核...',
              compiled: '内核编译完成，正在初始化...',
              init: '初始化虚拟内存与设备...',
              start: '启动 Linux /init...',
            };
            const label = stageLabels[p.stage] || p.detail || `内核初始化 (${p.stage})`;
            const pct = p.stage === 'mounting-vfs' ? 82 : p.stage === 'compile' ? 88 : p.stage === 'start' ? 96 : 92;
            this.kernelStatusSummary = { status: 'booting', detail: label, runtime: 'kernel' };
            setRuntimeLoadProgress({
              phase: 'loading-kernel',
              progress: pct,
              runtime: 'kernel',
              message: label,
            });
          },
        });

        this.kernelSessionInstance = session;
        const readyMsg = `Linux 内核就绪 (unkernel · ${session.memoryMiB} MiB · ${session.transport})`;
        this.kernelStatusSummary = { status: 'ready', detail: readyMsg, runtime: 'kernel' };
        setRuntimeLoadProgress({
          phase: 'ready',
          progress: 100,
          runtime: 'kernel',
          message: 'BYOK 免费版已就绪 (Linux Kernel)',
          detail: readyMsg,
        });
        return session;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.kernelStatusSummary = { status: 'fallback', detail: `Kernel 加载失败，已回退 JS Runtime: ${msg}`, runtime: 'js' };
        setRuntimeLoadProgress({
          phase: 'error',
          progress: 100,
          runtime: 'js',
          message: `Kernel 启动失败，已回退 JS Runtime`,
          detail: msg,
          error: msg,
        });
        return null;
      }
    })();

    return this.kernelSessionPromise;
  }

  private getOrCreateJsShellPort(
    userId: string,
    vfs: CloudLazyVfsPort,
    customCommands: ReturnType<typeof createCustomReadosCommands>,
    catalogRevision: number,
  ): ReturnType<typeof createShellPort> {
    const cached = this.jsShellByUser.get(userId);
    if (cached && cached.revision === catalogRevision) {
      return cached.port;
    }
    cached?.port.dispose?.();
    const port = createShellPort(vfs as never, {
      mountRoot: '/workspace',
      ensureDirs: ['library', 'artifacts', 'attachments'],
      defaultCwd: '/workspace',
      commands: customCommands,
    });
    this.jsShellByUser.set(userId, { revision: catalogRevision, port });
    return port;
  }

  private emit(threadId: string, method: string, params: Record<string, unknown> = {}): void {
    sharedThreadEventBus.emit(threadId, method, params);
  }

  private getAssetsLoader() {
    const inlineWorker = typeof __INLINE_SCRIPT_WORKER__ === 'string' ? __INLINE_SCRIPT_WORKER__ : undefined;
    return createBridgedSdkAssetLoader(getNativeFetch(), inlineWorker);
  }

  private async ensureCloudShadowThread(user: User, threadId: string): Promise<StoredThreadData | null> {
    const existing = await getLocalThreadData(user.id, threadId);
    if (existing) return existing;
    if (threadId.startsWith('byok-')) return null;

    // Attempt to fetch existing cloud thread detail so user can seamlessly continue cloud threads locally
    try {
      const resp = await getNativeFetch()(`/api/threads/${encodeURIComponent(threadId)}`, {
        credentials: 'same-origin',
      });
      if (!resp.ok) return null;
      const detail = (await resp.json()) as ThreadDetail & { messages?: ChatMessage[] };
      const history: WireMessage[] = [];
      let turns = detail.turns || [];
      if (turns.length === 0 && Array.isArray(detail.messages) && detail.messages.length > 0) {
        turns = [
          {
            id: genId('cloud-turn'),
            status: 'completed',
            error: null,
            items: [],
            messages: detail.messages,
          },
        ];
      }
      for (const turn of turns) {
        const userText = (turn.messages || [])
          .filter((m) => m.role === 'user')
          .map((m) => m.text || '')
          .join('\n')
          .trim();
        const assistantText = (turn.messages || [])
          .filter((m) => m.role === 'assistant')
          .map((m) => m.text || '')
          .join('\n')
          .trim();
        if (userText) history.push({ role: 'user', content: userText });
        if (assistantText) history.push({ role: 'assistant', content: assistantText });
      }

      const data: StoredThreadData = {
        id: threadId,
        userId: user.id,
        turns,
        history,
        eventCursor: 0,
        events: [],
        model: detail.model || getPublicSettingsSnapshot().model,
        effort: detail.effort ?? null,
        serviceTier: detail.serviceTier ?? null,
        fastMode: Boolean(detail.fastMode),
        goal: detail.goal ?? null,
        status: { type: 'idle' },
        cwd: '/workspace',
        lastTurnDurationMs: detail.lastTurnDurationMs ?? null,
        cloudSourceThreadId: threadId,
        cloudTitle: detail.thread?.title,
        updatedAt: Date.now(),
      };
      await saveLocalThreadData(data);
      const settings = getPublicSettingsSnapshot();
      await saveLocalThreadMeta({
        ...detail.thread,
        id: threadId,
        userId: user.id,
        model: detail.model || settings.model,
        modelSelection: detail.modelSelection || settings.model,
        status: 'idle',
        updatedAt: new Date().toISOString(),
      });
      return data;
    } catch {
      return null;
    }
  }

  async ensureLocalThread(user: User, threadId: string, seedTitle?: string, model?: string): Promise<StoredThreadData> {
    const existing = await this.ensureCloudShadowThread(user, threadId);
    if (existing) return existing;

    const settings = getPublicSettingsSnapshot();
    const now = new Date().toISOString();
    const chosenModel = model || settings.model;

    const meta = {
      id: threadId,
      userId: user.id,
      title: seedTitle || '新对话',
      titleCustomized: Boolean(seedTitle && seedTitle !== '新对话'),
      createdAt: now,
      updatedAt: now,
      status: 'idle',
      model: chosenModel,
      modelSelection: chosenModel,
      directoryPath: '/' as const,
      lastConversationAt: now,
    };
    const data: StoredThreadData = {
      id: threadId,
      userId: user.id,
      turns: [],
      history: [],
      eventCursor: 0,
      events: [],
      model: chosenModel,
      effort: settings.effort,
      serviceTier: null,
      fastMode: false,
      goal: null,
      status: { type: 'idle' },
      cwd: '/workspace',
      lastTurnDurationMs: null,
      updatedAt: Date.now(),
    };
    await saveLocalThreadMeta(meta);
    await saveLocalThreadData(data);
    return data;
  }

  async startTurn(user: User, threadId: string, input: StartTurnInput): Promise<{ turnId: string }> {
    const prevRun = this.activeTurns.get(threadId);
    if (prevRun) {
      prevRun.controller.abort();
      if (prevRun.pendingQuestion) {
        prevRun.pendingQuestion.reject(new Error('新轮次中断了上一轮提问'));
      }
      this.activeTurns.delete(threadId);
    }

    const turnId = genId('turn');
    const controller = new AbortController();
    const runState: ActiveTurnRun = { turnId, threadId, controller };
    this.activeTurns.set(threadId, runState);

    void this.runTurnLoop(user, threadId, turnId, input, controller, runState);
    return { turnId };
  }

  interruptTurn(threadId: string): boolean {
    const run = this.activeTurns.get(threadId);
    if (!run) return false;
    run.controller.abort();
    if (run.pendingQuestion) {
      run.pendingQuestion.reject(new Error('用户中断了当前生成'));
    }
    return true;
  }

  respondUserInput(
    threadId: string,
    requestId: string,
    answers: Record<string, { answers: string[] }>,
  ): boolean {
    const run = this.activeTurns.get(threadId);
    if (!run?.pendingQuestion) return false;
    if (requestId && run.pendingQuestion.requestId !== requestId) return false;
    const waiter = run.pendingQuestion;
    run.pendingQuestion = undefined;
    waiter.resolve(answers);
    return true;
  }

  async compactThread(user: User, threadId: string): Promise<{ compacted: boolean; summary?: string }> {
    const data = await getLocalThreadData(user.id, threadId);
    if (!data || data.history.length < 4) {
      return { compacted: false };
    }
    const settings = getPublicSettingsSnapshot();
    const transcript = data.history
      .map((m) => `[${m.role}] ${typeof m.content === 'string' ? m.content : ''}`)
      .join('\n\n');
    const res = await streamChatCompletion({
      model: data.model || settings.model,
      body: {
        messages: [
          { role: 'system', content: COMPACT_SYSTEM_PROMPT },
          { role: 'user', content: compactRequest(transcript) },
        ],
      },
    });
    const summary = res.content.trim();
    if (!summary) return { compacted: false };
    const tail = data.history.slice(-2);
    data.history = [{ role: 'user', content: compactEnvelope(summary) }, ...tail];
    data.updatedAt = Date.now();
    await saveLocalThreadData(data);
    return { compacted: true, summary };
  }

  private async runTurnLoop(
    user: User,
    threadId: string,
    turnId: string,
    input: StartTurnInput,
    controller: AbortController,
    runState: ActiveTurnRun,
  ): Promise<void> {
    const startedAt = Date.now();
    const settings = getPublicSettingsSnapshot();
    const vfs: CloudLazyVfsPort = getOrCreateCloudVfs(user);
    vfs.attachThread(threadId);
    const assets = this.getAssetsLoader();

    const data = await this.ensureLocalThread(user, threadId, undefined, input.model);
    let meta = (await getLocalThreadMeta(user.id, threadId))!;
    const resolvedProfile =
      findModelProfile(settings.models, input.model) ||
      findModelProfile(settings.models, data.model) ||
      findModelProfile(settings.models, settings.model) ||
      (settings.model?.trim() ? undefined : settings.models[0]);
    const activeModel = resolvedProfile?.id || settings.model;
    const upstreamModel = resolvedProfile?.model || resolvedProfile?.id || activeModel;
    const activeApiType = normalizeApiType(resolvedProfile?.apiType ?? settings.apiType);
    const activeEffort = input.effort !== undefined ? input.effort : data.effort ?? settings.effort;

    data.model = activeModel;
    data.effort = activeEffort;
    data.status = { type: 'active', activeFlags: [] };
    await saveLocalThreadData(data);
    await saveLocalThreadMeta({
      ...meta,
      model: activeModel,
      modelSelection: activeModel,
      status: 'running',
      updatedAt: new Date().toISOString(),
    });

    const promptText = String(input.message ?? input.text ?? '');
    const userMsgId = genId('msg-user');
    const userItemId = genId('item-user');
    const userMessage: ChatMessage = {
      id: userMsgId,
      role: 'user',
      threadId,
      turnId,
      readexCodexTurnID: turnId,
      readexTurnStartedAtMilliseconds: startedAt,
      text: promptText,
      status: 'complete',
      attachments: input.attachments,
      submissionId: input.submissionId,
      readexWebMarkdownAnnotations: input.readexWebMarkdownAnnotations,
      createdAt: new Date().toISOString(),
      items: [
        {
          id: userItemId,
          type: 'userMessage',
          content: [{ type: 'text', text: promptText }],
        },
      ],
    };

    const assistantMsgId = genId('msg-assistant');
    const turnItems: CodexItem[] = [];
    const assistantMessage: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      threadId,
      turnId,
      readexCodexTurnID: turnId,
      readexTurnStartedAtMilliseconds: startedAt,
      phase: 'commentary',
      text: '',
      status: 'streaming',
      createdAt: new Date().toISOString(),
      items: turnItems,
    };

    const turnObj = {
      id: turnId,
      status: 'inProgress',
      error: null as string | null,
      items: turnItems,
      messages: [userMessage, assistantMessage],
    };
    const turnStartedEvent = {
      method: 'turn/started',
      params: {
        threadId,
        turn: { id: turnId, status: 'inProgress', startedAt: Math.floor(startedAt / 1000) },
      },
    };
    data.turns = [...(data.turns || []), turnObj as never];
    data.events = [...(data.events || []), turnStartedEvent];
    await saveLocalThreadData(data);

    this.emit(threadId, 'thread/status/changed', { threadId, status: { type: 'active', activeFlags: [] } });
    this.emit(threadId, 'turn/started', turnStartedEvent.params);
    this.emit(threadId, 'reados/message', { threadId, turnId, message: userMessage });
    this.emit(threadId, 'reados/message', { threadId, turnId, message: { ...assistantMessage, items: [...turnItems] } });

    const verifiedCitations: Array<{ url: string; title: string; snippet?: string }> = [];
    let accumulatedUsage = { inputTokens: 0, outputTokens: 0 };
    const pendingImagesForNextModelCall: Array<{ url: string; label?: string }> = [];

    try {
      // Ensure cloud library metadata is available if catalog hasn't loaded yet
      await waitPendingBackgroundCatalog().catch(() => undefined);
      if (!getCloudCatalog(user.id)) {
        await refreshCloudCatalog(user.id).catch(() => undefined);
      }
      const catalog = getCloudCatalog(user.id);
      const allCloudFiles: FileRecord[] = catalog?.files || [];

      // Hydration hint for attached images / PDFs
      for (const att of input.attachments || []) {
        if ((att.fileKind === 'image' || att.mimeType?.startsWith('image/')) && att.sandboxPath) {
          const b64Url = await vfs.readDataUrl(normalizeSandboxPath(att.sandboxPath)).catch(() => undefined);
          if (b64Url) {
            pendingImagesForNextModelCall.push({ url: b64Url, label: att.name });
          }
        }
      }

      const memoryText = settings.tools.memory ? await getUserMemory(user.id) : '';
      const systemPrompt = buildReadosSystemPrompt({
        enableReadexPersona: settings.enableReadexPersona,
        enableIntelligentUi: settings.enableIntelligentUi,
        planMode: Boolean(input.planMode || input.collaborationMode === 'plan'),
        verbosity: settings.verbosity,
        customPrompt: settings.customSystemPrompt,
        memoryText,
        shellRuntime: settings.shellRuntime,
      });

      const envBlock = buildEnvironmentContextBlock({ shell: 'bash', cwd: '/workspace' });
      const readerBlock = buildReadosReaderBlock({
        files: allCloudFiles,
        readerContext: input.readerContext,
        threadId,
      });

      const annotationLines: string[] = [];
      for (const anno of input.responseAnnotations || []) {
        annotationLines.push(`> 引用回复片段: "${anno.selectedText}"${anno.comment ? ` — ${anno.comment}` : ''}`);
      }
      for (const mdAnno of input.readexWebMarkdownAnnotations || []) {
        annotationLines.push(`> 划词批注: "${mdAnno.selectedText}"${mdAnno.comment ? ` — ${mdAnno.comment}` : ''}`);
      }
      const userPromptPieces = [envBlock, readerBlock];
      if (annotationLines.length > 0) {
        userPromptPieces.push(`<annotations>\n${annotationLines.join('\n')}\n</annotations>`);
      }
      if (input.attachments && input.attachments.length > 0) {
        userPromptPieces.push(
          `<attachments>\n${input.attachments
            .map((a) => `- ${a.name} (${a.kind}): ${a.sandboxPath}`)
            .join('\n')}\n</attachments>`,
        );
      }
      userPromptPieces.push(promptText);
      const userWireText = userPromptPieces.join('\n\n');

      // Setup tools registry reusing @chuqing/jsa-core primitives
      const tools: AgentTool[] = [];

      if (settings.tools.files) {
        tools.push(
          ...createFileTools(vfs as never, assets, {
            normalizePath: normalizeSandboxPath,
            guestRoot: '/workspace',
          }),
        );
      }

      if (settings.tools.shell) {
        const customCommands = createCustomReadosCommands({
          vfs,
          assets,
          userId: user.id,
          userName: user.name,
          threadId,
        });
        const shellPort = this.getOrCreateJsShellPort(user.id, vfs, customCommands, catalog?.revision ?? 0);

        tools.push({
          risk: 'act',
          definition: {
            name: 'exec_command',
            description:
              '在 /workspace 浏览器沙盒中运行 shell 命令（支持 grep/sed/awk/jq/ls/find/cat，及自研扩展命令 pdf、km、dil、reados-info）。',
            parameters: {
              type: 'object',
              properties: {
                command: { type: 'string', description: '要执行的 bash 命令' },
                cwd: { type: 'string', description: '工作目录，默认 /workspace' },
              },
              required: ['command'],
            },
          },
          execute: async (args: { command?: string; cmd?: string; cwd?: string }, signal: AbortSignal) => {
            const cmd = String(args.command || args.cmd || '').trim();
            if (!cmd) throw new Error('command 不能为空');
            const itemId = genId('cmd');
            const item: CodexItem = {
              id: itemId,
              type: 'commandExecution',
              command: cmd,
              cwd: args.cwd || '/workspace',
              status: 'inProgress',
              commandActions: [],
            };
            turnItems.push(item);
            this.emit(threadId, 'item/started', { threadId, turnId, item });

            const isBuiltinExtCmd = /^(pdf|km|dil|reados-info)\b/.test(cmd);
            let res: { ok: boolean; exitCode: number; stdout: string; stderr: string; truncated?: boolean };
            if (settings.shellRuntime === 'kernel' && !isBuiltinExtCmd) {
              const kernelSession = await this.ensureKernelBooted(user, vfs);
              if (kernelSession) {
                res = await kernelSession.exec(cmd, { cwd: args.cwd || '/workspace', signal });
              } else {
                res = await shellPort.exec(cmd, { cwd: args.cwd || '/workspace', signal });
              }
            } else {
              res = await shellPort.exec(cmd, { cwd: args.cwd || '/workspace', signal });
            }
            const outputText = [res.stdout, res.stderr].filter(Boolean).join('\n');
            item.status = res.ok ? 'completed' : 'failed';
            item.exitCode = res.exitCode;
            item.aggregatedOutput = outputText;
            if (outputText) {
              this.emit(threadId, 'item/commandExecution/outputDelta', {
                threadId,
                turnId,
                itemId,
                delta: outputText.slice(0, 6000),
              });
            }
            this.emit(threadId, 'item/completed', { threadId, turnId, item });
            return {
              ok: res.ok,
              exitCode: res.exitCode,
              stdout: res.stdout,
              stderr: res.stderr,
              truncated: res.truncated,
            };
          },
        });
      }

      if (settings.tools.webSearch) {
        tools.push({
          risk: 'read',
          definition: {
            name: 'web_search',
            description: '通过扩展后台执行联网搜索，获取最新网页结果及引用来源（无跨域限制）。',
            parameters: {
              type: 'object',
              properties: {
                query: { type: 'string', description: '搜索关键词' },
                max_results: { type: 'number', description: '返回结果数量，默认 6（最多 10）' },
              },
              required: ['query'],
            },
          },
          execute: async (args: { query: string; max_results?: number }) => {
            const query = String(args.query || '').trim();
            const itemId = genId('ws');
            const item: CodexItem = {
              id: itemId,
              type: 'webSearch',
              query,
              action: { type: 'search', query, queries: [query] },
              results: null,
            };
            turnItems.push(item);
            this.emit(threadId, 'item/started', { threadId, turnId, item });
            const data = await webSearchViaExtension(query, args.max_results ?? 6);
            item.results = data.results;
            for (const r of data.results) {
              verifiedCitations.push({ url: r.url, title: r.title, snippet: r.snippet });
            }
            this.emit(threadId, 'item/completed', { threadId, turnId, item });
            return data;
          },
        });

        tools.push({
          risk: 'read',
          definition: {
            name: 'web_fetch',
            description: '抓取指定网页 URL 的可读正文内容。',
            parameters: {
              type: 'object',
              properties: {
                url: { type: 'string', description: '目标 http/https 网址' },
                max_chars: { type: 'number', description: '最大返回字符数，默认 18000' },
              },
              required: ['url'],
            },
          },
          execute: async (args: { url: string; max_chars?: number }) => {
            const url = String(args.url || '').trim();
            const itemId = genId('wf');
            const item: CodexItem = {
              id: itemId,
              type: 'webSearch',
              query: url,
              action: { type: 'openPage', url },
              results: null,
            };
            turnItems.push(item);
            this.emit(threadId, 'item/started', { threadId, turnId, item });
            const page = await webFetchViaExtension(url, args.max_chars ?? 18000);
            item.results = [{ title: page.title, url: page.url, snippet: page.text.slice(0, 300) }];
            verifiedCitations.push({ url: page.url, title: page.title, snippet: page.text.slice(0, 200) });
            this.emit(threadId, 'item/completed', { threadId, turnId, item });
            return page;
          },
        });
      }

      if (settings.tools.imageGen) {
        tools.push({
          risk: 'act',
          definition: {
            name: 'generate_image',
            description: '调用用户配置的图像生成模型创建配图或示意图，保存到 /workspace/artifacts/ 并返回预览链接。',
            parameters: {
              type: 'object',
              properties: {
                prompt: { type: 'string', description: '英文或中文图像描述提示词' },
                size: { type: 'string', enum: ['1024x1024', '1024x1536', '1536x1024'], description: '分辨率尺寸' },
                filename: { type: 'string', description: '可选保存文件名，默认自动生成' },
              },
              required: ['prompt'],
            },
          },
          execute: async (args: { prompt: string; size?: '1024x1024' | '1024x1536' | '1536x1024'; filename?: string }) => {
            const generated = await generateImageViaExtension(args.prompt, args.size);
            const filename = (args.filename || `image-${Date.now().toString(36)}.png`).replace(/[^a-zA-Z0-9._-]/g, '_');
            const relPath = `artifacts/${filename}`;
            const virtualPath = toGuestPath(relPath);
            const bytes = base64ToBytes(generated.b64);
            await vfs.writeBinary(relPath, bytes, generated.mimeType);
            const artifactId = genId('img');
            await saveArtifact({
              id: artifactId,
              userId: user.id,
              threadId,
              virtualPath,
              mimeType: generated.mimeType,
              title: args.prompt.slice(0, 80),
              b64: generated.b64,
              size: bytes.byteLength,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
            const artifactUrl = `/api/artifacts/content?threadId=${encodeURIComponent(threadId)}&path=${encodeURIComponent(virtualPath)}`;
            const item: CodexItem = {
              id: genId('imgview'),
              type: 'imageView',
              path: virtualPath,
              url: artifactUrl,
            };
            turnItems.push(item);
            this.emit(threadId, 'item/started', { threadId, turnId, item });
            this.emit(threadId, 'item/completed', { threadId, turnId, item });
            this.emit(threadId, 'reados/imageGeneration', {
              threadId,
              turnId,
              path: virtualPath,
              url: artifactUrl,
              prompt: args.prompt,
            });
            return toolEnvelope(
              {
                ok: true,
                path: virtualPath,
                url: artifactUrl,
                markdownImage: `![${args.prompt.slice(0, 60)}](${virtualPath})`,
              },
              { images: [`data:${generated.mimeType};base64,${generated.b64}`] },
            );
          },
        });
      }

      if (settings.tools.visualize) {
        tools.push({
          risk: 'act',
          definition: {
            name: 'save_visualization',
            description: '将自包含的交互式 HTML5 可视化文件保存到 /workspace/artifacts/ 并注册展示令牌，随后在回复正文中输出 visualize{...}。',
            parameters: {
              type: 'object',
              properties: {
                title: { type: 'string', description: '可视化标题' },
                html: { type: 'string', description: '完整自包含 HTML 文档字符串' },
                filename: { type: 'string', description: '可选 .html 文件名' },
              },
              required: ['title', 'html'],
            },
          },
          execute: async (args: { title: string; html: string; filename?: string }) => {
            const filename = (args.filename || `viz-${Date.now().toString(36)}.html`).replace(/[^a-zA-Z0-9._-]/g, '_');
            const relPath = `artifacts/${filename}`;
            const virtualPath = toGuestPath(relPath);
            await vfs.writeFile(relPath, args.html);
            const bytes = new TextEncoder().encode(args.html);
            const id = genId('viz');
            await saveArtifact({
              id,
              userId: user.id,
              threadId,
              virtualPath,
              mimeType: 'text/html',
              title: args.title,
              b64: bytesToBase64(bytes),
              size: bytes.byteLength,
              createdAt: Date.now(),
              updatedAt: Date.now(),
            });
            const tokenJson = JSON.stringify({
              id,
              title: args.title,
              path: virtualPath,
              artifactUrl: `/api/artifacts/content?threadId=${encodeURIComponent(threadId)}&path=${encodeURIComponent(virtualPath)}`,
            });
            return {
              ok: true,
              id,
              path: virtualPath,
              visualizationToken: `visualize${tokenJson}`,
            };
          },
        });
      }

      tools.push({
        risk: 'act',
        definition: {
          name: 'save_artifact',
          description: '保存文本、SVG 或 Base64 二进制产物到 /workspace/artifacts/ 并生成可引用的 /api/artifacts/content 地址。',
          parameters: {
            type: 'object',
            properties: {
              path: { type: 'string', description: '产物路径，如 /workspace/artifacts/note.md' },
              content: { type: 'string', description: '文本内容（或当 encoding="base64" 时为 Base64）' },
              mime_type: { type: 'string', description: 'MIME 类型，默认 text/markdown' },
              encoding: { type: 'string', enum: ['utf8', 'base64'], description: '默认 utf8' },
              title: { type: 'string', description: '展示标题' },
            },
            required: ['path', 'content'],
          },
        },
        execute: async (args: { path: string; content: string; mime_type?: string; encoding?: 'utf8' | 'base64'; title?: string }) => {
          const rel = normalizeSandboxPath(args.path);
          const targetRel = rel.startsWith('artifacts/') ? rel : `artifacts/${rel.replace(/^\/+/, '')}`;
          const virtualPath = toGuestPath(targetRel);
          const mimeType = args.mime_type || 'text/markdown';
          let b64: string;
          let size: number;
          if (args.encoding === 'base64') {
            b64 = args.content;
            const bytes = base64ToBytes(args.content);
            size = bytes.byteLength;
            await vfs.writeBinary(targetRel, bytes, mimeType);
          } else {
            const bytes = new TextEncoder().encode(args.content);
            b64 = bytesToBase64(bytes);
            size = bytes.byteLength;
            await vfs.writeFile(targetRel, args.content);
          }
          const id = genId('art');
          await saveArtifact({
            id,
            userId: user.id,
            threadId,
            virtualPath,
            mimeType,
            title: args.title,
            b64,
            size,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
          return {
            ok: true,
            id,
            path: virtualPath,
            url: `/api/artifacts/content?threadId=${encodeURIComponent(threadId)}&path=${encodeURIComponent(virtualPath)}`,
            size,
          };
        },
      });

      tools.push({
        risk: 'act',
        definition: {
          name: 'save_pdf_structure',
          description: '更新云端资料库中指定 PDF 文件的页码规则、目录大纲或知识地图（写回 ReadOS 云端 /api/files/:id/structure）。',
          parameters: {
            type: 'object',
            properties: {
              file_id: { type: 'string', description: '云端文件 ID' },
              path: { type: 'string', description: '或 /workspace/library/... 沙盒路径' },
              rules: { type: 'array', items: { type: 'object' } },
              outline: { type: 'array', items: { type: 'object' } },
              maps: { type: 'array', items: { type: 'object' } },
              selected_map_id: { type: 'string' },
            },
          },
        },
        execute: async (args: {
          file_id?: string;
          path?: string;
          rules?: PDFPageLabelRule[];
          outline?: OutlineEntry[];
          maps?: KnowledgeMap[];
          selected_map_id?: string;
        }) => {
          let targetId = args.file_id;
          if (!targetId && args.path) {
            targetId = vfs.lookupCloudFile(args.path)?.id;
          }
          if (!targetId) throw new Error('请提供有效的云端 file_id 或 /workspace/library/... 路径');
          const updated = await saveCloudPdfStructure(
            targetId,
            {
              ...(args.rules ? { rules: args.rules } : {}),
              ...(args.outline ? { outline: args.outline } : {}),
              ...(args.maps ? { maps: args.maps } : {}),
              ...(args.selected_map_id !== undefined ? { selectedMapId: args.selected_map_id } : {}),
            },
            threadId,
          );
          return {
            ok: true,
            fileId: targetId,
            outlineCount: updated.outline.length,
            rulesCount: updated.rules.length,
            mapsCount: updated.maps.length,
          };
        },
      });

      if (settings.tools.memory) {
        tools.push({
          risk: 'act',
          definition: {
            name: 'update_memory',
            description: '更新当前用户的长期偏好记忆摘要（仅在发现长期有效约束或学习偏好时调用）。',
            parameters: {
              type: 'object',
              properties: {
                summary: { type: 'string', description: '完整更新后的长期记忆文本' },
              },
              required: ['summary'],
            },
          },
          execute: async (args: { summary: string }) => {
            await setUserMemory(user.id, String(args.summary || '').trim());
            return { ok: true };
          },
        });
      }

      if (settings.tools.runJs) {
        const isolatedRunner = createIsolatedRunner({
          loadWorkerSource: (signal) => assets.source('script-worker.mjs', signal),
          allow: { vfs: ['read', 'write', 'list', 'exists'] },
          handle: async (method: string, args: unknown[]) => {
            if (method === 'vfs.read') return await vfs.readText(String(args[0] || ''));
            if (method === 'vfs.write') return await vfs.writeFile(String(args[0] || ''), String(args[1] ?? ''));
            if (method === 'vfs.list') return await vfs.list(String(args[0] || ''));
            if (method === 'vfs.exists') return await vfs.exists(String(args[0] || ''));
            throw new Error(`未授权的 RPC 方法: ${method}`);
          },
        });
        tools.push({
          risk: 'act',
          definition: {
            name: 'run_js',
            description: '在隔离 Worker 沙盒中运行纯 JavaScript 进行数值计算、统计处理或批量生成文本（可通过 call("vfs.read", path) / call("vfs.list", dir) 读写工作区）。',
            parameters: {
              type: 'object',
              properties: {
                script: { type: 'string', description: 'JavaScript 脚本文本（可用 return 返回结果）' },
                timeout_ms: { type: 'number', description: '超时时间（毫秒），默认 8000' },
              },
              required: ['script'],
            },
          },
          execute: async (args: { script: string; timeout_ms?: number }, signal: AbortSignal) => {
            const timeoutMs = Math.max(500, Math.min(20000, args.timeout_ms || 8000));
            const result = await isolatedRunner(String(args.script || ''), timeoutMs, signal);
            return { ok: true, result };
          },
        });
      }

      tools.push({
        risk: 'act',
        definition: {
          name: 'ask_user',
          description: '在关键分歧或信息缺失需要用户做出选择时，在对话流内展示结构化选择题卡片并等待用户回答。',
          parameters: {
            type: 'object',
            properties: {
              questions: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    header: { type: 'string' },
                    question: { type: 'string' },
                    options: {
                      type: 'array',
                      items: {
                        type: 'object',
                        properties: {
                          label: { type: 'string' },
                          description: { type: 'string' },
                        },
                        required: ['label'],
                      },
                    },
                  },
                  required: ['id', 'question', 'options'],
                },
              },
            },
            required: ['questions'],
          },
        },
        execute: async (args: {
          questions: Array<{
            id: string;
            header?: string;
            question: string;
            options: Array<{ label: string; description?: string }>;
          }>;
        }) => {
          const requestId = genId('req-user-input');
          const itemId = genId('ask');
          const answers = await new Promise<Record<string, { answers: string[] }>>((resolve, reject) => {
            runState.pendingQuestion = { requestId, itemId, resolve, reject };
            this.emit(threadId, 'item/tool/requestUserInput', {
              threadId,
              turnId,
              itemId,
              requestId,
              questions: args.questions,
            });
          });
          return { ok: true, answers };
        },
      });

      if (settings.tools.subagent) {
        tools.push({
          risk: 'read',
          definition: {
            name: 'spawn_subagent',
            description: '启动一个独立只读子智能体，专注完成长文档某一章节分析或专项检索任务并返回结构化结论。',
            parameters: {
              type: 'object',
              properties: {
                task: { type: 'string', description: '子智能体要完成的具体目标与输出格式要求' },
                agent_path: { type: 'string', description: '子任务语义路径，如 /root/chapter1' },
                context_files: { type: 'array', items: { type: 'string' }, description: '相关 /workspace/... 文件路径' },
              },
              required: ['task'],
            },
          },
          execute: async (args: { task: string; agent_path?: string; context_files?: string[] }, signal: AbortSignal) => {
            const subThreadId = genId('sub');
            const cardId = genId('subcard');
            const agentPath = args.agent_path || `/root/task_${Date.now().toString(36).slice(-4)}`;
            const activityItem: CodexItem = {
              id: cardId,
              type: 'subAgentActivity',
              model: activeModel,
              reasoningEffort: activeEffort,
              kind: 'started',
              agentThreadId: subThreadId,
              agentPath,
            };
            turnItems.push(activityItem);
            this.emit(threadId, 'item/started', { threadId, turnId, item: activityItem });

            const subTools = tools.filter((t) =>
              ['read', 'read_pdf', 'web_search', 'web_fetch', 'exec_command'].includes(t.definition.name),
            );
            const subRegistry = createToolRegistry(subTools, {
              parallelOf: (name) => (['read', 'read_pdf', 'web_search', 'web_fetch'].includes(name) ? 'read' : 'exclusive'),
            });

            const subMessages: Array<Record<string, unknown>> = [
              {
                role: 'system',
                content:
                  '你是一个专注研究与材料核验的子智能体。请充分利用 read / read_pdf / exec_command(read-only) / web_search 获取一手证据后，返回结构清晰、忠于原文的中文汇总结论。',
              },
              {
                role: 'user',
                content: [
                  args.task,
                  args.context_files?.length ? `参考路径：\n${args.context_files.join('\n')}` : '',
                ]
                  .filter(Boolean)
                  .join('\n\n'),
              },
            ];

            let finalSummary = '';
            await runAgentLoop({
              maxRounds: 8,
              signal,
              round: async () => {
                const res = await streamChatCompletion({
                  model: activeModel,
                  signal,
                  body: {
                    messages: subMessages,
                    tools: subRegistry.definitions(),
                    tool_choice: 'auto',
                  },
                });
                if (res.usage) {
                  accumulatedUsage.inputTokens += res.usage.prompt_tokens ?? 0;
                  accumulatedUsage.outputTokens += res.usage.completion_tokens ?? 0;
                }
                if (res.toolCalls.length === 0) {
                  finalSummary = res.content;
                  return 'stop';
                }
                subMessages.push({
                  role: 'assistant',
                  content: res.content || '',
                  tool_calls: res.toolCalls,
                });
                for (const call of res.toolCalls) {
                  let parsedArgs: Record<string, unknown> = {};
                  try {
                    parsedArgs = parseToolArguments(call.function.arguments);
                  } catch {
                    parsedArgs = {};
                  }
                  let out: unknown;
                  try {
                    const rawOut = await subRegistry.execute(call.function.name, parsedArgs, signal);
                    out = unwrapToolEnvelope(rawOut).value;
                  } catch (e) {
                    out = { error: e instanceof Error ? e.message : String(e) };
                  }
                  subMessages.push({
                    role: 'tool',
                    tool_call_id: call.id,
                    name: call.function.name,
                    content: stripImagesForToolText(out),
                  });
                }
                return 'continue';
              },
            });

            activityItem.kind = 'completed';
            activityItem.summary = finalSummary.slice(0, 400);
            this.emit(threadId, 'item/completed', { threadId, turnId, item: activityItem });
            return { ok: true, agentPath, summary: finalSummary };
          },
        });
      }

      const parallelOfTool = (name: string): 'read' | 'serial' | 'exclusive' => {
        if (['read', 'read_pdf', 'web_search', 'web_fetch'].includes(name)) return 'read';
        if (['exec_command', 'edit', 'write'].includes(name)) return 'serial';
        return 'exclusive';
      };

      const registry = createToolRegistry(tools, {
        parallelOf: (name) => parallelOfTool(name),
      });

      const history: WireMessage[] = [
        ...data.history,
        { role: 'user', content: userWireText },
      ];

      // Auto-compact if estimated tokens get large (> 90,000 tokens heuristic)
      const est = estimateMessages(history as never);
      if (est > 90000 && history.length > 6) {
        const prefix = history
          .slice(0, -4)
          .map((m) => `[${m.role}] ${typeof m.content === 'string' ? m.content : ''}`)
          .join('\n\n');
        try {
          const compacted = await streamChatCompletion({
            model: activeModel,
            signal: controller.signal,
            body: {
              messages: [
                { role: 'system', content: COMPACT_SYSTEM_PROMPT },
                { role: 'user', content: compactRequest(prefix) },
              ],
            },
          });
          if (compacted.content.trim()) {
            history.splice(0, history.length - 4, {
              role: 'user',
              content: compactEnvelope(compacted.content.trim()),
            });
          }
        } catch {
          // Skip compaction failure
        }
      }

      let assistantFinalText = '';

      const loopOutcome = await runAgentLoop({
        maxRounds: settings.maxRounds,
        signal: controller.signal,
        round: async () => {
          controller.signal.throwIfAborted();
          const wireMessages: Array<Record<string, unknown>> = [{ role: 'system', content: systemPrompt }];
          for (let i = 0; i < history.length; i++) {
            const msg = history[i];
            if (i === history.length - 1 && msg.role === 'user' && pendingImagesForNextModelCall.length > 0) {
              wireMessages.push({
                role: 'user',
                content: buildMultimodalUserContent(msg.content, pendingImagesForNextModelCall),
              });
              pendingImagesForNextModelCall.length = 0;
            } else {
              wireMessages.push({
                role: msg.role,
                content: msg.content,
                ...(msg.tool_calls ? { tool_calls: msg.tool_calls } : {}),
                ...(msg.tool_call_id ? { tool_call_id: msg.tool_call_id } : {}),
                ...(msg.name ? { name: msg.name } : {}),
              });
            }
          }

          if (pendingImagesForNextModelCall.length > 0) {
            wireMessages.push({
              role: 'user',
              content: buildMultimodalUserContent('请结合上面工具返回的图像内容继续分析。', pendingImagesForNextModelCall),
            });
            pendingImagesForNextModelCall.length = 0;
          }

          const reasoningItemId = genId('reasoning');
          let reasoningStarted = false;
          let streamedReasoningLen = 0;
          let streamedContentLen = 0;
          let lastEmitAt = 0;
          const baseRoundText = assistantMessage.text ? `${assistantMessage.text}\n\n` : '';

          const body: Record<string, unknown> = {
            messages: wireMessages,
            tools: registry.definitions(),
            tool_choice: 'auto',
            stream_options: { include_usage: true },
          };
          if (activeEffort) {
            body.reasoning_effort = activeEffort;
          }

          const result = await streamChatCompletion({
            model: activeModel,
            body,
            signal: controller.signal,
            onUpdate: (state) => {
              if (state.reasoning.length > streamedReasoningLen) {
                const delta = state.reasoning.slice(streamedReasoningLen);
                streamedReasoningLen = state.reasoning.length;
                if (!reasoningStarted) {
                  reasoningStarted = true;
                  const rItem: CodexItem = { id: reasoningItemId, type: 'reasoning', summary: [], content: [] };
                  turnItems.push(rItem);
                  this.emit(threadId, 'item/started', { threadId, turnId, item: rItem });
                }
                this.emit(threadId, 'item/reasoning/textDelta', {
                  threadId,
                  turnId,
                  itemId: reasoningItemId,
                  contentIndex: 0,
                  delta,
                });
              }

              if (state.content.length > streamedContentLen) {
                streamedContentLen = state.content.length;
                assistantMessage.text = baseRoundText + state.content;
                const now = Date.now();
                if (now - lastEmitAt >= 90) {
                  lastEmitAt = now;
                  this.emit(threadId, 'reados/message', {
                    threadId,
                    turnId,
                    message: {
                      ...assistantMessage,
                      phase: state.toolCalls.length > 0 ? 'commentary' : 'final_answer',
                      items: [...turnItems],
                    },
                  });
                }
              }
            },
          });

          if (result.usage) {
            accumulatedUsage.inputTokens += result.usage.prompt_tokens ?? 0;
            accumulatedUsage.outputTokens += result.usage.completion_tokens ?? 0;
            this.emit(threadId, 'thread/tokenUsage/updated', {
              threadId,
              turnId,
              tokenUsage: {
                last: {
                  inputTokens: result.usage.prompt_tokens ?? 0,
                  outputTokens: result.usage.completion_tokens ?? 0,
                },
                total: accumulatedUsage,
              },
            });
          }

          if (reasoningStarted) {
            const rItem = turnItems.find((i) => i.id === reasoningItemId);
            if (rItem) {
              rItem.content = [result.reasoning];
              rItem.summary = result.reasoning ? [result.reasoning.slice(0, 280)] : [];
              this.emit(threadId, 'item/completed', { threadId, turnId, item: rItem });
            }
          }

          if (result.content) {
            assistantMessage.text = baseRoundText + result.content;
            assistantMessage.phase = result.toolCalls.length === 0 ? 'final_answer' : 'commentary';
            this.emit(threadId, 'reados/message', {
              threadId,
              turnId,
              message: { ...assistantMessage, items: [...turnItems] },
            });
          }

          if (result.toolCalls.length === 0) {
            assistantFinalText = assistantMessage.text || result.content;
            history.push({
              role: 'assistant',
              content: result.content,
              ...(result.reasoning ? { reasoning: result.reasoning } : {}),
            });
            return 'stop';
          }

          history.push({
            role: 'assistant',
            content: result.content || '',
            ...(result.reasoning ? { reasoning: result.reasoning } : {}),
            tool_calls: result.toolCalls,
          });

          // Partition read-only calls into parallel batches using SDK `planBatchSegments` + `runLimited`
          const segmentItems = result.toolCalls.map((call, index) => ({
            index,
            mode: parallelOfTool(call.function.name),
          }));
          const segments = planBatchSegments(segmentItems);

          const runOneCall = async (call: ToolCall): Promise<{ call: ToolCall; content: string; images: Array<{ url: string; label?: string }> }> => {
            let parsedArgs: Record<string, unknown> = {};
            try {
              parsedArgs = parseToolArguments(call.function.arguments);
            } catch (e) {
              return {
                call,
                content: JSON.stringify({ error: `无效的工具 JSON 参数: ${e instanceof Error ? e.message : String(e)}` }),
                images: [],
              };
            }
            try {
              const rawOut = await registry.execute(call.function.name, parsedArgs, controller.signal);
              const unwrapped = unwrapToolEnvelope(rawOut);
              const imgs: Array<{ url: string; label?: string }> = [];
              for (const u of unwrapped.images || []) {
                if (typeof u === 'string' && u.startsWith('data:image/')) {
                  imgs.push({ url: u, label: call.function.name });
                }
              }
              for (const ext of extractBase64Images(unwrapped.value)) {
                imgs.push({ url: ext.url, label: call.function.name });
              }
              return {
                call,
                content: stripImagesForToolText(unwrapped.value),
                images: imgs,
              };
            } catch (err) {
              return {
                call,
                content: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }),
                images: [],
              };
            }
          };

          for (const seg of segments) {
            if (seg.kind === 'parallel' && seg.items.length > 1) {
              const results = await runLimited(
                seg.items.map((item) => () => runOneCall(result.toolCalls[item.index])),
                4,
              );
              for (const res of results) {
                pendingImagesForNextModelCall.push(...res.images);
                history.push({
                  role: 'tool',
                  tool_call_id: res.call.id,
                  name: res.call.function.name,
                  content: res.content,
                });
              }
            } else {
              for (const item of seg.items) {
                const res = await runOneCall(result.toolCalls[item.index]);
                pendingImagesForNextModelCall.push(...res.images);
                history.push({
                  role: 'tool',
                  tool_call_id: res.call.id,
                  name: res.call.function.name,
                  content: res.content,
                });
              }
            }
          }

          return 'continue';
        },
      });

      if (loopOutcome === 'limit' && !assistantFinalText) {
        const notice = '\n\n[已达到当前配置的最大工具调用轮数上限，可在插件设置中调高 maxRounds]';
        assistantMessage.text += notice;
        assistantFinalText = assistantMessage.text;
      }

      if (verifiedCitations.length > 0 && assistantFinalText) {
        this.emit(threadId, 'reados/webCitations', {
          threadId,
          turnId,
          itemId: assistantMsgId,
          text: assistantFinalText,
          citations: verifiedCitations,
        });
      }

      const durationMs = Date.now() - startedAt;
      assistantMessage.status = 'complete';
      turnObj.status = 'completed';
      data.history = history;
      data.status = { type: 'idle' };
      data.lastTurnDurationMs = durationMs;
      data.updatedAt = Date.now();
      await saveLocalThreadData(data);

      // Auto-title first conversation if untouched
      meta = (await getLocalThreadMeta(user.id, threadId))!;
      const shouldAutoName = !meta.titleCustomized && (!meta.title || meta.title === '新对话');
      const nextTitle = shouldAutoName ? promptText.replace(/\s+/g, ' ').trim().slice(0, 36) || '新对话' : meta.title;
      await saveLocalThreadMeta({
        ...meta,
        title: nextTitle,
        status: 'idle',
        preview: assistantFinalText.replace(/\s+/g, ' ').trim().slice(0, 140),
        lastConversationAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });

      if (shouldAutoName) {
        this.emit(threadId, 'thread/name/updated', { threadId, threadName: nextTitle });
      }

      const usageRec: UsageRecord = {
        id: genId('usage'),
        startedAt: new Date(startedAt).toISOString(),
        completedAt: new Date().toISOString(),
        model: activeModel,
        reportedModel: upstreamModel,
        route: protocolRoutePath(activeApiType),
        streaming: true,
        status: 'succeeded',
        httpStatus: 200,
        upstreamRequestId: null,
        durationMs,
        firstContentLatencyMs: null,
        inputTokens: accumulatedUsage.inputTokens,
        outputTokens: accumulatedUsage.outputTokens,
        cachedInputTokens: 0,
        cacheWriteInputTokens: 0,
        reasoningTokens: 0,
        totalTokens: accumulatedUsage.inputTokens + accumulatedUsage.outputTokens,
        usageStatus: 'available',
        amount: 0,
        amountNanoCny: '0',
        currency: 'CNY',
        pricingStatus: 'calculated',
        pricing: null,
        costBreakdown: null,
        errorCode: null,
        threadId,
        threadTitle: nextTitle,
        turnId,
      };
      await appendUsageRecord(user.id, usageRec);

      const completedAtMs = Date.now();
      assistantMessage.status = 'complete';
      assistantMessage.phase = 'final_answer';
      const turnCompletedEvent = {
        method: 'turn/completed',
        params: {
          threadId,
          turn: {
            id: turnId,
            status: 'completed',
            startedAt: Math.floor(startedAt / 1000),
            completedAt: Math.floor(completedAtMs / 1000),
            durationMs,
            error: null,
            items: turnItems,
          },
        },
      };
      data.events = [...(data.events || []), turnCompletedEvent];

      this.emit(threadId, 'reados/message', {
        threadId,
        turnId,
        message: { ...assistantMessage, items: [...turnItems] },
      });
      this.emit(threadId, 'turn/completed', turnCompletedEvent.params);
      this.emit(threadId, 'thread/status/changed', { threadId, status: { type: 'idle' } });

      data.eventCursor = sharedThreadEventBus.cursorOf(threadId);
      data.updatedAt = Date.now();
      await saveLocalThreadData(data);
    } catch (err) {
      const isAbort = (err as { name?: string })?.name === 'AbortError';
      const errMsg = isAbort ? '已中断' : err instanceof Error ? err.message : String(err);
      assistantMessage.status = isAbort ? 'complete' : 'error';
      if (!isAbort) {
        assistantMessage.text = assistantMessage.text ? `${assistantMessage.text}\n\n[错误] ${errMsg}` : `[错误] ${errMsg}`;
      }
      turnObj.status = isAbort ? 'interrupted' : 'failed';
      turnObj.error = isAbort ? null : errMsg;
      data.status = { type: 'idle' };
      data.updatedAt = Date.now();
      await saveLocalThreadData(data);
      meta = (await getLocalThreadMeta(user.id, threadId))!;
      await saveLocalThreadMeta({
        ...meta,
        status: 'idle',
        updatedAt: new Date().toISOString(),
      });

      if (!isAbort) {
        this.emit(threadId, 'error', { threadId, turnId, message: errMsg });
      }
      this.emit(threadId, 'reados/message', { threadId, turnId, message: assistantMessage });
      this.emit(threadId, 'turn/completed', {
        threadId,
        turn: { id: turnId, status: turnObj.status, error: isAbort ? null : { message: errMsg } },
      });
      this.emit(threadId, 'thread/status/changed', { threadId, status: { type: 'idle' } });
    } finally {
      vfs.detachThread(threadId);
      if (this.activeTurns.get(threadId) === runState) {
        this.activeTurns.delete(threadId);
      }
    }
  }
}

export const agentRuntime = new ReadOSPluginAgentRuntime();
