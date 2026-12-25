// ============================================================================
// <score-recorder> — capture live note events as a Score, replay the take, and
// export it as MIDI or MusicXML. The element coordinates DOM/audio lifecycles;
// note pairing, notation, export, and view rendering live in internal modules.
// ============================================================================

import type {Score} from '../../core';
import type {HeadlessSynth} from '../headless/audio-contracts';
import {ScorePlayer} from '../headless/score-player';
import {InteractivePlayer} from '../headless/interactive-player';
import {Sound} from '../headless/sound';
import {HTMLElementBase, defineOnce, numAttr, upgradeProperties} from './internal/base';
import {downloadScoreRecorderTake} from './internal/score-recorder-export';
import {PortPresses, ScoreRecorderSession, type ScoreRecorderRecordedDetail} from '../headless/recorder';
import {recordedNotesToScore, SCORE_RECORDER_VOICE} from '../core/record';
import {mountScoreRecorderStrip, type ScoreRecorderStripHandle} from './internal/recorder-strip';
import {getAudioContextConstructor, resumeAudioContext} from '@webmusic/kernel/audio-context';
import {observeModuleContext, observeModuleInput} from '@webmusic/kernel/element';
import {
  AudioOutputPort,
  NoteInputPort,
  routeModuleOutput,
  type ConnectionLease,
  type ModuleContext,
  type ModuleHandle,
  type ModulePort,
  type NoteEvent,
  type NoteOutputPort,
} from '@webmusic/kernel/module';
import {ScorePlayerModule} from '../headless/score-module';
import {SCORE_PLAY_STYLE_CONTRACTS} from './internal/style-contracts';

export type {ScoreRecorderRecordedDetail} from '../headless/recorder';

export interface ScoreRecorderErrorDetail {
  operation: 'play';
  error: unknown;
}

/** Structural shape of a `webscore:noteon` / `webscore:noteoff` detail. */
interface NoteEventDetail {
  midi: number;
  velocity?: number;
}

// The host's box; the strip paints itself from its own stylesheet (DEC-116).
const RECORDER_HOST_STYLE = `
:host{min-width:0;max-width:100%;box-sizing:border-box}
:host(:not([hidden])){display:block}
:host([hidden]){display:none}
`;

/**
 * `<score-recorder>` attributes: `bpm` (default 120) and `quantize` (grid in
 * quarters; 0 preserves performed timing). Both values are NaN-safe. `input`
 * and `port` select a note output port to record (DEC-068).
 */
export class ScoreRecorderElement extends HTMLElementBase {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = SCORE_PLAY_STYLE_CONTRACTS['score-recorder'];
  static get observedAttributes(): string[] {
    return ['bpm', 'quantize', 'input', 'port'];
  }

  private static nextModuleId = 0;
  private readonly moduleId = `score-recorder-${++ScoreRecorderElement.nextModuleId}`;
  /** Note sink: events delivered to this port are captured while armed. */
  private readonly noteInput = new NoteInputPort({accept: (event, producer) => this.captureNote(event, producer)}, {id: 'notes', multiplicity: 'sum'});
  private readonly recorderModule: ModuleHandle = createModuleFacade(() => this.id || this.moduleId, () => this.output
    ? Object.freeze([this.noteInput, this.output.port]) : Object.freeze([this.noteInput]));
  /**
   * In a module scope, live monitoring and take auditions share one `output`
   * bus routed once under the recorder's module ID, so inside a Rack part both
   * land on one Rack channel (DEC-068).
   */
  private output?: {bus: GainNode; port: AudioOutputPort; route: ConnectionLease};
  private scope?: ModuleContext;
  private stopScope?: () => void;
  private stopInput?: () => void;
  private stopInputNotes?: () => void;
  private assignedInput?: ModuleHandle | null;
  private auditionModule?: ScorePlayerModule;
  private auditionSequence = 0;

  private root?: ShadowRoot;
  private ui?: ScoreRecorderStripHandle;
  private compatibilityStyle?: HTMLStyleElement;
  private readonly session = new ScoreRecorderSession();
  private readonly portPresses = new PortPresses(this.session);
  private live?: InteractivePlayer;
  /** What is held and not heard yet, oldest first: the monitor's AudioContext is still starting. */
  private waitingNotes: Array<{midi: number; velocity: number}> = [];
  private monitorFailure?: string;
  /** Notes have come through `.input()`. */
  private monitored = false;
  private soundRef?: HeadlessSynth;
  private explicitContext?: AudioContext;
  private sourceRef?: EventTarget;
  private sourceListening?: EventTarget;
  private seenNoteEvents = new WeakMap<Event, {target: EventTarget | null; listener: EventTarget}>();
  private takeScore?: Score;
  private playback?: ScorePlayer;
  private playbackOff?: () => void;
  private playbackGeneration = 0;
  private takePlaying = false;
  private playbackPending = false;
  private playbackFailure?: string;
  private selfListening = false;

  private readonly onNoteEvent = (event: Event): void => {
    if (!this.session.active) return;
    const detail = (event as CustomEvent<NoteEventDetail>).detail;
    if (!detail || typeof detail.midi !== 'number') return;
    // A nested/ancestor source can deliver one bubbling dispatch to both
    // subscriptions. Consume it once, while allowing the same Event object
    // to be dispatched again to its original target.
    if (event.currentTarget) {
      const previous = this.seenNoteEvents.get(event);
      if (previous?.target === event.target && previous.listener !== event.currentTarget) {
        this.seenNoteEvents.delete(event);
        return;
      }
      this.seenNoteEvents.set(event, {target: event.target, listener: event.currentTarget});
    }
    const completed = this.session.capture(
      detail.midi,
      detail.velocity ?? 100,
      event.type === 'webscore:noteon',
    );
    if (completed) this.refresh();
  };

  connectedCallback(): void {
    upgradeProperties(this, ['sound', 'source', 'audioContext', 'inputModule', 'bpm', 'quantize']);
    if (!this.root) this.root = this.attachShadow({mode: 'open'});
    this.render();
    if (!this.selfListening) {
      this.addEventListener('webscore:noteon', this.onNoteEvent);
      this.addEventListener('webscore:noteoff', this.onNoteEvent);
      this.selfListening = true;
    }
    this.attachSource();
    this.bindScope();
    this.bindInput();
  }

  disconnectedCallback(): void {
    this.releaseInput();
    this.stopScope?.();
    this.stopScope = undefined;
    this.scope = undefined;
    if (this.selfListening) {
      this.removeEventListener('webscore:noteon', this.onNoteEvent);
      this.removeEventListener('webscore:noteoff', this.onNoteEvent);
      this.selfListening = false;
    }
    this.detachSource();
    this.stopPlayback();
    this.releaseLive();
    this.releaseOutput();
    this.session.cancel();
    this.ui?.destroy();
    this.ui = undefined;
  }

  attributeChangedCallback(name: string): void {
    // bpm / quantize are read lazily when the current take stops.
    if ((name === 'input' || name === 'port') && this.isConnected) this.bindInput();
  }

  /**
   * This recorder as a note **Sink** module (DEC-068): its `notes` input port
   * captures delivered events while a take is armed.
   */
  get module(): ModuleHandle { return this.recorderModule; }

  /**
   * Explicit module input: record this module's note output port (`notes`,
   * or the one `port` names) instead of the `input` selector or the
   * enclosing scope's target. `null` disables module input.
   */
  get inputModule(): ModuleHandle | null | undefined { return this.assignedInput; }
  set inputModule(value: ModuleHandle | null | undefined) {
    if (value === this.assignedInput) return;
    this.assignedInput = value;
    if (this.isConnected) this.bindInput();
  }

  private bindScope(): void {
    this.stopScope?.();
    this.stopScope = observeModuleContext(this, (context) => {
      if (context === this.scope) return;
      this.scope = context;
      // The monitor and audition follow the new scope's AudioContext and route.
      if (this.explicitContext) return;
      this.stopPlayback();
      this.releaseLive();
      this.releaseOutput();
    });
  }

  /** Create (once per scope) the bus monitoring and auditions play into. */
  private ensureOutput(scope: ModuleContext): GainNode {
    if (this.output) return this.output.bus;
    const context = scope.audio.prepare() as AudioContext;
    const bus = context.createGain();
    const port = new AudioOutputPort(bus, {id: 'output'});
    try {
      this.output = {bus, port, route: routeModuleOutput(scope, this.recorderModule, port)};
    } catch (error) {
      port.dispose();
      bus.disconnect();
      throw error;
    }
    return bus;
  }

  private releaseOutput(): void {
    const output = this.output;
    if (!output) return;
    this.output = undefined;
    try { output.route.release(); } finally {
      output.port.dispose();
      output.bus.disconnect();
    }
  }

  private bindInput(): void {
    this.releaseInput();
    const assigned = this.assignedInput;
    // Without an explicit object or selector there is no note source to find
    // by containment: an enclosing player's notes port is an input.
    if (assigned === undefined && !this.hasAttribute('input') && !this.hasAttribute('port')) return;
    this.stopInput = observeModuleInput(this, {family: 'note', direction: 'output', port: 'notes', assigned}, (state) => {
      this.stopInputNotes?.();
      this.stopInputNotes = undefined;
      const port = state.port as NoteOutputPort | undefined;
      if (!port) return;
      const stop = port.subscribe((event) => this.captureNote(event, port));
      // An input that goes away mid-take must not leave a press open.
      this.stopInputNotes = () => { stop(); this.portPresses.release(port); };
    });
  }

  private releaseInput(): void {
    const notes = this.stopInputNotes;
    const input = this.stopInput;
    this.stopInputNotes = this.stopInput = undefined;
    try { notes?.(); } finally { input?.(); }
  }

  private captureNote(event: NoteEvent, port?: NoteOutputPort): void {
    if (this.portPresses.accept(event, port)) this.refresh();
  }

  /** The AudioContext and route monitoring uses: explicit, else the scope's output bus. */
  private audioRoute(): {context?: AudioContext; destination?: AudioNode} {
    if (this.explicitContext || !this.scope) return {context: this.explicitContext};
    const bus = this.ensureOutput(this.scope);
    return {context: bus.context as AudioContext, destination: bus};
  }

  get bpm(): number {
    return numAttr(this, 'bpm', 120, 1);
  }
  set bpm(value: number) {
    this.setAttribute('bpm', String(value));
  }

  get quantize(): number {
    return numAttr(this, 'quantize', 0, 0);
  }
  set quantize(value: number) {
    this.setAttribute('quantize', String(value));
  }

  /** Override the live-monitor and take-playback timbre. */
  set sound(sound: HeadlessSynth | undefined) {
    this.stopPlayback();
    this.soundRef = sound;
    this.releaseLive();
  }
  get sound(): HeadlessSynth | undefined {
    return this.soundRef;
  }

  /** Share an AudioContext with live monitoring and take playback. */
  set audioContext(context: AudioContext | undefined) {
    this.stopPlayback();
    this.explicitContext = context;
    this.releaseLive();
    this.releaseOutput();
  }
  get audioContext(): AudioContext | undefined {
    return this.explicitContext;
  }

  /** Extra note-event source, useful when the input lives elsewhere in the DOM. */
  set source(target: EventTarget | undefined) {
    if (target === this.sourceRef) return;
    this.detachSource();
    this.session.discardPending();
    this.seenNoteEvents = new WeakMap();
    this.sourceRef = target;
    this.attachSource();
  }
  get source(): EventTarget | undefined {
    return this.sourceRef;
  }

  get player(): InteractivePlayer {
    return this.ensureLive();
  }

  get take(): Score | undefined {
    return this.takeScore;
  }

  get recordingActive(): boolean {
    return this.session.active;
  }

  /** Whether a take is being captured: `.recordingActive`, named as `<audio-recorder>` names it (DEC-161). */
  get recording(): boolean {
    return this.session.active;
  }

  /** Whether the last take is playing back. */
  get playing(): boolean {
    return this.takePlaying;
  }

  /** Start a take when idle and stop it while recording, as the record button does. */
  toggle(): void {
    if (this.session.active) this.stop();
    else this.record();
  }

  /** Play the last take back; nothing happens without one, or while it plays. */
  playTake(): void {
    if (this.takeScore && !this.playback) this.togglePlayback();
  }

  /**
   * Download the last take, under `fileName`: a name ending `.musicxml` or
   * `.xml` is MusicXML, any other MIDI — as `<audio-recorder>` downloads its
   * take as WAV (DEC-161). Nothing happens without a take.
   */
  downloadTake(fileName = 'recording.mid'): void {
    if (!this.takeScore) return;
    downloadScoreRecorderTake(this.takeScore, /\.(musicxml|xml)$/i.test(fileName) ? 'musicxml' : 'midi', fileName);
  }

  /** Feed and monitor a note directly; recording is conditional on being armed. */
  input = (midi: number, velocity: number, on: boolean): void => {
    // The take comes first: it holds what was played, whether or not that can be heard.
    if (this.session.capture(midi, velocity, on)) this.refresh();
    try {
      this.monitor(midi, velocity, on);
    } catch (error) {
      this.reportMonitorFailure(error);
    }
  };

  /**
   * Sound a note, or end it. A new AudioContext takes a moment to start, and
   * a browser starts none without a press: a note waits for it as long as it is
   * held, and one let go before that is not heard any more.
   */
  private monitor(midi: number, velocity: number, on: boolean): void {
    // A supplied Sound has one route. Live input takes precedence over take
    // playback, so this releases the playback route before reconnecting monitoring.
    const live = this.ensureLive();
    this.monitored = true;
    // Without Web Audio there is nothing to hear.
    if (!this.explicitContext && !this.scope && !getAudioContextConstructor()) return;
    if (!on) {
      const waiting = this.waitingNotes.findIndex((note) => note.midi === midi);
      if (waiting < 0) live.noteOff(SCORE_RECORDER_VOICE, midi);
      else this.waitingNotes.splice(waiting, 1);
      return;
    }
    if (this.monitorFailure !== undefined) {
      this.monitorFailure = undefined;
      this.refresh();
    }
    if (live.context.state === 'running') {
      live.noteOn(SCORE_RECORDER_VOICE, midi, velocity, 3600);
      return;
    }
    this.waitingNotes.push({midi, velocity});
    // Asked for in the press itself, and again in each: the browser may grant now what it refused before.
    void live.preload().then(() => {
      if (this.live !== live) return;
      for (const note of this.waitingNotes.splice(0)) live.noteOn(SCORE_RECORDER_VOICE, note.midi, note.velocity, 3600);
    }).catch((error: unknown) => {
      if (this.live !== live) return;
      this.waitingNotes = [];
      this.reportMonitorFailure(error);
    });
  }

  /**
   * Start the monitor's AudioContext ahead of the first note, in the press that
   * arms the take: Safari needs up to half a second, and a short note would be
   * over by then. A recorder that is fed another way is left without one until a
   * note does come through `.input()`.
   */
  private prepareMonitor(): void {
    const fedOtherwise = this.scope || this.sourceRef || this.assignedInput || this.hasAttribute('input') || this.hasAttribute('port');
    if (!this.isConnected || fedOtherwise && !this.monitored) return;
    // What fails here fails again for the note, and is reported then.
    try { void this.ensureLive().preload().catch(() => {}); } catch { /* As above. */ }
  }

  private releaseLive(): void {
    const live = this.live;
    this.live = undefined;
    this.waitingNotes = [];
    live?.dispose();
  }

  /** Arm a fresh take and discard the previously completed take. */
  record(): void {
    this.stopPlayback();
    this.session.start();
    this.takeScore = undefined;
    this.refresh();
    this.prepareMonitor();
    // Capture began, as `<audio-recorder>` announces it (DEC-161).
    this.dispatchEvent(new CustomEvent('webscore:recordingstart', {bubbles: true, composed: true}));
  }

  /** Stop and notate the active take, returning the last take when already idle. */
  stop(): Score | undefined {
    const notes = this.session.finish();
    if (notes == null) return this.takeScore;
    this.takeScore = recordedNotesToScore(notes, {
      bpm: this.bpm,
      quantize: this.quantize,
    });
    this.refresh();
    if (this.takeScore) {
      this.dispatchEvent(new CustomEvent('webscore:recorded', {
        detail: {score: this.takeScore} satisfies ScoreRecorderRecordedDetail,
        bubbles: true,
        composed: true,
      }));
    }
    return this.takeScore;
  }

  private ensureLive(): InteractivePlayer {
    if (this.playback) this.stopPlayback();
    if (!this.live) {
      const route = this.audioRoute();
      this.live = new InteractivePlayer({audioContext: route.context, ...(route.destination ? {destination: route.destination} : {})});
      const sound = this.soundRef ??
        Sound.oscillator({type: 'triangle', gain: 0.2, releaseSeconds: 0.05});
      this.live.addVoice(
        SCORE_RECORDER_VOICE,
        sound,
        {synthOwnership: this.soundRef ? 'borrowed' : 'owned'},
      );
    }
    return this.live;
  }

  private attachSource(): void {
    if (!this.selfListening || !this.sourceRef || this.sourceRef === this || this.sourceListening) return;
    this.sourceListening = this.sourceRef;
    this.sourceListening.addEventListener('webscore:noteon', this.onNoteEvent);
    this.sourceListening.addEventListener('webscore:noteoff', this.onNoteEvent);
  }

  private detachSource(): void {
    const source = this.sourceListening;
    this.sourceListening = undefined;
    source?.removeEventListener('webscore:noteon', this.onNoteEvent);
    source?.removeEventListener('webscore:noteoff', this.onNoteEvent);
  }

  /** Play the last take back, or stop it while it plays. */
  togglePlayback(): void {
    if (!this.takeScore) return;
    if (this.playback) {
      this.stopPlayback();
      return;
    }
    // Sound is deliberately single-route. Suspend live monitoring before the
    // take player adopts the same borrowed timbre; the next input lazily
    // rebuilds monitoring after playback releases it.
    this.live?.allNotesOff();
    this.releaseLive();

    const generation = ++this.playbackGeneration;
    this.playbackFailure = this.monitorFailure = undefined;
    let playback: ScorePlayer;
    const scope = this.explicitContext ? undefined : this.scope;
    let bus: GainNode | undefined;
    if (scope) {
      try { bus = this.ensureOutput(scope); } catch (error) {
        this.reportPlaybackFailure(error);
        return;
      }
    }
    if (scope && bus) {
      // In a module scope the take auditions as a Session-free member of that
      // scope through the recorder's output bus, so it lands on the
      // recorder's route (a Rack channel, a desk or the device) without
      // moving the scope's transport.
      const id = `${this.recorderModule.id}:take-${++this.auditionSequence}`;
      const destination = bus;
      const module = new ScorePlayerModule(this.takeScore, {
        synth: this.soundRef, id,
        context: scope.derive({id: `${id}:context`, session: null, transport: null, target: null, admit: null, destination: () => destination}),
      });
      this.auditionModule = module;
      playback = module.player;
    } else {
      playback = new ScorePlayer(this.takeScore, {
        synth: this.soundRef,
        audioContext: this.explicitContext,
      });
    }
    this.playback = playback;
    this.playbackOff = playback.on('end', () => {
      if (this.playback === playback && generation === this.playbackGeneration) {
        this.stopPlayback();
      }
    });
    this.takePlaying = true;
    this.playbackPending = true;
    this.refresh();
    const audition = this.auditionModule;
    // Asked for in the press itself: a browser forgets it while the take's sound still loads.
    if (scope && audition) void resumeAudioContext(scope.audio.prepare()).catch(() => {});
    void (audition ? audition.prepare().then(() => playback.play()) : playback.play()).then(() => {
      if (this.playback !== playback || generation !== this.playbackGeneration) return;
      this.playbackPending = false;
      this.refresh();
    }).catch((error: unknown) => {
      if (this.playback !== playback || generation !== this.playbackGeneration) return;
      this.stopPlayback();
      this.reportPlaybackFailure(error);
    });
  }

  private reportPlaybackFailure(error: unknown): void {
    this.playbackFailure = error instanceof Error ? error.message : String(error);
    this.reportFailure(error);
  }

  private reportMonitorFailure(error: unknown): void {
    this.monitorFailure = error instanceof Error ? error.message : String(error);
    this.reportFailure(error);
  }

  /** What the strip shows as an error. */
  private get failure(): string | undefined { return this.playbackFailure ?? this.monitorFailure; }

  private reportFailure(error: unknown): void {
    this.refresh();
    this.dispatchEvent(new CustomEvent<ScoreRecorderErrorDetail>('webscore:error', {
      detail: {operation: 'play', error},
      bubbles: true,
      composed: true,
    }));
  }

  /** Stop the take playing back; nothing happens while none plays. */
  stopPlayback(): void {
    this.playbackFailure = this.monitorFailure = undefined;
    this.playbackGeneration += 1;
    this.playbackOff?.();
    this.playbackOff = undefined;
    const audition = this.auditionModule;
    this.auditionModule = undefined;
    if (audition) audition.dispose();
    else this.playback?.dispose();
    this.playback = undefined;
    this.takePlaying = false;
    this.playbackPending = false;
    this.refresh();
  }

  private render(): void {
    if (!this.root) return;
    this.ui?.destroy();
    this.ui = mountScoreRecorderStrip(this.root, {
      snapshot: () => ({
        recording: this.session.active,
        playing: this.takePlaying,
        busy: this.playbackPending,
        ...(this.playbackPending ? {status: 'Preparing take playback…'}
          : this.failure ? {status: this.failure, statusKind: 'error' as const} : {}),
        recordedCount: this.session.noteCount,
        takeCount: this.takeScore
          ? this.takeScore.parts.reduce((sum, part) => sum + part.notes.length, 0)
          : undefined,
      }),
      toggleRecording: () => {
        if (this.session.active) this.stop();
        else this.record();
      },
      togglePlayback: () => this.togglePlayback(),
      export: (format) => {
        if (this.takeScore) downloadScoreRecorderTake(this.takeScore, format === 'mid' ? 'midi' : 'musicxml');
      },
    }, {
      exportFormats: [{id: 'mid', label: 'MIDI'}, {id: 'xml', label: 'MusicXML'}],
      onError: (error) => this.dispatchEvent(new CustomEvent<ScoreRecorderErrorDetail>('webscore:error', {detail: {operation: 'play', error}, bubbles: true, composed: true})),
    });
    if (!this.compatibilityStyle) {
      this.compatibilityStyle = this.root.ownerDocument.createElement('style');
      this.compatibilityStyle.dataset.webmusicCompatibility = 'score-recorder';
      this.compatibilityStyle.textContent = RECORDER_HOST_STYLE;
    }
    this.root.append(this.compatibilityStyle);
    this.refresh();
  }

  private refresh(): void {
    if (!this.ui) return;
    this.ui.update();
  }
}

/** Register `<score-recorder>` (or a custom tag). Idempotent and SSR-safe. */
export function defineScoreRecorderElement(tag = 'score-recorder'): void {
  defineOnce(tag, ScoreRecorderElement);
}

/** A frozen module handle whose ID follows the element's DOM id (DEC-068). */
function createModuleFacade(id: () => string, ports: () => readonly ModulePort[]): ModuleHandle {
  return Object.freeze({
    get id() { return id(); },
    ports,
  });
}
