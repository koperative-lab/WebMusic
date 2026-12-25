// @webmusic/score/play/headless/player
//
// Play a score: the timeline player, the interactive player, the controller
// that drives them, live note input, a region of a score, and what paces them.

export type {PlaybackListenerError, PlaybackOperationError} from '../playback-events';
export {SCORE_NOTE_INPUT, NoteInputController, type NoteInputControllerOptions} from '../note-input';
export type {NoteInputOccurrence, NoteInputTarget} from '../../core/note-input-model';
export {
  ScorePlayer,
  createScorePlayer,
  createScorePlayerFromUrl,
  playScore,
  playScoreFromUrl,
  type ScorePlayerOptions,
  type ScoreSessionRequests,
  type ScorePlayerEvents,
  type ScoreScheduledNote,
  type PlayerOptions,
  type PlayerEvents,
  type PlayerTimeUpdate,
} from '../audio';
export {Metronome, type ClockOptions} from '../inputs';
export {PlayerController, type ControllerEvent, type ControllerEvents, type PlayerTransportState} from '../controller';
export {
  TempoController,
  type AdvanceTarget,
  type TempoConductMode,
  type TempoControllerConfig,
  type TempoControllerOptions,
  type TempoControllerState,
  type TempoMode,
  type TempoPressResult,
} from '../tempo';
export {
  InteractivePlayer,
  createInteractivePlayer,
  type InteractivePlayerOptions,
  type InteractivePlayerEvents,
  type BeatNote,
  type NoteInput,
  type VoiceResolver,
  type SourceRoute,
  type AddSourceOptions,
  type AddVoiceOptions,
  type AdvanceOptions,
} from '../interactive-player';
export {ScorePlayerModule, type ScorePlayerModuleOptions} from '../score-module';
export {playScoreRegion, type ScoreRegionPlay} from '../regions';
