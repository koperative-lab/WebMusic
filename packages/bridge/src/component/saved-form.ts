// Files of the form before this one (DEC-081, DEC-112, DEC-159, DEC-165 to DEC-169).
//
// `COMPONENT_PLUGIN_VERSION` is the version of the form a component's boxes are
// saved in, not of a release. `0.4.0` saved them at 1.0.0. Since then two boxes
// took the identifier of their new tag, some defaults moved, four displays of
// the meter went to other components, and the analysers were drawn anew: one
// frame without controls, so less high, its colours in roles named after the
// tag. `readComponentProject` is the one place that knows any of this. As it
// reads a file of the former form it writes down what `0.4.0` did unasked and
// says in today's words what the file says in the former ones, so the boxes look
// and play as they did, and everything after it knows a single form.
//
// The builds between `0.4.0` and this form wrote 1.0.0 as well, over boxes that
// were today's already. Theirs keep every setting and only say the version they
// are of (`ofFormerForm` tells them apart).
//
// The former words stay in the file, where nothing reads them: a box's settings
// are its author's, and some have no word today.
//
// Pure data, as a project is: no DOM is touched and no Element module is reached.

import {BufferModule} from '@webmusic/audio/play/headless';
import {parseModuleProject, type ModuleProject, type ProjectJsonObject, type ProjectModuleRecord} from '@webmusic/kernel/module';
import {contentsByLevel, controlKindOf, controlSize, levelOf} from './contents';
import {CLIP_PLUGIN, COMPONENT_PLUGIN_VERSION, componentManifestOf, findComponentManifest, type ComponentManifest} from './manifest';
import {entries} from './settings';
import {componentTheme, ownStyle, styleSettings} from './theme';

/** The version `0.4.0` saved every official component at. */
const FORMER_VERSION = '1.0.0';
/** The identifiers it saved two boxes under, after the tags they had (DEC-169), each with the box's name. */
const FORMER_PLUGINS: ReadonlyMap<string, string> = new Map([['webmusic.component.audio-clip-view', 'clip'], ['webmusic.component.audio-live-view', 'live']]);

/** The box a record of the former version is, if it is an official component's. */
function formerManifest({plugin}: ProjectModuleRecord): ComponentManifest | undefined {
  if (plugin.version !== FORMER_VERSION) return undefined;
  const name = FORMER_PLUGINS.get(plugin.id);
  return name === undefined ? componentManifestOf(plugin.id) : findComponentManifest(name);
}

/**
 * The identifiers and versions `0.4.0` saved a component's module under. A
 * runtime that knows them restores a file nothing has read first, so a host
 * with a runtime of its own keeps every box of it.
 */
export function formerPlugins(manifest: ComponentManifest): readonly {readonly id: string; readonly version: string}[] {
  const former = [...FORMER_PLUGINS].filter(([, name]) => name === manifest.name).map(([id]) => id);
  return [manifest.plugin, ...former].map(id => ({id, version: FORMER_VERSION}));
}

/** The components that came after `0.4.0`, and the module types that did. */
const SINCE: ReadonlySet<string> = new Set(['pads', 'chordpad', 'lanes', 'clip', 'played', 'live', 'mic', 'metronome', 'audio-panel', 'arrange']);
const TYPES_SINCE = /^webmusic\.(?:analyze|arrangement|canvas|curve|judge|key|latency|modulation-(?:depth|edit|matrix)|parameter(?:-(?:control|envelope|pad|wavetable))?|plot|processor|quantize|session-control|span|text-field)$/;

/** Whether a project has official components at today's version: beside boxes of the former one, they are of another component than those. */
const holdsToday = ({modules}: ModuleProject): boolean => modules.some(({plugin}) => plugin.version === COMPONENT_PLUGIN_VERSION && componentManifestOf(plugin.id) !== undefined);

/**
 * Whether the boxes of a file at the former version are of the former form;
 * `undefined` when it has none. The builds between `0.4.0` and this form wrote
 * that version too, over boxes of this form, so what a file holds tells.
 *
 * Its boxes tell first. None had a parameter in `0.4.0`, and the seven kinds
 * that have some got them before anything else changed and always save them.
 * Where no box tells, one thing does that `0.4.0` could not have saved: it
 * refused a file that holds a style rule, a binding or a change of tempo, and
 * had no such module and no such page. It says less than a box, since an author
 * may have added it by hand to a file of `0.4.0`; and nothing beside boxes of
 * today's version, which are the component's that a file of `0.4.0` was placed in.
 */
function ofFormerForm(project: ModuleProject): boolean | undefined {
  const {modules, bindings, session: {tempo}, layout} = project;
  const kinds = modules.flatMap(record => {
    const manifest = formerManifest(record);
    if (!manifest) return [];
    if (FORMER_PLUGINS.has(record.plugin.id)) return ['silent'];
    return [Object.keys(record.params ?? {}).length || SINCE.has(manifest.name) ? 'today' : manifest.params?.length ? 'former' : 'silent'];
  });
  if (!kinds.length) return undefined;
  if (kinds.includes('today')) return false;
  if (kinds.includes('former') || holdsToday(project)) return true;
  return !(bindings || layout.stage || layout.rules || layout.skins || layout.fonts || layout.decorations || layout.page?.version === 2
    || tempo?.anchor || tempo?.changes || tempo?.follows || modules.some(({plugin}) => TYPES_SINCE.test(plugin.id)));
}

// --- style variables -------------------------------------------------------------------

type Style = Readonly<Record<string, string>>;
/** Style variables by today's name, each with the names `0.4.0` read in its place: the first one set wins. */
type Names = Readonly<Record<string, readonly string[]>>;

const SIDES = ['background', 'border', 'padding', 'radius'];
/** The names today's frames read right after their own, as `0.4.0` did: while one of them decides, there is nothing to say. */
const SHARED: ReadonlySet<string> = new Set(SIDES.map(side => `--wm-component-${side}`));

/** `names` as variables: each role under `prefix`, each former name with the `--wm-` it was written with. */
const variables = (prefix: string, names: Names): Names => Object.fromEntries(Object.entries(names).map(([role, former]) => [`--wm-${prefix}-${role}`, former.map(name => `--wm-${name}`)]));
/** A frame: the box's own names, every component's, then the older ones its family shared. */
const frame = (own: readonly string[], shared: readonly string[] = []): Names => Object.fromEntries(SIDES.map(side => [side, [...own, 'component', ...shared].map(name => `${name}-${side}`)]));
/**
 * An audio analyser. It drew in a plot inside its frame, on a ground of the
 * plot's own, and the frame is that plot now: what its frame was called, and
 * the plot's ground where nothing named the frame's. Its marks were drawn in
 * the ink of its text unless they had a name.
 */
const analyser = (tag: string, marks: readonly string[], muted: readonly string[], line: string): Names => {
  const sides = frame([`${tag}-surface`, 'analysis-surface'], ['analysis']);
  return {...sides, background: [...sides.background!, 'surface-muted'], foreground: [...marks, `${tag}-surface-foreground`, 'analysis-foreground', 'component-foreground'], muted, line: [line, 'control-border']};
};
/** One whose plot had a name for its ground, and for the ink of its line. */
const plotted = (tag: string, own: string): Names => {
  const names = analyser(tag, [], [`${own}-muted`], `${own}-border`);
  return {...names, background: [`${own}-plot-background`, ...names.background!], foreground: [...names.foreground!, `${own}-foreground`]};
};

const METER: Names = {
  ...frame(['audio-meter-surface', 'meter-surface']), background: ['audio-meter-surface-background', 'meter-surface-background', 'component-background', 'meter-background'],
  foreground: ['meter-fill', 'accent'], muted: ['meter-muted'], line: ['meter-track', 'surface-muted'], raised: ['meter-track'], warning: ['meter-warning'], danger: ['meter-peak'], height: ['meter-height'], 'min-height': ['meter-min-height'],
};
const SCORE_ANALYSIS: Names = {
  ...frame(['workbench-surface'], ['harmony', 'analysis']), radius: ['workbench-surface-radius', 'component-radius'],
  foreground: ['harmony-foreground', 'analysis-foreground'], muted: ['harmony-muted', 'analysis-muted'], line: ['harmony-rule', 'analysis-rule', 'control-border'],
  active: ['harmony-accent', 'analysis-accent'], playhead: ['harmony-flow-now', 'harmony-accent', 'analysis-accent', 'accent'],
  raised: ['harmony-track', 'analysis-track'], warning: ['harmony-warning'], danger: ['harmony-danger', 'analysis-error', 'error'],
};
/** The live view draws in the ink of its surface: what `names` say of a frame and its foreground, in its words. */
const surface = (names: (side: string) => readonly string[]): Names => Object.fromEntries([...SIDES, 'foreground'].map(side => [`surface-${side}`, names(side)]));
/** What each box's variables were called, by the box's name; today's are named after its tag. */
const NAMES: Readonly<Record<string, Names>> = {
  meter: METER,
  scope: plotted('audio-oscilloscope', 'oscilloscope'),
  spectrum: plotted('audio-spectrum-analyzer', 'spectrum'),
  level: analyser('audio-level-analyzer', ['level-analyzer-peak'], ['level-analyzer-rms', 'level-analyzer-threshold', 'muted'], 'level-analyzer-border'),
  transients: analyser('audio-transient-analyzer', ['transient-analyzer-hit'], ['transient-analyzer-strength', 'transient-analyzer-threshold', 'muted'], 'transient-analyzer-border'),
  chords: SCORE_ANALYSIS, intervals: SCORE_ANALYSIS, rhythm: SCORE_ANALYSIS, degrees: SCORE_ANALYSIS,
  live: surface(side => [`audio-live-view-surface-${side}`]),
};

/** The colours of the score analyses where no name had one, for a `scheme` that made them light or dark on any page; their frame follows the page now. */
const SCHEMES: ReadonlyMap<string | undefined, Style> = new Map([['light', ['#fff', '#111', '#777', '#d8d8d8', '#f3f3f3']], ['dark', ['#111', '#eee', '#aaa', '#333', '#1c1c1c']]].map(([scheme, [ground, ink, quiet, line, raised]]) => [scheme as string, {
  background: `var(--wm-surface, ${ground})`, border: `var(--wm-line-width, 1px) solid var(--wm-border, ${line})`, foreground: `var(--wm-foreground, ${ink})`, muted: `var(--wm-foreground-muted, ${quiet})`,
  line: `var(--wm-border, ${line})`, active: `var(--wm-accent, var(--wm-foreground, ${ink}))`, raised: `var(--wm-surface-muted, ${raised})`,
}]));

// --- one box ---------------------------------------------------------------------------

/** What a box of the former form is now. */
interface Box {
  /** Its record in today's words, but for its style. */
  readonly record: ProjectModuleRecord;
  /** Its variables' former names, and what `0.4.0` gave a variable no name had a word for. */
  readonly names: Names;
  readonly unset?: Style;
  /** True when other boxes had those names too: what a theme says under them is then said again in this box, not in the theme. */
  readonly alone?: boolean;
  /** How large `0.4.0` drew it where its place says nothing, for one that draws itself at another height now. */
  readonly size?: Height & {readonly width: number};
}

/** Reads a style variable as a box had it: its own, or its theme's. */
type Value = (name: string) => string | undefined;

/** The settings a box saved, by the text its Element was given. */
const attributesOf = ({attributes}: ProjectJsonObject): Readonly<Record<string, string | undefined>> => Object.fromEntries(entries(attributes).filter((item): item is [string, string] => typeof item[1] === 'string'));
/** `config` with more settings. */
const withAttributes = (config: ProjectJsonObject, more: Style): ProjectJsonObject => ({...config, attributes: {...Object.fromEntries(entries(config.attributes)) as ProjectJsonObject, ...more}});

/** A length in pixels, where a value is one: a `rem` is a page's usual 16. */
function pixels(value: string | undefined): number | undefined {
  const found = /^(\d{1,5}(?:\.\d{1,5})?)(px|rem)?$/.exec(value ?? '');
  return found ? Number(found[1]) * (found[2] === 'rem' ? 16 : 1) : undefined;
}

/** How high `0.4.0` drew a box that draws itself at another height now. */
interface Height {
  readonly height: number;
  /** How low it may be cut where another box begins in that room; it is not cut without this. */
  readonly least?: number;
  /** How high it draws itself now, when that is more. It keeps that where there is room. */
  readonly now?: number;
}
/** What else decided a box's height: its variables, the audio analyser the component drew `last`, and whether something is connected to it. */
interface Around { readonly value: Value; readonly last: string | undefined; readonly fed: boolean }
/** An analysis is one drawing, which is still read at the height an audio analyser takes by itself now. */
const LEAST = 96;
/** An analyser's plot, 11rem or what a variable gave but 7rem at least, with the `rest` of the box round it. */
const plot = (rest: number, value: string | undefined): Height => ({height: rest + Math.max(112, pixels(value) ?? 176), least: LEAST});
/** An analysis of a score grew with what it found, which the file does not say. It has the height a whole piece gave it, or the one with nothing connected. */
const found = (roomy: number, compact: number) => ({config}: ProjectModuleRecord, {fed}: Around): Height => {
  const dense = attributesOf(config).density === 'compact';
  return {height: fed ? dense ? compact : roomy : dense ? 123 : 142, least: LEAST};
};
/** The dials of each effect in an equalizer's panel, and how many it has now. */
const DIALS: ReadonlyMap<string, readonly [former: number, now: number]> = new Map([
  ['gain', [1, 1]], ['panner', [1, 1]], ['filter', [2, 3]], ['delay', [3, 4]], ['reverb', [2, 2]], ['compressor', [2, 5]],
  ['limiter', [2, 2]], ['tremolo', [2, 2]], ['chorus', [3, 3]], ['distortion', [3, 3]], ['bitcrusher', [2, 2]],
]);
/** The rows that dials stand in, three to a row, an effect's side by side: `more` is what one with a fourth dial adds. */
const rows = (dials: readonly number[], row: number, more = 0): number => {
  let height = 0, free = 0;
  for (const count of dials) { if (count > free) { height += count > 3 ? row + more : row; free = 3; } free -= count; }
  return height;
};
/**
 * Those heights by the box's name. The analysers had controls and readings
 * round their drawing. The others have grown: a staff has more room round its
 * clefs, an entry of a playlist is a control high, some effects have more
 * dials.
 */
const HEIGHTS: Readonly<Record<string, (record: ProjectModuleRecord, around: Around) => Height | undefined>> = {
  // The style of an analyser drawn after it gave a scope's controls one more row.
  scope: (_, {value, last}) => plot(last === 'scope' ? 117 : 149, value('--wm-oscilloscope-height')),
  spectrum: (_, {value}) => plot(85, value('--wm-spectrum-height')), level: () => ({height: 259, least: LEAST}), transients: () => ({height: 225, least: LEAST}),
  chords: found(185, 157), intervals: found(210, 178), rhythm: found(283, 227),
  // A scale with a tonic had its name above it. It grew while it played, by a row for each degree it heard.
  degrees: (record, around) => (record.config.tonic ? found(162, 142) : found(142, 123))(record, around),
  pitch: ({config}) => config.type === 'staff' ? {height: 146, now: 197} : undefined,
  playlist: ({assets}) => { const entries = Object.keys(assets ?? {}).length; return entries ? {height: Math.round(2 + 28.8 * entries), now: 2 + 32 * entries} : undefined; },
  eq: ({config}) => {
    const sections = (attributesOf(config).sections ?? 'effects,eq').split(',').map(name => name.trim()), equalizer = sections.includes('eq');
    const dials = String(config.effects ?? '').split(',').flatMap(name => { const known = DIALS.get(name.trim()); return known ? [known] : []; });
    if (!dials.length || !sections.includes('effects')) return undefined;
    const height = rows(dials.map(([former]) => former), 109) + (equalizer ? 221 : 12), now = rows(dials.map(([, today]) => today), 110, 88) + (equalizer ? 192 : 11);
    return now > height ? {height, now} : undefined;
  },
};
/** The components that draw nothing where they stand: an insert's controls are its player's panel. */
const INSERTS: ReadonlySet<string | undefined> = new Set(['effect', 'audio-effect']);
/** The audio analysers of `0.4.0`, whose styles met on the page. */
const ANALYSERS: ReadonlySet<string | undefined> = new Set(['scope', 'spectrum', 'level', 'transients']);
/** The displays of the former meter that are another box's now, or have another shape: how wide each was for its height. */
const METER_SHAPES: ReadonlyMap<string | undefined, number> = new Map([['waveform', 4], ['oscilloscope', 4], ['spectrum', 2.6], ['spectrogram', 2.6], ['stereometer', 1.6]]);

/** A record of the former form as the box it is now, with what `0.4.0` did unasked written down. */
function boxOf(record: ProjectModuleRecord, manifest: ComponentManifest, around: Around): Box {
  const {config} = record, {value} = around, attributes = attributesOf(config), prefix = `--wm-${manifest.tag}-`;
  const as = (today: ComponentManifest, written: ProjectJsonObject): ProjectModuleRecord => ({...record, plugin: {id: today.plugin, version: COMPONENT_PLUGIN_VERSION}, config: written});
  const names = variables(manifest.tag, NAMES[manifest.name] ?? {});
  switch (manifest.name) {
    // The keyboard ended on the C above its two octaves.
    case 'keys': return {record: as(manifest, typeof config.high === 'number' ? config : {...config, high: 72}), names};
    // Both are a score player, which showed a clock only when told to, in a word it knew (DEC-159). A `playbar` is told to unless the file says otherwise.
    case 'player': case 'playbar': {
      const clock = attributes['time-control'] ?? manifest.attributes?.['time-control'];
      return {record: as(manifest, clock === 'full' || clock === 'simple' ? config : withAttributes(config, {'time-control': 'off'})), names};
    }
    // The scrim of a sheet's cards is that of any control's (DEC-135).
    case 'sheet': return {record: as(manifest, config), names: {'--wm-control-scrim': ['--wm-score-sheet-scrim']}, alone: true};
    case 'meter': break;
    default: {
      const height = HEIGHTS[manifest.name]?.(record, around);
      const chosen = NAMES[manifest.name] === SCORE_ANALYSIS ? SCHEMES.get(attributes.scheme) : undefined;
      return {record: as(manifest, config), names, ...(chosen ? {unset: Object.fromEntries(Object.entries(chosen).map(([role, colour]) => [prefix + role, colour]))} : {}),
        ...(height ? {size: {width: manifest.width, ...height}} : {})};
    }
  }
  // A meter. Without a type it knew it was the dial, or the spectrum its `mode` named before there were types.
  const type = METER_SHAPES.has(attributes.type) || attributes.type === 'vu' || attributes.type === 'loudness' ? attributes.type : attributes.mode === 'spectrum' ? 'spectrum' : 'vu';
  // Whatever height it was given, it was 3rem high at least.
  const least = pixels(value('--wm-audio-meter-min-height') ?? value('--wm-meter-min-height')) ?? 48;
  const kept = (pixels(attributes.height) ?? least) < least ? withAttributes(config, {height: String(least)}) : config;
  const shape = METER_SHAPES.get(type);
  if (shape === undefined) return {record: as(manifest, kept), names};
  const given = value('--wm-audio-meter-height') ?? value('--wm-meter-height') ?? attributes.height;
  // It was as high as its shape asks at the width it had, which its `width` could make less than its box's.
  const across = Math.min(manifest.width, pixels(attributes.width) ?? manifest.width);
  const height = given === undefined ? Math.min(attributes.size === 'sm' ? 72 : 144, Math.round(across / shape)) : pixels(given);
  const size = height === undefined ? {} : {size: {width: manifest.width, height: Math.max(least, height)}};
  if (type === 'stereometer') return {record: as(manifest, kept), names, ...size};
  if (type === 'spectrum' && Number(attributes.bars) >= 1) return {record: as(manifest, withAttributes(kept, {type: 'rta'})), names, ...size};
  /** One of the displays that are boxes of their own now (DEC-165, DEC-167), called by that box's name if it was called `meter`. */
  const moved = (name: string, words: string, written: ProjectJsonObject, roles = METER): Box => {
    const today = findComponentManifest(name)!;
    return {record: {...as(today, written), ...(record.label === manifest.name ? {label: words} : {})}, names: variables(today.tag, roles), alone: true, ...size};
  };
  if (type === 'spectrum') return moved('spectrum', 'spectrum', config);
  if (type === 'oscilloscope') {
    const timebaseMs = Math.min(40, Math.max(1, Number(attributes['timebase-ms']) || 20));
    return moved('scope', `scope ${timebaseMs}`, {...(attributes.trigger === 'off' ? withAttributes(config, {'trigger-edge': 'off'}) : config), timebaseMs});
  }
  // A meter kept four seconds, and drew them in one ink unless its theme was `color`.
  return moved('live', `live ${type}`, {...withAttributes(config, {
    'window-seconds': attributes['window-seconds'] ?? '4', ...(type === 'spectrogram' && attributes.theme !== 'color' ? {'color-map': 'gray'} : {}),
  }), type: type!}, surface(side => METER[side]!));
}

/** The style a box says today, beside what it said: `theme` is its component's, and `themed` what that says today. */
function styleOf({record, names, unset, alone}: Box, theme: Style, themed: Style): Style {
  const own = styleSettings(record.config.style), out: Record<string, string> = {};
  for (const [token, former] of Object.entries(names)) {
    if (token in own) continue;
    // The first name with a word decides; a word of the theme's is said there, for every box of the kind.
    const name = former.find(item => item in own || item in theme);
    const value = name === undefined ? unset?.[token] : name in own ? own[name] : alone ? `var(${name})` : undefined;
    const nearer = token in theme || token in themed;
    if (value !== undefined && (nearer || !SHARED.has(name!))) out[token] = value;
    // What the theme now says for the boxes that always had this display is not this one's.
    else if (alone && token in themed) out[token] = 'initial';
  }
  return out;
}

// --- a project -------------------------------------------------------------------------

/**
 * Read a component's project from untrusted data, as `parseModuleProject`
 * does, whatever release saved it: a file of `0.4.0` comes back as this
 * release saves it, its boxes with the look, the sound and the values they
 * had. A project of this form is returned as it was parsed, so reading one
 * again changes nothing. `mountComponent`, `defineComponentElement`,
 * `mountApp` and the exporters read what they are given with it; a host that
 * restores a project into a runtime of its own reads it with this first.
 */
export function readComponentProject(input: unknown): ModuleProject { return readSaved(input).project; }

/**
 * What `readComponentProject` does, for one that reads a component again while
 * it is shown: `former` is what the first reading took its boxes for, so the
 * same file is not another one once a rule is added to it.
 */
export function readSaved(input: unknown, former?: boolean): {readonly project: ModuleProject; readonly former: boolean | undefined} {
  const parsed = parseModuleProject(input), form = former ?? ofFormerForm(parsed), project = withClips(parsed);
  return {project: form === undefined ? project : inThisForm(project, form, holdsToday(parsed)), former: form};
}

/** `project` with its boxes at the former version in this form: `translated`, or only said to be of it. In a `mixed` one the theme is of today's boxes. */
function inThisForm(project: ModuleProject, translated: boolean, mixed: boolean): ModuleProject {
  const theme = componentTheme(project), {layout} = project;
  const former = new Map(project.modules.flatMap(record => {
    const manifest = formerManifest(record);
    // A box under an identifier it no longer has was saved by `0.4.0`, whatever became of the others.
    return manifest && (translated || FORMER_PLUGINS.has(record.plugin.id)) ? [[record.id, manifest] as const] : [];
  }));
  const last = (layout.presentation ?? layout.modules).map(item => former.get(item.moduleId)?.name).filter(name => ANALYSERS.has(name)).pop();
  const fed = new Set(project.connections.map(({to}) => to.moduleId));
  const boxes = new Map(project.modules.flatMap(record => {
    const manifest = former.get(record.id), own = ownStyle(record.config);
    return manifest ? [[record.id, boxOf(record, manifest, {value: name => own[name] ?? theme[name], last, fed: fed.has(record.id)})] as const] : [];
  }));
  // What the theme said to every box of a kind it says to them all today, one that sets its own style aside among them.
  // It says it by the former name, so a colour of the whole component's stays that colour when the component's changes.
  let themed: Record<string, string> = {};
  for (const {names, alone} of boxes.values()) for (const [token, former] of alone ? [] : Object.entries(names)) {
    const name = former.find(item => item in theme);
    if (name !== undefined && !SHARED.has(name) && !(token in theme)) themed[token] = `var(${name})`;
  }
  // A theme holds 256 variables: where these would be more, each box says them for itself, and so it does beside boxes
  // of today's, which the theme would say them to as well.
  const full = mixed || Object.keys({...layout.style, ...themed}).length > 256;
  if (full) themed = {};
  const modules = project.modules.map(record => {
    const box = boxes.get(record.id);
    if (!box) return formerManifest(record) ? {...record, plugin: {...record.plugin, version: COMPONENT_PLUGIN_VERSION}} : record;
    const {config} = box.record, style = styleOf(full ? {...box, alone: true} : box, theme, themed);
    return Object.keys(style).length ? {...box.record, config: {...config, style: {...Object.fromEntries(entries(config.style)) as ProjectJsonObject, ...style}}} : box.record;
  });
  const records = new Map(modules.map(record => [record.id, record])), level = levelOf(project), contents = contentsByLevel({...project, modules}), widths = new Map<string, number>();
  /** How wide `0.4.0` drew a box: as wide as its place says if that says a height too, else as it draws itself. One that shows nothing counts by its left edge. */
  const across = ({width, height}: {readonly width?: number; readonly height?: number}, record: ProjectModuleRecord): number => {
    if (width !== undefined && height !== undefined) return width;
    const known = widths.get(record.id);
    if (known !== undefined) return known;
    const component = former.get(record.id) ?? componentManifestOf(record.plugin.id), control = controlKindOf(record);
    // A nested component that shows what it holds is as wide as that.
    const held = record.config.embed === true ? contents.get(record.id) ?? [] : [], left = held.reduce((least, {x}) => Math.min(least, x), Infinity);
    const natural = component ? component.width : control ? controlSize(control, record.config).width : held.reduce((most, item) => Math.max(most, item.x - left + across(item, item.record)), 1);
    widths.set(record.id, natural);
    return natural;
  };
  /**
   * The room under a box of the nested component `shell` to what begins beneath that on the levels outside: it grows
   * with what it holds, unless its own place says how large it is.
   */
  const outside = (shell: string | undefined, left: number, right: number, top: number): number => {
    const record = shell === undefined ? undefined : records.get(shell);
    if (!record) return Infinity;
    const around = level(record.contextId), beside = contents.get(around) ?? [], place = beside.find(item => item.record.id === shell);
    if (!place || (place.width !== undefined && place.height !== undefined)) return Infinity;
    const held = contents.get(shell) ?? [], x = place.x - held.reduce((least, item) => Math.min(least, item.x), Infinity), y = place.y - held.reduce((least, item) => Math.min(least, item.y), Infinity);
    const next = beside.reduce((least, item) => item.y > top + y && item.x < right + x && item.x + across(item, item.record) > left + x ? Math.min(least, item.y) : least, Infinity);
    return Math.min(next - top - y, outside(around, left + x, right + x, top + y));
  };
  /**
   * `items` with the size a box was drawn at where it says none. Where one of those `beside` it begins beneath it in
   * that room, an analysis is as high as the room, so that it covers nothing. One that draws itself higher now keeps
   * that if nothing begins in what it takes; a nested component is as large as what it holds, so in one it is as it was.
   */
  const sized = (items: ModuleProject['layout']['modules'], beside = items) => {
    const placed = beside.map(item => {
      const record = records.get(item.moduleId)!;
      return {shell: level(record.contextId), top: item.y, left: item.x, right: item.x + across(item, record)};
    }).sort((one, other) => one.top - other.top);
    return items.map(item => {
      const size = boxes.get(item.moduleId)?.size;
      if (!size || (item.width !== undefined && item.height !== undefined)) return item;
      const {width, height, least = height, now} = size, shell = level(records.get(item.moduleId)!.contextId);
      // What a place may say.
      if (!(height >= 1 && height <= 1e5)) return item;
      const next = placed.find(other => other.top > item.y && other.shell === shell && other.left < item.x + width && other.right > item.x);
      const room = Math.min(next ? next.top - item.y : Infinity, outside(shell, item.x, item.x + width, item.y));
      return now !== undefined && room >= now && shell === undefined ? item : {...item, width, height: Math.min(height, Math.max(room, least))};
    });
  };
  // On its author's canvas every object has a box, and in a presentation only what draws something.
  const drawn = new Set([...contents.values()].flat().flatMap(({record: {id, plugin}}) => INSERTS.has(componentManifestOf(plugin.id)?.name) ? [] : [id])), {presentation} = layout;
  const today = {...project, modules, layout: {...layout, modules: sized(layout.modules), ...(presentation ? {presentation: sized(presentation, presentation.filter(({moduleId}) => drawn.has(moduleId)))} : {}),
    ...(Object.keys(themed).length ? {style: {...layout.style, ...themed}} : {})}};
  // A file as large as a project may be has no room for what is written down: it opens all the same, its boxes as today's draw themselves.
  try { return parseModuleProject(today); }
  catch (error) { if (translated) return inThisForm(project, false, mixed); throw error; }
}

/**
 * The name `readComponentProject` had in `0.4.0`, when it only moved a buffer's waveform out of its box.
 * @deprecated Use {@link readComponentProject}.
 */
export const migrateBufferViews = readComponentProject;

/**
 * A buffer's waveform moved out of its box (DEC-081). Before the split a
 * buffer placed in the presentation showed its samples; each such buffer
 * gets a `clip` bound to its name, beside it on the canvas and in its place
 * in the presentation. A project with no presented buffer is returned as it is.
 */
function withClips(project: ModuleProject): ModuleProject {
  const byId = new Map(project.modules.map(record => [record.id, record]));
  const presentation = project.layout.presentation ?? [];
  if (!presentation.some(item => byId.get(item.moduleId)?.plugin.id === BufferModule.type)) return project;
  const ids = new Set(project.modules.map(record => record.id));
  const positions = new Map(project.layout.modules.map(item => [item.moduleId, item]));
  const modules = [...project.modules];
  const layout = [...project.layout.modules];
  const clips = new Map<string, string>();
  for (const item of presentation) {
    const record = byId.get(item.moduleId);
    if (record?.plugin.id !== BufferModule.type || clips.has(record.id)) continue;
    const name = record.config.name;
    if (typeof name !== 'string' || !name) continue;
    let id = `${record.id}-clip`;
    while (ids.has(id)) id = `${id}_`;
    ids.add(id);
    clips.set(record.id, id);
    modules.push({id, contextId: record.contextId, plugin: {id: CLIP_PLUGIN, version: COMPONENT_PLUGIN_VERSION}, label: `clip ${name}`, config: {buffer: name}});
    const at = positions.get(record.id);
    layout.push({moduleId: id, x: at?.x ?? 0, y: (at?.y ?? 0) + (at?.height ?? 32) + 16});
  }
  return parseModuleProject({
    ...project,
    modules,
    layout: {
      ...project.layout,
      modules: layout,
      // A buffer that names nothing has no waveform to show: it leaves the presentation.
      presentation: presentation.flatMap(item => {
        if (byId.get(item.moduleId)?.plugin.id !== BufferModule.type) return [item];
        const clip = clips.get(item.moduleId);
        return clip ? [{...item, moduleId: clip}] : [];
      }),
    },
  });
}
