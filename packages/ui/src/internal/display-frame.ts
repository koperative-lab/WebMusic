// ============================================================================
// The display frame (DEC-168): a sized box round a canvas stage, and a hidden
// probe that turns the host's colour tokens into the palette its painter
// draws with. Score's and Audio's Analyze Elements draw in it alike: one rule
// for the box, the same tokens under each tag, the same colour roles.
//
// The box is adaptive: a fluid width, a height that follows the width at the
// display's aspect between its floor and the size preset's cap, unless the
// `height` attribute or the tag's height token fixes it. A canvas takes a
// resolved colour, not a token's text, so each role is a standard colour
// property of the probe, read back computed.
// ============================================================================

import type {StyleContract, StyleState, StyleToken} from '../style';
import {colorWatch, onColorChange} from './canvas-ink';
import {focusRing} from './control';

/** Size presets: each caps the adaptive height at one of the UI Kit's surface tiers. */
export type DisplaySize = 'sm' | 'md' | 'lg';

/** The presets in order; `md` is the default. */
export const DISPLAY_SIZES: readonly DisplaySize[] = Object.freeze(['sm', 'md', 'lg'] as const);

/** `mono` draws in the page's neutral roles; `color` lets a display add its own hues. */
export type DisplayTheme = 'mono' | 'color';

/**
 * The colour roles a display frame reads, each from `--wm-<tag>-<role>`. Every
 * frame reads all of them; a display paints with the ones its drawing needs.
 */
export type DisplayRole = 'foreground' | 'muted' | 'line' | 'active' | 'raised' | 'playhead' | 'warning' | 'danger';

/** Every role, in the order a contract lists them. */
export const DISPLAY_ROLES: readonly DisplayRole[] = Object.freeze(
  ['foreground', 'muted', 'line', 'active', 'raised', 'playhead', 'warning', 'danger'] as const,
);

/** One colour as integer channels in 0..255. */
export type DisplayRGB = readonly [r: number, g: number, b: number];

/** The resolved colours and fonts a display paints with. */
export interface DisplayPalette {
  theme: DisplayTheme;
  /** The frame's surface; quiet marks fade into it. */
  background: DisplayRGB;
  /** Labels, marks and the reading itself: a needle, a trace, a chord name. */
  foreground: DisplayRGB;
  /** Secondary labels, what has passed, a threshold or a history's body. */
  muted: DisplayRGB;
  /** Grid lines, scales, rings and empty cells. */
  line: DisplayRGB;
  /** What sounds now, where a display tells it from the rest. */
  active: DisplayRGB;
  /** A raised fill: a region, the bar in view. */
  raised: DisplayRGB;
  /** The playhead on a display with a time axis. */
  playhead: DisplayRGB;
  /** A level nearing its limit. */
  warning: DisplayRGB;
  /** A level over its limit: a clip, an over. */
  danger: DisplayRGB;
  /** Values and short labels. */
  mono: string;
  /** The reading in words, such as a chord name. */
  font: string;
}

/** The least height a host may give a display frame (DEC-094's `hostFit`), in pixels. */
export const DISPLAY_FRAME_LEAST = 32;

/** How long a resolved palette is trusted before the tokens are read again, in milliseconds. */
const PALETTE_REFRESH_MS = 500;

const SIZE_CAPS: Readonly<Record<DisplaySize, string>> = {
  sm: 'var(--wm-surface-sm, 72px)',
  md: 'var(--wm-surface-md, 144px)',
  lg: 'var(--wm-surface-lg, 216px)',
};

interface RoleSpec {
  /** The tag's token for the role. */
  readonly token: (tag: string) => string;
  /** The probe property the role is written to and read back from. */
  readonly property: string;
  readonly via: readonly string[];
  readonly fallback: string;
  /** The system colour the role takes in forced colours. */
  readonly forced: string;
  /** The light default, used where the DOM resolves no colour. */
  readonly rgb: DisplayRGB;
}

const ROLES: Readonly<Record<DisplayRole, RoleSpec>> = {
  foreground: {token: (tag) => `--wm-${tag}-foreground`, property: 'color', via: ['--wm-foreground'], fallback: 'light-dark(#111,#eee)', forced: 'CanvasText', rgb: [17, 17, 17]},
  muted: {token: (tag) => `--wm-${tag}-muted`, property: 'caret-color', via: ['--wm-foreground-muted'], fallback: 'light-dark(#777,#aaa)', forced: 'CanvasText', rgb: [119, 119, 119]},
  line: {token: (tag) => `--wm-${tag}-line`, property: 'border-top-color', via: ['--wm-border'], fallback: 'light-dark(#d8d8d8,#333)', forced: 'GrayText', rgb: [216, 216, 216]},
  active: {token: (tag) => `--wm-${tag}-active`, property: 'column-rule-color', via: ['--wm-accent', '--wm-foreground'], fallback: 'light-dark(#111,#eee)', forced: 'Highlight', rgb: [17, 17, 17]},
  raised: {token: (tag) => `--wm-${tag}-raised`, property: 'text-decoration-color', via: ['--wm-surface-muted'], fallback: 'light-dark(#f3f3f3,#1c1c1c)', forced: 'ButtonFace', rgb: [243, 243, 243]},
  playhead: {token: (tag) => `--wm-${tag}-playhead`, property: 'outline-color', via: ['--wm-playhead'], fallback: '#c0392b', forced: 'Highlight', rgb: [192, 57, 43]},
  warning: {token: (tag) => `--wm-${tag}-warning`, property: 'border-bottom-color', via: ['--wm-warning'], fallback: '#dea028', forced: 'CanvasText', rgb: [222, 160, 40]},
  danger: {token: (tag) => `--wm-${tag}-danger`, property: 'border-left-color', via: ['--wm-danger'], fallback: '#e0445b', forced: 'CanvasText', rgb: [224, 68, 91]},
};

/** The frame's own tokens after the tag's, and the value in effect when none is set. */
const FRAME_TOKENS = {
  background: {token: (tag: string) => `--wm-${tag}-background`, property: 'background', via: ['--wm-component-background', '--wm-surface'], fallback: 'light-dark(#fff,#111)', kind: 'color'},
  border: {token: (tag: string) => `--wm-${tag}-border`, property: 'border', via: ['--wm-component-border'], fallback: 'var(--wm-line-width, 1px) solid var(--wm-border,light-dark(#d8d8d8,#333))', kind: 'border'},
  padding: {token: (tag: string) => `--wm-${tag}-padding`, property: 'padding', via: ['--wm-component-padding'], fallback: '.6rem', kind: 'length'},
  radius: {token: (tag: string) => `--wm-${tag}-radius`, property: 'border-radius', via: ['--wm-component-radius', '--wm-control-radius'], fallback: '0', kind: 'length'},
} as const;

/** `var(a,var(b,…fallback))` from the first token to the literal. */
function chain(names: readonly string[], fallback: string): string {
  return names.reduceRight((rest, name) => `var(${name},${rest})`, fallback);
}

/** What a display frame is drawn for: the tag its tokens and parts are named after. */
export interface DisplayFrameOptions {
  /** The Element's tag, such as `score-chord`: its tokens are `--wm-<tag>-*`, its parts `<tag>-frame` and `<tag>-palette`. */
  readonly tag: string;
}

/** The frame's stylesheet for one tag; every rule is at zero specificity (DEC-101). */
export function displayFrameStyle(options: DisplayFrameOptions): string {
  const tag = options.tag;
  const frame = (key: keyof typeof FRAME_TOKENS) => {
    const token = FRAME_TOKENS[key];
    const via = key === 'padding' ? [...token.via, '--wui-display-padding'] : token.via;
    return `${token.property}:${chain([token.token(tag), ...via], token.fallback)};`;
  };
  return ':host{display:block;box-sizing:border-box;max-width:100%;min-width:0}' +
    ':host([hidden]){display:none}' +
    // A display reads from left to right on every page: a canvas takes its text's direction from here, and with the other one writes a sharp before its letter.
    ':where(.frame){direction:ltr;box-sizing:border-box;position:relative;width:100%;min-width:0;overflow:hidden;' +
    'aspect-ratio:var(--wui-display-aspect,3);' +
    // The stage fills the one cell. In a block, Safari takes its height of 100% from the aspect ratio alone, past the cap and the padding.
    'display:grid;grid-template:minmax(0,1fr)/minmax(0,1fr);' +
    // The same token feeds `height` and `max-height`, so a fixed height is never capped.
    `height:${chain([`--wm-${tag}-height`, '--wui-display-height'], 'auto')};` +
    `max-height:${chain([`--wm-${tag}-height`, '--wui-display-max-height'], 'none')};` +
    `min-height:${chain([`--wm-${tag}-min-height`, '--wui-display-min-height'], '3rem')};` +
    frame('background') + frame('border') + frame('radius') + frame('padding') +
    'font-family:var(--wm-font-family,system-ui,sans-serif);' +
    // The stage inside the frame is the drawing viewport, not a second card.
    '--wm-stage-surface-background:transparent;--wm-stage-surface-border:0;--wm-stage-surface-padding:0;--wm-stage-surface-radius:0;' +
    '--wm-stage-background:transparent;--wm-stage-border:0;--wm-stage-radius:0}' +
    `:where(.frame:focus-visible){outline:${focusRing()};outline-offset:-2px}` +
    ':where(.frame[data-seeks]){cursor:pointer}' +
    // The probe stands above the frame's corner, where the frame cuts it off and nothing can scroll to it.
    ':where(.palette){position:absolute;right:100%;bottom:100%;visibility:hidden;pointer-events:none;' +
    'border:0 solid;background-color:inherit;' + colorWatch('background-color', ...DISPLAY_ROLES.map((role) => ROLES[role].property)) +
    DISPLAY_ROLES.map((role) => `${ROLES[role].property}:${chain([ROLES[role].token(tag), ...ROLES[role].via], ROLES[role].fallback)};`).join('') +
    // Its words, in the two fonts of a display, have another size in another font. They are large, since fonts of one
    // advance differ by a fraction of a line.
    'font-family:var(--wm-font-mono,ui-monospace,monospace);font-size:100px;line-height:normal;white-space:nowrap}' +
    ':where(.palette)::before,:where(.palette)::after{content:"Hamburgefonstiv 0123456789"}' +
    ':where(.palette)::after{font-family:var(--wm-font-family,system-ui,sans-serif)}' +
    // Forced colours give some of the probe's properties the colour of the text and leave others as they are, and not the
    // same ones in every browser. The canvas is drawn in the system's pairs instead.
    '@media (forced-colors:active){:where(.palette){forced-color-adjust:none;background-color:Canvas;' +
    DISPLAY_ROLES.map((role) => `${ROLES[role].property}:${ROLES[role].forced};`).join('') + '}}';
}

/** What a display frame's style contract adds to the tag's own parts, states and attributes. */
export interface DisplayFrameContractOptions extends DisplayFrameOptions {
  /** The frame part's role, in the contract's words. */
  readonly role?: string;
  /** States the tag sets, and which of them the frame part carries. */
  readonly states?: readonly StyleState[];
  readonly frameStates?: readonly string[];
}

/**
 * The style contract (DEC-101) of an Element drawn in a display frame: the
 * canvas stage it mounts, its frame, probe and stage parts, the frame's six
 * tokens and one token per colour role, and the attributes that give it a look.
 */
export function displayFrameStyleContract(options: DisplayFrameContractOptions): StyleContract {
  const tag = options.tag;
  const frame = `${tag}-frame`;
  const palette = `${tag}-palette`;
  const frameToken = (key: keyof typeof FRAME_TOKENS) => {
    const spec = FRAME_TOKENS[key];
    return {name: spec.token(tag), kind: spec.kind, part: frame, via: [...spec.via], fallback: spec.fallback} satisfies StyleToken;
  };
  const tokens: StyleToken[] = [
    {name: `--wm-${tag}-height`, kind: 'length', part: frame, via: [], fallback: 'auto'},
    {name: `--wm-${tag}-min-height`, kind: 'length', part: frame, via: [], fallback: '3rem'},
    frameToken('background'),
    frameToken('border'),
    frameToken('padding'),
    frameToken('radius'),
    ...DISPLAY_ROLES.map((role): StyleToken => ({name: ROLES[role].token(tag), kind: 'color', part: palette, via: [...ROLES[role].via], fallback: ROLES[role].fallback})),
    // The size presets' caps, written on the frame for the preset in use.
    {name: '--wm-surface-sm', kind: 'length', via: [], fallback: '72px'},
    {name: '--wm-surface-md', kind: 'length', part: frame, via: [], fallback: '144px'},
    {name: '--wm-surface-lg', kind: 'length', via: [], fallback: '216px'},
    // Not a shared theme role, so the contract declares it for the role that falls back to it.
    {name: '--wm-warning', kind: 'color', part: palette, via: [], fallback: '#dea028'},
  ];
  return deepFreeze({
    name: tag,
    uses: ['canvas-stage'],
    parts: [
      {name: frame, kind: 'box', role: options.role ?? 'The display\'s frame, round the canvas it paints', ...(options.frameStates ? {states: [...options.frameStates]} : {})},
      {name: palette, kind: 'box', role: 'The probe the canvas takes its colours and fonts from; it is not shown'},
      {name: `${tag}-stage`, kind: 'box', role: 'The canvas stage the display paints, named with the reading'},
    ],
    states: [...(options.states ?? [])],
    tokens,
    attributes: ['theme', 'size', 'width', 'height'],
  });
}

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const each of Object.values(value)) deepFreeze(each);
  }
  return value;
}

/** Light neutral defaults matching the UI Kit's surface and ink. */
export function defaultDisplayPalette(theme: DisplayTheme = 'mono'): DisplayPalette {
  return {
    theme: theme === 'color' ? 'color' : 'mono',
    background: [255, 255, 255],
    foreground: ROLES.foreground.rgb,
    muted: ROLES.muted.rgb,
    line: ROLES.line.rgb,
    active: ROLES.active.rgb,
    raised: ROLES.raised.rgb,
    playhead: ROLES.playhead.rgb,
    warning: ROLES.warning.rgb,
    danger: ROLES.danger.rgb,
    mono: 'ui-monospace, monospace',
    font: 'system-ui, sans-serif',
  };
}

/**
 * Parse a computed CSS colour (`rgb()`, `rgba()`, the space-separated syntax
 * or a hex literal). Anything else, an unresolved `var()` included, is
 * `undefined`, so the caller keeps its default.
 */
export function parseDisplayColor(value: string | null | undefined): {rgb: DisplayRGB; alpha: number} | undefined {
  if (!value) return undefined;
  const text = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(text);
  if (hex) {
    const digits = hex[1]!;
    if (digits.length === 5 || digits.length === 7) return undefined;
    const short = digits.length <= 4;
    const channel = (index: number) => Number.parseInt(short ? digits[index]! + digits[index]! : digits.slice(index * 2, index * 2 + 2), 16);
    const alpha = digits.length === 4 || digits.length === 8 ? channel(3) / 255 : 1;
    return {rgb: [channel(0), channel(1), channel(2)], alpha};
  }
  const functional = /^rgba?\(\s*([^)]+)\)$/i.exec(text);
  if (!functional) return undefined;
  const parts = functional[1]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3) return undefined;
  const numbers = parts.slice(0, 3).map((part) => (part.endsWith('%') ? Number.parseFloat(part) * 2.55 : Number.parseFloat(part)));
  if (numbers.some((number) => !Number.isFinite(number))) return undefined;
  const alphaText = parts[3];
  const alpha = alphaText === undefined ? 1 : alphaText.endsWith('%') ? Number.parseFloat(alphaText) / 100 : Number.parseFloat(alphaText);
  const clamp = (number: number) => Math.max(0, Math.min(255, Math.round(number)));
  return {rgb: [clamp(numbers[0]!), clamp(numbers[1]!), clamp(numbers[2]!)], alpha: Number.isFinite(alpha) ? Math.max(0, Math.min(1, alpha)) : 1};
}

/** Read the probe's resolved roles over the defaults; the frame gives the surface and the reading's font. */
function readDisplayPalette(theme: DisplayTheme, probe: Element, frame: Element): DisplayPalette {
  const palette = defaultDisplayPalette(theme);
  const view = probe.ownerDocument?.defaultView;
  if (!view?.getComputedStyle) return palette;
  let style: CSSStyleDeclaration;
  let surface: CSSStyleDeclaration;
  try {
    style = view.getComputedStyle(probe);
    surface = view.getComputedStyle(frame);
  } catch {
    return palette;
  }
  for (const role of DISPLAY_ROLES) {
    const parsed = parseDisplayColor(style.getPropertyValue(ROLES[role].property));
    if (parsed && parsed.alpha > 0) palette[role] = parsed.rgb;
  }
  const mono = style.getPropertyValue('font-family');
  if (mono && !mono.includes('var(')) palette.mono = mono;
  const font = surface.getPropertyValue('font-family');
  if (font && !font.includes('var(')) palette.font = font;
  const background = parseDisplayColor(surface.getPropertyValue('background-color'));
  if (background && background.alpha > 0) palette.background = background.rgb;
  else {
    // A transparent surface shows the page: take the end of the ramp that
    // stands against the ink, so quiet marks still fade into it.
    const [r, g, b] = palette.foreground;
    palette.background = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255 > 0.5 ? [17, 17, 17] : [255, 255, 255];
  }
  return palette;
}

/** What the box is asked for. */
export interface DisplayBox {
  /** Width over height while the frame is free to choose. */
  readonly aspect: number;
  readonly size: DisplaySize;
  /** A CSS length the host fixed, or `undefined` for the adaptive height. */
  readonly height?: string;
  /** A CSS length for the host's width, or `undefined` for a fluid one. */
  readonly width?: string;
  /** The adaptive height's floor in pixels, below which the display cannot be read; defaults to `3rem`. */
  readonly minHeight?: number;
}

/** A mounted display frame. */
export interface DisplayFrameHandle {
  /** The frame: mount the canvas stage in it. */
  readonly frame: HTMLElement;
  /** The hidden probe the palette is read from. */
  readonly probe: HTMLElement;
  /** Write the box onto the frame and the host. */
  setBox(box: DisplayBox): void;
  /** The palette for a frame drawn at `time` milliseconds: read again every half second, or at once after {@link invalidatePalette}. */
  palette(time: number, theme: DisplayTheme): DisplayPalette;
  /** Read the tokens again on the next {@link palette} call, after a theme or style change. */
  invalidatePalette(): void;
  /**
   * Run `changed` whenever what the display is drawn with does without its
   * data: a colour, by a token, a style sheet or the system's light and dark,
   * or a font, by its name or because it has loaded. A canvas keeps what it
   * was drawn with, so draw it again then; the palette is read anew. Returns
   * the release. An Element watches while it is connected: the page keeps
   * whatever listens to the system's scheme, with all that hangs on it.
   */
  watch(changed: () => void): () => void;
  /** Remove the frame, its probe and style, and any width it wrote on the host, and end every {@link watch}. */
  destroy(): void;
}

/**
 * Build the frame in `root` with its probe and stylesheet. The parts are
 * `<tag>-frame` (with the shared word `frame`) and `<tag>-palette`; the
 * caller mounts its canvas stage inside {@link DisplayFrameHandle.frame}.
 */
export function mountDisplayFrame(root: ShadowRoot, options: DisplayFrameOptions): DisplayFrameHandle {
  const document = root.ownerDocument;
  const host = root.host as HTMLElement;
  const style = document.createElement('style');
  style.textContent = displayFrameStyle(options);
  const frame = document.createElement('div');
  frame.className = 'frame';
  frame.setAttribute('part', `frame ${options.tag}-frame`);
  const probe = document.createElement('span');
  probe.className = 'palette';
  probe.setAttribute('part', `${options.tag}-palette`);
  probe.setAttribute('aria-hidden', 'true');
  frame.append(probe);
  root.append(style, frame);

  // In a small frame the default vertical padding gives its room to the drawing. The frame is measured, since a padding
  // cannot follow a height in per cent: its own percentages count the width. The border box does not change with it.
  const pad = FRAME_TOKENS.padding.fallback;
  const fitPadding = () => {
    const room = Math.max(0, frame.offsetHeight - DISPLAY_FRAME_LEAST) / 2;
    frame.style.setProperty('--wui-display-padding', `min(${room}px,${pad}) ${pad}`);
  };
  const Observer = document.defaultView?.ResizeObserver;
  const observer = Observer && new Observer(fitPadding);
  observer?.observe(frame, {box: 'border-box'});

  let wroteWidth = false;
  let cached = defaultDisplayPalette();
  let readAt = -Infinity;
  let dirty = true;
  const watches = new Set<() => void>();
  return {
    frame,
    probe,
    setBox(box) {
      frame.style.setProperty('--wui-display-aspect', String(Number.isFinite(box.aspect) && box.aspect > 0 ? box.aspect : 3));
      if (box.height !== undefined) {
        // A height the host fixed is the frame's, small or not (DEC-099).
        frame.style.setProperty('--wui-display-height', box.height);
        frame.style.setProperty('--wui-display-max-height', box.height);
        frame.style.setProperty('--wui-display-min-height', '0px');
      } else {
        frame.style.removeProperty('--wui-display-height');
        frame.style.setProperty('--wui-display-max-height', SIZE_CAPS[box.size] ?? SIZE_CAPS.md);
        if (box.minHeight !== undefined && Number.isFinite(box.minHeight)) frame.style.setProperty('--wui-display-min-height', `${Math.max(0, box.minHeight)}px`);
        else frame.style.removeProperty('--wui-display-min-height');
      }
      // Only a width this frame wrote is ever removed again, so an author's own inline width survives.
      if (box.width !== undefined) {
        host.style.setProperty('width', box.width);
        wroteWidth = true;
      } else if (wroteWidth) {
        host.style.removeProperty('width');
        wroteWidth = false;
      }
      // The browser tells of the new size in the next frame only; the stage paints before that.
      fitPadding();
    },
    palette(time, theme) {
      if (dirty || cached.theme !== theme || !(time - readAt < PALETTE_REFRESH_MS)) {
        dirty = false;
        readAt = time;
        cached = readDisplayPalette(theme, probe, frame);
      }
      return cached;
    },
    invalidatePalette() {
      dirty = true;
    },
    watch(changed) {
      const heard = () => { dirty = true; changed(); };
      // Nobody heard what changed before.
      dirty = true;
      const releaseColors = onColorChange(probe, heard);
      // The probe's words have another size when a font changes or has loaded.
      const view = document.defaultView, letters = view?.ResizeObserver && new view.ResizeObserver(heard);
      letters?.observe(probe);
      const release = () => { releaseColors(); letters?.disconnect(); watches.delete(release); };
      watches.add(release);
      return release;
    },
    destroy() {
      observer?.disconnect();
      for (const release of watches) release();
      if (wroteWidth) host.style.removeProperty('width');
      wroteWidth = false;
      style.remove();
      frame.remove();
    },
  };
}
