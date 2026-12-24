// What an edited document changes in a project that runs (DEC-186). A host
// gives the runtime a whole document, and the one that was made from. One rule
// holds for every value: what the edited one says otherwise is the edit's, and
// everything else stays as it runs — a step set by hand, a dial turned, a lane
// drawn. Pure functions over project data: nothing here touches a module that
// runs.

import type {
  ModuleProject, ProjectAutomationRecord, ProjectBindingRecord, ProjectLayout, ProjectModuleRecord, ProjectSessionState,
} from './project-types';

/** A module's saved config and parameters. */
export type ProjectModuleState = Pick<ProjectModuleRecord, 'config' | 'params'>;
/** What each module said by itself when it was made: its options and parameters under the names its record left out. */
export type ModuleDefaults = ReadonlyMap<string, ProjectModuleState>;
/** The names of the options and parameters a module keeps from the project that runs. */
export interface CarriedKeys { readonly config: ReadonlySet<string>; readonly params: ReadonlySet<string> }

/** The project an edit leads to, and what it asks of the graph that runs. */
export interface ProjectMerge {
  /** Put together of read ones: `joinModuleProject` says whether it is one. */
  readonly project: ModuleProject;
  /** The modules to make: new ones, and those the edit changed. */
  readonly made: ReadonlySet<string>;
  /** The modules that leave. */
  readonly removed: readonly string[];
  /** What each edited module kept of the project that runs, where the document does not say so. */
  readonly carried: ReadonlyMap<string, CarriedKeys>;
}

type Values<T> = Readonly<Record<string, T>>;
/** The value a record itself has under `key`. */
export const own = <T>(values: Values<T> | undefined, key: string): T | undefined =>
  values !== undefined && Object.prototype.hasOwnProperty.call(values, key) ? values[key] : undefined;

/** A value as text with its keys in order: two records that say the same are the same text. */
export function stableText(value: unknown): string {
  return JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
    ? Object.fromEntries(Object.entries(item).sort(([first], [second]) => first < second ? -1 : first > second ? 1 : 0)) : item) ?? 'undefined';
}
/** Whether two pieces of project data say the same: the order of keys says nothing, and a key without a value is none. */
export function same(first: unknown, second: unknown): boolean {
  if (first === second) return true;
  if (typeof first !== 'object' || typeof second !== 'object' || !first || !second) return false;
  if (Array.isArray(first) || Array.isArray(second)) {
    return Array.isArray(first) && Array.isArray(second) && first.length === second.length && first.every((item, index) => same(item, second[index]));
  }
  const one = first as Values<unknown>, other = second as Values<unknown>;
  return Object.keys(one).every(key => same(one[key], own(other, key))) && Object.keys(other).every(key => other[key] === undefined || own(one, key) !== undefined);
}

/** The items under what `of` says of each, in their order. */
function grouped<T, K>(items: readonly T[], of: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) { const key = of(item), group = groups.get(key); if (group) group.push(item); else groups.set(key, [item]); }
  return groups;
}

/** The modules of `project` in the order a graph makes them: each context's in document order, then those of the contexts inside it. */
export function creationOrder(project: Pick<ModuleProject, 'contexts' | 'modules'>): ProjectModuleRecord[] {
  const inside = grouped(project.modules, record => record.contextId), children = grouped(project.contexts, context => context.parentId);
  const order: ProjectModuleRecord[] = [];
  const visit = (id: string): void => {
    order.push(...inside.get(id) ?? []);
    for (const child of children.get(id) ?? []) visit(child.id);
  };
  for (const context of project.contexts) if (!context.parentId) visit(context.id);
  return order;
}

const recordsById = (project: ModuleProject): Map<string, ProjectModuleRecord> => new Map(project.modules.map(record => [record.id, record]));
const keysOf = (...records: (Values<unknown> | undefined)[]): Set<string> => new Set(records.flatMap(record => record ? Object.keys(record) : []));
/** The values of a record that `keep` keeps. */
export const only = <T>(values: Values<T> | undefined, keep: (key: string, value: T) => boolean): Record<string, T> => Object.fromEntries(Object.entries(values ?? {}).filter(([key, value]) => keep(key, value)));

/** What modules that were `made` of the records of `project` say by themselves: all they have now is in `exported`. */
export function defaultsOf(project: ModuleProject, exported: ModuleProject, made: (id: string) => boolean = () => true): [string, ProjectModuleState][] {
  const records = recordsById(project), unnamed = <T>(values: Values<T> | undefined, named: Values<T> | undefined) => only(values, key => own(named, key) === undefined);
  return exported.modules.filter(({id}) => made(id)).map(({id, config, params}) => [id, {config: unnamed(config, records.get(id)?.config), params: unnamed(params, records.get(id)?.params)}]);
}

/**
 * An exported project spells out all its modules have; this is the same one
 * with what somebody chose. A name under which a module still says what it did
 * by itself is left out: with other options it may have another default there.
 */
export function chosenProject(exported: ModuleProject, defaults: ModuleDefaults): ModuleProject {
  return {...exported, modules: exported.modules.map(record => {
    const by = defaults.get(record.id);
    if (!by) return record;
    const chosen = <T>(values: Values<T> | undefined, said: Values<T> | undefined) => only(values, (key, value) => !same(own(said, key), value));
    return {...record, config: chosen(record.config, by.config), params: chosen(record.params, by.params)};
  })};
}

/**
 * One record of named values, key by key. What the document says otherwise than
 * the one it was made `from` is the edit's, and the rest is as it runs. A
 * document that leaves a name out asks for what the module has there by itself.
 */
function mergeValues<T>(from: Values<T> = {}, now: Values<T> = {}, defaults: Values<T> = {}, next: Values<T> = {}): {value: Record<string, T>; changed: boolean; carried: Set<string>} {
  const value: [string, T][] = [], carried = new Set<string>();
  let changed = false;
  for (const key of keysOf(next, now, from)) {
    const before = own(from, key), given = own(next, key), chosen = own(now, key), unset = own(defaults, key);
    const asked = given === undefined ? unset : given, runs = chosen === undefined ? unset : chosen;
    let taken = given;
    if ((given !== undefined || before !== undefined) && !same(before, asked)) changed ||= !same(asked, runs);
    else if (!same(asked, runs)) { taken = chosen; carried.add(key); }
    if (taken !== undefined) value.push([key, taken]);
  }
  return {value: Object.fromEntries(value), changed, carried};
}

/** The same rule for the fields of a record. */
function mergeFields<T extends object>(from: Partial<T>, now: T, next: T): T {
  if (same(from, next)) return now;
  if (same(from, now)) return next;
  const [before, running, given] = [from, now, next] as unknown as [Values<unknown>, Values<unknown>, Values<unknown>];
  return Object.fromEntries([...keysOf(given, running)].flatMap(key => {
    const value = same(own(before, key), own(given, key)) ? own(running, key) : own(given, key);
    return value === undefined ? [] : [[key, value]];
  })) as T;
}

/** The names of a list in the order the document has them. Where that is the order it was made from, those that run keep the one they run in. */
function mergeOrder(from: readonly string[], now: readonly string[], next: readonly string[]): readonly string[] {
  const [had, runs] = [new Set(from), new Set(now)], both = next.filter(id => had.has(id) && runs.has(id)), kept = new Set(both);
  if (!same(both, from.filter(id => kept.has(id)))) return next;
  const running = now.filter(id => kept.has(id));
  return next.map(id => kept.has(id) ? running.shift()! : id);
}

/**
 * The same rule for a list of records with IDs. One the project took out stays
 * out while the edit leaves it alone, and one it added stays, after the
 * document's own.
 */
function mergeList<T extends object>(id: (item: T) => string, from: readonly T[] = [], now: readonly T[] = [], next: readonly T[] = []): T[] {
  const byId = (items: readonly T[]) => new Map(items.map(item => [id(item), item]));
  const had = byId(from), running = byId(now), given = byId(next);
  return [...mergeOrder([...had.keys()], [...running.keys()], [...given.keys()]).flatMap(key => {
    const old = had.get(key), live = running.get(key), item = given.get(key)!;
    if (!live) return same(old, item) ? [] : [item];
    return [old ? mergeFields(old, live, item) : item];
  }), ...now.filter(item => !had.has(id(item)) && !given.has(id(item)))];
}

const recordId = (item: {readonly id: string}): string => item.id;
const boxId = (item: {readonly moduleId: string}): string => item.moduleId;

/** The same rule for one module. One the edit makes another type of is as the document writes it, with nothing of the one that ran. */
function mergeModule(from: Partial<ProjectModuleRecord>, now: ProjectModuleRecord, defaults: ProjectModuleState | undefined, next: ProjectModuleRecord): {record: ProjectModuleRecord; changed: boolean; carried: CarriedKeys} {
  const fields = mergeFields(from, now, next);
  if (!same(fields.plugin, now.plugin)) return {record: next, changed: true, carried: {config: new Set(), params: new Set()}};
  const config = mergeValues(from.config, now.config, defaults?.config, next.config), params = mergeValues(from.params, now.params, defaults?.params, next.params);
  const assets = mergeFields(from.assets ?? {}, now.assets ?? {}, next.assets ?? {});
  return {
    record: {...fields, config: config.value, ...(now.params || next.params ? {params: params.value} : {}), ...(now.assets || next.assets ? {assets} : {})},
    changed: config.changed || params.changed || !same(now.assets ?? {}, assets) || fields.contextId !== now.contextId,
    carried: {config: config.carried, params: params.carried},
  };
}

function mergeLayout(from: ProjectLayout, now: ProjectLayout, next: ProjectLayout, has: (moduleId: string) => boolean): ProjectLayout {
  const whole = mergeFields(from, now, next);
  const boxes = (key: 'modules' | 'presentation') => mergeList(boxId, from[key], now[key], next[key]).filter(item => has(item.moduleId));
  const groups = mergeList(recordId, from.groups, now.groups, next.groups).map(group => ({...group, moduleIds: group.moduleIds.filter(has)}));
  return {...whole, modules: boxes('modules'),
    ...(whole.presentation ? {presentation: boxes('presentation')} : {}),
    ...(whole.comments ? {comments: mergeList(recordId, from.comments, now.comments, next.comments)} : {}),
    // A group is at least two modules: one that would hold fewer is dissolved.
    ...(whole.groups ? {groups: groups.filter(group => group.moduleIds.length > 1)} : {})};
}

/** The Session's saved state beside its position, which only the Session moves. No loop is no loop, however it is written. */
function sessionValues({positionSeconds: _at, loop, ...rest}: ProjectSessionState): Omit<ProjectSessionState, 'positionSeconds'> {
  return {...rest, ...(loop ? {loop} : {})};
}

/** The modules a binding names, at both ends. */
function boundModules({source, target}: ProjectBindingRecord): string[] {
  return [target.moduleId, ...(source.kind === 'expression' ? source.inputs : [source]).flatMap(input => input.kind === 'parameter' || input.kind === 'message' ? [input.moduleId] : [])];
}

/** One automation track per parameter: the document's, before one the project added. */
function oneTrackEach(tracks: readonly ProjectAutomationRecord[]): ProjectAutomationRecord[] {
  const taken = new Set<string>();
  return tracks.filter(({target}) => { const text = stableText(target); return taken.has(text) ? false : !!taken.add(text); });
}

/**
 * The project the edit from the document `from` to `next` makes of the one
 * that runs. `now` is that one with what somebody chose of its modules, and
 * `defaults` what these have by themselves. Undefined where the edit reaches
 * what only a restore can change: a context, a macro, the Session's rate, loop
 * or tempo, or a module that owns a context or that a macro turns. `transient`
 * names a parameter that is running state, which a file may still hold.
 */
export function mergeProject(from: ModuleProject, now: ModuleProject, defaults: ModuleDefaults, next: ModuleProject, transient: (moduleId: string, param: string) => boolean): ProjectMerge | undefined {
  const steady = (project: ModuleProject): ModuleProject => ({...project, modules: project.modules.map(record => record.params ? {...record, params: only(record.params, param => !transient(record.id, param))} : record)});
  const had = recordsById(steady(from)), running = recordsById(now), given = recordsById(steady(next));
  const list = <T extends {readonly id: string}>(of: (project: ModuleProject) => readonly T[] | undefined): T[] => mergeList<T>(recordId, of(from), of(now), of(next));
  const contexts = list(project => project.contexts), macros = list(project => project.macros);
  const session = mergeFields(sessionValues(from.session), sessionValues(now.session), sessionValues(next.session));
  if (!same(now.contexts, contexts) || !same(now.macros, macros) || !same(sessionValues(now.session), session)) return undefined;

  const loaded = new Map(now.assets.map(asset => [asset.id, asset])), listed = new Map(list(project => project.assets).map(asset => [asset.id, asset]));
  // A reference a module names is there, whoever took it out of the list.
  const reference = (id: string) => listed.get(id) ?? loaded.get(id) ?? next.assets.find(asset => asset.id === id);
  const made = new Set<string>(), carried = new Map<string, CarriedKeys>();
  const modules = [...mergeOrder([...had.keys()], [...running.keys()], [...given.keys()]).flatMap(id => {
    const old = had.get(id), live = running.get(id), item = given.get(id)!;
    if (!live) {
      // One the project took out itself stays out while the edit leaves it alone.
      if (same(old, item)) return [];
      made.add(id);
      return [item];
    }
    const merged = mergeModule(old ?? {}, live, defaults.get(id), item);
    carried.set(id, merged.carried);
    if (merged.changed) made.add(id);
    return [merged.record];
  }), ...now.modules.filter(({id}) => !had.has(id) && !given.has(id))];
  for (const {id, assets} of modules) if (Object.values(assets ?? {}).some(asset => !same(loaded.get(asset), reference(asset)))) made.add(id);
  const stays = new Set(modules.map(recordId)), alive = (id: string) => stays.has(id), touched = (id: string) => made.has(id) || !stays.has(id);
  if (contexts.some(context => context.ownerModuleId !== undefined && touched(context.ownerModuleId))) return undefined;
  if (macros.some(macro => macro.targets.some(target => touched(target.moduleId)))) return undefined;

  const named = new Set(modules.flatMap(({assets}) => Object.values(assets ?? {})));
  const assets = [...listed.values(), ...[...named].filter(id => !listed.has(id)).flatMap(id => reference(id) ?? [])];
  const mappings = list(project => project.mappings).filter(item => alive(item.target.moduleId)), bindings = list(project => project.bindings).filter(item => boundModules(item).every(alive));
  const {mappings: _mappings, bindings: _bindings, ...rest} = next;
  return {made, removed: now.modules.map(recordId).filter(id => !alive(id)), carried, project: {...rest, contexts, assets, modules, macros,
    connections: list(project => project.connections).filter(item => alive(item.from.moduleId) && alive(item.to.moduleId)),
    modulations: list(project => project.modulations).filter(item => alive(item.source.moduleId) && alive(item.target.moduleId)),
    automation: oneTrackEach(list(project => project.automation).filter(item => alive(item.target.moduleId))),
    session: {positionSeconds: now.session.positionSeconds, ...session}, layout: mergeLayout(from.layout, now.layout, next.layout, alive),
    ...(next.mappings || mappings.length ? {mappings} : {}), ...(next.bindings || bindings.length ? {bindings} : {})}};
}

/**
 * The records of `next` to make again: those `changed` says, and in each
 * group every one after the first that is made again or has moved. What is
 * made last is then what the document lists last, as when it is opened: the
 * port that follows its newest cord follows the same one.
 */
export function remade<T extends {readonly id: string}>(running: readonly T[], next: readonly T[], changed: (item: T) => boolean, group: (item: T) => string): Set<string> {
  const listed = new Set(next.map(item => item.id)), order = grouped(running.filter(item => listed.has(item.id)), group);
  const again = new Set<string>(), broken = new Set<string>(), at = new Map<string, number>();
  for (const item of next) {
    const key = group(item), index = at.get(key) ?? 0;
    at.set(key, index + 1);
    if (!broken.has(key) && !changed(item) && order.get(key)?.[index]?.id === item.id) continue;
    broken.add(key);
    again.add(item.id);
  }
  return again;
}

/**
 * `project` without the module `id`: with it go its cords, modulations,
 * automation and mappings, each binding that names it at either end, its
 * place in the layout, and a group that would hold fewer than two.
 */
export function withoutModule(project: ModuleProject, id: string): ModuleProject {
  const other = (moduleId: string) => moduleId !== id;
  const {layout, mappings, bindings} = project;
  return {...project, modules: project.modules.filter(record => other(record.id)),
    connections: project.connections.filter(item => other(item.from.moduleId) && other(item.to.moduleId)),
    modulations: project.modulations.filter(item => other(item.source.moduleId) && other(item.target.moduleId)),
    automation: project.automation.filter(item => other(item.target.moduleId)),
    layout: {...layout, modules: layout.modules.filter(item => other(item.moduleId)),
      ...(layout.presentation ? {presentation: layout.presentation.filter(item => other(item.moduleId))} : {}),
      ...(layout.groups ? {groups: layout.groups.map(group => ({...group, moduleIds: group.moduleIds.filter(other)})).filter(group => group.moduleIds.length > 1)} : {})},
    ...(mappings ? {mappings: mappings.filter(item => other(item.target.moduleId))} : {}),
    ...(bindings ? {bindings: bindings.filter(item => boundModules(item).every(other))} : {})};
}
