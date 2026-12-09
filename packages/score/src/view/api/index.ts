// ============================================================================
// @webmusic/score/view/api — the stateless API: score → geometry layout,
// note-sequence conversion, and the shared visual types. Pure data in / data
// out, no DOM. Published through the @webmusic/score/view capability entry.
//
// The other layers of @webmusic/score/view:
//   @webmusic/score/view/headless  — stateful code-only score views
//   @webmusic/score/view/render    — imperative browser visualizers
//   @webmusic/score/view/element   — styled Components (<score-view>, …)
//
// (All playback — engine, synths, controllers, transport drivers — lives in
// @webmusic/score/play.)
// ============================================================================

// ---- Layout geometry (Score → positioned notes / glyphs) ----
export {createPianoRollLayout, createStaffLayout, createWaterfallLayout} from '../core';

// ---- Whole-piece projection (Score → one navigable strip) ----
export {createScoreMap} from '../core';
export {validateScoreViewConfiguration} from '../core';

// ---- Note-sequence conversion + time helpers ----
export {findSequenceNote, scoreToNoteSequence, secondsToQuarters} from '../core';

// ---- Current-pitch projections (held MIDI notes → notation/string data) ----
export {readoutPitch, currentStaffMarks, currentFretMarks, currentFretFingering, STANDARD_VIEW_TUNING, writtenStaffMarks, writtenStaffValue} from '../core/pitch-readout';
export type {PitchReadoutSpelling, CurrentStaffMark, CurrentFretMark, CurrentFretFingering, WrittenStaffMark, WrittenStaffNote, WrittenStaffValue} from '../core/pitch-readout';

// ---- Guitar arrangement (a score's notes on strings and frets) ----
export {arrangeForGuitar} from '../core/guitar-arrangement';

// ---- Whether a player's position reads on a document (DEC-165) ----
export {scoreDocumentPlaybackCompatible} from '../core/document-playback';
export type {GuitarArrangement, GuitarArrangementOptions, GuitarPosition, GuitarShape} from '../core/guitar-arrangement';

// ---- Shared visual types ----
export type {
  PianoRollNote,
  RenderedScoreVisualizer,
  ScoreMap,
  ScoreMapCell,
  ScoreMapMark,
  ScoreMapOptions,
  ScoreNoteSequence,
  ScoreSequenceNote,
  ScoreViewType,
  ScoreViewDirection,
  ScoreViewConfiguration,
  ScoreViewOptionsByType,
  StaffRenderOptions,
  StaffGlyph,
  TabRenderOptions,
  VisualizerRenderOptions,
  ViewLayoutOptions,
  WaterfallRenderOptions,
  WaterfallNote,
} from '../core';

// Configuration/result contracts for the code-only score-view component.
// These are type-only: importing /api still pulls in no stateful runtime.
export type {
  ScoreViewOptions,
  ScoreViewState,
  ScoreViewTimeRange,
} from '../headless/score-view';
export type {PitchViewOptions, PitchViewState} from '../headless/pitch-view';
export type {ScoreViewEditing, ScoreViewEditingOptions, ScoreViewEditingState} from '../headless/score-editing';

// Document editing is a View feature: stateless operations and contracts here,
// the stateful editor and its URL loader in /view/headless.
export {applyScoreOperations} from '../core/edit-operations';
export {
  ScoreEditError, createScorePositionMap, composeScorePositionMaps, mapScorePosition,
  isScoreDocumentSource, isScoreEditorPort,
  type ScoreEditorPort, type ScoreEditorState, type ScoreDocumentSource, type ScoreDocumentSnapshot,
  type ScoreDocumentChange, type ScoreEditCommand, type ScoreEditOperation, type ScoreEditResult,
  type ScoreEditTransaction, type ScoreRevisionGuard, type ScoreCheckpoint, type ScoreInteractionSession,
  type ScoreInteractionSnapshot, type ScoreDraftResult, type ScoreNoteInput, type ScoreNotationDuration, type ScoreNotationEntry, type ScoreNotationWrite, type ScoreWrittenNote, type ScorePitchChange, type ScoreQuarterValue,
  type ScorePositionMap, type ScoreMappedPosition, type ScoreEditErrorCode, type ScoreEditFailure,
} from '../../core/editing';
