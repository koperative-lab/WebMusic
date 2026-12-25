// Text and media placed in a component's presentation (DEC-102): a text, a
// picture — still or animated — or a video, beside the boxes that show its
// modules. A decoration plays nothing: it is no module, has no ports and no
// parameters, and is never placed in a graph. A project keeps them in
// `layout.decorations`, each where its author put it and as large as its
// author made it.
//
// A picture or a video is a project asset, named by its ID, as a skin's
// picture is; the packages ship none. A video is shown muted, looping and
// without controls: a component's sound comes from its graph alone.
//
// A project file may come from anyone, so nothing here trusts it. A
// decoration is read only with a well-formed ID, a known kind, a place and a
// size within bounds, and text or an asset's name; anything else is left out
// without an error. Its own rules are checked as a box's are, when they are
// compiled. Pure: plain data in, plain data out.

import {parseModuleProject, type ModuleProject, type ProjectJsonObject, type ProjectStyleRule} from '@webmusic/kernel/module';

/** What a decoration is. */
export type DecorationKind = 'text' | 'picture' | 'video';
/** What a decoration beside a component’s boxes can be. */
export const DECORATION_KINDS: readonly DecorationKind[] = Object.freeze(['text', 'picture', 'video']);

/** How a picture or a video fills its box: whole, covering it, or stretched to it. */
export type DecorationFit = 'contain' | 'cover' | 'fill';

/** One text, picture or video of a presentation, as it may be shown. */
export interface ComponentDecoration {
  /** Its name in the presentation: lowercase letters, digits and hyphens, and no other decoration's. */
  readonly id: string;
  readonly kind: DecorationKind;
  /** Where it is, in the presentation's coordinates. */
  readonly x: number;
  readonly y: number;
  /** How large it is, in CSS pixels. A decoration has no natural size: its author gives one. */
  readonly width: number;
  readonly height: number;
  /** A text's words; line breaks are kept. */
  readonly text?: string;
  /** A picture's or a video's asset, by its ID in the project. */
  readonly asset?: string;
  /** How a picture or a video fills its box; whole (`contain`) unless given. */
  readonly fit?: DecorationFit;
  /** What a picture or a video shows, for someone who cannot see it. Without it the decoration is hidden from assistive technology. */
  readonly alt?: string;
  /** Rules for this decoration alone, unchecked: its part is `component-text`, `component-picture` or `component-video`. */
  readonly rules?: readonly ProjectStyleRule[];
}

const ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const MAX_SIZE = 4096, MAX_PLACE = 100_000, MAX_TEXT = 2000, MAX_COUNT = 256;
const within = (value: unknown, min: number, max: number): number | undefined => typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max ? value : undefined;
const words = (value: unknown, most: number): string | undefined => typeof value === 'string' && value.trim() !== '' && value.length <= most ? value : undefined;

/** The part of the frame's contract a decoration of `kind` is. */
export function decorationPart(kind: DecorationKind): string {
  return `component-${kind}`;
}

/**
 * The decorations in `value` that may be shown, in order: each with an ID
 * of its own, a kind, a place, a size from 1 to 4096 pixels, and the text or
 * the asset its kind needs. At most 256; anything malformed is left out.
 */
export function styleDecorations(value: unknown): readonly ComponentDecoration[] {
  if (!Array.isArray(value)) return [];
  const out: ComponentDecoration[] = [];
  const seen = new Set<string>();
  for (const entry of value as readonly unknown[]) {
    if (out.length >= MAX_COUNT) break;
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === 'string' && ID.test(item.id) && !seen.has(item.id) ? item.id : undefined;
    const kind = DECORATION_KINDS.find(each => each === item.kind);
    const x = within(item.x, -MAX_PLACE, MAX_PLACE), y = within(item.y, -MAX_PLACE, MAX_PLACE);
    const width = within(item.width, 1, MAX_SIZE), height = within(item.height, 1, MAX_SIZE);
    if (!id || !kind || x === undefined || y === undefined || width === undefined || height === undefined) continue;
    const text = kind === 'text' ? words(item.text, MAX_TEXT) : undefined;
    const asset = kind === 'text' ? undefined : words(item.asset, 256);
    if (kind === 'text' ? text === undefined : asset === undefined) continue;
    const fit = item.fit === 'cover' || item.fit === 'fill' ? item.fit : undefined;
    const alt = kind === 'text' ? undefined : words(item.alt, 256);
    seen.add(id);
    out.push(Object.freeze({
      id, kind, x, y, width, height, ...(text !== undefined ? {text} : {}), ...(asset !== undefined ? {asset} : {}),
      ...(fit && kind !== 'text' ? {fit} : {}), ...(alt !== undefined ? {alt} : {}),
      ...(Array.isArray(item.rules) && item.rules.length ? {rules: item.rules as readonly ProjectStyleRule[]} : {}),
    }));
  }
  return out;
}

/** A presentation's decorations that may be shown: the project's `layout.decorations`, read by {@link styleDecorations}. */
export function componentDecorations(project: Pick<ModuleProject, 'layout'>): readonly ComponentDecoration[] {
  return styleDecorations(project.layout.decorations);
}

/** `project` with its decorations replaced; none drops the key, so a project without them is the project it was. */
export function withComponentDecorations(project: ModuleProject, decorations: readonly (ComponentDecoration | ProjectJsonObject)[]): ModuleProject {
  const {decorations: _previous, ...layout} = project.layout;
  return parseModuleProject({...project, layout: decorations.length ? {...layout, decorations} : layout});
}

/**
 * `project` with one decoration written under its ID, in place when the
 * presentation already has it and last otherwise, or taken out when
 * `decoration` is undefined.
 *
 * Reading leaves a malformed decoration out without a word, since a project
 * file may come from anyone; writing is an author's own act, so one that
 * would not be shown is refused here with the reason — an ID that is not
 * lowercase letters, digits and hyphens, a size out of range, a text with no
 * text.
 */
export function withComponentDecoration(project: ModuleProject, id: string, decoration: Omit<ComponentDecoration, 'id'> | undefined): ModuleProject {
  const kept = (project.layout.decorations ?? []) as readonly ProjectJsonObject[];
  const next = decoration ? {...decoration, id} as unknown as ProjectJsonObject : undefined;
  if (next && styleDecorations([next]).length !== 1) {
    throw new TypeError(ID.test(id)
      ? `Decoration ${id} would not be shown: it needs a kind, a place, a size from 1 to ${MAX_SIZE} pixels, and its text or its asset.`
      : `A decoration's ID is 1 to 63 lowercase letters, digits and hyphens, and starts with a letter or a digit: ${JSON.stringify(id)} is not one.`);
  }
  const found = kept.some(item => item.id === id);
  const list = next ? (found ? kept.map(item => item.id === id ? next : item) : [...kept, next]) : kept.filter(item => item.id !== id);
  return withComponentDecorations(project, list);
}
