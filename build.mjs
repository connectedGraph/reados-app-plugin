import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = __dirname;
const distDir = path.join(rootDir, 'dist');
const distLandingDir = path.join(rootDir, 'dist-landing');
const pkg = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
const sdkEntryDir = path.dirname(fileURLToPath(import.meta.resolve('@chuqing/jsa-core')));
const sdkAssetsDir = path.resolve(sdkEntryDir, '..', 'assets');

let unkernelWasmPath = '';
try {
  unkernelWasmPath = fileURLToPath(import.meta.resolve('unkernel/unkernel.wasm'));
} catch {
  unkernelWasmPath = '';
}

const watch = process.argv.includes('--watch');

function copyDirSync(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const srcPath = path.join(src, entry.name);
    const destPath = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDirSync(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function copyStaticAssets() {
  fs.mkdirSync(distDir, { recursive: true });
  fs.copyFileSync(path.join(rootDir, 'manifest.json'), path.join(distDir, 'manifest.json'));
  fs.copyFileSync(path.join(rootDir, 'src/popup/popup.html'), path.join(distDir, 'popup.html'));
  copyDirSync(path.join(rootDir, 'icons'), path.join(distDir, 'icons'));
  copyDirSync(path.join(rootDir, 'public/vendor/reados'), path.join(distDir, 'vendor/reados'));
  copyDirSync(sdkAssetsDir, path.join(distDir, 'assets/agent-sdk'));

  fs.mkdirSync(distLandingDir, { recursive: true });
  copyDirSync(path.join(rootDir, 'icons'), path.join(distLandingDir, 'icons'));
  copyDirSync(path.join(rootDir, 'public/vendor/reados'), path.join(distLandingDir, 'vendor/reados'));
  copyDirSync(sdkAssetsDir, path.join(distLandingDir, 'assets/agent-sdk'));

  if (unkernelWasmPath && fs.existsSync(unkernelWasmPath)) {
    fs.mkdirSync(path.join(distDir, 'assets/unkernel'), { recursive: true });
    fs.mkdirSync(path.join(distLandingDir, 'assets/unkernel'), { recursive: true });
    fs.copyFileSync(unkernelWasmPath, path.join(distDir, 'assets/unkernel/unkernel.wasm'));
    fs.copyFileSync(unkernelWasmPath, path.join(distLandingDir, 'assets/unkernel/unkernel.wasm'));
  }
}

function syncLazyBundlesToLanding() {
  for (const name of ['byok-runtime.js', 'kernel-runtime.js']) {
    const src = path.join(distDir, 'assets', name);
    const dest = path.join(distLandingDir, 'assets', name);
    if (fs.existsSync(src)) {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(src, dest);
    }
  }
}

function buildLandingHtml() {
  syncLazyBundlesToLanding();
  const userJsPath = path.join(distLandingDir, 'reados-byok.user.js');
  const templatePath = path.join(rootDir, 'src/landing/index.html');
  if (!fs.existsSync(templatePath)) return;
  let sizeLabel = '0 KB';
  if (fs.existsSync(userJsPath)) {
    const bytes = fs.statSync(userJsPath).size;
    sizeLabel = bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
  }
  const html = fs
    .readFileSync(templatePath, 'utf8')
    .replace(/\{\{VERSION\}\}/g, pkg.version || '0.1.0')
    .replace(/\{\{SCRIPT_SIZE\}\}/g, sizeLabel)
    .replace(/\{\{BUILD_DATE\}\}/g, new Date().toISOString().slice(0, 10));
  fs.writeFileSync(path.join(distLandingDir, 'index.html'), html, 'utf8');
}

const rawTextPlugin = {
  name: 'raw-text-loader',
  setup(build) {
    build.onResolve({ filter: /\.(md|js|mjs)(\?raw)?$/ }, (args) => {
      if (!args.path.endsWith('?raw') && !args.path.endsWith('.md')) return undefined;
      const cleanPath = args.path.replace(/\?raw$/, '');
      const fullPath = path.resolve(args.resolveDir, cleanPath);
      return { path: fullPath, namespace: 'raw-text-asset' };
    });
    build.onLoad({ filter: /.*/, namespace: 'raw-text-asset' }, async (args) => {
      const text = await fs.promises.readFile(args.path, 'utf8');
      return { contents: text, loader: 'text' };
    });
  },
};

const nodeStubPlugin = {
  name: 'node-builtin-stub',
  setup(build) {
    build.onResolve({ filter: /^node:(fs|path|os|crypto|stream|util|buffer|process|events|child_process|worker_threads|zlib|http|https|url)$/ }, (args) => ({
      path: args.path,
      namespace: 'node-stub',
    }));
    build.onLoad({ filter: /.*/, namespace: 'node-stub' }, () => ({
      contents: 'export default {};',
      loader: 'js',
    }));
  },
};

const userscriptBanner = `// ==UserScript==
// @name         ReadOS BYOK 工作台增强助手
// @namespace    https://reados.ai/byok-plugin
// @version      ${pkg.version || '0.1.0'}
// @description  极简懒加载壳：未开启时完全保持原生 ReadOS 零性能开销；登录后按需填入 API Key 并可选 JS Runtime（轻量极速）或 Linux Kernel（unkernel Wasm）。
// @author       connectedGraph
// @match        https://reados.ai/*
// @match        https://www.reados.ai/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      *
// @run-at       document-start
// @noframes
// ==/UserScript==`;

async function runBuild() {
  if (!watch) {
    fs.rmSync(distDir, { recursive: true, force: true });
    fs.rmSync(distLandingDir, { recursive: true, force: true });
  }
  copyStaticAssets();

  const inlineScriptWorker = fs.existsSync(path.join(sdkAssetsDir, 'script-worker.mjs'))
    ? fs.readFileSync(path.join(sdkAssetsDir, 'script-worker.mjs'), 'utf8')
    : '';

  const shared = {
    bundle: true,
    sourcemap: watch,
    minify: !watch,
    logLevel: 'info',
    define: {
      'process.env.NODE_ENV': JSON.stringify(watch ? 'development' : 'production'),
      __INLINE_SCRIPT_WORKER__: JSON.stringify(inlineScriptWorker),
      __EMBEDDED_RUNTIME_BASE__: JSON.stringify('__READOS_BYOK_BASE_PLACEHOLDER__'),
    },
    plugins: [rawTextPlugin, nodeStubPlugin],
  };

  const contexts = await Promise.all([
    // Tier 1 Chrome MV3 & Userscript bundles stay lightweight (~57KB / ~85KB); skip heavy maps in prod.
    esbuild.context({
      ...shared,
      entryPoints: [path.join(rootDir, 'src/background.ts')],
      outfile: path.join(distDir, 'background.js'),
      format: 'esm',
      platform: 'browser',
      target: ['chrome120'],
    }),
    esbuild.context({
      ...shared,
      entryPoints: [path.join(rootDir, 'src/isolated-bridge.ts')],
      outfile: path.join(distDir, 'isolated-bridge.js'),
      format: 'iife',
      platform: 'browser',
      target: ['chrome120'],
    }),
    // Tier 1 Extension Bootstrap (~57 KB)
    esbuild.context({
      ...shared,
      entryPoints: [path.join(rootDir, 'src/main/bootstrap.ts')],
      outfile: path.join(distDir, 'main-world.js'),
      format: 'iife',
      platform: 'browser',
      target: ['chrome120'],
    }),
    esbuild.context({
      ...shared,
      entryPoints: [path.join(rootDir, 'src/popup/popup.ts')],
      outfile: path.join(distDir, 'popup.js'),
      format: 'iife',
      platform: 'browser',
      target: ['chrome120'],
    }),
    // Tier 1 Userscript Bootstrap (~85 KB minified!)
    esbuild.context({
      ...shared,
      sourcemap: false,
      minify: true,
      entryPoints: [path.join(rootDir, 'src/userscript/bootstrap.ts')],
      outfile: path.join(distLandingDir, 'reados-byok.user.js'),
      format: 'iife',
      platform: 'browser',
      target: ['chrome120'],
      legalComments: 'none',
      banner: { js: userscriptBanner },
    }),
    // Tier 2 Shared Lazy Runtime Engine (loaded ONLY when BYOK Free Mode is active!)
    esbuild.context({
      ...shared,
      banner: {
        js: 'globalThis.__readosByokMetaUrl=(globalThis.document&&globalThis.document.documentElement&&globalThis.document.documentElement.dataset&&globalThis.document.documentElement.dataset.readosPluginAssets)||(globalThis.location&&String(globalThis.location.href).startsWith("http")?globalThis.location.href:"https://reados.ai/assets/agent-sdk/");',
      },
      define: {
        ...shared.define,
        'import.meta.url': 'globalThis.__readosByokMetaUrl',
      },
      entryPoints: [path.join(rootDir, 'src/main/runtime-entry.ts')],
      outfile: path.join(distDir, 'assets/byok-runtime.js'),
      format: 'iife',
      platform: 'browser',
      target: ['chrome120'],
    }),
    // Tier 3 Shared Lazy Kernel Runtime Engine (loaded ONLY when user picks Kernel Runtime!)
    esbuild.context({
      ...shared,
      banner: {
        js: 'globalThis.__readosKernelMetaUrl=(globalThis.document&&globalThis.document.documentElement&&globalThis.document.documentElement.dataset&&globalThis.document.documentElement.dataset.readosPluginKernelWasmUrl)||(globalThis.location&&String(globalThis.location.href).startsWith("http")?globalThis.location.href:"https://reados.ai/assets/unkernel/unkernel.wasm");',
      },
      define: {
        ...shared.define,
        'import.meta.url': 'globalThis.__readosKernelMetaUrl',
      },
      entryPoints: [path.join(rootDir, 'src/main/kernel-entry.ts')],
      outfile: path.join(distDir, 'assets/kernel-runtime.js'),
      format: 'iife',
      platform: 'browser',
      target: ['chrome120'],
    }),
  ]);

  if (watch) {
    await Promise.all(contexts.map((ctx) => ctx.watch()));
    buildLandingHtml();
    console.log('[reados-app-plugin] watching for changes...');
  } else {
    await Promise.all(contexts.map((ctx) => ctx.rebuild()));
    await Promise.all(contexts.map((ctx) => ctx.dispose()));
    buildLandingHtml();
    console.log('[reados-app-plugin] build complete -> dist/ & dist-landing/');
  }
}

runBuild().catch((error) => {
  console.error(error);
  process.exit(1);
});
