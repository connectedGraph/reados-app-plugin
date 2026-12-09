import type { PublicModelProfile, PublicPluginSettings } from '../shared/protocol.ts';
import { authPluginGate } from './auth-state.ts';
import { subscribeSettingsUpdates, updatePluginSettings } from './bridge-client.ts';
import { apiTypeBadgeLabel } from './config.ts';
import { pageWin } from './page-window.ts';

const STYLE_ELEMENT_ID = 'reados-byok-model-picker-styles';
const BYOK_COLUMN_CLASS = 'reados-byok-model-column';
const POPOVER_ENHANCED_CLASS = 'reados-byok-popover-enhanced';

const PICKER_STYLES = `
.${POPOVER_ENHANCED_CLASS} {
  display: flex !important;
  flex-direction: row !important;
  align-items: stretch !important;
  gap: 12px !important;
  box-sizing: border-box !important;
}
.${POPOVER_ENHANCED_CLASS} > .chat-ipad-model-list {
  flex: 1 1 0;
  min-width: 190px;
}
.${POPOVER_ENHANCED_CLASS} > .${BYOK_COLUMN_CLASS} {
  flex: 1.15 1 0;
  min-width: 220px;
  border-left: 1px solid color-mix(in srgb, currentColor 14%, transparent);
  padding-left: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
@media (max-width: 560px) {
  .${POPOVER_ENHANCED_CLASS} {
    flex-direction: column !important;
  }
  .${POPOVER_ENHANCED_CLASS} > .${BYOK_COLUMN_CLASS} {
    border-left: 0;
    border-top: 1px solid color-mix(in srgb, currentColor 14%, transparent);
    padding-left: 0;
    padding-top: 10px;
  }
}
.reados-byok-col-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 4px 6px 6px;
}
.reados-byok-col-title {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: color-mix(in srgb, currentColor 76%, transparent);
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.reados-byok-col-count {
  font-size: 11px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: color-mix(in srgb, currentColor 12%, transparent);
}
.reados-byok-col-manage {
  border: 1px solid color-mix(in srgb, currentColor 18%, transparent);
  background: transparent;
  color: inherit;
  border-radius: 7px;
  padding: 3px 8px;
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.reados-byok-col-manage:hover {
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.reados-byok-col-items {
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.reados-byok-model-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  width: 100%;
  text-align: left;
  min-height: 44px;
  padding: 8px 10px;
  border-radius: 9px;
  border: 0;
  background: transparent;
  color: inherit;
  font-family: inherit;
  font-size: 14.5px;
  cursor: pointer;
}
.reados-byok-model-btn:hover {
  background: color-mix(in srgb, currentColor 10%, transparent);
}
.reados-byok-model-btn[aria-pressed="true"] {
  background: color-mix(in srgb, currentColor 8%, transparent);
}
.reados-byok-model-meta {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}
.reados-byok-model-top {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}
.reados-byok-model-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 500;
}
.reados-byok-proto-badge {
  flex: none;
  font-size: 10px;
  font-weight: 700;
  padding: 1px 5px;
  border-radius: 5px;
  background: color-mix(in srgb, currentColor 12%, transparent);
  color: color-mix(in srgb, currentColor 80%, transparent);
}
.reados-byok-model-sub {
  font-size: 11.5px;
  color: var(--reados-muted, color-mix(in srgb, currentColor 58%, transparent));
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.reados-byok-col-empty {
  padding: 10px 8px;
  font-size: 12px;
  color: var(--reados-muted, color-mix(in srgb, currentColor 60%, transparent));
}
.reados-byok-col-foot {
  margin-top: auto;
  padding: 6px 6px 2px;
  font-size: 11px;
  color: var(--reados-muted, color-mix(in srgb, currentColor 54%, transparent));
}
`;

function shortEndpointLabel(endpoint?: string): string {
  if (!endpoint) return '';
  try {
    const u = new URL(endpoint);
    return u.host;
  } catch {
    return endpoint.slice(0, 28);
  }
}

function createCheckSvg(): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('width', '18');
  svg.setAttribute('height', '18');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.flexShrink = '0';
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', 'M20 6 9 17l-5-5');
  svg.appendChild(path);
  return svg;
}

class ModelPickerDomController {
  private observer: MutationObserver | null = null;
  private rafScheduled = false;
  private openSettingsCb: (() => void) | null = null;
  private suppressObserver = false;
  private unsubAuth: (() => void) | null = null;
  private unsubSettings: (() => void) | null = null;

  init(onOpenSettings: () => void): void {
    this.openSettingsCb = onOpenSettings;
    if (!this.unsubAuth) {
      this.unsubAuth = authPluginGate.subscribe(({ active }) => {
        if (active) {
          this.start();
        } else {
          this.stop();
        }
      });
    }
    if (!this.unsubSettings) {
      this.unsubSettings = subscribeSettingsUpdates(() => {
        if (authPluginGate.isActive()) {
          this.scheduleSync();
        }
      });
    }
  }

  destroy(): void {
    this.stop();
    this.unsubAuth?.();
    this.unsubAuth = null;
    this.unsubSettings?.();
    this.unsubSettings = null;
  }

  refreshNow(): void {
    if (authPluginGate.isActive()) {
      this.syncOpenPopovers();
    }
  }

  private ensureStyles(): void {
    if (document.getElementById(STYLE_ELEMENT_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ELEMENT_ID;
    style.textContent = PICKER_STYLES;
    (document.head || document.documentElement).appendChild(style);
  }

  private mutationTouchesPopover(mutations: MutationRecord[]): boolean {
    for (let i = 0; i < mutations.length; i++) {
      const m = mutations[i];
      const targetEl = m.target instanceof Element ? m.target : null;
      if (targetEl) {
        if (targetEl.closest(`.${BYOK_COLUMN_CLASS}`)) {
          continue;
        }
        if (targetEl.classList.contains('chat-ipad-popover') || targetEl.closest('.chat-ipad-popover')) {
          return true;
        }
        // Fast-skip high-churn content subtrees (library list, chat transcript, PDF canvas)
        if (targetEl.closest('.ipad-library-panel, .ipad-library-tree, .reados-transcript, .pdf-viewer')) {
          continue;
        }
      }
      for (let j = 0; j < m.addedNodes.length; j++) {
        const node = m.addedNodes[j];
        if (!(node instanceof Element)) continue;
        const tag = node.tagName;
        if (
          tag === 'SPAN' ||
          tag === 'P' ||
          tag === 'CODE' ||
          tag === 'PRE' ||
          tag === 'SVG' ||
          tag === 'PATH' ||
          tag === 'BR' ||
          tag === 'LI' ||
          tag === 'IMG' ||
          tag === 'SCRIPT' ||
          tag === 'STYLE'
        ) {
          continue;
        }
        if (
          node.classList.contains('chat-ipad-popover') ||
          node.classList.contains('chat-ipad-model-list') ||
          (node.childElementCount > 0 && Boolean(node.querySelector('.chat-ipad-popover, .chat-ipad-model-list')))
        ) {
          return true;
        }
      }
      for (let j = 0; j < m.removedNodes.length; j++) {
        const node = m.removedNodes[j];
        if (
          node instanceof Element &&
          (node.classList.contains('chat-ipad-popover') || node.classList.contains('chat-ipad-model-list'))
        ) {
          return true;
        }
      }
    }
    return false;
  }

  private start(): void {
    this.ensureStyles();
    if (!this.observer && document.documentElement) {
      this.observer = new MutationObserver((mutations) => {
        if (!this.suppressObserver && this.mutationTouchesPopover(mutations)) {
          this.scheduleSync();
        }
      });
      this.observer.observe(document.documentElement, {
        childList: true,
        subtree: true,
      });
    }
    this.scheduleSync();
  }

  stop(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.cleanupAllPopovers();
  }

  private scheduleSync(): void {
    if (this.rafScheduled) return;
    this.rafScheduled = true;
    requestAnimationFrame(() => {
      this.rafScheduled = false;
      this.syncOpenPopovers();
    });
  }

  private cleanupPopover(popover: HTMLElement): void {
    popover.classList.remove(POPOVER_ENHANCED_CLASS);
    delete popover.dataset.byokSignature;
    popover.querySelector(`.${BYOK_COLUMN_CLASS}`)?.remove();
    if (popover.dataset.byokOrigWidth !== undefined) {
      popover.style.width = popover.dataset.byokOrigWidth;
      delete popover.dataset.byokOrigWidth;
    }
    if (popover.dataset.byokOrigLeft !== undefined) {
      popover.style.left = popover.dataset.byokOrigLeft;
      delete popover.dataset.byokOrigLeft;
    }
    const hiddenButtons = popover.querySelectorAll<HTMLElement>('[data-byok-hidden="1"]');
    for (const btn of hiddenButtons) {
      btn.style.display = '';
      delete btn.dataset.byokHidden;
    }
  }

  private cleanupAllPopovers(): void {
    for (const popover of document.querySelectorAll<HTMLElement>(`.${POPOVER_ENHANCED_CLASS}`)) {
      this.cleanupPopover(popover);
    }
  }

  private syncOpenPopovers(): void {
    if (!authPluginGate.isActive()) {
      this.cleanupAllPopovers();
      return;
    }
    this.ensureStyles();
    const settings = authPluginGate.getSettings();
    const byokIds = new Set(settings.models.map((m) => m.id));
    if (settings.model) byokIds.add(settings.model);

    this.suppressObserver = true;
    try {
      const popovers = document.querySelectorAll<HTMLElement>('.chat-ipad-popover');
      for (const popover of popovers) {
        const list = popover.querySelector<HTMLElement>(':scope > .chat-ipad-model-list');
        if (!list) {
          if (popover.classList.contains(POPOVER_ENHANCED_CLASS)) {
            this.cleanupPopover(popover);
          }
          continue;
        }
        this.enhanceModelPopover(popover, list, settings, byokIds);
      }
    } finally {
      this.suppressObserver = false;
    }
  }

  private enhanceModelPopover(
    popover: HTMLElement,
    list: HTMLElement,
    settings: PublicPluginSettings,
    byokIds: Set<string>,
  ): void {
    const modelButtons = Array.from(list.querySelectorAll<HTMLButtonElement>('button[data-model-id]'));
    const officialIds: string[] = [];
    for (const b of modelButtons) {
      const id = b.getAttribute('data-model-id') || '';
      if (!byokIds.has(id)) officialIds.push(id);
    }

    const desiredWidth = Math.min(600, Math.max(320, (pageWin.innerWidth || window.innerWidth) - 24));
    const modelsSig = settings.models
      .map((m) => `${m.id}:${m.displayName}:${m.apiType || ''}:${m.model || ''}:${m.endpoint || ''}`)
      .join(';');
    const signature = `${settings.model}|${settings.apiType}|${officialIds.join(',')}|${modelsSig}|w=${desiredWidth}`;
    const existingCol = popover.querySelector<HTMLElement>(`:scope > .${BYOK_COLUMN_CLASS}`);
    if (existingCol && popover.dataset.byokSignature === signature) {
      return;
    }
    popover.dataset.byokSignature = signature;

    for (const btn of modelButtons) {
      const id = btn.getAttribute('data-model-id') || '';
      if (byokIds.has(id)) {
        btn.style.display = 'none';
        btn.dataset.byokHidden = '1';
      } else if (btn.dataset.byokHidden === '1') {
        btn.style.display = '';
        delete btn.dataset.byokHidden;
      }
    }

    // Show subtle left note if upstream official catalog isn't present
    let leftEmptyHint = list.querySelector<HTMLElement>('.reados-byok-official-empty');
    if (officialIds.length === 0) {
      if (!leftEmptyHint) {
        leftEmptyHint = document.createElement('div');
        leftEmptyHint.className = 'chat-ipad-panel-note reados-byok-official-empty';
        leftEmptyHint.textContent = 'ReadOS 官方目录未返回模型 · 请直接从右侧 BYOK 清单选择';
        list.insertBefore(leftEmptyHint, list.firstChild);
      }
    } else if (leftEmptyHint) {
      leftEmptyHint.remove();
    }

    // Widen popover safely and clamp left position inside viewport
    if (!popover.classList.contains(POPOVER_ENHANCED_CLASS)) {
      popover.dataset.byokOrigWidth = popover.style.width;
      popover.dataset.byokOrigLeft = popover.style.left;
      popover.classList.add(POPOVER_ENHANCED_CLASS);
    }
    popover.style.width = `${desiredWidth}px`;
    const rect = popover.getBoundingClientRect();
    const maxLeft = (pageWin.innerWidth || window.innerWidth) - 12 - desiredWidth;
    if (popover.style.left && rect.left > maxLeft) {
      popover.style.left = `${Math.max(12, Math.floor(maxLeft))}px`;
    }

    // Rebuild or update BYOK right column
    let col = existingCol;
    if (!col) {
      col = document.createElement('div');
      col.className = BYOK_COLUMN_CLASS;
      popover.appendChild(col);
    }

    this.renderByokColumn(col, list, settings);
  }

  private renderByokColumn(
    col: HTMLElement,
    nativeList: HTMLElement,
    settings: PublicPluginSettings,
  ): void {
    col.replaceChildren();

    const head = document.createElement('div');
    head.className = 'reados-byok-col-head';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'reados-byok-col-title';
    titleWrap.textContent = 'BYOK 自有模型';
    const countBadge = document.createElement('span');
    countBadge.className = 'reados-byok-col-count';
    countBadge.textContent = String(settings.models.length);
    titleWrap.appendChild(countBadge);

    const manageBtn = document.createElement('button');
    manageBtn.type = 'button';
    manageBtn.className = 'reados-byok-col-manage';
    manageBtn.textContent = '+ 添加/管理';
    manageBtn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      this.openSettingsCb?.();
    });

    head.append(titleWrap, manageBtn);
    col.appendChild(head);

    const itemsWrap = document.createElement('div');
    itemsWrap.className = 'reados-byok-col-items';

    const profiles: PublicModelProfile[] = settings.models;
    if (profiles.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'reados-byok-col-empty';
      empty.textContent = '暂未添加 BYOK 模型，点击右上角「+ 添加/管理」。';
      itemsWrap.appendChild(empty);
    } else {
      for (const profile of profiles) {
        const active = settings.model === profile.id;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'reados-byok-model-btn';
        btn.setAttribute('data-byok-profile-id', profile.id);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');

        const meta = document.createElement('span');
        meta.className = 'reados-byok-model-meta';

        const top = document.createElement('span');
        top.className = 'reados-byok-model-top';

        const nameEl = document.createElement('span');
        nameEl.className = 'reados-byok-model-name';
        nameEl.textContent = profile.displayName || profile.model || profile.id;

        const badge = document.createElement('span');
        badge.className = 'reados-byok-proto-badge';
        badge.textContent = apiTypeBadgeLabel(profile.apiType || settings.apiType);

        top.append(nameEl, badge);

        const sub = document.createElement('span');
        sub.className = 'reados-byok-model-sub';
        const host = shortEndpointLabel(profile.endpoint);
        const upstream = profile.model || profile.id;
        sub.textContent = host ? `${upstream} · ${host}` : upstream;

        meta.append(top, sub);
        btn.appendChild(meta);
        if (active) {
          btn.appendChild(createCheckSvg());
        }

        btn.addEventListener('click', async (e) => {
          e.preventDefault();
          e.stopPropagation();
          try {
            await updatePluginSettings({
              model: profile.id,
              ...(profile.defaultReasoningEffort ? { effort: profile.defaultReasoningEffort } : {}),
            });
            try {
              pageWin.localStorage.setItem('reados.model', JSON.stringify(profile.id));
            } catch {
              // ignore storage quota errors
            }
            const reactBtn = Array.from(nativeList.querySelectorAll<HTMLButtonElement>('button[data-model-id]')).find(
              (b) => b.getAttribute('data-model-id') === profile.id,
            );
            if (reactBtn) {
              reactBtn.click();
            } else {
              pageWin.dispatchEvent(new pageWin.Event('reados:model-access-refresh'));
              this.scheduleSync();
            }
          } catch (err) {
            console.warn('[reados-plugin] failed switching BYOK model:', err);
          }
        });

        itemsWrap.appendChild(btn);
      }
    }

    col.appendChild(itemsWrap);

    const foot = document.createElement('div');
    foot.className = 'reados-byok-col-foot';
    foot.textContent = '选中后所有对话走自有网关 · 零消耗 ReadOS 官方 AI 额度';
    col.appendChild(foot);
  }
}

export const modelPickerDom = new ModelPickerDomController();
