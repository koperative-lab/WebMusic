// Following a parameter by name (DEC-100): a module ID in a context's
// registry and a parameter ID on that module, resolved again whenever the
// registry changes, the module says it changed, or the parameter is disposed.
// Used by the modules that point at a parameter beside them.
//
// Ownership: the follower owns its subscriptions and releases them in
// `release()`. The registry, the module and the parameter are borrowed.

import type {ModuleContext} from './context';
import type {ParamHandle} from './parameter';
import type {ModuleHandle} from './registry';

/** A parameter of a module in the same context, by their IDs. */
export interface ParameterEndpoint { readonly module: string; readonly parameter: string }

export interface ParameterFollower {
  /** The parameter now; undefined while the module or the parameter is not there. */
  readonly handle: ParamHandle | undefined;
  /** Look again, for a module that published its parameters without saying so. */
  resolve(): void;
  release(): void;
}

/**
 * Follow `target` in `context`'s registry. `changed` is called with the new
 * handle each time it becomes another one or none, never with the same twice.
 * `self` is never its own target.
 */
export function followParameter(context: ModuleContext | undefined, target: ParameterEndpoint, self: ModuleHandle,
  changed: (handle: ParamHandle | undefined) => void): ParameterFollower {
  let owner: ModuleHandle | undefined, handle: ParamHandle | undefined;
  let releaseRegistry: (() => void) | undefined, releaseOwner: (() => void) | undefined, releaseHandle: (() => void) | undefined;
  let resolving = false, released = false;
  const resolve = (): void => {
    if (released || resolving) return;
    resolving = true;
    try {
      const registry = context?.registry;
      const found = registry && !registry.disposed && target.module ? registry.get(target.module) : undefined;
      if (found !== owner) {
        releaseOwner?.();
        owner = found;
        // A module may publish its parameters only once it is prepared.
        releaseOwner = found?.subscribe?.(resolve);
      }
      const candidate = owner === self ? undefined : owner?.params?.get(target.parameter);
      const next = candidate && !candidate.snapshot.disposed ? candidate : undefined;
      if (next === handle) return;
      releaseHandle?.();
      handle = next;
      releaseHandle = next?.subscribe(snapshot => { if (snapshot.disposed && next === handle) resolve(); });
      changed(next);
    } finally { resolving = false; }
  };
  const registry = context?.registry;
  // The registry tells of every module that joins or leaves; the first call binds a target that is already there.
  if (registry && !registry.disposed && target.module && target.parameter) releaseRegistry = registry.subscribe(resolve);
  return {
    get handle() { return handle; },
    resolve,
    release: () => {
      if (released) return;
      released = true;
      releaseRegistry?.(); releaseOwner?.(); releaseHandle?.();
      owner = undefined; handle = undefined;
    },
  };
}
