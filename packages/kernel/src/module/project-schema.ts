import type {
  ModuleProject, ProjectAssetReference, ProjectAutomationRecord, ProjectBindingInput, ProjectBindingRecord, ProjectBindingSource, ProjectConnectionRecord,
  ProjectContextRecord, ProjectFont, ProjectJson, ProjectJsonObject, ProjectLayout, ProjectMacroRecord,
  ProjectMappingRecord, ProjectMappingSource, ProjectModulationRecord, ProjectModuleLayout, ProjectModuleRecord, ProjectParamEndpoint, ProjectSessionState, ProjectStyleRule,
} from './project-types';

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_NODES = 50000;
const MAX_ITEMS = 10000;
const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);

/** Copy only bounded plain JSON data. Accessors are rejected without invoking them. */
export function copyProjectJson(input: unknown): ProjectJson {
  const ancestors = new Set<object>();
  let nodes = 0;
  let bytes = 0;
  const copy = (value: unknown, depth: number): ProjectJson => {
    if (++nodes > MAX_NODES || depth > 32) throw new RangeError('Project JSON exceeds structural limits.');
    if (value === null || typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      bytes += value.length * 2;
      if (value.length > 65536 || bytes > MAX_BYTES) throw new RangeError('Project JSON exceeds string limits.');
      return value;
    }
    if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new TypeError('Project numbers must be finite.');
      return value;
    }
    if (typeof value !== 'object') throw new TypeError('Project values must be plain JSON data.');
    if (ancestors.has(value)) throw new TypeError('Project JSON cannot contain object cycles.');
    const prototype = Object.getPrototypeOf(value);
    const array = Array.isArray(value);
    if (!array && prototype !== Object.prototype && prototype !== null) throw new TypeError('Project objects must have plain prototypes.');
    if (array && value.length > MAX_ITEMS) throw new RangeError('Project array exceeds item limit.');
    ancestors.add(value);
    try {
      const output: Record<string, ProjectJson> | ProjectJson[] = array ? [] : {};
      const keys = Reflect.ownKeys(value);
      if (keys.length > MAX_ITEMS + 1) throw new RangeError('Project object exceeds item limit.');
      for (const key of keys) {
        if (array && key === 'length') continue;
        if (typeof key !== 'string' || forbiddenKeys.has(key)) throw new TypeError('Project JSON contains an unsafe property key.');
        if (array && (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= value.length)) throw new TypeError('Project arrays must contain only indexed values.');
        bytes += key.length * 2;
        if (bytes > MAX_BYTES) throw new RangeError('Project JSON exceeds size limit.');
        const property = Object.getOwnPropertyDescriptor(value, key)!;
        if (!property.enumerable || !('value' in property)) throw new TypeError('Project JSON must not contain accessors or hidden properties.');
        (output as Record<string, ProjectJson>)[key] = copy(property.value, depth + 1);
      }
      if (array && (output as ProjectJson[]).length !== value.length) throw new TypeError('Project arrays must not contain holes.');
      if (array && Object.keys(output).length !== value.length) throw new TypeError('Project arrays must not contain holes.');
      return Object.freeze(output);
    } finally { ancestors.delete(value); }
  };
  return copy(input, 0);
}

/** Freeze records read out of such a copy. What they hold of the copy itself is frozen already. */
function sealed<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value;
  for (const item of Object.values(value)) sealed(item);
  return Object.freeze(value);
}

type Data = Record<string, unknown>;
function object(value: unknown, path: string): Data {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${path} must be an object.`);
  return value as Data;
}
function fields(data: Data, allowed: readonly string[], path: string): void {
  for (const key of Object.keys(data)) if (!allowed.includes(key)) throw new TypeError(`${path}.${key} is not a supported field.`);
}
function text(value: unknown, path: string, max = 256): string {
  if (typeof value !== 'string' || !value || value !== value.trim() || value.length > max) throw new TypeError(`${path} must be a nonempty trimmed string of at most ${max} characters.`);
  return value;
}
function number(value: unknown, path: string, min = -Infinity, max = Infinity): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw new TypeError(`${path} must be a finite number in range.`);
  return value;
}
function list(value: unknown, path: string): readonly unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new TypeError(`${path} must be an array.`);
  return value;
}
function enumeration<T extends string>(value: unknown, choices: readonly T[], path: string): T {
  if (!choices.includes(value as T)) throw new TypeError(`${path} has an unsupported value.`);
  return value as T;
}
function optionalText(data: Data, key: string, path: string): string | undefined {
  return data[key] === undefined ? undefined : text(data[key], `${path}.${key}`, key === 'label' ? 1024 : 256);
}
function unique<T extends {readonly id: string}>(items: readonly T[], path: string): Map<string, T> {
  const result = new Map<string, T>();
  for (const item of items) {
    if (result.has(item.id)) throw new TypeError(`${path} contains duplicate ID ${item.id}.`);
    result.set(item.id, item);
  }
  return result;
}
function endpoint(value: unknown, path: string): {moduleId: string; port: string} {
  const data = object(value, path);
  fields(data, ['moduleId', 'port'], path);
  return {moduleId: text(data.moduleId, `${path}.moduleId`), port: text(data.port, `${path}.port`)};
}
function parameter(value: unknown, path: string): ProjectParamEndpoint {
  const data = object(value, path);
  fields(data, ['moduleId', 'param'], path);
  return {moduleId: text(data.moduleId, `${path}.moduleId`), param: text(data.param, `${path}.param`)};
}
function layout(value: unknown): ProjectLayout {
  const data = object(value ?? {}, 'layout');
  fields(data, ['modules', 'presentation', 'stage', 'comments', 'groups', 'style', 'rules', 'skins', 'fonts', 'decorations', 'page'], 'layout');
  const modules = positions(data.modules, 'layout.modules');
  const presentation = data.presentation === undefined ? undefined : positions(data.presentation, 'layout.presentation');
  // A stage its author sized (DEC-103): a width and a height in pixels.
  let stage: ProjectLayout['stage'];
  if (data.stage !== undefined) {
    const item = object(data.stage, 'layout.stage');
    fields(item, ['width', 'height'], 'layout.stage');
    stage = {width: number(item.width, 'layout.stage.width', 1, 16384), height: number(item.height, 'layout.stage.height', 1, 16384)};
  }
  const commentIds = new Set<string>();
  const comments = data.comments === undefined ? undefined : list(data.comments, 'layout.comments').map((entry, index) => {
    const path = `layout.comments[${index}]`, item = object(entry, path);
    fields(item, ['id', 'contextId', 'text', 'x', 'y'], path);
    const id = text(item.id, `${path}.id`);
    if (commentIds.has(id)) throw new TypeError(`Duplicate layout comment ${id}.`);
    commentIds.add(id);
    if (typeof item.text !== 'string' || item.text.length > 4000) throw new TypeError(`${path}.text must be a string of at most 4000 characters.`);
    return {id, contextId: text(item.contextId, `${path}.contextId`), text: item.text, x: number(item.x, `${path}.x`, -1e7, 1e7), y: number(item.y, `${path}.y`, -1e7, 1e7)};
  });
  const groupIds = new Set<string>();
  const grouped = new Set<string>();
  const groups = data.groups === undefined ? undefined : list(data.groups, 'layout.groups').map((entry, index) => {
    const path = `layout.groups[${index}]`, item = object(entry, path);
    fields(item, ['id', 'moduleIds'], path);
    const id = text(item.id, `${path}.id`);
    if (groupIds.has(id)) throw new TypeError(`Duplicate layout group ${id}.`);
    groupIds.add(id);
    const moduleIds = list(item.moduleIds, `${path}.moduleIds`).map((moduleId, member) => text(moduleId, `${path}.moduleIds[${member}]`));
    if (moduleIds.length < 2) throw new TypeError(`${path} must group at least two modules.`);
    for (const moduleId of moduleIds) {
      if (grouped.has(moduleId)) throw new TypeError(`Module ${moduleId} belongs to more than one group.`);
      grouped.add(moduleId);
    }
    return {id, moduleIds};
  });
  const style = data.style === undefined ? undefined : customProperties(data.style, 'layout.style');
  const rules = data.rules === undefined ? undefined : styleRules(data.rules, 'layout.rules');
  const skins = data.skins === undefined ? undefined : styleSkins(data.skins, 'layout.skins');
  const fonts = data.fonts === undefined ? undefined : styleFonts(data.fonts, 'layout.fonts');
  // Text and media of the presentation (DEC-102): kept whole, as a page is; what one holds is the host's to read.
  const decorationList = data.decorations === undefined ? undefined : list(data.decorations, 'layout.decorations');
  if (decorationList && decorationList.length > 256) throw new RangeError('layout.decorations holds at most 256 items.');
  const decorations = decorationList?.map((entry, index) => object(entry, `layout.decorations[${index}]`) as ProjectJsonObject);
  // A page is the host's own design: kept whole, as the plain data the project's limits already bound.
  const page = data.page === undefined ? undefined : object(data.page, 'layout.page') as ProjectJsonObject;
  return {modules, ...(presentation ? {presentation} : {}), ...(stage ? {stage} : {}), ...(comments ? {comments} : {}), ...(groups ? {groups} : {}),
    ...(style && Object.keys(style).length ? {style} : {}), ...(rules?.length ? {rules} : {}),
    ...(skins && Object.keys(skins).length ? {skins} : {}), ...(fonts?.length ? {fonts} : {}),
    ...(decorations?.length ? {decorations} : {}), ...(page ? {page} : {})};
}

const CUSTOM_PROPERTY = /^--[a-z0-9][a-z0-9-]{0,126}$/;

/** Custom property names and the text each is given; what the text means is the host's to decide. */
function customProperties(value: unknown, path: string): Record<string, string> {
  const entries = Object.entries(object(value, path));
  if (entries.length > 256) throw new RangeError(`${path} holds at most 256 properties.`);
  const out: Record<string, string> = {};
  for (const [name, item] of entries) {
    if (!CUSTOM_PROPERTY.test(name)) throw new TypeError(`${path} names must be custom properties: two hyphens, then lowercase letters, digits and hyphens.`);
    if (typeof item !== 'string' || !item.trim() || item.length > 256) throw new TypeError(`${path}.${name} must be a nonempty string of at most 256 characters.`);
    out[name] = item;
  }
  return out;
}
const DEVICE_KINDS = ['cc', 'pitchbend', 'program', 'pressure', 'key'] as const;
/** A control device as a mapping or a binding names it. */
function device(sourceData: Data, kind: ProjectMappingSource['kind'], path: string): ProjectMappingSource {
  const channel = () => sourceData.channel === undefined ? {} : {channel: number(sourceData.channel, `${path}.channel`, 0, 15)};
  if (kind === 'cc') {
    fields(sourceData, ['kind', 'controller', 'channel'], path);
    return {kind, controller: number(sourceData.controller, `${path}.controller`, 0, 127), ...channel()};
  }
  if (kind === 'key') {
    fields(sourceData, ['kind', 'key'], path);
    return {kind, key: text(sourceData.key, `${path}.key`)};
  }
  fields(sourceData, ['kind', 'channel'], path);
  return {kind, ...channel()};
}
const STYLE_NAME = /^[a-z0-9][a-z0-9-]{0,126}$/;
const STYLE_PROPERTY = /^(?:--)?[a-z][a-z0-9-]{0,126}$/;

/**
 * Style rules as plain data (DEC-101): a part and a state by name, and the
 * text each property is given. Which names exist and what a rule may set is
 * the host's to decide, as for a custom property.
 */
function styleRules(value: unknown, path: string): ProjectStyleRule[] {
  const entries = list(value, path);
  if (entries.length > 1024) throw new RangeError(`${path} holds at most 1024 rules.`);
  return entries.map((entry, index) => {
    const at = `${path}[${index}]`, item = object(entry, at);
    fields(item, ['part', 'state', 'declarations'], at);
    const name = (key: 'part' | 'state'): string | undefined => {
      const found = item[key];
      if (found === undefined) return undefined;
      if (typeof found !== 'string' || !STYLE_NAME.test(found)) throw new TypeError(`${at}.${key} must be a name of lowercase letters, digits and hyphens.`);
      return found;
    };
    const part = name('part'), state = name('state');
    const declared = Object.entries(object(item.declarations, `${at}.declarations`));
    if (declared.length > 64) throw new RangeError(`${at}.declarations holds at most 64 properties.`);
    const declarations: Record<string, string> = {};
    for (const [property, text] of declared) {
      if (!STYLE_PROPERTY.test(property)) throw new TypeError(`${at}.declarations names must be CSS properties: lowercase letters, digits and hyphens.`);
      if (typeof text !== 'string' || !text.trim() || text.length > 256) throw new TypeError(`${at}.declarations.${property} must be a nonempty string of at most 256 characters.`);
      declarations[property] = text;
    }
    return {...(part ? {part} : {}), ...(state ? {state} : {}), declarations};
  });
}
/**
 * Skins as plain data (DEC-101): each named for the kind of control it
 * draws and kept whole, as a page is. What a skin holds is the host's.
 */
function styleSkins(value: unknown, path: string): Record<string, ProjectJsonObject> {
  const entries = Object.entries(object(value, path));
  if (entries.length > 64) throw new RangeError(`${path} holds at most 64 skins.`);
  const out: Record<string, ProjectJsonObject> = {};
  for (const [name, item] of entries) {
    if (!STYLE_NAME.test(name)) throw new TypeError(`${path} names must be lowercase letters, digits and hyphens.`);
    out[name] = object(item, `${path}.${name}`) as ProjectJsonObject;
  }
  return out;
}
/** Fonts as plain data (DEC-101): a family and the ID of the asset its face loads from. */
function styleFonts(value: unknown, path: string): ProjectFont[] {
  const entries = list(value, path);
  if (entries.length > 64) throw new RangeError(`${path} holds at most 64 fonts.`);
  return entries.map((entry, index) => {
    const at = `${path}[${index}]`, item = object(entry, at);
    fields(item, ['family', 'asset', 'weight', 'style'], at);
    const weight = optionalText(item, 'weight', at), style = optionalText(item, 'style', at);
    return {family: text(item.family, `${at}.family`, 128), asset: text(item.asset, `${at}.asset`), ...(weight ? {weight} : {}), ...(style ? {style} : {})};
  });
}
function mappings(value: unknown): ProjectMappingRecord[] | undefined {
  if (value === undefined) return undefined;
  const ids = new Set<string>();
  return list(value, 'mappings').map((entry, index) => {
    const path = `mappings[${index}]`, item = object(entry, path);
    fields(item, ['id', 'source', 'target', 'min', 'max'], path);
    const id = text(item.id, `${path}.id`);
    if (ids.has(id)) throw new TypeError(`Duplicate mapping ${id}.`);
    ids.add(id);
    const sourceData = object(item.source, `${path}.source`);
    const source = device(sourceData, enumeration(sourceData.kind, DEVICE_KINDS, `${path}.source.kind`), `${path}.source`);
    return {id, source, target: parameter(item.target, `${path}.target`),
      ...(item.min !== undefined ? {min: number(item.min, `${path}.min`)} : {}), ...(item.max !== undefined ? {max: number(item.max, `${path}.max`)} : {})};
  });
}
/** One input of a binding: a device, a parameter or a message output. */
function bindingInput(value: unknown, path: string): ProjectBindingInput {
  const data = object(value, path);
  const kind = enumeration(data.kind, [...DEVICE_KINDS, 'parameter', 'message'] as const, `${path}.kind`);
  if (kind === 'parameter') {
    fields(data, ['kind', 'moduleId', 'param'], path);
    return {kind, moduleId: text(data.moduleId, `${path}.moduleId`), param: text(data.param, `${path}.param`)};
  }
  if (kind === 'message') {
    fields(data, ['kind', 'moduleId', 'port'], path);
    return {kind, moduleId: text(data.moduleId, `${path}.moduleId`), port: text(data.port, `${path}.port`)};
  }
  return device(data, kind, path);
}
function bindings(value: unknown): ProjectBindingRecord[] | undefined {
  if (value === undefined) return undefined;
  const ids = new Set<string>();
  return list(value, 'bindings').map((entry, index) => {
    const path = `bindings[${index}]`, item = object(entry, path);
    fields(item, ['id', 'source', 'target', 'inMin', 'inMax', 'min', 'max', 'curve', 'enabled'], path);
    const id = text(item.id, `${path}.id`);
    if (ids.has(id)) throw new TypeError(`Duplicate binding ${id}.`);
    ids.add(id);
    const sourceData = object(item.source, `${path}.source`);
    let source: ProjectBindingSource;
    if (sourceData.kind === 'expression') {
      fields(sourceData, ['kind', 'expression', 'inputs'], `${path}.source`);
      const inputs = list(sourceData.inputs, `${path}.source.inputs`).map((input, at) => bindingInput(input, `${path}.source.inputs[${at}]`));
      // An expression reads its inputs as `$f1`…`$f9`.
      if (inputs.length > 9) throw new RangeError(`${path}.source.inputs lists more than nine inputs.`);
      source = {kind: 'expression', expression: text(sourceData.expression, `${path}.source.expression`, 4096), inputs};
    } else source = bindingInput(sourceData, `${path}.source`);
    const optional = (name: 'inMin' | 'inMax' | 'min' | 'max') => item[name] !== undefined ? {[name]: number(item[name], `${path}.${name}`)} : {};
    const curve = item.curve === undefined ? undefined : number(item.curve, `${path}.curve`);
    if (curve !== undefined && !(curve > 0)) throw new RangeError(`${path}.curve must be above zero.`);
    if (item.enabled !== undefined && typeof item.enabled !== 'boolean') throw new TypeError(`${path}.enabled must be a boolean.`);
    return {id, source, target: parameter(item.target, `${path}.target`), ...optional('inMin'), ...optional('inMax'), ...optional('min'), ...optional('max'),
      ...(curve !== undefined ? {curve} : {}), ...(item.enabled !== undefined ? {enabled: item.enabled} : {})};
  });
}
function positions(value: unknown, name: string): ProjectModuleLayout[] {
  const seen = new Set<string>();
  return list(value, name).map((entry, index) => {
    const path = `${name}[${index}]`, item = object(entry, path);
    fields(item, ['moduleId', 'x', 'y', 'collapsed', 'width', 'height'], path);
    const moduleId = text(item.moduleId, `${path}.moduleId`);
    if (seen.has(moduleId)) throw new TypeError(`Duplicate layout module ${moduleId}.`);
    seen.add(moduleId);
    if (item.collapsed !== undefined && typeof item.collapsed !== 'boolean') throw new TypeError(`${path}.collapsed must be boolean.`);
    return {moduleId, x: number(item.x, `${path}.x`, -1e7, 1e7), y: number(item.y, `${path}.y`, -1e7, 1e7),
      ...(item.collapsed !== undefined ? {collapsed: item.collapsed as boolean} : {}),
      ...(item.width !== undefined ? {width: number(item.width, `${path}.width`, 1, 1e5)} : {}),
      ...(item.height !== undefined ? {height: number(item.height, `${path}.height`, 1, 1e5)} : {})};
  });
}
function session(value: unknown): ProjectSessionState {
  const data = object(value ?? {}, 'session');
  fields(data, ['positionSeconds', 'rate', 'loop', 'tempo'], 'session');
  let tempo: ProjectSessionState['tempo'];
  if (data.tempo !== undefined) {
    const value = object(data.tempo, 'session.tempo');
    fields(value, ['bpm', 'beatsPerBar', 'beatUnit', 'anchor', 'changes', 'follows'], 'session.tempo');
    const beatUnit = number(value.beatUnit ?? 4, 'session.tempo.beatUnit', 1, 32);
    if (![1, 2, 4, 8, 16, 32].includes(beatUnit)) throw new TypeError('session.tempo.beatUnit must be 1, 2, 4, 8, 16 or 32.');
    const beatsPerBar = number(value.beatsPerBar ?? 4, 'session.tempo.beatsPerBar', 1, 64);
    if (!Number.isInteger(beatsPerBar)) throw new TypeError('session.tempo.beatsPerBar must be an integer.');
    // A downbeat and changes (DEC-143): each change at a Session position, a tempo, a meter or both.
    const anchor = value.anchor === undefined ? undefined : number(value.anchor, 'session.tempo.anchor', 0);
    let changes: NonNullable<ProjectSessionState['tempo']>['changes'];
    if (value.changes !== undefined) {
      if (!Array.isArray(value.changes) || value.changes.length > 2000) throw new TypeError('session.tempo.changes must be a list of 2000 changes at most.');
      changes = value.changes.map((item, index) => {
        const change = object(item, `session.tempo.changes[${index}]`);
        fields(change, ['at', 'bpm', 'beatsPerBar', 'beatUnit'], `session.tempo.changes[${index}]`);
        const unit = change.beatUnit === undefined ? undefined : number(change.beatUnit, `session.tempo.changes[${index}].beatUnit`, 1, 32);
        if (unit !== undefined && ![1, 2, 4, 8, 16, 32].includes(unit)) throw new TypeError(`session.tempo.changes[${index}].beatUnit must be 1, 2, 4, 8, 16 or 32.`);
        const bar = change.beatsPerBar === undefined ? undefined : number(change.beatsPerBar, `session.tempo.changes[${index}].beatsPerBar`, 1, 64);
        if (bar !== undefined && !Number.isInteger(bar)) throw new TypeError(`session.tempo.changes[${index}].beatsPerBar must be an integer.`);
        return Object.freeze({at: number(change.at, `session.tempo.changes[${index}].at`, 0),
          ...(change.bpm !== undefined ? {bpm: number(change.bpm, `session.tempo.changes[${index}].bpm`, Number.MIN_VALUE, 1000)} : {}),
          ...(bar !== undefined ? {beatsPerBar: bar} : {}), ...(unit !== undefined ? {beatUnit: unit} : {})});
      });
    }
    if (value.follows !== undefined && (typeof value.follows !== 'string' || value.follows.length > 120)) throw new TypeError('session.tempo.follows is a few words.');
    tempo = {bpm: number(value.bpm, 'session.tempo.bpm', Number.MIN_VALUE, 1000), beatsPerBar, beatUnit,
      ...(anchor ? {anchor} : {}), ...(changes?.length ? {changes} : {}), ...(typeof value.follows === 'string' && value.follows ? {follows: value.follows} : {})};
  }
  let loop: ProjectSessionState['loop'];
  if (data.loop === null) loop = null;
  else if (data.loop !== undefined) {
    const region = object(data.loop, 'session.loop');
    fields(region, ['startSeconds', 'endSeconds'], 'session.loop');
    const startSeconds = number(region.startSeconds, 'session.loop.startSeconds', 0);
    const endSeconds = number(region.endSeconds, 'session.loop.endSeconds', 0);
    if (endSeconds <= startSeconds) throw new TypeError('Session loop end must follow start.');
    loop = {startSeconds, endSeconds};
  }
  return {positionSeconds: number(data.positionSeconds ?? 0, 'session.positionSeconds', 0),
    rate: number(data.rate ?? 1, 'session.rate', Number.MIN_VALUE), ...(loop !== undefined ? {loop} : {}), ...(tempo ? {tempo} : {})};
}

/** Validate schema/version, exact references and topology before creating any runtime resources. */
export function parseModuleProject(input: unknown): ModuleProject {
  if (typeof input === 'string') {
    if (input.length > MAX_BYTES) throw new RangeError('Project JSON text exceeds size limit.');
    input = JSON.parse(input) as unknown;
  }
  const data = object(copyProjectJson(input), 'project');
  fields(data, ['schema', 'version', 'id', 'contexts', 'modules', 'assets', 'connections', 'modulations', 'macros', 'automation', 'session', 'layout', 'mappings', 'bindings'], 'project');
  if (data.schema !== 'webmusic.module-project' || data.version !== 1) throw new TypeError('Unsupported module project schema/version.');
  const contexts: ProjectContextRecord[] = list(data.contexts, 'contexts').map((entry, index) => {
    const path = `contexts[${index}]`, item = object(entry, path);
    fields(item, ['id', 'parentId', 'ownerModuleId'], path);
    const parentId = optionalText(item, 'parentId', path), ownerModuleId = optionalText(item, 'ownerModuleId', path);
    return {id: text(item.id, `${path}.id`), ...(parentId ? {parentId} : {}), ...(ownerModuleId ? {ownerModuleId} : {})};
  });
  const assets: ProjectAssetReference[] = list(data.assets, 'assets').map((entry, index) => {
    const path = `assets[${index}]`, item = object(entry, path);
    fields(item, ['id', 'uri', 'mediaType', 'integrity'], path);
    const mediaType = optionalText(item, 'mediaType', path), integrity = optionalText(item, 'integrity', path);
    return {id: text(item.id, `${path}.id`), uri: text(item.uri, `${path}.uri`, 8192), ...(mediaType ? {mediaType} : {}), ...(integrity ? {integrity} : {})};
  });
  const modules: ProjectModuleRecord[] = list(data.modules, 'modules').map((entry, index) => {
    const path = `modules[${index}]`, item = object(entry, path);
    fields(item, ['id', 'plugin', 'contextId', 'label', 'config', 'assets', 'params'], path);
    const plugin = object(item.plugin, `${path}.plugin`);
    fields(plugin, ['id', 'version'], `${path}.plugin`);
    const label = optionalText(item, 'label', path);
    const config = object(item.config ?? {}, `${path}.config`) as ProjectJsonObject;
    let roles: Record<string, string> | undefined, params: Record<string, number> | undefined;
    if (item.assets !== undefined) {
      roles = {};
      for (const [role, value] of Object.entries(object(item.assets, `${path}.assets`))) roles[text(role, `${path}.asset role`)] = text(value, `${path}.assets.${role}`);
    }
    if (item.params !== undefined) {
      params = {};
      for (const [id, value] of Object.entries(object(item.params, `${path}.params`))) params[text(id, `${path}.parameter ID`)] = number(value, `${path}.params.${id}`);
    }
    return {id: text(item.id, `${path}.id`), contextId: text(item.contextId, `${path}.contextId`),
      plugin: {id: text(plugin.id, `${path}.plugin.id`), version: text(plugin.version, `${path}.plugin.version`)}, config,
      ...(label ? {label} : {}), ...(roles ? {assets: roles} : {}), ...(params ? {params} : {})};
  });
  const connections: ProjectConnectionRecord[] = list(data.connections, 'connections').map((entry, index) => {
    const path = `connections[${index}]`, item = object(entry, path);
    fields(item, ['id', 'kind', 'from', 'to', 'mode'], path);
    const kind = enumeration(item.kind, ['audio', 'control', 'note', 'transport', 'source', 'message'], `${path}.kind`);
    const mode = item.mode === undefined ? undefined : enumeration(item.mode, ['replace', 'send', 'tap'], `${path}.mode`);
    if (kind !== 'audio' && mode !== undefined) throw new TypeError('Only audio connections have routing modes.');
    return {id: text(item.id, `${path}.id`), kind, from: endpoint(item.from, `${path}.from`), to: endpoint(item.to, `${path}.to`), ...(mode ? {mode} : {})};
  });
  const modulations: ProjectModulationRecord[] = list(data.modulations, 'modulations').map((entry, index) => {
    const path = `modulations[${index}]`, item = object(entry, path);
    fields(item, ['id', 'source', 'target', 'depth', 'polarity'], path);
    const polarity = item.polarity === undefined ? undefined : enumeration(item.polarity, ['bipolar', 'unipolar'], `${path}.polarity`);
    return {id: text(item.id, `${path}.id`), source: endpoint(item.source, `${path}.source`), target: parameter(item.target, `${path}.target`), depth: number(item.depth, `${path}.depth`), ...(polarity ? {polarity} : {})};
  });
  const macros: ProjectMacroRecord[] = list(data.macros, 'macros').map((entry, index) => {
    const path = `macros[${index}]`, item = object(entry, path);
    fields(item, ['id', 'label', 'value', 'targets'], path);
    const label = optionalText(item, 'label', path);
    const targets = list(item.targets, `${path}.targets`).map((target, targetIndex) => {
      const place = `${path}.targets[${targetIndex}]`, targetData = object(target, place);
      fields(targetData, ['moduleId', 'param', 'min', 'max'], place);
      return {...parameter({moduleId: targetData.moduleId, param: targetData.param}, place), min: number(targetData.min, `${place}.min`), max: number(targetData.max, `${place}.max`)};
    });
    return {id: text(item.id, `${path}.id`), value: number(item.value, `${path}.value`, 0, 1), targets, ...(label ? {label} : {})};
  });
  const automation: ProjectAutomationRecord[] = list(data.automation, 'automation').map((entry, index) => {
    const path = `automation[${index}]`, item = object(entry, path);
    fields(item, ['id', 'target', 'points', 'loop', 'enabled', 'initialValue'], path);
    if (item.enabled !== undefined && typeof item.enabled !== 'boolean') throw new TypeError(`${path}.enabled must be boolean.`);
    let previous = -Infinity;
    const points = list(item.points, `${path}.points`).map((point, pointIndex) => {
      const place = `${path}.points[${pointIndex}]`, event = object(point, place);
      fields(event, ['type', 'value', 'timeSeconds'], place);
      const type = enumeration(event.type, ['set', 'linear', 'exponential'], `${place}.type`);
      const timeSeconds = number(event.timeSeconds, `${place}.timeSeconds`, 0), value = number(event.value, `${place}.value`);
      if (timeSeconds < previous) throw new TypeError('Automation points must be ordered by time.');
      if (type === 'exponential' && value <= 0) throw new TypeError('Exponential automation requires positive values.');
      previous = timeSeconds;
      return {type, value, timeSeconds};
    });
    const loop = item.loop === undefined ? undefined : enumeration(item.loop, ['repeat', 'once'], `${path}.loop`);
    return {id: text(item.id, `${path}.id`), target: parameter(item.target, `${path}.target`), points, ...(loop ? {loop} : {}), ...(item.enabled !== undefined ? {enabled: item.enabled as boolean} : {}), ...(item.initialValue !== undefined ? {initialValue: number(item.initialValue, `${path}.initialValue`)} : {})};
  });
  const project: ModuleProject = {schema: 'webmusic.module-project', version: 1, id: text(data.id, 'project.id'), contexts, modules, assets, connections, modulations, macros, automation, session: session(data.session), layout: layout(data.layout)};
  const mapped = mappings(data.mappings);
  if (mapped) (project as {mappings?: ProjectMappingRecord[]}).mappings = mapped;
  const bound = bindings(data.bindings);
  if (bound) (project as {bindings?: ProjectBindingRecord[]}).bindings = bound;
  return joinModuleProject(project);
}
/**
 * One project of the parts of read ones: what is left to check is what they
 * say of each other. Whether it is not too large is known when it is exported.
 */
export function joinModuleProject(project: ModuleProject): ModuleProject {
  validateReferences(project);
  return sealed(project);
}

function validateReferences(project: ModuleProject): void {
  const contexts = unique(project.contexts, 'contexts'), modules = unique(project.modules, 'modules'), assets = unique(project.assets, 'assets');
  for (const [name, entries] of [['connections', project.connections], ['modulations', project.modulations], ['macros', project.macros], ['automation', project.automation]] as const) unique<{readonly id: string}>(entries, name);
  if (project.contexts.filter(context => !context.parentId).length !== 1) throw new TypeError('A project requires exactly one root context.');
  for (const context of project.contexts) {
    const visited = new Set<string>();
    let current: ProjectContextRecord | undefined = context;
    while (current) {
      if (visited.has(current.id)) throw new TypeError('Project context topology contains a cycle.');
      visited.add(current.id);
      if (visited.size > 128) throw new RangeError('Project context nesting exceeds 128 scopes.');
      if (current.parentId && !contexts.has(current.parentId)) throw new TypeError(`Missing parent context ${current.parentId}.`);
      current = current.parentId ? contexts.get(current.parentId) : undefined;
    }
    if (context.ownerModuleId) {
      const owner = modules.get(context.ownerModuleId);
      if (!context.parentId || !owner || owner.contextId !== context.parentId) throw new TypeError('A context owner must belong to its direct parent context.');
    }
  }
  const requireModule = (id: string): void => { if (!modules.has(id)) throw new TypeError(`Project references missing module ${id}.`); };
  for (const module of project.modules) {
    if (!contexts.has(module.contextId)) throw new TypeError(`Module ${module.id} references missing context ${module.contextId}.`);
    for (const id of Object.values(module.assets ?? {})) if (!assets.has(id)) throw new TypeError(`Module ${module.id} references missing asset ${id}.`);
  }
  const routes = new Map<string, Set<string>>();
  const replacements = new Set<string>();
  for (const connection of project.connections) {
    requireModule(connection.from.moduleId); requireModule(connection.to.moduleId);
    if (connection.kind === 'audio') {
      const next = routes.get(connection.from.moduleId) ?? new Set<string>();
      next.add(connection.to.moduleId); routes.set(connection.from.moduleId, next);
      if ((connection.mode ?? 'replace') === 'replace') {
        const key = JSON.stringify(connection.from);
        if (replacements.has(key)) throw new TypeError('An audio output can have only one replacement connection.');
        replacements.add(key);
      }
    }
  }
  const degrees = new Map<string, number>();
  for (const [source, targets] of routes) {
    if (!degrees.has(source)) degrees.set(source, 0);
    for (const target of targets) degrees.set(target, (degrees.get(target) ?? 0) + 1);
  }
  const ready = [...degrees.keys()].filter(id => degrees.get(id) === 0);
  let consumed = 0;
  for (let index = 0; index < ready.length; index++) {
    const id = ready[index]!; consumed++;
    for (const target of routes.get(id) ?? []) {
      const remaining = degrees.get(target)! - 1;
      degrees.set(target, remaining);
      if (remaining === 0) ready.push(target);
    }
  }
  if (consumed !== degrees.size) throw new TypeError('Project audio connections contain a feedback cycle.');
  for (const modulation of project.modulations) { requireModule(modulation.source.moduleId); requireModule(modulation.target.moduleId); }
  for (const macro of project.macros) {
    const targets = new Set<string>();
    for (const target of macro.targets) {
      requireModule(target.moduleId);
      const key = JSON.stringify([target.moduleId, target.param]);
      if (targets.has(key)) throw new TypeError('A macro cannot map one target twice.');
      targets.add(key);
    }
  }
  const automated = new Set<string>();
  for (const automation of project.automation) {
    requireModule(automation.target.moduleId);
    const key = JSON.stringify(automation.target);
    if (automated.has(key)) throw new TypeError('A parameter can have only one project automation track.');
    automated.add(key);
  }
  for (const position of project.layout.modules) requireModule(position.moduleId);
  for (const position of project.layout.presentation ?? []) requireModule(position.moduleId);
  for (const comment of project.layout.comments ?? []) if (!contexts.has(comment.contextId)) throw new TypeError(`Comment ${comment.id} references missing context ${comment.contextId}.`);
  for (const group of project.layout.groups ?? []) for (const moduleId of group.moduleIds) requireModule(moduleId);
  for (const mapping of project.mappings ?? []) requireModule(mapping.target.moduleId);
  // A binding names live modules at both ends: one whose source or target is gone goes with it.
  for (const binding of project.bindings ?? []) {
    requireModule(binding.target.moduleId);
    for (const input of binding.source.kind === 'expression' ? binding.source.inputs : [binding.source]) {
      if (input.kind === 'parameter' || input.kind === 'message') requireModule(input.moduleId);
    }
  }
}

/** Canonical validated data only; no runtime objects are visited or serialized. */
export function serializeModuleProject(project: unknown, space?: number): string {
  const text = JSON.stringify(parseModuleProject(project), null, space);
  // Escaping and indentation can exceed the input text budget even when the
  // structured values fit. Never return a save file this parser cannot reopen.
  if (text.length > MAX_BYTES) throw new RangeError('Project JSON text exceeds size limit.');
  return text;
}
