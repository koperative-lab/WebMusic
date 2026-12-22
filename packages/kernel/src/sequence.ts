// @webmusic/kernel/sequence — timed events on tracks (DEC-095): the data and
// its edits as pure functions, a document that owns committed content, and a
// player that follows a borrowed transport. No DOM and no sound of its own.
export {
  SEQUENCE_SCHEMA, SEQUENCE_VERSION, addTrack, createSequence, eventIndexAt, eventsBetween, insertEvents, parseSequence, quantizeEvents,
  removeEvents, removeTrack, sequenceEnd, sequenceNote, sequenceSeconds, sequenceTime, setSequenceLength, shiftEvents, sliceSequence,
  updateEvents, updateTrack,
  type QuantizeOptions, type Sequence, type SequenceEvent, type SequenceEventInit, type SequenceInit, type SequenceNote, type SequenceTrack,
  type SequenceTrackInit, type SequenceUnit,
} from './sequence/data';
export {SequenceDocument, type SequenceDocumentOptions, type SequenceDocumentSnapshot} from './sequence/document';
export {
  SequencePlayer, createMessageSink, createNoteSink,
  type NoteSinkOptions, type SequenceClock, type SequencePlayedEvent, type SequencePlayerOptions, type SequenceSink, type SequenceTimeSource,
} from './sequence/player';
export {SEQUENCE_DOCUMENT, Sequencer, sequenceDocumentOf, sequencerPlugin, type SequencerOptions} from './sequence/sequencer';
export {CLIP_TRACK, clipRegion, clipRegionValue, moveRegion, regionsBetween, removeRegion, splitRegion, trimRegion, type ClipRegion, type SoundingRegion} from './sequence/regions';
