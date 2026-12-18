const events = ['open', 'message', 'close', 'error'] as const;
type SocketEvent = typeof events[number];

/** Each connection attempt owns a fresh endpoint, including its listeners and closure. */
export interface BeatSocket {
  readonly readyState: number;
  readonly bufferedAmount?: number;
  send(text: string): void;
  close(): void;
  addEventListener(type: SocketEvent, listener: (event: Event) => void): void;
  removeEventListener(type: SocketEvent, listener: (event: Event) => void): void;
}

/** Absolute ws:// or wss:// URL, or a factory for an owned WebSocket-compatible endpoint. */
export type BeatConnectionTarget = string | (() => BeatSocket);

export function validId(id: unknown): id is string {
  return typeof id === 'string' && id.length > 0 && id.length <= 96 && id.trim() === id;
}

// Nonces distinguish clock axes and socket lifetimes. The host authenticates peers.
export function incarnation() {
  return globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

interface Handlers {
  open(): void;
  message(text: string): void;
  close(): void;
  error(error: Error): void;
}

interface Attempt {
  retire(error?: Error): void;
  send(text: string): boolean;
}

const maxBytes = 16 * 1024;

export function fitsBeatMessage(text: unknown): text is string {
  // A UTF-16 code unit needs at most three bytes in UTF-8.
  return typeof text === 'string' && text.length <= maxBytes &&
    (text.length * 3 <= maxBytes || new TextEncoder().encode(text).length <= maxBytes);
}

function endpoint(target: BeatConnectionTarget): () => BeatSocket {
  if (typeof target === 'function') return target;
  if (typeof target !== 'string' || !/^wss?:\/\/[^/\\?#\s]/i.test(target) || target.includes('#')) {
    throw new TypeError('Beat synchronization needs an absolute ws:// or wss:// URL without a fragment.');
  }
  const url = new URL(target);
  if (!url.hostname || url.username || url.password) throw new TypeError('Invalid WebSocket address.');
  return () => new WebSocket(target);
}

/** Retire each connection before notifying the host. Beats are never queued across attempts. */
export function createBeatConnection(target: BeatConnectionTarget, handlers: Handlers) {
  const create = endpoint(target);
  let started = false, disposed = false;
  let active: Attempt | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = 250;

  function connect() {
    retry = undefined;
    if (disposed) return;
    let socket: BeatSocket | undefined;
    let opened: number | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;

    function retire(error?: Error) {
      if (active !== attempt) return;
      active = undefined;
      clearTimeout(timeout);
      if (socket) {
        for (const type of events) {
          try { socket.removeEventListener(type, listeners[type]); } catch { /* continue teardown */ }
        }
        try { if (socket.readyState < 2) socket.close(); } catch { /* already detached */ }
      }
      if (disposed) return;
      // An endpoint that repeatedly opens and drops must still back off.
      if (opened !== undefined && Date.now() - opened >= 5000) delay = 250;
      retry = setTimeout(connect, delay);
      delay = Math.min(delay * 2, 8000);
      if (opened !== undefined) handlers.close();
      if (!disposed && error) handlers.error(error);
    }

    const attempt: Attempt = {
      retire,
      send(text) {
        if (active !== attempt || !socket || opened === undefined || !fitsBeatMessage(text)) return false;
        try {
          if (socket.readyState !== 1) { retire(); return false; }
          if ((socket.bufferedAmount ?? 0) > maxBytes) return false;
          socket.send(text);
          return active === attempt;
        } catch (error) {
          retire(error instanceof Error ? error : new Error('Beat send failed.'));
          return false;
        }
      },
    };
    const listeners = {
      open() {
        if (active !== attempt || opened !== undefined || socket?.readyState !== 1) return;
        clearTimeout(timeout);
        opened = Date.now();
        handlers.open();
      },
      message(event: Event) {
        if (active !== attempt || opened === undefined) return;
        const text: unknown = (event as MessageEvent).data;
        if (fitsBeatMessage(text)) handlers.message(text);
      },
      close() { retire(); },
      error() { retire(new Error('Beat connection failed.')); },
    };
    active = attempt;
    try {
      socket = create();
      if (active !== attempt) { socket.close(); return; }
      timeout = setTimeout(() => retire(new Error('Beat connection timed out.')), 5000);
      for (const type of events) {
        if (active !== attempt) return;
        socket.addEventListener(type, listeners[type]);
      }
      if (socket.readyState === 1) listeners.open();
      else if (socket.readyState !== 0) retire(new Error('Beat endpoint is closed.'));
    } catch (error) {
      retire(error instanceof Error ? error : new Error('Beat connection failed.'));
    }
  }

  return {
    start() {
      if (disposed || started) return;
      started = true;
      connect();
    },
    send(text: string) { return active?.send(text) ?? false; },
    reconnect() { active?.retire(); },
    dispose() {
      disposed = true;
      clearTimeout(retry);
      active?.retire();
    },
  };
}
