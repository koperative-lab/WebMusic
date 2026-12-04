// One parameter as a control shows it (DEC-100, DEC-104, DEC-105): followed
// by name, its base value watched, how far its modulation can carry it, and
// — only when asked — where it is now. Shared by the controls of several
// parameters, each of which would otherwise keep the same four things.
//
// Ownership: it owns its follower, its subscription to the parameter and the
// meter it makes when first asked for the value now, and releases them in
// `release()`. The parameter and the module that owns it are borrowed.

import type {ModuleContext} from './context';
import {followParameter, type ParameterEndpoint, type ParameterFollower} from './parameter-follow';
import type {ParamMeter} from './param-audio';
import type {ParamHandle} from './parameter';
import type {ModuleHandle} from './registry';

/** A parameter's value with what a control needs to draw it: the range it shows, its unit, scale and name. */
export interface WatchedAxis {
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly unit: string;
  readonly scale: 'linear' | 'logarithmic';
  readonly label: string;
}

export interface WatchedParameter {
  /** The parameter now, borrowed; undefined while it is not there. */
  readonly handle: ParamHandle | undefined;
  /** Its value and how to draw it; undefined while it is not there. The range is the one a control shows, widened to hold the value. */
  axis(): WatchedAxis | undefined;
  /** The lowest and highest value its modulation can carry it to, inside its range; undefined when nothing modulates it. */
  reach(): {readonly min: number; readonly max: number} | undefined;
  /** Where its modulation has it now, inside its range; undefined when nothing modulates it or nothing can be read. */
  live(): number | undefined;
  /** Write its base value, moved into its legal range. False when it is not there; a refusal throws. */
  write(value: number): boolean;
  resolve(): void;
  release(): void;
}

/**
 * Watch `target` in `context`. `changed` is called when the parameter is
 * another one or none, when its base value is written by anyone, and when
 * the reach of its modulation changes; `base` is true for a written value.
 */
export function watchParameter(context: ModuleContext | undefined, target: ParameterEndpoint, self: ModuleHandle, changed: (base: boolean) => void): WatchedParameter {
  let releaseValue: (() => void) | undefined;
  let meter: ParamMeter | undefined;
  let revision = -1, reached = '';
  const reachText = (handle: ParamHandle): string => {
    const range = handle.snapshot.modulationRange;
    return range && range.max > range.min ? `${range.min}:${range.max}` : '';
  };
  const follower: ParameterFollower = followParameter(context, target, self, handle => {
    releaseValue?.();
    meter?.release();
    meter = undefined;
    revision = handle?.snapshot.baseRevision ?? -1;
    reached = handle ? reachText(handle) : '';
    releaseValue = handle?.subscribe(snapshot => {
      if (handle !== follower.handle || snapshot.disposed) return;
      const reach = reachText(handle);
      const written = snapshot.baseRevision !== revision;
      if (!written && reach === reached) return;
      revision = snapshot.baseRevision;
      reached = reach;
      changed(written);
    });
    changed(false);
  });
  const live = (): ParamHandle | undefined => { const handle = follower.handle; return handle && !handle.snapshot.disposed ? handle : undefined; };
  return {
    get handle() { return live(); },
    axis() {
      const handle = live();
      if (!handle) return undefined;
      const range = handle.descriptor.displayRange ?? handle.descriptor.range, value = handle.snapshot.baseValue;
      const min = Math.min(range.min, value), max = Math.max(range.max, value);
      return {value, min, max, unit: handle.descriptor.unit, scale: handle.descriptor.scale === 'logarithmic' && min > 0 ? 'logarithmic' : 'linear', label: handle.descriptor.label ?? handle.descriptor.id};
    },
    reach() {
      const handle = live(), range = handle?.snapshot.modulationRange;
      if (!handle || !range || !(range.max > range.min)) return undefined;
      const {min, max} = handle.descriptor.range;
      return {min: Math.min(max, Math.max(min, range.min)), max: Math.min(max, Math.max(min, range.max))};
    },
    live() {
      const handle = live();
      if (!handle || !reached) return undefined;
      meter ??= handle.meter();
      const value = meter?.read();
      if (value === undefined) return undefined;
      const {min, max} = handle.descriptor.range;
      return Math.min(max, Math.max(min, value));
    },
    write(value) {
      const handle = live();
      if (!handle || !Number.isFinite(value)) return false;
      const {min, max} = handle.descriptor.range;
      handle.setBaseValue(Math.min(max, Math.max(min, value)));
      return true;
    },
    resolve: () => follower.resolve(),
    release: () => { releaseValue?.(); releaseValue = undefined; meter?.release(); meter = undefined; follower.release(); },
  };
}
