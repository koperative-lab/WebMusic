// @webmusic/score/play/headless/mixer
//
// Several parts together, with level, mute, solo and a master: the Rack, its
// transport and module, and the level meter.

export {
  RackTransportController,
  createRackTransportController,
  type RackTransportEvents,
  type RackTransportOptions,
  type RackTransportState,
} from '../rack-transport';
export {
  LevelMeterController,
  createLevelMeterController,
  type LevelMeterControllerOptions,
  type LevelMeterFrame,
} from '../meter';
export {
  Rack,
  createRack,
  type RackOptions,
  type RackAddOptions,
  type RackMember,
  type RackMemberMode,
  type RackEvents,
} from '../rack';
export {ScoreRackModule, type ScoreRackModuleChannel} from '../score-rack-module';
