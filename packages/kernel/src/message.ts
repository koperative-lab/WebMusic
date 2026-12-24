// @webmusic/kernel/message — message modules (DEC-097): pure functions on
// values with the one adapter that gives a function ports, and Headless
// classes for timers, counters, values with a control, control sources,
// scripts and device, network and Session sources. The message port family
// itself — `Message`, the ports, the clocks and the text codec — is in
// `@webmusic/kernel/module`.
export {
  FunctionModule, MESSAGE_FUNCTIONS, atomOf, expr, functionModule, numberMessage, pack, print, random, route, scale, seededRandom, select, trigger, unpack,
  type ExprOptions, type FunctionBinding, type FunctionHost, type FunctionInstance, type FunctionModuleOptions, type FunctionPortSpec,
  type MessageFunction, type MessageValue, type PrintOptions, type RandomOptions, type RouteOptions, type ScaleOptions, type SelectOptions,
  type Slot, type SlotOptions, type SlotType, type TriggerOptions, type TriggerOutput,
} from './message/functions';
export {compileExpr, type CompiledExpr, type ExprValue} from './message/expr';
export {
  Counter, Delay, Gate, Line, LoadBang, Metro, Pipe, Switch,
  type CounterOptions, type DelayOptions, type GateOptions, type LineOptions, type MetroOptions,
} from './message/timers';
export {
  Button, Choice, Matrix, MessageBox, NumberValue, PLOT_MOST, Plot, SpanValue, TEXT_FIELD_MOST, TEXT_FIELD_SAVED, TextField, Toggle, ValueList, type OfferedFile, type PlotOptions, type TextFieldOptions,
  type ChoiceOptions, type MatrixOptions, type MessageBoxOptions, type NumberValueOptions, type SpanValueOptions, type ToggleOptions, type ValueListOptions,
} from './message/values';
export {Curve, type CurveOptions} from './message/curve';
export {
  ControlRamp, ControlSource, GamepadSource, HidSource, OscSink, OscSource, TransportReadout, fromOsc, toOsc,
  type ControlSourceOptions, type GamepadSourceOptions, type OscOptions,
} from './message/sources';
export {SCRIPT_PRELUDE, ScriptSandbox, scriptAtom, scriptMessage, type ScriptSandboxOptions, type ScriptWorkerLike} from './message/script';
export {SCRIPT_BUFFER_LIMIT, ScriptModule, type ScriptBuffers, type ScriptModuleOptions} from './message/script-module';
export {createFigureGeometry} from './message/figures';
export {DEFAULT_DRAWING, DRAWING_PRELUDE, Drawing, type DrawingFrame, type DrawingOptions} from './message/drawing';
export {SESSION_CONTROL_RATE, SESSION_CONTROL_TEMPO, SessionControl, sessionPosition, type SessionControlOptions} from './message/session-control';
export {
  DEFAULT_TIMING_WINDOWS, KeySource, LatencyCheck, Quantizer, TimingJudge, judgeTiming, timingGrade,
  type KeySourceOptions, type LatencyCheckOptions, type QuantizerOptions, type TimedHit, type TimingGrade, type TimingJudgeOptions, type TimingResult, type TimingWindows,
} from './message/timing';
export {GridWait, gridSeconds, type GridWaitItemOptions} from './message/grid-wait';
export {TimedCommands, playsBy, type TimedCommand} from './message/timed-commands';
export {createMessagePlugins} from './message/plugins';
