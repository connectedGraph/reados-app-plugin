declare const unsafeWindow: (Window & typeof globalThis) | undefined;

/**
 * Returns the page's real MAIN-world Window object:
 * - Chrome MV3 `world: "MAIN"`: `window` directly.
 * - Tampermonkey sandbox (`@grant GM_*`): `unsafeWindow` cleanly exposes the page window.
 */
export const pageWin: Window & typeof globalThis = (() => {
  try {
    if (typeof unsafeWindow !== 'undefined' && unsafeWindow && typeof unsafeWindow.fetch === 'function') {
      return unsafeWindow;
    }
  } catch {
    // ignore restricted sandbox access
  }
  return window;
})();
