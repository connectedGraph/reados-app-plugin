import type { User } from '../contracts/index.ts';
import {
  broadcastRuntimeCounts,
  getPublicSettingsSnapshot,
  reportTabState,
  subscribeRuntimeCounts,
  subscribeSettingsUpdates,
  subscribeUserUpdates,
} from '../shared/bridge-core.ts';
import { BRIDGE_CHANNEL, type PublicPluginSettings, type RuntimeStatusSnapshot } from '../shared/protocol.ts';
import { pageWin } from './page-window.ts';

type StateListener = (state: {
  user: User | null;
  settings: PublicPluginSettings;
  active: boolean;
}) => void;

class AuthPluginGate {
  private user: User | null = null;
  private settings: PublicPluginSettings = getPublicSettingsSnapshot();
  private dilExtendedLoaded = false;
  private cachedBlobsCount = 0;
  private cloudFilesCount = 0;
  private cloudFoldersCount = 0;
  private localThreadsCount = 0;
  private readonly listeners = new Set<StateListener>();
  private lastNotifiedActive = false;

  constructor() {
    subscribeSettingsUpdates((next) => {
      const prevActive = this.lastNotifiedActive;
      this.settings = next;
      const nowActive = this.isActive();
      this.lastNotifiedActive = nowActive;
      this.notifyListeners();
      if (prevActive !== nowActive) {
        void this.pushTelemetry();
      }
    });
    subscribeRuntimeCounts((counts) => {
      this.cloudFilesCount = counts.cloudFilesCount;
      this.cloudFoldersCount = counts.cloudFoldersCount;
      this.localThreadsCount = counts.localThreadsCount;
      this.notifyListeners();
    });
    subscribeUserUpdates((rawUser) => {
      this.setUser(rawUser as User | null, false);
    });
    this.installHistoryRouteWatcher();
  }

  private installHistoryRouteWatcher(): void {
    const w = pageWin as unknown as Record<string, unknown>;
    if (w.__readosByokRouteWatcherInstalled) return;
    w.__readosByokRouteWatcherInstalled = true;

    const handleRouteChange = () => {
      const nowActive = this.isActive();
      if (nowActive !== this.lastNotifiedActive) {
        this.lastNotifiedActive = nowActive;
        this.notifyListeners();
        void this.pushTelemetry();
      } else {
        this.notifyListeners();
      }
    };

    try {
      const origPush = pageWin.history.pushState.bind(pageWin.history);
      pageWin.history.pushState = (...args: Parameters<History['pushState']>) => {
        origPush(...args);
        handleRouteChange();
      };
      const origReplace = pageWin.history.replaceState.bind(pageWin.history);
      pageWin.history.replaceState = (...args: Parameters<History['replaceState']>) => {
        origReplace(...args);
        handleRouteChange();
      };
      pageWin.addEventListener('popstate', handleRouteChange);
    } catch {
      // ignore read-only history environments
    }
  }

  getUser(): User | null {
    return this.user;
  }

  getSettings(): PublicPluginSettings {
    return this.settings;
  }

  isAppRoute(): boolean {
    let pathname = '';
    try {
      pathname = pageWin.location?.pathname || '';
    } catch {
      pathname = typeof window !== 'undefined' ? window.location.pathname : '';
    }
    if (!pathname) return true;
    // ReadOS automatically maps `/` (as well as `/app*`) to the workspace once logged in.
    // Stay strictly silent on `/admin*` (admin console) and whenever unauthenticated (`this.user === null`).
    return pathname !== '/admin' && !pathname.startsWith('/admin/');
  }

  /** Strict silence gate: UI shows ONLY when authenticated inside a ReadOS workspace route (`/` or `/app*`). */
  isAuthenticatedInApp(): boolean {
    return Boolean(this.user && this.user.id && this.isAppRoute());
  }

  /** Active runtime gate: BYOK interception is active ONLY when user explicitly opted in (`enabled: true`). */
  isActive(): boolean {
    return Boolean(this.user && this.user.id && this.settings.enabled && this.isAppRoute());
  }

  setDilExtendedLoaded(loaded: boolean): void {
    this.dilExtendedLoaded = loaded;
  }

  updateRuntimeCounts(
    counts: {
      cloudFilesCount?: number;
      cloudFoldersCount?: number;
      localThreadsCount?: number;
      cachedBlobsCount?: number;
    },
    broadcast = true,
  ): void {
    if (typeof counts.cloudFilesCount === 'number') this.cloudFilesCount = counts.cloudFilesCount;
    if (typeof counts.cloudFoldersCount === 'number') this.cloudFoldersCount = counts.cloudFoldersCount;
    if (typeof counts.localThreadsCount === 'number') this.localThreadsCount = counts.localThreadsCount;
    if (typeof counts.cachedBlobsCount === 'number') this.cachedBlobsCount = counts.cachedBlobsCount;
    if (broadcast) {
      broadcastRuntimeCounts({
        cloudFilesCount: this.cloudFilesCount,
        cloudFoldersCount: this.cloudFoldersCount,
        localThreadsCount: this.localThreadsCount,
      });
    }
  }

  getRuntimeCounts() {
    return {
      cloudFilesCount: this.cloudFilesCount,
      cloudFoldersCount: this.cloudFoldersCount,
      localThreadsCount: this.localThreadsCount,
      cachedBlobsCount: this.cachedBlobsCount,
      dilExtendedLoaded: this.dilExtendedLoaded,
    };
  }

  setUser(nextUser: User | null, broadcast = true): void {
    const prevId = this.user?.id ?? null;
    const prevActive = this.isActive();
    this.user = nextUser && typeof nextUser === 'object' && typeof nextUser.id === 'string' ? nextUser : null;
    const nextId = this.user?.id ?? null;
    const nowActive = this.isActive();
    if (broadcast) {
      try {
        pageWin.postMessage(
          { channel: BRIDGE_CHANNEL, direction: 'to-main', kind: 'USER_UPDATED', user: this.user },
          pageWin.location.origin,
        );
      } catch {
        // ignore
      }
    }
    if (prevId !== nextId || prevActive !== nowActive) {
      this.lastNotifiedActive = nowActive;
      this.notifyListeners();
      void this.pushTelemetry();
    }
  }

  subscribe(listener: StateListener): () => void {
    this.listeners.add(listener);
    try {
      listener({
        user: this.user,
        settings: this.settings,
        active: this.isActive(),
      });
    } catch {
      // ignore initial listener error
    }
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notifyListeners(): void {
    const snapshot = {
      user: this.user,
      settings: this.settings,
      active: this.isActive(),
    };
    for (const listener of [...this.listeners]) {
      try {
        listener(snapshot);
      } catch {
        // ignore failing listeners
      }
    }
  }

  async pushTelemetry(): Promise<void> {
    const user = this.user;
    let url = '';
    let pathname = '';
    try {
      url = pageWin.location.href;
      pathname = pageWin.location.pathname;
    } catch {
      url = typeof window !== 'undefined' ? window.location.href : '';
      pathname = typeof window !== 'undefined' ? window.location.pathname : '';
    }
    const snapshot: RuntimeStatusSnapshot = {
      url,
      pathname,
      authenticated: Boolean(user),
      active: this.isActive(),
      ...(user ? { userId: user.id, userName: user.name, userEmail: user.email } : {}),
      cloudFilesCount: this.cloudFilesCount,
      cloudFoldersCount: this.cloudFoldersCount,
      localThreadsCount: this.localThreadsCount,
      cachedBlobsCount: this.cachedBlobsCount,
      dilExtendedLoaded: this.dilExtendedLoaded,
      updatedAt: Date.now(),
    };
    await reportTabState(snapshot);
  }
}

export const authPluginGate = new AuthPluginGate();
