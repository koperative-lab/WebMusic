// ============================================================================
// AudioPlaylist — N clips IN SEQUENCE. The family already covered one clip
// (AudioClipPlayer) and N clips AT ONCE (AudioMixer, one shared start anchor);
// this is the third cardinality, and the one every track list, lesson sequence
// and take list needs.
//
// Two structural facts drive the design:
//   * An AudioClipPlayer binds its clip for life, so a queue cannot reuse one
//     player across entries — it builds one per entry and disposes it on the
//     way out.
//   * A player that creates its own AudioContext also closes it on dispose,
//     and browsers cap contexts at roughly six. The queue therefore owns ONE
//     context and hands it to every player and every decode, which is also
//     what keeps it alive across an advance.
//
// Loading is INJECTED rather than imported: this layer may not reach
// `play/api`, the same constraint that makes the media engine take a
// `mediaAdapterFactory` from its host. `<audio-playlist>` supplies
// `loadClipFromUrl`; a code-only host passes its own loader or pre-loaded
// clips.
// ============================================================================

import {EventEmitter, type AudioClip, type AudioFormat} from '../../core';
import {AudioClipPlayer, type PlayerEngineKind} from './player';
import type {MediaPlaybackAdapterFactory} from './engines/media-engine';
import {createWebAudioContext, resumeAudioContext} from '@webmusic/kernel/audio-context';
import {AudioOutputPort, holdOfflineRender, isOfflineModuleContext} from '@webmusic/kernel/module';
import {createTickSource, type TickSource} from '@webmusic/kernel/tick';

/** One queue entry: an already-decoded clip, or a URL to resolve on demand. */
export interface AudioPlaylistEntry {
  id: string;
  label?: string;
  clip?: AudioClip;
  src?: string;
  /** Keep only the URL and stream it through the media engine (no decode). */
  streaming?: boolean;
  /** Explicit format hint, when the URL extension is missing or wrong. */
  format?: AudioFormat;
}

/** How far an entry has got. Drives per-row state in a presenter. */
export type AudioPlaylistEntryStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface AudioPlaylistOptions {
  entries?: readonly AudioPlaylistEntry[];
  /** Shared by every entry's player and decode. One is created if omitted. */
  audioContext?: AudioContext;
  destination?: AudioNode;
  /** Restart at the first entry after the last one ends. Default false. */
  loop?: boolean;
  /**
   * Resolve the NEXT entry's clip while the current one plays. Default true.
   * This covers fetch and decode — the dominant cost; the per-entry audio
   * graph is still built when that entry starts.
   */
  prefetch?: boolean;
  /** Go on past an entry that cannot be loaded or played instead of stopping there. Default true. */
  skipFailed?: boolean;
  volume?: number;
  rate?: number;
  engine?: PlayerEngineKind;
  mediaAdapterFactory?: MediaPlaybackAdapterFactory;
  /**
   * Resolve a `src` entry into a clip. Required for `src` entries; entries
   * that already carry a `clip` never call it. `<audio-playlist>` passes
   * `loadClipFromUrl` from `@webmusic/audio/play`, threading the queue's own
   * context so the native `decodeAudioData` path stays available.
   */
  loadEntry?: (entry: AudioPlaylistEntry, context: AudioContext) => Promise<AudioClip>;
}

export interface AudioPlaylistEvents {
  /** A different entry became current — including the first one. */
  trackchange: {id: string; index: number; entry: AudioPlaylistEntry};
  /** One entry played to its natural end. The queue advances after this. */
  trackend: {id: string; index: number};
  /** The last entry ended and the queue is not looping. */
  playlistend: void;
  timeupdate: {seconds: number; duration: number; progress: number};
  /** An entry's load state changed — repaint the row. */
  statuschange: {id: string; status: AudioPlaylistEntryStatus};
  /** The selected entry could not be loaded or played, or failed while it played. Told once for each start of it; one that is only fetched ahead shows by its status. */
  error: Error;
}

interface EntryState {
  entry: AudioPlaylistEntry;
  status: AudioPlaylistEntryStatus;
  clip?: AudioClip;
  loading?: Promise<AudioClip | undefined>;
  error?: Error;
}

/**
 * Sequential player over an ordered set of entries. It satisfies the shared
 * `PlayerLike` surface (play/pause/stop/seek/on/dispose), so a view or meter
 * can bind to the queue itself rather than to whichever entry is current.
 */
export class AudioPlaylist {
  private readonly emitter = new EventEmitter<AudioPlaylistEvents>();
  private readonly subscribers = new Set<() => void>();
  /** Told what `trackchange` cannot say: that no entry is current any more. */
  private readonly selectionObservers = new Set<() => void>();
  /** The current entry is being taken out of the queue. */
  private removing = false;
  private readonly options: AudioPlaylistOptions;
  private states: EntryState[] = [];
  private context: AudioContext | null = null;
  private ownsContext = false;
  private player: AudioClipPlayer | null = null;
  private playerOff: Array<() => void> = [];
  /** What `trackchange` was told for: the player of the selected entry, or the entry itself where it was selected at rest. */
  private announced: AudioClipPlayer | EntryState | null = null;
  /** Queue bus every entry plays into; its port is the queue's one stable output. */
  private bus: GainNode | null = null;
  private busPort: AudioOutputPort | null = null;
  private currentIndex = -1;
  private wantsPlayback = false;
  /** The player told to play, until the queue is paused, stopped or moves on. */
  private started: AudioClipPlayer | null = null;
  /** The player whose end has been told, until it is moved or started again. */
  private endTold: AudioClipPlayer | null = null;
  private volume: number;
  private rate: number;
  private disposed = false;
  private loopEnabled: boolean;
  private prefetchEnabled: boolean;
  private skipFailed: boolean;
  /** Invalidates async work that resumes after the queue moved on. */
  private generation = 0;
  private playRequest: {generation: number; promise: Promise<void>} | null = null;
  /** The search for an entry that can be played: a preparation and a start share it. */
  private search: {generation: number; promise: Promise<AudioClipPlayer | undefined>} | null = null;
  /** Entries that failed in this pass, which tries each once: since the last request, or since one was played to its end. */
  private readonly failed = new Set<EntryState>();
  /** The failure its player told last; the start that failed with it does not tell it again. */
  private told: unknown;
  /** The list was played to its end, until the next start or move: where its last entry came to it, and how long that was. One that failed has come to none. */
  private playedOut: {readonly end: number; readonly length: number} | null = null;
  /** The queue goes on to the selected entry by itself, and who keeps time with it has not begun there. */
  private entering = false;
  private readonly readyListeners = new Set<() => unknown>();
  /** The ticks of an offline render the queue plays in, while an entry is to come. */
  private renderTicks: TickSource | null = null;
  /** Clip-relative position requested before the selected entry has a player. */
  private pendingSeek: {seconds: number} | {fraction: number} | null = null;

  constructor(options: AudioPlaylistOptions = {}) {
    this.options = {...options};
    this.loopEnabled = options.loop ?? false;
    this.prefetchEnabled = options.prefetch ?? true;
    this.skipFailed = options.skipFailed ?? true;
    this.volume = options.volume ?? 1;
    this.rate = options.rate ?? 1;
    this.states = normalizeEntries(options.entries ?? []);
    if (options.audioContext) this.context = options.audioContext;
    if (this.states.length > 0) this.currentIndex = 0;
  }

  // --- queue ---

  get entries(): readonly AudioPlaylistEntry[] {
    return this.states.map((state) => state.entry);
  }

  /**
   * Replace the queue. The current entry keeps playing when it survives the
   * change (matched by id), so re-rendering a list does not interrupt audio.
   * Without it the queue stops at its new first entry.
   */
  setEntries(entries: readonly AudioPlaylistEntry[]): void {
    if (this.disposed) return;
    const currentState = this.states[this.currentIndex];
    const currentId = currentState?.entry.id;
    const previous = new Map(this.states.map((state) => [state.entry.id, state]));
    this.states = normalizeEntries(entries).map((state) => {
      const carried = previous.get(state.entry.id);
      // Keep a resolved clip across a re-render; drop it when the source moved.
      if (carried && sameSource(carried.entry, state.entry)) {
        // Pending loads write to this object, including across label changes.
        carried.entry = state.entry;
        return carried;
      }
      return state;
    });
    const nextIndex = currentId ? this.states.findIndex((s) => s.entry.id === currentId) : -1;
    if (nextIndex >= 0 && this.states[nextIndex] === currentState) {
      this.currentIndex = nextIndex;
      this.notify();
      return;
    }
    const resume = nextIndex >= 0 && this.wantsPlayback;
    const generation = ++this.generation;
    // Changed sources replace their player; removed entries stop the queue.
    this.currentIndex = nextIndex >= 0 ? nextIndex : this.states.length > 0 ? 0 : -1;
    this.wantsPlayback = this.entering = resume;
    this.pendingSeek = null;
    this.teardownPlayer();
    if (generation !== this.generation || this.disposed) return;
    if (resume || !currentState) {
      this.notify();
      if (resume && generation === this.generation && !this.disposed) void this.play().catch((error: unknown) => this.emitError(error));
      return;
    }
    this.removing = nextIndex < 0;
    this.tellSelection();
    this.removing = false;
  }

  /** Announce the entry that has become current and waits for a start, so a list repaints its row, or that none is. */
  private tellSelection(): void {
    const {current: entry, currentIndex: index} = this;
    if (entry) {
      this.announced = this.states[index] ?? null;
      this.emit('trackchange', {id: entry.id, index, entry});
      return;
    }
    this.notify(this.selectionObservers);
    this.notify();
  }

  /** Whether there is no entry, and nothing to play. */
  get empty(): boolean {
    return this.states.length === 0;
  }

  get index(): number {
    return this.currentIndex;
  }

  get current(): AudioPlaylistEntry | undefined {
    return this.states[this.currentIndex]?.entry;
  }

  statusOf(id: string): AudioPlaylistEntryStatus {
    return this.states.find((state) => state.entry.id === id)?.status ?? 'idle';
  }

  /** The resolved clip for an entry, once it has loaded. */
  clipOf(id: string): AudioClip | undefined {
    return this.states.find((state) => state.entry.id === id)?.clip;
  }

  /** The clip currently loaded, if any. */
  get currentClip(): AudioClip | undefined {
    return this.states[this.currentIndex]?.clip;
  }

  /** Only the selected entry blocks the owner; speculative prefetch does not. */
  get loading(): boolean {
    return !this.disposed && this.states[this.currentIndex]?.status === 'loading';
  }

  /** Why the selected entry could not be loaded or played, cleared when that entry is retried or replaced. */
  get loadError(): Error | undefined {
    return this.disposed ? undefined : this.states[this.currentIndex]?.error;
  }

  // --- transport ---

  /**
   * Start the selected entry. `when` is an AudioContext time for a scheduled
   * start, the shared instant a Session arms its members for; omitted starts now.
   * An entry left at its end gives way to the next one; the last one begins again.
   */
  play(when?: number): Promise<void> {
    this.beginPass();
    // The browser grants sound only in the press itself: ask before anything is loaded, and also when an earlier start still waits for it.
    if (this.states.length > 0 && !this.playing) this.unlock();
    return this.start(when);
  }

  /**
   * Call this inside the user's press when the start comes later: the browser
   * grants sound only there. It asks for the context and for the elements the
   * streamed entries will play through, and starts nothing.
   */
  unlock(): void {
    if (this.disposed) return;
    try {
      const context = this.ensureContext();
      void resumeAudioContext(context).catch(() => {});
      this.player?.unlock();
      this.options.mediaAdapterFactory?.unlock?.(context);
    } catch { /* The start finds the same obstacle and says so. */ }
  }

  private start(when?: number): Promise<void> {
    if (this.disposed || this.states.length === 0) return Promise.resolve();
    this.wantsPlayback = true;
    this.playedOut = null;
    if (this.currentIndex < 0) this.currentIndex = 0;
    if (this.playRequest?.generation === this.generation) return this.playRequest.promise;
    let resolve!: () => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<void>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    const request = {generation: this.generation, promise};
    this.playRequest = request;
    if (this.context) holdOfflineRender(this.context, promise);
    this.followRender();
    // Publish before loaders or event listeners can reenter play.
    void this.playCurrent(request.generation, when).then(
      () => {
        if (this.playRequest === request) this.playRequest = null;
        resolve();
      },
      (error: unknown) => {
        if (this.playRequest === request) this.playRequest = null;
        if (request.generation === this.generation) this.rest();
        reject(error);
      },
    );
    return request.promise;
  }

  /**
   * Play in a borrowed AudioContext (a module scope's), so the queue and the
   * Session clock share one reference time. Accepted before the queue has
   * built audio; an unused owned context is released. A queue already playing
   * in another context cannot migrate and throws.
   */
  adoptAudioContext(context: AudioContext): void {
    if (this.disposed || this.context === context) return;
    if (this.context && (this.player || this.bus || !this.ownsContext)) {
      throw new Error('The playlist already plays in another AudioContext.');
    }
    const previous = this.context;
    this.context = context;
    this.ownsContext = false;
    if (previous) void previous.close().catch(() => {});
  }

  /**
   * Load the selected entry until it can play, without starting it: the
   * preparation a Session runs before a shared start. Where the queue skips, an
   * entry that cannot be played gives way to the next. Where none can, this
   * rejects with the failure of the selected entry and leaves it selected; the
   * next request may retry it. A list that has played out has nothing to prepare
   * until it is asked for something again.
   */
  async preload(): Promise<void> {
    if (this.disposed || this.states.length === 0 || this.playedOut && !this.following) return;
    if (this.currentIndex < 0) this.currentIndex = 0;
    const {generation} = this, selected = this.states[this.currentIndex]!;
    this.beginPass();
    if (await this.findPlayer() || generation !== this.generation) return;
    if (!this.wantsPlayback && this.isActiveState(selected)) {
      this.currentIndex = this.states.indexOf(selected);
      this.notify();
    }
    // A Session must not start over an entry that cannot be played.
    if (this.loadError) throw this.loadError;
  }

  pause(): void {
    this.generation++;
    this.wantsPlayback = this.entering = false;
    this.started = null;
    this.player?.pause();
    this.notify();
  }

  stop(): void {
    this.generation++;
    this.wantsPlayback = this.entering = false;
    this.started = this.endTold = this.playedOut = this.pendingSeek = null;
    this.player?.stop();
    this.notify();
  }

  /** Pause while it plays or waits to be heard, which gives a start up; play otherwise. */
  async toggle(): Promise<void> {
    if (this.playing || this.waiting) this.pause();
    else await this.play();
  }

  /** Move to the next entry, honouring list loop at the end. */
  async next(): Promise<void> {
    await this.goTo(this.currentIndex + 1, {wrap: this.loopEnabled});
  }

  /** Move to the previous entry, honouring list loop at the start. */
  async previous(): Promise<void> {
    await this.goTo(this.currentIndex - 1, {wrap: this.loopEnabled});
  }

  /** Jump to an entry by id (or index). Keeps playing if it was playing. */
  async select(target: string | number): Promise<void> {
    if (this.disposed) return;
    const index =
      typeof target === 'number'
        ? target
        : this.states.findIndex((state) => state.entry.id === target);
    if (!Number.isInteger(index) || index < 0 || index >= this.states.length) {
      throw new RangeError(`Playlist selection does not exist: ${String(target)}`);
    }
    await this.goTo(index, {wrap: false});
  }

  /** Move within the selected entry. Behind the end of a list that has played out there is nothing to go to: it goes on from an earlier place of its last entry only. */
  seek(seconds: number): void {
    if (this.disposed || this.currentIndex < 0) return;
    if (this.playedOut && !this.following && seconds >= this.playedOut.end) return;
    this.endTold = this.playedOut = null;
    if (this.player) this.player.seek(seconds);
    else this.pendingSeek = {seconds};
    this.notify();
  }

  seekFraction(fraction: number): void {
    if (this.disposed || this.currentIndex < 0) return;
    const {duration} = this, at = Math.max(0, Math.min(1, fraction));
    if (!this.player && duration > 0) { this.seek(at * duration); return; }
    this.endTold = this.playedOut = null;
    if (this.player) this.player.seekFraction(fraction);
    else this.pendingSeek = {fraction: at};
    this.notify();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, volume);
    this.player?.setVolume(this.volume);
  }

  setRate(rate: number): void {
    this.rate = Math.max(0.25, Math.min(4, rate));
    this.player?.setRate(this.rate);
  }

  /** Change list looping without replacing the active entry or its cache. */
  setLoop(loop: boolean): void {
    if (this.disposed) return;
    this.loopEnabled = loop;
    this.followRender();
    if (this.playing) this.schedulePrefetch();
  }

  /** Disabling affects future prefetches; an in-flight load may still cache its result. */
  setPrefetch(prefetch: boolean): void {
    if (this.disposed) return;
    this.prefetchEnabled = prefetch;
    if (prefetch && this.playing) this.schedulePrefetch();
  }

  /** The next entry that fails follows this policy, including one that is loading. */
  setSkipFailed(skipFailed: boolean): void {
    if (this.disposed) return;
    this.skipFailed = skipFailed;
  }

  // --- getters ---

  /** The selected entry plays, or has come to its end and the browser is about to say so: the queue goes on with that. */
  get playing(): boolean {
    const {player} = this;
    return player !== null && (player.playing || this.wantsPlayback && this.started === player && !this.playRequest && player.ended);
  }

  /** Asked to play and silent: an entry is still loaded, prepared or started, or its stream has run out of data. */
  get waiting(): boolean {
    return this.wantsPlayback && !(this.playing && !this.player!.waiting);
  }

  /**
   * Whether nothing is left to play: the list has been played to its end, or
   * its last entry stands at its own. The next `play()` begins that entry
   * again. A list that loops never ends.
   */
  get ended(): boolean {
    if (this.player?.playing || this.following) return false;
    return this.playedOut !== null || (this.player ? this.player.ended : this.duration > 0 && this.seconds >= this.duration);
  }

  /** The selected entry's length as a Session reads it: `null` while it is unknown, `Infinity` for a live stream. */
  get durationSeconds(): number | null {
    return this.player ? this.player.durationSeconds : this.duration > 0 ? this.duration : null;
  }

  /** Seconds from a start or a move until the selected entry is heard. */
  get startLatencySeconds(): number { return this.player?.startLatencySeconds ?? 0; }

  get seconds(): number {
    if (this.player) return this.player.seconds;
    if (this.pendingSeek) return 'seconds' in this.pendingSeek
      ? this.pendingSeek.seconds : this.pendingSeek.fraction * this.duration;
    return 0;
  }

  get duration(): number {
    return this.player?.duration ?? (this.playedOut?.length || this.states[this.currentIndex]?.clip?.duration) ?? 0;
  }

  get progress(): number {
    const duration = this.duration;
    return duration > 0 ? this.seconds / duration : 0;
  }

  /** The entry's player, while one exists. Borrowed — never dispose it. */
  get activePlayer(): AudioClipPlayer | undefined {
    return this.player ?? undefined;
  }

  /** Data and graph borrowed by the central AudioPlayer and its followers. */
  get clip(): AudioClip | undefined { return this.currentClip; }
  get analyser(): AnalyserNode | undefined { return this.player?.analyser; }
  get clock() { return this.player?.clock; }

  /**
   * The queue's stable output (DEC-068): one bus every entry plays into, so a
   * tap or a route survives entry changes. Reading it prepares the bus.
   */
  get outputPort(): AudioOutputPort { return this.ensureBus().port; }
  /** The output port once an entry has played or {@link outputPort} was read; never prepares. */
  peekOutputPort(): AudioOutputPort | undefined { return this.busPort ?? undefined; }

  /** Queue capability for a borrowing player: another entry is selected, or none is left; `stopped` when the last one was taken away. */
  onTrackChange(notify: (stopped: boolean) => void): () => void {
    const tell = () => notify(this.removing);
    const off = this.on('trackchange', tell);
    this.selectionObservers.add(tell);
    return () => { off(); this.selectionObservers.delete(tell); };
  }

  /** Queue capability for a borrowing player: an entry that the queue goes on to by itself can be heard, and starts once what `notify` returns has settled. */
  onTrackReady(notify: () => unknown): () => void {
    if (this.disposed) return () => {};
    this.readyListeners.add(notify);
    return () => { this.readyListeners.delete(notify); };
  }

  /** Observe existing queue state without creating another player or timer. */
  subscribe(notify: () => void): () => void {
    if (this.disposed) return () => {};
    this.subscribers.add(notify);
    return () => { this.subscribers.delete(notify); };
  }
  onEnd(notify: () => void): () => void { return this.on('playlistend', notify); }
  onError(notify: (error: Error) => void): () => void { return this.on('error', notify); }

  // --- events ---

  on<K extends keyof AudioPlaylistEvents>(
    event: K,
    listener: (data: AudioPlaylistEvents[K]) => void,
  ): () => void {
    return this.emitter.on(event, listener);
  }

  off<K extends keyof AudioPlaylistEvents>(
    event: K,
    listener: (data: AudioPlaylistEvents[K]) => void,
  ): void {
    this.emitter.off(event, listener);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.wantsPlayback = false;
    this.teardownPlayer();
    this.renderTicks?.dispose();
    this.renderTicks = null;
    const port = this.busPort;
    const bus = this.bus;
    this.busPort = this.bus = null;
    try { port?.dispose(); } catch { /* Teardown continues. */ }
    try { bus?.disconnect(); } catch { /* Teardown continues. */ }
    this.notify();
    this.subscribers.clear();
    this.selectionObservers.clear();
    this.readyListeners.clear();
    this.emitter.removeAllListeners();
    if (this.context && this.ownsContext) {
      try {
        void this.context.close().catch(() => {});
      } catch {
        // A context that refuses to close must not block teardown.
      }
    }
    this.context = null;
  }

  // --- internals ---

  private ensureBus(): {bus: GainNode; port: AudioOutputPort} {
    if (this.disposed) throw new Error('AudioPlaylist is disposed');
    if (this.bus && this.busPort) return {bus: this.bus, port: this.busPort};
    const context = this.ensureContext();
    const bus = context.createGain();
    let port: AudioOutputPort;
    try {
      port = new AudioOutputPort(bus, {id: 'output', defaultDestination: this.options.destination ?? context.destination});
    } catch (error) {
      try { bus.disconnect(); } catch { /* Preserve the construction failure. */ }
      throw error;
    }
    this.bus = bus;
    this.busPort = port;
    // A borrowing player re-lists its ports when the queue's output appears.
    this.notify();
    return {bus, port};
  }

  private ensureContext(): AudioContext {
    if (this.context) return this.context;
    this.context = createWebAudioContext('AudioContext is not available in this environment');
    this.ownsContext = true;
    return this.context;
  }

  /**
   * An offline render runs ahead of all that the page hears of, the end of an
   * entry included. So the queue looks for that end at the render's own ticks
   * as long as an entry is to come, and the render stands still until that one
   * has been started. A browser that cannot stop a render for its ticks refuses
   * it, instead of leaving out every entry but the first.
   */
  private followRender(): void {
    const {context} = this;
    if (!context || !isOfflineModuleContext(context)) return;
    if (!this.wantsPlayback || !this.following) {
      this.renderTicks?.stop();
      return;
    }
    if (this.renderTicks?.running) return;
    this.renderTicks ??= createTickSource({context});
    this.renderTicks.start(() => {
      const {player} = this;
      if (player && this.playRequest?.generation !== this.generation && player.seconds >= player.duration) void this.onTrackEnd(player);
    });
  }

  private setStatus(state: EntryState, status: AudioPlaylistEntryStatus): void {
    if (state.status === status) return;
    state.status = status;
    if (this.isActiveState(state)) this.emit('statuschange', {id: state.entry.id, status});
  }

  /** Share each entry's load; a later playback request may retry a failure. */
  private async resolveClip(state: EntryState): Promise<AudioClip | undefined> {
    if (!this.isActiveState(state)) return undefined;
    if (state.clip) return state.clip;
    if (state.entry.clip) {
      state.clip = state.entry.clip;
      this.setStatus(state, 'ready');
      return state.clip;
    }
    if (state.loading) return state.loading;
    const pending = Promise.resolve().then(async () => {
      try {
        if (!this.isActiveState(state)) return undefined;
        const loadEntry = this.options.loadEntry;
        if (!state.entry.src) {
          throw new Error(`Playlist entry "${state.entry.id}" has neither clip nor src`);
        }
        if (!loadEntry) {
          throw new Error(
            `Playlist entry "${state.entry.id}" needs a loader: pass options.loadEntry, or give the entry a clip`,
          );
        }
        const clip = await loadEntry(state.entry, this.ensureContext());
        if (!this.isActiveState(state)) return undefined;
        state.clip = clip;
        this.setStatus(state, 'ready');
        return clip;
      } catch (error) {
        if (this.isActiveState(state)) {
          state.error = error instanceof Error ? error : new Error(String(error));
          this.setStatus(state, 'error');
          // One that is fetched ahead is tried again when its turn comes, and told then.
          if (this.isActiveState(state) && this.states[this.currentIndex] === state) this.emitError(error);
        }
        return undefined;
      } finally {
        if (state.loading === pending) state.loading = undefined;
      }
    });
    state.error = undefined;
    state.loading = pending;
    this.setStatus(state, 'loading');
    return pending;
  }

  private isActiveState(state: EntryState): boolean {
    return !this.disposed && this.states.includes(state);
  }

  private isCurrentPlayback(generation: number): boolean {
    return !this.disposed && generation === this.generation && this.wantsPlayback;
  }

  private async playCurrent(generation: number, when?: number): Promise<void> {
    while (this.isCurrentPlayback(generation)) {
      const player = await this.findPlayer();
      if (!this.isCurrentPlayback(generation)) return;
      // Left at its end, an entry has nothing more to play, and the next one takes the start.
      if (player?.ended && this.following) {
        if (this.endTold !== player && !this.tellTrackEnd(player, generation)) return;
        return this.advance(when);
      }
      // The first entry that can be played takes the start: at `when`, or now once that has passed.
      if (player && await this.startPlayer(player, generation, when)) return;
      if (!this.isCurrentPlayback(generation)) return;
      const onward = this.afterFailure();
      if (onward === 'end') return this.advance();
      if (onward === 'stop') return this.rest();
      this.selectNext();
    }
  }

  /** A request from outside tries every entry anew, unless one is under way that it joins. */
  private beginPass(): void {
    const {generation} = this;
    if (this.search?.generation !== generation && this.playRequest?.generation !== generation) this.failed.clear();
  }

  /** The entry behind the selected one. */
  private get following(): EntryState | undefined {
    return this.states[this.currentIndex + 1] ?? (this.loopEnabled ? this.states[0] : undefined);
  }

  /** Where playback goes from an entry that failed. */
  private afterFailure(): 'next' | 'end' | 'stop' {
    if (!this.skipFailed) return 'stop';
    const next = this.following;
    if (!next) return 'end';
    // Retrying is for a new request, also in a looping queue, rather than an endless chain.
    return this.failed.has(next) ? 'stop' : 'next';
  }

  private selectNext(): void {
    this.currentIndex = (this.currentIndex + 1) % this.states.length;
    this.entering = this.wantsPlayback;
    this.pendingSeek = null;
    this.notify();
  }

  /** Come to rest at the selected entry; the next play request starts from there. */
  private rest(): void {
    this.wantsPlayback = false;
    this.started = null;
    this.notify();
  }

  /**
   * The player of the selected entry, ready to start, or of the next one that
   * can be played where the queue skips. Nothing where no entry is left, whose
   * failures are marked and told by then, or where the queue was paused or
   * moved meanwhile.
   */
  private findPlayer(): Promise<AudioClipPlayer | undefined> {
    const {generation} = this;
    if (this.search?.generation === generation) return this.search.promise;
    let settle!: (result: Promise<AudioClipPlayer | undefined>) => void;
    const search = {generation, promise: new Promise<AudioClipPlayer | undefined>((resolve) => { settle = resolve; })};
    // Publish before loaders or event listeners can ask for it again.
    this.search = search;
    settle(this.searchPlayer(generation).finally(() => { if (this.search === search) this.search = null; }));
    return search.promise;
  }

  private async searchPlayer(generation: number): Promise<AudioClipPlayer | undefined> {
    while (generation === this.generation) {
      const player = await this.ensurePlayer(generation);
      if (generation !== this.generation) return undefined;
      if (player || this.afterFailure() !== 'next') return player;
      this.selectNext();
    }
    return undefined;
  }

  /** Build (or reuse) the player for the current entry, and warm it before anybody hears of it. */
  private async ensurePlayer(generation: number): Promise<AudioClipPlayer | undefined> {
    const state = this.states[this.currentIndex];
    if (!state) return undefined;
    const isSelected = () => generation === this.generation && this.states[this.currentIndex] === state;
    let player = this.player ?? undefined;
    const clip = player ? undefined : await this.resolveClip(state);
    if (!isSelected()) return undefined;
    if (!player && !clip) {
      this.failed.add(state);
      return undefined;
    }
    // A page without audio has no way out for any entry: that is told to the caller, and marks none.
    const context = this.ensureContext(), {bus} = this.ensureBus();
    if (!isSelected()) return undefined;
    this.told = undefined;
    try {
      // The entry is tried again: its last failure is over.
      state.error = undefined;
      this.setStatus(state, 'ready');
      if (!isSelected()) return undefined;
      if (clip) {
        player = new AudioClipPlayer(clip, {
          audioContext: context,
          volume: this.volume,
          rate: this.rate,
          destination: bus,
          ...(this.options.engine ? {engine: this.options.engine} : {}),
          ...(this.options.mediaAdapterFactory
            ? {mediaAdapterFactory: this.options.mediaAdapterFactory}
            : {}),
          // Deliberately NO loop: the buffer engine suppresses its ended callback
          // while looping, so a looping track player would never let the queue
          // advance. List loop is this controller's job.
        });
        this.installPlayer(player);
      }
      // It may take long until a stream has data: its entry is told meanwhile.
      if (player!.timingCapabilities.engine === 'media') this.announce(state);
      if (!isSelected() || this.player !== player) return undefined;
      // What a browser refuses to play it refuses here, so that no listener and no Session counts on the entry.
      if (context.state !== 'closed') await player!.preload();
    } catch (error) {
      // Another entry, or another player of this one, is none of its business.
      if (this.disposed || this.states[this.currentIndex] !== state || this.player !== (player ?? null)) return undefined;
      this.failEntry(state, error);
      this.teardownPlayer();
      this.report(error);
      return undefined;
    }
    if (!isSelected() || this.player !== player) return undefined;
    this.announce(state);
    return isSelected() ? player : undefined;
  }

  /** Tell that the entry is current, once for each player that it gets. One that was selected at rest is known, and only whoever plays the queue hears that it is made ready. */
  private announce(state: EntryState): void {
    const {announced} = this;
    if (announced === this.player) return;
    this.announced = this.player;
    if (announced === state) this.notify(this.selectionObservers);
    else this.emit('trackchange', {id: state.entry.id, index: this.currentIndex, entry: state.entry});
  }

  private installPlayer(player: AudioClipPlayer): void {
    this.player = player;
    this.playerOff = [
      player.on('timeupdate', (data) => this.emit('timeupdate', data)),
      player.on('end', () => { if (!this.renderTicks?.running) void this.onTrackEnd(player); }),
      player.on('error', (error) => this.onPlayerError(player, error)),
    ];
    const {pendingSeek} = this;
    this.pendingSeek = null;
    if (!pendingSeek) return;
    if ('seconds' in pendingSeek) player.seek(pendingSeek.seconds);
    else player.seekFraction(pendingSeek.fraction);
  }

  /** Start the entry's player. False where the entry has failed, and what follows it is for the caller. */
  private async startPlayer(player: AudioClipPlayer, generation: number, when?: number): Promise<boolean> {
    const state = this.states[this.currentIndex]!;
    this.told = undefined;
    this.started = player;
    this.endTold = null;
    let failure: {error: unknown} | undefined;
    try {
      if (await this.enter(player, generation)) await player.play(when);
      // A processor that dies while it is started tells that, and the start ends without a word.
      if (this.told && !player.playing) failure = {error: this.told};
    } catch (error) {
      failure = {error};
    }
    const isCurrent = this.isCurrentPlayback(generation) && this.player === player;
    if (!failure) {
      this.notify();
      if (isCurrent) this.schedulePrefetch();
      return true;
    }
    const {error} = failure, refused = this.refusesAll(error);
    if (isCurrent && !refused) {
      this.failEntry(state, error);
      this.teardownPlayer();
    }
    this.report(error);
    if (isCurrent && refused) this.rest();
    return refused;
  }

  /** Who keeps time with the queue begins together with an entry that it goes on to, now that this can be heard. False when that took the start over. */
  private async enter(player: AudioClipPlayer, generation: number): Promise<boolean> {
    if (!this.entering) return true;
    this.entering = false;
    // One observer cannot break queue state.
    await Promise.allSettled([...this.readyListeners].map(async (notify) => notify()));
    return this.player === player && this.isCurrentPlayback(generation);
  }

  /** What is refused to every entry is the fault of none: a start without a press, or in a context that was closed. */
  private refusesAll(error: unknown): boolean {
    return (error as {name?: string} | null)?.name === 'NotAllowedError' || this.context?.state === 'closed';
  }

  /** The entry cannot be played; the next request may try it again. */
  private failEntry(state: EntryState, error: unknown): void {
    this.failed.add(state);
    state.error = error instanceof Error ? error : new Error(String(error));
    this.setStatus(state, 'error');
  }

  /** Tell a failure, unless the player has told it already. */
  private report(error: unknown): void {
    if (error !== this.told) this.emitError(error);
    this.told = undefined;
  }

  /** The player tells a failure: one that silences it in the middle of its entry ends that as one that keeps it from being loaded. */
  private onPlayerError(player: AudioClipPlayer, error: Error): void {
    const {generation} = this, state = this.states[this.currentIndex];
    this.told = error;
    const broken = Boolean(state) && !player.playing && this.isCurrentPlayback(generation);
    if (broken && !this.refusesAll(error)) this.failEntry(state!, error);
    this.emitError(error);
    // A start under way sees to what follows.
    if (!broken || this.playRequest?.generation === generation || !this.isCurrentPlayback(generation)) return;
    const onward = this.refusesAll(error) ? 'stop' : this.afterFailure();
    if (onward !== 'stop') {
      void this.advance();
      return;
    }
    this.teardownPlayer();
    this.rest();
  }

  private teardownPlayer(): void {
    for (const off of this.playerOff) {
      try {
        off();
      } catch {
        // Unsubscribing must never block teardown.
      }
    }
    this.playerOff = [];
    const player = this.player;
    this.player = this.announced = this.started = this.endTold = this.playedOut = null;
    if (!player) return;
    try {
      player.dispose();
    } catch (error) {
      // dispose() rethrows its first cleanup failure; one bad entry must not
      // stop the queue from moving on.
      this.emitError(error);
    }
  }

  /** The selected entry was played to its end, and the next one follows. */
  private async onTrackEnd(player: AudioClipPlayer): Promise<void> {
    // The end may come behind the pause that found it: then the next start goes on from there, unless the list is over.
    const {generation} = this, running = this.started === player;
    if (!this.tellTrackEnd(player, generation)) return;
    if (running || !this.wantsPlayback && !this.following && player.ended) await this.advance();
  }

  /** Tell that the selected entry is over. False when somebody who heard of it has moved, paused or changed the queue. */
  private tellTrackEnd(player: AudioClipPlayer, generation: number): boolean {
    const state = this.states[this.currentIndex];
    this.endTold = player;
    this.failed.clear();
    if (state) this.emit('trackend', {id: state.entry.id, index: this.currentIndex});
    return !this.disposed && generation === this.generation && this.states[this.currentIndex] === state;
  }

  /** Auto-advance after an end or a failure: next entry, list loop, or stop. */
  private async advance(when?: number): Promise<void> {
    if (this.following) return this.moveTo((this.currentIndex + 1) % this.states.length, when);
    // End the old request before notifying observers; a playlistend listener
    // may explicitly retry now that its loader or source has recovered.
    this.generation++;
    this.wantsPlayback = false;
    this.pendingSeek = null;
    // A Session may go on behind this end, and still asks where it was.
    const {seconds = 0, duration = 0} = this.player ?? {}, failed = this.states[this.currentIndex]?.status === 'error';
    this.teardownPlayer();
    this.playedOut = {end: failed ? Infinity : seconds, length: Number.isFinite(duration) ? Math.max(seconds, duration) : seconds};
    this.emit('playlistend', undefined);
  }

  private async goTo(index: number, {wrap}: {wrap: boolean}): Promise<void> {
    if (this.disposed || this.states.length === 0) return;
    let target = index;
    if (target < 0) target = wrap ? this.states.length - 1 : 0;
    if (target >= this.states.length) {
      if (!wrap) return;
      target = 0;
    }
    this.failed.clear();
    await this.moveTo(target);
  }

  private async moveTo(target: number, when?: number): Promise<void> {
    const resume = this.wantsPlayback || this.playing;
    const generation = ++this.generation;
    this.currentIndex = target;
    this.wantsPlayback = this.entering = resume;
    this.pendingSeek = null;
    this.teardownPlayer();
    if (generation !== this.generation || this.disposed) return;
    if (!resume) {
      this.tellSelection();
      return;
    }
    await this.start(when);
  }

  /** Resolve the next entry's clip while the current one plays. */
  private schedulePrefetch(): void {
    if (!this.prefetchEnabled) return;
    const next = this.following;
    if (!next || next.clip || next.status === 'loading' || next.status === 'error') return;
    // Best-effort: a prefetch failure is reported through statuschange alone
    // and is retried when the entry actually becomes current.
    void this.resolveClip(next).catch(() => {});
  }

  private emit<K extends keyof AudioPlaylistEvents>(
    event: K,
    data: AudioPlaylistEvents[K],
  ): void {
    try {
      this.emitter.emit(event, data);
    } catch {
      // A faulty listener must not break the queue's own state machine.
    }
    this.notify();
  }

  private notify(observers = this.subscribers): void {
    this.followRender();
    for (const notify of [...observers]) {
      if (!observers.has(notify)) continue;
      try { notify(); } catch { /* One observer cannot break queue state. */ }
    }
  }

  private emitError(error: unknown): void {
    const normalized = error instanceof Error ? error : new Error(String(error));
    try {
      this.emitter.emit('error', normalized);
    } catch {
      // Same rule as above: listeners never break the queue.
    }
  }
}

function normalizeEntries(entries: readonly AudioPlaylistEntry[]): EntryState[] {
  const seen = new Set<string>();
  const states: EntryState[] = [];
  for (const entry of entries) {
    if (!entry?.id || seen.has(entry.id)) continue;
    seen.add(entry.id);
    states.push({entry, status: entry.clip ? 'ready' : 'idle', clip: entry.clip});
  }
  return states;
}

function sameSource(a: AudioPlaylistEntry, b: AudioPlaylistEntry): boolean {
  return a.src === b.src && a.clip === b.clip && a.streaming === b.streaming && a.format === b.format;
}

/** Create a sequential player over an ordered set of entries. */
export function createAudioPlaylist(options: AudioPlaylistOptions = {}): AudioPlaylist {
  return new AudioPlaylist(options);
}
