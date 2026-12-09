import type {
  AccountBalance,
  FileRecord,
  LibraryLocation,
  LibraryMoveRequest,
  LibraryView,
  ModelInfo,
  SubscriptionStatus,
  ThreadRecord,
  UsagePage,
  UsageSummary,
  User,
} from '../contracts/index.ts';
import type { DesktopEntitlementsResponse, ThreadDetail } from './types.ts';
import { agentRuntime, type StartTurnInput } from './agent-runtime.ts';
import { authPluginGate } from './auth-state.ts';
import { getNativeFetch, getOrCreateCloudVfs, updateCloudCatalog } from './cloud-vfs-bridge.ts';
import { buildModelCatalog } from './config.ts';
import { sharedThreadEventBus } from './event-bus.ts';
import { createFastLibraryJsonResponse, wrapLibraryResponse } from './library-accelerator.ts';
import { pageWin } from './page-window.ts';
import {
  deleteLocalThread,
  findArtifact,
  getChatAttachment,
  getKv,
  getLocalThreadData,
  getLocalThreadMeta,
  getUserMemory,
  listLocalThreads,
  listUsageRecords,
  saveChatAttachment,
  saveLocalThreadData,
  saveLocalThreadMeta,
  setKv,
  setUserMemory,
} from './storage.ts';

function jsonResponse(body: unknown, status = 200): Response {
  return new pageWin.Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function binaryResponse(bytes: Uint8Array, headers: Record<string, string>, status = 200): Response {
  return new pageWin.Response(bytes as unknown as BodyInit, { status, headers });
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return btoa(parts.join(''));
}

function encodeBase64UrlJson(obj: Record<string, unknown>): string {
  const utf8 = new TextEncoder().encode(JSON.stringify(obj));
  return bytesToBase64(utf8).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeLocalMediaTicket(token: string): Record<string, unknown> | null {
  if (!token.startsWith('local_')) return null;
  try {
    let b64 = token.slice('local_'.length).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4 !== 0) b64 += '=';
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder().decode(bytes)) as Record<string, unknown>;
  } catch {
    return null;
  }
}

async function readRequestJson(init?: RequestInit, requestObj?: Request): Promise<Record<string, unknown>> {
  if (init?.body && typeof init.body === 'string') {
    try {
      return JSON.parse(init.body) as Record<string, unknown>;
    } catch {
      return {};
    }
  }
  if (requestObj) {
    try {
      const cloned = requestObj.clone();
      const text = await cloned.text();
      return text ? (JSON.parse(text) as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return {};
}

function computeUsageSummary(records: Awaited<ReturnType<typeof listUsageRecords>>): UsageSummary {
  let inputTokens = 0;
  let outputTokens = 0;
  let totalTokens = 0;
  let succeededCount = 0;
  let failedCount = 0;
  for (const r of records) {
    inputTokens += r.inputTokens || 0;
    outputTokens += r.outputTokens || 0;
    totalTokens += r.totalTokens || 0;
    if (r.status === 'succeeded') succeededCount++;
    else if (r.status === 'failed') failedCount++;
  }
  return {
    requestCount: records.length,
    succeededCount,
    failedCount,
    cancelledCount: 0,
    runningCount: 0,
    interruptedCount: 0,
    unknownUsageCount: 0,
    partialUsageCount: 0,
    inputTokens,
    outputTokens,
    cachedInputTokens: 0,
    cacheWriteInputTokens: 0,
    reasoningTokens: 0,
    totalTokens,
    amount: 0,
    amountNanoCny: '0',
    currency: 'CNY',
    pricingStatus: 'calculated',
    pricedRequestCount: records.length,
    estimatedRequestCount: 0,
    unpricedRequestCount: 0,
  };
}

let pendingBackgroundCatalogPromise: Promise<void> | null = null;
let localOnlyLibraryReuseUntil = 0;
let localOnlyLibraryReuseUserId = '';

interface CachedCloudLibraryEntry {
  userId: string;
  view: LibraryView;
  fetchedAt: number;
}

function getCachedCloudLibrary(userId: string): LibraryView | null {
  const w = pageWin as unknown as { __readosLastCloudLibrary?: CachedCloudLibraryEntry };
  const entry = w.__readosLastCloudLibrary;
  if (!entry || !entry.view) return null;
  if (entry.userId && entry.userId !== userId) return null;
  return entry.view;
}

function setCachedCloudLibrary(userId: string, view: LibraryView): void {
  const w = pageWin as unknown as { __readosLastCloudLibrary?: CachedCloudLibraryEntry };
  w.__readosLastCloudLibrary = { userId, view, fetchedAt: Date.now() };
}

function invalidateCachedCloudLibrary(): void {
  const w = pageWin as unknown as { __readosLastCloudLibrary?: CachedCloudLibraryEntry };
  delete w.__readosLastCloudLibrary;
  localOnlyLibraryReuseUntil = 0;
  localOnlyLibraryReuseUserId = '';
}

function markLocalOnlyLibraryReuse(userId: string): void {
  localOnlyLibraryReuseUserId = userId;
  localOnlyLibraryReuseUntil = Date.now() + 2500;
}

function scheduleIdleCatalogIndex(userId: string, view: LibraryView, localThreadsCount: number): void {
  const delay =
    typeof window !== 'undefined' && 'requestIdleCallback' in window
      ? (fn: () => void) =>
          (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback(
            fn,
            { timeout: 300 },
          )
      : (fn: () => void) => setTimeout(fn, 16);

  pendingBackgroundCatalogPromise = new Promise<void>((resolve) => {
    delay(() => {
      try {
        const idx = updateCloudCatalog(userId, view);
        authPluginGate.updateRuntimeCounts({
          cloudFilesCount: idx.files.length,
          cloudFoldersCount: idx.folders.length,
          localThreadsCount,
        });
        void authPluginGate.pushTelemetry();
      } catch {
        // ignore
      } finally {
        pendingBackgroundCatalogPromise = null;
        resolve();
      }
    });
  });
}

async function buildMergedLibraryView(
  user: User,
  cloudView: LibraryView,
  localThreads: Awaited<ReturnType<typeof listLocalThreads>>,
): Promise<LibraryView> {
  const localLocOverrides =
    (await getKv<Record<string, { parentId: string | null; position: number }>>(`threadLocs:${user.id}`)) || {};

  const mergedThreadsMap = new Map<string, ThreadRecord>();
  const cloudThreadLocMap = new Map<string, LibraryLocation>();

  for (const t of cloudView.threads || []) {
    mergedThreadsMap.set(t.id, t);
  }
  for (const loc of cloudView.locations || []) {
    if (loc.kind === 'thread') {
      cloudThreadLocMap.set(loc.id, loc);
    }
  }

  for (const lt of localThreads) {
    const { userId: _uid, ...cleanThread } = lt;
    mergedThreadsMap.set(lt.id, cleanThread);
  }

  const nonThreadLocations = (cloudView.locations || []).filter((loc) => loc.kind !== 'thread');
  let maxPos = 0;
  for (const loc of cloudThreadLocMap.values()) {
    if (loc.position > maxPos) maxPos = loc.position;
  }
  for (const ov of Object.values(localLocOverrides)) {
    if (ov.position > maxPos) maxPos = ov.position;
  }

  const rebuiltThreadLocations: LibraryLocation[] = [];
  for (const threadId of mergedThreadsMap.keys()) {
    const override = localLocOverrides[threadId];
    const cloudLoc = cloudThreadLocMap.get(threadId);
    if (override) {
      rebuiltThreadLocations.push({
        kind: 'thread',
        id: threadId,
        parentId: override.parentId,
        position: override.position,
      });
    } else if (cloudLoc) {
      rebuiltThreadLocations.push(cloudLoc);
    } else {
      rebuiltThreadLocations.push({
        kind: 'thread',
        id: threadId,
        parentId: null,
        position: ++maxPos,
      });
    }
  }

  const mergedThreads = [...mergedThreadsMap.values()].sort(
    (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime(),
  );

  return {
    ...cloudView,
    ownerUserId: cloudView.ownerUserId || user.id,
    threads: mergedThreads,
    locations: [...nonThreadLocations, ...rebuiltThreadLocations],
  };
}

/**
 * Merges real cloud `GET /api/library` (files, folders, cloud threads) with
 * local BYOK IndexedDB threads, preserving exact 1:1 `thread` <-> `location(kind:'thread')`.
 *
 * Optimizations:
 * 1. Local-only thread actions reuse the cached cloud snapshot in ~1ms (avoiding 8.8MB re-download).
 * 2. When 0 local threads exist, parses JSON ONCE via `wrapLibraryResponse` (zero `clone()`, zero duplicate parse).
 * 3. When local threads exist, returns `createFastLibraryJsonResponse` (zero 8.8MB `JSON.stringify` + `JSON.parse`).
 * 4. Every returned payload gets O(1) `locations`/`folders`/`files` acceleration.
 */
async function handleMergedLibraryGet(user: User, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const canReuseCachedCloud =
    localOnlyLibraryReuseUserId === user.id && Date.now() <= localOnlyLibraryReuseUntil;
  if (canReuseCachedCloud) {
    localOnlyLibraryReuseUntil = 0;
    const cachedCloud = getCachedCloudLibrary(user.id);
    if (cachedCloud) {
      const localThreads = await listLocalThreads(user.id).catch(() => []);
      if (localThreads.length === 0) {
        return createFastLibraryJsonResponse(cachedCloud, 200);
      }
      const mergedView = await buildMergedLibraryView(user, cachedCloud, localThreads);
      authPluginGate.updateRuntimeCounts({
        cloudFilesCount: (cachedCloud.files || []).length,
        cloudFoldersCount: (cachedCloud.folders || []).length,
        localThreadsCount: localThreads.length,
      });
      return createFastLibraryJsonResponse(mergedView, 200);
    }
  }

  const nativeFetch = getNativeFetch();
  const [realResp, localThreads] = await Promise.all([
    nativeFetch(input, init),
    listLocalThreads(user.id).catch(() => []),
  ]);
  if (!realResp.ok) {
    return realResp;
  }

  if (localThreads.length === 0) {
    return wrapLibraryResponse(realResp, (raw) => {
      const view = raw as LibraryView;
      if (view && Array.isArray(view.files)) {
        setCachedCloudLibrary(user.id, view);
        scheduleIdleCatalogIndex(user.id, view, 0);
      }
    });
  }

  let cloudView: LibraryView;
  try {
    cloudView = (await realResp.json()) as LibraryView;
  } catch {
    return realResp;
  }

  setCachedCloudLibrary(user.id, cloudView);
  scheduleIdleCatalogIndex(user.id, cloudView, localThreads.length);

  const mergedView = await buildMergedLibraryView(user, cloudView, localThreads);
  return createFastLibraryJsonResponse(mergedView, 200);
}

export async function waitPendingBackgroundCatalog(): Promise<void> {
  if (pendingBackgroundCatalogPromise) {
    await pendingBackgroundCatalogPromise;
  }
}

let upstreamModelsCache: { userId: string; models: ModelInfo[]; fetchedAt: number } | null = null;

async function fetchUpstreamOfficialModels(userId: string): Promise<ModelInfo[]> {
  const now = Date.now();
  if (upstreamModelsCache && upstreamModelsCache.userId === userId && now - upstreamModelsCache.fetchedAt < 15_000) {
    return upstreamModelsCache.models;
  }
  try {
    const resp = await getNativeFetch()('/api/codex/models', {
      credentials: 'same-origin',
      signal: AbortSignal.timeout(2500),
    });
    if (resp.ok) {
      const json = (await resp.json()) as { models?: ModelInfo[] };
      if (Array.isArray(json?.models)) {
        upstreamModelsCache = { userId, models: json.models, fetchedAt: now };
        return json.models;
      }
    }
  } catch {
    // Non-fatal: fall back to cached or empty official list
  }
  return upstreamModelsCache?.userId === userId ? upstreamModelsCache.models : [];
}

export async function routeLocalPluginRequest(
  url: URL,
  method: string,
  input: RequestInfo | URL,
  init?: RequestInit,
): Promise<Response | null> {
  const user = authPluginGate.getUser();
  if (!user || !authPluginGate.isActive()) {
    return null;
  }

  const path = url.pathname;
  const upperMethod = method.toUpperCase();
  const reqObj = input instanceof Request ? input : undefined;
  const settings = authPluginGate.getSettings();

  // --- Health ---
  if (path === '/api/health' && upperMethod === 'GET') {
    return jsonResponse({ ok: true, mode: 'byok-plugin', userId: user.id });
  }

  // --- Merged Cloud + Local Library ---
  if (path === '/api/library' && upperMethod === 'GET') {
    return await handleMergedLibraryGet(user, input, init);
  }

  if ((path === '/api/library/moves' || path === '/api/library/move') && upperMethod === 'POST') {
    const body = (await readRequestJson(init, reqObj)) as unknown as LibraryMoveRequest;
    if (body?.entry?.kind === 'thread') {
      const localMeta = await getLocalThreadMeta(user.id, body.entry.id);
      if (localMeta) {
        const overrides =
          (await getKv<Record<string, { parentId: string | null; position: number }>>(`threadLocs:${user.id}`)) || {};
        overrides[body.entry.id] = {
          parentId: body.parentId ?? null,
          position: Date.now(),
        };
        await setKv(`threadLocs:${user.id}`, overrides);
        await saveLocalThreadMeta({
          ...localMeta,
          directoryPath: body.parentId === 'conversations' ? '/Conversations' : '/',
          updatedAt: new Date().toISOString(),
        });
        markLocalOnlyLibraryReuse(user.id);
        return await handleMergedLibraryGet(user, '/api/library', { credentials: 'same-origin' });
      }
    }
    invalidateCachedCloudLibrary();
    return null;
  }

  // --- Platform / BYOK Models & Skills & Visualize & Memory & Entitlements ---
  if (path === '/api/codex/models' && upperMethod === 'GET') {
    const officialModels = await fetchUpstreamOfficialModels(user.id);
    const catalog = buildModelCatalog(settings, officialModels);
    const byokDefault =
      catalog.find((m) => (m as { byok?: boolean }).byok && m.isDefault)?.id ||
      settings.model;
    return jsonResponse({ models: catalog, defaultModelId: byokDefault });
  }

  if (path === '/api/codex/skills' && upperMethod === 'GET') {
    return jsonResponse({
      skills: [],
      skillsByCwd: [
        {
          cwd: '/workspace',
          skills: [
            { name: 'read-and-analyze-materials', path: '/workspace/.agents/skills/read-and-analyze-materials/SKILL.md', scope: 'repo', enabled: true },
            { name: 'configure-pdf-reading-structure', path: '/workspace/.agents/skills/configure-pdf-reading-structure/SKILL.md', scope: 'repo', enabled: true },
            { name: 'render-scientific-visualizations', path: '/workspace/.agents/skills/render-scientific-visualizations/SKILL.md', scope: 'admin', enabled: true },
            { name: 'latex-study-material-authoring', path: '/workspace/.agents/skills/latex-study-material-authoring/SKILL.md', scope: 'admin', enabled: true },
          ],
          errors: [],
        },
      ],
    });
  }

  if (path === '/api/codex/plugins' && upperMethod === 'GET') {
    return jsonResponse({ marketplaces: [] });
  }

  if (path === '/api/codex/visualize' && upperMethod === 'GET') {
    return jsonResponse({
      featureId: 'visualize',
      title: 'Visualize',
      enabled: settings.tools.visualize,
      allowed: true,
      requiredPlans: ['basic', 'pro'],
      requiredPlanNames: ['Basic', 'Pro'],
    });
  }

  if (path === '/api/codex/memory') {
    if (upperMethod === 'GET') {
      const summary = await getUserMemory(user.id);
      return jsonResponse({
        enabled: settings.tools.memory,
        useMemories: settings.tools.memory,
        generateMemories: settings.tools.memory,
        version: 'v1',
        extractModel: settings.model,
        consolidationModel: settings.model,
        files: summary
          ? [{ name: 'memory_summary.md', content: summary, updatedAt: new Date().toISOString(), truncated: false }]
          : [],
        v2Status: { v2Ready: false, v2ConsolidatedThreads: 0 },
      });
    }
    if (upperMethod === 'PUT' || upperMethod === 'POST') {
      const body = await readRequestJson(init, reqObj);
      await setUserMemory(user.id, String(body.summary ?? body.content ?? ''));
      return jsonResponse({ ok: true });
    }
  }

  if (path === '/api/codex/enhanced-memory' && upperMethod === 'GET') {
    return jsonResponse({ enabled: settings.tools.memory, records: [], pending: 0 });
  }

  if (path === '/api/balance' && upperMethod === 'GET') {
    const balance: AccountBalance = {
      balance: 9999,
      balanceNanoCny: '9999000000000',
      totalDebitedNanoCny: '0',
      balanceStatus: 'active',
      currency: 'CNY',
      permanentBalanceNanoCny: '9999000000000',
      subscriptionBalanceNanoCny: '0',
      nextSubscriptionExpiryAt: null,
    };
    return jsonResponse(balance);
  }

  if (path === '/api/balance/subscription' && upperMethod === 'GET') {
    const sub: SubscriptionStatus = {
      periods: [],
      storageLimitBytes: 0,
      status: 'active',
      compute: {
        memoryLimitBytes: 2147483648,
        cpuLimit: 2,
        tier: 'pro',
        source: 'administrator',
      },
    };
    return jsonResponse(sub);
  }

  if (path === '/api/desktop/entitlements' && upperMethod === 'GET') {
    const ent: DesktopEntitlementsResponse = {
      catalogRevision: 4,
      license: null,
      devices: [],
      maxDevices: 3,
      desktop: {
        deviceActivated: true,
        allLocalFeatures: true,
        byok: true,
        features: { lecture: true },
      },
      web: {
        features: { lecture: true, visualize: true, scientific: true },
      },
      platformModels: { subscriberAccess: true },
      subscription: {
        periods: [],
        storageLimitBytes: 0,
        status: 'active',
        compute: {
          memoryLimitBytes: 2147483648,
          cpuLimit: 2,
          tier: 'pro',
          source: 'administrator',
        },
      },
    };
    return jsonResponse(ent);
  }

  if (path === '/api/usage' && upperMethod === 'GET') {
    const records = await listUsageRecords(user.id);
    const page = Number(url.searchParams.get('page') || 1) || 1;
    const pageSize = Number(url.searchParams.get('pageSize') || 20) || 20;
    const slice = records.slice((page - 1) * pageSize, page * pageSize);
    const out: UsagePage = {
      records: slice,
      page,
      pageSize,
      total: records.length,
      summary: computeUsageSummary(records),
    };
    return jsonResponse(out);
  }

  if (path === '/api/usage/summary' && upperMethod === 'GET') {
    const records = await listUsageRecords(user.id);
    return jsonResponse(computeUsageSummary(records));
  }

  if (path === '/api/usage/pricing' && upperMethod === 'GET') {
    return jsonResponse({
      models: buildModelCatalog(settings).map((m) => ({
        model: m.id,
        version: 'byok-plugin',
        inputPerMillion: 0,
        cachedInputPerMillion: 0,
        cacheWriteInputPerMillion: 0,
        cacheWritePolicy: 'included_in_input',
        outputPerMillion: 0,
        currency: 'CNY',
        status: 'active',
      })),
      updatedAt: new Date().toISOString(),
    });
  }

  // --- Threads ---
  if (path === '/api/threads' && upperMethod === 'GET') {
    const localThreads = await listLocalThreads(user.id);
    const threads = localThreads.map(({ userId: _uid, ...rest }) => rest);
    return jsonResponse({ threads });
  }

  if (path === '/api/threads' && upperMethod === 'POST') {
    const body = await readRequestJson(init, reqObj);
    const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : `byok-${crypto.randomUUID()}`;
    const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim() : '新对话';
    const model = typeof body.model === 'string' && body.model.trim() ? body.model.trim() : settings.model;
    await agentRuntime.ensureLocalThread(user, id, title, model);
    const meta = (await getLocalThreadMeta(user.id, id))!;
    const { userId: _uid, ...cleanMeta } = meta;
    markLocalOnlyLibraryReuse(user.id);
    return jsonResponse({ thread: cleanMeta }, 201);
  }

  // /api/threads/:id and sub-routes
  const threadMatch = /^\/api\/threads\/([^/]+)(?:\/(.*))?$/.exec(path);
  if (threadMatch) {
    const threadId = decodeURIComponent(threadMatch[1]);
    const sub = threadMatch[2] || '';

    if (!sub && upperMethod === 'GET') {
      const localMeta = await getLocalThreadMeta(user.id, threadId);
      const localData = await getLocalThreadData(user.id, threadId);
      if (localMeta && localData) {
        const { userId: _uid, ...cleanThread } = localMeta;
        sharedThreadEventBus.seed(threadId, localData.eventCursor ?? 0);
        const busCursor = Math.max(localData.eventCursor ?? 0, sharedThreadEventBus.cursorOf(threadId));
        const flattenedMessages = (localData.turns || []).flatMap((t) => t.messages || []);
        const events = localData.events || [];
        return jsonResponse({
          eventCursor: busCursor,
          events,
          pendingApprovals: [],
          conversationInputEvents: [],
          pdfExtractEvents: events.filter((e) => e.method === 'reados/pdfExtract'),
          capacityRetryState: null,
          thread: cleanThread,
          messages: flattenedMessages,
          turns: localData.turns,
          goal: localData.goal ?? null,
          status: localData.status,
          cwd: localData.cwd || '/workspace',
          lastTurnDurationMs: localData.lastTurnDurationMs,
          model: localData.model || cleanThread.model || settings.model,
          modelSelection: cleanThread.modelSelection || settings.model,
          effort: localData.effort ?? null,
          serviceTier: localData.serviceTier ?? null,
          fastMode: localData.fastMode ?? false,
          isAutoGeneratingName: Boolean(localData.isAutoGeneratingName),
          imageGenerationEvents: events.filter((e) => e.method === 'reados/imageGeneration'),
          imageCommandEvents: [],
          responseAnnotationEvents: [],
          turnTerminalEvents: [],
          turnLifecycleEvents: [],
          webCitationEvents: events.filter((e) => e.method === 'reados/webCitations'),
          asyncQuestionAnswerEvents: [],
        });
      }
      // Cloud historical thread read-only fetch: pass through to reados.ai!
      return null;
    }

    if (!sub && upperMethod === 'PATCH') {
      const body = await readRequestJson(init, reqObj);
      const data = await agentRuntime.ensureLocalThread(user, threadId);
      const meta = (await getLocalThreadMeta(user.id, threadId))!;
      const nextMeta = { ...meta };
      if (typeof body.title === 'string' && body.title.trim()) {
        nextMeta.title = body.title.trim();
        nextMeta.titleCustomized = true;
      }
      if (typeof body.model === 'string' && body.model.trim()) {
        nextMeta.model = body.model.trim();
        nextMeta.modelSelection = body.model.trim();
        data.model = body.model.trim();
      }
      if (body.effort !== undefined) {
        data.effort = body.effort as ThreadDetail['effort'];
      }
      nextMeta.updatedAt = new Date().toISOString();
      data.updatedAt = Date.now();
      await saveLocalThreadMeta(nextMeta);
      await saveLocalThreadData(data);
      const { userId: _uid, ...cleanThread } = nextMeta;
      markLocalOnlyLibraryReuse(user.id);
      return jsonResponse({ thread: cleanThread });
    }

    if (!sub && upperMethod === 'DELETE') {
      const localMeta = await getLocalThreadMeta(user.id, threadId);
      if (localMeta) {
        await deleteLocalThread(user.id, threadId);
        // If it also existed on cloud reados.ai, let server delete too only if cloudSourceThreadId exists?
        // Safer: if local-only (not in cloud), return 200 immediately!
        if (!threadId.startsWith('byok-')) {
          invalidateCachedCloudLibrary();
          return null;
        }
        markLocalOnlyLibraryReuse(user.id);
        return jsonResponse({ ok: true });
      }
      return null;
    }

    if (sub === 'turn' && upperMethod === 'POST') {
      const body = (await readRequestJson(init, reqObj)) as unknown as StartTurnInput;
      const result = await agentRuntime.startTurn(user, threadId, body);
      return jsonResponse({ ok: true, turnId: result.turnId });
    }

    if (sub === 'settings' && upperMethod === 'POST') {
      const body = await readRequestJson(init, reqObj);
      const data = await agentRuntime.ensureLocalThread(user, threadId);
      const meta = (await getLocalThreadMeta(user.id, threadId))!;
      const nextMeta = { ...meta };
      if (body.verbosity === 'low' || body.verbosity === 'medium' || body.verbosity === 'high') {
        nextMeta.verbosity = body.verbosity;
      }
      nextMeta.updatedAt = new Date().toISOString();
      data.updatedAt = Date.now();
      await saveLocalThreadMeta(nextMeta);
      await saveLocalThreadData(data);
      const { userId: _uid, ...cleanThread } = nextMeta;
      markLocalOnlyLibraryReuse(user.id);
      return jsonResponse({ thread: cleanThread });
    }

    if (sub === 'model-selection' && upperMethod === 'POST') {
      const body = await readRequestJson(init, reqObj);
      const data = await agentRuntime.ensureLocalThread(user, threadId);
      const meta = (await getLocalThreadMeta(user.id, threadId))!;
      const nextMeta = { ...meta };
      if (typeof body.model === 'string' && body.model.trim()) {
        nextMeta.model = body.model.trim();
        nextMeta.modelSelection = body.model.trim();
        data.model = body.model.trim();
      }
      nextMeta.updatedAt = new Date().toISOString();
      data.updatedAt = Date.now();
      await saveLocalThreadMeta(nextMeta);
      await saveLocalThreadData(data);
      const { userId: _uid, ...cleanThread } = nextMeta;
      markLocalOnlyLibraryReuse(user.id);
      return jsonResponse({ thread: cleanThread });
    }

    if (sub === 'conversation-details' && upperMethod === 'GET') {
      const localMeta = await getLocalThreadMeta(user.id, threadId);
      if (localMeta) {
        return jsonResponse({
          threadId,
          createdAt: localMeta.createdAt,
          lastConversationAt: localMeta.lastConversationAt ?? localMeta.updatedAt,
          source: null,
          sourceFile: null,
          quickChat: localMeta.quickChat ?? null,
          preview: localMeta.preview ?? null,
        });
      }
      return null;
    }

    if (sub === 'memory') {
      const data = await agentRuntime.ensureLocalThread(user, threadId);
      const meta = (await getLocalThreadMeta(user.id, threadId))!;
      if (upperMethod === 'POST') {
        const body = await readRequestJson(init, reqObj);
        if (typeof body.memoryMode === 'string') {
          meta.memoryMode = body.memoryMode as ThreadRecord['memoryMode'];
          meta.updatedAt = new Date().toISOString();
          await saveLocalThreadMeta(meta);
        }
        const { userId: _uid, ...cleanThread } = meta;
        return jsonResponse({ thread: cleanThread, data });
      }
      const { userId: _uid, ...cleanThread } = meta;
      return jsonResponse({ thread: cleanThread, memoryMode: cleanThread.memoryMode ?? 'auto' });
    }

    if (sub === 'rpc' && upperMethod === 'POST') {
      const body = await readRequestJson(init, reqObj);
      const rpcMethod = String(body.method || '');
      const params = (body.params && typeof body.params === 'object' ? body.params : {}) as Record<string, unknown>;
      if (rpcMethod === 'thread/goal/set') {
        const data = await agentRuntime.ensureLocalThread(user, threadId);
        data.goal = { objective: String(params.objective || ''), status: 'active' };
        await saveLocalThreadData(data);
        return jsonResponse({ goal: data.goal });
      }
      if (rpcMethod === 'thread/goal/clear') {
        const data = await agentRuntime.ensureLocalThread(user, threadId);
        data.goal = null;
        await saveLocalThreadData(data);
        return jsonResponse({ goal: null });
      }
      if (rpcMethod === 'thread/compact/start') {
        return jsonResponse(await agentRuntime.compactThread(user, threadId));
      }
      if (rpcMethod === 'reados/asyncQuestion/answer') {
        const ok = agentRuntime.respondUserInput(
          threadId,
          String(params.requestId || ''),
          (params.answers || {}) as Record<string, { answers: string[] }>,
        );
        return jsonResponse({ ok });
      }
      return jsonResponse({ ok: true });
    }

    if (sub === 'capacity-retry' && upperMethod === 'POST') {
      return jsonResponse({ capacityRetryState: null });
    }

    if (sub === 'interrupt' && upperMethod === 'POST') {
      agentRuntime.interruptTurn(threadId);
      return jsonResponse({ ok: true });
    }

    if (sub === 'compact' && upperMethod === 'POST') {
      const res = await agentRuntime.compactThread(user, threadId);
      return jsonResponse(res);
    }

    if (sub === 'user-input' && upperMethod === 'POST') {
      const body = await readRequestJson(init, reqObj);
      const ok = agentRuntime.respondUserInput(
        threadId,
        String(body.requestId || ''),
        (body.answers || {}) as Record<string, { answers: string[] }>,
      );
      return jsonResponse({ ok });
    }

    if ((sub === 'fork' || sub === 'side-chat') && upperMethod === 'POST') {
      const body = await readRequestJson(init, reqObj);
      const sourceData = await agentRuntime.ensureLocalThread(user, threadId);
      const sourceMeta = (await getLocalThreadMeta(user.id, threadId))!;
      const newId = `byok-${crypto.randomUUID()}`;
      const newTitle =
        typeof body.title === 'string' && body.title.trim()
          ? body.title.trim()
          : `${sourceMeta.title || '对话'} (${sub === 'fork' ? '分支' : 'Side Chat'})`;
      const now = new Date().toISOString();
      await saveLocalThreadMeta({
        ...sourceMeta,
        id: newId,
        title: newTitle,
        titleCustomized: true,
        forkedFromThreadId: threadId,
        forkKind: sub === 'fork' ? 'fork' : 'side-chat',
        createdAt: now,
        updatedAt: now,
      });
      await saveLocalThreadData({
        ...sourceData,
        id: newId,
        updatedAt: Date.now(),
      });
      const newMeta = (await getLocalThreadMeta(user.id, newId))!;
      const { userId: _uid, ...cleanMeta } = newMeta;
      return jsonResponse({ thread: cleanMeta }, 201);
    }

    if (sub === 'open-in-finder' && upperMethod === 'POST') {
      return jsonResponse({ ok: true, cwd: '/workspace' });
    }
  }

  // --- Local Chat Attachments ---
  if (path === '/api/chat-attachments' && upperMethod === 'POST') {
    let fileObj: File | null = null;
    if (init?.body instanceof FormData) {
      const entry = init.body.get('file');
      if (entry instanceof File) fileObj = entry;
    }
    if (!fileObj) {
      return jsonResponse({ error: '缺少附件 file' }, 400);
    }
    const id = `att-${crypto.randomUUID()}`;
    const bytes = new Uint8Array(await fileObj.arrayBuffer());
    const b64 = bytesToBase64(bytes);
    const mimeType = fileObj.type || 'application/octet-stream';
    const sandboxPath = `/workspace/attachments/${id}/${fileObj.name}`;
    const vfs = getOrCreateCloudVfs(user);
    await vfs.writeBinary(`attachments/${id}/${fileObj.name}`, bytes, mimeType);
    await saveChatAttachment({
      id,
      userId: user.id,
      name: fileObj.name,
      mimeType,
      size: fileObj.size,
      sandboxPath,
      b64,
      createdAt: Date.now(),
    });
    const record: FileRecord = {
      id,
      name: fileObj.name,
      mimeType,
      size: fileObj.size,
      kind: mimeType.startsWith('image/')
        ? 'image'
        : mimeType === 'application/pdf'
          ? 'pdf'
          : mimeType.startsWith('text/')
            ? 'text'
            : 'other',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      relativePath: `attachments/${id}/${fileObj.name}`,
      contentRevision: 'local-1',
      sandboxPath,
      storage: 'chat_attachment',
    };
    return jsonResponse({ file: record }, 201);
  }

  const chatAttMatch = /^\/api\/chat-attachments\/([^/]+)\/content$/.exec(path);
  if (chatAttMatch && upperMethod === 'GET') {
    const attId = decodeURIComponent(chatAttMatch[1]);
    const att = await getChatAttachment(user.id, attId);
    if (!att) return jsonResponse({ error: 'Attachment not found' }, 404);
    const bytes = base64ToBytes(att.b64);
    return binaryResponse(bytes, { 'Content-Type': att.mimeType, 'Cache-Control': 'private, max-age=3600' });
  }

  // --- Artifacts & Media Tickets ---
  if (path === '/api/artifacts/content' && upperMethod === 'GET') {
    const threadIdParam = url.searchParams.get('threadId') || undefined;
    const pathParam = url.searchParams.get('path') || undefined;
    const idParam = url.searchParams.get('id') || undefined;
    const art = await findArtifact(user.id, { id: idParam, threadId: threadIdParam, virtualPath: pathParam });
    if (art) {
      return binaryResponse(base64ToBytes(art.b64), { 'Content-Type': art.mimeType });
    }
    if (pathParam) {
      const vfs = getOrCreateCloudVfs(user);
      const file = await vfs.readFile(pathParam);
      if (file) {
        const bytes = file.data ? new Uint8Array(file.data) : new TextEncoder().encode(file.content);
        return binaryResponse(bytes, { 'Content-Type': file.type || 'application/octet-stream' });
      }
    }
    return jsonResponse({ error: 'Artifact not found' }, 404);
  }

  if (path === '/api/media-tickets' && upperMethod === 'POST') {
    const body = await readRequestJson(init, reqObj);
    const resourcePath = String(body.path || body.filePath || '');
    const fileId = String(body.fileId || '');
    const token = `local_${encodeBase64UrlJson({
      userId: user.id,
      fileId: fileId || undefined,
      path: resourcePath || undefined,
      threadId: body.threadId || undefined,
    })}`;
    const origin = pageWin.location.origin;
    return jsonResponse({
      url: `${origin}/api/media/${token}`,
      expiresAt: Date.now() + 3600 * 1000,
    });
  }

  const mediaMatch = /^\/api\/media\/([^/]+)$/.exec(path);
  if (mediaMatch && upperMethod === 'GET') {
    const decoded = decodeLocalMediaTicket(decodeURIComponent(mediaMatch[1]));
    if (!decoded) return null; // pass real cloud media tickets straight through!
    const vfs = getOrCreateCloudVfs(user);
    if (typeof decoded.path === 'string' && decoded.path) {
      const art = await findArtifact(user.id, {
        threadId: typeof decoded.threadId === 'string' ? decoded.threadId : undefined,
        virtualPath: decoded.path,
      });
      if (art) {
        return binaryResponse(base64ToBytes(art.b64), { 'Content-Type': art.mimeType });
      }
      const f = await vfs.readFile(decoded.path);
      if (f) {
        const bytes = f.data ? new Uint8Array(f.data) : new TextEncoder().encode(f.content);
        return binaryResponse(bytes, { 'Content-Type': f.type });
      }
    }
    if (typeof decoded.fileId === 'string' && decoded.fileId) {
      return await getNativeFetch()(`/api/files/${encodeURIComponent(decoded.fileId)}/content`, {
        credentials: 'same-origin',
      });
    }
    return jsonResponse({ error: 'Local media not found' }, 404);
  }

  if (path === '/api/quick-chats' && upperMethod === 'GET') {
    return jsonResponse({ quickChats: [] });
  }

  return null;
}

export async function resolveUrlToDataUrlForIframe(rawUrl: string): Promise<string | null> {
  const user = authPluginGate.getUser();
  if (!user) return null;
  let parsed: URL;
  try {
    parsed = new URL(rawUrl, pageWin.location.origin);
  } catch {
    return null;
  }

  const vfs = getOrCreateCloudVfs(user);
  const p = parsed.pathname;

  if (p.startsWith('/api/media/local_')) {
    const token = p.slice('/api/media/'.length);
    const decoded = decodeLocalMediaTicket(token);
    if (!decoded) return null;
    if (typeof decoded.path === 'string' && decoded.path) {
      const art = await findArtifact(user.id, {
        threadId: typeof decoded.threadId === 'string' ? decoded.threadId : undefined,
        virtualPath: decoded.path,
      });
      if (art) return `data:${art.mimeType};base64,${art.b64}`;
      return (await vfs.readDataUrl(decoded.path)) || null;
    }
    if (typeof decoded.fileId === 'string') {
      const resp = await getNativeFetch()(`/api/files/${encodeURIComponent(decoded.fileId)}/content`, {
        credentials: 'same-origin',
      });
      if (!resp.ok) return null;
      const mime = (resp.headers.get('content-type') || 'application/octet-stream').split(';')[0];
      const b64 = bytesToBase64(new Uint8Array(await resp.arrayBuffer()));
      return `data:${mime};base64,${b64}`;
    }
  }

  if (p === '/api/artifacts/content') {
    const threadIdParam = parsed.searchParams.get('threadId') || undefined;
    const pathParam = parsed.searchParams.get('path') || undefined;
    const idParam = parsed.searchParams.get('id') || undefined;
    const art = await findArtifact(user.id, { id: idParam, threadId: threadIdParam, virtualPath: pathParam });
    if (art) return `data:${art.mimeType};base64,${art.b64}`;
    if (pathParam) return (await vfs.readDataUrl(pathParam)) || null;
  }

  return null;
}
