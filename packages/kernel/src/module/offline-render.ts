import {SessionTransport} from '../session';
import {ModuleContext} from './context';
import {createOfflineModuleEnvironment, type OfflineEnvironmentOptions} from './sinks';

/**
 * Options of `renderModuleGraph`: the offline environment, the root scope's ID,
 * the Session position to start from, and the graph to build.
 */
export interface ModuleGraphRenderOptions extends OfflineEnvironmentOptions {
  /** Root scope ID. Default `offline`. */
  id?: string;
  /** Session position the render starts from, in Session seconds. Default 0. */
  startSeconds?: number;
  /**
   * Build the graph in the offline scope: create modules (players, Racks,
   * effects) with this context, exactly as live. Return a cleanup to run
   * after rendering; modules left registered are not disposed for you.
   */
  build(scope: ModuleContext): void | (() => void) | Promise<void | (() => void)>;
}

/**
 * Realize a whole module graph offline (DEC-068): the graph is built in an
 * offline scope with its own Session, started on that Session, and rendered
 * once. Routes, Racks, inserts and Session scheduling are the live ones;
 * lookahead schedulers are ticked in rendered time, so the render runs faster
 * than real time without dropping events. The Session is disposed afterwards.
 */
export async function renderModuleGraph(options: ModuleGraphRenderOptions): Promise<AudioBuffer> {
  const offline = createOfflineModuleEnvironment(options);
  const {context} = offline;
  // The Session finds its end in rendered time too, at every step, and never by the page's timers: a render that nothing can stop outlasts it.
  const session = new SessionTransport(() => context.currentTime, {driftCheckIntervalMs: 0, tick: {intervalMs: 250,
    ...(typeof context.suspend === 'function' ? {context} : {createWorker: () => ({postMessage() {}, terminate() {}, addEventListener() {}})})}});
  const scope = new ModuleContext({id: options.id ?? 'offline', audio: offline.environment, session});
  let cleanup: void | (() => void) = undefined;
  try {
    cleanup = await options.build(scope);
    if (options.startSeconds) await session.seek(options.startSeconds);
    await session.play();
    return await offline.render();
  } finally {
    try { await session.stop(); } catch { /* The rendered result stands. */ }
    try { if (typeof cleanup === 'function') cleanup(); } finally { session.dispose(); }
  }
}
