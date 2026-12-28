import {companionPlayer, observeCompanionSource} from '../../play/element/internal/companion-target';
// ============================================================================
// <audio-view> — a recording drawn along its time axis.
//
// The `type` attribute picks the drawing (`waveform` by default, `spectrogram`,
// `pitch`); switching it at runtime disposes the old visualizer and re-renders.
// What sounds now is measured, so live readings are Analyze's (`<audio-meter>`,
// DEC-169); a live signal scrolling past is `<audio-live>`.
//
//   <audio-player id="p" src="/mp3/Arabesque%20No.1.mp3"></audio-player>
//   <audio-view input="#p" type="waveform" pixels-per-second="100" interactive></audio-view>
//   <audio-view input="#p" type="spectrogram" color-map="magma" min-freq="20" max-freq="16000"></audio-view>
//   <audio-view input="#p" type="pitch" min-pitch="48" max-pitch="84"></audio-view>
//   <audio-view peaks-src="song.json" annotate></audio-view>
//
// Data comes from properties (`.peaks` / `.spectrogram` / `.pitch` /
// `.frequencyData` / `.clip` / `.regions` / `.options`) or from a URL: `src` decodes audio, while
// `peaks-src` reads BBC audiowaveform v2 JSON and decodes NOTHING. Binding to
// an `<audio-player>` borrows structural live state/time and DOM events,
// so binding does not require @webmusic/audio/play; only the `src` loader
// resolves `@webmusic/audio/io` dynamically (DEC-172).
//
// Geometry — zoom, offset and the visible window — lives in ONE headless
// AudioTimeline the element owns, kept in step with what the renderer actually
// painted through its `onViewportChange`. `zoom`, `visibleRange()`, `panTo()`
// all read the same numbers the surface is drawn from, and nothing here
// re-derives them.
//
// Methods: visibleRange() panTo(startSeconds) setZoom(pixelsPerSecond)
// Events (webaudio:*, all `{bubbles, composed}`):
//   seek {seconds, region?}    a pointer click on an `interactive` surface, or
//                              its Arrow/Home/End keyboard equivalent. A bound
//                              player's own transport announces its seeks
//                              itself — this element never re-emits those.
//   regionchange {regions}     an `annotate` drag created a region; `regions`
//                              is the element's whole list, not just the new one
//   viewportchange {startSeconds, endSeconds}
//                              the visible window moved: user pan/zoom and
//                              programmatic panTo()/setZoom() alike
//   error {error}              a `src` / `peaks-src` load or a render failed
// ============================================================================

import {
  Region,
  createAudioClip,
  createRegion,
  peaksFromWaveformData,
  type AudioClip,
  type AudioFormat,
  type AudioPeaks,
  type WaveformDataJSON,
  isAudioClipEditorPort,
  type AudioClipEditorPort,
  type AudioInteractionSession,
  type AudioDocumentPlaybackBinding,
  type AudioPlaybackSourceSnapshot,
} from '../../core';
import {observeElementSource} from '@webmusic/kernel/element';
import type {ModuleHandle, SourcePort} from '@webmusic/kernel/module';
import {createAudioViewEditing, type AudioViewEditing} from '../headless/audio-editing';
import {audioDocumentPlaybackCompatible} from '../core/document-playback';
import {createAudioSequenceWaveform, type AudioSequenceWaveform} from '../headless/sequence-waveform';
import {renderWaveformVisualizer} from '../render/waveform';
import {renderSpectrogramVisualizer} from '../render/spectrogram-view';
import {renderPitchVisualizer} from '../render/pitch-view';
import {createAudioView, type AudioView, type AudioViewType} from '../headless/audio-view';
import {bindPlayerToWaveform} from '../render/binding';
import {createAudioTimeline, type AudioTimeline} from '../headless/timeline';
import {computeClipPeaks, peaksDuration} from '../core/peaks';
import type {
  AudioViewport,
  PitchContourData,
  PitchRenderOptions,
  ViewPlayerBinding,
  RenderedAudioVisualizer,
  SpectrogramData,
  SpectrogramRenderOptions,
  WaveformRenderOptions,
} from '../core/types';
import {
  WebMusicElement,
  boolAttr,
  defineOnce,
  numAttr,
  upgradeProperties,
} from './internal/base';
import {applyAudioPresenterSurface, outlineAudioViewHost, prepareAudioViewHost} from './internal/surface';
import {
  mountStage,
  mountSurfaceSlider,
  type StageHandle,
  type SurfaceSliderHandle,
} from '@webmusic/ui/stage';
import {mountStatus, mountStatusOver, type StatusHandle, type StatusState} from '@webmusic/ui/status';
import {browserDecodeContext} from '../../io/decode-context';
import {AUDIO_VIEW_STYLE_CONTRACTS} from './internal/style-contracts';

/** The union of option bags `<audio-view>` accepts across its three types. */
export type AudioViewRenderOptions = WaveformRenderOptions & SpectrogramRenderOptions & PitchRenderOptions;

/** The visualization a `<audio-view>` draws: the Headless view's type. */
export type {AudioViewType} from '../headless/audio-view';

/** Pointer behavior; seeking modes require `interactive`. */
export type AudioViewDragMode = 'seek' | 'scrub' | 'pan' | 'none';

/** `timeupdate` detail dispatched by `<audio-player>`. */
interface TimeUpdateDetail {
  seconds: number;
  duration: number;
  progress?: number;
}

/** Optional playback-owned scratch capability; View never creates an audio graph. */
interface BoundScratchSession {
  readonly active: boolean;
  moveToSeconds(seconds: number, audible?: boolean): void;
  end(resume?: boolean): void | Promise<void>;
}

interface BoundPlayerFacade {
  readonly clip?: AudioClip;
  readonly seconds?: number;
  readonly currentTime?: number;
  readonly duration?: number;
  readonly playing?: boolean;
  readonly scratching?: boolean;
  readonly documentBinding?: AudioDocumentPlaybackBinding;
  readonly source?: AudioPlaybackSourceSnapshot;
  seek?(seconds: number): void;
  beginScratch?(): BoundScratchSession | undefined;
}

/**
 * The renderers' zoom accepts the window start the element anchored, so the
 * one paint at the new scale already shows the anchored window. Visualizers
 * typed without the second parameter simply ignore it.
 */

/** Scale the renderers draw at when nothing asks for another one. */
const DEFAULT_PIXELS_PER_SECOND = 100;

/** Public properties that may have been assigned before the upgrade. */
const PROPS = [
  'loading',
  'inputModule',
  'clip',
  'peaks',
  'spectrogram',
  'pitch',
  'frequencyData',
  'regions',
  'options',
  'type',
  'zoom',
  'interactive',
  'dragMode',
  'annotate',
  'follow',
  'scrollable',
  'editor',
  'interactionSession',
] as const;

// Numeric attributes mirrored onto the renderer options bag (all NaN-safe).
const NUMERIC_OPTION_ATTRS: ReadonlyArray<readonly [attr: string, key: string]> = [
  ['pixels-per-second', 'pixelsPerSecond'], // horizontal zoom (waveform / spectrogram)
  ['height', 'height'], // surface height in CSS px
  ['amplitude', 'amplitude'], // waveform vertical gain
  ['device-pixel-ratio', 'devicePixelRatio'], // render resolution override
  ['min-freq', 'minFreq'], // spectrogram band, Hz
  ['max-freq', 'maxFreq'],
  ['min-db', 'minDb'], // spectrogram colour-mapping dB range
  ['max-db', 'maxDb'],
  ['min-pitch', 'minPitch'], // pitch: MIDI pitch at the bottom edge
  ['max-pitch', 'maxPitch'], // pitch: MIDI pitch at the top edge
  ['bands', 'bands'], // waveform multi-band colour band count
  ['history', 'historyTrail'], // waveform recent-history glow window (seconds)
];

// String attributes mirrored onto the renderer options bag.
const STRING_OPTION_ATTRS: ReadonlyArray<readonly [attr: string, key: string]> = [
  ['wave-color', 'waveColor'], // waveform fill
  ['progress-color', 'progressColor'], // played portion, left of the playhead
  ['playhead-color', 'playheadColor'], // playhead line
  ['background-color', 'backgroundColor'], // surface background
  ['color-map', 'colorMap'], // spectrogram colormap name
  ['color-mode', 'colorMode'], // waveform colouring: static | multiband | colormap
  ['channel-layout', 'channelLayout'], // waveform: merge | split (stacked stereo)
  ['pitch-color', 'pitchColor'], // pitch contour
];

/**
 * Attributes that only change how the current data is painted. None of them
 * can change WHICH data the element holds, so none of them needs the stage
 * rebuilt — see {@link AudioViewElement.applyOptionsInPlace}. `pixels-per-second`
 * is handled before this set: it has a cheaper live-zoom path of its own.
 */
const IN_PLACE_OPTION_ATTRS: ReadonlySet<string> = new Set([
  ...NUMERIC_OPTION_ATTRS.map(([attr]) => attr),
  ...STRING_OPTION_ATTRS.map(([attr]) => attr),
  'scrollable',
  'virtualization',
]);

/** What the element is waiting for, per type — never a silent blank surface. */
const EMPTY_STATE_MESSAGES: Readonly<Record<AudioViewType, string>> = {
  waveform: 'No audio to draw — assign .clip or .peaks',
  spectrogram: 'No spectrogram to draw — assign .spectrogram',
  pitch: 'No pitch to draw — assign .pitch or .clip',
};

// What a waveform view draws before its audio arrives (DEC-082): no samples at all.
let noPeaks: AudioPeaks | undefined;
function emptyPeaks(): AudioPeaks | undefined {
  return noPeaks ??= computeClipPeaks(createAudioClip({sampleRate: 48_000, channelData: [new Float32Array(0)]}));
}

/** Accessible names for a view that is displayed rather than operated. */
const DISPLAY_LABELS: Readonly<Record<AudioViewType, string>> = {
  waveform: 'Audio waveform',
  spectrogram: 'Audio spectrogram',
  pitch: 'Audio pitch',
};

/** The accessible name of a seekable (interactive) time-axis view. */
const SEEK_LABEL = 'Audio position';

const NO_REGIONS: readonly Region[] = Object.freeze([]);

/** Announced but not drawn: instructions and explanations (Visual design → Type). */
const VISUALLY_HIDDEN: Readonly<Partial<CSSStyleDeclaration>> = Object.freeze({
  position: 'absolute', width: '1px', height: '1px', margin: '-1px', padding: '0', border: '0',
  overflow: 'hidden', clipPath: 'inset(50%)', whiteSpace: 'nowrap',
});

const AUDIO_FORMATS = new Set<AudioFormat>([
  'wav',
  'aiff',
  'mp3',
  'flac',
  'ogg',
  'opus',
  'm4a',
  'aac',
  'webm',
]);

function audioFormatAttr(raw: string | null): AudioFormat | undefined {
  const value = raw?.trim().toLowerCase();
  if (!value) return undefined;
  if (AUDIO_FORMATS.has(value as AudioFormat)) return value as AudioFormat;
  throw new Error(`Unsupported audio format "${value}".`);
}

/**
 * Seconds of audio a peaks pyramid covers. It is the only duration a
 * `peaks-src` view has: nothing decoded the audio, so there is no clip to ask.
 */
export class AudioViewElement extends WebMusicElement {
  /** What of this Element can be styled (DEC-101): the presenters it mounts, its own parts and tokens, and its style attributes. */
  static readonly styleContract = AUDIO_VIEW_STYLE_CONTRACTS['audio-view'];
  /** How a host makes it as tall as a box (DEC-094), applied by Kernel `fitElementHeight`. Its `height` attribute is the surface's. */
  static readonly hostFit = Object.freeze({kind: 'attribute', least: 32} as const);
  static get observedAttributes(): string[] {
    return [
      'src',
      'peaks-src',
      'format',
      'type',
      'loading',
      'input',
      'port',
      'interactive',
      'drag-mode',
      'annotate',
      'follow',
      'scrollable',
      'virtualization',
      'width',
      ...NUMERIC_OPTION_ATTRS.map(([attr]) => attr),
      ...STRING_OPTION_ATTRS.map(([attr]) => attr),
    ];
  }

  private explicitClip?: AudioClip;
  private sourceClip?: AudioClip;
  private explicitPeaks?: AudioPeaks;
  private sourcePeaks?: AudioPeaks;
  private explicitSpectrogram?: SpectrogramData;
  private explicitPitch?: PitchContourData;
  /**
   * The Headless view of the drawn clip (DEC-172): its peaks, computed once per
   * clip, and the pitch it tracks, dropped when the clip changes.
   */
  private model: AudioView = this.createModel();
  private modelError?: Error;
  /** The source port `port` names on the input module (DEC-169), and its subscription. */
  private followedSource?: SourcePort<AudioClip>;
  private followedSourceCleanup?: () => void;
  private explicitFrequencyData?: SpectrogramData | readonly SpectrogramData[];
  private explicitRegions?: readonly Region[];
  private explicitOptions?: AudioViewRenderOptions;
  private explicitEditor?: AudioClipEditorPort;
  private explicitInteractionSession?: AudioInteractionSession;
  private editing?: AudioViewEditing;
  /** The waveform source drawing a borrowed editor's visible content. */
  private editorWaveform?: AudioSequenceWaveform;
  private editorDrawnContent?: unknown;
  private editorCleanup?: () => void;
  private editorStateCleanup?: () => void;
  private editorGeneration = 0;
  private editorResolutionRevision = 0;

  private rendered?: RenderedAudioVisualizer;
  private renderedClip?: AudioClip;
  private renderedDuration = 0;
  private host?: HTMLElement;
  private surfaceSlider?: SurfaceSliderHandle;
  private trackGesture?: {
    zoom: number;
    seconds: number;
    offset: number;
    pending?: number;
    last?: number;
    scratch?: BoundScratchSession;
  };
  /** A released gesture remains borrowed until playback-owned inertia settles. */
  private releasedScratch?: {session: BoundScratchSession; cleanup(): void};
  /**
   * An absolute (`drag-mode="seek"`) pointer drag: the press seeks at once,
   * moves are coalesced to one seek per animation frame and release flushes
   * the exact final position.
   */
  private seekDrag?: {pressed: boolean; pending?: {seconds: number; region?: Region}; last?: number};
  private dragFrame = 0;
  /** True while a drag frame callback runs: renderers then paint synchronously. */
  private inFrame = false;
  private seekRevision = 0;
  private viewportUnsubscribe?: () => void;
  private boundPlayer?: EventTarget;
  private playerUnbind?: () => void;
  private playerTargetCleanup?: () => void;
  private playerTargetGeneration = 0;
  private playerSelectionError?: Error;
  private vizBinding?: {unsubscribe(): void};
  private bindingRevision = 0;
  private presentationRevision = 0;
  private sourceToken = 0;
  private sourceAbort?: AbortController;
  private sourceError?: Error;
  private peaksToken = 0;
  private peaksAbort?: AbortController;
  private peaksError?: Error;
  private assignedRole?: string;
  private assignedAriaLabel?: string;
  private stage?: StageHandle;
  private status?: StatusHandle;
  private timelineInstance?: AudioTimeline;
  private updatingOptionsInPlace = false;
  private pendingOptionsInPlace = false;
  /** The last window announced, so a repaint is never mistaken for a pan. */
  private announcedRange?: AudioViewport;

  protected override onMount(): void {
    // Register rollback before the property upgrade below can build a stage.
    this.own(() => this.teardown());
    prepareAudioViewHost(this);
    outlineAudioViewHost(this);
    upgradeProperties(this, PROPS);
    this.syncBusyState();
    this.applyWidth();
    this.bindPlayer();
    if (this.hasEditorIntent()) { this.bindEditor(); return; }
    if (this.hasAttribute('peaks-src') && !this.explicitPeaks) void this.loadPeaksSource();
    if (this.hasAttribute('src') && !this.explicitClip) void this.loadSource();
    else this.refresh();
  }

  attributeChangedCallback(name: string, previous: string | null, next: string | null): void {
    // A write that changes nothing — a framework re-applying its props, or
    // `setAttribute(name, getAttribute(name))` — must not cost a rebuild.
    if (!this.isConnected || previous === next) return;
    if (name === 'loading') {
      this.syncBusyState();
      this.refresh();
      return;
    }
    if (name === 'input' || name === 'port') {
      this.bindPlayer();
      this.refresh();
      return;
    }
    if (name === 'src' || name === 'format') {
      if (this.hasEditorIntent()) { this.bindEditor(); return; }
      void this.loadSource();
      return;
    }
    if (name === 'peaks-src') {
      if (this.hasEditorIntent()) { this.bindEditor(); return; }
      void this.loadPeaksSource();
      return;
    }
    if (name === 'width') {
      this.applyWidth();
      return;
    }
    // Recompose gesture ownership without rebuilding the data or canvas.
    if (name === 'follow' || name === 'annotate' || name === 'interactive' || name === 'drag-mode') {
      this.configureAccessibility();
      this.bindVisualizer();
      return;
    }
    // Live zoom: re-scale the existing surface in place (keeps scroll position
    // and playhead) instead of tearing the canvas down and rebuilding it.
    if (name === 'pixels-per-second' && this.rendered) {
      const pps = numAttr(this, 'pixels-per-second', Number.NaN);
      if (Number.isFinite(pps) && pps > 0) {
        this.applyZoom(pps);
        return;
      }
    }
    if (IN_PLACE_OPTION_ATTRS.has(name)) {
      this.applyOptionsInPlace();
      return;
    }
    this.refresh();
  }

  /**
   * Reflect the `width` attribute as `--webmusic-audio-view-width`, which the
   * tag's default rule reads (DEC-094): like an `<img>`'s `width`, it is a
   * default a page's rule or a host's inline `width` overrides, never
   * something that clears them.
   */
  private applyWidth(): void {
    const raw = this.getAttribute('width')?.trim();
    if (!raw) this.style.removeProperty('--webmusic-audio-view-width');
    else this.style.setProperty('--webmusic-audio-view-width', /^\d+(\.\d+)?$/.test(raw) ? `${raw}px` : raw);
  }

  // ---- Public properties ----

  /** Caller-owned asynchronous preparation; independent of this view's source loaders. */
  get loading(): boolean {
    return boolAttr(this, 'loading', false);
  }
  set loading(loading: boolean) {
    this.setAttribute('loading', loading ? 'true' : 'false');
  }

  /** Borrowed document owner; the caller keeps it. Undefined detaches it. */
  set editor(value: AudioClipEditorPort | undefined) {
    if (value !== undefined && !isAudioClipEditorPort(value)) throw new TypeError('editor must implement AudioClipEditorPort');
    if (value !== undefined && this.hasIndependentSource()) throw new Error('source-conflict: An editor cannot be combined with independent audio sources');
    if (value && this.explicitInteractionSession && this.explicitInteractionSession.getSnapshot().documentId !== value.getSnapshot().documentId) throw new Error('The interaction session belongs to another document');
    if (this.explicitEditor === value) return;
    this.explicitEditor = value;
    if (this.isConnected) this.bindEditor();
  }
  get editor(): AudioClipEditorPort | undefined { return this.editing?.editor ?? this.explicitEditor; }
  set interactionSession(value: AudioInteractionSession | undefined) {
    if (value && this.editor && value.getSnapshot().documentId !== this.editor.getSnapshot().documentId) throw new Error('The interaction session belongs to another document');
    if (value === this.explicitInteractionSession) return;
    this.explicitInteractionSession = value;
    if (this.isConnected) this.bindEditor();
  }
  get interactionSession(): AudioInteractionSession | undefined { return this.editing?.session ?? this.explicitInteractionSession; }

  set clip(clip: AudioClip | undefined) {
    this.assertIndependentSource(clip);
    // Clearing an empty source must not rebind a document view and discard its session.
    if (clip === this.explicitClip && (clip || this.hasEditorIntent())) return;
    if (clip) {
      this.cancelClipLoad();
      this.sourceClip = undefined;
    }
    this.explicitClip = clip;
    this.invalidateDerivedPeaks();
    if (this.isConnected) {
      if (this.hasEditorIntent()) { this.bindEditor(); return; }
      if (!clip && this.hasAttribute('src')) void this.loadSource();
      else this.refresh();
    }
  }
  /**
   * The module whose player this view follows (DEC-094), as a Score view's
   * `.inputModule` names its source: `null` follows nothing, a module follows
   * the Element that owns it (through any relays), and `undefined` falls back
   * to the `input` selector, then the enclosing player. A host that cables
   * views hands them the module a cord carries.
   */
  set inputModule(module: ModuleHandle | null | undefined) {
    if (module === this.assignedModule) return;
    this.assignedModule = module;
    if (this.isConnected) { this.bindPlayer(); this.refresh(); };
  }
  get inputModule(): ModuleHandle | null | undefined { return this.assignedModule; }
  private assignedModule?: ModuleHandle | null;

  get clip(): AudioClip | undefined {
    return this.explicitClip;
  }

  /**
   * The clip this view draws now (DEC-094): its own `.clip`, then what `src`
   * loaded, then its player's. `.clip` reports only a clip given to the view;
   * this reports what it shows. Undefined while it shows an editor's document
   * or nothing.
   */
  get resolvedClip(): AudioClip | undefined {
    return this.resolveClip();
  }

  set peaks(peaks: AudioPeaks | undefined) {
    this.assertIndependentSource(peaks);
    if (peaks === this.explicitPeaks && (peaks || this.hasEditorIntent())) return;
    if (peaks) {
      this.cancelPeaksLoad();
      this.sourcePeaks = undefined;
    }
    this.explicitPeaks = peaks;
    if (this.isConnected) {
      if (this.hasEditorIntent()) this.bindEditor();
      else if (!peaks && this.hasAttribute('peaks-src')) void this.loadPeaksSource();
      else this.refresh();
    }
  }
  get peaks(): AudioPeaks | undefined {
    return this.explicitPeaks ?? this.sourcePeaks;
  }

  set spectrogram(spectrogram: SpectrogramData | undefined) {
    this.assertIndependentSource(spectrogram);
    if (spectrogram === this.explicitSpectrogram && this.hasEditorIntent()) return;
    this.explicitSpectrogram = spectrogram;
    if (this.isConnected) { if (this.hasEditorIntent()) this.bindEditor(); else this.refresh(); }
  }
  get spectrogram(): SpectrogramData | undefined {
    return this.explicitSpectrogram;
  }

  /**
   * The pitch contour the `pitch` type draws — Analyze's `trackPitch` result
   * fits as it is. Without one, the view tracks the clip it draws, its
   * channels averaged, while it shows that it is loading (DEC-169).
   */
  set pitch(pitch: PitchContourData | undefined) {
    this.assertIndependentSource(pitch);
    if (pitch === this.explicitPitch && this.hasEditorIntent()) return;
    this.explicitPitch = pitch;
    // Only the pitch drawing reads it: another type keeps its surface.
    if (this.isConnected) { if (this.hasEditorIntent()) this.bindEditor(); else if (this.type === 'pitch') this.refresh(); }
  }
  get pitch(): PitchContourData | undefined {
    return this.explicitPitch;
  }

  /**
   * STFT data driving the waveform's frequency-aware colour modes
   * (`color-mode="multiband"` / `"colormap"`). An array colours a `split`
   * stereo display per channel. Falls back to `.spectrogram`, which is the
   * same payload seen from the other type's point of view.
   */
  set frequencyData(data: SpectrogramData | readonly SpectrogramData[] | undefined) {
    this.assertIndependentSource(data);
    if (data === this.explicitFrequencyData && this.hasEditorIntent()) return;
    this.explicitFrequencyData = data;
    if (this.isConnected) { if (this.hasEditorIntent()) this.bindEditor(); else this.refresh(); }
  }
  get frequencyData(): SpectrogramData | readonly SpectrogramData[] | undefined {
    return this.explicitFrequencyData;
  }

  set regions(regions: readonly Region[] | undefined) {
    this.explicitRegions = regions;
    const current = this.baseRegions();
    this.timeline.setRegions(current);
    this.rendered?.setRegions(this.withElementRegionSkin(current));
    // The drag binding accumulates only the regions IT created, on top of the
    // list it was bound with. A replaced list has to rebind, or the next drag
    // would re-add the regions this assignment just dropped.
    if (this.annotate && this.isConnected) this.bindVisualizer();
  }
  get regions(): readonly Region[] | undefined {
    return this.explicitRegions;
  }

  set options(options: AudioViewRenderOptions | undefined) {
    this.explicitOptions = options;
    if (this.isConnected) this.refresh();
  }
  get options(): AudioViewRenderOptions | undefined {
    return this.explicitOptions;
  }

  /** Reflects the `type` attribute; unknown values fall back to `waveform`. */
  get type(): AudioViewType {
    const raw = this.getAttribute('type');
    return raw === 'spectrogram' || raw === 'pitch' ? raw : 'waveform';
  }
  set type(type: AudioViewType) {
    this.setAttribute('type', type);
  }

  /**
   * The horizontal scale the surface is actually drawn at, in pixels per
   * second: the `pixels-per-second` attribute, else `.options.pixelsPerSecond`,
   * else the renderers' own default. It never reports 0 for a view that is
   * being drawn — a zoom control reading it would otherwise start from a scale
   * nothing uses.
   */
  get zoom(): number {
    const fromAttribute = numAttr(this, 'pixels-per-second', Number.NaN);
    if (Number.isFinite(fromAttribute) && fromAttribute > 0) return fromAttribute;
    const fromOptions = this.explicitOptions?.pixelsPerSecond;
    if (fromOptions !== undefined && Number.isFinite(fromOptions) && fromOptions > 0) {
      return fromOptions;
    }
    return DEFAULT_PIXELS_PER_SECOND;
  }
  set zoom(pixelsPerSecond: number) {
    this.setZoom(pixelsPerSecond);
  }

  /**
   * Re-zoom the waveform / spectrogram in place — keeps the scroll position and
   * playhead, unlike a re-render. Reflects `pixels-per-second`, so it is the
   * smooth path for a live zoom control.
   */
  setZoom(pixelsPerSecond: number): void {
    if (!(Number.isFinite(pixelsPerSecond) && pixelsPerSecond > 0)) return;
    this.setAttribute('pixels-per-second', String(pixelsPerSecond));
  }

  /**
   * Whether pointer and keyboard input seek the view. Tri-state like `follow`
   * and `scrollable`: absent → off, present → on unless explicitly negated
   * (`interactive="false"`).
   */
  get interactive(): boolean {
    return boolAttr(this, 'interactive', false);
  }
  set interactive(on: boolean) {
    this.setAttribute('interactive', on ? 'true' : 'false');
  }

  /** Track dragging is opt-in; `seek` retains the original position slider. */
  get dragMode(): AudioViewDragMode {
    const value = this.getAttribute('drag-mode');
    return value === 'scrub' || value === 'pan' || value === 'none' ? value : 'seek';
  }
  set dragMode(mode: AudioViewDragMode) {
    this.setAttribute('drag-mode', mode);
  }

  /**
   * Whether dragging across the surface creates a region. Each drag emits
   * `webaudio:regionchange` with the element's WHOLE region list — the ones it
   * already had plus the new one. Editing existing regions is deliberately not
   * part of this contract.
   */
  get annotate(): boolean {
    return boolAttr(this, 'annotate', false);
  }
  set annotate(on: boolean) {
    this.setAttribute('annotate', on ? 'true' : 'false');
  }

  /**
   * Whether the playhead auto-follows playback (the view scrolls to keep it
   * centred). Reflects the `follow` attribute; defaults to `interactive`, so
   * `interactive` views follow by default but can opt out with `follow="false"`.
   */
  get follow(): boolean {
    return boolAttr(this, 'follow', this.interactive);
  }
  set follow(on: boolean) {
    this.setAttribute('follow', on ? 'true' : 'false');
  }

  /**
   * Whether the user can pan the waveform horizontally (scrollbar / wheel /
   * drag). Reflects the `scrollable` attribute; defaults to `true`. When off the
   * surface is locked, but programmatic `follow` can still move it.
   */
  get scrollable(): boolean {
    return boolAttr(this, 'scrollable', true);
  }
  set scrollable(on: boolean) {
    this.setAttribute('scrollable', on ? 'true' : 'false');
  }

  // ---- Timeline / viewport ----

  /**
   * The element's geometry model. Replace this hook to seed a subclass's own
   * timeline (a fixed window, a shared one); everything zoom-, offset- and
   * window-shaped in this element reads and writes exactly this object.
   */
  protected createTimeline(): AudioTimeline {
    return createAudioTimeline({
      durationSeconds: this.resolveDuration(),
      pixelsPerSecond: this.zoom,
    });
  }

  /**
   * Built on first use and kept for the element's whole life: a disconnect must
   * not cost the window the user was looking at, and `zoom` / `visibleRange()`
   * are readable before the first mount.
   */
  private get timeline(): AudioTimeline {
    return (this.timelineInstance ??= this.createTimeline());
  }

  /**
   * The window the surface currently paints, in seconds — `undefined` when it
   * paints no time axis at all (nothing rendered, or no duration yet).
   * Consumers can use this to display the visible window.
   */
  visibleRange(): AudioViewport | undefined {
    if (!this.rendered) return undefined;
    if (!(this.resolveDuration() > 0)) return undefined;
    return this.timeline.visibleRange();
  }

  /**
   * Scroll so the visible window starts at `startSeconds`, clamped to the clip.
   * The counterpart of {@link visibleRange}: a "jump to chorus" button can
   * drive this view through this method.
   */
  panTo(startSeconds: number): void {
    if (!Number.isFinite(startSeconds) || this.centeredPlayhead()) return;
    const start = Math.max(0, startSeconds);
    this.timeline.setOffset(start * this.zoom);
    // The renderer is the surface of record: it clamps against its own content
    // and reports back through onViewportChange, which re-seats the timeline.
    this.rendered?.setOffset?.(start);
    this.announceViewport();
    if (this.dragMode === 'pan') this.surfaceSlider?.update();
  }

  /**
   * Live re-scale: the renderer keeps its DOM, the timeline keeps the window.
   * The timeline anchors the zoom (the playhead while it is in view, else the
   * window centre) and the renderer paints that anchored window directly, so
   * its report back cannot replace the anchor with the old pixel offset.
   */
  private applyZoom(pixelsPerSecond: number): void {
    this.surfaceSlider?.cancelGesture();
    // Final-release callbacks can reenter after UIKit released its pointer.
    this.cancelTrackGesture();
    const rendered = this.rendered;
    const range = rendered ? this.visibleRange() : undefined;
    const {playheadSeconds} = this.timeline.snapshot;
    const anchor = !range || (playheadSeconds >= range.startSeconds && playheadSeconds <= range.endSeconds)
      ? playheadSeconds
      : (range.startSeconds + range.endSeconds) / 2;
    this.timeline.setZoom(pixelsPerSecond, anchor);
    if (rendered) {
      // A centered playhead anchors itself; the renderer ignores a start there.
      const startSeconds = range && !this.centeredPlayhead() ? this.timeline.visibleRange().startSeconds : undefined;
      rendered.setZoom(pixelsPerSecond, startSeconds);
    }
    this.announceViewport();
  }

  /** Seat the timeline on the window the renderer actually painted. */
  private adoptViewport(viewport: AudioViewport, announce: boolean): void {
    const pixelsPerSecond = this.zoom;
    const width = Math.max(0, viewport.endSeconds - viewport.startSeconds) * pixelsPerSecond;
    this.timeline.setViewport(width);
    this.timeline.setOffset(Math.max(0, viewport.startSeconds) * pixelsPerSecond);
    if (this.dragMode === 'pan') this.surfaceSlider?.update();
    if (announce) this.announceViewport();
    // A first paint is not a pan: record it so the next real move is the first
    // event a listener sees.
    else this.announcedRange = this.timeline.visibleRange();
  }

  /** Tell listeners the window moved — once per distinct window. */
  private announceViewport(): void {
    const range = this.visibleRange();
    if (!range) return;
    const previous = this.announcedRange;
    if (
      previous &&
      previous.startSeconds === range.startSeconds &&
      previous.endSeconds === range.endSeconds
    ) {
      return;
    }
    this.announcedRange = range;
    this.dispatchEvent(
      new CustomEvent('webaudio:viewportchange', {detail: range, bubbles: true, composed: true}),
    );
  }

  /** Read the window back off the renderer and announce it if it moved. */
  private syncViewportFromRenderer(): void {
    const viewport = this.rendered?.viewport?.();
    if (viewport) this.adoptViewport(viewport, true);
  }

  /** Re-seat the timeline on a freshly rendered surface and follow its window. */
  private syncTimeline(): void {
    this.timeline.setDuration(this.resolveDuration());
    this.timeline.setPlayhead(this.currentSeconds());
    this.timeline.setZoom(this.zoom);
    this.timeline.setRegions(this.baseRegions());
    const rendered = this.rendered;
    if (!rendered) return;
    const viewport = rendered.viewport?.();
    if (viewport) this.adoptViewport(viewport, false);
    // Pan and zoom performed by the user (scrollbar, wheel) surface only here;
    // without this subscription the timeline would drift the moment anyone
    // touched the scrollbar.
    this.viewportUnsubscribe = rendered.onViewportChange?.((next) =>
      this.adoptViewport(next, true),
    );
  }

  // ---- Rendering ----

  private teardown(): void {
    this.cancelClipLoad();
    this.cancelPeaksLoad();
    this.cancelPitch();
    this.playerTargetGeneration++; this.playerTargetCleanup?.(); this.playerTargetCleanup = undefined;
    this.unbindPlayer();
    const generation = this.unbindEditor();
    if (generation !== this.editorGeneration) return;
    const revision = this.teardownRendered();
    if (generation !== this.editorGeneration || revision !== this.presentationRevision) return;
    this.stage?.destroy();
    this.stage = undefined;
  }

  private teardownRendered(): number {
    const revision = ++this.presentationRevision;
    this.bindingRevision++;
    const slider = this.surfaceSlider, viewport = this.viewportUnsubscribe;
    const binding = this.vizBinding, rendered = this.rendered, status = this.status;
    this.surfaceSlider = undefined;
    this.viewportUnsubscribe = undefined;
    this.vizBinding = undefined;
    this.rendered = undefined;
    const editorWaveform = this.editorWaveform;
    this.editorWaveform = undefined;
    this.editorDrawnContent = undefined;
    this.renderedClip = undefined;
    this.renderedDuration = 0;
    this.status = undefined;
    this.host = undefined;
    // Cancellation can synchronously attach a newer editor or presentation.
    // Release only the captured lifetime, never fields installed by callbacks.
    const failures: unknown[] = [];
    for (const cleanup of [() => slider?.destroy(), () => viewport?.(), () => binding?.unsubscribe(),
      () => rendered?.dispose(), () => editorWaveform?.dispose(), () => status?.destroy()]) {
      try { cleanup(); } catch (error) { failures.push(error); }
    }
    if (revision === this.presentationRevision) this.configureAccessibility();
    for (const error of failures.slice(1)) console.error('[WebAudio] Audio View presentation cleanup failed', error);
    if (failures.length) throw failures[0];
    return revision;
  }

  /** Drop what was derived from the drawn clip: a new model derives it again. */
  private invalidateDerivedPeaks(): void {
    this.model.dispose();
    this.model = this.createModel();
  }

  private createModel(): AudioView {
    const model = createAudioView(undefined, {type: 'waveform'});
    // Tracking ends off the render pass: redraw a pitch view then, and say a failure once.
    // What the pass itself tells the model, such as its clip, is no reason to draw again.
    model.subscribe((state) => {
      if (this.model !== model) return;
      if (state.pitch.status === 'error' && state.pitch.error !== this.modelError) {
        this.modelError = state.pitch.error;
        this.onViewError(state.pitch.error!);
      }
      const ended = state.pitch.status === 'ready' || state.pitch.status === 'error';
      if (ended && this.isConnected && this.type === 'pitch') this.refresh();
    });
    return model;
  }

  private resolveClip(): AudioClip | undefined {
    if (this.hasEditorIntent()) return undefined;
    if (this.explicitClip) return this.explicitClip;
    if (this.sourceClip) return this.sourceClip;
    // A `port` names the source port that lends the clip (DEC-169); its owner lends only time.
    if (this.getAttribute('port') !== null) {
      const snapshot = this.followedSource?.snapshot();
      return snapshot?.readiness === 'ready' ? snapshot.value : undefined;
    }
    // A wrapped player's resolved data takes precedence over a wrapper's old
    // authored clip. Explicit View data remains the standalone override above.
    return this.playerFacade()?.clip ?? (this.boundPlayer as BoundPlayerFacade | undefined)?.clip;
  }

  private resolvePeaks(): AudioPeaks | undefined {
    // Precomputed peaks first — that is the whole point of `peaks-src`: a view
    // that never decodes audio.
    if (this.explicitPeaks) return this.explicitPeaks;
    if (this.sourcePeaks) return this.sourcePeaks;
    const clip = this.resolveClip();
    if (!clip) return undefined;
    // A waveform has no use for the pitch of a new clip: a model that drew one before would track it.
    if (clip !== this.model.state.clip) this.model.setType('waveform');
    this.model.setClip(clip);
    return this.model.peaks();
  }

  /** Only data drawable in the selected mode makes the view independent of its owner. */
  private hasIndependentData(): boolean {
    if (this.type === 'spectrogram') return this.explicitSpectrogram !== undefined;
    if (this.type === 'pitch' && this.explicitPitch) return true;
    return !!(this.explicitPeaks || this.sourcePeaks || (this.explicitClip ?? this.sourceClip)?.hasSamples);
  }

  /**
   * `virtualization` as an attribute: absent keeps the renderer default (on), a
   * number overrides the buffer-screens window, anything else reads as the same
   * tri-state boolean every other flag here uses.
   */
  private virtualizationAttr(): boolean | {bufferScreens: number} | undefined {
    const raw = this.getAttribute('virtualization');
    if (raw == null) return undefined;
    const bufferScreens = Number(raw.trim());
    if (raw.trim() !== '' && Number.isFinite(bufferScreens) && bufferScreens >= 0) {
      return {bufferScreens};
    }
    return boolAttr(this, 'virtualization', true);
  }

  /**
   * The option bag handed to the renderer. Replace this hook to add or override
   * options without re-implementing the attribute mirroring.
   */
  protected renderOptions(): AudioViewRenderOptions {
    const opts: Record<string, unknown> = {};
    for (const [attr, key] of NUMERIC_OPTION_ATTRS) {
      if (this.getAttribute(attr) == null) continue;
      const value = numAttr(this, attr, Number.NaN);
      if (Number.isFinite(value)) opts[key] = value;
    }
    for (const [attr, key] of STRING_OPTION_ATTRS) {
      const value = this.getAttribute(attr);
      if (value != null && value !== '') opts[key] = value;
    }
    opts.scrollable = this.scrollable;
    const virtualization = this.virtualizationAttr();
    if (virtualization !== undefined) opts.virtualization = virtualization;
    const regions = this.baseRegions();
    if (regions.length > 0) opts.regions = this.withElementRegionSkin(regions);
    const duration = this.resolveDuration();
    if (duration > 0) opts.durationSeconds = duration;
    // Element defaults follow the shared semantic palette. The renderers resolve
    // these paint tokens against their surface, retaining caller theme changes.
    const skin: Partial<AudioViewRenderOptions> =
      this.type === 'waveform'
        ? {
            waveColor: 'var(--wm-waveform, var(--wm-foreground-muted, light-dark(#999, #777)))',
            progressColor: 'var(--wm-waveform-progress, var(--wm-foreground, light-dark(#444, #ccc)))',
            playheadColor: 'var(--wm-playhead, #c0392b)',
          }
        : this.type === 'pitch'
          ? {
              pitchColor: 'var(--wm-audio-view-pitch, var(--wm-foreground, light-dark(#111, #eee)))',
              guideColor: 'var(--wm-audio-view-guide, var(--wm-border, light-dark(#d8d8d8, #333)))',
              playheadColor: 'var(--wm-playhead, #c0392b)',
            }
          : {playheadColor: 'var(--wm-playhead, #c0392b)'};
    // Explicit `.options` (a property bag) wins over the attributes.
    return {
      ...skin, ...opts, ...this.explicitOptions,
      // The gesture contract owns its anchor, including the silent clip edges.
      playheadMode: this.centeredPlayhead() ? 'center' : 'position',
    } as AudioViewRenderOptions;
  }

  /**
   * The element's current regions: an explicit `.regions` assignment, else the
   * ones the clip carries. One list, used for drawing, for hit-testing and as
   * the seed `annotate` merges new drags onto.
   */
  private baseRegions(): readonly Region[] {
    return this.explicitRegions ?? this.resolveClip()?.regions ?? NO_REGIONS;
  }

  private withElementRegionSkin(regions: readonly Region[]): readonly Region[] {
    // A spectrogram's region is drawn on its colour map, which no scheme changes; a waveform's on the themed
    // surface, so it takes a token and follows the scheme (DEC-101).
    const defaultColor = this.type === 'spectrogram'
      ? 'rgba(255,255,255,0.7)'
      : 'var(--wm-audio-view-region, light-dark(rgb(0 0 0 / 12%), rgb(255 255 255 / 16%)))';
    return regions.map((region) =>
      region.color ? region : new Region({...region.toJSON(), color: defaultColor}),
    );
  }

  private refresh(): void {
    if (!this.stage) {
      // The stage is held before it draws. A drawing can ask for another (a listener that answers a failure
      // does), and one asked for while the stage was still being mounted would mount a second over it.
      this.stage = mountStage(
        this,
        {render: (surface) => { if (this.stage) this.renderStage(surface); }},
        {label: 'Audio visualization', onError: (error) => this.onViewError(error)},
      );
      applyAudioPresenterSurface(this, this.stage.element, 'audio-view', 'stage');
    }
    this.stage.update();
  }

  /**
   * Draw one pass into the stage surface. Replace this hook to render another
   * visualization while keeping the element's stage, binding and accessibility.
   */
  protected renderStage(host: HTMLElement): void {
    const generation = this.editorGeneration;
    const revision = this.teardownRendered();
    if (generation !== this.editorGeneration || revision !== this.presentationRevision) return;
    host.style.width = '100%';
    this.host = host;

    if (this.hasEditorIntent()) {
      if (!this.editing?.state.available) return this.renderUnavailable(host, this.getAttribute('data-editor-state') === 'source-conflict' ? 'Editor conflicts with an independent audio source' : 'Audio editor unavailable');
      if (this.type !== 'waveform') return this.renderUnavailable(host, 'Waveform only', 'Sequence documents support waveform views. Render explicit audio before using a clip-only view.');
      // A read-only follow: draw the editor's visible content (including a shared draft).
      const state = this.editing.state;
      const content = state.interaction.draft?.content ?? state.document.content;
      this.editorWaveform = createAudioSequenceWaveform(content, state.document.assets);
      this.editorDrawnContent = content;
      this.rendered = renderWaveformVisualizer(host, this.editorWaveform, {...this.renderOptions(),
        durationSeconds: content.length / content.sampleRate});
      this.renderedDuration = this.resolveDuration();
      this.syncTimeline(); this.configureAccessibility(); this.updateDocumentPlayback(); this.bindVisualizer();
      return;
    }
    const owner = this.ownerState();
    if (this.loading || (!this.hasIndependentData() && (owner?.loading || owner?.loadError || this.playerSelectionError))) {
      return this.renderEmpty(host);
    }
    if (this.playerFacade()?.source?.kind === 'sequence' && !this.explicitClip && !this.sourceClip && !this.explicitPeaks && !this.sourcePeaks) {
      return this.renderUnavailable(host, 'No rendered audio', 'This player contains a sequence. Bind the same editor for its waveform, or supply explicitly rendered audio.');
    }

    const options = this.renderOptions();
    this.renderedClip = this.resolveClip();
    this.renderedDuration = this.resolveDuration();
    switch (this.type) {
      case 'spectrogram': {
        if (!this.explicitSpectrogram) return this.renderEmpty(host);
        this.rendered = renderSpectrogramVisualizer(host, this.explicitSpectrogram, options);
        break;
      }
      case 'pitch': {
        const pitch = this.resolvePitch();
        if (!pitch) return this.renderEmpty(host, this.pitchError());
        this.rendered = renderPitchVisualizer(host, pitch, options);
        break;
      }
      default: {
        const peaks = this.resolvePeaks();
        if (!peaks) {
          const blank = this.waitsForAudio() ? emptyPeaks() : undefined;
          return blank ? this.renderEmptyWaveform(host, blank, options) : this.renderEmpty(host);
        }
        // The waveform tints by frequency (color-mode multiband/colormap) from
        // `.frequencyData`, computed from the same channel as `.peaks`.
        this.rendered = renderWaveformVisualizer(host, peaks, {
          ...options,
          // `.options.frequencyData` (e.g. a per-channel array for a split
          // stereo view) wins, then the `.frequencyData` property, and last the
          // single `.spectrogram` — the same payload, seen from the other type.
          frequencyData:
            options.frequencyData ?? this.explicitFrequencyData ?? this.explicitSpectrogram,
        });
        break;
      }
    }
    this.syncTimeline();
    this.configureAccessibility();
    this.bindVisualizer();
  }

  /** True when no audio has been given and none is loading or has failed: the data is missing, nothing else. */
  private waitsForAudio(): boolean {
    const owner = this.ownerState();
    return !this.loading && !this.sourceAbort && !this.peaksAbort && !owner?.loading
      && !this.peaksError && !this.sourceError && !owner?.loadError && !this.playerSelectionError;
  }

  /**
   * The audio has not arrived, but the view has (DEC-082): draw an empty
   * waveform lane with the waiting indicator over it (DEC-052). The layer
   * takes no pointer input and goes with the presentation; `.clip` and
   * `.peaks` stay `undefined`.
   */
  private renderEmptyWaveform(host: HTMLElement, blank: AudioPeaks, options: ReturnType<AudioViewElement['renderOptions']>): void {
    this.rendered = renderWaveformVisualizer(host, blank, options);
    host.style.position = 'relative';
    // UI Kit's one helper for a status over a surface (DEC-094).
    this.status = mountStatusOver(host, {snapshot: (): StatusState => ({kind: 'waiting', message: EMPTY_STATE_MESSAGES.waveform})});
    this.configureAccessibility();
  }

  /**
   * Say what is missing instead of leaving a blank box. Nothing is disposed or
   * latched here, so assigning the missing data and refreshing draws normally.
   */
  private renderEmpty(host: HTMLElement, failure?: Error): void {
    this.status = mountStatus(
      host,
      {snapshot: (): StatusState => {
        if (this.loading || this.sourceAbort || this.peaksAbort) return {kind: 'loading', message: 'Loading audio visualization'};
        if (this.type === 'pitch' && this.tracksPitch()) return {kind: 'loading', message: 'Tracking pitch'};
        const owner = this.ownerState();
        if (owner?.loading) return {kind: 'loading', message: 'Loading audio source'};
        const error = failure ?? this.peaksError ?? this.sourceError ?? owner?.loadError ?? this.playerSelectionError;
        return error ? {kind: 'error', message: error.message}
          : {kind: 'waiting', message: EMPTY_STATE_MESSAGES[this.type]};
      }},
      {classNames: {root: 'wui-status--embedded'}},
    );
    this.configureAccessibility();
  }

  /**
   * A view that cannot draw this source. The surface shows one short line;
   * the explanation is announced with it but visually hidden (Visual design:
   * a component surface carries no explanatory prose).
   */
  private renderUnavailable(host: HTMLElement, message: string, explanation?: string): void {
    const status = this.status = mountStatus(host, {snapshot: () => ({kind: 'empty', message})}, {classNames: {root: 'wui-status--embedded'}});
    if (explanation) {
      const detail = host.ownerDocument.createElement('span');
      detail.dataset.statusDetail = '';
      Object.assign(detail.style, VISUALLY_HIDDEN);
      detail.textContent = ` ${explanation}`;
      status.element.append(detail);
    }
    this.configureAccessibility();
  }

  /**
   * Re-draw with new options without disturbing the stage.
   *
   * The renderers bake colour, height and gain into the canvas they build, so
   * there is no "set colour" call to make: in place means rebuilding the
   * visualizer into the SAME stage surface and putting the window and playhead
   * back. What survives is everything a full refresh() destroys — the surface
   * node and anything mounted beside it, and the element's scroll position.
   */
  private applyOptionsInPlace(): void {
    if (this.updatingOptionsInPlace) {
      this.pendingOptionsInPlace = true;
      return;
    }
    const host = this.host;
    if (!host || !this.rendered) {
      this.refresh();
      return;
    }
    // Stage.update() clears the surface's children. This path deliberately
    // retains caller content beside the visualizer, so it needs its own
    // bounded re-entry loop around renderStage() instead of using Stage's.
    this.updatingOptionsInPlace = true;
    let passes = 0;
    try {
      do {
        this.pendingOptionsInPlace = false;
        try {
          const range = this.visibleRange();
          const {playheadSeconds} = this.timeline.snapshot;
          const announced = this.announcedRange;
          const generation = this.editorGeneration, revision = this.presentationRevision + 1;
          this.renderStage(host);
          if (generation !== this.editorGeneration || revision !== this.presentationRevision || this.host !== host) return;
          // Only the paint changed, so restore what was already announced:
          // putting the window back must not look like an external pan.
          this.announcedRange = announced;
          if (range) this.panTo(range.startSeconds);
          if (playheadSeconds > 0) this.rendered?.redraw(playheadSeconds, false);
        } catch (error) {
          this.reportInPlaceError(error);
          return;
        }
        passes++;
      } while (this.pendingOptionsInPlace && this.isConnected && this.host === host && passes < 32);
      if (this.pendingOptionsInPlace && this.isConnected && this.host === host) {
        this.reportInPlaceError(new Error('AudioView in-place update did not stabilize after 32 passes'));
      }
    } finally {
      this.pendingOptionsInPlace = false;
      this.updatingOptionsInPlace = false;
    }
  }

  private reportInPlaceError(error: unknown): void {
    // Match Stage's contained error sink: a consumer's throwing or async
    // reporter cannot escape the attribute change that caused the repaint.
    try {
      void Promise.resolve(this.onViewError(error)).catch(() => {});
    } catch {
      /* keep the original render failure contained */
    }
  }

  // ---- Player binding (input="#id", or port), structural live observation + events ----

  private bindPlayer(): void {
    const generation = ++this.playerTargetGeneration;
    this.playerTargetCleanup?.(); this.playerTargetCleanup = undefined;
    this.playerSelectionError = undefined;
    const selector = this.getAttribute('input');
    const portName = this.getAttribute('port');
    const current = (): boolean => this.isConnected && generation === this.playerTargetGeneration &&
      this.getAttribute('input') === selector && this.getAttribute('port') === portName;
    let initial = true;
    // `.inputModule`, then `input` (an alias of `player`); with neither, the enclosing player scope is
    // followed. A `port` follows that module's named source port for the clip (DEC-169).
    const cleanup = observeCompanionSource(this, (target, state, source) => {
      if (!current()) return;
      const changed = target !== this.boundPlayer || source !== this.followedSource;
      const previousError = this.playerSelectionError?.message;
      this.playerSelectionError = state === 'invalid' ? new Error('Invalid player selector')
        : state === 'ambiguous' ? new Error('Player selector matches multiple elements') : undefined;
      this.followSource(source);
      this.connectPlayer(state === 'ready' ? target : undefined);
      this.updateDocumentPlayback();
      if (state === 'invalid') this.onViewError(this.playerSelectionError!);
      if (!initial && (changed || previousError !== this.playerSelectionError?.message) && !this.hasEditorIntent()) this.refresh();
    }, this.assignedModule);
    initial = false;
    const release = (): void => { cleanup(); this.followSource(undefined); };
    if (generation === this.playerTargetGeneration) this.playerTargetCleanup = release; else release();
  }

  /** Follow the source port a `port` names: a new clip there redraws. */
  private followSource(source: SourcePort<AudioClip> | undefined): void {
    if (source === this.followedSource) return;
    const previous = this.followedSourceCleanup;
    this.followedSourceCleanup = undefined;
    this.followedSource = source;
    previous?.();
    if (!source) return;
    let seen = source.snapshot();
    const unsubscribe = source.subscribe((snapshot) => {
      if (this.followedSource !== source || !this.isConnected) return;
      const same = snapshot.readiness === seen.readiness && snapshot.value === seen.value && snapshot.error === seen.error;
      seen = snapshot;
      if (!same && !this.hasEditorIntent()) this.refresh();
    });
    if (this.followedSource === source) this.followedSourceCleanup = unsubscribe;
    else unsubscribe();
  }

  /**
   * Loading and failure of what lends the clip: the named source port's,
   * which publishes its owner's own load (DEC-171), else the followed owner's.
   */
  private ownerState(): {loading?: boolean; loadError?: Error} {
    const snapshot = this.followedSource?.snapshot();
    if (!snapshot) return (this.boundPlayer as {loading?: boolean; loadError?: Error} | undefined) ?? {};
    const failure = snapshot.error;
    return {loading: snapshot.readiness === 'loading',
      loadError: snapshot.readiness !== 'error' ? undefined : failure instanceof Error ? failure : new Error(String(failure ?? 'Source failed'))};
  }

  /**
   * The pitch to draw: `.pitch`, else the contour the Headless view tracks for
   * the clip drawn (DEC-172). Tracking starts once per clip and redraws the
   * view when it ends; a newer clip or the view's teardown aborts it.
   */
  private resolvePitch(): PitchContourData | undefined {
    if (this.explicitPitch) return this.explicitPitch;
    const clip = this.resolveClip();
    if (!clip?.hasSamples) { this.model.setClip(undefined); return undefined; }
    this.model.setClip(clip);
    this.model.setType('pitch');
    return this.model.state.pitch.data;
  }

  /** True while the drawn clip's pitch is being tracked. */
  private tracksPitch(): boolean {
    return !this.explicitPitch && this.model.state.pitch.status === 'tracking';
  }

  /** The failure of tracking the drawn clip's pitch, if it failed. */
  private pitchError(): Error | undefined {
    return this.explicitPitch ? undefined : this.model.state.pitch.error;
  }

  private cancelPitch(): void {
    this.invalidateDerivedPeaks();
  }

  private connectPlayer(target: Element | undefined): void {
    if (target === this.boundPlayer) return;
    this.unbindPlayer();
    this.boundPlayer = target;
    if (target) {
      const active = (event: Event): boolean => {
        if (!this.isConnected || this.boundPlayer !== target || event.target !== target) return false;
        // Owners can announce disposal before mutation delivery. Release the
        // removed owner now instead of rebuilding from its retained clip.
        if (target.getRootNode() !== this.getRootNode()) {
          this.bindPlayer();
          this.refresh();
          return false;
        }
        return true;
      };
      const onSourceChange = (event: Event): void => {
        if (!active(event)) return;
        if (this.hasEditorIntent()) { this.updateDocumentPlayback(); this.bindVisualizer(); return; }
        // Immutable clip identity invalidates the derived cache in resolvePeaks.
        // A new player using the same clip must not copy/rescan all PCM again.
        this.refresh();
      };
      const onLoaded = (event: Event): void => {
        if (!active(event)) return;
        if (this.hasEditorIntent()) { this.updateDocumentPlayback(); this.bindVisualizer(); return; }
        if (!this.rendered ||
            this.resolveClip() !== this.renderedClip ||
            this.resolveDuration() !== this.renderedDuration) {
          this.refresh();
        } else {
          // Graph readiness changes the available transport, not immutable data.
          // Keep the painted window/focus and bind the current player in place.
          this.bindVisualizer();
          const seconds = this.currentSeconds();
          this.timeline.setPlayhead(seconds);
          this.rendered?.redraw(seconds, false);
          this.surfaceSlider?.update();
        }
      };
      const onLoadStateChange = (event: Event): void => {
        // An editor-bound view draws document content; player loading never rebuilds its editor.
        if (active(event) && !this.hasEditorIntent() && !this.hasIndependentData()) this.refresh();
      };
      const listeners: Array<[string, EventListener]> = [
        ['webaudio:loadstatechange', onLoadStateChange],
        ['webaudio:loaded', onLoaded],
        ['webaudio:sourcechange', onSourceChange],
        ['webaudio:playerchange', onSourceChange],
        ['webaudio:documentstatechange', onSourceChange],
      ];
      // Register rollback before a custom target's subscription can throw.
      this.playerUnbind = () => {
        for (const [name, listener] of listeners) target.removeEventListener(name, listener);
      };
      for (const [name, listener] of listeners) {
        if (this.boundPlayer !== target) break;
        target.addEventListener(name, listener);
      }
    }
    this.bindVisualizer();
  }

  private unbindPlayer(): void {
    this.bindingRevision++;
    this.playerUnbind?.();
    this.playerUnbind = undefined;
    this.vizBinding?.unsubscribe();
    this.vizBinding = undefined;
    this.boundPlayer = undefined;
    this.invalidateDerivedPeaks();
  }

  /**
   * (Re)connect the rendered visualizer to its inputs: a bound player's DOM
   * events, and — when `annotate` is on — drag-to-create regions. Annotation
   * does not need a player, so the binding is created for either reason.
   */
  private bindVisualizer(): void {
    const revision = ++this.bindingRevision;
    this.vizBinding?.unsubscribe();
    this.vizBinding = undefined;
    const rendered = this.rendered;
    if (!rendered) return;
    if (this.hasEditorIntent() && !this.documentPlaybackCompatible() && !this.annotate) {
      this.updateDocumentPlayback();
      return;
    }
    const annotate = this.annotate;
    if (!this.boundPlayer && !annotate) return;

    const redraw = (seconds: number | undefined, follow: boolean | undefined, currentFrame: boolean): void => {
      if (this.rendered !== rendered || revision !== this.bindingRevision) return;
      if (this.hasEditorIntent() && !this.documentPlaybackCompatible()) return;
      if (seconds !== undefined) this.timeline.setPlayhead(seconds);
      if (this.rendered !== rendered || revision !== this.bindingRevision) return;
      const follows = !!follow && this.shouldFollow();
      if (currentFrame && seconds !== undefined && rendered.redrawFrame) rendered.redrawFrame(seconds, follows);
      else rendered.redraw(seconds, follows);
      if (this.rendered !== rendered || revision !== this.bindingRevision) return;
      this.surfaceSlider?.update();
      if (follows || this.centeredPlayhead()) this.syncViewportFromRenderer();
    };
    const binding = bindPlayerToWaveform(this.playerAdapter(), {
      ...rendered,
      redraw: (seconds, follow) => redraw(seconds, follow, false),
      redrawFrame: (seconds, follow) => redraw(seconds, follow, true),
    }, {
      followPlayhead: this.follow,
      seekOnClick: false, // the element wires its own click→seek + webaudio:seek
      // Only when nothing else owns the pointer. With `interactive` the kit's
      // SurfaceSlider is mounted on this very node and captures the pointer, so
      // two independent owners would run one gesture: the slider scrubbing the
      // playhead across the region the drag is drawing.
      draggableRegions: annotate && !this.interactive,
      surface: this.host,
      ...(annotate ? {onRegionChange: (created) => this.commitDragRegions(created)} : {}),
    });
    if (revision !== this.bindingRevision || this.rendered !== rendered) binding.unsubscribe();
    else this.vizBinding = binding;
  }

  /**
   * Borrow live position/activity when the selected player exposes them.
   * Legacy DOM event targets keep their event-only position projection, and
   * an inert adapter still lets annotate work without a player.
   */
  private playerAdapter(): ViewPlayerBinding {
    const target = this.boundPlayer;
    const playerView = this.playerFacade();
    const revision = this.bindingRevision;
    const current = (): boolean => this.isConnected && revision === this.bindingRevision &&
      target === this.boundPlayer && playerView === this.playerFacade();
    const position = playerView?.seconds ?? playerView?.currentTime;
    const hasLivePosition = typeof position === 'number' && Number.isFinite(position);
    const timeline = this.timeline;
    return {
      on: (event, listener) => {
        if (!target || !current()) return () => {};
        const handler = (domEvent: Event): void => {
          if (current() && domEvent.target === target) listener((domEvent as CustomEvent<TimeUpdateDetail>).detail);
        };
        const domName = `webaudio:${event}`;
        target.addEventListener(domName, handler);
        return () => target.removeEventListener(domName, handler);
      },
      seek: (seconds) => current() ? playerView?.seek?.(seconds) : undefined,
      get seconds() {
        return current() ? playerView?.seconds ?? playerView?.currentTime ?? timeline.snapshot.playheadSeconds : timeline.snapshot.playheadSeconds;
      },
      get duration() {
        return current() ? playerView?.duration ?? 0 : 0;
      },
      get playing() {
        return current() && hasLivePosition ? playerView?.playing : undefined;
      },
      get scratching() {
        return current() && hasLivePosition ? playerView?.scratching : undefined;
      },
    };
  }

  /**
   * A drag created a region. render/binding.ts accumulates only the regions IT
   * created — it starts from an empty array — so the element merges them onto
   * the list it already had; without this the first drag would silently discard
   * every pre-existing region, in the event AND on the surface.
   */
  private commitDragRegions(created: readonly Region[]): void {
    const regions = [...this.baseRegions(), ...created];
    this.timeline.setRegions(regions);
    this.rendered?.setRegions(this.withElementRegionSkin(regions));
    this.dispatchEvent(
      new CustomEvent('webaudio:regionchange', {detail: {regions}, bubbles: true, composed: true}),
    );
  }

  private playerFacade(): BoundPlayerFacade | undefined {
    return companionPlayer<BoundPlayerFacade>(this.boundPlayer);
  }

  /** New track scrubs read back accepted time; legacy request events stay compatible. */
  private commitSeek(seconds: number, region?: Region, readback = false, scratch?: BoundScratchSession, audible = true): number | undefined {
    if (this.hasEditorIntent() && !this.documentPlaybackCompatible()) return;
    if (!scratch) this.cancelReleasedScratch();
    const revision = ++this.seekRevision;
    const rendered = this.rendered;
    const player = this.playerFacade();
    const duration = this.resolveDuration();
    this.timeline.setDuration(duration);
    const requested = duration > 0 ? Math.max(0, Math.min(duration, seconds)) : Math.max(0, seconds);
    if (!readback) {
      // Existing click/keyboard listeners observe a request before the player
      // command. Some legacy facades publish their new snapshot on a later tick.
      this.timeline.setPlayhead(requested);
      this.dispatchEvent(new CustomEvent('webaudio:seek', {
        detail: {seconds: requested, region}, bubbles: true, composed: true,
      }));
      if (revision !== this.seekRevision || rendered !== this.rendered || player !== this.playerFacade()) return;
      player?.seek?.(requested);
      if (revision !== this.seekRevision || rendered !== this.rendered || player !== this.playerFacade()) return;
      this.paintSeek(requested);
      this.surfaceSlider?.update();
      return requested;
    }
    if (scratch) {
      if (!scratch.active) return;
      scratch.moveToSeconds(requested, audible);
      if (!scratch.active) return;
    } else player?.seek?.(requested);
    // A borrowed callback can replace the source or issue a newer command.
    if (revision !== this.seekRevision || rendered !== this.rendered || player !== this.playerFacade()) return;
    const reported = player?.seconds ?? player?.currentTime;
    const accepted = typeof reported === 'number' && Number.isFinite(reported) ? reported : requested;
    this.timeline.setPlayhead(accepted);
    this.paintSeek(accepted);
    this.surfaceSlider?.update();
    this.dispatchEvent(
      new CustomEvent('webaudio:seek', {detail: {seconds: accepted, region}, bubbles: true, composed: true}),
    );
    return revision === this.seekRevision && rendered === this.rendered ? accepted : undefined;
  }

  /**
   * Paint a committed seek. Inside a drag frame callback an ordinary redraw
   * would queue yet another frame, so the offset and scroll would move this
   * frame and the pixels the next; paint synchronously there instead.
   */
  private paintSeek(seconds: number): void {
    const rendered = this.rendered;
    if (!rendered) return;
    if (this.inFrame && rendered.redrawFrame) rendered.redrawFrame(seconds, this.shouldFollow());
    else rendered.redraw(seconds, this.shouldFollow());
  }

  private centeredPlayhead(): boolean {
    return this.dragMode === 'scrub' && !this.annotate;
  }

  private shouldFollow(): boolean {
    return this.follow && !this.trackGesture && (this.annotate || this.dragMode !== 'pan');
  }

  private cancelTrackGesture(resume = false): void {
    const scratch = this.trackGesture?.scratch;
    if (this.dragFrame) this.ownerDocument.defaultView?.cancelAnimationFrame(this.dragFrame);
    this.dragFrame = 0;
    this.trackGesture = undefined;
    this.seekDrag = undefined;
    if (!resume) this.cancelReleasedScratch();
    if (scratch) this.finishScratch(scratch, resume);
  }

  private takeReleasedScratch(): BoundScratchSession | undefined {
    const released = this.releasedScratch;
    this.releasedScratch = undefined;
    released?.cleanup();
    return released?.session;
  }

  private cancelReleasedScratch(): void {
    const scratch = this.takeReleasedScratch();
    if (scratch?.active) this.finishScratch(scratch, false);
  }

  private finishScratch(scratch: BoundScratchSession, resume: boolean): void {
    let isCurrent = (): boolean => true;
    let complete = (): void => {};
    if (resume) {
      this.cancelReleasedScratch();
      const window = this.ownerDocument.defaultView;
      const cancel = (): void => this.cancelReleasedScratch();
      const released = {
        session: scratch,
        cleanup: (): void => {
          this.removeEventListener('blur', cancel);
          window?.removeEventListener('blur', cancel);
        },
      };
      this.releasedScratch = released;
      this.addEventListener('blur', cancel);
      window?.addEventListener('blur', cancel);
      isCurrent = () => this.releasedScratch === released;
      complete = () => {
        // An older completion must not detach a newer gesture's coast owner.
        if (this.releasedScratch === released) this.takeReleasedScratch();
      };
    }
    try {
      void Promise.resolve(scratch.end(resume)).then(complete, (error) => {
        const report = isCurrent();
        complete();
        if (report) this.reportInPlaceError(error);
      });
    } catch (error) {
      const report = isCurrent();
      complete();
      if (report) this.reportInPlaceError(error);
    }
  }

  /** One expensive transport seek per animation frame, plus exact release. */
  private queueTrackValue(value: number, mode: 'scrub' | 'pan'): void {
    const gesture = this.trackGesture;
    if (!gesture) return;
    if (gesture.scratch && !gesture.scratch.active) {
      this.surfaceSlider?.cancelGesture();
      this.cancelTrackGesture();
      return;
    }
    gesture.pending = value;
    if (this.dragFrame) return;
    const window = this.ownerDocument.defaultView;
    if (!window) return;
    this.dragFrame = window.requestAnimationFrame(() => {
      this.dragFrame = 0;
      this.runInFrame(() => this.flushTrackValue(mode));
    });
  }

  /** Run drag work as part of the current frame; see {@link paintSeek}. */
  private runInFrame(work: () => void): void {
    const outer = this.inFrame;
    this.inFrame = true;
    try { work(); } catch (error) { this.reportInPlaceError(error); } finally { this.inFrame = outer; }
  }

  /** Coalesce absolute drag seeks: one command per frame, the latest position wins. */
  private queueSeekValue(seconds: number, region: Region | undefined): void {
    const drag = this.seekDrag;
    if (!drag) return;
    drag.pending = {seconds, region};
    if (this.dragFrame) return;
    const window = this.ownerDocument.defaultView;
    if (!window) { this.flushSeekDrag(); return; }
    this.dragFrame = window.requestAnimationFrame(() => {
      this.dragFrame = 0;
      this.runInFrame(() => this.flushSeekDrag());
    });
  }

  /** Commit the pending absolute drag position, never the same one twice. */
  private flushSeekDrag(): void {
    const drag = this.seekDrag;
    const pending = drag?.pending;
    if (!drag || !pending) return;
    drag.pending = undefined;
    if (pending.seconds === drag.last) return;
    drag.last = pending.seconds;
    this.commitSeek(pending.seconds, pending.region);
  }

  private flushTrackValue(mode: 'scrub' | 'pan'): void {
    const gesture = this.trackGesture;
    if (!gesture || gesture.pending === undefined) return;
    const value = gesture.pending;
    gesture.pending = undefined;
    if (value === gesture.last) return;
    const previous = gesture.last;
    gesture.last = value;
    try {
      if (mode === 'pan') this.panTo(value);
      else {
        const accepted = this.commitSeek(value, undefined, true, gesture.scratch);
        // The renderer centers accepted content time, including clip boundaries.
        if (accepted !== undefined && this.trackGesture === gesture) this.syncViewportFromRenderer();
      }
    } catch (error) {
      gesture.last = previous;
      throw error;
    } finally {
      if (this.trackGesture === gesture) this.surfaceSlider?.update();
    }
  }

  private resolveDuration(): number {
    if (this.hasEditorIntent()) {
      const content = this.editing?.state.document.content;
      return content ? content.length / content.sampleRate : 0;
    }
    const facade = this.playerFacade();
    if (facade?.duration) return facade.duration;
    const clip = this.resolveClip();
    if (clip) return clip.duration;
    const times = this.explicitSpectrogram?.times;
    const spectrogramDuration = times?.[times.length - 1];
    if (typeof spectrogramDuration === 'number' && spectrogramDuration > 0) {
      return spectrogramDuration;
    }
    const peaks = this.resolvePeaks();
    return peaks ? peaksDuration(peaks) : 0;
  }

  /** Where the playhead is: the bound player if there is one, else our own. */
  private currentSeconds(): number {
    if (this.hasEditorIntent() && !this.documentPlaybackCompatible()) return 0;
    const facade = this.playerFacade();
    return facade?.seconds ?? facade?.currentTime ?? this.timeline.snapshot.playheadSeconds;
  }

  /**
   * Compose the shared surface slider for a seekable view. Non-interactive
   * projections retain their display role.
   */
  private configureAccessibility(): void {
    this.surfaceSlider?.destroy();
    this.surfaceSlider = undefined;
    this.cancelTrackGesture();
    this.releaseAccessibility();
    if (!this.rendered) return;
    this.rendered.setPlayheadMode?.(this.centeredPlayhead() ? 'center' : 'position');
    if (this.centeredPlayhead()) {
      this.rendered.redraw(this.currentSeconds(), false);
      this.syncViewportFromRenderer();
    }
    const annotating = this.annotate;
    const mode = annotating ? 'seek' : this.dragMode;
    const panning = mode === 'pan';
    const operable = panning ? this.scrollable : this.interactive;
    if (operable && this.host) {
      let pendingRegion: Region | undefined;
      let dragFrom: number | undefined;
      let moved = false;
      let gestureRevision = 0;
      const trackMode = mode === 'scrub' || mode === 'pan' ? mode : undefined;
      const absoluteSeek = !annotating && mode === 'seek';
      const visibleSpan = () => {
        const range = this.visibleRange();
        return (range?.endSeconds ?? 0) - (range?.startSeconds ?? 0);
      };
      this.surfaceSlider = mountSurfaceSlider(
        this,
        {
          snapshot: () => {
            const duration = this.resolveDuration();
            const range = this.visibleRange();
            return {
              minimum: 0,
              maximum: panning ? Math.max(0, duration - ((range?.endSeconds ?? 0) - (range?.startSeconds ?? 0))) : duration,
              value: panning ? range?.startSeconds ?? 0 : this.timeline.snapshot.playheadSeconds,
            };
          },
          valueAt: (point) => {
            const gesture = this.trackGesture;
            moved = point.gesture?.moved === true;
            if (gesture && trackMode && moved) {
              const initial = panning ? gesture.offset : gesture.seconds;
              return initial - (point.gesture?.deltaX ?? 0) / gesture.zoom;
            }
            if (panning) return gesture?.offset ?? this.visibleRange()?.startSeconds ?? 0;
            const hit = this.rendered?.hitTest(point.x, point.y);
            pendingRegion = hit?.region;
            return hit?.seconds ?? this.timeline.snapshot.playheadSeconds;
          },
          preview: (seconds) => {
            if (dragFrom === undefined) dragFrom = seconds;
          },
          gesture: (phase) => {
            if (phase === 'start') {
              gestureRevision++;
              moved = false;
              // Let the same player transfer its original playing intent on
              // re-grab before terminating the previous released session.
              const coasting = trackMode === 'scrub' ? this.takeReleasedScratch() : undefined;
              this.cancelTrackGesture();
              if (absoluteSeek) this.seekDrag = {pressed: false};
              if (trackMode) {
                const player = this.playerFacade();
                const gesture = this.trackGesture = {
                  seconds: this.currentSeconds(), zoom: this.zoom,
                  offset: this.visibleRange()?.startSeconds ?? 0,
                  scratch: undefined as BoundScratchSession | undefined,
                };
                if (trackMode === 'scrub') {
                  try {
                    // Called inside pointerdown to retain browser user activation.
                    const scratch = player?.beginScratch?.();
                    if (this.trackGesture === gesture && this.playerFacade() === player) {
                      gesture.scratch = scratch;
                      if (scratch?.active) gesture.seconds = this.currentSeconds();
                    }
                    else if (scratch) void Promise.resolve(scratch.end(false)).catch((error) => this.reportInPlaceError(error));
                  } catch (error) {
                    if (this.trackGesture === gesture) this.cancelTrackGesture();
                    throw error;
                  } finally {
                    if (coasting?.active && coasting !== this.trackGesture?.scratch) this.finishScratch(coasting, false);
                  }
                }
              }
              return;
            }
            const revision = gestureRevision;
            const ending = this.trackGesture;
            try {
              // Release commits the exact final position before the gesture
              // ends; a cancel drops whatever was still pending.
              if (phase === 'end' && trackMode) this.flushTrackValue(trackMode);
              else if (phase === 'end' && absoluteSeek) this.flushSeekDrag();
            } finally {
              if (revision === gestureRevision && this.trackGesture === ending) {
                this.cancelTrackGesture(phase === 'end');
                this.surfaceSlider?.update();
                pendingRegion = undefined;
                dragFrom = undefined;
                moved = false;
              }
            }
          },
          commit: (seconds) => {
            if (trackMode && moved) {
              this.queueTrackValue(seconds, trackMode);
              return;
            }
            if (panning) {
              this.panTo(seconds);
              this.surfaceSlider?.update();
              return;
            }
            const region = pendingRegion;
            const from = dragFrom;
            pendingRegion = undefined;
            dragFrom = undefined;
            const seekDrag = absoluteSeek ? this.seekDrag : undefined;
            if (seekDrag) {
              // The press seeks at once (a click is still one immediate seek);
              // every later pointer position waits for the next frame.
              if (seekDrag.pressed) {
                this.queueSeekValue(seconds, region);
                return;
              }
              seekDrag.pressed = true;
              seekDrag.last = seconds;
            }
            if (annotating && from !== undefined && Math.abs(seconds - from) > 1e-3) {
              this.commitDragRegions([createRegion({
                label: '', startSeconds: Math.min(from, seconds), endSeconds: Math.max(from, seconds),
              })]);
              return;
            }
            const scratch = this.trackGesture?.scratch;
            this.commitSeek(seconds, region, !!scratch, scratch, false);
          },
        },
        {
          label: panning ? 'Audio viewport' : SEEK_LABEL,
          pointerTarget: this.host,
          pointerMode: trackMode ? 'drag' : mode === 'none' ? 'click' : 'absolute',
          ...(trackMode ? {cursor: 'grab', dragCursor: 'grabbing'} : {}),
          ...(annotating ? {commitOn: 'release' as const} : {}),
          keyboardStep: ({minimum, maximum}, event) => {
            if (panning) return Math.max(0.05, visibleSpan() / (event.shiftKey ? 1 : 4));
            return Math.max(1, (maximum - minimum) / 100);
          },
          // A page of a view that pans is what it shows.
          ...(panning ? {keyboardPage: () => Math.max(0.05, visibleSpan())} : {}),
          onError: (error) => this.onViewError(error),
        },
      );
      return;
    }
    this.applyRole('img');
    this.applyLabel(DISPLAY_LABELS[this.type]);
  }

  /** Drop only what this element assigned — never an author's own ARIA. */
  private releaseAccessibility(): void {
    if (this.assignedRole !== undefined && this.getAttribute('role') === this.assignedRole) {
      this.removeAttribute('role');
    }
    this.assignedRole = undefined;
    if (this.assignedAriaLabel !== undefined && this.getAttribute('aria-label') === this.assignedAriaLabel) {
      this.removeAttribute('aria-label');
    }
    this.assignedAriaLabel = undefined;
  }

  private applyRole(role: string): void {
    if (this.hasAttribute('role')) return;
    this.setAttribute('role', role);
    this.assignedRole = role;
  }

  private applyLabel(label: string): void {
    if (this.hasAttribute('aria-label') || this.hasAttribute('aria-labelledby')) return;
    this.setAttribute('aria-label', label);
    this.assignedAriaLabel = label;
  }

  /**
   * The element's one observable failure channel: a failed `src` or
   * `peaks-src` load and a failed render all arrive here.
   */
  protected onViewError(cause: unknown): void {
    const error = cause instanceof Error ? cause : new Error(String(cause));
    this.dispatchEvent(
      new CustomEvent('webaudio:error', {detail: {error}, bubbles: true, composed: true}),
    );
  }

  protected override onLifecycleError(error: unknown): void {
    this.onViewError(error);
  }

  // ---- Sources ----

  private syncBusyState(): void {
    if (this.loading || this.sourceAbort || this.peaksAbort) this.setAttribute('aria-busy', 'true');
    else this.removeAttribute('aria-busy');
  }

  /** Only current loaders own busy state; superseded requests may settle later. */
  private beginLoad(): void {
    this.syncBusyState();
    if (this.isConnected) this.refresh();
  }

  private endLoad(): void {
    this.syncBusyState();
    this.status?.update();
  }

  private cancelClipLoad(): void {
    this.sourceToken++;
    this.sourceAbort?.abort();
    this.sourceAbort = undefined;
    this.sourceError = undefined;
    this.endLoad();
  }

  private cancelPeaksLoad(): void {
    this.peaksToken++;
    this.peaksAbort?.abort();
    this.peaksAbort = undefined;
    this.peaksError = undefined;
    this.endLoad();
  }

  private async loadSource(): Promise<void> {
    if (this.hasEditorIntent()) { this.bindEditor(); return; }
    this.surfaceSlider?.cancelGesture();
    this.cancelTrackGesture();
    this.cancelClipLoad();
    const token = this.sourceToken;
    const controller = new AbortController();
    this.sourceAbort = controller;
    const src = this.getAttribute('src')?.trim();
    this.sourceClip = undefined;
    this.invalidateDerivedPeaks();
    if (!src) {
      this.sourceAbort = undefined;
      this.refresh();
      return;
    }
    this.beginLoad();
    try {
      const io = await import('../../io');
      if (token !== this.sourceToken || !this.isConnected) return;
      const format = audioFormatAttr(this.getAttribute('format'));
      const context = browserDecodeContext();
      const clip = await io.loadClipFromUrl(src, {
        ...(format ? {format} : {}),
        ...(context ? {context} : {}),
        signal: controller.signal,
      });
      if (token !== this.sourceToken || !this.isConnected) return;
      this.sourceClip = clip;
      this.invalidateDerivedPeaks();
      this.refresh();
    } catch (cause) {
      if (token !== this.sourceToken || !this.isConnected) return;
      this.sourceError = cause instanceof Error ? cause : new Error(String(cause));
      this.onViewError(this.sourceError);
    } finally {
      if (token === this.sourceToken) this.sourceAbort = undefined;
      this.endLoad();
    }
  }

  /**
   * Hydrate BBC `audiowaveform` v2 JSON straight into the pyramid the renderer
   * reads. This is the path that draws a long file with no decode at all: no
   * AudioContext, no samples, no @webmusic/audio/play import.
   */
  private async loadPeaksSource(): Promise<void> {
    if (this.hasEditorIntent()) { this.bindEditor(); return; }
    this.surfaceSlider?.cancelGesture();
    this.cancelTrackGesture();
    this.cancelPeaksLoad();
    const token = this.peaksToken;
    const controller = new AbortController();
    this.peaksAbort = controller;
    const src = this.getAttribute('peaks-src')?.trim();
    this.sourcePeaks = undefined;
    if (!src) {
      this.peaksAbort = undefined;
      this.refresh();
      return;
    }
    this.beginLoad();
    try {
      const response = await fetch(src, {signal: controller.signal});
      if (!response.ok) throw new Error(`Peaks request failed: ${response.status} ${src}`);
      const json = (await response.json()) as WaveformDataJSON;
      if (token !== this.peaksToken || !this.isConnected) return;
      this.sourcePeaks = peaksFromWaveformData(json);
      this.refresh();
    } catch (cause) {
      if (token !== this.peaksToken || !this.isConnected) return;
      this.peaksError = cause instanceof Error ? cause : new Error(String(cause));
      this.onViewError(this.peaksError);
    } finally {
      if (token === this.peaksToken) this.peaksAbort = undefined;
      this.endLoad();
    }
  }

  private hasEditorIntent(): boolean { return this.explicitEditor !== undefined; }

  private hasIndependentSource(): boolean {
    return this.explicitClip !== undefined || this.explicitPeaks !== undefined || this.explicitSpectrogram !== undefined ||
      this.explicitFrequencyData !== undefined || this.hasAttribute('src') || this.hasAttribute('peaks-src');
  }

  private assertIndependentSource(value: unknown): void {
    if (value !== undefined && this.hasEditorIntent()) throw new Error('source-conflict: An editor cannot be combined with independent audio sources');
  }

  /** Detach the old attachment before releasing anything that can publish. */
  private detachEditor(): () => void {
    const unsubscribe = this.editorStateCleanup;
    const editing = this.editing;
    this.editorStateCleanup = undefined;
    this.editing = undefined;
    return () => {
      try { unsubscribe?.(); } finally {
        editing?.dispose();
      }
    };
  }

  private unbindEditor(): number {
    const generation = ++this.editorGeneration;
    const discovery = this.editorCleanup;
    this.editorCleanup = undefined;
    const release = this.detachEditor();
    try { discovery?.(); } finally { release(); }
    return generation;
  }

  private bindEditor(): void {
    const generation = this.unbindEditor();
    const current = () => generation === this.editorGeneration && this.isConnected;
    if (!current()) return;
    if (!this.hasEditorIntent()) {
      this.removeAttribute('data-editor-state'); this.removeAttribute('data-playback-state');
      if (!current()) return;
      if (this.hasAttribute('src') && !this.explicitClip) void this.loadSource();
      if (!current()) return;
      if (this.hasAttribute('peaks-src') && !this.explicitPeaks) void this.loadPeaksSource();
      if (current()) this.refresh(); return;
    }
    this.cancelClipLoad();
    if (!current()) return;
    this.cancelPeaksLoad();
    if (!current()) return;
    if (this.hasIndependentSource()) {
      this.setAttribute('data-editor-state', 'source-conflict'); if (current()) this.refresh(); return;
    }
    // Editors are assigned through `.editor` only; there is no selector attribute.
    const cleanup = observeElementSource<AudioClipEditorPort>(this, {source: this.explicitEditor,
      property: 'editor', accepts: isAudioClipEditorPort}, (resolution) => {
      if (!current()) return;
      // A nested sourcechange can supersede this attachment while the same
      // discovery subscription remains active.
      const revision = ++this.editorResolutionRevision;
      const attached = () => current() && revision === this.editorResolutionRevision;
      this.detachEditor()();
      if (!attached()) return;
      this.setAttribute('data-editor-state', resolution.state);
      if (resolution.state === 'ready' && resolution.source) {
        try {
          const editing = createAudioViewEditing(resolution.source, {editable: false, interactionSession: this.explicitInteractionSession});
          if (!attached()) { editing.dispose(); return; }
          this.editing = editing;
          const unsubscribe = editing.subscribe((state) => {
            if (!attached() || editing !== this.editing) return;
            this.setAttribute('data-editor-state', state.available ? 'ready' : 'unavailable');
            this.timeline.setDuration(state.document.content.length / state.document.content.sampleRate);
            if (!attached() || editing !== this.editing) return;
            this.updateDocumentPlayback();
            // Redraw when the visible content (an edit, undo or shared draft) or availability changes.
            const visible = state.available ? state.interaction.draft?.content ?? state.document.content : undefined;
            if (attached() && editing === this.editing && (!state.available || (this.editorWaveform && visible !== this.editorDrawnContent))) this.refresh();
          });
          if (attached() && editing === this.editing) this.editorStateCleanup = unsubscribe;
          else { unsubscribe(); editing.dispose(); return; }
        } catch (error) {
          if (!attached()) return;
          this.setAttribute('data-editor-state', 'invalid'); this.onViewError(error);
        }
      }
      if (!attached()) return;
      if (attached()) this.refresh();
    });
    if (current()) this.editorCleanup = cleanup; else cleanup();
  }

  private documentPlaybackCompatible(): boolean {
    return !!this.editing && audioDocumentPlaybackCompatible(this.editing.state.document, this.playerFacade()?.documentBinding);
  }

  private updateDocumentPlayback(): void {
    // The playback gate describes a document binding only.
    if (!this.hasEditorIntent()) { this.removeAttribute('data-playback-state'); return; }
    const compatible = this.documentPlaybackCompatible();
    this.setAttribute('data-playback-state', !this.boundPlayer ? 'unbound' : compatible ? 'ready' : 'pending');
    this.rendered?.setPlayheadVisible?.(compatible);
    if (!compatible) this.timeline.setPlayhead(0);
  }
}

/**
 * Register `<audio-view>` (or a custom tag). Call once in the browser. A no-op
 * outside the browser and when the tag is already taken. Tree-shakeable:
 * importing the package does not register elements until you invoke this.
 */
export function defineAudioViewElement(tag = 'audio-view'): void {
  defineOnce(tag, AudioViewElement);
}
