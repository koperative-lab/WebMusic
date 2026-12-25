// ============================================================================
// <audio-playlist> — N clips IN SEQUENCE. <audio-player> controls the queue
// and <audio-mixer> plays several at once; this is the queue: auto-advance on
// end, previous/next/select, list loop, and prefetch of the next entry. One
// AudioContext serves the whole queue, which stacked player tags cannot do.
//
// Attributes: src loop autoplay volume rate prefetch engine skip-failed
// Properties: .entries .playlist .player (central owner) .activePlayer .clip .analyser .currentTime
//             .playing .waiting
// Events (webaudio:*, {bubbles, composed}):
//   trackchange {id, index}  trackend {id, index}  playlistend
//   timeupdate {seconds, duration, progress}  seek {seconds, progress}  error
// CSS vars: --wapl-bg --wapl-fg --wapl-accent --wapl-active --wapl-muted --wapl-border --wapl-radius
// ============================================================================

import type {AudioClip} from '../../core';
import {
  AudioPlaylist,
  type AudioPlaylistEntry,
} from '../headless/playlist';
import type {AudioClipPlayer, PlayerEngineKind} from '../headless/player';
import type {AudioPlayer} from '../headless/audio-player';
import {AUDIO_PLAYER_OWNER, AudioPlayerConnection, type AudioPlayerTarget} from './internal/player-connection';
import {FailureLog} from './internal/failure-log';
import {observeModuleContext} from '@webmusic/kernel/element';
import {loadClipFromUrl} from '../../io/load';
import {formatTime} from '../core/format';
import {browserMediaAdapterFactory} from './internal/browser-media-adapter';
import {
  WebMusicElement,
  boolAttr,
  defineOnce,
  numAttr,
  upgradeProperties,
} from './internal/base';
import {StartWatch} from './internal/start-watch';
import {
  mountAudioPlaylistQueue,
  type AudioPlaylistQueueHandle,
  type AudioPlaylistQueueItem,
  type AudioPlaylistQueueState,
} from './internal/playlist-queue';
import {AUDIO_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

const ENGINES: ReadonlySet<string> = new Set(['auto', 'buffer', 'media']);

/** Detail of `webaudio:trackchange` and `webaudio:trackend`. */
export interface AudioPlaylistTrackDetail {
  id: string;
  index: number;
}

/**
 * Read entries from light-DOM children. Any element carrying `data-src` (or an
 * `<a href>`) is an entry, so the markup degrades to a plain list of links for
 * a reader without JavaScript:
 *
 * ```html
 * <audio-playlist>
 *   <li data-src="intro.mp3">Intro</li>
 *   <li data-src="verse.mp3" data-streaming>Verse</li>
 * </audio-playlist>
 * ```
 */
function entriesFromChildren(host: Element): AudioPlaylistEntry[] {
  const entries: AudioPlaylistEntry[] = [];
  for (const child of Array.from(host.children)) {
    const node = child as HTMLElement;
    const src = node.dataset?.src ?? node.getAttribute('href') ?? undefined;
    if (!src) continue;
    const label = node.dataset?.label ?? node.textContent?.trim();
    entries.push({
      // `||`, not `??`: an element with no id attribute reports '' rather
      // than undefined, which would otherwise become the entry's id.
      id: node.dataset?.id || node.id || src,
      ...(label ? {label} : {}),
      src,
      ...(node.dataset?.streaming !== undefined ? {streaming: true} : {}),
    });
  }
  return entries;
}

/** Read entries from the `src` attribute: a comma or whitespace separated list. */
function entriesFromSrc(value: string): AudioPlaylistEntry[] {
  return value
    .split(/[,\s]+/)
    .map((url) => url.trim())
    .filter(Boolean)
    .map((url) => ({id: url, src: url}));
}

/** Fall back to the file name so a row is never blank. */
function labelFor(entry: AudioPlaylistEntry): string {
  if (entry.label) return entry.label;
  const src = entry.src;
  if (!src) return entry.id;
  const name = src.split(/[?#]/)[0]!.split('/').pop();
  return name && name.length > 0 ? name : entry.id;
}

export class AudioPlaylistElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_PLAY_STYLE_CONTRACTS['audio-playlist'];
  static get observedAttributes(): string[] {
    return ['input', 'src', 'loop', 'autoplay', 'volume', 'rate', 'prefetch', 'engine', 'skip-failed'];
  }

  protected root?: ShadowRoot;
  private queue?: AudioPlaylist;
  private owner?: AudioPlayer;
  private readonly connection = new AudioPlayerConnection(
    this, (player) => this.attachPlayer(player), (error) => this.report(error),
  );
  private ui?: AudioPlaylistQueueHandle;
  private explicitEntries?: readonly AudioPlaylistEntry[];
  private compatibilityStyle?: HTMLStyleElement;
  private readonly subscribers = new Set<() => void>();
  /** What a streamed clip was found to last while it was the current one. */
  private readonly lengths = new WeakMap<AudioClip, number>();
  private readonly failures = new FailureLog();
  private autoplayed = false;
  private readonly startWatch = new StartWatch(this,
    () => ({waiting: this.waiting, context: this.queue?.peekOutputPort()?.context}), () => this.notifyUI());
  private offFns: Array<() => void> = [];
  private announcedLoading = false;
  private announcedLoadError?: Error;
  private announcedClip?: AudioClip;
  private announcedPlayer?: AudioClipPlayer;
  private sourceRevision = 0;
  /**
   * The context and node a lent scope gives the queue to play into: a scope
   * that is not a player's and names a default destination, as a graph's box
   * lends (DEC-084). Nested in a player, or alone, the queue keeps its own.
   */
  private lent?: {context: AudioContext; destination: AudioNode};

  protected override onMount(): void {
    this.own(() => { this.connection.disconnect(); this.teardown(); });
    upgradeProperties(this, ['entries', 'player']);
    if (!this.root) this.root = this.attachShadow({mode: 'open'});
    this.own(observeModuleContext(this, (scope) => {
      const destination = scope && !scope.capabilities.get(AUDIO_PLAYER_OWNER) ? scope.destination?.() : undefined;
      const next = destination ? {context: destination.context as AudioContext, destination} : undefined;
      if (next?.destination === this.lent?.destination) return;
      this.lent = next;
      // The queue is built on its context: a new one rebuilds it, stopped.
      if (this.queue) this.build();
    }));
    this.autoplayed = false;
    this.build();
    this.connection.connect();
    this.startAutoplay();
  }

  attributeChangedCallback(name?: string): void {
    if (!this.isConnected) return;
    if (name === 'input') { this.connection.refresh(); this.render(); return; }
    const queue = this.queue;
    if (!queue) return;
    // Only the inputs that define the queue itself rebuild it; the live knobs
    // apply in place so a change cannot interrupt playback.
    if (name === 'volume') queue.setVolume(numAttr(this, 'volume', 1));
    else if (name === 'rate') queue.setRate(numAttr(this, 'rate', 1));
    else if (name === 'loop') queue.setLoop(boolAttr(this, 'loop'));
    else if (name === 'prefetch') queue.setPrefetch(boolAttr(this, 'prefetch', true));
    else if (name === 'skip-failed') queue.setSkipFailed(boolAttr(this, 'skip-failed', true));
    else if (name === 'autoplay') {
      this.autoplayed = false;
      this.startAutoplay();
    } else if (name === 'src') this.applyEntries();
    else this.build();
  }

  // --- inputs ---

  /** Assign entries programmatically. Overrides `src` and light-DOM children. */
  set entries(entries: readonly AudioPlaylistEntry[] | undefined) {
    this.explicitEntries = entries;
    if (this.isConnected) this.applyEntries();
  }

  get entries(): readonly AudioPlaylistEntry[] {
    return this.queue?.entries ?? this.explicitEntries ?? [];
  }

  /** The controller, for hosts that want the full queue API. Borrowed. */
  get playlist(): AudioPlaylist | undefined {
    return this.queue;
  }

  /** The central playback owner; assignment borrows it without transferring disposal. */
  set player(player: AudioPlayerTarget | undefined) {
    this.connection.set(player);
    if (this.isConnected) this.render();
  }
  get player(): AudioPlayer | undefined { return this.connection.player; }

  /** The queue's current clip engine, retained for low-level integrations. */
  get activePlayer(): AudioClipPlayer | undefined { return this.queue?.activePlayer; }

  // --- PlayerLike facade (what <audio-view input="#id"> binds to) ---

  get clip(): AudioClip | undefined {
    return this.queue?.currentClip;
  }

  get loading(): boolean { return this.queue?.loading ?? false; }
  get loadError(): Error | undefined { return this.queue?.loadError; }

  get analyser(): AnalyserNode | undefined {
    const player = this.queue?.activePlayer;
    return player ? player.analyser : undefined;
  }

  get seconds(): number {
    return this.queue?.seconds ?? 0;
  }

  get currentTime(): number {
    return this.seconds;
  }

  get duration(): number {
    return this.queue?.duration ?? 0;
  }

  /** Whether it plays: the position moves. From a start until its first sound, and while a stream has no data, it is {@link waiting} instead. */
  get playing(): boolean {
    return this.queue !== undefined && this.queue.playing && !this.queue.waiting;
  }

  /** Whether it was asked to play and cannot be heard yet, or for a moment: an entry loads, or its stream has run out of data. */
  get waiting(): boolean {
    return this.queue?.waiting ?? false;
  }

  /** Index of the current entry, or -1 when the queue is empty. */
  get index(): number {
    return this.queue?.index ?? -1;
  }

  // --- transport ---

  async play(): Promise<void> {
    if (!this.owner && this.connection.requested) return;
    this.failures.renew();
    this.activateQueue();
    this.startWatch.press();
    const {commands} = this.connection;
    // A list that is over begins again at its start, where it takes the others of its player's Session along.
    if (commands && this.queue?.ended) commands.seek(0);
    await (commands ?? this.queue)?.play();
    this.notifyUI();
  }

  pause(): void {
    if (this.owner) this.connection.commands?.pause();
    else if (!this.connection.requested) this.queue?.pause();
    this.notifyUI();
  }

  stop(): void {
    if (this.owner) this.connection.commands?.stop();
    else if (!this.connection.requested) this.queue?.stop();
    this.notifyUI();
  }

  async next(): Promise<void> {
    this.activateQueue();
    await this.queue?.next();
  }

  async previous(): Promise<void> {
    this.activateQueue();
    await this.queue?.previous();
  }

  async select(target: string | number): Promise<void> {
    this.activateQueue();
    await this.queue?.select(target);
  }

  seek(seconds: number): void {
    if (this.owner) this.connection.commands?.seek(seconds);
    else if (!this.connection.requested) this.queue?.seek(seconds);
    this.notifyUI();
  }

  // --- internals ---

  private build(): void {
    this.teardown();
    const engineAttr = this.getAttribute('engine');
    const queue = new AudioPlaylist({
      entries: this.resolveEntries(),
      loop: boolAttr(this, 'loop'),
      prefetch: boolAttr(this, 'prefetch', true),
      skipFailed: boolAttr(this, 'skip-failed', true),
      volume: numAttr(this, 'volume', 1),
      rate: numAttr(this, 'rate', 1),
      ...(engineAttr && ENGINES.has(engineAttr) ? {engine: engineAttr as PlayerEngineKind} : {}),
      mediaAdapterFactory: browserMediaAdapterFactory,
      ...(this.lent ? {audioContext: this.lent.context, destination: this.lent.destination} : {}),
      // The controller may not reach `play/api`, so the element supplies the
      // loader — and threads the queue's own context into it, which is what
      // keeps native decodeAudioData available to every entry.
      loadEntry: (entry, context) =>
        loadClipFromUrl(entry.src ?? '', {
          context,
          ...(entry.format ? {format: entry.format} : {}),
          ...(entry.streaming ? {streaming: true} : {}),
        }),
    });
    this.queue = queue;

    this.offFns = [
      queue.on('trackchange', ({id, index}) => {
        this.notifyUI();
        this.dispatch('trackchange', {id, index} satisfies AudioPlaylistTrackDetail);
      }),
      queue.on('trackend', ({id, index}) =>
        this.dispatch('trackend', {id, index} satisfies AudioPlaylistTrackDetail),
      ),
      // Deliberately NOT webaudio:end: that name already means "one clip
      // finished" on <audio-player>, and overloading it would make the
      // two impossible to tell apart on a page carrying both.
      queue.on('playlistend', () => {
        this.notifyUI();
        this.dispatch('playlistend', undefined);
      }),
      queue.on('timeupdate', (data) => {
        this.notifyUI();
        this.dispatch('timeupdate', data);
      }),
      queue.on('statuschange', () => this.notifyUI()),
      queue.on('error', (error) => this.report(error)),
    ];

    this.offerQueue();
    this.render();
    this.notifyUI();
  }

  private attachPlayer(player: AudioPlayer | undefined): void {
    const previous = this.owner;
    this.owner = player;
    if (previous && previous.transport === this.queue) previous.setTransport(undefined);
    this.offerQueue();
    this.render();
    this.startAutoplay();
  }

  /** Let the linked player play the queue, unless it was given a clip in its place. */
  private offerQueue(): void {
    if (!this.connection.replaced) this.activateQueue();
  }

  private activateQueue(): void {
    if (this.owner && this.queue && this.owner.transport !== this.queue) this.owner.setTransport(this.queue);
  }

  /** `autoplay` starts the queue once, as soon as it has entries and the player it is linked to: both can come after the tag. */
  private startAutoplay(): void {
    if (this.autoplayed || !boolAttr(this, 'autoplay') || !this.queue?.entries.length || (this.connection.requested && !this.owner) || this.connection.replaced) return;
    this.autoplayed = true;
    void this.play().catch((error: unknown) => this.report(error));
  }

  private resolveEntries(): AudioPlaylistEntry[] {
    if (this.explicitEntries) return [...this.explicitEntries];
    const src = this.getAttribute('src');
    if (src) return entriesFromSrc(src);
    return entriesFromChildren(this);
  }

  private applyEntries(): void {
    if (!this.queue) return;
    this.queue.setEntries(this.resolveEntries());
    this.notifyUI();
    this.startAutoplay();
  }

  /**
   * The queue's interface, built from UI Kit objects (DEC-118). Linked to a
   * player it shows only the entries; the player shows the transport.
   */
  private render(): void {
    if (!this.root) return;
    this.ui?.destroy();
    this.ui = mountAudioPlaylistQueue(
      this.root,
      {
        snapshot: () => this.snapshot(),
        play: () => this.play(),
        pause: () => this.pause(),
        previous: () => this.previous(),
        next: () => this.next(),
        seek: (fraction) => this.seekFraction(fraction),
        select: (id) => this.select(id),
        subscribe: (notify) => {
          this.subscribers.add(notify);
          return () => this.subscribers.delete(notify);
        },
      },
      {transport: !this.connection.requested, onError: (error) => this.report(error)},
    );
    this.appendCompatibilityStyle();
  }

  private snapshot(): AudioPlaylistQueueState {
    const queue = this.queue;
    const currentId = queue?.current?.id;
    const items: AudioPlaylistQueueItem[] = (queue?.entries ?? []).map((entry) => {
      const status = queue?.statusOf(entry.id);
      const clip = entry.clip ?? queue?.clipOf(entry.id);
      const current = entry.id === currentId;
      const told = clip && clip.duration > 0 ? clip.duration : current ? queue?.duration ?? 0 : 0;
      if (told > 0 && clip && queue?.activePlayer?.clip === clip) this.lengths.set(clip, told);
      const length = told || (clip && this.lengths.get(clip)) || 0;
      return {
        id: entry.id,
        label: labelFor(entry),
        // A streamed entry's clip may not know its length; the current one's player does once its
        // metadata arrives, and the row keeps it. Until then it shows no duration rather than 0:00.
        ...(length > 0 ? {duration: formatTime(length)} : {}),
        active: current,
        ...(status === 'loading' || (current && this.startWatch.busy) ? {status: 'loading' as const} : status === 'error' ? {status} : {}),
      };
    });
    return {
      // Asked to play it offers Pause at once, which calls a start off that still waits.
      playing: this.playing || this.startWatch.pending,
      disabled: this.connection.requested && !this.owner,
      progress: queue?.progress ?? 0,
      duration: queue?.duration ?? 0,
      // Before the entry has a player a place is kept for it; a stream of unknown length has none.
      seekable: !queue?.activePlayer || queue.duration > 0,
      status: this.connection.requested && !this.owner
        ? {kind: 'waiting' as const, message: 'Waiting for the playback owner.'}
        : {kind: items.length ? 'ready' as const : 'waiting' as const, message: 'Waiting for playlist entries.'},
      items,
    };
  }

  /** Seek within the current entry and announce it, like the rest of the family. */
  private seekFraction(fraction: number): void {
    const queue = this.queue;
    if (!queue) return;
    if (queue.duration > 0) this.seek(fraction * queue.duration);
    else queue.seekFraction(fraction);
    this.notifyUI();
    this.dispatch('seek', {seconds: queue.seconds, progress: fraction});
  }

  /**
   * Re-append the ONE host style node — the queue's destroy() removes only its
   * own nodes, so a per-render style would accumulate. The queue's look is its
   * own stylesheet; this sizes the host only.
   */
  private appendCompatibilityStyle(): void {
    if (!this.root?.ownerDocument) return;
    if (!this.compatibilityStyle) {
      this.compatibilityStyle = this.root.ownerDocument.createElement('style');
      this.compatibilityStyle.textContent =
        ':host{display:block;box-sizing:border-box;inline-size:100%;min-inline-size:0;max-inline-size:100%}:host([hidden]){display:none}';
    }
    this.root.append(this.compatibilityStyle);
  }

  private teardown(): void {
    this.startWatch.stop();
    if (this.owner && this.owner.transport === this.queue) this.owner.setTransport(undefined);
    for (const off of this.offFns) {
      try {
        off();
      } catch {
        // Unsubscribing must never block teardown.
      }
    }
    this.offFns = [];
    this.ui?.destroy();
    this.ui = undefined;
    try {
      this.queue?.dispose();
    } catch (error) {
      this.report(error);
    }
    this.queue = undefined;
  }

  private notifyUI(): void {
    this.startWatch.follow();
    const clip = this.clip;
    if (clip !== this.announcedClip) {
      this.announcedClip = clip;
      this.dispatch('sourcechange', {clip, revision: ++this.sourceRevision});
    }
    const player = this.activePlayer;
    if (player !== this.announcedPlayer) {
      this.announcedPlayer = player;
      this.dispatch('playerchange', {player});
    }
    const loading = this.loading;
    const error = this.loadError;
    if (loading !== this.announcedLoading || error !== this.announcedLoadError) {
      this.announcedLoading = loading;
      this.announcedLoadError = error;
      this.dispatch('loadstatechange', {loading, error});
    }
    for (const notify of this.subscribers) notify();
  }

  /** A failure that arrives on several ways, as a queue's event and as the rejection of its start, is one event. */
  private report(error: unknown): void {
    if (this.failures.isNews(error)) this.dispatch('error', error instanceof Error ? error : new Error(String(error)));
  }

  private dispatch(type: string, detail: unknown): void {
    this.dispatchEvent(
      new CustomEvent(`webaudio:${type}`, {detail, bubbles: true, composed: true}),
    );
  }
}

/** Register `<audio-playlist>` (or a custom tag). Idempotent, SSR-safe. */
export function defineAudioPlaylistElement(tag = 'audio-playlist'): void {
  defineOnce(tag, AudioPlaylistElement);
}
