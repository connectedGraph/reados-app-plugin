import type {
  ThreadRecord,
  UsageRecord,
} from '../contracts/index.ts';
import type {
  AgentTurn,
  ReasoningEffort,
  ServiceTier,
  ThreadGoal,
  ThreadStatus,
} from './types.ts';

export interface StoredThreadData {
  id: string;
  userId: string;
  turns: AgentTurn[];
  history: Array<{
    role: 'user' | 'assistant' | 'tool';
    content: string;
    reasoning?: string;
    tool_calls?: Array<{
      id: string;
      type: 'function';
      function: { name: string; arguments: string };
    }>;
    tool_call_id?: string;
    name?: string;
  }>;
  eventCursor?: number;
  events?: Array<{ method: string; params: Record<string, unknown> }>;
  model?: string;
  effort?: ReasoningEffort | null;
  serviceTier?: ServiceTier | null;
  fastMode?: boolean;
  goal?: ThreadGoal | null;
  status: ThreadStatus;
  cwd: string;
  lastTurnDurationMs: number | null;
  isAutoGeneratingName?: boolean;
  cloudSourceThreadId?: string;
  cloudTitle?: string;
  updatedAt: number;
}

export interface StoredArtifact {
  id: string;
  userId: string;
  threadId: string;
  virtualPath: string;
  mimeType: string;
  title?: string;
  b64: string;
  size: number;
  createdAt: number;
  updatedAt: number;
}

export interface StoredAttachment {
  id: string;
  userId: string;
  name: string;
  mimeType: string;
  size: number;
  sandboxPath: string;
  b64: string;
  createdAt: number;
}

export interface StoredUserMemory {
  userId: string;
  summary: string;
  updatedAt: number;
}

const DB_NAME = 'reados-app-plugin-v1';
const DB_VERSION = 1;

const STORES = {
  THREADS: 'threads',
  THREAD_DATA: 'threadData',
  ARTIFACTS: 'artifacts',
  ATTACHMENTS: 'attachments',
  MEMORY: 'memory',
  USAGE: 'usage',
  KV: 'kv',
} as const;

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORES.THREADS)) {
        const s = db.createObjectStore(STORES.THREADS, { keyPath: 'id' });
        s.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.THREAD_DATA)) {
        const s = db.createObjectStore(STORES.THREAD_DATA, { keyPath: 'id' });
        s.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.ARTIFACTS)) {
        const s = db.createObjectStore(STORES.ARTIFACTS, { keyPath: 'id' });
        s.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.ATTACHMENTS)) {
        const s = db.createObjectStore(STORES.ATTACHMENTS, { keyPath: 'id' });
        s.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.MEMORY)) {
        db.createObjectStore(STORES.MEMORY, { keyPath: 'userId' });
      }
      if (!db.objectStoreNames.contains(STORES.USAGE)) {
        const s = db.createObjectStore(STORES.USAGE, { keyPath: 'id' });
        s.createIndex('by_user', 'userId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORES.KV)) {
        db.createObjectStore(STORES.KV, { keyPath: 'key' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('无法打开插件 IndexedDB'));
  });
  return dbPromise;
}

function idbReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB 操作失败'));
  });
}

function idbTxDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB 事务失败'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB 事务中止'));
  });
}

export async function getKv<T = unknown>(key: string): Promise<T | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORES.KV, 'readonly');
  const row = await idbReq<{ key: string; value: T } | undefined>(tx.objectStore(STORES.KV).get(key));
  return row?.value;
}

export async function setKv<T = unknown>(key: string, value: T): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORES.KV, 'readwrite');
  tx.objectStore(STORES.KV).put({ key, value });
  await idbTxDone(tx);
}

export interface StoredThreadMeta extends ThreadRecord {
  userId: string;
}

export async function listLocalThreads(userId: string): Promise<StoredThreadMeta[]> {
  const db = await openDb();
  const tx = db.transaction(STORES.THREADS, 'readonly');
  const rows = await idbReq<StoredThreadMeta[]>(tx.objectStore(STORES.THREADS).index('by_user').getAll(userId));
  return rows.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export async function getLocalThreadMeta(userId: string, threadId: string): Promise<StoredThreadMeta | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORES.THREADS, 'readonly');
  const row = await idbReq<StoredThreadMeta | undefined>(tx.objectStore(STORES.THREADS).get(threadId));
  return row && row.userId === userId ? row : undefined;
}

export async function saveLocalThreadMeta(meta: StoredThreadMeta): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORES.THREADS, 'readwrite');
  tx.objectStore(STORES.THREADS).put(meta);
  await idbTxDone(tx);
}

export async function getLocalThreadData(userId: string, threadId: string): Promise<StoredThreadData | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORES.THREAD_DATA, 'readonly');
  const row = await idbReq<StoredThreadData | undefined>(tx.objectStore(STORES.THREAD_DATA).get(threadId));
  return row && row.userId === userId ? row : undefined;
}

export async function saveLocalThreadData(data: StoredThreadData): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORES.THREAD_DATA, 'readwrite');
  tx.objectStore(STORES.THREAD_DATA).put(data);
  await idbTxDone(tx);
}

export async function deleteLocalThread(userId: string, threadId: string): Promise<void> {
  const existing = await getLocalThreadMeta(userId, threadId);
  if (!existing) return;
  const db = await openDb();
  const tx = db.transaction([STORES.THREADS, STORES.THREAD_DATA], 'readwrite');
  tx.objectStore(STORES.THREADS).delete(threadId);
  tx.objectStore(STORES.THREAD_DATA).delete(threadId);
  await idbTxDone(tx);
}

export async function saveArtifact(artifact: StoredArtifact): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORES.ARTIFACTS, 'readwrite');
  tx.objectStore(STORES.ARTIFACTS).put(artifact);
  await idbTxDone(tx);
}

export async function findArtifact(userId: string, opts: { id?: string; threadId?: string; virtualPath?: string }): Promise<StoredArtifact | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORES.ARTIFACTS, 'readonly');
  if (opts.id) {
    const direct = await idbReq<StoredArtifact | undefined>(tx.objectStore(STORES.ARTIFACTS).get(opts.id));
    if (direct && direct.userId === userId) return direct;
  }
  const all = await idbReq<StoredArtifact[]>(tx.objectStore(STORES.ARTIFACTS).index('by_user').getAll(userId));
  if (opts.virtualPath) {
    const clean = opts.virtualPath.replace(/^\/+/, '');
    const match = all.find(
      (a) =>
        (opts.threadId ? a.threadId === opts.threadId : true) &&
        (a.virtualPath === opts.virtualPath || a.virtualPath.replace(/^\/+/, '') === clean),
    );
    if (match) return match;
  }
  return undefined;
}

export async function listUserArtifacts(userId: string): Promise<StoredArtifact[]> {
  const db = await openDb();
  const tx = db.transaction(STORES.ARTIFACTS, 'readonly');
  return await idbReq<StoredArtifact[]>(tx.objectStore(STORES.ARTIFACTS).index('by_user').getAll(userId));
}

export async function saveChatAttachment(attachment: StoredAttachment): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORES.ATTACHMENTS, 'readwrite');
  tx.objectStore(STORES.ATTACHMENTS).put(attachment);
  await idbTxDone(tx);
}

export async function getChatAttachment(userId: string, id: string): Promise<StoredAttachment | undefined> {
  const db = await openDb();
  const tx = db.transaction(STORES.ATTACHMENTS, 'readonly');
  const row = await idbReq<StoredAttachment | undefined>(tx.objectStore(STORES.ATTACHMENTS).get(id));
  return row && row.userId === userId ? row : undefined;
}

export async function listChatAttachments(userId: string): Promise<StoredAttachment[]> {
  const db = await openDb();
  const tx = db.transaction(STORES.ATTACHMENTS, 'readonly');
  return await idbReq<StoredAttachment[]>(tx.objectStore(STORES.ATTACHMENTS).index('by_user').getAll(userId));
}

export async function getUserMemory(userId: string): Promise<string> {
  const db = await openDb();
  const tx = db.transaction(STORES.MEMORY, 'readonly');
  const row = await idbReq<StoredUserMemory | undefined>(tx.objectStore(STORES.MEMORY).get(userId));
  return row?.summary || '';
}

export async function setUserMemory(userId: string, summary: string): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORES.MEMORY, 'readwrite');
  tx.objectStore(STORES.MEMORY).put({ userId, summary, updatedAt: Date.now() });
  await idbTxDone(tx);
}

export async function appendUsageRecord(userId: string, record: UsageRecord & { userId?: string }): Promise<void> {
  const db = await openDb();
  const tx = db.transaction(STORES.USAGE, 'readwrite');
  tx.objectStore(STORES.USAGE).put({ ...record, userId });
  await idbTxDone(tx);
}

export async function listUsageRecords(userId: string): Promise<UsageRecord[]> {
  const db = await openDb();
  const tx = db.transaction(STORES.USAGE, 'readonly');
  const rows = await idbReq<Array<UsageRecord & { userId: string }>>(tx.objectStore(STORES.USAGE).index('by_user').getAll(userId));
  return rows.sort((a, b) => new Date(b.startedAt || 0).getTime() - new Date(a.startedAt || 0).getTime());
}
