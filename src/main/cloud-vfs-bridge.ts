import {
  createVfs,
  DIRECTORY,
  type FileInput,
  SYMLINK,
  TOMBSTONE,
  type VfsEntry,
  type VfsFile,
  type VfsPort,
} from '@chuqing/jsa-core';
import type { FileRecord, LibraryFolder, LibrarySnapshot, LibraryView, PDFStructure, User } from '../contracts/index.ts';
import { getPublicSettingsSnapshot } from './bridge-client.ts';
import { sharedThreadEventBus } from './event-bus.ts';
import { getKv, setKv } from './storage.ts';

export const WORKSPACE_ROOT = '/workspace';

const VIRTUAL_SKILL_DOCS: Record<string, string> = {
  '.agents/skills/read-and-analyze-materials/SKILL.md': `# Read And Analyze Materials (BYOK Browser Edition)
Use \`read_pdf\` (or \`read\`) to inspect PDFs, Office documents, markdown, code, and images under \`/workspace/library/...\`.
Files under \`/workspace/library/...\` are backed by the user's ReadOS cloud library and hydrated on demand on first read.
Always ground page numbers, quotes, and file citations from real tool outputs; emit clean citation links when referencing materials.`,
  '.agents/skills/configure-pdf-reading-structure/SKILL.md': `# Configure PDF Reading Structure
Use \`save_pdf_structure\` or \`exec_command\` with \`pdf info|outline|labels\` and \`km maps|show|map|node|answer\`.
All structure updates write through to the user's ReadOS cloud library (\`PUT /api/files/:id/structure\`), updating the live reader outline, page labels, and knowledge maps.`,
  '.agents/skills/render-scientific-visualizations/SKILL.md': `# Render Scientific Visualizations
For standard interactive UI cards, charts, quizzes, timelines, and structured widgets inside prose answers, use ReadOS Intelligent UI (DIL) Markdown syntax directly in your reply.
For standalone custom HTML5/Canvas/SVG interactive simulations, call \`save_visualization\` or output fenced \`visualize{...}\` with HTML saved in \`/workspace/artifacts/\`.`,
  '.agents/skills/latex-study-material-authoring/SKILL.md': `# LaTeX Study Material Authoring
When generating print-ready formulas, derivations, or TeX study notes, write clean .tex or .md files into \`/workspace/artifacts/\` or \`/workspace/library/\` via \`write\` / \`edit\`. Note: this browser runtime does not execute native \`pdflatex\`; inform the user if local PDF compilation is required.`,
  '.agents/skills/bilibili/SKILL.md': `# Bilibili / Web Resource Access
In the browser BYOK plugin, use \`web_search\` and \`web_fetch\` (or ask the user to attach subtitles/transcripts) to inspect public Bilibili/web pages; \`yt-dlp\` and \`ffmpeg\` binaries are not present inside browser sandbox.`,
};

export interface NativeFetchFn {
  (input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

let nativeFetchRef: NativeFetchFn = (...args) => window.fetch(...args);

export function setNativeFetch(fn: NativeFetchFn): void {
  nativeFetchRef = fn;
}

export function getNativeFetch(): NativeFetchFn {
  return nativeFetchRef;
}

export function normalizeSandboxPath(input: string, cwd = '/workspace'): string {
  const raw = String(input || '').replace(/\\/g, '/').trim();
  const baseParts = raw.startsWith('/')
    ? []
    : cwd
        .replace(/^\/+/, '')
        .split('/')
        .filter(Boolean);
  for (const part of raw.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      baseParts.pop();
    } else {
      baseParts.push(part);
    }
  }
  const abs = `/${baseParts.join('/')}`;
  if (abs === '/workspace' || abs === '/') return '';
  if (abs.startsWith('/workspace/')) return abs.slice('/workspace/'.length);
  return abs.replace(/^\/+/, '');
}

export function toGuestPath(relPath: string): string {
  const clean = relPath.replace(/^\/+/, '');
  return clean ? `/workspace/${clean}` : '/workspace';
}

function isEditableTextMime(mimeType: string, path: string): boolean {
  const lowerMime = (mimeType || '').toLowerCase();
  if (
    lowerMime.startsWith('text/') ||
    lowerMime.includes('json') ||
    lowerMime.includes('xml') ||
    lowerMime.includes('javascript') ||
    lowerMime.includes('typescript') ||
    lowerMime.includes('markdown')
  ) {
    return true;
  }
  return /\.(txt|md|markdown|json|csv|tsv|tex|bib|py|js|mjs|ts|tsx|jsx|html|htm|css|yaml|yml|toml|ini|log|sh|sql|xml|svg)$/i.test(
    path,
  );
}

function guessMimeFromPath(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.tex')) return 'application/x-tex';
  return 'text/plain';
}

function bytesToDataUrlSync(bytes: Uint8Array, mimeType: string): string {
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return `data:${mimeType || 'application/octet-stream'};base64,${btoa(chunks.join(''))}`;
}

export interface CloudCatalogIndex {
  userId: string;
  revision: number;
  folders: LibraryFolder[];
  files: FileRecord[];
  byRelPath: Map<string, FileRecord>;
  byFileId: Map<string, FileRecord>;
  folderByRelPath: Map<string, LibraryFolder>;
}

const catalogsByUser = new Map<string, CloudCatalogIndex>();
const vfsInstancesByUser = new Map<string, CloudLazyVfsPort>();
const hydrationInFlight = new Map<string, Promise<VfsFile | undefined>>();

export function getCloudRelPathForFile(file: FileRecord): string {
  const cleanRel = String(file.relativePath || '')
    .replace(/^\/+/, '')
    .replace(/^workspace\/library\/?/, '')
    .replace(/^library\/?/, '');
  if (cleanRel) return `library/${cleanRel}`;
  const sp = String(file.sandboxPath || '');
  if (sp.startsWith('/workspace/')) return sp.slice('/workspace/'.length);
  return `library/${file.name}`;
}

export function buildCloudCatalogIndex(userId: string, snapshot: Pick<LibraryView, 'revision' | 'folders' | 'files'>): CloudCatalogIndex {
  const byRelPath = new Map<string, FileRecord>();
  const byFileId = new Map<string, FileRecord>();
  const folderByRelPath = new Map<string, LibraryFolder>();

  for (const folder of snapshot.folders || []) {
    if (folder.system === 'conversations') continue;
    const rel = String(folder.relativePath || '').replace(/^\/+/, '');
    if (rel) {
      folderByRelPath.set(`library/${rel}`, folder);
    }
  }
  for (const file of snapshot.files || []) {
    const rel = getCloudRelPathForFile(file);
    byRelPath.set(rel, file);
    byFileId.set(file.id, file);
  }

  return {
    userId,
    revision: snapshot.revision ?? 0,
    folders: snapshot.folders || [],
    files: snapshot.files || [],
    byRelPath,
    byFileId,
    folderByRelPath,
  };
}

export function updateCloudCatalog(userId: string, snapshot: LibrarySnapshot | LibraryView): CloudCatalogIndex {
  const index = buildCloudCatalogIndex(userId, snapshot);
  catalogsByUser.set(userId, index);
  return index;
}

export function getCloudCatalog(userId: string): CloudCatalogIndex | undefined {
  return catalogsByUser.get(userId);
}

export async function refreshCloudCatalog(userId: string): Promise<CloudCatalogIndex> {
  const resp = await nativeFetchRef('/api/library', {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error(`同步云端资料库失败 HTTP ${resp.status}`);
  }
  const data = (await resp.json()) as LibraryView;
  return updateCloudCatalog(userId, data);
}

export async function getCloudPdfStructure(fileId: string): Promise<PDFStructure> {
  const resp = await nativeFetchRef(`/api/files/${encodeURIComponent(fileId)}/structure`, {
    credentials: 'same-origin',
    cache: 'no-store',
  });
  if (!resp.ok) {
    throw new Error(`读取云端 PDF 结构失败 HTTP ${resp.status}`);
  }
  return (await resp.json()) as PDFStructure;
}

export async function saveCloudPdfStructure(
  fileId: string,
  structure: Partial<Pick<PDFStructure, 'rules' | 'outline' | 'maps' | 'selectedMapId'>>,
  emitThreadId?: string,
): Promise<PDFStructure> {
  const resp = await nativeFetchRef(`/api/files/${encodeURIComponent(fileId)}/structure`, {
    method: 'PUT',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(structure),
  });
  if (!resp.ok) {
    const msg = await resp.text().catch(() => '');
    throw new Error(`保存云端 PDF 结构失败 HTTP ${resp.status}: ${msg.slice(0, 200)}`);
  }
  const updated = (await resp.json()) as PDFStructure;
  if (emitThreadId) {
    sharedThreadEventBus.emit(emitThreadId, 'reados/libraryChanged', { fileId, reason: 'structure_updated' });
  }
  return updated;
}

export class CloudLazyVfsPort {
  readonly userId: string;
  readonly base: VfsPort;
  private readonly hydratedRevisions = new Map<string, string>();
  private readonly activeThreadIds = new Set<string>();

  constructor(userId: string) {
    this.userId = userId;
    this.base = createVfs({
      namespace: `reados-byok-vfs-${userId}`,
      quotaBytes: 512 * 1024 * 1024,
      builtins: VIRTUAL_SKILL_DOCS,
      strictIndexedDb: true,
    });
  }

  attachThread(threadId: string): void {
    this.activeThreadIds.add(threadId);
  }

  detachThread(threadId: string): void {
    this.activeThreadIds.delete(threadId);
  }

  // Keep POSIX path normalization identical to createVfs so BashVfs checks pass cleanly
  normalizePath = (input: string): string => this.base.normalizePath(input);
  isBuiltinMemoryPath = (input: string): boolean => this.base.isBuiltinMemoryPath(normalizeSandboxPath(input));
  onFilesChanged = (listener: (files: VfsFile[]) => void): (() => void) => this.base.onFilesChanged(listener);
  getBackend = () => this.base.getBackend();
  bytesToDataUrl = (data: Uint8Array | ArrayBuffer, type?: string) => this.base.bytesToDataUrl(data, type);
  bytesToDataUrlAsync = (data: Uint8Array | ArrayBuffer, type?: string) => this.base.bytesToDataUrlAsync(data, type);
  dataUrlToBytes = (dataUrl: string) => this.base.dataUrlToBytes(dataUrl);
  descriptor = (file: VfsFile) => this.base.descriptor(file);
  syncBuiltins = () => this.base.syncBuiltins();
  totalSize = () => this.base.totalSize();

  lookupCloudFile(inputPath: string): FileRecord | undefined {
    const norm = normalizeSandboxPath(inputPath);
    const catalog = catalogsByUser.get(this.userId);
    return catalog?.byRelPath.get(norm);
  }

  lookupCloudFileById(fileId: string): FileRecord | undefined {
    const catalog = catalogsByUser.get(this.userId);
    return catalog?.byFileId.get(fileId);
  }

  private cloudEntryFromRecord(file: FileRecord): VfsEntry {
    const norm = getCloudRelPathForFile(file);
    const updatedAt = Date.parse(file.updatedAt) || Date.parse(file.createdAt) || Date.now();
    return {
      path: norm,
      size: file.size || 0,
      type: file.mimeType || guessMimeFromPath(norm),
      isBinary: !isEditableTextMime(file.mimeType, norm),
      updatedAt,
      storage: 'indexeddb',
      persisted: true,
      mtime: updatedAt,
    };
  }

  async ensureCloudHydrated(file: FileRecord): Promise<VfsFile | undefined> {
    const norm = getCloudRelPathForFile(file);
    const kvKey = `cloudRev:${this.userId}:${file.id}`;
    const memRev = this.hydratedRevisions.get(file.id) || (await getKv<string>(kvKey));
    if (memRev && memRev === file.contentRevision) {
      const cached = await this.base.readFile(norm);
      if (cached && cached.type !== TOMBSTONE) {
        this.hydratedRevisions.set(file.id, memRev);
        return cached;
      }
    }

    const inflightKey = `${file.id}:${file.contentRevision}`;
    const existing = hydrationInFlight.get(inflightKey);
    if (existing) return existing;

    const task = (async () => {
      const url = `/api/files/${encodeURIComponent(file.id)}/content?contentRevision=${encodeURIComponent(file.contentRevision)}`;
      const resp = await nativeFetchRef(url, { credentials: 'same-origin' });
      if (!resp.ok) {
        throw new Error(`按需拉取云端文件失败 (${file.name}): HTTP ${resp.status}`);
      }
      const mimeType = (resp.headers.get('content-type') || file.mimeType || guessMimeFromPath(norm)).split(';')[0].trim();
      const buffer = await resp.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      let stored: VfsFile;
      if (isEditableTextMime(mimeType, norm)) {
        const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        stored = (await this.base.writeFiles([{ path: norm, content: text, type: mimeType }]))[0];
      } else {
        stored = await this.base.writeBinary(norm, bytes, mimeType);
      }
      this.hydratedRevisions.set(file.id, file.contentRevision);
      await setKv(kvKey, file.contentRevision);
      return stored;
    })();

    hydrationInFlight.set(inflightKey, task);
    try {
      return await task;
    } finally {
      hydrationInFlight.delete(inflightKey);
    }
  }

  async readFile(path: string): Promise<VfsFile | undefined> {
    const norm = normalizeSandboxPath(path);
    const cloud = this.lookupCloudFile(norm);
    if (cloud) {
      return await this.ensureCloudHydrated(cloud);
    }
    return await this.base.readFile(norm);
  }

  async readText(path: string): Promise<string | undefined> {
    const file = await this.readFile(path);
    if (!file || file.type === TOMBSTONE) return undefined;
    if (!file.isBinary) return file.content;
    if (file.data) return new TextDecoder('utf-8', { fatal: false }).decode(new Uint8Array(file.data));
    return '';
  }

  async readBytes(path: string): Promise<Uint8Array | undefined> {
    const file = await this.readFile(path);
    if (!file || file.type === TOMBSTONE) return undefined;
    if (file.data) return new Uint8Array(file.data);
    return new TextEncoder().encode(file.content || '');
  }

  async readDataUrl(path: string): Promise<string | undefined> {
    const file = await this.readFile(path);
    if (!file || file.type === TOMBSTONE) return undefined;
    if (file.data) return bytesToDataUrlSync(new Uint8Array(file.data), file.type);
    return bytesToDataUrlSync(new TextEncoder().encode(file.content || ''), file.type);
  }

  async read(path: string) {
    const file = await this.readFile(path);
    if (!file || file.type === TOMBSTONE) return undefined;
    return {
      ...this.base.descriptor(file),
      name: file.name,
      ...(!file.isBinary ? { content: file.content, text: file.content } : { reader: 'read / read_pdf' }),
    };
  }

  async exists(path: string): Promise<boolean> {
    const norm = normalizeSandboxPath(path);
    if (this.lookupCloudFile(norm)) return true;
    const catalog = catalogsByUser.get(this.userId);
    if (catalog?.folderByRelPath.has(norm)) return true;
    return await this.base.exists(norm);
  }

  async stat(path: string): Promise<VfsEntry | undefined> {
    const norm = normalizeSandboxPath(path);
    const cloud = this.lookupCloudFile(norm);
    if (cloud) {
      return this.cloudEntryFromRecord(cloud);
    }
    return await this.base.stat(norm);
  }

  async listNodes(): Promise<VfsEntry[]> {
    const localNodes = await this.base.listNodes();
    const map = new Map<string, VfsEntry>();
    for (const node of localNodes) {
      map.set(node.path, node);
    }
    const catalog = catalogsByUser.get(this.userId);
    if (catalog) {
      // Ensure `library` directory node exists
      map.set('library', {
        path: 'library',
        size: 0,
        type: DIRECTORY,
        isBinary: false,
        updatedAt: Date.now(),
        storage: 'indexeddb',
        persisted: true,
      });
      for (const [folderRel, folder] of catalog.folderByRelPath.entries()) {
        const ts = Date.parse(folder.createdAt) || Date.now();
        if (!map.has(folderRel)) {
          map.set(folderRel, {
            path: folderRel,
            size: 0,
            type: DIRECTORY,
            isBinary: false,
            updatedAt: ts,
            storage: 'indexeddb',
            persisted: true,
          });
        }
      }
      for (const file of catalog.files) {
        const entry = this.cloudEntryFromRecord(file);
        map.set(entry.path, entry);
      }
    }
    return [...map.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  async listFiles(prefix = ''): Promise<VfsEntry[]> {
    const dir = normalizeSandboxPath(prefix);
    const nodes = await this.listNodes();
    return nodes.filter(
      (n) =>
        n.type !== DIRECTORY &&
        n.type !== SYMLINK &&
        (!prefix || prefix === '.' || prefix === '/' || n.path === dir || n.path.startsWith(`${dir}/`)),
    );
  }

  listEntries = (prefix = '') => this.listFiles(prefix);

  async list(dir = ''): Promise<string[]> {
    return (await this.listFiles(dir)).map((entry) => entry.path);
  }

  private async ensureCloudFolderPath(relFolderPath: string): Promise<string | null> {
    const clean = relFolderPath.replace(/^library\/?/, '').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!clean) return null;

    let catalog = catalogsByUser.get(this.userId) ?? (await refreshCloudCatalog(this.userId));
    const segments = clean.split('/').filter(Boolean);
    let currentRel = 'library';
    let parentId: string | null = null;

    for (const seg of segments) {
      currentRel = `${currentRel}/${seg}`;
      const found = catalog.folderByRelPath.get(currentRel);
      if (found) {
        parentId = found.id;
        continue;
      }
      const resp = await nativeFetchRef('/api/library/folders', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: seg,
          parentId,
          revision: catalog.revision,
        }),
      });
      if (!resp.ok) {
        // Refresh in case another turn created it
        catalog = await refreshCloudCatalog(this.userId);
        const retryFound = catalog.folderByRelPath.get(currentRel);
        if (!retryFound) {
          throw new Error(`创建云端文件夹 ${seg} 失败: HTTP ${resp.status}`);
        }
        parentId = retryFound.id;
        continue;
      }
      const snap = (await resp.json()) as LibrarySnapshot;
      catalog = updateCloudCatalog(this.userId, snap);
      const created = catalog.folderByRelPath.get(currentRel);
      parentId = created?.id ?? parentId;
    }

    return parentId;
  }

  private async syncFileWriteToCloud(file: VfsFile): Promise<void> {
    const settings = getPublicSettingsSnapshot();
    if (!settings.tools.cloudWriteBack) return;
    if (!file.path.startsWith('library/')) return;

    const existing = this.lookupCloudFile(file.path);
    const bytes = file.data ? new Uint8Array(file.data) : new TextEncoder().encode(file.content || '');
    const mimeType = file.type && file.type !== TOMBSTONE ? file.type : guessMimeFromPath(file.path);

    if (existing && !file.isBinary && isEditableTextMime(existing.mimeType, file.path)) {
      const text = file.content ?? new TextDecoder().decode(bytes);
      const putResp = await nativeFetchRef(`/api/files/${encodeURIComponent(existing.id)}/text`, {
        method: 'PUT',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          contentRevision: existing.contentRevision,
          encoding: 'utf-8',
        }),
      });
      if (putResp.ok) {
        const updated = (await putResp.json()) as { file?: FileRecord };
        if (updated?.file) {
          this.hydratedRevisions.set(updated.file.id, updated.file.contentRevision);
          await setKv(`cloudRev:${this.userId}:${updated.file.id}`, updated.file.contentRevision);
        }
        await refreshCloudCatalog(this.userId).catch(() => undefined);
        this.emitLibraryChanged(existing.id);
        return;
      }
      // If TEXT_CONFLICT, refresh and retry once with latest revision
      if (putResp.status === 409) {
        const refreshed = await refreshCloudCatalog(this.userId);
        const latest = refreshed.byFileId.get(existing.id);
        if (latest) {
          const retryResp = await nativeFetchRef(`/api/files/${encodeURIComponent(latest.id)}/text`, {
            method: 'PUT',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text,
              contentRevision: latest.contentRevision,
              encoding: 'utf-8',
            }),
          });
          if (retryResp.ok) {
            await refreshCloudCatalog(this.userId).catch(() => undefined);
            this.emitLibraryChanged(latest.id);
            return;
          }
        }
      }
      throw new Error(`同步文本到 ReadOS 云端失败 HTTP ${putResp.status}`);
    }

    // New file or binary overwrite under library/: ensure folders, upload via POST /api/files
    const slashIdx = file.path.lastIndexOf('/');
    const dirRel = slashIdx > 'library/'.length ? file.path.slice(0, slashIdx) : 'library';
    const filename = slashIdx >= 0 ? file.path.slice(slashIdx + 1) : file.name;
    const parentId = await this.ensureCloudFolderPath(dirRel);
    if (existing) {
      await nativeFetchRef(`/api/files/${encodeURIComponent(existing.id)}`, {
        method: 'DELETE',
        credentials: 'same-origin',
      }).catch(() => undefined);
    }

    const blob = new Blob([bytes], { type: mimeType });
    const form = new FormData();
    form.append('file', blob, filename);
    if (parentId) form.append('parentId', parentId);

    const uploadResp = await nativeFetchRef('/api/files', {
      method: 'POST',
      credentials: 'same-origin',
      body: form,
    });
    if (!uploadResp.ok) {
      throw new Error(`上传文件到 ReadOS 云端失败 (${filename}): HTTP ${uploadResp.status}`);
    }
    const uploaded = (await uploadResp.json()) as { file?: FileRecord };
    if (uploaded?.file) {
      this.hydratedRevisions.set(uploaded.file.id, uploaded.file.contentRevision);
      await setKv(`cloudRev:${this.userId}:${uploaded.file.id}`, uploaded.file.contentRevision);
    }
    await refreshCloudCatalog(this.userId).catch(() => undefined);
    this.emitLibraryChanged(uploaded?.file?.id);
  }

  private emitLibraryChanged(fileId?: string): void {
    for (const threadId of this.activeThreadIds) {
      sharedThreadEventBus.emit(threadId, 'reados/libraryChanged', { fileId });
    }
  }

  async writeFiles(inputs: FileInput[], signal?: AbortSignal): Promise<VfsFile[]> {
    const normalizedInputs = inputs.map((item) => ({
      ...item,
      path: normalizeSandboxPath(item.path),
    }));
    const written = await this.base.writeFiles(normalizedInputs, signal);
    for (const file of written) {
      if (file.type !== TOMBSTONE && file.type !== DIRECTORY && file.path.startsWith('library/')) {
        await this.syncFileWriteToCloud(file);
      }
    }
    return written;
  }

  async writeFile(path: string, content: string): Promise<VfsFile> {
    const norm = normalizeSandboxPath(path);
    const written = await this.base.writeFile(norm, content);
    if (written.path.startsWith('library/')) {
      await this.syncFileWriteToCloud(written);
    }
    return written;
  }

  write = (path: string, content: string) => this.writeFile(path, content);

  async writeBinary(
    path: string,
    data: Uint8Array | ArrayBuffer,
    type = 'application/octet-stream',
    options?: { sourceUrl?: string; charset?: string; signal?: AbortSignal },
  ): Promise<VfsFile> {
    const norm = normalizeSandboxPath(path);
    const written = await this.base.writeBinary(norm, data, type, options);
    if (written.path.startsWith('library/')) {
      await this.syncFileWriteToCloud(written);
    }
    return written;
  }

  async appendFile(path: string, content: string): Promise<VfsFile> {
    const norm = normalizeSandboxPath(path);
    // Ensure cloud file is hydrated locally first before appending
    const cloud = this.lookupCloudFile(norm);
    if (cloud) await this.ensureCloudHydrated(cloud);
    const written = await this.base.appendFile(norm, content);
    if (written.path.startsWith('library/')) {
      await this.syncFileWriteToCloud(written);
    }
    return written;
  }

  append = (path: string, content: string) => this.appendFile(path, content);

  patchMeta = (path: string, patch: { mode?: number; mtime?: number }, signal?: AbortSignal) =>
    this.base.patchMeta(normalizeSandboxPath(path), patch, signal);

  createExclusive = (path: string, options: { mode: number; directory?: boolean }, signal?: AbortSignal) =>
    this.base.createExclusive(normalizeSandboxPath(path), options, signal);

  deleteFile = async (path: string): Promise<boolean> => {
    const norm = normalizeSandboxPath(path);
    // Safe default: only delete local cache tombstone, never destroy real user cloud files on shell rm.
    return await this.base.deleteFile(norm);
  };

  delete = (path: string) => this.deleteFile(path);

  clearDirectory = (prefix: string) => this.base.clearDirectory(normalizeSandboxPath(prefix));
  clearAll = () => this.base.clearAll();
  dispose = () => this.base.dispose();
}

export function getOrCreateCloudVfs(user: User): CloudLazyVfsPort {
  let instance = vfsInstancesByUser.get(user.id);
  if (!instance) {
    instance = new CloudLazyVfsPort(user.id);
    vfsInstancesByUser.set(user.id, instance);
  }
  return instance;
}
