import {
  FS_DEFAULT_OWNER,
  FsError,
  type Fs,
  type FsAttr,
  type FsDirEntry,
  type FsFile,
  type FsOpenFlags,
  type FsSetAttr,
  type FsStatFs,
} from 'unkernel/web';
import type { KernelVfsLike } from '../shared/runtime-host-contract.ts';

const TOMBSTONE = 'application/x-vfs-tombstone';
const DIRECTORY = 'application/x-vfs-directory';
const SYMLINK = 'application/x-vfs-symlink';
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const BLOCK_SIZE = 4096;

function isTextType(mimeType: string): boolean {
  const m = (mimeType || '').toLowerCase();
  return (
    m.startsWith('text/') ||
    m.includes('json') ||
    m.includes('xml') ||
    m.includes('javascript') ||
    m.includes('typescript') ||
    m.includes('markdown')
  );
}

function mimeFor(path: string): string {
  const lower = path.toLowerCase();
  if (lower.endsWith('.md') || lower.endsWith('.markdown')) return 'text/markdown';
  if (lower.endsWith('.json')) return 'application/json';
  if (lower.endsWith('.html') || lower.endsWith('.htm')) return 'text/html';
  if (lower.endsWith('.svg')) return 'image/svg+xml';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.csv')) return 'text/csv';
  if (lower.endsWith('.tex')) return 'application/x-tex';
  return 'text/plain';
}

interface IndexedNode {
  path: string;
  type: 'dir' | 'file' | 'symlink';
  size: number;
  mode: number;
  mtimeMs: number;
  version: number;
  target?: string;
}

interface VfsEntryLike {
  path: string;
  size: number;
  type: string;
  isBinary: boolean;
  updatedAt: number;
  mode?: number;
  mtime?: number;
  target?: string;
}

function normalizeRel(raw: string): string {
  const parts: string[] = [];
  for (const seg of String(raw || '').replace(/\\/g, '/').split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return parts.join('/');
}

function parentRel(rel: string): string {
  const idx = rel.lastIndexOf('/');
  return idx < 0 ? '' : rel.slice(0, idx);
}

function baseName(rel: string): string {
  const idx = rel.lastIndexOf('/');
  return idx < 0 ? rel : rel.slice(idx + 1);
}

function toFsError(err: unknown, fallbackPath: string): FsError {
  if (err instanceof FsError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  if (/QuotaExceededError|配额|容量/i.test(msg)) return new FsError('ENOSPC', msg);
  if (/EROFS/i.test(msg)) return new FsError('EROFS', msg);
  if (/EEXIST/i.test(msg)) return new FsError('EEXIST', msg);
  if (/ENOENT|不存在/i.test(msg)) return new FsError('ENOENT', `${fallbackPath}: ${msg}`);
  return new FsError('EIO', msg);
}

function encodeVfsFileInput(
  relPath: string,
  bytes: Uint8Array,
  opts: { mode?: number; mtime?: number; existingType?: string },
): Record<string, unknown> {
  const rawType = opts.existingType && opts.existingType !== DIRECTORY && opts.existingType !== SYMLINK
    ? opts.existingType
    : mimeFor(relPath);
  let textContent: string | undefined;
  if (
    bytes.byteLength <= MAX_TEXT_BYTES &&
    (isTextType(rawType) || rawType === 'application/octet-stream') &&
    !bytes.includes(0)
  ) {
    try {
      textContent = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch {
      textContent = undefined;
    }
  }
  const type = textContent !== undefined && rawType === 'application/octet-stream' ? 'text/plain' : rawType;
  return {
    path: relPath,
    type,
    ...(textContent !== undefined ? { content: textContent } : { data: bytes.slice() }),
    ...(opts.mode !== undefined ? { mode: opts.mode } : {}),
    ...(opts.mtime !== undefined ? { mtime: opts.mtime } : {}),
  };
}

class Vfs9pOpenFile implements FsFile {
  relPath: string;
  removed = false;
  private buf: Uint8Array | null = null;
  private dirty = false;
  private mode: number;
  private mtimeMs: number;
  private existingType: string | undefined;

  constructor(
    private readonly host: Vfs9pFs,
    relPath: string,
    private readonly flags: FsOpenFlags,
    initial: { mode: number; mtimeMs: number; size: number; existingType?: string; freshEmpty?: boolean },
  ) {
    this.relPath = relPath;
    this.mode = initial.mode;
    this.mtimeMs = initial.mtimeMs;
    this.existingType = initial.existingType;
    if (initial.freshEmpty || (flags.truncate && flags.write)) {
      this.buf = new Uint8Array(0);
      this.dirty = Boolean(flags.write);
    }
  }

  get currentSize(): number | null {
    return this.buf ? this.buf.byteLength : null;
  }

  private async ensureLoaded(): Promise<Uint8Array> {
    if (this.buf) return this.buf;
    try {
      this.buf = (await this.host.vfs.readBytes(this.relPath)) || new Uint8Array(0);
    } catch {
      this.buf = new Uint8Array(0);
    }
    return this.buf;
  }

  async read(offset: number, length: number): Promise<Uint8Array> {
    if (!this.flags.read && !this.flags.write) {
      throw new FsError('EACCES', `${this.relPath}: not open for reading`);
    }
    const buf = await this.ensureLoaded();
    if (offset >= buf.byteLength || length <= 0) return new Uint8Array(0);
    return buf.slice(offset, Math.min(buf.byteLength, offset + length));
  }

  async write(offset: number, data: Uint8Array): Promise<number> {
    if (!this.flags.write) {
      throw new FsError('EACCES', `${this.relPath}: not open for writing`);
    }
    const prev = await this.ensureLoaded();
    const pos = this.flags.append ? prev.byteLength : Math.max(0, offset);
    const end = pos + data.byteLength;
    let target = prev;
    if (end > prev.byteLength) {
      target = new Uint8Array(end);
      target.set(prev, 0);
    }
    target.set(data, pos);
    this.buf = target;
    this.dirty = true;
    this.mtimeMs = Date.now();
    return data.byteLength;
  }

  async getattr(): Promise<FsAttr> {
    const size = this.buf ? this.buf.byteLength : await this.host.getFileSize(this.relPath);
    return {
      type: 'file',
      mode: this.mode,
      size,
      uid: FS_DEFAULT_OWNER,
      gid: FS_DEFAULT_OWNER,
      mtimeMs: this.mtimeMs,
      atimeMs: this.mtimeMs,
      ctimeMs: this.mtimeMs,
      version: 0,
    };
  }

  async setattr(attr: FsSetAttr): Promise<void> {
    if (attr.mode !== undefined) {
      this.mode = attr.mode & 0o7777;
      this.dirty = true;
    }
    if (attr.mtimeMs !== undefined) {
      this.mtimeMs = attr.mtimeMs;
      this.dirty = true;
    }
    if (attr.size !== undefined) {
      const prev = await this.ensureLoaded();
      const nextSize = Math.max(0, Math.floor(attr.size));
      if (nextSize !== prev.byteLength) {
        const resized = new Uint8Array(nextSize);
        resized.set(prev.subarray(0, Math.min(prev.byteLength, nextSize)), 0);
        this.buf = resized;
        this.dirty = true;
      }
    }
    if (this.dirty) {
      await this.fsync();
    }
  }

  async fsync(): Promise<void> {
    if (!this.dirty || this.removed || !this.buf) return;
    try {
      const input = encodeVfsFileInput(this.relPath, this.buf, {
        mode: this.mode,
        mtime: this.mtimeMs,
        existingType: this.existingType,
      });
      await this.host.vfs.writeFiles([input]);
      this.dirty = false;
    } catch (err) {
      throw toFsError(err, this.relPath);
    }
  }

  async close(): Promise<void> {
    try {
      await this.fsync();
    } finally {
      this.host.untrackHandle(this);
    }
  }
}

export class Vfs9pFs implements Fs {
  private readonly ensureDirs: readonly string[];
  private readonly quotaBytes: number;
  private rows = new Map<string, VfsEntryLike>();
  private nodes = new Map<string, IndexedNode>();
  private childrenByDir = new Map<string, Set<string>>();
  private openHandles = new Set<Vfs9pOpenFile>();
  private hydrated = false;
  private hydratePromise: Promise<void> | null = null;
  private unsub: (() => void) | null = null;

  constructor(
    readonly vfs: KernelVfsLike,
    options: { ensureDirs?: readonly string[]; quotaBytes?: number } = {},
  ) {
    this.ensureDirs = options.ensureDirs ?? ['library', 'artifacts', 'attachments'];
    this.quotaBytes = options.quotaBytes ?? 512 * 1024 * 1024;
    this.unsub = this.vfs.onFilesChanged((files) => {
      for (const file of files) {
        const rel = normalizeRel(String(file.path || ''));
        if (!rel) continue;
        if (file.type === TOMBSTONE) {
          this.rows.delete(rel);
        } else {
          this.rows.set(rel, this.vfs.descriptor(file));
        }
      }
      this.rebuildIndex();
    });
    this.rebuildIndex();
  }

  async ready(): Promise<void> {
    if (this.hydrated) return;
    if (this.hydratePromise) return this.hydratePromise;
    this.hydratePromise = (async () => {
      const list = await this.vfs.listNodes();
      this.rows.clear();
      for (const entry of list) {
        const rel = normalizeRel(entry.path);
        if (rel) this.rows.set(rel, entry);
      }
      this.rebuildIndex();
      this.hydrated = true;
    })().finally(() => {
      this.hydratePromise = null;
    });
    return this.hydratePromise;
  }

  private rebuildIndex(): void {
    const next = new Map<string, IndexedNode>();
    const childrenByDir = new Map<string, Set<string>>();
    const now = Date.now();

    const linkChild = (rel: string) => {
      if (!rel) return;
      const p = parentRel(rel);
      let set = childrenByDir.get(p);
      if (!set) {
        set = new Set<string>();
        childrenByDir.set(p, set);
      }
      set.add(baseName(rel));
    };

    const ensureDir = (rel: string, mtimeMs = now, mode = 0o755) => {
      let cur = rel;
      while (true) {
        if (!next.has(cur)) {
          next.set(cur, { path: cur, type: 'dir', size: 0, mode, mtimeMs, version: 0 });
          linkChild(cur);
        }
        if (!cur) break;
        cur = parentRel(cur);
      }
    };

    ensureDir('', now);
    for (const d of this.ensureDirs) {
      const clean = normalizeRel(d);
      if (clean) ensureDir(clean, now);
    }
    for (const [rel, entry] of this.rows) {
      const p = parentRel(rel);
      if (p) ensureDir(p, entry.mtime ?? entry.updatedAt);
      const isDir = entry.type === DIRECTORY;
      const isLink = entry.type === SYMLINK;
      next.set(rel, {
        path: rel,
        type: isDir ? 'dir' : isLink ? 'symlink' : 'file',
        size: isDir ? 0 : isLink ? (entry.target?.length ?? 0) : entry.size,
        mode: entry.mode ?? (isDir ? 0o755 : isLink ? 0o777 : 0o644),
        mtimeMs: entry.mtime ?? entry.updatedAt ?? now,
        version: entry.updatedAt || 0,
        ...(isLink ? { target: entry.target || '' } : {}),
      });
      linkChild(rel);
    }
    this.nodes = next;
    this.childrenByDir = childrenByDir;
  }

  private findOpenHandle(rel: string): Vfs9pOpenFile | undefined {
    for (const h of this.openHandles) {
      if (!h.removed && h.relPath === rel) return h;
    }
    return undefined;
  }

  untrackHandle(handle: Vfs9pOpenFile): void {
    this.openHandles.delete(handle);
  }

  async getFileSize(rel: string): Promise<number> {
    await this.ready();
    return this.nodes.get(rel)?.size ?? 0;
  }

  async getattr(path: string): Promise<FsAttr> {
    await this.ready();
    const rel = normalizeRel(path);
    const node = this.nodes.get(rel);
    if (!node) throw new FsError('ENOENT', path);
    const open = node.type === 'file' ? this.findOpenHandle(rel) : undefined;
    const size = open?.currentSize !== null && open?.currentSize !== undefined ? open.currentSize : node.size;
    return {
      type: node.type,
      mode: node.mode,
      size,
      uid: FS_DEFAULT_OWNER,
      gid: FS_DEFAULT_OWNER,
      mtimeMs: node.mtimeMs,
      atimeMs: node.mtimeMs,
      ctimeMs: node.mtimeMs,
      version: 0,
    };
  }

  async readdir(path: string): Promise<FsDirEntry[]> {
    await this.ready();
    const rel = normalizeRel(path);
    const node = this.nodes.get(rel);
    if (!node) throw new FsError('ENOENT', path);
    if (node.type !== 'dir') throw new FsError('ENOTDIR', path);

    const names = this.childrenByDir.get(rel);
    if (!names || names.size === 0) return [];
    const prefix = rel ? `${rel}/` : '';
    const out: FsDirEntry[] = [];
    for (const name of names) {
      const child = this.nodes.get(prefix + name);
      if (child) out.push({ name, type: child.type });
    }
    out.sort((a, b) => a.name.localeCompare(b.name));
    return out;
  }

  async open(path: string, flags: FsOpenFlags): Promise<FsFile> {
    await this.ready();
    const rel = normalizeRel(path);
    if (!rel) throw new FsError('EISDIR', path);
    const node = this.nodes.get(rel);
    if (!node) throw new FsError('ENOENT', path);
    if (node.type === 'dir') throw new FsError('EISDIR', path);
    const entry = this.rows.get(rel);
    const handle = new Vfs9pOpenFile(this, rel, flags, {
      mode: node.mode,
      mtimeMs: node.mtimeMs,
      size: node.size,
      existingType: entry?.type,
    });
    this.openHandles.add(handle);
    if (flags.truncate && flags.write) {
      await handle.fsync();
    }
    return handle;
  }

  async create(path: string, mode: number): Promise<FsFile> {
    await this.ready();
    const rel = normalizeRel(path);
    if (!rel) throw new FsError('EINVAL', path);
    if (this.nodes.has(rel)) throw new FsError('EEXIST', path);
    const parent = this.nodes.get(parentRel(rel));
    if (!parent) throw new FsError('ENOENT', path);
    if (parent.type !== 'dir') throw new FsError('ENOTDIR', path);

    const perm = (mode & 0o7777) || 0o644;
    const now = Date.now();
    try {
      await this.vfs.writeFiles([encodeVfsFileInput(rel, new Uint8Array(0), { mode: perm, mtime: now })]);
    } catch (err) {
      throw toFsError(err, path);
    }
    const handle = new Vfs9pOpenFile(
      this,
      rel,
      { read: true, write: true, truncate: false, append: false },
      { mode: perm, mtimeMs: now, size: 0, freshEmpty: true },
    );
    this.openHandles.add(handle);
    return handle;
  }

  async mkdir(path: string, mode: number): Promise<void> {
    await this.ready();
    const rel = normalizeRel(path);
    if (!rel) throw new FsError('EEXIST', path);
    if (this.nodes.has(rel)) throw new FsError('EEXIST', path);
    const parent = this.nodes.get(parentRel(rel));
    if (!parent) throw new FsError('ENOENT', path);
    if (parent.type !== 'dir') throw new FsError('ENOTDIR', path);

    const perm = (mode & 0o7777) || 0o755;
    try {
      await this.vfs.writeFiles([{ path: rel, content: '', type: DIRECTORY, mode: perm, mtime: Date.now() }]);
    } catch (err) {
      throw toFsError(err, path);
    }
  }

  async symlink(path: string, target: string): Promise<void> {
    await this.ready();
    const rel = normalizeRel(path);
    if (!rel) throw new FsError('EINVAL', path);
    if (this.nodes.has(rel)) throw new FsError('EEXIST', path);
    const parent = this.nodes.get(parentRel(rel));
    if (!parent) throw new FsError('ENOENT', path);
    if (parent.type !== 'dir') throw new FsError('ENOTDIR', path);

    try {
      await this.vfs.writeFiles([{ path: rel, content: '', type: SYMLINK, target, mode: 0o777, mtime: Date.now() }]);
    } catch (err) {
      throw toFsError(err, path);
    }
  }

  async readlink(path: string): Promise<string> {
    await this.ready();
    const rel = normalizeRel(path);
    const node = this.nodes.get(rel);
    if (!node) throw new FsError('ENOENT', path);
    if (node.type !== 'symlink') throw new FsError('EINVAL', path);
    return node.target || '';
  }

  async remove(path: string, dir: boolean): Promise<void> {
    await this.ready();
    const rel = normalizeRel(path);
    if (!rel) throw new FsError('EPERM', path);
    const node = this.nodes.get(rel);
    if (!node) throw new FsError('ENOENT', path);
    if (dir && node.type !== 'dir') throw new FsError('ENOTDIR', path);
    if (!dir && node.type === 'dir') throw new FsError('EISDIR', path);

    if (dir) {
      const children = this.childrenByDir.get(rel);
      if (children && children.size > 0) throw new FsError('ENOTEMPTY', path);
      if (this.ensureDirs.map(normalizeRel).includes(rel)) {
        throw new FsError('EPERM', `${path}: protected workspace directory`);
      }
    }

    for (const h of this.openHandles) {
      if (h.relPath === rel) h.removed = true;
    }

    try {
      await this.vfs.writeFiles([{ path: rel, content: '', type: TOMBSTONE }]);
    } catch (err) {
      throw toFsError(err, path);
    }
  }

  async rename(from: string, to: string): Promise<void> {
    await this.ready();
    const src = normalizeRel(from);
    const dst = normalizeRel(to);
    if (!src || !dst) throw new FsError('EINVAL', from);
    if (src === dst) return;
    const srcNode = this.nodes.get(src);
    if (!srcNode) throw new FsError('ENOENT', from);
    if (dst.startsWith(`${src}/`)) throw new FsError('EINVAL', to);

    const dstParent = this.nodes.get(parentRel(dst));
    if (!dstParent) throw new FsError('ENOENT', to);
    if (dstParent.type !== 'dir') throw new FsError('ENOTDIR', to);

    const existing = this.nodes.get(dst);
    if (existing) {
      if (existing.type === 'dir' && srcNode.type !== 'dir') throw new FsError('EISDIR', to);
      if (existing.type !== 'dir' && srcNode.type === 'dir') throw new FsError('ENOTDIR', to);
      if (existing.type === 'dir') {
        const children = this.childrenByDir.get(dst);
        if (children && children.size > 0) throw new FsError('ENOTEMPTY', to);
      }
    }

    for (const h of this.openHandles) {
      if (!h.removed && (h.relPath === src || h.relPath.startsWith(`${src}/`))) {
        await h.fsync();
      }
    }

    const prefix = `${src}/`;
    const affected = [...this.rows.keys()].filter((k) => k === src || k.startsWith(prefix));
    if (affected.length === 0 && srcNode.type === 'dir') affected.push(src);

    const inputs: Array<Record<string, unknown>> = [];
    for (const oldRel of affected) {
      const nextRel = dst + oldRel.slice(src.length);
      const row = this.rows.get(oldRel);
      if (!row || row.type === DIRECTORY) {
        inputs.push({ path: nextRel, content: '', type: DIRECTORY, mode: row?.mode ?? 0o755, mtime: Date.now() });
      } else if (row.type === SYMLINK) {
        inputs.push({ path: nextRel, content: '', type: SYMLINK, target: row.target, mode: row.mode ?? 0o777, mtime: Date.now() });
      } else {
        const file = await this.vfs.readFile(oldRel);
        if (!file) throw new FsError('ENOENT', oldRel);
        inputs.push({
          ...file,
          path: nextRel,
          ...(file.isBinary ? { data: await this.vfs.readBytes(oldRel) } : {}),
        });
      }
    }
    for (const oldRel of affected) {
      inputs.push({ path: oldRel, content: '', type: TOMBSTONE });
    }

    try {
      await this.vfs.writeFiles(inputs);
    } catch (err) {
      throw toFsError(err, to);
    }

    for (const h of this.openHandles) {
      if (!h.removed && (h.relPath === src || h.relPath.startsWith(`${src}/`))) {
        h.relPath = dst + h.relPath.slice(src.length);
      }
    }
  }

  async setattr(path: string, attr: FsSetAttr): Promise<void> {
    await this.ready();
    const rel = normalizeRel(path);
    if (!rel) return;
    const node = this.nodes.get(rel);
    if (!node) throw new FsError('ENOENT', path);

    const open = this.findOpenHandle(rel);
    if (open) {
      await open.setattr(attr);
      return;
    }

    try {
      if (node.type === 'dir') {
        await this.vfs.writeFiles([{
          path: rel,
          content: '',
          type: DIRECTORY,
          mode: attr.mode !== undefined ? attr.mode & 0o7777 : node.mode,
          mtime: attr.mtimeMs ?? node.mtimeMs,
        }]);
        return;
      }
      if (node.type === 'symlink') return;

      const file = await this.vfs.readFile(rel);
      if (!file) throw new FsError('ENOENT', path);
      let bytes = (await this.vfs.readBytes(rel)) || new Uint8Array(0);
      if (attr.size !== undefined) {
        const nextSize = Math.max(0, Math.floor(attr.size));
        if (nextSize !== bytes.byteLength) {
          const resized = new Uint8Array(nextSize);
          resized.set(bytes.subarray(0, Math.min(bytes.byteLength, nextSize)), 0);
          bytes = resized;
        }
      }
      await this.vfs.writeFiles([
        encodeVfsFileInput(rel, bytes, {
          mode: attr.mode !== undefined ? attr.mode & 0o7777 : file.mode,
          mtime: attr.mtimeMs ?? file.mtime ?? Date.now(),
          existingType: file.type,
        }),
      ]);
    } catch (err) {
      throw toFsError(err, path);
    }
  }

  async statfs(): Promise<FsStatFs> {
    await this.ready();
    const used = await this.vfs.totalSize();
    const blocks = Math.max(1, Math.floor(this.quotaBytes / BLOCK_SIZE));
    const usedBlocks = Math.ceil(used / BLOCK_SIZE);
    const bfree = Math.max(0, blocks - usedBlocks);
    return {
      bsize: BLOCK_SIZE,
      blocks,
      bfree,
      bavail: bfree,
      files: 100_000,
      ffree: Math.max(0, 100_000 - this.rows.size),
      namelen: 255,
    };
  }

  async close(): Promise<void> {
    for (const h of [...this.openHandles]) {
      try {
        await h.fsync();
      } catch {
        // ignore
      }
    }
    this.openHandles.clear();
  }

  dispose(): void {
    this.unsub?.();
    this.unsub = null;
    this.openHandles.clear();
  }
}
