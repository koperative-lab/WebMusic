// The parameters of a module and of each insert on its chain, as groups a
// panel shows (DEC-108). Code-only: `<audio-panel>` draws them, and a custom
// UI can list the same groups and watch them with no Element.

import type {ModuleHandle, ParamHandle, ParamSurface} from '@webmusic/kernel/module';

/** One group: what it is captioned, and the handles under it. */
export interface ParameterGroup {
  /** Stable while the group exists: the module's ID, or the insert instance's. */
  readonly key: string;
  readonly label: string;
  readonly handles: readonly ParamHandle[];
}

/** The handles a surface lists that a control can set: a trigger is left out. */
function settable(surface: ParamSurface | undefined): ParamHandle[] {
  return (surface?.handles ?? []).filter((handle) => handle.descriptor.type !== 'trigger');
}

/**
 * The groups of a module: its own parameters first, captioned with its label
 * (`fallbackLabel` without one), then each instance on its `InsertChain`, in
 * chain order, captioned with its recipe's label. A group with no parameter
 * is left out. Borrowed: nothing is built or prepared.
 */
export function parameterGroupsOf(module: (ModuleHandle & {readonly label?: string}) | undefined, fallbackLabel = 'Track'): ParameterGroup[] {
  if (!module) return [];
  const groups: ParameterGroup[] = [];
  const own = settable(module.params);
  if (own.length) groups.push({key: module.id, label: module.label ?? fallbackLabel, handles: own});
  const chain = module.inserts;
  if (chain && !chain.disposed) {
    chain.instances.forEach((instance, index) => {
      const handles = settable(instance.params);
      if (handles.length) groups.push({key: instance.id, label: instance.recipe.label ?? `Insert ${index + 1}`, handles});
    });
  }
  return groups;
}

/**
 * Watch what changes the groups of a module: the module itself, its chain and
 * every handle in them. `changed` is told `true` when the groups may differ —
 * read them again — and `false` when only a value moved. Returns the release.
 */
export function watchParameterGroups(module: ModuleHandle | undefined, changed: (regroup: boolean) => void): () => void {
  if (!module) return () => {};
  const releases: (() => void)[] = [];
  const chain = module.inserts;
  if (chain && !chain.disposed) releases.push(chain.subscribe(() => changed(true)));
  if (module.subscribe) releases.push(module.subscribe(() => changed(true)));
  for (const group of parameterGroupsOf(module)) for (const handle of group.handles) releases.push(handle.subscribe(() => changed(false)));
  let released = false;
  return () => {
    if (released) return;
    released = true;
    let failure: unknown;
    for (const release of releases.splice(0)) { try { release(); } catch (error) { failure ??= error; } }
    if (failure !== undefined) throw failure;
  };
}
