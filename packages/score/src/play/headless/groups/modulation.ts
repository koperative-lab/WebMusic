// @webmusic/score/play/headless/modulation
//
// What moves a parameter over time: LFOs and macros.

export {
  ParamLfoController,
  getParamLfoController,
  ParameterMacroController,
  getParameterMacroController,
  type ParamLfoConfig,
  type ParamLfoState,
  type ParameterMacroTarget,
  type ParameterMacroConfig,
  type ParameterMacroState,
} from '../param-controls';
export {
  LfoController,
  createLfoController,
  type LfoCancelFrame,
  type LfoControllerConfig,
  type LfoControllerOptions,
  type LfoControllerState,
  type LfoFrameCallback,
  type LfoRequestFrame,
  type LfoShape,
  type LfoTarget,
} from '../lfo';
