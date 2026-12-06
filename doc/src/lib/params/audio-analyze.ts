// @webmusic/audio/analyze/element - complete observed-attribute surfaces.

import type {ElementParamCatalog} from './types';

const ENTRY = '@webmusic/audio/analyze/element';

const INPUT = {
  name: 'input',
  kind: 'text',
  placeholder: '#session',
  fallback: 'the enclosing provider by containment',
  note: 'Same-root selector of one module (a player, mixer or recorder) whose audio output is tapped without rerouting it. An unresolved explicit input stays pending and never falls back.',
} as const;

const PORT = {
  name: 'port',
  kind: 'text',
  placeholder: 'master',
  fallback: 'output',
  note: 'Named audio output to tap on the input module; players and recorders also answer main, mixers master and channel:<id> for one strip. A player over a playlist or mixer backend answers with that group\u2019s output.',
} as const;

const METER_TYPES = ['vu', 'ppm', 'peak', 'loudness', 'history', 'waveform', 'rta', 'spectrogram', 'stereometer', 'tuner'] as const;

function meterTypes(...values: Array<(typeof METER_TYPES)[number]>) {
  return {attribute: 'type', values, fallback: 'vu'} as const;
}

/** The frame the four live tools share with the meter (DEC-158): palette, size preset, width and height. */
const THEME = {name: 'theme', kind: 'enum', options: ['mono', 'color'], fallback: 'mono — the page greys', note: 'mono draws in the neutral roles; color adds level zones (green, amber from -18 dBFS, red from -6) and hues along the frequency axis.'} as const;
const SIZE = {name: 'size', kind: 'enum', options: ['sm', 'md', 'lg'], fallback: 'md — height up to the 144px surface tier', note: 'Preset cap for the adaptive height: the kit surface tiers of 72, 144 or 216px. Width stays fluid.'} as const;
const WIDTH = {name: 'width', kind: 'text', placeholder: '320 or 20rem', fallback: 'fluid — fills the container', note: 'Explicit host width as a CSS length; a bare number is pixels.'} as const;
const HEIGHT = {name: 'height', kind: 'text', placeholder: '160 or 10rem', fallback: 'adaptive — follows the width up to the size cap', note: 'Explicit frame height as a CSS length; a bare number is pixels. Overrides size.'} as const;

function only(type: string, fallback: string) {
  return {attribute: 'type', values: [type], fallback} as const;
}

export const AUDIO_ANALYZE_PARAMS: ElementParamCatalog = {
  'audio-meter': {
    tag: 'audio-meter',
    entry: ENTRY,
    params: [
      INPUT,
      PORT,
      {name: 'type', kind: 'enum', options: [...METER_TYPES], switch: true, fallback: 'vu — needle dial with peak and clip lamps', note: 'Select the display: VU, PPM, peak bars, loudness bars, loudness history, scrolling waveform, band levels, spectrogram, stereometer or tuner. A spectrum to probe or a triggered trace is <audio-spectrum> or <audio-oscilloscope>. The graph stays connected.'},
      {name: 'theme', kind: 'enum', options: ['mono', 'color'], fallback: 'mono — intensity as a surface-to-ink grey ramp', note: 'mono paints sound with the page greys; color adds hue for frequency and a colormap for intensity.'},
      {name: 'size', kind: 'enum', options: ['sm', 'md', 'lg'], fallback: 'md — height up to the 144px surface tier', note: 'Preset cap for the adaptive height: the kit surface tiers of 72, 144 or 216px. Width stays fluid.'},
      {name: 'width', kind: 'text', placeholder: '320 or 20rem', fallback: 'fluid — fills the container', note: 'Explicit host width as a CSS length; a bare number is pixels.'},
      {name: 'height', kind: 'text', placeholder: '160 or 10rem', fallback: 'adaptive — follows the width up to the size cap', note: 'Explicit frame height as a CSS length; a bare number is pixels. Overrides size.'},
      {name: 'mode', kind: 'enum', options: ['level', 'spectrum'], fallback: 'ignored when type is set', note: 'Legacy selector: level maps to the VU dial and spectrum to the band levels until a type attribute is present.'},
      {name: 'bands', kind: 'enum', options: ['third', 'octave'], fallback: 'third — thirds of an octave, 25 Hz to 20 kHz', note: 'Band levels only: thirds of an octave or whole octaves (31.5 Hz to 16 kHz).', when: meterTypes('rta')},
      {name: 'aria-label', kind: 'text', placeholder: 'Output level', fallback: 'the type name, such as VU meter', note: 'Accessible monitor name.'},
      {name: 'scale', kind: 'enum', options: ['log', 'mel', 'linear'], fallback: 'log', note: 'Frequency axis of the spectrogram.', when: meterTypes('spectrogram')},
      {name: 'window-seconds', kind: 'number', min: 0.5, step: 0.5, fallback: '4', note: 'History kept by the waveform, spectrogram, loudness history and the stereometer\u2019s correlation, in seconds; changing it clears the strip.', when: meterTypes('waveform', 'spectrogram', 'history', 'stereometer')},
      {name: 'loudness-mode', kind: 'enum', options: ['momentary', 'short-term', 'rms-fast', 'rms-slow'], fallback: 'momentary — K-weighted 400 ms window', note: 'K-weighted 400 ms or 3 s windows read in LUFS; RMS 300 ms or 1 s windows read in dBFS.', when: meterTypes('loudness')},
      {name: 'reference-dbfs', kind: 'number', min: -40, max: 0, step: 1, fallback: '-18', note: 'Sine level, in dBFS peak, that reads 0 VU and PPM mark 4.', when: meterTypes('vu', 'ppm')},
      {name: 'fft-size', kind: 'number', min: 32, max: 32768, step: 32, fallback: '1024', note: 'Power-of-two FFT size for an owned tap only; does not retune a borrowed analyser.'},
      {name: 'smoothing-time-constant', kind: 'number', min: 0, max: 1, step: 0.05, fallback: '0.8', note: 'Owned analyser smoothing; a borrowed analyser keeps its own setting.'},
      {name: 'level-scale', kind: 'number', min: 0, step: 0.1, fallback: '1.8', note: 'Display gain of readLevel(), the waveform columns and the stereometer points.'},
      {name: 'peak-decay', kind: 'number', min: 0, step: 0.002, fallback: '0.012', note: 'Per-frame decrement of the VU and loudness hold markers, in normalized scale units.'},
    ],
    properties: [
      {name: 'inputModule', note: 'Borrow a ModuleHandle object before the input selector; null explicitly unbinds. Its existing port is tapped without changing routing.'},
      {name: 'player', note: 'Borrow an AudioMeterPlayer object (its analyser and readiness) ahead of module input.'},
      {name: 'context', note: 'Build an owned transparent input-analyser-output tap in a caller-supplied BaseAudioContext.'},
      {name: 'analyser', note: 'Borrow an existing AnalyserNode; the meter adds at most one output edge for its stereo branch.'},
      {name: 'input / output', note: 'Read-only ports of an owned transparent tap; absent for a borrowed analyser.'},
      {name: 'type / theme', note: 'Reflected display type and palette.'},
      {name: 'snapshot', note: 'Read-only latest painted reduction, typed by display, or undefined without a source.'},
    ],
    events: [{name: 'webaudio:error', note: 'A read, scheduling, stereo-branch or tuning failure; error value is the event detail.'}],
  },
  'audio-level': {
    tag: 'audio-level',
    entry: ENTRY,
    params: [
      INPUT,
      PORT,
      {name: 'type', kind: 'enum', options: ['history', 'readout'], switch: true, fallback: 'history — recent RMS columns with peak ticks', note: 'history draws the last 3.2 s of RMS with a tick at each sample peak and the threshold dashed across; readout draws the RMS, the held peak with its over lamp, and the crest factor.'},
      THEME,
      SIZE,
      WIDTH,
      HEIGHT,
      {name: 'aria-label', kind: 'text', placeholder: 'Bus level', fallback: 'Level history or Level readout', note: 'Accessible name; the current reading follows it.'},
      {name: 'threshold-dbfs', kind: 'number', min: -60, max: 0, step: 1, fallback: '-12',
        note: 'Sample-peak comparison threshold: the dashed line of the history and the lamp of the readout. Set it from your own control.'},
      {name: 'frozen', kind: 'bool', fallback: 'false', note: 'Hold the drawing and the readings while sampling continues; a new source thaws it.'},
    ],
    properties: [
      {name: 'inputModule', note: 'Borrow a ModuleHandle object before the input selector; null explicitly unbinds. Its existing port is tapped without changing routing.'},
      {name: 'analyser', note: 'Optional caller-owned AnalyserNode; takes precedence over module input.'},
      {name: 'type / theme / size / width / height', note: 'Reflected display and frame.'},
      {name: 'thresholdDbfs / frozen', note: 'Reflected threshold, clamped to -60 through 0 dBFS, and freeze.'},
      {name: 'sample', note: 'Read-only latest sampled {rmsDbfs, peakDbfs}; undefined before a frame.'},
      {name: 'heldPeakDbfs', note: 'Read-only sample-peak hold.'},
      {name: 'resetHold()', note: 'Start the peak hold again from the latest sample peak.'},
    ],
    events: [
      {name: 'webaudio:levelchange', note: '{rmsDbfs, peakDbfs, crestDb, heldPeakDbfs, thresholdDbfs} per accepted sample.'},
      {name: 'webaudio:error', note: '{error} when the live graph cannot start or frames stall.'},
    ],
  },
  'audio-spectrum': {
    tag: 'audio-spectrum',
    entry: ENTRY,
    params: [
      INPUT,
      PORT,
      {name: 'type', kind: 'enum', options: ['curve', 'readout'], switch: true, fallback: 'curve — the spectrum on a logarithmic axis', note: 'curve draws the FFT on a logarithmic frequency axis, held peaks dashed over it; readout draws the strongest frequency, its level and the spectral centroid.'},
      THEME,
      SIZE,
      WIDTH,
      HEIGHT,
      {name: 'aria-label', kind: 'text', placeholder: 'Mix spectrum', fallback: 'Spectrum or Spectrum readout', note: 'Accessible name; the current reading follows it.'},
      {name: 'frozen', kind: 'bool', fallback: 'false', note: 'Hold the current FFT frame and stop polling; a new source thaws it.'},
      {name: 'peak-hold', kind: 'bool', fallback: 'false', note: 'Keep the highest level of each bin, dashed over the curve, until resetPeaks() or a new source.', when: only('curve', 'curve')},
      {name: 'min-frequency', kind: 'number', min: 1, max: 20000, step: 1, fallback: '20', note: 'Lower frequency drawn and read, in Hz.'},
      {name: 'max-frequency', kind: 'number', min: 2, max: 24000, step: 1, fallback: '20000', note: 'Upper frequency drawn and read, in Hz, limited by the source Nyquist.'},
    ],
    properties: [
      {name: 'inputModule', note: 'Borrow a ModuleHandle object before the input selector; null explicitly unbinds. Its existing port is tapped without changing routing.'},
      {name: 'analyser', note: 'Optional caller-owned AnalyserNode; borrowed FFT settings are not changed.'},
      {name: 'type / theme / size / width / height', note: 'Reflected display and frame.'},
      {name: 'frozen / peakHold', note: 'Reflected freeze and peak hold.'},
      {name: 'minFrequency / maxFrequency', note: 'Reflected frequency bounds in Hz.'},
      {name: 'frame', note: 'Read-only latest frequency frame ({bins, sampleRate, fftSize, minDb, maxDb}), or undefined before sampling.'},
      {name: 'resetPeaks()', note: 'Clear the held spectrum without changing the audio graph.'},
    ],
    events: [
      {name: 'webaudio:error', note: '{error} when the live graph cannot start or frames stall.'},
    ],
  },
  'audio-oscilloscope': {
    tag: 'audio-oscilloscope',
    entry: ENTRY,
    params: [
      INPUT,
      PORT,
      {name: 'type', kind: 'enum', options: ['trace', 'readout'], switch: true, fallback: 'trace — the triggered window on a graticule', note: 'trace draws the trigger-aligned window with the trigger level dashed; readout draws the frequency, peak-to-peak and RMS of the analyser\u2019s whole window.'},
      THEME,
      SIZE,
      WIDTH,
      HEIGHT,
      {name: 'aria-label', kind: 'text', placeholder: 'Synth waveform', fallback: 'Oscilloscope or Oscilloscope readout', note: 'Accessible name; the current reading follows it.'},
      {name: 'frozen', kind: 'bool', fallback: 'false', note: 'Hold the current sampled window and stop polling; a new source thaws it.'},
      {name: 'timebase-ms', kind: 'number', min: 0.1, max: 100, step: 0.1, fallback: '10', note: 'Visible milliseconds, bounded by the borrowed analyser window.', when: only('trace', 'trace')},
      {name: 'trigger-level', kind: 'number', min: -1, max: 1, step: 0.05, fallback: '0', note: 'Linear sample-amplitude threshold for edge alignment.', when: only('trace', 'trace')},
      {name: 'trigger-edge', kind: 'enum', options: ['rising', 'falling', 'off'], fallback: 'rising', note: 'Align a rising or falling crossing, or show the latest untriggered window.', when: only('trace', 'trace')},
    ],
    properties: [
      {name: 'inputModule', note: 'Borrow a ModuleHandle object before the input selector; null explicitly unbinds. Its existing port is tapped without changing routing.'},
      {name: 'analyser', note: 'Optional caller-owned AnalyserNode; takes precedence over module input.'},
      {name: 'type / theme / size / width / height', note: 'Reflected display and frame.'},
      {name: 'frozen / timebaseMs / triggerLevel / triggerEdge', note: 'Reflected freeze, timebase and trigger.'},
      {name: 'trace', note: 'Read-only copied waveform window and trigger state, or undefined before sampling.'},
    ],
    events: [
      {name: 'webaudio:error', note: '{error} when the live graph cannot start or frames stall.'},
    ],
  },
  'audio-transient': {
    tag: 'audio-transient',
    entry: ENTRY,
    params: [
      INPUT,
      PORT,
      {name: 'type', kind: 'enum', options: ['timeline', 'readout'], switch: true, fallback: 'timeline — recent attack strength with hits marked', note: 'timeline draws the last 3.2 s of attack strength, each hit marked and the threshold dashed; readout draws the strength, the hits with a lamp that lights on each, and the last interval.'},
      THEME,
      SIZE,
      WIDTH,
      HEIGHT,
      {name: 'aria-label', kind: 'text', placeholder: 'Drum attacks', fallback: 'Attack timeline or Attack readout', note: 'Accessible name; the current reading follows it.'},
      {name: 'sensitivity', kind: 'number', min: 0, max: 1, step: 0.05, fallback: '0.55', note: 'Higher sensitivity lowers the attack threshold. Set it from your own control.'},
      {name: 'min-interval-ms', kind: 'number', min: 50, max: 1000, step: 10, fallback: '160', note: 'Minimum spacing between emitted live attack cues in milliseconds.'},
      {name: 'frozen', kind: 'bool', fallback: 'false', note: 'Stop listening and hold the drawing; a new source thaws it.'},
    ],
    properties: [
      {name: 'inputModule', note: 'Borrow a ModuleHandle object before the input selector; null explicitly unbinds. Its existing port is tapped without changing routing.'},
      {name: 'analyser', note: 'Optional caller-owned AnalyserNode; takes precedence over module input.'},
      {name: 'type / theme / size / width / height', note: 'Reflected display and frame.'},
      {name: 'sensitivity / minIntervalMs / frozen', note: 'Reflected detection controls and freeze.'},
      {name: 'sample', note: 'Latest normalized {strength, hit} cue observation, if available.'},
      {name: 'hitCount', note: 'Read-only count of hits since the source or the last reset().'},
      {name: 'reset()', note: 'Clear detection history without changing the source graph.'},
    ],
    events: [
      {name: 'webaudio:transient', note: '{timeMs, strength, threshold, intervalMs?} on an accepted approximate attack cue.'},
      {name: 'webaudio:error', note: '{error} when the live graph cannot start or frames stall.'},
    ],
  },
};
