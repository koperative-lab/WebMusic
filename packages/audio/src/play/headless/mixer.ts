// ============================================================================
// AudioMixer — the digital-audio analogue of Score's Rack. Coordinates
// several clips/players. Players it creates share one AudioContext; it
// proposes one future start to schedulable members. Each player keeps its own
// transport clock; borrowed players and media adapters may have weaker start
// guarantees. `add()` accepts any structural `PlayerLike`. Volume, mute and
// solo use a master gain factor applied to each member.
// ============================================================================

import {EventEmitter, type AudioClip} from '../../core';
import {InsertChain, type Effect} from '@webmusic/kernel/effect';
import {AudioOutputPort, createConnectionLease, type ConnectionLease, type ModuleContext, type ModuleHandle, type ModulePort} from '@webmusic/kernel/module';
import {AudioClipPlayer, type PlayerLike} from './player';
import type {MediaPlaybackAdapterFactory} from './engines/media-engine';
import {createWebAudioContext, resumeAudioContext} from '@webmusic/kernel/audio-context';
import {AudioPlayer, type AudioPlayerTransport} from './audio-player';
import type {TransportClockReader} from '@webmusic/kernel/transport';

/**
 * Scheduling headroom before the stems join, in seconds. Schedulable
 * AudioClipPlayer and AudioPlayer members receive one future AudioContext time
 * target. Actual alignment depends on each player and backend.
 */
const MIXER_START_LEAD_SECONDS = 0.06;
/** A stream is less than this away from the members it was started with, in seconds: as long as its offset is not known, and from then on. One that is further away was put there. */
const STREAM_STARTED_OFF_SECONDS = 1.5, STREAM_OFF_SECONDS = 0.5;
/** A stream this far from the members it was started with, in seconds, is really apart; less is what its clock leaves open. */
const STREAM_APART_SECONDS = 0.05;
/** How long a stream is read, in seconds, and how often at least, before its offset is known. */
const STREAM_READING_SECONDS = 0.6, STREAM_READINGS = 5;

export interface AudioMixerOptions {
  audioContext?: AudioContext;
  moduleContext?: ModuleContext;
  masterVolume?: number;
  destination?: AudioNode;
  effect?: Effect;
  mediaAdapterFactory?: MediaPlaybackAdapterFactory;
}

export interface MixerMemberInit {
  id: string;
  clip?: AudioClip;
  player?: PlayerLike;
  effect?: Effect;
  volume?: number;
}

/** Immutable requested mix state; effectiveVolume is the gain sent to a member. */
export interface AudioMixerMemberSnapshot {
  readonly id: string;
  readonly volume: number;
  readonly muted: boolean;
  readonly solo: boolean;
  readonly effectiveVolume: number;
}

export interface AudioMixerSnapshot {
  readonly masterVolume: number;
  readonly soloId: string | null;
  readonly members: readonly AudioMixerMemberSnapshot[];
}

export interface AudioMixerEvents {
  /** Mix or membership changed. Read snapshot() for the latest state. */
  change: void;
  end: void;
  memberEnd: {id: string};
  error: Error;
}

interface MixerMember {
  id: string;
  player: PlayerLike;
  ownsPlayer: boolean;
  volume: number;
  muted: boolean;
  offEnd: () => void;
  offSource: () => void;
  offTime: () => void;
  /** Whether it was heard when it was last looked at. */
  sounding: boolean;
  /** The last common start that it was part of, with its place there and its time. */
  run: number;
  from: number;
  at: number;
  /** What was read of its stream since it last started or moved, until its offset is known. */
  reading?: StreamReading | undefined;
  /** Seconds that a move of its stream takes beyond the latency it tells, as found. */
  late: number;
  sourceRevision: number;
  audio?: ConnectionLease;
}

interface StreamReading {
  /** Past this place, from this time on, it is heard. */
  readonly from: number;
  readonly at: number;
  since?: number;
  /** The furthest it was read ahead of the others, and in how many readings. */
  ahead: number;
  count: number;
  /** The offset that its last move was to take away. */
  readonly corrects?: number;
}

/** What a member's player may offer besides the control surface, as the players of this package do. */
type StreamingPlayer = PlayerLike & Pick<AudioPlayerTransport, 'clock' | 'durationSeconds' | 'waiting' | 'startLatencySeconds' | 'preload' | 'unlock'> & {readonly playbackRate?: number};

/** A stream that has run out of data, the place where it stands, and the members that stand there with it. */
interface Hold {readonly stream: MixerMember; from: number; readonly others: readonly MixerMember[]}

interface AudioChannel {
  source: AudioOutputPort;
  gain: GainNode;
  inserts: InsertChain;
  /** Post-insert channel output (`channel:<id>`), routed into the master bus. */
  output: AudioOutputPort;
  committed: boolean;
  route: ConnectionLease;
  lease: ConnectionLease;
  volume: number;
  muted: boolean;
}

let mixerModuleSequence = 0;

export class AudioMixer {
  private readonly options: AudioMixerOptions;
  private readonly emitter = new EventEmitter<AudioMixerEvents>();
  private readonly members = new Map<string, MixerMember>();
  private context: AudioContext | null = null;
  private masterVolume: number;
  private soloId: string | null = null;
  private readonly endedIds = new Set<string>();
  private generation = 0;
  /** The start under way: its generation, while its members are prepared and asked to play. */
  private starting = -1;
  private held?: Hold;
  private intent: 'playing' | 'paused' | 'stopped' = 'stopped';
  private disposed = false;
  private mixRevision = 0;
  private commandRevision = 0;
  private readonly channels = new Map<string, AudioChannel>();
  private master?: GainNode;
  private masterAnalyser?: AnalyserNode;
  private inserts?: InsertChain;
  private port?: AudioOutputPort;
  private preparingMaster = false;
  readonly module: ModuleHandle;

  /** Stable borrowed transport adapter. The mixer retains membership and graph ownership. */
  readonly transport: AudioPlayerTransport = (() => {
    const readSeconds = () => this.seconds;
    const readDuration = () => this.duration;
    const readPlaying = () => this.playing;
    const readLength = () => this.durationSeconds;
    const readClock = () => this.clock;
    const readWaiting = () => this.waiting;
    const readLatency = () => this.startLatencySeconds;
    const readAnalyser = () => this.masterAnalyser;
    const readPort = () => this.disposed ? undefined : this.port;
    return {
      peekOutputPort: readPort,
      get seconds() { return readSeconds(); },
      get duration() { return readDuration(); },
      get durationSeconds() { return readLength(); },
      get clock() { return readClock(); },
      get playing() { return readPlaying(); },
      get waiting() { return readWaiting(); },
      get startLatencySeconds() { return readLatency(); },
      get analyser() { return readAnalyser(); },
      preload: () => this.preload(), unlock: () => this.unlock(),
      play: (when?: number) => this.play(when), pause: () => this.pause(), stop: () => this.stop(),
      seek: (seconds: number) => this.seek(seconds),
      setVolume: (volume: number) => this.setMasterVolume(volume),
      subscribe: (notify: () => void) => this.on('change', notify),
      onEnd: (notify: () => void) => this.on('end', notify),
      onError: (notify: (error: Error) => void) => this.on('error', notify),
    };
  })();

  /** Content seconds of the furthest member; no second clock is introduced. A stream counts where those stand that it was started with: its own clock moves in steps, and is apart from them for a moment after a start. */
  get seconds(): number {
    return Math.max(0, ...[...this.members.values()].map((member) => {
      const {player: {seconds = 0}, from} = member, beside = this.beside(member), due = beside ? from + passed(beside) : seconds;
      return Math.abs(seconds - due) < STREAM_STARTED_OFF_SECONDS ? due : seconds;
    }));
  }
  get duration(): number {
    return Math.max(0, ...[...this.members.values()].map(({player}) => player.duration ?? 0));
  }
  /** The longest member's length as a Session reads it: `null` while one of them tells none, `Infinity` with a live one. */
  get durationSeconds(): number | null {
    const lengths = [...this.members.values()].map(({player}: {player: StreamingPlayer}) =>
      player.durationSeconds === undefined ? player.duration ?? 0 : player.durationSeconds);
    return lengths.includes(Infinity) ? Infinity : lengths.includes(null) ? null : Math.max(0, ...lengths as number[]);
  }
  get playing(): boolean {
    return [...this.members.values()].some(({player}) => player.playing === true);
  }
  /** The clock of the furthest member, whose timeline they all share. `undefined` while a member plays a stream, which has none. */
  get clock(): TransportClockReader | undefined {
    const players: StreamingPlayer[] = [...this.members.values()].map(({player}) => player);
    if (players.some(streams)) return undefined;
    const timed = players.filter((player) => player.clock), playing = timed.filter((player) => player.playing);
    return (playing.length ? playing : timed)
      .reduce<StreamingPlayer | undefined>((most, player) => most && (most.seconds ?? 0) >= (player.seconds ?? 0) ? most : player, undefined)?.clock;
  }
  /**
   * Asked to play and silent: a start is under way, or everybody waits for the
   * stream of a member that has run out of data. `undefined` when no member's
   * player tells such a thing.
   */
  get waiting(): boolean | undefined {
    const players: StreamingPlayer[] = [...this.members.values()].map(({player}) => player);
    if (!players.some((player) => player.waiting !== undefined)) return undefined;
    return this.starting === this.generation || this.held !== undefined || players.some((player) => player.playing === true && player.waiting === true);
  }
  /** Seconds from a start until every member can be heard: what the slowest stream needs. */
  get startLatencySeconds(): number { return startLatency([...this.members.values()]); }

  constructor(options: AudioMixerOptions = {}) {
    this.options = {...options};
    this.masterVolume = normalizeVolume(options.masterVolume ?? 1);
    if (options.audioContext) this.context = options.audioContext;
    const readInserts = () => this.inserts;
    this.module = {
      id: `audio-mixer-${++mixerModuleSequence}`,
      get inserts() { return readInserts(); },
      getPort: (name) => name === 'master' || name === 'output' || name === 'main' ? this.port
        : name.startsWith('channel:') ? this.channelOutput(name.slice('channel:'.length)) : undefined,
      ports: () => {
        const ports: ModulePort[] = [];
        if (this.port && !this.disposed) ports.push(this.port);
        if (!this.disposed) {
          for (const channel of this.channels.values()) if (channel.committed) ports.push(channel.output);
        }
        const transport = this.options.moduleContext?.transport;
        if (transport) ports.push(transport);
        return Object.freeze(ports);
      },
      prepare: () => { this.ensureMaster(); },
      subscribe: (listener) => this.on('change', listener),
    };
  }

  get outputPort(): AudioOutputPort { this.ensureMaster(); return this.port!; }
  get audioContext(): AudioContext { return this.ensureContext(); }
  peekAudioContext(): AudioContext | undefined { return this.context ?? this.options.audioContext; }
  get analyser(): AnalyserNode { this.ensureMaster(); return this.masterAnalyser!; }
  get insertChain(): InsertChain { this.ensureMaster(); return this.inserts!; }
  /** Rack-owned inserts follow this channel's fader, before the master bus. */
  channelInserts(id: string): InsertChain | undefined { return this.channels.get(id)?.inserts; }

  /** The post-insert output of one committed channel, for a tap (`channel:<id>`). */
  channelOutput(id: string): AudioOutputPort | undefined {
    const channel = this.channels.get(id);
    return channel?.committed ? channel.output : undefined;
  }

  setEffect(effect: Effect | undefined): void {
    if (this.disposed) return;
    this.inserts?.setCompatibility(effect);
    this.options.effect = effect;
  }

  /** Borrow one controlled output. This creates a channel, never a transport participant. */
  admitAudio(id: string, source: AudioOutputPort): ConnectionLease {
    const assertAvailable = () => {
      if (this.disposed) throw new Error('AudioMixer is disposed');
      if (this.channels.has(id)) throw new Error(`Audio channel already exists: ${id}`);
    };
    assertAvailable();
    const channel = this.prepareChannel(id, source, undefined, assertAvailable);
    this.channels.set(id, channel);
    channel.committed = true;
    channel.gain.gain.value = channel.muted || (this.soloId !== null && this.soloId !== id) ? 0 : channel.volume;
    this.emitChange();
    return channel.lease;
  }

  private prepareChannel(
    id: string,
    source: AudioOutputPort,
    mix = this.members.get(id) ?? {volume: 1, muted: false},
    assertAvailable?: () => void,
  ): AudioChannel {
    // Every entry path must retain channel ownership across readiness callbacks,
    // including add() and lazy playback admission, not only admitAudio().
    const previousChannel = this.channels.get(id);
    const assertCurrent = () => {
      if (this.disposed) throw new Error('AudioMixer is disposed');
      if (this.channels.get(id) !== previousChannel) throw new Error(`Audio channel already exists: ${id}`);
      assertAvailable?.();
    };
    const context = this.ensureContext();
    if (source.context && source.context !== context) throw new Error('Audio mixer members must share its AudioContext');
    this.ensureMaster();
    assertCurrent();
    const gain = context.createGain();
    // Apply the current mix before a running source can reach the bus.
    gain.gain.value = mix.muted || (this.soloId !== null && this.soloId !== id) ? 0 : mix.volume;
    const previousDefault = source.defaultDestination;
    let inserts: InsertChain | undefined;
    let output: AudioOutputPort | undefined;
    let route: ConnectionLease | undefined;
    let channel: AudioChannel | undefined = undefined;
    try {
      inserts = new InsertChain(context);
      gain.connect(inserts.input);
      // A tappable channel output, like a Kernel Rack channel; taps never reroute it.
      output = new AudioOutputPort(inserts.output, {id: `channel:${id}`, defaultDestination: this.master!});
      route = createConnectionLease(() => {
        if (!source.disposed && source.defaultDestination === gain) {
          source.setDefault(channel?.committed ? undefined : previousDefault);
        }
      });
      assertCurrent();
      source.setDefault(gain);
      // Master readiness and custom route callbacks can acquire this id or
      // dispose the desk. Roll back only this candidate before publishing it.
      assertCurrent();
    } catch (error) {
      try { route?.release(); } catch { /* preserve admission failure */ }
      try { output?.dispose(); } catch { /* release the candidate channel output */ }
      try { inserts?.dispose(); } catch { /* release the candidate inserts */ }
      try { gain.disconnect(); } catch { /* release the candidate channel */ }
      throw error;
    }
    channel = {source, gain, inserts, output, route, committed: false, volume: mix.volume, muted: mix.muted, lease: undefined!};
    const owned = channel;
    channel.lease = createConnectionLease(() => {
      const current = this.channels.get(id) === owned;
      if (current) {
        this.channels.delete(id);
        // A replacement member can retain the id while its output is still
        // lazy. Old channel cleanup must not clear that member's solo.
        if (!this.members.has(id) && this.soloId === id) this.soloId = null;
      }
      let failure: unknown;
      for (const release of [() => owned.route.release(), () => owned.output.dispose(), () => owned.inserts.dispose(), () => owned.gain.disconnect()]) {
        try { release(); } catch (error) { failure ??= error; }
      }
      // Reconcile even after cleanup failure, using the latest state if a
      // disposer installed a new channel or changed solo reentrantly.
      try { if (current) this.applyGains(); else this.emitChange(); }
      catch (error) { failure ??= error; }
      if (failure !== undefined) throw failure;
    });
    return channel;
  }

  /** Add a member from a clip (a player is built) or an existing PlayerLike. */
  add(init: MixerMemberInit): this {
    if (this.disposed) return this;

    let player: PlayerLike;
    let ownsPlayer = false;
    if (init.player) {
      player = init.player;
    } else if (init.clip) {
      const context = this.ensureContext();
      player = new AudioClipPlayer(init.clip, {
        audioContext: context,
        destination: this.options.destination,
        mediaAdapterFactory: this.options.mediaAdapterFactory,
        ...(init.effect ? {effect: init.effect} : {}),
        volume: 1,
      });
      ownsPlayer = true;
    } else {
      throw new Error(`Mixer member "${init.id}" needs either a clip or a player`);
    }

    const previous = this.members.get(init.id);
    if (previous?.player === player) {
      // Reapplying the same borrowed player should keep its existing listener
      // and ownership. Replacing it would dispose a mixer-owned player or
      // briefly detach the only end subscription.
      previous.volume = normalizeVolume(init.volume ?? 1);
      previous.muted = false;
      this.endedIds.delete(init.id);
      this.applyGains();
      return this;
    }

    // Prepare a candidate before committing membership. Its callback is tied
    // to this exact member, so a late callback cannot end a replacement.
    const member: MixerMember = {
      id: init.id,
      player,
      ownsPlayer,
      volume: normalizeVolume(init.volume ?? 1),
      muted: false,
      offEnd: () => {},
      offSource: () => {},
      offTime: () => {},
      sounding: false,
      run: 0,
      from: 0,
      at: 0,
      late: 0,
      sourceRevision: 0,
    };
    let channel: AudioChannel | undefined;
    try {
      member.offEnd = player.on('end', () => { member.sounding = false; this.onMemberEnd(member); this.follow(member); });
      if (player instanceof AudioPlayer) {
        member.offSource = player.on('sourcechange', () => this.onMemberSourceChange(member, player));
      }
      const follow = () => this.follow(member), fail = (error: Error) => this.onMemberError(member, error);
      if (player instanceof AudioPlayer || player instanceof AudioClipPlayer) {
        const events = player as Pick<AudioClipPlayer, 'on'>;
        const offs = [events.on('timeupdate', follow), events.on('error', fail)];
        member.offTime = () => { for (const off of offs) off(); };
      }
      const routable = player as PlayerLike & {readonly outputPort?: AudioOutputPort; peekOutputPort?(): AudioOutputPort | undefined};
      const port = routable.peekOutputPort ? routable.peekOutputPort() : routable.outputPort;
      // A lazy source still claims membership now; readiness must not let it
      // hide a direct channel with the same ID from its ordinary remove owner.
      if (!previous && this.channels.has(init.id)) throw new Error(`Audio channel already exists: ${init.id}`);
      if (port) {
        channel = this.prepareChannel(init.id, port, member);
        member.audio = channel.lease;
      }
    } catch (error) {
      this.releaseMember(member, []);
      throw error;
    }
    // Subscribing a structural player may synchronously replace or dispose
    // the mixer. Do not overwrite that newer ownership decision.
    if (this.disposed || this.members.get(init.id) !== previous) {
      const errors: unknown[] = [];
      this.releaseMember(member, errors);
      if (errors.length) throw errors[0];
      return this;
    }
    this.members.set(init.id, member);
    if (channel) {
      this.channels.set(init.id, channel);
      channel.committed = true;
    }
    this.endedIds.delete(init.id);
    const errors: unknown[] = [];
    // Release the old member after its ownership is detached. Cleanup can
    // reenter add/remove without the outer call installing the candidate again.
    if (previous) this.releaseMember(previous, errors);
    if (previous) this.follow(previous);
    try { this.applyGains(); } catch (error) { errors.push(error); }
    if (errors.length) throw errors[0];
    return this;
  }

  remove(id: string): void {
    const member = this.members.get(id);
    if (!member) { this.channels.get(id)?.lease.release(); return; }
    this.members.delete(id);
    this.endedIds.delete(id);
    if (this.soloId === id) this.soloId = null;
    const errors: unknown[] = [];
    this.releaseMember(member, errors);
    this.follow(member);
    try { this.applyGains(); } catch (error) { errors.push(error); }
    // Until a start is done, a member that has ended can still be one that it plays again.
    if (this.starting !== this.generation) this.endWithout();
    if (errors.length) throw errors[0];
  }

  // --- transport: owned members share a context, not a writable clock ---

  /**
   * Start the members together from where they stand, as soon as all of them
   * can play, and not before the AudioContext time `when`. One that has ended
   * stays silent while the others go on; once every member has, the group
   * starts over at 0.
   */
  async play(when?: number): Promise<void> {
    if (this.disposed) return;
    this.commandRevision++;
    const generation = this.starting = ++this.generation;
    this.held = undefined;
    this.intent = 'playing';
    try {
      const context = this.ensureContext();
      // The browser grants sound only in the press itself: ask for all of it before waiting for any.
      const running = context.state === 'running' ? undefined : resumeAudioContext(context);
      this.unlockMembers();
      if (running) await running;
      if (!this.isCurrent(generation)) return;
      await this.startAligned(context, generation, undefined, {earliest: when});
      if (this.isCurrent(generation)) this.emitChange();
    } catch (error) {
      this.rollbackStart(generation);
      this.emitError(error);
      throw error;
    }
  }

  /** Prepare every member to start without a wait: decoded audio, processors, and streams until they can play. */
  async preload(): Promise<void> {
    if (this.disposed) return;
    await Promise.all([...this.members.values()].map(({player}: {player: StreamingPlayer}) => player.preload?.()));
  }

  /** Call this inside the user's press when the start comes later: it asks the browser for what it grants only there, and starts nothing. */
  unlock(): void {
    if (this.disposed) return;
    try { void resumeAudioContext(this.ensureContext()).catch(() => {}); } catch { /* The start finds the same obstacle and says so. */ }
    this.unlockMembers();
  }

  private unlockMembers(): void {
    for (const {player} of [...this.members.values()] as Array<{player: StreamingPlayer}>) {
      try { player.unlock?.(); } catch { /* Its own start says what is missing. */ }
    }
  }

  pause(): void {
    if (this.disposed) return;
    const command = ++this.commandRevision;
    this.generation++;
    this.held = undefined;
    this.intent = 'paused';
    const members = [...this.members.values()], stopped = members.filter(({player}) => player.playing === true);
    const stream = stopped.find(({player}) => streams(player));
    for (const member of members) {
      if (!this.isCurrentCommand(command)) return;
      if (this.members.get(member.id) === member) member.player.pause();
    }
    // Nothing schedules a stream, so it stops a little before or after the others. Resumed from there, they would be further apart each time.
    const most = stream?.reading ? STREAM_STARTED_OFF_SECONDS : STREAM_OFF_SECONDS;
    if (stream) for (const member of stopped) {
      const {player, run} = member, off = passed(stream) - passed(member);
      if (!this.isCurrentCommand(command)) return;
      if (member === stream || run !== stream.run || player.seconds === undefined || Math.abs(off) > most) continue;
      player.seek(Math.max(0, player.seconds + off));
    }
    if (this.isCurrentCommand(command)) this.emitChange();
  }

  stop(): void {
    if (this.disposed) return;
    const command = ++this.commandRevision;
    this.generation++;
    this.held = undefined;
    this.intent = 'stopped';
    this.endedIds.clear();
    for (const member of [...this.members.values()]) {
      if (!this.isCurrentCommand(command)) return;
      if (this.members.get(member.id) === member) member.player.stop();
    }
    if (this.isCurrentCommand(command)) this.emitChange();
  }

  /**
   * Seek every member to the same position. While playing, the members are
   * stopped and restarted together on one future anchor: seeking a running
   * buffer engine restarts its source at whatever the context clock reads
   * during that member's own call, so seeking in place would re-scatter the
   * stems this mixer exists to keep aligned. Naturally ended members rejoin
   * when the group still intends playback and the target precedes their end;
   * a running member sought to its end has ended. Independently paused members
   * remain paused.
   */
  seek(seconds: number): void {
    if (this.disposed) return;
    const command = ++this.commandRevision;
    const all = [...this.members.values()], waiting = this.held?.others;
    const running = all.filter((member) => member.player.playing === true || waiting?.includes(member));
    const rejoining = this.intent === 'playing'
      ? all.filter((member) => this.endedIds.has(member.id) && reaches(member.player, seconds))
      : [];
    const targets = [...new Set([...running, ...rejoining])];
    if (targets.length === 0) {
      const generation = this.generation;
      for (const member of all) {
        if (!this.isCurrent(generation) || !this.isCurrentCommand(command)) return;
        if (this.members.get(member.id) === member) member.player.seek(seconds);
      }
      if (this.isCurrentCommand(command)) this.emitChange();
      return;
    }
    const generation = this.starting = ++this.generation;
    this.held = undefined;
    this.intent = 'playing';
    for (const member of running) {
      if (!this.isCurrent(generation) || !this.isCurrentCommand(command)) return;
      if (this.members.get(member.id) === member) member.player.pause();
    }
    for (const member of all) {
      if (!this.isCurrent(generation) || !this.isCurrentCommand(command)) return;
      if (this.members.get(member.id) === member) member.player.seek(seconds);
    }
    if (!this.isCurrent(generation) || !this.isCurrentCommand(command)) return;
    for (const member of targets) this.endedIds.delete(member.id);
    const context = this.ensureContext();
    void this.startAligned(context, generation, targets).then(() => {
      if (this.isCurrent(generation)) this.emitChange();
    }).catch((error: unknown) => {
      this.emitError(error);
    });
  }

  /** Look at a member: the mix stands still with its stream and goes on with it. */
  private follow(member: MixerMember): void {
    const {player}: {player: StreamingPlayer} = member, {held} = this, present = this.members.get(member.id) === member;
    member.sounding = present && player.playing === true;
    if (held?.stream !== member) {
      if (member.sounding && player.waiting) this.hold(member);
      else if (member.sounding) this.align(member);
      return;
    }
    const {seconds = 0} = player;
    if (seconds < held.from) held.from = seconds;
    // It sounds again, or there is nothing to wait for any more.
    if (!member.sounding || (!player.waiting && seconds > held.from)) this.goOn(held);
  }

  /**
   * Nothing schedules a stream: it is heard before or after its time by what
   * the browser takes. Its clock moves in steps, so it reads late and never
   * early, and the furthest of several readings is the true one. Where that is
   * apart from the others the stream is moved, once after each start: a move
   * costs sound.
   */
  private align(member: MixerMember): void {
    const {player, reading, from}: MixerMember & {player: StreamingPlayer} = member, beside = this.beside(member);
    if (!reading || !beside || this.starting === this.generation) return;
    const now = this.ensureContext().currentTime, {seconds = 0, playbackRate: rate = 1} = player;
    if (now < reading.at || seconds <= reading.from) return;
    reading.since ??= now;
    reading.ahead = Math.max(reading.ahead, passed(member) - passed(beside));
    if (++reading.count < STREAM_READINGS || now - reading.since < STREAM_READING_SECONDS) return;
    const {ahead, corrects} = reading, tolerance = STREAM_APART_SECONDS * rate;
    member.reading = undefined;
    if (Math.abs(ahead) < tolerance || Math.abs(ahead) > STREAM_STARTED_OFF_SECONDS) return;
    if (corrects !== undefined) {
      // The move did not help: so much longer than it says does this stream need. Its next one begins earlier.
      if (Math.abs(ahead - corrects) < tolerance) member.late -= ahead / rate;
      return;
    }
    const wait = Math.max(0, (player.startLatencySeconds ?? 0) + member.late), place = from + passed(beside) + wait * rate;
    if (!reaches(player, place)) return;
    member.reading = {from: place, at: now + wait, ahead: -Infinity, count: 0, corrects: ahead};
    player.seek(place);
  }

  /** The member that keeps to the audio clock beside a stream since they were started together, if there is one. */
  private beside({player, run}: MixerMember & {player: StreamingPlayer}): MixerMember | undefined {
    if (run === 0 || player.playing !== true || !streams(player)) return undefined;
    return [...this.members.values()].find((other: MixerMember & {player: StreamingPlayer}) => other.run === run
      && other.player.playing === true && other.player.clock !== undefined && (other.player.playbackRate ?? 1) === (player.playbackRate ?? 1));
  }

  /**
   * A stream that has run out of data stops the whole mix, which would go on
   * without it and never find it again. The stream itself is left alone, to go
   * on when it can: a browser may say that it can play while it still cannot.
   */
  private hold(stream: MixerMember): void {
    if (this.intent !== 'playing' || this.held || this.starting === this.generation) return;
    const others = [...this.members.values()].filter((member) => member !== stream && member.player.playing === true);
    if (!others.length) return;
    const command = ++this.commandRevision, from = stream.player.seconds ?? 0;
    this.generation++;
    this.held = {stream, from, others};
    for (const member of others) {
      if (!this.isCurrentCommand(command)) return;
      if (this.members.get(member.id) !== member) continue;
      member.player.pause();
      member.player.seek(from);
    }
    if (this.isCurrentCommand(command)) this.emitChange();
  }

  /** The others join the stream where it is by then, or go on without it. */
  private goOn({stream, others}: Hold): void {
    const present = others.filter((member) => this.members.get(member.id) === member);
    const generation = this.starting = ++this.generation;
    this.held = undefined;
    void this.startAligned(this.ensureContext(), generation, present, {joined: stream.sounding ? stream : undefined}).then(() => {
      if (this.isCurrent(generation)) this.emitChange();
    }).catch((error: unknown) => {
      this.emitError(error);
    });
  }

  // --- mixing ---

  setVolume(id: string, volume: number): void {
    const member = this.members.get(id);
    const channel = this.channels.get(id);
    if (!member && !channel) return;
    if (member) member.volume = normalizeVolume(volume);
    else if (channel) channel.volume = normalizeVolume(volume);
    this.applyGains();
  }

  setMasterVolume(volume: number): void {
    if (this.disposed) return;
    this.masterVolume = normalizeVolume(volume);
    this.applyGains();
  }

  mute(id: string): void {
    const member = this.members.get(id);
    const channel = this.channels.get(id);
    if (!member && !channel) return;
    if (member) member.muted = true;
    else if (channel) channel.muted = true;
    this.applyGains();
  }

  unmute(id: string): void {
    const member = this.members.get(id);
    const channel = this.channels.get(id);
    if (!member && !channel) return;
    if (member) member.muted = false;
    else if (channel) channel.muted = false;
    this.applyGains();
  }

  solo(id: string | null): void {
    if (this.disposed) return;
    this.soloId = id;
    this.applyGains();
  }

  ids(): string[] {
    return [...new Set([...this.members.keys(), ...this.channels.keys()])];
  }

  /** Detached, deeply frozen state for any number of presenters. */
  snapshot(): AudioMixerSnapshot {
    return Object.freeze({
      masterVolume: this.masterVolume,
      soloId: this.soloId,
      members: Object.freeze(this.ids().map((id) => {
        const member = this.members.get(id) ?? this.channels.get(id)!;
        return Object.freeze({
        id,
        volume: member.volume,
        muted: member.muted,
        solo: this.soloId === id,
        effectiveVolume: member.muted || (this.soloId !== null && this.soloId !== id) ? 0 : member.volume * this.masterVolume,
      }); })),
    });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.generation++;
    this.starting = -1;
    this.held = undefined;
    this.mixRevision++;
    this.intent = 'stopped';
    const members = [...this.members.values()];
    const context = this.context;
    this.members.clear();
    this.endedIds.clear();
    this.soloId = null;
    this.context = null;
    const errors: unknown[] = [];
    for (const member of members) this.releaseMember(member, errors);
    for (const channel of [...this.channels.values()]) {
      try { channel.lease.release(); } catch (error) { errors.push(error); }
    }
    for (const release of [() => this.port?.dispose(), () => this.inserts?.dispose(), () => this.master?.disconnect(), () => this.masterAnalyser?.disconnect()]) {
      try { release(); } catch (error) { errors.push(error); }
    }
    this.port = undefined; this.inserts = undefined; this.master = undefined; this.masterAnalyser = undefined;
    if (context && !this.options.audioContext && !this.options.moduleContext) {
      try { void context.close().catch(() => {}); } catch (error) { errors.push(error); }
    }
    this.emitChange();
    this.emitter.removeAllListeners();
    if (errors.length) throw errors[0];
  }

  // --- events ---

  on<K extends keyof AudioMixerEvents>(event: K, listener: (data: AudioMixerEvents[K]) => void): () => void {
    return this.emitter.on(event, listener);
  }
  once<K extends keyof AudioMixerEvents>(event: K, listener: (data: AudioMixerEvents[K]) => void): () => void {
    return this.emitter.once(event, listener);
  }
  off<K extends keyof AudioMixerEvents>(event: K, listener: (data: AudioMixerEvents[K]) => void): void {
    this.emitter.off(event, listener);
  }

  // --- internals ---

  /**
   * Start `members` (default: all) at one AudioContext time target. Members
   * are warmed first so a first-play decode cannot land inside the alignment
   * window, then every scheduled-start member is handed the same `when` — the
   * buffer engine passes that target to `source.start(when)` for audio-clock
   * scheduling. This does not establish measured output-device precision.
   * Structural players without a scheduled start begin as soon as they can,
   * exactly as before; they are the reason this stays best-effort. A stream is
   * told earlier by what it needs to be heard, and awaited until it can play.
   * The start is not before `earliest`. With `joined` they come in where that
   * member, which plays, is by then.
   */
  private async startAligned(
    context: AudioContext,
    generation: number,
    members?: readonly MixerMember[],
    {earliest, joined}: {readonly earliest?: number; readonly joined?: MixerMember | undefined} = {},
  ): Promise<void> {
    const targets = members ?? [...this.members.values()];
    try {
      await Promise.all(targets.map(({player}: {player: StreamingPlayer}) => player.preload?.()));
      if (!this.isCurrent(generation)) return;
      for (const member of targets) {
        if (member.audio || this.members.get(member.id) !== member) continue;
        const sourceRevision = member.sourceRevision;
        const port = (member.player as PlayerLike & {readonly outputPort?: AudioOutputPort}).outputPort;
        const current = () => this.isCurrent(generation) && this.members.get(member.id) === member && member.sourceRevision === sourceRevision;
        if (port && current()) {
          if (this.channels.has(member.id)) throw new Error(`Audio channel already exists: ${member.id}`);
          const channel = this.prepareChannel(member.id, port, member);
          if (!current()) channel.lease.release();
          else {
            this.channels.set(member.id, channel);
            channel.committed = true;
            // Commit both owners before notifying: a change observer may
            // remove or replace this member and must release this exact lease.
            member.audio = channel.lease;
            this.applyGains();
          }
        }
        if (!this.isCurrent(generation)) return;
      }
      this.applyGains();
      if (!this.isCurrent(generation)) return;
      const now = context.currentTime, latency = startLatency(targets);
      const when = earliest !== undefined && earliest >= now + latency ? earliest : now + Math.max(MIXER_START_LEAD_SECONDS, latency);
      if (joined) {
        const {player}: {player: StreamingPlayer} = joined;
        const place = (player.seconds ?? 0) + (when - now) * (player.playbackRate ?? 1);
        // The move that was to bring it to the others may have made it wait: it is not moved once more.
        begins(joined, generation, place, when, joined.reading?.corrects === undefined);
        for (const {player} of targets) player.seek(place);
        if (!this.isCurrent(generation)) return;
      }
      // A member at its own end has nothing to add at this place, and a start
      // would take it back to 0 under the others.
      const over = targets.filter(({player}) => standsAtEnd(player));
      const startsOver = !members && over.length === targets.length;
      const starting = startsOver ? targets : targets.filter((member) => !over.includes(member));
      for (const member of starting) {
        this.endedIds.delete(member.id);
        // One that stands for a later start begins with the others.
        if (member.at > now && member.player.playing === true) member.player.pause();
        begins(member, generation, startsOver ? 0 : member.player.seconds ?? 0, when);
      }
      // The end of the last start may have been told since this one was asked for.
      if (starting.length) this.intent = 'playing';
      // The start of a stream may hold up the page for a moment: those who keep to the clock are scheduled by then.
      const inOrder = [...starting].sort((a, b) => Number(streams(a.player)) - Number(streams(b.player)));
      const starts = inOrder.map(async (m) => {
        // A member removed or replaced while warming no longer belongs to
        // this start. Recheck per member because play may call host listeners.
        if (!this.isCurrent(generation) || this.members.get(m.id) !== m) return;
        await (m.player instanceof AudioClipPlayer || m.player instanceof AudioPlayer ? m.player.play(when) : m.player.play());
        m.sounding = m.player.playing === true;
        // Structural players can finish an async start after pause/stop.
        if (!this.isCurrent(generation) && this.members.get(m.id) === m) {
          if (this.intent === 'paused') m.player.pause();
          else if (this.intent === 'stopped') m.player.stop();
        }
      });
      if (!startsOver) for (const member of over) this.onMemberEnd(member);
      await Promise.all(starts);
      if (this.isCurrent(generation)) this.endWithout();
    } catch (error) {
      this.rollbackStart(generation);
      throw error;
    } finally {
      if (this.starting === generation) this.starting = -1;
    }
  }

  /** Retract every participant, including starts scheduled before one rejects. */
  private rollbackStart(generation: number): void {
    if (!this.isCurrent(generation)) return;
    const command = ++this.commandRevision;
    this.generation++;
    this.intent = 'paused';
    for (const member of [...this.members.values()]) {
      if (!this.isCurrentCommand(command)) return;
      if (this.members.get(member.id) !== member) continue;
      try { member.player.pause(); } catch (error) { this.emitError(error); }
    }
    if (this.isCurrentCommand(command)) this.emitChange();
  }

  private isCurrent(generation: number): boolean {
    return !this.disposed && generation === this.generation;
  }

  private isCurrentCommand(command: number): boolean {
    return !this.disposed && command === this.commandRevision;
  }

  private releaseMember(member: MixerMember, errors: unknown[]): void {
    try { member.offSource(); } catch (error) { errors.push(error); }
    try { member.offTime(); } catch (error) { errors.push(error); }
    try { member.audio?.release(); } catch (error) { errors.push(error); }
    try { member.offEnd(); } catch (error) { errors.push(error); }
    if (member.ownsPlayer) {
      try { member.player.dispose?.(); } catch (error) { errors.push(error); }
    }
  }

  private emitChange(): void {
    this.emitter.emitSafely('change', undefined, (error) => this.emitError(error));
  }

  private emitError(error: unknown): void {
    const normalized = error instanceof Error ? error : new Error(String(error));
    this.emitter.emitSafely('error', normalized, () => {});
  }

  private ensureContext(): AudioContext {
    if (this.context) return this.context;
    this.context = (this.options.moduleContext?.audio.prepare() as AudioContext | undefined) ?? createWebAudioContext('AudioContext is not available in this environment');
    return this.context;
  }

  private ensureMaster(): void {
    if (this.disposed) throw new Error('AudioMixer is disposed');
    if (this.master) return;
    if (this.preparingMaster) throw new Error('AudioMixer master preparation cannot re-enter');
    this.preparingMaster = true;
    let master: GainNode | undefined;
    let inserts: InsertChain | undefined;
    let analyser: AnalyserNode | undefined;
    let port: AudioOutputPort | undefined;
    try {
      const context = this.ensureContext();
      master = context.createGain();
      master.gain.value = this.masterVolume;
      inserts = new InsertChain(context);
      inserts.setCompatibility(this.options.effect);
      if (this.disposed) throw new Error('AudioMixer is disposed');
      analyser = context.createAnalyser();
      master.connect(inserts.input);
      inserts.output.connect(analyser);
      port = new AudioOutputPort(analyser, {defaultDestination: this.options.moduleContext ? undefined : this.options.destination ?? context.destination});
      if (this.disposed) throw new Error('AudioMixer is disposed');
    } catch (error) {
      for (const release of [() => port?.dispose(), () => inserts?.dispose(), () => master?.disconnect(), () => analyser?.disconnect()]) {
        try { release(); } catch { /* preserve original failure */ }
      }
      throw error;
    } finally { this.preparingMaster = false; }
    this.master = master; this.inserts = inserts; this.masterAnalyser = analyser; this.port = port;
    this.emitChange();
    if (this.disposed) throw new Error('AudioMixer is disposed');
  }

  private effectiveVolume(member: MixerMember): number {
    const excluded = this.soloId !== null && this.soloId !== member.id;
    return member.muted || excluded ? 0 : member.volume * this.masterVolume;
  }

  /** A facade can switch between a controlled clip output and a borrowed group. */
  private onMemberSourceChange(member: MixerMember, player: AudioPlayer): void {
    const revision = ++member.sourceRevision;
    const current = () => !this.disposed && this.members.get(member.id) === member && member.sourceRevision === revision;
    if (!current()) return;
    const port = player.peekOutputPort();
    const previous = this.channels.get(member.id);
    if (member.audio && previous?.source !== port) {
      const attachment = member.audio;
      member.audio = undefined;
      attachment.release();
    }
    if (!current()) return;
    if (port && !member.audio) {
      const channel = this.prepareChannel(member.id, port, member);
      if (!current()) { channel.lease.release(); return; }
      this.channels.set(member.id, channel);
      channel.committed = true;
      member.audio = channel.lease;
    }
    this.applyGains();
  }

  /** Reentrant gain commands supersede the remaining writes of this pass. */
  private applyGains(): void {
    if (this.disposed) return;
    const revision = ++this.mixRevision;
    const errors: unknown[] = [];
    if (this.master) this.master.gain.value = this.masterVolume;
    for (const member of [...this.members.values()]) {
      if (this.disposed || revision !== this.mixRevision) break;
      if (this.members.get(member.id) !== member) continue;
      try {
        const channel = this.channels.get(member.id);
        if (channel) { channel.volume = member.volume; channel.muted = member.muted; }
        // A facade borrowing a group has no controlled output. Apply fallback
        // gain to that backend, preserving the facade's source-volume setting
        // for a later clip selection.
        else if (member.player instanceof AudioPlayer) {
          member.player.transport?.setVolume?.(this.effectiveVolume(member));
        }
        // Routable players keep their application-owned source gain, including
        // before lazy preparation. Their mixer gain belongs to the future
        // channel/master path; writing it into the source would apply it twice.
        else if (!('outputPort' in member.player) && !('peekOutputPort' in member.player)) {
          member.player.setVolume?.(this.effectiveVolume(member));
        }
      }
      catch (error) { errors.push(error); }
    }
    for (const [id, channel] of this.channels) {
      const silent = channel.muted || (this.soloId !== null && this.soloId !== id);
      channel.gain.gain.value = silent ? 0 : channel.volume;
    }
    if (!this.disposed && revision === this.mixRevision) this.emitChange();
    if (errors.length) throw errors[0];
  }

  /** A member that can sound no longer has nothing left in this pass: the mix ends without it, and a move or the next start brings it back. */
  private onMemberError(member: MixerMember, error: Error): void {
    const sounded = member.sounding;
    this.follow(member);
    if (!sounded || member.sounding || this.intent !== 'playing' || this.members.get(member.id) !== member) return;
    this.endedIds.add(member.id);
    if (this.endedIds.size >= this.members.size) this.intent = 'paused';
    if (member.ownsPlayer) this.emitError(error);
    this.emitChange();
  }

  /** Tell the end of the group when only the members that have ended are left of it. */
  private endWithout(): void {
    if (this.intent !== 'playing' || !this.members.size || this.endedIds.size < this.members.size) return;
    this.tellEnd();
  }

  private tellEnd(): void {
    this.intent = 'stopped';
    this.emitter.emitSafely('end', undefined, (error) => this.emitError(error));
  }

  private onMemberEnd(member: MixerMember): void {
    if (this.members.get(member.id) !== member || this.endedIds.has(member.id)) return;
    const generation = this.generation;
    this.endedIds.add(member.id);
    this.emitter.emitSafely('memberEnd', {id: member.id}, (error) => this.emitError(error));
    if (!this.isCurrent(generation) || this.members.size === 0 ||
      this.members.get(member.id) !== member || !this.endedIds.has(member.id)) return;
    if (this.endedIds.size >= this.members.size) this.tellEnd();
  }
}

/** Build an {@link AudioMixer} (the `createX` convention). */
export function createAudioMixer(options?: AudioMixerOptions): AudioMixer {
  return new AudioMixer(options);
}

/** Whether a player plays a stream: it tells when it waits for data, and has no clock. */
function streams(player: StreamingPlayer): boolean {
  return player.waiting !== undefined && !player.clock;
}

/** Note a common start: which one it is, and the place and the time at which a member is part of it. Its stream is `read` from there on. */
function begins(member: MixerMember, run: number, from: number, at: number, read = true): void {
  Object.assign(member, {run, from, at, reading: read ? {from, at, ahead: -Infinity, count: 0} : undefined});
}

/** How far a member has come since its last start. */
function passed({player, from}: MixerMember): number { return (player.seconds ?? from) - from; }

function startLatency(members: readonly MixerMember[]): number {
  return Math.max(0, ...members.map(({player}: {player: StreamingPlayer}) => player.startLatencySeconds ?? 0));
}

/** Whether a player has something to play behind `position`; a stream that tells no length may have. */
function reaches({duration, seconds, durationSeconds = duration ?? seconds}: StreamingPlayer, position: number): boolean {
  return position < (durationSeconds ?? Infinity);
}

/** Whether a player stands at its own end. One that tells no place or no length never does. */
function standsAtEnd({seconds, duration}: PlayerLike): boolean {
  return seconds !== undefined && duration !== undefined && duration > 0 && seconds >= duration;
}

function normalizeVolume(volume: number): number {
  return Number.isFinite(volume) ? Math.max(0, volume) : 1;
}
