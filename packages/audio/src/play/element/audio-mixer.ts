// ============================================================================
// <audio-mixer> — a mixing desk for an AudioMixer: a row of channel strips
// (volume / mute / solo) plus a master fader and shared transport. Assign
// `.mixer` (an existing AudioMixer) or `.members` (clips or players keyed by
// id); the element wires the desk and reflects member changes. Mirrors
// <score-rack>.
//
// Attributes: master-volume  autoplay  solo  master  mute
//   solo     absent or bare draws the solo toggles; a false word removes them;
//            any other value is the member to solo — as <score-rack-control>
//            reads it (DEC-161).
//   master   `master="false"` leaves the channel strips alone, no master strip.
//   mute     `mute="false"` draws no mute toggles.
// Properties: .mixer .members .audioContext .destination .masterVolume
// Methods: seek(seconds)  add(spec)  remove(id)
// Events (webaudio:*, {bubbles, composed}):
//   end                 every member has finished
//   memberend  {id}     one member finished
//   error      Error    an engine failure (a seek that could not restart the
//                       stems) or a presenter failure — one channel for both
// CSS vars: --wam-bg --wam-fg --wam-accent --wam-track
// ============================================================================

import type {AudioClip} from '../../core';
import {AudioMixer, type AudioMixerMemberSnapshot, type AudioMixerOptions} from '../headless/mixer';
import type {PlayerLike} from '../headless/player';
import type {AudioPlayer} from '../headless/audio-player';
import {AudioPlayerConnection, type AudioPlayerTarget} from './internal/player-connection';
import {FailureLog} from './internal/failure-log';
import {SessionWatch} from './internal/session-watch';
import {resumeAudioContext} from '@webmusic/kernel/audio-context';
import {ModuleAudioEnvironment, ModuleContext, ModuleRegistry, createConnectionLease, moduleScopeChange, routeModuleOutput, type AudioOutputPort, type ConnectionLease, type ModuleHandle} from '@webmusic/kernel/module';
import {mixerSoloAttr, provideModuleContext, observeModuleContext, notifyModuleContext, notifyModuleChange} from '@webmusic/kernel/element';
import {SessionTransport, type ModuleSession, type SessionParticipantLease} from '@webmusic/kernel/session';
import {
  WebMusicElement,
  boolAttr,
  defineOnce,
  numAttr,
  upgradeProperties,
} from './internal/base';
import {type Effect} from '../core/effect';
import {browserMediaAdapterFactory} from './internal/browser-media-adapter';
import {
  mountAudioMixerDesk,
  type AudioMixerDeskBinding,
  type AudioMixerDeskHandle,
  type AudioMixerDeskState,
} from './internal/mixer-desk';
import {AUDIO_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

/**
 * One channel strip's source. `clip` has the desk build a player on its own
 * context; `player` lets an already running PlayerLike (another element's
 * player, a score-side player) join without the desk owning it.
 */
export interface AudioMixerMemberSpec {
  id: string;
  clip?: AudioClip;
  player?: PlayerLike;
  effect?: Effect;
  volume?: number;
}

const PROPS = ['player', 'mixer', 'members', 'audioContext', 'destination', 'masterVolume', 'loading'] as const;
let mixerElementSequence = 0;

const sameSource = (a: AudioMixerMemberSpec, b: AudioMixerMemberSpec): boolean =>
  a.id === b.id && a.clip === b.clip && a.player === b.player;
/** Whether a member keeps the strip that was set by hand: another effect says nothing of it. */
const sameStrip = (a: AudioMixerMemberSpec, b: AudioMixerMemberSpec): boolean => sameSource(a, b) && a.volume === b.volume;
const sameMember = (a: AudioMixerMemberSpec, b: AudioMixerMemberSpec): boolean => sameStrip(a, b) && a.effect === b.effect;

export class AudioMixerElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_PLAY_STYLE_CONTRACTS['audio-mixer'];
  static get observedAttributes(): string[] {
    return ['input', 'master-volume', 'autoplay', 'solo', 'master', 'mute', 'loading'];
  }

  protected root?: ShadowRoot;
  private _mixer?: AudioMixer;
  private owner?: AudioPlayer;
  // A nested mixer is a Rack, so only an explicit link makes it a backend.
  private readonly connection = new AudioPlayerConnection(
    this, (player) => this.attachPlayer(player), (error) => this.onMixerError(error), false,
  );
  private ownsMixer = false;
  private memberSpecs?: AudioMixerMemberSpec[];
  private offFns: Array<() => void> = [];
  private mixerHandle?: AudioMixerDeskHandle;
  /** Created once and re-appended; a per-render node would accumulate. */
  private compatibilityStyle?: HTMLStyleElement;
  /** Construction input only; a mounted mixer's snapshot owns live values. */
  private initialMasterVolume = 1;
  private contextRef?: AudioContext;
  private destinationRef?: AudioNode;
  private readonly subscribers = new Set<() => void>();
  private readonly failures = new FailureLog(() => this.moduleContext);
  /** From the upgraded properties to the teardown: until then an assignment is only remembered. */
  private mounted = false;
  private modular = false;
  private parentModuleContext?: ModuleContext;
  private moduleContext?: ModuleContext;
  private moduleEnvironment?: ModuleAudioEnvironment;
  private moduleRegistry?: ModuleRegistry;
  private moduleRegistration?: ConnectionLease;
  private moduleRoute?: ConnectionLease;
  private moduleHandle?: ModuleHandle;
  private moduleReleases: Array<() => void> = [];
  private ownedSession?: SessionTransport;
  private sessionWatch?: SessionWatch;
  private mixParticipant?: SessionParticipantLease;
  /** What that membership stands for; it stays while neither changes. */
  private mixJoined?: {readonly mixer: AudioMixer; readonly session: ModuleSession};
  /** A mixer that has left the Session while its last start still settles there. */
  private mixSettling?: {readonly mixer: AudioMixer; readonly lease: SessionParticipantLease};
  /** Where this desk stood when its mix or its Session was taken apart, for the next one. */
  private keptSeconds = 0;
  /** Strips that were set by hand when they left a mix of this desk, for when they are back. */
  private readonly strips = new Map<string, AudioMixerMemberSnapshot>();
  private autoplayed = false;
  private moduleSyncedMixer?: AudioMixer;
  /** The Session this desk owns when it is outermost; nested desks borrow. */
  get sessionTransport(): ModuleSession | undefined { return this.moduleContext?.session; }
  get module(): ModuleHandle | undefined { return this.modular ? this.moduleHandle : undefined; }

  protected override onMount(): void {
    // Register rollback before lazy-property setters can rebuild resources.
    this.own(() => { this.connection.disconnect(); this.teardown(); });
    this.own(this.failures.hear(this));
    upgradeProperties(this, PROPS);
    this.mounted = true;
    if (!this.root) this.root = this.attachShadow({mode: 'open'});
    // A mixer explicitly linked to a player (`input=` or `.player`) is that
    // player's mix backend; otherwise it is a module Rack (DEC-068).
    this.modular = !this.connection.explicit;
    if (this.modular) this.mountModules();
    // A desk whose scope has resolved is attached by now.
    if (!this.moduleContext) {
      if (!this._mixer && this.memberSpecs?.length) this.buildOwnedMixer();
      this.attach();
    }
    if (!this.modular) this.connection.connect();
  }

  /**
   * The three attributes are live knobs, applied in place: rebuilding here
   * would restart the very stems this desk exists to keep aligned.
   */
  attributeChangedCallback(name: string): void {
    if (!this.mounted) return;
    if (name === 'loading') { this.notifyUI(); return; }
    if (name === 'input') {
      // Linking or unlinking switches between backend and Rack roles.
      if (this.modular === this.connection.explicit) { this.remount(); return; }
      this.connection.refresh(); this.render(); return;
    }
    if (name === 'master-volume') {
      this.applyMasterVolume(numAttr(this, 'master-volume', 1, 0));
    } else if (name === 'master' || name === 'mute') {
      // Each decides whether a control EXISTS, which the desk settles at
      // mount — so the desk is rebuilt rather than repainted, as on
      // <score-rack-control> (DEC-161).
      this.render();
    } else if (name === 'solo') {
      const solo = mixerSoloAttr(this);
      if (solo.shown !== this.soloShown) this.render();
      // Removing the attribute clears the solo rather than freezing it.
      this.applySolo(solo.channel);
    } else if (name === 'autoplay') {
      this.autoplayed = false;
      this.startAutoplay();
    }
  }

  // --- properties ---

  /** Borrow the central owner; the desk supplies its existing mixer backend. */
  set player(player: AudioPlayerTarget | undefined) {
    this.connection.set(player);
    if (!this.mounted) return;
    if (this.modular === this.connection.explicit) { this.remount(); return; }
    this.render();
  }

  private remount(): void {
    super.disconnectedCallback();
    super.connectedCallback();
    notifyModuleContext(this);
  }
  get player(): AudioPlayer | undefined { return this.connection.player; }

  /** Declare application-owned preparation without replacing the current mixer. */
  get loading(): boolean { return boolAttr(this, 'loading'); }
  set loading(value: boolean) { this.toggleAttribute('loading', Boolean(value)); }

  /** Borrow an existing mixer; the element never disposes what it borrows. */
  set mixer(mixer: AudioMixer | undefined) {
    if (mixer && mixer === this._mixer) return;
    this.detach();
    this._mixer = mixer;
    this.memberSpecs = undefined;
    this.ownsMixer = false;
    this.rewind();
    if (this.mounted) this.attach();
  }
  get mixer(): AudioMixer | undefined {
    return this._mixer;
  }

  /**
   * Declare the membership and let the element build (and own) the mixer. The
   * members it has, assigned once more, change nothing. Beside a member that
   * stays, others join where the Session is; an ensemble with none of the last
   * one's members starts at zero, and plays on if that one sounded.
   */
  set members(specs: readonly AudioMixerMemberSpec[] | undefined) {
    const last = this.memberSpecs ?? [], next = [...(specs ?? [])];
    if (this.ownsMixer && next.length === last.length && next.every((spec, index) => sameMember(spec, last[index]!))) return;
    this.replaceMixer(() => {
      this._mixer = undefined;
      this.memberSpecs = next.length ? next : undefined;
      for (const spec of next) if (!last.some((old) => sameStrip(old, spec))) this.strips.delete(spec.id);
      if (last.length && !next.some((spec) => last.some((old) => sameSource(old, spec)))) this.rewind();
    });
  }

  /**
   * The specs currently on the desk. Frozen, because what is sounding lives in
   * the mixer: a mutated array here would silently disagree with it — use
   * `add`/`remove` or reassign `members` instead.
   */
  get members(): readonly AudioMixerMemberSpec[] {
    return Object.freeze([...(this.memberSpecs ?? [])]);
  }

  /**
   * Share ONE page-wide AudioContext instead of letting the owned mixer mint
   * its own — separate contexts have separate clocks, which is exactly what
   * stem playback cannot tolerate. A borrowed mixer keeps the context it was
   * built with.
   */
  set audioContext(context: AudioContext | undefined) {
    if (context === this.contextRef) return;
    this.contextRef = context;
    // The root Session and every channel must borrow the same environment,
    // even when the host supplies its context after connecting the desk.
    if (this.mounted && this.ownsMixer && this.moduleEnvironment) {
      this.remount();
      return;
    }
    this.rebuildOwnedMixer();
  }
  get audioContext(): AudioContext | undefined {
    return this.contextRef;
  }

  /** Route the desk into an effects chain or a recording node. */
  set destination(destination: AudioNode | undefined) {
    if (destination === this.destinationRef) return;
    this.destinationRef = destination;
    this.rebuildOwnedMixer();
  }
  get destination(): AudioNode | undefined {
    return this.destinationRef;
  }

  /** Master fader position, applied in place on the live mixer. */
  set masterVolume(volume: number) {
    this.applyMasterVolume(volume);
  }
  get masterVolume(): number {
    return this._mixer?.snapshot().masterVolume ?? this.initialMasterVolume;
  }

  // --- engine passthroughs ---

  // Multiple desks may present the same borrowed mixer. Its transport is
  // not a participant of an otherwise empty local Session.
  private get directTransport(): boolean {
    return !this.ownsMixer && !!this.ownedSession && !this.ownedSession.participantCount;
  }

  /** Seek every member to the same position; the mixer re-aligns them. */
  seek(seconds: number): void {
    this.leaveEnd();
    // A paused declared mix shows the new position at once; the Session
    // commit applies it to every participant.
    if (this.mixParticipant?.active && this._mixer && !this._mixer.playing) this._mixer.seek(seconds);
    if (this.modular && !this.directTransport && this.moduleContext?.session) this.command((session) => session.seek(seconds));
    else if (this.owner) this.connection.commands?.seek(seconds);
    else if (!this.connection.requested) this._mixer?.seek(seconds);
    this.notifyUI();
  }

  /** Add one member to the live desk, owned mixer or borrowed. */
  add(spec: AudioMixerMemberSpec): void {
    // A borrowed mixer's membership belongs to whoever owns it; only the owned
    // membership is remembered, for `members` and for the next connect.
    if (this.ownsMixer || !this._mixer) this.rememberSpec(spec);
    if (this._mixer) {
      this.addMember(this._mixer, spec);
      this.registerMixParticipant();
      this.notifyUI();
      return;
    }
    // Nothing to add to yet: the spec materialises when the desk builds.
    if (this.mounted) {
      this.buildOwnedMixer();
      this.attach();
    }
  }

  /**
   * Remove one member, dropping its channel-strip state with it. Called with
   * no id it stays `ChildNode.remove()` — an element that could not detach
   * itself would break every host that treats it as an ordinary node.
   */
  remove(id?: string): void {
    if (id === undefined) {
      super.remove();
      return;
    }
    this._mixer?.remove(id);
    this.strips.delete(id);
    if (this.memberSpecs) {
      this.memberSpecs = this.memberSpecs.filter((spec) => spec.id !== id);
      if (!this.memberSpecs.length) { this.registerMixParticipant(); this.rewind(); }
    }
    this.notifyUI();
  }

  // --- subclass hooks ---

  /** Replace this hook to change engine options or the mixer type. */
  protected createMixer(options: AudioMixerOptions): AudioMixer {
    return new AudioMixer(options);
  }

  /**
   * Structural UI contract for subclasses that want to retain the stock desk
   * DOM while changing where its values come from.
   */
  protected createMixerBinding(mixer: AudioMixer | undefined): AudioMixerDeskBinding {
    return {
      snapshot: () => this.snapshot(mixer),
      setMaster: (value) => this.applyMasterVolume(value),
      setChannel: (id, value) => {
        mixer?.setVolume(id, value);
        this.notifyUI();
      },
      // Mute and solo appear only when the binding can act on them (DEC-161).
      ...(boolAttr(this, 'mute', true) ? {setMuted: (id: string, value: boolean) => {
        if (value) mixer?.mute(id);
        else mixer?.unmute(id);
        this.notifyUI();
      }} : {}),
      ...(mixerSoloAttr(this).shown ? {setSolo: (id: string | null) => this.applySolo(id)} : {}),
      // An outermost desk commands the Session it owns; a nested desk has no
      // transport of its own.
      ...(this.ownedSession ? {
        play: async () => { await this.start(); this.notifyUI(); },
        pause: () => {
          if (this.directTransport) mixer?.pause();
          else this.command((session) => session.pause());
          this.notifyUI();
        },
        stop: () => {
          if (this.directTransport) mixer?.stop();
          else this.command((session) => session.stop());
          this.notifyUI();
        },
      } : !this.modular && !this.connection.requested ? {
        play: async () => { this.failures.renew(); await mixer?.play(); this.notifyUI(); },
        pause: () => { mixer?.pause(); this.notifyUI(); },
        stop: () => { mixer?.stop(); this.notifyUI(); },
      } : {}),
      // Without a subscription the desk repaints only on its own command
      // round-trip, so an external volume change or a member ending would
      // leave the strips showing yesterday's state.
      subscribe: (notify) => {
        this.subscribers.add(notify);
        return () => this.subscribers.delete(notify);
      },
    };
  }

  /**
   * Replace this hook to provide a completely custom desk. The stock one is a
   * row of strips of UI Kit objects (DEC-117).
   */
  protected mountMixerUI(root: ShadowRoot, mixer: AudioMixer | undefined): AudioMixerDeskHandle {
    return mountAudioMixerDesk(root, this.createMixerBinding(mixer), {
      master: boolAttr(this, 'master', true),
      onError: (error) => this.onMixerError(error),
    });
  }

  /**
   * The desk's one observable failure channel; a failure that arrives on
   * several ways is one event. It deliberately does NOT notify the presenter:
   * this also handles a snapshot that threw, and repainting from here would
   * loop that failure forever.
   */
  protected onMixerError(error: unknown): void {
    if (this.failures.isNews(error)) this.dispatch('error', error instanceof Error ? error : new Error(String(error)));
  }

  private mountModules(): void {
    this.moduleReleases.push(provideModuleContext(this, () => this.moduleContext));
    this.moduleReleases.push(observeModuleContext(this, (parent, state) => {
      if (parent === this.parentModuleContext && this.moduleContext) return;
      // A republished target keeps this desk, and a new destination resolver
      // re-routes only its master. A new admission, Session or environment
      // revokes its master route and descendant channels.
      const change = moduleScopeChange(this.parentModuleContext, parent);
      if (this.moduleContext && parent && change !== 'scope') {
        this.parentModuleContext = parent;
        if (change === 'destination') this.followProviderDestination();
        return;
      }
      this.moduleRoute?.release(); this.moduleRoute = undefined;
      this.moduleRegistration?.release(); this.moduleRegistration = undefined;
      this.keepPlace();
      this.detach();
      this.moduleRegistry?.dispose();
      try { this.ownedSession?.dispose(); } catch (error) { this.onMixerError(error); }
      this.ownedSession = this.sessionWatch = undefined;
      this.moduleEnvironment?.dispose();
      this.moduleEnvironment = undefined;
      this.moduleContext = undefined;
      this.parentModuleContext = parent;
      if (state === 'pending') { notifyModuleContext(this); return; }
      const borrowed = !this.ownsMixer ? this._mixer : undefined;
      const audio = parent?.audio ?? (this.moduleEnvironment = new ModuleAudioEnvironment({
        context: this.contextRef ?? borrowed?.peekAudioContext(),
        ...(borrowed ? {create: () => borrowed.audioContext, owned: false} : {}),
      }));
      this.moduleRegistry = new ModuleRegistry();
      // An outermost mixer owns the Session its members join (DEC-068).
      const base = parent?.session ? parent : (() => {
        this.ownedSession = new SessionTransport(() => audio.peek()?.currentTime ?? 0, {
          onOperationError: (_operation, error) => this.onMixerError(error),
        });
        const watch = this.sessionWatch = new SessionWatch(this.ownedSession, () => { this.command((session) => session.stop()); });
        this.ownedSession.subscribe((event) => { watch.hear(event); if (event.type === 'participants') this.startAutoplay(); });
        return parent
          ? parent.derive({id: `audio-desk-${++mixerElementSequence}`, session: this.ownedSession})
          : new ModuleContext({id: `audio-desk-${++mixerElementSequence}`, audio, session: this.ownedSession});
      })();
      this.moduleContext = base.derive({
        id: `audio-desk-${++mixerElementSequence}`, registry: this.moduleRegistry, target: null,
        admit: (module, port) => this.admitStrip(this._mixer!, module, port),
      });
      if (!this._mixer) this.buildOwnedMixer();
      this.attach();
      notifyModuleContext(this);
      const {keptSeconds} = this;
      this.keptSeconds = 0;
      if (this.ownedSession && keptSeconds > 0) this.command((session) => session.seek(keptSeconds));
    }));
  }

  /** Remember the place of the Session this desk is in, or of the mix it lends to a player; an end is no place to go on from. */
  private keepPlace(): void {
    const session = this.moduleContext?.session, mixer = !this.modular && this.ownsMixer ? this._mixer : undefined;
    if (!session && !mixer) return;
    const seconds = this.sessionWatch?.place ?? session?.position ?? mixer!.seconds, end = session ? session.snapshot.durationSeconds : mixer!.duration;
    this.keptSeconds = seconds < (end ?? Infinity) && !this.sessionWatch?.empty ? seconds : 0;
  }

  /** Forget the place, and put an own Session that nobody else is in back to its start. */
  private rewind(): void {
    this.keptSeconds = 0;
    const watch = this.sessionWatch;
    if (!watch?.empty) return;
    // A start still under way goes on with the next members, but not with none.
    if (!watch.restsAt(0) || watch.starting && !this.memberSpecs?.length) this.command((session) => session.stop());
  }

  /** Put an own Session that is over back to its start, before it is told something: until it notices the end it would play on from there. */
  private leaveEnd(): void { if (this.sessionWatch?.over) this.command((session) => session.stop()); }

  private command(run: (session: ModuleSession) => Promise<unknown>): void {
    const session = this.moduleContext?.session;
    if (session) this.run(run(session));
  }

  private run(command: Promise<unknown>): void {
    void command.then(() => this.notifyUI(), (error: unknown) => this.onMixerError(error));
  }

  /** Give an output its strip on `mixer`, set as it was when it left this desk. */
  private admitStrip(mixer: AudioMixer, module: ModuleHandle, port: AudioOutputPort): ConnectionLease {
    this.prepareModuleMixer();
    const {id} = module, lease = mixer.admitAudio(id, port);
    this.restoreStrip(mixer, id);
    return createConnectionLease(() => {
      if (lease.active) this.keepStrips(mixer, id);
      lease.release();
    });
  }

  private keepStrips(mixer: AudioMixer, id?: string): void {
    for (const strip of mixer.snapshot().members) {
      const declared = this.memberSpecs?.find((spec) => spec.id === strip.id)?.volume ?? 1;
      if ((id ?? strip.id) === strip.id && (strip.volume !== declared || strip.muted || strip.solo)) this.strips.set(strip.id, strip);
    }
  }

  private restoreStrip(mixer: AudioMixer, id: string): void {
    const strip = this.strips.get(id);
    if (!strip) return;
    this.strips.delete(id);
    mixer.setVolume(id, strip.volume);
    if (strip.muted) mixer.mute(id);
    if (strip.solo) mixer.solo(id);
  }

  private syncModuleMixer(): void {
    const mixer = this._mixer;
    if (!mixer || !this.moduleContext) return;
    const id = this.id || mixer.module.id;
    if (this.moduleHandle?.id === id && this.moduleSyncedMixer === mixer) return;
    this.moduleRegistration?.release();
    this.moduleSyncedMixer = mixer;
    const handle: ModuleHandle & {admit(module: ModuleHandle, port: AudioOutputPort): ConnectionLease} = {
      // The DOM id is the module and parent channel ID when present (DEC-068).
      id,
      get inserts() { return mixer.module.inserts; },
      getPort: (name) => mixer.module.getPort?.(name),
      // Master, `channel:<id>` taps and the Session transport, for `input`/`port` links.
      ports: () => mixer.module.ports?.() ?? [],
      prepare: () => this.prepareModuleMixer(),
      subscribe: (listener) => mixer.module.subscribe?.(listener) ?? (() => {}),
      // A channel for an output that is not a nested element, as a Rack's
      // `admit` gives one: a cord into the desk's box in a graph (DEC-084).
      admit: (module, port) => this.admitStrip(mixer, module, port),
    };
    this.moduleHandle = handle;
    this.moduleRegistration = this.parentModuleContext?.registry.register(this.moduleHandle);
    this.moduleContext = this.moduleContext.derive({
      id: this.moduleContext.id,
      target: this.moduleHandle,
      // A new desk changes route ownership. Publish a new admission identity
      // so existing descendants withdraw old channels before joining it.
      admit: (module, port) => this.admitStrip(mixer, module, port),
    });
    notifyModuleChange(this);
    notifyModuleContext(this);
  }

  private prepareModuleMixer(): void {
    const mixer = this._mixer;
    const context = this.moduleContext;
    if (!mixer || !context) throw new Error('Audio mixer module is unresolved');
    const port = mixer.outputPort;
    if (port.context && port.context !== context.audio.prepare()) throw new Error('Audio mixer must share the module AudioContext');
    if (!this.moduleRoute?.active) {
      // The desk's own admission serves its children. Its master joins the
      // parent's admission or default destination, then `.destination`.
      const parent = this.parentModuleContext;
      const scope = (parent ?? context).derive({
        id: context.id, admit: parent?.admit ?? null,
        destination: () => parent?.destination?.() ?? this.destinationRef,
      });
      this.moduleRoute = routeModuleOutput(scope, this.moduleHandle!, port);
    }
    notifyModuleChange(this);
  }

  /** Re-route only the master's default path; the desk, channels and admissions stay. */
  private followProviderDestination(): void {
    const previous = this.moduleRoute;
    if (this.parentModuleContext?.admit || !previous?.active) return;
    this.moduleRoute = undefined;
    try {
      previous.release();
      this.prepareModuleMixer();
    } catch (error) { this.onMixerError(error); }
  }

  // --- wiring ---

  private attach(): void {
    if (this.owner && this._mixer) this.owner.setTransport(this._mixer.transport);
    this.applyAttributes();
    this.subscribeMixer();
    this.render();
    if (this.modular) this.syncModuleMixer();
    this.registerMixParticipant();
    this.startAutoplay();
  }

  /**
   * Members declared on this desk play as one mix; that mix joins the
   * Session as a single (media-follower) participant so Session commands
   * reach it (DEC-068). It stays one while mixer and Session are the same.
   */
  private registerMixParticipant(): void {
    const mixer = this._mixer;
    const session = this.moduleContext?.session;
    const joins = this.modular && this.ownsMixer && !!this.memberSpecs?.length;
    if (joins && this.mixParticipant?.active && this.mixJoined?.mixer === mixer && this.mixJoined?.session === session) return;
    this.leaveSession();
    if (!mixer || !session || !joins) return;
    const settling = this.mixSettling?.mixer === mixer ? this.mixSettling.lease : undefined;
    if (settling && settling.cancellationError === undefined) {
      // The Session refuses a mixer that it still settles, and waits for it meanwhile.
      const hold = session.holdPendingSource({unlock: () => mixer.unlock()});
      void settling.settled.then(() => {
        if (this._mixer === mixer) this.registerMixParticipant();
        hold.release();
      });
      return;
    }
    this.mixJoined = {mixer, session};
    try {
      this.mixParticipant = session.register({
        play: (when) => this.playMix(mixer, when), pause: () => mixer.pause(), stop: () => mixer.stop(),
        seek: (seconds) => mixer.seek(seconds),
        get position() { return mixer.seconds; }, get running() { return mixer.playing || mixer.waiting === true; },
        get clock() { return mixer.clock; }, get waiting() { return mixer.waiting; }, get latency() { return mixer.startLatencySeconds; },
      }, {axis: 'mix-seconds', identity: mixer, durationSeconds: () => mixer.durationSeconds, endPolicy: 'position', timing: 'media-follower',
        prepare: () => mixer.preload(), unlock: () => mixer.unlock(), activate: () => resumeAudioContext(mixer.audioContext)});
    } catch (error) { this.onMixerError(error); }
  }

  private leaveSession(): void {
    const lease = this.mixParticipant, mixer = this.mixJoined?.mixer;
    this.mixParticipant = this.mixJoined = undefined;
    if (!lease || !mixer) return;
    const settling = this.mixSettling = {mixer, lease};
    void lease.settled.then(() => { if (this.mixSettling === settling) this.mixSettling = undefined; });
    try { lease.release(); } catch (error) { this.onMixerError(error); }
  }

  // A desk with declared members may have no child module or tap to
  // prepare its master. Admit the bus before starting any member.
  private async playMix(mixer: AudioMixer, when?: number): Promise<void> {
    if (this.modular && this.ownsMixer && this._mixer === mixer) this.prepareModuleMixer();
    if (this._mixer === mixer) await mixer.play(when);
  }

  private attachPlayer(player: AudioPlayer | undefined): void {
    const previous = this.owner;
    this.owner = player;
    if (previous?.transport === this._mixer?.transport) previous?.setTransport(undefined);
    if (player && this._mixer && !this.connection.replaced) player.setTransport(this._mixer.transport);
    this.render();
    this.startAutoplay();
  }

  private subscribeMixer(): void {
    for (const release of this.offFns.splice(0)) release();
    const mixer = this._mixer;
    if (!mixer) return;
    this.offFns.push(
      mixer.on('change', () => { this.notifyUI(); this.startAutoplay(); }),
      mixer.on('end', () => {
        this.sessionWatch?.end(mixer.duration);
        this.notifyUI();
        this.dispatch('end', undefined);
      }),
      mixer.on('memberEnd', (detail) => {
        this.notifyUI();
        this.dispatch('memberend', detail);
      }),
      // The engine emits `error` for failures no command round-trip can see
      // (a seek whose restart never lands); unsubscribed, they died here.
      mixer.on('error', (error) => {
        this.notifyUI();
        this.onMixerError(error);
      }),
    );
  }

  private detach(): void {
    if (this.ownsMixer && this._mixer) this.keepStrips(this._mixer);
    this.leaveSession();
    this.moduleRoute?.release(); this.moduleRoute = undefined;
    this.moduleRegistration?.release(); this.moduleRegistration = undefined;
    this.moduleHandle = undefined;
    if (this.owner?.transport === this._mixer?.transport) this.owner?.setTransport(undefined);
    const subscriptions = this.offFns;
    const owned = this.ownsMixer ? this._mixer : undefined;
    this.offFns = [];
    this.ownsMixer = false;
    if (owned) {
      this.initialMasterVolume = owned.snapshot().masterVolume;
      this._mixer = undefined;
    }
    for (const off of subscriptions) {
      try { off(); } catch (error) { this.onMixerError(error); }
    }
    try { owned?.dispose(); } catch (error) { this.onMixerError(error); }
  }

  private teardown(): void {
    this.mounted = this.autoplayed = false;
    this.keepPlace();
    this.moduleRoute?.release(); this.moduleRoute = undefined;
    this.moduleRegistration?.release(); this.moduleRegistration = undefined;
    for (const release of this.moduleReleases.splice(0).reverse()) release();
    this.moduleRegistry?.dispose(); this.moduleRegistry = undefined;
    try { this.ownedSession?.dispose(); } catch (error) { this.onMixerError(error); }
    this.ownedSession = this.sessionWatch = undefined;
    this.moduleEnvironment?.dispose(); this.moduleEnvironment = undefined;
    this.moduleContext = undefined; this.parentModuleContext = undefined; this.moduleHandle = undefined;
    this.detach();
    this.mixerHandle?.destroy();
    this.mixerHandle = undefined;
  }

  private buildOwnedMixer(): void {
    const specs = this.memberSpecs;
    if (!specs?.length && !this.modular) return;
    const mixer = this.createMixer({
      mediaAdapterFactory: browserMediaAdapterFactory,
      masterVolume: this.initialMasterVolume,
      ...(this.contextRef ? {audioContext: this.contextRef} : {}),
      ...(this.destinationRef ? {destination: this.destinationRef} : {}),
      ...(this.modular && this.parentModuleContext ? {moduleContext: this.parentModuleContext} : {}),
      ...(this.modular && !this.parentModuleContext && this.moduleContext ? {moduleContext: this.moduleContext} : {}),
    });
    for (const spec of specs ?? []) this.addMember(mixer, spec);
    if (!this.modular && this.keptSeconds > 0) { mixer.seek(this.keptSeconds); this.keptSeconds = 0; }
    this._mixer = mixer;
    this.ownsMixer = true;
  }

  /** Re-mint only what this element owns: a borrowed graph is not ours to rebuild. */
  private rebuildOwnedMixer(): void {
    if (this.ownsMixer) this.replaceMixer();
  }

  /** Build the mix anew, after a `change` of what it is made of. It goes on as the last one did. */
  private replaceMixer(change?: () => void): void {
    const last = this.ownsMixer ? this._mixer : undefined, sounded = last?.playing || last?.waiting || this.sessionWatch?.starting;
    if (!this.modular) this.keepPlace();
    this.detach();
    change?.();
    if (!this.mounted) return;
    if (!this.memberSpecs && !this.modular) { this.render(); return; }
    this.buildOwnedMixer();
    this.attach();
    // A Session that still runs, or is about to, has taken it along.
    if (sounded && this.memberSpecs && this.moduleContext?.session?.clock.paused !== false && !this.sessionWatch?.starting) this.run(this.start());
  }

  private addMember(mixer: AudioMixer, spec: AudioMixerMemberSpec): void {
    try {
      mixer.add({
        id: spec.id,
        ...(spec.clip ? {clip: spec.clip} : {}),
        ...(spec.player ? {player: spec.player} : {}),
        ...(spec.effect ? {effect: spec.effect} : {}),
        ...(spec.volume !== undefined ? {volume: spec.volume} : {}),
      });
      this.restoreStrip(mixer, spec.id);
    } catch (error) {
      // A spec carrying neither clip nor player costs its own strip, not the
      // whole desk.
      this.onMixerError(error);
    }
  }

  /** Same id replaces, mirroring the engine's own add(). */
  private rememberSpec(spec: AudioMixerMemberSpec): void {
    this.strips.delete(spec.id);
    const kept = (this.memberSpecs ?? []).filter((existing) => existing.id !== spec.id);
    kept.push(spec);
    this.memberSpecs = kept;
  }

  /** Whether the mounted desk draws solo toggles: a change of it rebuilds the desk. */
  private soloShown = true;

  private applyMasterVolume(volume: number): void {
    const level = Math.max(0, Number.isFinite(volume) ? volume : 1);
    if (this._mixer) this._mixer.setMasterVolume(level);
    else this.initialMasterVolume = level;
    this.notifyUI();
  }

  private applySolo(id: string | null): void {
    this._mixer?.solo(id);
    this.notifyUI();
  }

  /** A present attribute wins; an absent one leaves the property value alone. */
  private applyAttributes(): void {
    if (this.getAttribute('master-volume') !== null) {
      this.applyMasterVolume(numAttr(this, 'master-volume', this.masterVolume, 0));
    }
    const {channel} = mixerSoloAttr(this);
    if (channel) this.applySolo(channel);
  }

  /** Start what this desk plays: with the player it is linked to, by itself a borrowed mixer that joins no Session, else with the Session. */
  private async start(): Promise<void> {
    this.failures.renew();
    const joins = this.ownsMixer || this.ownedSession?.participantCount;
    // Without anything to play, the Session would count on for what comes later.
    if (joins && this.sessionWatch?.empty) return;
    this.leaveEnd();
    await (this.connection.commands ?? (joins ? this.moduleContext?.session : this._mixer))?.play();
  }

  /** `autoplay` starts the ensemble once, as soon as there is one: members and nested players can come after the desk itself. */
  private startAutoplay(): void {
    if (this.autoplayed || !this.mounted || !boolAttr(this, 'autoplay')) return;
    if (this.connection.requested && !this.owner || this.connection.replaced) return;
    // A member that was just added may not have joined the own Session yet, which tells when it has.
    const own = this.ownedSession, joins = own && (this.ownsMixer || own.participantCount);
    const ready = joins ? own.participantCount : (this.ownsMixer ? this.memberSpecs : this._mixer?.snapshot().members)?.length;
    if (!ready) return;
    this.autoplayed = true;
    this.run(this.start());
  }

  // --- rendering ---

  private render(): void {
    if (!this.root) return;
    if (!this.root.ownerDocument) return;
    this.mixerHandle?.destroy();
    this.soloShown = mixerSoloAttr(this).shown;
    this.mixerHandle = this.mountMixerUI(this.root, this._mixer);
    this.appendCompatibilityStyle();
    if (this.modular && !this.root.querySelector('slot')) this.root.append(this.ownerDocument.createElement('slot'));
  }

  private snapshot(mixer: AudioMixer | undefined): AudioMixerDeskState {
    const state = mixer?.snapshot();
    return {
      master: state?.masterVolume ?? this.initialMasterVolume,
      disabled: !mixer || (!this.modular && this.connection.requested && !this.owner),
      status: this.loading ? {kind: 'loading', message: 'Preparing mixer sources.'}
        : !mixer || (!this.modular && this.connection.requested && !this.owner) || !state?.members.length
        ? {kind: 'waiting', message: 'Waiting for mixer sources.'}
        : {kind: 'ready'},
      channels: (state?.members ?? []).map((member) => ({
        id: member.id,
        label: member.id,
        value: member.volume,
        muted: member.muted,
        solo: member.solo,
      })),
    };
  }

  /**
   * Re-append the ONE compatibility style node. The presenter handle's
   * destroy() only removes the presenter's own nodes, so creating a fresh
   * style per render grew the shadow root without bound — render() runs again
   * on every `.mixer`/`.members` assignment.
   */
  private appendCompatibilityStyle(): void {
    if (!this.root?.ownerDocument) return;
    if (!this.compatibilityStyle) {
      this.compatibilityStyle = this.root.ownerDocument.createElement('style');
      // The host's box; the desk of objects paints itself from its own stylesheet (DEC-117).
      this.compatibilityStyle.textContent =
        ':host{display:block;box-sizing:border-box;inline-size:100%;min-inline-size:0;max-inline-size:100%}:host([hidden]){display:none}';
    }
    this.root.append(this.compatibilityStyle);
  }

  private notifyUI(): void {
    for (const notify of this.subscribers) notify();
  }

  private dispatch(type: string, detail: unknown): void {
    this.dispatchEvent(new CustomEvent(`webaudio:${type}`, {detail, bubbles: true, composed: true}));
  }
}

/** Register `<audio-mixer>` (or a custom tag). Idempotent, SSR-safe. */
export function defineAudioMixerElement(tag = 'audio-mixer'): void {
  defineOnce(tag, AudioMixerElement);
}
