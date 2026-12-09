import { pageWin } from './page-window.ts';

export interface BusEventRecord {
  cursor: number;
  id: string;
  method: string;
  params: Record<string, unknown>;
  createdAt: number;
}

type Subscriber = (event: BusEventRecord) => void;

export class BrowserThreadEventBus {
  private readonly seqByThread = new Map<string, number>();
  private readonly historyByThread = new Map<string, BusEventRecord[]>();
  private readonly subscribersByThread = new Map<string, Set<Subscriber>>();
  private readonly maxHistoryPerThread = 600;

  seed(threadId: string, cursor: number): void {
    const prev = this.seqByThread.get(threadId) ?? 0;
    if (Number.isSafeInteger(cursor) && cursor > prev) {
      this.seqByThread.set(threadId, cursor);
    }
  }

  cursorOf(threadId: string): number {
    return this.seqByThread.get(threadId) ?? 0;
  }

  emit(threadId: string, method: string, params: Record<string, unknown> = {}): BusEventRecord {
    const nextCursor = (this.seqByThread.get(threadId) ?? 0) + 1;
    this.seqByThread.set(threadId, nextCursor);
    const record: BusEventRecord = {
      cursor: nextCursor,
      id: String(nextCursor),
      method,
      params,
      createdAt: Date.now(),
    };
    let history = this.historyByThread.get(threadId);
    if (!history) {
      history = [];
      this.historyByThread.set(threadId, history);
    }
    history.push(record);
    if (history.length > this.maxHistoryPerThread) {
      history.splice(0, history.length - this.maxHistoryPerThread);
    }

    const subs = this.subscribersByThread.get(threadId);
    if (subs) {
      for (const listener of [...subs]) {
        try {
          listener(record);
        } catch {
          // ignore failing subscriber
        }
      }
    }
    return record;
  }

  replayAfter(threadId: string, afterEventId?: string | null): BusEventRecord[] {
    const history = this.historyByThread.get(threadId) ?? [];
    if (!afterEventId || !/^\d+$/.test(afterEventId)) return [];
    const afterCursor = Number(afterEventId);
    if (!Number.isSafeInteger(afterCursor) || afterCursor < 0) return [];
    return history.filter((item) => item.cursor > afterCursor);
  }

  subscribe(threadId: string, listener: Subscriber): () => void {
    let subs = this.subscribersByThread.get(threadId);
    if (!subs) {
      subs = new Set<Subscriber>();
      this.subscribersByThread.set(threadId, subs);
    }
    subs.add(listener);
    return () => {
      const current = this.subscribersByThread.get(threadId);
      if (!current) return;
      current.delete(listener);
      if (current.size === 0) {
        this.subscribersByThread.delete(threadId);
      }
    };
  }
}

export class LocalThreadEventSource implements EventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;

  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSED = 2;

  readyState: number = LocalThreadEventSource.CONNECTING;
  readonly url: string;
  readonly withCredentials = false;

  onopen: ((this: EventSource, ev: Event) => any) | null = null;
  onmessage: ((this: EventSource, ev: MessageEvent<any>) => any) | null = null;
  onerror: ((this: EventSource, ev: Event) => any) | null = null;

  private readonly listeners = new Map<string, Set<EventListenerOrEventListenerObject>>();
  private unsubscribeBus: (() => void) | null = null;
  private opened = false;

  constructor(url: string, bus: BrowserThreadEventBus, threadId: string, afterEventId?: string | null) {
    this.url = url;
    this.unsubscribeBus = bus.subscribe(threadId, (event) => {
      if (this.readyState === LocalThreadEventSource.CLOSED) return;
      this.dispatchBusEvent(event);
    });

    queueMicrotask(() => {
      if (this.readyState === LocalThreadEventSource.CLOSED) return;
      this.readyState = LocalThreadEventSource.OPEN;
      this.opened = true;
      const openEvent = new pageWin.Event('open');
      this.onopen?.call(this as unknown as EventSource, openEvent);
      this.emitDomEvent('open', openEvent);

      const missed = bus.replayAfter(threadId, afterEventId);
      for (const item of missed) {
        this.dispatchBusEvent(item);
      }
    });
  }

  private dispatchBusEvent(record: BusEventRecord): void {
    if (!this.opened) return;
    const payload = JSON.stringify({
      method: record.method,
      params: record.params,
    });
    const ev = new pageWin.MessageEvent('message', {
      data: payload,
      lastEventId: String(record.cursor),
      origin: typeof pageWin !== 'undefined' ? pageWin.location.origin : '',
    });
    this.onmessage?.call(this as unknown as EventSource, ev);
    this.emitDomEvent('message', ev);
  }

  private emitDomEvent(type: string, ev: Event): void {
    const set = this.listeners.get(type);
    if (!set) return;
    for (const listener of [...set]) {
      try {
        if (typeof listener === 'function') {
          listener.call(this, ev);
        } else {
          listener.handleEvent(ev);
        }
      } catch {
        // ignore listener exception
      }
    }
  }

  close(): void {
    if (this.readyState === LocalThreadEventSource.CLOSED) return;
    this.readyState = LocalThreadEventSource.CLOSED;
    this.unsubscribeBus?.();
    this.unsubscribeBus = null;
    this.listeners.clear();
  }

  addEventListener<K extends keyof EventSourceEventMap>(
    type: K,
    listener: (this: EventSource, ev: EventSourceEventMap[K]) => any,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | ((ev: any) => any) | null): void {
    if (!listener) return;
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener as EventListenerOrEventListenerObject);
  }

  removeEventListener<K extends keyof EventSourceEventMap>(
    type: K,
    listener: (this: EventSource, ev: EventSourceEventMap[K]) => any,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | ((ev: any) => any) | null): void {
    if (!listener) return;
    this.listeners.get(type)?.delete(listener as EventListenerOrEventListenerObject);
  }

  dispatchEvent(event: Event): boolean {
    this.emitDomEvent(event.type, event);
    return true;
  }
}

export const sharedThreadEventBus = new BrowserThreadEventBus();
