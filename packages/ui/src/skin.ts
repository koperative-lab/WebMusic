/**
 * Skins (DEC-101): how a control is drawn, apart from what it is.
 *
 * A presenter whose style contract names a `skin` kind takes a `skin`
 * option. It keeps the focusable root, its ARIA, its pointer and keyboard
 * gestures, its focus ring and its value; the skin is given that root and a
 * frame — the value, whether it is on, whether it is disabled — and draws.
 * Without the option the presenter draws as it always has.
 *
 * A skin written in code implements {@link ControlSkin}. A skin made of data
 * is a {@link LayeredSkinDefinition}: a design size and a list of layers,
 * which {@link createLayeredSkin} turns into a skin. The kit ships no
 * images, textures or finished skins: an author brings the material, and
 * names it by an asset the host resolves to an address.
 *
 * A layered skin is one SVG at its design size. An SVG scales to the box it
 * is in and keeps its proportions, so the skin shows all of itself in any
 * box (DEC-099) with nothing measured in script. What follows the value is
 * written as attributes — a transform, a viewport, an image's place — and
 * every paint as a presentation attribute, which any rule overrides.
 */

/** What a skin draws: the control's value on `0…1`, and its two states. */
export interface SkinFrame {
  /** The level on `0…1`: a knob's or a fader's value, `1` for a switch that is on or a trigger being pressed. */
  readonly value: number;
  /** A switch that is on, a trigger being pressed, a level above its minimum. */
  readonly on: boolean;
  readonly disabled: boolean;
  /** The value as the control would say it — `64`, `50%`, a message's text — for a layer that shows it. A button and a toggle say none, and a text layer is then empty. */
  readonly text?: string;
  /** How far the value's modulation can carry it (DEC-104), on the same `0…1`; absent when nothing modulates it. */
  readonly modulation?: Readonly<{from: number; to: number}>;
  /** Where its modulation has the value now, on `0…1`; absent when that is not known, and a layer that follows it then shows the value. */
  readonly modulated?: number;
}

/** A mounted skin: it paints frames until it is destroyed. */
export interface SkinView {
  paint(frame: SkinFrame): void;
  /** Remove what `mount` added. */
  destroy(): void;
}

/** How a control is drawn. `mount` adds the skin's nodes to the control's root and returns the view. */
export interface ControlSkin {
  /** The control's natural size with this skin, in CSS pixels; absent, the control keeps its own. */
  readonly size?: {readonly width: number; readonly height: number};
  mount(host: HTMLElement): SkinView;
}

// ---------------------------------------------------------------------------
// Layered skins: data
// ---------------------------------------------------------------------------

interface LayerBase {
  /** A name for the layer, of lowercase letters, digits and hyphens: its part is `skin-layer-<name>`. */
  readonly name?: string;
  /** Where the layer sits in the design, in design units; by default the whole design. */
  readonly x?: number;
  readonly y?: number;
  readonly width?: number;
  readonly height?: number;
  /** Shown only while the control is on, or only while it is off; by default always. */
  readonly show?: 'on' | 'off';
  /**
   * What a layer that moves with the value moves with (DEC-104): the value
   * the control is set to, by default, or `'modulated'`, where its modulation
   * has it now. An arc may follow `'modulation'` instead: it is then drawn
   * from the lowest to the highest value the modulation can carry it to, and
   * not at all while nothing modulates it.
   */
  readonly follows?: 'value' | 'modulated' | 'modulation';
  /** `0…1`; by default opaque. */
  readonly opacity?: number;
}

/** What a shape is painted with, as CSS paint text; by default `currentColor` fill and no stroke. */
interface LayerPaint {
  readonly fill?: string;
  readonly stroke?: string;
  readonly strokeWidth?: number;
}

/** An image that does not move: a faceplate, a shadow, a label. */
export interface SkinImageLayer extends LayerBase { readonly kind: 'image'; readonly asset: string }
/** One frame of a film strip, chosen by the value: `frames` equal frames stacked along `axis`. */
export interface SkinStripLayer extends LayerBase { readonly kind: 'strip'; readonly asset: string; readonly frames: number; readonly axis?: 'vertical' | 'horizontal' }
/** An image or a shape turned from `from` to `to` degrees by the value, round `origin` (fractions of its box; by default its centre). */
export interface SkinRotateLayer extends LayerBase, LayerPaint {
  readonly kind: 'rotate'; readonly asset?: string; readonly path?: string;
  readonly from: number; readonly to: number; readonly origin?: readonly [number, number];
}
/** An image or a shape moved by the value from its place by `from` to its place by `to`, in design units. */
export interface SkinSlideLayer extends LayerBase, LayerPaint {
  readonly kind: 'slide'; readonly asset?: string; readonly path?: string;
  readonly from: readonly [number, number]; readonly to: readonly [number, number];
}
/** An image or a colour revealed by the value, growing towards `direction`. */
export interface SkinFillLayer extends LayerBase { readonly kind: 'fill'; readonly asset?: string; readonly color?: string; readonly direction?: 'up' | 'down' | 'left' | 'right' }
/** An SVG path in the layer's box, in design units. */
export interface SkinShapeLayer extends LayerBase, LayerPaint { readonly kind: 'shape'; readonly path: string }
/** The frame's `text`, set at the centre of its box; empty when the control gives none. */
export interface SkinTextLayer extends LayerBase { readonly kind: 'text'; readonly color?: string; readonly size?: number; readonly font?: string; readonly align?: 'start' | 'middle' | 'end' }

/**
 * An arc that grows with the value (DEC-103): a stroke of `radius` round
 * `origin` (fractions of its box; by default its centre), from `from`
 * degrees toward `to`, measured clockwise from twelve o'clock as a turned
 * layer's are. At the least value nothing is drawn; at the greatest, the
 * whole arc. By default a `currentColor` stroke two units wide. With
 * `follows: 'modulation'` it is the part of that arc the value's modulation
 * can carry it over (DEC-104).
 */
export interface SkinArcLayer extends LayerBase {
  readonly kind: 'arc'; readonly radius: number; readonly from: number; readonly to: number;
  readonly origin?: readonly [number, number]; readonly stroke?: string; readonly strokeWidth?: number; readonly linecap?: 'butt' | 'round';
}
/**
 * One layer of a layered skin: an image, a film strip, a turning or sliding
 * picture, a fill, an arc, a shape, or the value as text.
 */
export type SkinLayer = SkinImageLayer | SkinStripLayer | SkinRotateLayer | SkinSlideLayer | SkinFillLayer | SkinArcLayer | SkinShapeLayer | SkinTextLayer;
/**
 * The kind of a skin layer, one of `SKIN_LAYER_KINDS`: `image`, `strip`, `rotate`,
 * `slide`, `fill`, `arc`, `shape` or `text`.
 */
export type SkinLayerKind = SkinLayer['kind'];

/** A skin as data: the size it is designed at, and its layers from back to front. */
export interface LayeredSkinDefinition {
  readonly width: number;
  readonly height: number;
  readonly layers: readonly SkinLayer[];
}

/** The kinds of layer, in the order an editor lists them. */
export const SKIN_LAYER_KINDS: readonly SkinLayerKind[] = Object.freeze(['image', 'strip', 'rotate', 'slide', 'fill', 'arc', 'shape', 'text']);

const MAX_LAYERS = 64;
const MAX_FRAMES = 1024;
const MAX_SIZE = 4096;
const MAX_TEXT = 4096;
const NAME = /^[a-z0-9][a-z0-9-]{0,62}$/;

const number = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const within = (value: unknown, least: number, most: number): number | undefined => {
  const found = number(value);
  return found === undefined ? undefined : Math.min(most, Math.max(least, found));
};
const text = (value: unknown, most = 256): string | undefined => typeof value === 'string' && value.trim() !== '' && value.length <= most ? value : undefined;
const pair = (value: unknown): [number, number] | undefined =>
  Array.isArray(value) && value.length === 2 && number(value[0]) !== undefined && number(value[1]) !== undefined ? [value[0] as number, value[1] as number] : undefined;

/**
 * A layered skin as it may be mounted, from data that may come from anyone:
 * a design size within bounds, and the layers that are well formed, with
 * every number finite and in range. A layer that is not one — an unknown
 * kind, a strip with no frames, a shape with no path — is left out, so a
 * skin written for a later version still draws what this one knows.
 * Undefined when `value` is no definition at all.
 *
 * It does not judge the text a layer is painted with or where an asset
 * leads: the first is the host's to check as it checks a style value, the
 * second is resolved by the host's own list of assets.
 */
export function normalizeLayeredSkin(value: unknown): LayeredSkinDefinition | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const data = value as Record<string, unknown>;
  const width = within(data.width, 1, MAX_SIZE), height = within(data.height, 1, MAX_SIZE);
  if (width === undefined || height === undefined || !Array.isArray(data.layers)) return undefined;
  const layers: SkinLayer[] = [];
  for (const entry of data.layers.slice(0, MAX_LAYERS)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const base: Record<string, unknown> = {};
    if (typeof item.name === 'string' && NAME.test(item.name)) base.name = item.name;
    for (const key of ['x', 'y'] as const) { const found = within(item[key], -MAX_SIZE, MAX_SIZE); if (found !== undefined) base[key] = found; }
    for (const key of ['width', 'height'] as const) { const found = within(item[key], 0, MAX_SIZE); if (found !== undefined) base[key] = found; }
    if (item.show === 'on' || item.show === 'off') base.show = item.show;
    if (item.follows === 'modulated' || (item.follows === 'modulation' && item.kind === 'arc')) base.follows = item.follows;
    const opacity = within(item.opacity, 0, 1);
    if (opacity !== undefined) base.opacity = opacity;
    const paint: Record<string, unknown> = {};
    const fill = text(item.fill), stroke = text(item.stroke), strokeWidth = within(item.strokeWidth, 0, MAX_SIZE);
    if (fill) paint.fill = fill;
    if (stroke) paint.stroke = stroke;
    if (strokeWidth !== undefined) paint.strokeWidth = strokeWidth;
    const asset = text(item.asset), path = text(item.path, MAX_TEXT);
    switch (item.kind) {
      case 'image':
        if (asset) layers.push({...base, kind: 'image', asset});
        break;
      case 'strip': {
        const frames = within(item.frames, 1, MAX_FRAMES);
        if (asset && frames !== undefined) layers.push({...base, kind: 'strip', asset, frames: Math.round(frames), ...(item.axis === 'horizontal' ? {axis: 'horizontal' as const} : {})});
        break;
      }
      case 'rotate': {
        const from = within(item.from, -3600, 3600), to = within(item.to, -3600, 3600), origin = pair(item.origin);
        if ((asset || path) && from !== undefined && to !== undefined) {
          layers.push({...base, ...paint, kind: 'rotate', ...(asset ? {asset} : {path: path!}), from, to, ...(origin ? {origin} : {})});
        }
        break;
      }
      case 'slide': {
        const from = pair(item.from), to = pair(item.to);
        if ((asset || path) && from && to) layers.push({...base, ...paint, kind: 'slide', ...(asset ? {asset} : {path: path!}), from, to});
        break;
      }
      case 'fill': {
        const color = text(item.color);
        const direction = item.direction === 'down' || item.direction === 'left' || item.direction === 'right' ? item.direction : undefined;
        if (asset || color) layers.push({...base, kind: 'fill', ...(asset ? {asset} : {color: color!}), ...(direction ? {direction} : {})});
        break;
      }
      case 'arc': {
        const radius = within(item.radius, 0, MAX_SIZE), from = within(item.from, -3600, 3600), to = within(item.to, -3600, 3600), origin = pair(item.origin);
        if (radius !== undefined && radius > 0 && from !== undefined && to !== undefined && from !== to) {
          layers.push({...base, kind: 'arc', radius, from, to, ...(origin ? {origin} : {}), ...(stroke ? {stroke} : {}),
            ...(strokeWidth !== undefined ? {strokeWidth} : {}), ...(item.linecap === 'round' ? {linecap: 'round' as const} : {})});
        }
        break;
      }
      case 'shape':
        if (path) layers.push({...base, ...paint, kind: 'shape', path});
        break;
      case 'text': {
        const color = text(item.color), font = text(item.font), size = within(item.size, 1, MAX_SIZE);
        const align = item.align === 'start' || item.align === 'end' ? item.align : undefined;
        layers.push({...base, kind: 'text', ...(color ? {color} : {}), ...(font ? {font} : {}), ...(size !== undefined ? {size} : {}), ...(align ? {align} : {})});
        break;
      }
      default:
    }
  }
  const freeze = <T>(item: T): T => {
    if (item && typeof item === 'object' && !Object.isFrozen(item)) { Object.freeze(item); for (const each of Object.values(item)) freeze(each); }
    return item;
  };
  return freeze({width, height, layers});
}

// ---------------------------------------------------------------------------
// Layered skins: drawing
// ---------------------------------------------------------------------------

/** Where a layer's asset is: an address by asset name, or a function that gives one. Absent, no asset is drawn. */
export type SkinAssets = Readonly<Record<string, string>> | ((asset: string) => string | undefined);

const SVG = 'http://www.w3.org/2000/svg';
const round = (value: number): string => String(Math.round(value * 1000) / 1000);

/**
 * A skin from a layered definition. `assets` gives the address of each
 * asset a layer names; a layer whose asset has none draws nothing, and the
 * definition's own text is never taken for an address.
 *
 * The skin is one `<svg>` with the part `skin-root`, at the design size,
 * holding one node for each layer with the part `skin-layer` and, where the
 * layer has a name, `skin-layer-<name>` beside it. It carries `data-on` and
 * `data-disabled` for a rule that styles a state. Its `size` is the design
 * size.
 */
export function createLayeredSkin(definition: unknown, assets?: SkinAssets): ControlSkin {
  const skin = normalizeLayeredSkin(definition) ?? {width: 32, height: 32, layers: []};
  const address = (asset: string | undefined): string | undefined => {
    if (!asset || !assets) return undefined;
    const found = typeof assets === 'function' ? assets(asset) : Object.prototype.hasOwnProperty.call(assets, asset) ? assets[asset] : undefined;
    return typeof found === 'string' && found ? found : undefined;
  };
  return {
    size: {width: skin.width, height: skin.height},
    mount(host) {
      const document = host.ownerDocument;
      const node = <K extends keyof SVGElementTagNameMap>(name: K, attributes: Readonly<Record<string, string | number | undefined>> = {}): SVGElementTagNameMap[K] => {
        const made = document.createElementNS(SVG, name);
        for (const [key, value] of Object.entries(attributes)) if (value !== undefined) made.setAttribute(key, typeof value === 'number' ? round(value) : value);
        return made;
      };
      const root = node('svg', {
        viewBox: `0 0 ${round(skin.width)} ${round(skin.height)}`, preserveAspectRatio: 'xMidYMid meet', width: '100%', height: '100%',
        display: 'block', overflow: 'visible', 'pointer-events': 'none', 'aria-hidden': 'true', class: 'wui-skin', part: 'skin-root',
      });
      /** An image at a place, stretched to its box as a strip's frames and a faceplate both need. */
      const image = (asset: string | undefined, x: number, y: number, width: number, height: number): SVGImageElement | undefined => {
        const href = address(asset);
        return href ? node('image', {href, x, y, width, height, preserveAspectRatio: 'none'}) : undefined;
      };
      const painted = (layer: {fill?: string; stroke?: string; strokeWidth?: number}) =>
        ({fill: layer.fill ?? 'currentColor', stroke: layer.stroke, 'stroke-width': layer.stroke ? layer.strokeWidth ?? 1 : undefined});

      const painters: ((frame: SkinFrame) => void)[] = [];
      /** The level a layer is drawn at: the value, or where its modulation has it when the layer follows that. */
      const levelOf = (layer: {follows?: string}, frame: SkinFrame): number => layer.follows === 'modulated' ? frame.modulated ?? frame.value : frame.value;
      for (const layer of skin.layers) {
        const x = layer.x ?? 0, y = layer.y ?? 0, width = layer.width ?? skin.width, height = layer.height ?? skin.height;
        const part = `skin-layer${layer.name ? ` skin-layer-${layer.name}` : ''}`;
        const common = {part, class: 'wui-skin__layer', 'data-kind': layer.kind, opacity: layer.opacity};
        /**
         * An image or a path drawn in the layer's box, for a layer that moves it. A path takes its paints from
         * the layer's own node, the part, so a rule for the part repaints it.
         */
        const drawn = (item: {asset?: string; path?: string}): SVGElement | undefined =>
          item.path ? node('path', {d: item.path, transform: `translate(${round(x)} ${round(y)})`}) : image(item.asset, x, y, width, height);
        const moved = (item: {path?: string; fill?: string; stroke?: string; strokeWidth?: number}) => node('g', {...common, ...(item.path ? painted(item) : {})});
        let made: SVGElement | undefined;
        switch (layer.kind) {
          case 'image': {
            const found = image(layer.asset, x, y, width, height);
            if (found) { for (const [key, value] of Object.entries(common)) if (value !== undefined) found.setAttribute(key, String(value)); made = found; }
            break;
          }
          case 'shape':
            made = node('path', {...common, d: layer.path, transform: `translate(${round(x)} ${round(y)})`, ...painted(layer)});
            break;
          case 'strip': {
            // A viewport one frame large onto the whole strip: the strip is moved by whole frames behind it.
            const view = node('svg', {...common, x, y, width, height, overflow: 'hidden'});
            const horizontal = layer.axis === 'horizontal';
            const strip = image(layer.asset, 0, 0, horizontal ? width * layer.frames : width, horizontal ? height : height * layer.frames);
            if (strip) {
              view.append(strip);
              painters.push(frame => {
                const index = Math.min(layer.frames - 1, Math.max(0, Math.round(levelOf(layer, frame) * (layer.frames - 1))));
                strip.setAttribute(horizontal ? 'x' : 'y', round(-index * (horizontal ? width : height)));
              });
              made = view;
            }
            break;
          }
          case 'rotate': {
            const inner = drawn(layer);
            if (inner) {
              const group = moved(layer);
              group.append(inner);
              const cx = x + width * (layer.origin?.[0] ?? .5), cy = y + height * (layer.origin?.[1] ?? .5);
              painters.push(frame => group.setAttribute('transform', `rotate(${round(layer.from + (layer.to - layer.from) * levelOf(layer, frame))} ${round(cx)} ${round(cy)})`));
              made = group;
            }
            break;
          }
          case 'slide': {
            const inner = drawn(layer);
            if (inner) {
              const group = moved(layer);
              group.append(inner);
              painters.push(frame => { const at = levelOf(layer, frame); group.setAttribute('transform',
                `translate(${round(layer.from[0] + (layer.to[0] - layer.from[0]) * at)} ${round(layer.from[1] + (layer.to[1] - layer.from[1]) * at)})`); });
              made = group;
            }
            break;
          }
          case 'fill': {
            // A viewport that grows with the value over content that stays where it is.
            // A colour is the viewport's paint, which its content inherits, so a rule for the part repaints it.
            const view = node('svg', {...common, overflow: 'hidden', ...(layer.asset ? {} : {fill: layer.color})});
            const content = layer.asset ? image(layer.asset, 0, 0, width, height) : node('rect', {x: 0, y: 0, width, height});
            if (content) {
              view.append(content);
              const direction = layer.direction ?? 'up';
              painters.push(frame => {
                const level = Math.min(1, Math.max(0, levelOf(layer, frame)));
                const across = direction === 'left' || direction === 'right';
                const shown = (across ? width : height) * level, hidden = (across ? width : height) - shown;
                // Growing up or left, the viewport starts further on and the content is moved back by as much.
                const offset = direction === 'up' || direction === 'left' ? hidden : 0;
                view.setAttribute('x', round(x + (across ? offset : 0)));
                view.setAttribute('y', round(y + (across ? 0 : offset)));
                view.setAttribute('width', round(across ? shown : width));
                view.setAttribute('height', round(across ? height : shown));
                content.setAttribute(across ? 'x' : 'y', round(-offset));
              });
              made = view;
            }
            break;
          }
          case 'arc': {
            // The whole arc as one path of length 1, dashed to the value: the dash is all that is written afterwards.
            const cx = x + width * (layer.origin?.[0] ?? .5), cy = y + height * (layer.origin?.[1] ?? .5);
            const span = Math.max(-359.99, Math.min(359.99, layer.to - layer.from));
            const at = (degrees: number) => { const angle = degrees * Math.PI / 180; return `${round(cx + layer.radius * Math.sin(angle))} ${round(cy - layer.radius * Math.cos(angle))}`; };
            const arc = node('path', {
              ...common, d: `M${at(layer.from)}A${round(layer.radius)} ${round(layer.radius)} 0 ${Math.abs(span) > 180 ? 1 : 0} ${span > 0 ? 1 : 0} ${at(layer.from + span)}`,
              pathLength: 1, fill: 'none', stroke: layer.stroke ?? 'currentColor', 'stroke-width': layer.strokeWidth ?? 2, 'stroke-linecap': layer.linecap,
            });
            painters.push(frame => {
              // The reach of a modulation: from its lowest to its highest, wherever along the arc that is.
              if (layer.follows === 'modulation') {
                const from = Math.min(1, Math.max(0, frame.modulation?.from ?? 0)), to = Math.min(1, Math.max(0, frame.modulation?.to ?? 0));
                arc.setAttribute('stroke-dasharray', `${round(Math.max(0, to - from))} 1`);
                arc.setAttribute('stroke-dashoffset', round(-from));
                if (frame.modulation && to > from) arc.removeAttribute('visibility'); else arc.setAttribute('visibility', 'hidden');
                return;
              }
              const level = Math.min(1, Math.max(0, levelOf(layer, frame)));
              arc.setAttribute('stroke-dasharray', `${round(level)} 1`);
              // A round cap would leave a dot where an empty arc starts.
              if (level > 0) arc.removeAttribute('visibility'); else arc.setAttribute('visibility', 'hidden');
            });
            made = arc;
            break;
          }
          case 'text': {
            const anchor = layer.align ?? 'middle';
            const label = node('text', {
              ...common, x: anchor === 'start' ? x : anchor === 'end' ? x + width : x + width / 2, y: y + height / 2,
              'text-anchor': anchor, 'dominant-baseline': 'central', 'font-size': layer.size ?? Math.max(1, height * .6), 'font-family': layer.font,
              // Text is painted in its colour: the layer's own is the `color` attribute, which a rule's `color` overrides.
              fill: 'currentColor', color: layer.color,
            });
            painters.push(frame => { const next = frame.text ?? ''; if (label.textContent !== next) label.textContent = next; });
            made = label;
            break;
          }
          default:
        }
        if (!made) continue;
        root.append(made);
        if (layer.show) {
          const node = made, wanted = layer.show === 'on';
          painters.push(frame => { if (frame.on === wanted) node.removeAttribute('display'); else node.setAttribute('display', 'none'); });
        }
      }
      host.append(root);
      return {
        paint(frame) {
          root.dataset.on = String(frame.on);
          root.dataset.disabled = String(frame.disabled);
          for (const painter of painters) painter(frame);
        },
        destroy() { root.remove(); },
      };
    },
  };
}
