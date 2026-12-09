import type { AssetLoader, ShellCommand } from '@chuqing/jsa-core';
import type { KnowledgeMap, KnowledgeNode, OutlineEntry, PDFPageLabelRule, PDFStructure } from '../contracts/index.ts';
import { getPublicSettingsSnapshot } from './bridge-client.ts';
import {
  type CloudLazyVfsPort,
  getCloudCatalog,
  getCloudPdfStructure,
  normalizeSandboxPath,
  saveCloudPdfStructure,
  toGuestPath,
} from './cloud-vfs-bridge.ts';
import { sharedThreadEventBus } from './event-bus.ts';
import { saveArtifact } from './storage.ts';

function parseFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function bytesToBase64(bytes: Uint8Array): string {
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
  }
  return btoa(parts.join(''));
}

function runDilStaticCheck(sourceText: string): { ok: boolean; diagnostics: Array<{ level: 'error' | 'warning'; message: string }> } {
  const diagnostics: Array<{ level: 'error' | 'warning'; message: string }> = [];
  const blockMatches = [...sourceText.matchAll(/```dil\b[\s\S]*?```/g)];
  const openCount = (sourceText.match(/```dil\b/g) || []).length;
  const totalCloseCount = (sourceText.match(/```/g) || []).length;
  if (openCount > 0 && totalCloseCount % 2 !== 0) {
    diagnostics.push({ level: 'error', message: '检测到未闭合的代码围栏（```）' });
  }

  const contentToScan = blockMatches.length > 0 ? blockMatches.map((m) => m[0]).join('\n') : sourceText;
  const tagStack: string[] = [];
  const voidTags = new Set(['icon', 'badge', 'divider', 'metric', 'progress', 'br', 'hr', 'img']);
  const tagRegex = /<\/?([a-zA-Z][a-zA-Z0-9-]*)\b([^>]*)>/g;

  for (const match of contentToScan.matchAll(tagRegex)) {
    const full = match[0];
    const tag = match[1].toLowerCase();
    const attrs = match[2] || '';
    const isClosing = full.startsWith('</');
    const isSelfClosing = full.endsWith('/>') || voidTags.has(tag);

    if (tag === 'chart' && !isClosing && !/\btype=/.test(attrs)) {
      diagnostics.push({ level: 'warning', message: '<chart> 建议显式指定 type="bar|line|area"' });
    }
    if (tag === 'icon' && !isClosing && !/\bname=/.test(attrs)) {
      diagnostics.push({ level: 'error', message: '<icon> 缺少必填属性 name="..."' });
    }

    if (isClosing) {
      const idx = tagStack.lastIndexOf(tag);
      if (idx === -1) {
        diagnostics.push({ level: 'warning', message: `多余的闭合标签 </${tag}>` });
      } else {
        tagStack.splice(idx, 1);
      }
    } else if (!isSelfClosing) {
      tagStack.push(tag);
    }
  }

  for (const unclosed of tagStack) {
    diagnostics.push({ level: 'warning', message: `标签 <${unclosed}> 可能未闭合` });
  }

  return {
    ok: !diagnostics.some((d) => d.level === 'error'),
    diagnostics,
  };
}

export function createCustomReadosCommands(deps: {
  vfs: CloudLazyVfsPort;
  assets: AssetLoader;
  userId: string;
  userName: string;
  threadId: string;
}): ShellCommand[] {
  const { vfs, assets, userId, userName, threadId } = deps;

  const resolvePdfTarget = async (rawPath: string) => {
    const rel = normalizeSandboxPath(rawPath);
    const cloud = vfs.lookupCloudFile(rel);
    return { rel, cloud, guestPath: toGuestPath(rel) };
  };

  return [
    {
      name: 'reados-info',
      async execute() {
        const catalog = getCloudCatalog(userId);
        const settings = getPublicSettingsSnapshot();
        const info = {
          mode: 'reados-byok-browser-plugin',
          shellRuntime: settings.shellRuntime,
          user: { id: userId, name: userName },
          workspaceRoot: '/workspace',
          cloudFilesCount: catalog?.files.length ?? 0,
          cloudFoldersCount: catalog?.folders.length ?? 0,
          customCommands: ['pdf', 'km', 'dil', 'reados-info'],
          skillsDir: '/workspace/.agents/skills',
        };
        return {
          stdout: `${JSON.stringify(info, null, 2)}\n`,
          stderr: '',
          exitCode: 0,
        };
      },
    },
    {
      name: 'dil',
      async execute(args: string[]) {
        const sub = args[0];
        if (!sub || sub === '--help' || sub === '-h') {
          return {
            stdout: 'Usage: dil check <file> [--json]\n',
            stderr: '',
            exitCode: 0,
          };
        }
        if (sub !== 'check') {
          return { stdout: '', stderr: `Unknown subcommand: dil ${sub}\n`, exitCode: 2 };
        }
        const jsonFlag = args.includes('--json');
        const target = args.find((a, idx) => idx > 0 && !a.startsWith('-'));
        if (!target) {
          return { stdout: '', stderr: 'Usage: dil check <file> [--json]\n', exitCode: 2 };
        }
        const text = await vfs.readText(target);
        if (text === undefined) {
          return { stdout: '', stderr: `dil check: file not found: ${target}\n`, exitCode: 1 };
        }
        const check = runDilStaticCheck(text);
        const payload = { file: toGuestPath(normalizeSandboxPath(target)), ...check };
        if (jsonFlag) {
          return {
            stdout: `${JSON.stringify(payload, null, 2)}\n`,
            stderr: '',
            exitCode: check.ok ? 0 : 1,
          };
        }
        const lines = check.diagnostics.length
          ? check.diagnostics.map((d) => `[${d.level}] ${d.message}`)
          : [`OK: ${payload.file}`];
        return {
          stdout: `${lines.join('\n')}\n`,
          stderr: '',
          exitCode: check.ok ? 0 : 1,
        };
      },
    },
    {
      name: 'pdf',
      async execute(args: string[]) {
        const sub = args[0];
        if (!sub || sub === '--help' || sub === '-h') {
          return {
            stdout: [
              'Usage:',
              '  pdf info <pdfPath>',
              '  pdf outline <pdfPath>',
              '  pdf outline apply <pdfPath> <jsonFile>',
              '  pdf labels <pdfPath>',
              '  pdf labels apply <pdfPath> <jsonFile>',
              '  pdf extract <pdfPath> [--pages <start>-<end> | --start <n> --end <m>]',
              '',
            ].join('\n'),
            stderr: '',
            exitCode: 0,
          };
        }

        const isApply = args[1] === 'apply';
        const targetArg = isApply ? args[2] : args.find((a, idx) => idx > 0 && !a.startsWith('-'));
        if (!targetArg) {
          return { stdout: '', stderr: 'pdf: missing <pdfPath>\n', exitCode: 2 };
        }

        const { rel, cloud, guestPath } = await resolvePdfTarget(targetArg);

        if (sub === 'info') {
          const bytes = await vfs.readBytes(rel);
          if (!bytes) {
            return { stdout: '', stderr: `pdf info: file not found: ${guestPath}\n`, exitCode: 1 };
          }
          const reader = await assets.module('document-reader.mjs');
          const parsed = await reader.readPdf(bytes, { mode: 'outline' }, (p: string) => assets.source(p));
          let structure: PDFStructure | null = null;
          if (cloud) {
            structure = await getCloudPdfStructure(cloud.id).catch(() => null);
          }
          return {
            stdout: `${JSON.stringify(
              {
                path: guestPath,
                fileId: cloud?.id ?? null,
                pageCount: parsed?.pageCount ?? structure?.pageCount ?? null,
                outlineCount: structure?.outline?.length ?? 0,
                rulesCount: structure?.rules?.length ?? 0,
                mapsCount: structure?.maps?.length ?? 0,
              },
              null,
              2,
            )}\n`,
            stderr: '',
            exitCode: 0,
          };
        }

        if (sub === 'outline') {
          if (!cloud) {
            return { stdout: '', stderr: `pdf outline: ${guestPath} 不是云端资料库文件\n`, exitCode: 1 };
          }
          if (isApply) {
            const jsonPath = args[3];
            if (!jsonPath) return { stdout: '', stderr: 'Usage: pdf outline apply <pdfPath> <jsonFile>\n', exitCode: 2 };
            const raw = await vfs.readText(jsonPath);
            if (!raw) return { stdout: '', stderr: `JSON 文件不存在: ${jsonPath}\n`, exitCode: 1 };
            const parsed = JSON.parse(raw) as OutlineEntry[] | { outline?: OutlineEntry[] };
            const outline = Array.isArray(parsed) ? parsed : parsed.outline || [];
            const saved = await saveCloudPdfStructure(cloud.id, { outline }, threadId);
            return {
              stdout: `${JSON.stringify({ ok: true, fileId: cloud.id, outlineCount: saved.outline.length }, null, 2)}\n`,
              stderr: '',
              exitCode: 0,
            };
          }
          const structure = await getCloudPdfStructure(cloud.id);
          return { stdout: `${JSON.stringify(structure.outline, null, 2)}\n`, stderr: '', exitCode: 0 };
        }

        if (sub === 'labels') {
          if (!cloud) {
            return { stdout: '', stderr: `pdf labels: ${guestPath} 不是云端资料库文件\n`, exitCode: 1 };
          }
          if (isApply) {
            const jsonPath = args[3];
            if (!jsonPath) return { stdout: '', stderr: 'Usage: pdf labels apply <pdfPath> <jsonFile>\n', exitCode: 2 };
            const raw = await vfs.readText(jsonPath);
            if (!raw) return { stdout: '', stderr: `JSON 文件不存在: ${jsonPath}\n`, exitCode: 1 };
            const parsed = JSON.parse(raw) as PDFPageLabelRule[] | { rules?: PDFPageLabelRule[] };
            const rules = Array.isArray(parsed) ? parsed : parsed.rules || [];
            const saved = await saveCloudPdfStructure(cloud.id, { rules }, threadId);
            return {
              stdout: `${JSON.stringify({ ok: true, fileId: cloud.id, rulesCount: saved.rules.length }, null, 2)}\n`,
              stderr: '',
              exitCode: 0,
            };
          }
          const structure = await getCloudPdfStructure(cloud.id);
          return { stdout: `${JSON.stringify({ rules: structure.rules, labels: structure.labels }, null, 2)}\n`, stderr: '', exitCode: 0 };
        }

        if (sub === 'extract') {
          const bytes = await vfs.readBytes(rel);
          if (!bytes) {
            return { stdout: '', stderr: `pdf extract: file not found: ${guestPath}\n`, exitCode: 1 };
          }
          const pagesFlag = parseFlagValue(args, '--pages');
          let startPage = Number.parseInt(parseFlagValue(args, '--start') || '1', 10) || 1;
          let endPage = Number.parseInt(parseFlagValue(args, '--end') || String(startPage + 4), 10) || startPage + 4;
          if (pagesFlag && /^\d+-\d+$/.test(pagesFlag)) {
            const [a, b] = pagesFlag.split('-').map((n) => Number.parseInt(n, 10));
            startPage = a;
            endPage = b;
          }

          const reader = await assets.module('document-reader.mjs');
          const extracted = await reader.readPdf(
            bytes,
            { mode: 'text', start_page: startPage, end_page: Math.min(endPage, startPage + 29) },
            (p: string) => assets.source(p),
          );

          const extractDir = `artifacts/pdf-extract-${Date.now().toString(36)}`;
          const manifestRel = `${extractDir}/manifest.json`;
          const textRel = `${extractDir}/extracted.txt`;
          const manifestObj = {
            version: 2,
            sourcePath: guestPath,
            fileId: cloud?.id ?? null,
            startPage,
            endPage,
            pageCount: extracted?.pageCount ?? null,
            extractedAt: new Date().toISOString(),
            textPath: toGuestPath(textRel),
          };
          const manifestJson = JSON.stringify(manifestObj, null, 2);
          const extractedText = typeof extracted?.text === 'string' ? extracted.text : JSON.stringify(extracted, null, 2);
          await vfs.writeFile(manifestRel, manifestJson);
          await vfs.writeFile(textRel, extractedText);

          await saveArtifact({
            id: `art-extract-${Date.now().toString(36)}`,
            userId,
            threadId,
            virtualPath: toGuestPath(manifestRel),
            mimeType: 'application/json',
            title: `${cloud?.name || rel} (${startPage}-${endPage})`,
            b64: bytesToBase64(new TextEncoder().encode(manifestJson)),
            size: manifestJson.length,
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });

          sharedThreadEventBus.emit(threadId, 'reados/pdfExtract', {
            sourcePath: guestPath,
            manifestPath: toGuestPath(manifestRel),
            textPath: toGuestPath(textRel),
            startPage,
            endPage,
          });

          return {
            stdout: `${JSON.stringify({
              readosPdfInput: {
                version: 2,
                manifestPath: toGuestPath(manifestRel),
                textPath: toGuestPath(textRel),
              },
              preview: extractedText.slice(0, 1200),
            })}\n`,
            stderr: '',
            exitCode: 0,
          };
        }

        return { stdout: '', stderr: `Unknown pdf subcommand: ${sub}\n`, exitCode: 2 };
      },
    },
    {
      name: 'km',
      async execute(args: string[]) {
        const sub = args[0];
        if (!sub || sub === '--help' || sub === '-h') {
          return {
            stdout: [
              'Usage:',
              '  km maps <pdfPath>',
              '  km show <pdfPath> [mapId]',
              '  km map create from-outline <pdfPath> --title <title>',
              '  km node add <pdfPath> --map <mapId> --title <title> --pages <pages> [--parent <parentId>]',
              '  km answer save <pdfPath> --map <mapId> --node <nodeId> --title <title> --text <text>',
              '',
            ].join('\n'),
            stderr: '',
            exitCode: 0,
          };
        }

        if (sub === 'maps') {
          const pdfArg = args[1];
          if (!pdfArg) return { stdout: '', stderr: 'Usage: km maps <pdfPath>\n', exitCode: 2 };
          const { cloud, guestPath } = await resolvePdfTarget(pdfArg);
          if (!cloud) return { stdout: '', stderr: `km maps: ${guestPath} 不是云端 PDF 文件\n`, exitCode: 1 };
          const s = await getCloudPdfStructure(cloud.id);
          return {
            stdout: `${JSON.stringify(
              {
                selectedMapId: s.selectedMapId ?? null,
                maps: (s.maps || []).map((m) => ({ id: m.id, title: m.title, nodeCount: m.nodes?.length ?? 0 })),
              },
              null,
              2,
            )}\n`,
            stderr: '',
            exitCode: 0,
          };
        }

        if (sub === 'show') {
          const pdfArg = args[1];
          const mapId = args[2];
          if (!pdfArg) return { stdout: '', stderr: 'Usage: km show <pdfPath> [mapId]\n', exitCode: 2 };
          const { cloud, guestPath } = await resolvePdfTarget(pdfArg);
          if (!cloud) return { stdout: '', stderr: `km show: ${guestPath} 不是云端 PDF 文件\n`, exitCode: 1 };
          const s = await getCloudPdfStructure(cloud.id);
          const targetMap = mapId
            ? s.maps.find((m) => m.id === mapId)
            : s.maps.find((m) => m.id === s.selectedMapId) || s.maps[0];
          if (!targetMap) {
            return { stdout: 'null\n', stderr: '', exitCode: 0 };
          }
          return { stdout: `${JSON.stringify(targetMap, null, 2)}\n`, stderr: '', exitCode: 0 };
        }

        if (sub === 'map' && args[1] === 'create' && args[2] === 'from-outline') {
          const pdfArg = args[3];
          const title = parseFlagValue(args, '--title') || '知识地图';
          if (!pdfArg) return { stdout: '', stderr: 'Usage: km map create from-outline <pdfPath> --title <t>\n', exitCode: 2 };
          const { cloud, guestPath } = await resolvePdfTarget(pdfArg);
          if (!cloud) return { stdout: '', stderr: `${guestPath} 不是云端 PDF 文件\n`, exitCode: 1 };
          const s = await getCloudPdfStructure(cloud.id);
          const newMapId = `km-${Date.now().toString(36)}`;
          const stack: Array<{ level: number; id: string }> = [];
          const nodes: KnowledgeNode[] = (s.outline || []).map((entry, idx) => {
            while (stack.length > 0 && stack[stack.length - 1].level >= entry.level) {
              stack.pop();
            }
            const id = `node-${idx + 1}-${Date.now().toString(36)}`;
            const parentId = stack.length > 0 ? stack[stack.length - 1].id : null;
            stack.push({ level: entry.level, id });
            return {
              id,
              title: entry.title,
              pages: String(entry.pageNumber),
              parentId,
              outlineEntryId: entry.id,
            };
          });
          const newMap: KnowledgeMap = { id: newMapId, title, nodes };
          const saved = await saveCloudPdfStructure(
            cloud.id,
            {
              maps: [...(s.maps || []), newMap],
              selectedMapId: newMapId,
            },
            threadId,
          );
          return {
            stdout: `${JSON.stringify({ ok: true, mapId: newMapId, nodeCount: nodes.length, totalMaps: saved.maps.length }, null, 2)}\n`,
            stderr: '',
            exitCode: 0,
          };
        }

        if (sub === 'node' && args[1] === 'add') {
          const pdfArg = args[2];
          const mapId = parseFlagValue(args, '--map');
          const title = parseFlagValue(args, '--title');
          const pages = parseFlagValue(args, '--pages') || '1';
          const parentId = parseFlagValue(args, '--parent') || null;
          if (!pdfArg || !title) {
            return { stdout: '', stderr: 'Usage: km node add <pdfPath> --map <id> --title <t> --pages <p>\n', exitCode: 2 };
          }
          const { cloud, guestPath } = await resolvePdfTarget(pdfArg);
          if (!cloud) return { stdout: '', stderr: `${guestPath} 不是云端 PDF 文件\n`, exitCode: 1 };
          const s = await getCloudPdfStructure(cloud.id);
          const targetMap = mapId
            ? s.maps.find((m) => m.id === mapId)
            : s.maps.find((m) => m.id === s.selectedMapId) || s.maps[0];
          if (!targetMap) return { stdout: '', stderr: '未找到目标知识地图\n', exitCode: 1 };
          const newNode: KnowledgeNode = {
            id: `node-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
            title,
            pages,
            parentId,
          };
          const nextMaps = s.maps.map((m) =>
            m.id === targetMap.id ? { ...m, nodes: [...(m.nodes || []), newNode] } : m,
          );
          await saveCloudPdfStructure(cloud.id, { maps: nextMaps }, threadId);
          return { stdout: `${JSON.stringify({ ok: true, mapId: targetMap.id, node: newNode }, null, 2)}\n`, stderr: '', exitCode: 0 };
        }

        if (sub === 'answer' && args[1] === 'save') {
          const pdfArg = args[2];
          const mapId = parseFlagValue(args, '--map');
          const nodeId = parseFlagValue(args, '--node');
          const title = parseFlagValue(args, '--title') || '笔记摘录';
          const text = parseFlagValue(args, '--text') || '';
          if (!pdfArg || !nodeId) {
            return { stdout: '', stderr: 'Usage: km answer save <pdfPath> --map <id> --node <id> --title <t> --text <txt>\n', exitCode: 2 };
          }
          const { cloud, guestPath } = await resolvePdfTarget(pdfArg);
          if (!cloud) return { stdout: '', stderr: `${guestPath} 不是云端 PDF 文件\n`, exitCode: 1 };
          const s = await getCloudPdfStructure(cloud.id);
          const targetMap = mapId
            ? s.maps.find((m) => m.id === mapId)
            : s.maps.find((m) => m.id === s.selectedMapId) || s.maps[0];
          if (!targetMap) return { stdout: '', stderr: '未找到目标知识地图\n', exitCode: 1 };
          const ansId = `ans-${Date.now().toString(36)}`;
          const nextMaps = s.maps.map((m) =>
            m.id !== targetMap.id
              ? m
              : {
                  ...m,
                  nodes: m.nodes.map((n) =>
                    n.id !== nodeId
                      ? n
                      : { ...n, answers: [...(n.answers || []), { id: ansId, title, text }] },
                  ),
                },
          );
          await saveCloudPdfStructure(cloud.id, { maps: nextMaps }, threadId);
          return { stdout: `${JSON.stringify({ ok: true, answerId: ansId }, null, 2)}\n`, stderr: '', exitCode: 0 };
        }

        return { stdout: '', stderr: `Unknown km subcommand: ${sub}\n`, exitCode: 2 };
      },
    },
  ];
}
