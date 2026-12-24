// The restore registrations of the message modules (DEC-097): one project
// plugin per module type, each constructing its class or function module
// from a record's options.

import {modulePlugin, type ModuleEnvironment} from '../module/module-plugin';
import type {ProjectPluginFactory} from '../module/project-types';
import {MESSAGE_FUNCTIONS, FunctionModule, type MessageFunction} from './functions';
import {BUFFERS_WAIT, ScriptModule, type ScriptModuleOptions} from './script-module';
import {Drawing, type DrawingOptions} from './drawing';
import {SessionControl} from './session-control';
import {KeySource, LatencyCheck, Quantizer, TimingJudge} from './timing';
import {ControlRamp, ControlSource, GamepadSource, HidSource, OscSink, OscSource, TransportReadout} from './sources';
import {Counter, Delay, Gate, Line, LoadBang, Metro, Pipe, Switch} from './timers';
import {Curve} from './curve';
import {Button, Choice, Matrix, MessageBox, NumberValue, Plot, SpanValue, TextField, Toggle, ValueList} from './values';

/**
 * Project plugins for every message module: the functions, timers and
 * counters, values with a control, control sources, the script module and the
 * device, network and Session sources. They share one environment.
 */
export function createMessagePlugins(environment: ModuleEnvironment = {}): readonly ProjectPluginFactory[] {
  const classes = [LoadBang, Metro, Delay, Pipe, Line, Counter, Gate, Switch, ControlSource, ControlRamp,
    Button, Toggle, NumberValue, Choice, MessageBox, ValueList, Plot, TextField, Matrix, SpanValue, Curve, TransportReadout, SessionControl, Quantizer, TimingJudge, KeySource, LatencyCheck, GamepadSource, HidSource, OscSource, OscSink] as const;
  return Object.freeze([
    ...(MESSAGE_FUNCTIONS as readonly MessageFunction<object>[]).map(fn => modulePlugin<object>(fn.module.type, (options, request) => new FunctionModule(fn, {
      ...options, options,
      ...(environment.random ? {random: environment.random} : {}),
      ...(environment.print ? {print: (name: string, text: string) => environment.print!(name, text, request.record.id)} : {}),
    }), environment)),
    ...classes.map(Type => modulePlugin<object>(Type.type, options => new Type(options as never), environment)),
    modulePlugin<ScriptModuleOptions>(ScriptModule.type, (options, request) => new ScriptModule({
      ...options,
      ...(environment.scriptBuffers ? {buffers: environment.scriptBuffers(request.context.audio.prepare()), [BUFFERS_WAIT]: true} : {}),
      ...(environment.createScriptWorker ? {createWorker: environment.createScriptWorker} : {}),
      ...(environment.print ? {print: (text: string) => environment.print!('js', text, request.record.id)} : {}),
    }), environment),
    // A picture drawn by code (DEC-146), on its own thread as a script is.
    modulePlugin<DrawingOptions>(Drawing.type, (options, request) => new Drawing({
      ...options,
      ...(environment.createScriptWorker ? {createWorker: environment.createScriptWorker} : {}),
      ...(environment.print ? {print: (text: string) => environment.print!('canvas', text, request.record.id)} : {}),
    }), environment),
  ]);
}
