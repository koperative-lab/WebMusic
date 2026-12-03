// The skins of a component (DEC-101): for a control, the data its drawing is
// made of, in place of the drawing the UI Kit gives it. A theme keeps one
// for a kind of control in the project's `layout.skins`, where it draws
// every control of that kind; a box keeps its own in its module's config
// under `skin`, where it draws that box alone and wins over the theme's.
//
// A skin is a layered definition of the UI Kit (`createLayeredSkin`): a
// design size and layers, each an image, a film strip, a shape, an arc that
// grows with the value, or the value as text. The packages hold no skins: every picture is a project asset the
// author added, named by its ID.
//
// A project file may come from anyone, so nothing here trusts it. A skin is
// read by the kit's `normalizeLayeredSkin`, which keeps the well-formed
// layers within bounds; a paint or a font that would load something is taken
// off its layer; and a layer's asset is resolved only to an image the
// project declares. Anything else is left out without an error.
//
// Pure: plain data in, plain data out.

import {parseModuleProject, type ModuleProject, type ProjectJsonObject} from '@webmusic/kernel/module';
import {normalizeLayeredSkin, styleContract, type LayeredSkinDefinition, type SkinLayer, type StyleContract, type StylePart} from '@webmusic/ui';
import {CONTROL_KINDS} from './controls';
import {isStyleValue, styleSource} from './settings';

export {SKIN_LAYER_KINDS, type LayeredSkinDefinition, type SkinLayer, type SkinLayerKind} from '@webmusic/ui';

/** The UI Kit contract of a control kind; a module's `tab` control is the kit's tabs. */
const contractOf = (kind: string) => styleContract(kind === 'tab' ? 'tabs' : kind);

/** The kinds of control a skin may draw: those whose style contract names a skin kind. */
export const SKINNED_CONTROL_KINDS: readonly string[] = Object.freeze(CONTROL_KINDS.filter(kind => contractOf(kind)?.skin !== undefined));

/** The text a layer is painted or set with, each checked as a rule's value is. */
const PAINTS = ['fill', 'stroke', 'color', 'font'] as const;

/**
 * `value` as a skin that may be drawn: the kit's reading of it, with every
 * paint and font that would load something, end a declaration or outrank a
 * page taken off its layer. A fill left with neither a picture nor a colour
 * is left out. Undefined for what is no skin.
 */
export function styleSkin(value: unknown): LayeredSkinDefinition | undefined {
  const skin = normalizeLayeredSkin(value);
  if (!skin) return undefined;
  const layers: SkinLayer[] = [];
  for (const layer of skin.layers) {
    const kept: Record<string, unknown> = {...layer};
    for (const name of PAINTS) if (name in kept && !(isStyleValue(kept[name]) && !(kept[name] as string).includes('!'))) delete kept[name];
    if (layer.kind === 'fill' && kept.asset === undefined && kept.color === undefined) continue;
    layers.push(Object.freeze(kept) as unknown as SkinLayer);
  }
  return Object.freeze({width: skin.width, height: skin.height, layers: Object.freeze(layers)});
}

/** The asset IDs a skin's layers name, each once, in order. */
export function skinAssetIds(skin: LayeredSkinDefinition): readonly string[] {
  return [...new Set(skin.layers.flatMap(layer => 'asset' in layer && typeof layer.asset === 'string' ? [layer.asset] : []))];
}

// --- where skins are kept -------------------------------------------------------------

const records = (value: unknown): [string, unknown][] =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? Object.entries(value as Record<string, unknown>) : [];

/**
 * A theme's skins that may be drawn: the entries of the project's
 * `layout.skins` named for a control kind a skin may draw
 * ({@link SKINNED_CONTROL_KINDS}), each read by {@link styleSkin}.
 */
export function componentSkins(project: Pick<ModuleProject, 'layout'>): Readonly<Record<string, LayeredSkinDefinition>> {
  const out: Record<string, LayeredSkinDefinition> = {};
  for (const [kind, value] of records(project.layout.skins)) {
    const skin = SKINNED_CONTROL_KINDS.includes(kind) ? styleSkin(value) : undefined;
    if (skin) out[kind] = skin;
  }
  return out;
}

/** `project` with its theme's skin for a control kind written, or removed when `skin` is undefined; no skins drops the key. */
export function withComponentSkin(project: ModuleProject, kind: string, skin: unknown): ModuleProject {
  if (skin !== undefined && !SKINNED_CONTROL_KINDS.includes(kind)) throw new TypeError(`${kind} takes no skin: a skin draws ${SKINNED_CONTROL_KINDS.join(', ')}.`);
  const skins = Object.fromEntries(records(project.layout.skins).filter(([key]) => key !== kind)) as Record<string, ProjectJsonObject>;
  if (skin !== undefined) skins[kind] = skin as ProjectJsonObject;
  const {skins: _previous, ...layout} = project.layout;
  return parseModuleProject({...project, layout: Object.keys(skins).length ? {...layout, skins} : layout});
}

/** The skin a box's `config` keeps under `skin`, as it may be drawn; none while the box inherits its style (DEC-090). */
export function ownSkin(config: Readonly<Record<string, unknown>>): LayeredSkinDefinition | undefined {
  return styleSource(config) === 'inherit' ? undefined : styleSkin(config.skin);
}

/** `config` with its box's skin replaced; undefined drops the key, so a box without a skin has the config it had. */
export function withOwnSkin(config: ProjectJsonObject, skin: unknown): ProjectJsonObject {
  const {skin: _previous, ...rest} = config;
  return skin === undefined ? rest : {...rest, skin: skin as ProjectJsonObject};
}

/**
 * The skin a control of `kind` is drawn with: its box's own, else the
 * theme's for its kind, else none. A kind no skin draws has none.
 */
export function controlSkin(kind: string, config: Readonly<Record<string, unknown>>, theme: Readonly<Record<string, LayeredSkinDefinition>> = {}): LayeredSkinDefinition | undefined {
  return SKINNED_CONTROL_KINDS.includes(kind) ? ownSkin(config) ?? theme[kind] : undefined;
}

// --- a skin's parts -----------------------------------------------------------------------

/**
 * The style contract of skins: the kit's `skin-root` and `skin-layer`, and
 * for every named layer of `skins` its own part, `skin-layer-<name>`, in the
 * states of the root. A layer turned or moved by the value is driven in its
 * `transform`, and an arc in its `stroke-dasharray`. What a rule may name in a component drawn with these skins.
 */
export function skinStyleContract(skins: readonly LayeredSkinDefinition[] = []): StyleContract {
  const base = styleContract('skin')!;
  const states = base.states.map(state => state.name);
  const named = new Map<string, StylePart>();
  for (const skin of skins) for (const layer of skin.layers) {
    if (!layer.name) continue;
    // What the value writes on the layer's node, which a rule therefore cannot: where a moved layer is, how much of an arc is drawn.
    const driven = layer.kind === 'rotate' || layer.kind === 'slide' ? ['transform'] : layer.kind === 'arc' ? ['stroke-dasharray'] : undefined;
    const before = named.get(layer.name);
    // Layers of two skins may share a name: the part is driven where either is.
    if (before && (before.driven || !driven)) continue;
    named.set(layer.name, {
      name: `skin-layer-${layer.name}`, kind: before?.kind ?? (layer.kind === 'text' ? 'text' : 'shape'), role: `The skin layer named ${layer.name}`, states,
      ...(driven ? {driven} : {}),
    });
  }
  return Object.freeze({...base, parts: Object.freeze([...base.parts, ...named.values()])});
}
