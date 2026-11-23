import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, ModuleProjectRuntime, ProjectPluginRegistry, keepProjectSessionPreloaded, parseModuleProject} from '../src/module';
import {SessionTransport} from '../src/session';
import {FakeContext} from './processor-fakes';

/** A runtime and its Session, as far as the preloader reads them. */
function fakes() {
  const sessionListeners = new Set<(event: {type: string}) => void>();
  const runtimeListeners = new Set<() => void>();
  const session = (preload: () => Promise<void>) => ({
    preload: vi.fn(preload),
    subscribe: (listener: (event: {type: string}) => void) => { sessionListeners.add(listener); return () => sessionListeners.delete(listener); },
  });
  const runtime = {session: undefined as ReturnType<typeof session> | undefined,
    subscribe: (listener: () => void) => { runtimeListeners.add(listener); return () => runtimeListeners.delete(listener); }};
  const join = () => { for (const listener of [...sessionListeners]) listener({type: 'participants'}); };
  const rebuild = () => { for (const listener of [...runtimeListeners]) listener(); };
  return {session, runtime, join, rebuild, sessionListeners};
}

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
afterEach(() => { vi.useRealTimers(); });

describe('keepProjectSessionPreloaded (DEC-094)', () => {
  it('preloads when members join and follows the Session a rebuild makes, until released', async () => {
    const {session, runtime, join, rebuild, sessionListeners} = fakes();
    const first = session(async () => {});
    runtime.session = first;
    const stop = keepProjectSessionPreloaded(runtime as unknown as ModuleProjectRuntime);
    await settle();
    expect(first.preload).toHaveBeenCalledTimes(1);
    join(); join();
    await settle();
    // Two joins in one turn are one preload.
    expect(first.preload).toHaveBeenCalledTimes(2);
    const second = session(async () => {});
    runtime.session = second;
    rebuild();
    await settle();
    expect(second.preload).toHaveBeenCalledTimes(1);
    stop();
    expect(sessionListeners.size).toBe(0);
    join();
    await settle();
    expect(second.preload).toHaveBeenCalledTimes(1);
  });

  it('asks again after a transient failure, and reports one that lasts or is not transient', async () => {
    vi.useFakeTimers();
    const {session, runtime} = fakes();
    const notReady = Object.assign(new Error('not yet'), {code: 'not-ready'});
    const failing = session(async () => { throw notReady; });
    runtime.session = failing;
    const onError = vi.fn();
    keepProjectSessionPreloaded(runtime as unknown as ModuleProjectRuntime, {transient: error => (error as {code?: string}).code === 'not-ready', onError});
    for (let round = 0; round < 25; round++) await vi.advanceTimersByTimeAsync(100);
    // The first preload and twenty retries, then one report.
    expect(failing.preload).toHaveBeenCalledTimes(21);
    expect(onError).toHaveBeenCalledTimes(1);
    const broken = session(async () => { throw new Error('broken'); });
    runtime.session = broken;
    const other = vi.fn();
    keepProjectSessionPreloaded(runtime as unknown as ModuleProjectRuntime, {transient: () => false, onError: other});
    await vi.advanceTimersByTimeAsync(0);
    expect(other).toHaveBeenCalledWith(new Error('broken'));
  });
});

describe('a runtime made with preload (DEC-094)', () => {
  it('preloads the Session of the graph it restores, and stops when disposed', async () => {
    const preload = vi.spyOn(SessionTransport.prototype, 'preload');
    const audio = new FakeContext();
    const runtime = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins: new ProjectPluginRegistry(), preload: true});
    await runtime.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'empty', contexts: [{id: 'root'}], modules: [], connections: []}));
    await settle();
    expect(preload).toHaveBeenCalledTimes(1);
    runtime.dispose();
    const plain = new ModuleProjectRuntime({audio: new ModuleAudioEnvironment({context: audio as unknown as BaseAudioContext}), plugins: new ProjectPluginRegistry()});
    await plain.restore(parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'empty', contexts: [{id: 'root'}], modules: [], connections: []}));
    await settle();
    expect(preload).toHaveBeenCalledTimes(1);
    plain.dispose();
    preload.mockRestore();
  });
});
