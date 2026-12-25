// @webmusic/score/play/headless/midi
//
// MIDI devices, in and out: access, notes, controls, clock and MPE. MIDI files
// are `@webmusic/score/io`'s.

export {MidiNoteSource, MidiNoteSink, type MidiNoteSourceOptions, type MidiNoteSinkOptions} from '../note-modules';
export {MidiControlSource, type MidiControlSourceOptions} from '../control-source';
export {MpeZone, type MpeZoneOptions, type MpeVoice} from '../mpe-zone';
export {
  MidiClockSink,
  MidiClockSource,
  MidiMessageSink,
  type MidiClockSinkOptions,
  type MidiClockSourceOptions,
  type MidiClockTransport,
} from '../midi-clock';
export type {MidiOutputLike} from '../sound';
export {bindMidiInput, type MidiInputOptions, type MidiInputLike} from '../inputs';
export {
  MIDI_MODULE_TYPES,
  MidiAccessSource,
  createMidiPlugins,
  type MidiAccessLike,
  type MidiDeviceInfo,
  type MidiDeviceInput,
  type MidiDeviceOutput,
  type MidiPortLike,
} from '../midi-plugins';
