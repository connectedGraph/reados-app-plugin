import { checkSupport, createKernel } from 'unkernel/web';
import type { LoadedKernelRuntimeApi } from '../shared/runtime-host-contract.ts';
import { Vfs9pFs } from './vfs-9p-fs.ts';

const WORKSPACE_MOUNT = '/workspace';
const OUTPUT_LIMIT = 8192;

function truncateOutput(text: string): { text: string; bytes: number; truncated: boolean } {
  const bytes = new TextEncoder().encode(text);
  if (bytes.length <= OUTPUT_LIMIT) {
    return { text, bytes: bytes.length, truncated: false };
  }
  const head = new TextDecoder().decode(bytes.slice(0, 6144));
  const tail = new TextDecoder().decode(bytes.slice(-2048));
  return {
    text: `${head}\n…（输出超过 8 KiB 已截断）…\n${tail}`,
    bytes: bytes.length,
    truncated: true,
  };
}

function normalizeGuestCwd(cwd?: string): string {
  if (!cwd || cwd === '/' || cwd === '.') return WORKSPACE_MOUNT;
  if (cwd === WORKSPACE_MOUNT || cwd.startsWith(`${WORKSPACE_MOUNT}/`)) return cwd;
  return `${WORKSPACE_MOUNT}/${cwd.replace(/^\/+/, '')}`;
}

const kernelApi: LoadedKernelRuntimeApi = {
  async probeSupport() {
    const report = await checkSupport();
    return {
      ...report,
      crossOriginIsolated: Boolean((globalThis as { crossOriginIsolated?: boolean }).crossOriginIsolated),
    };
  },

  async createKernelSession(options) {
    const vfs9p = new Vfs9pFs(options.vfs, {
      ensureDirs: ['library', 'artifacts', 'attachments'],
      quotaBytes: 512 * 1024 * 1024,
    });
    options.onProgress({ stage: 'mounting-vfs', detail: '建立 /workspace 9p 索引树...' });
    await vfs9p.ready();

    const decoder = new TextDecoder();
    const vm = await createKernel({
      kernel: options.wasmBytes,
      memoryMiB: 256,
      jit: true,
      worker: true,
      shared: false,
      compileInWorker: true,
      vsock: true,
      mounts: {
        [WORKSPACE_MOUNT]: { fs: vfs9p },
      },
      commands: {
        'reados-info': () =>
          `${JSON.stringify(
            {
              mode: 'reados-byok-browser-plugin',
              runtime: 'kernel (unkernel Linux Wasm)',
              vfsBackend: options.vfs.getBackend(),
              workspaceRoot: WORKSPACE_MOUNT,
              ...options.getWorkspaceInfo(),
            },
            null,
            2,
          )}\n`,
      },
      onProgress: (p) => {
        options.onProgress({
          stage: p.stage,
          loaded: 'loaded' in p ? Number((p as { loaded?: number }).loaded) : undefined,
          total: 'total' in p ? Number((p as { total?: number }).total) : undefined,
        });
      },
      onOutput: (bytes) => {
        if (options.onLog) options.onLog(decoder.decode(bytes, { stream: true }));
      },
      log: (msg) => {
        options.onLog?.(msg);
      },
      signal: options.signal,
    });

    return {
      transport: vm.transport,
      memoryMiB: vm.memoryMiB,
      async exec(command, execOptions = {}) {
        const started = performance.now();
        const timeout = Math.min(90_000, Math.max(500, Number(execOptions.timeout_ms) || 35_000));
        const guestCwd = normalizeGuestCwd(execOptions.cwd);
        const controller = new AbortController();
        const signal = execOptions.signal
          ? AbortSignal.any([execOptions.signal, controller.signal])
          : controller.signal;
        const timer = setTimeout(() => controller.abort(new DOMException('Linux 命令执行超时', 'TimeoutError')), timeout);

        try {
          const res = await vm.exec('/bin/sh', ['-lc', command], {
            cwd: guestCwd,
            signal,
            env: {
              PATH: '/run/kw/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin',
              READOS_WORKSPACE: WORKSPACE_MOUNT,
              LANG: 'C.UTF-8',
            },
          });
          const out = truncateOutput(res.stdout || '');
          const err = truncateOutput(res.stderr || '');
          const exitCode = res.exitCode ?? (res.signal ? 128 + res.signal : 1);
          return {
            ok: exitCode === 0,
            stdout: out.text,
            stderr: err.text,
            exitCode,
            durationMs: Math.round(performance.now() - started),
            truncated: out.truncated || err.truncated,
          };
        } finally {
          clearTimeout(timer);
        }
      },
      dispose() {
        void vm.stop({ code: 0, reason: 'disposed' }).catch(() => undefined);
        vfs9p.dispose();
      },
    };
  },
};

(globalThis as unknown as Record<string, unknown>).__readosByokKernelRuntime = kernelApi;
