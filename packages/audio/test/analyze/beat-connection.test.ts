import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {createBeatConnection, type BeatSocket} from '../../src/analyze/headless/beat-connection';

class Socket extends EventTarget implements BeatSocket {
  readyState = 0;
  bufferedAmount = 0;
  readonly send = vi.fn<(text: string) => void>();
  readonly close = vi.fn(() => this.drop());
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  drop() {
    this.readyState = 3;
    this.dispatchEvent(new Event('close'));
  }
  receive(data: unknown) { this.dispatchEvent(new MessageEvent('message', {data})); }
}

function callbacks() {
  return {open: vi.fn(), close: vi.fn(), error: vi.fn(), message: vi.fn()};
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('network beat connection', () => {
  it('opens a validated WebSocket only on start and never queues disconnected beats', () => {
    const socket = new Socket(), handlers = callbacks();
    const construct = vi.fn();
    vi.stubGlobal('WebSocket', class { constructor(url: string) { construct(url); return socket; } });
    for (const bad of ['https://example.org', 'wss://', 'ws:/missing', 'ws://host/#x', 'ws://:99']) {
      expect(() => createBeatConnection(bad, handlers)).toThrow();
    }
    const url = 'wss://example.org/beat?room=test';
    const connection = createBeatConnection(url, handlers);
    expect(construct).not.toHaveBeenCalled();
    expect(connection.send('past')).toBe(false);
    connection.start();
    connection.start();
    expect(construct).toHaveBeenCalledExactlyOnceWith(url);
    expect(connection.send('waiting')).toBe(false);
    socket.receive('early');
    expect(handlers.message).not.toHaveBeenCalled();
    socket.open();
    socket.open();
    expect(handlers.open).toHaveBeenCalledOnce();
    expect(socket.send).not.toHaveBeenCalled();
    expect(connection.send('current')).toBe(true);
    expect(socket.send).toHaveBeenCalledExactlyOnceWith('current');
    connection.dispose();
    connection.dispose();
    connection.start();
    connection.reconnect();
    expect(construct).toHaveBeenCalledOnce();
    expect(socket.close).toHaveBeenCalledOnce();
    expect(handlers.close).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds both directions by UTF-8 bytes and drops backlogged sends', () => {
    const socket = new Socket(), handlers = callbacks();
    socket.open();
    const connection = createBeatConnection(() => socket, handlers);
    connection.start();
    expect(handlers.open).toHaveBeenCalledOnce();
    const allowed = '🎶'.repeat(4096);
    socket.receive(new ArrayBuffer(4));
    socket.receive(allowed + 'x');
    socket.receive(allowed);
    expect(handlers.message).toHaveBeenCalledExactlyOnceWith(allowed);
    expect(connection.send(allowed + 'x')).toBe(false);
    socket.bufferedAmount = 20000;
    expect(connection.send('skip')).toBe(false);
    socket.bufferedAmount = 0;
    expect(connection.send(allowed)).toBe(true);
    expect(socket.send).toHaveBeenCalledExactlyOnceWith(allowed);
    connection.dispose();
  });

  it('backs off through failed factory, stalled handshake and repeated losses, then resets', () => {
    const sockets: Socket[] = [], handlers = callbacks();
    const factory = vi.fn(() => {
      const socket = new Socket();
      sockets.push(socket);
      return socket;
    }).mockImplementationOnce(() => { throw new Error('Offline'); });
    const connection = createBeatConnection(factory, handlers);
    connection.start();
    expect(handlers.error).toHaveBeenCalledWith(expect.any(Error));
    vi.advanceTimersByTime(250);
    vi.advanceTimersByTime(5000);
    expect(sockets[0].close).toHaveBeenCalledOnce();
    expect(handlers.close).not.toHaveBeenCalled();
    expect(handlers.error).toHaveBeenCalledTimes(2);
    for (const wait of [500, 1000, 2000, 4000, 8000, 8000]) {
      const count = sockets.length;
      vi.advanceTimersByTime(wait - 1);
      expect(sockets).toHaveLength(count);
      vi.advanceTimersByTime(1);
      sockets[count].open();
      sockets[count].drop();
    }
    vi.advanceTimersByTime(8000);
    sockets.at(-1)!.open();
    vi.advanceTimersByTime(5100);
    const count = sockets.length;
    sockets.at(-1)!.drop();
    vi.advanceTimersByTime(250);
    expect(sockets).toHaveLength(count + 1);
    connection.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(['send', 'error', 'close', 'manual'])('retires stale callbacks and retries once after %s', reason => {
    const first = new Socket(), next = new Socket(), handlers = callbacks();
    const factory = vi.fn(() => next).mockReturnValueOnce(first);
    const add = vi.spyOn(first, 'addEventListener'), remove = vi.spyOn(first, 'removeEventListener');
    const connection = createBeatConnection(factory, handlers);
    connection.start();
    first.open();
    if (reason === 'send') {
      first.send.mockImplementationOnce(() => { throw new Error('Network down'); });
      expect(connection.send('dropped')).toBe(false);
    } else if (reason === 'manual') connection.reconnect();
    else first.dispatchEvent(new Event(reason));
    expect(handlers.close).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(250);
    next.open();
    for (const [type, callback] of add.mock.calls) {
      if (typeof callback === 'function') callback(new MessageEvent(type, {data: 'stale'}));
    }
    next.receive('new');
    expect(handlers.open).toHaveBeenCalledTimes(2);
    expect(handlers.close).toHaveBeenCalledOnce();
    expect(handlers.message).toHaveBeenCalledExactlyOnceWith('new');
    expect(next.send).not.toHaveBeenCalled();
    connection.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('honors teardown from a factory and from a synchronous open or close callback', () => {
    for (const at of ['factory', 'open', 'close']) {
      const socket = new Socket(), handlers = callbacks();
      socket.open();
      const connection = createBeatConnection(() => {
        if (at === 'factory') connection.dispose();
        return socket;
      }, handlers);
      handlers.open.mockImplementation(() => at === 'open' ? connection.dispose() : connection.reconnect());
      handlers.close.mockImplementation(() => connection.dispose());
      connection.start();
      expect(socket.close).toHaveBeenCalledOnce();
      expect(handlers.open).toHaveBeenCalledTimes(at === 'factory' ? 0 : 1);
      expect(handlers.close).toHaveBeenCalledTimes(at === 'close' ? 1 : 0);
      expect(vi.getTimerCount()).toBe(0);
    }
  });
});
