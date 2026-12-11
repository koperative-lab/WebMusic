// Every control a package Component shows is an object of the UI Kit
// (DEC-110; the last hand-built ones were broken up under DEC-131–135).
// Score, Audio and Bridge source — Elements, renderers, React wrappers and
// demos — composes the kit's objects from `@webmusic/ui`: it creates no native
// form control, gives none of its own nodes a widget role, draws no icon of
// its own on the kit's 24-unit grid and makes no node editable as text. The
// UI Kit itself and the Kernel are not scanned: the kit is where objects are
// made, and the Kernel draws nothing.

import {readdirSync, readFileSync} from 'node:fs';
import path from 'node:path';

/** Source directories whose controls must come from the UI Kit. */
export const componentControlRoots = Object.freeze(['packages/score/src', 'packages/audio/src', 'bridges/score-audio/src']);

const FORM_TAGS = 'button|input|select|textarea';
const WIDGET_ROLES = 'button|checkbox|combobox|listbox|menu|menuitem|menuitemcheckbox|menuitemradio|option|radio|radiogroup|slider|spinbutton|switch|tab|tablist|textbox';

const rules = Object.freeze([
  {rule: 'form-control', pattern: new RegExp(String.raw`\bcreateElement(?:NS)?\(\s*(?:[^,()]*,\s*)?['"\`](${FORM_TAGS})['"\`]`, 'g'),
    say: (match) => `creates a native <${match[1]}>`},
  {rule: 'form-control', pattern: new RegExp(String.raw`<(${FORM_TAGS})\b`, 'g'), say: (match) => `writes a native <${match[1]}>`},
  {rule: 'widget-role', pattern: new RegExp(String.raw`\bsetAttribute\(\s*['"]role['"]\s*,\s*['"](${WIDGET_ROLES})['"]`, 'g'),
    say: (match) => `gives its own node the role "${match[1]}"`},
  {rule: 'widget-role', pattern: new RegExp(String.raw`\.role\s*=\s*['"](${WIDGET_ROLES})['"]`, 'g'), say: (match) => `gives its own node the role "${match[1]}"`},
  {rule: 'widget-role', pattern: new RegExp(String.raw`\brole\s*=\s*\{?[^}\n>]*?['"](${WIDGET_ROLES})['"]`, 'g'),
    say: (match) => `gives its own node the role "${match[1]}"`},
  {rule: 'own-icon', pattern: /0 0 24 24/g, say: () => 'draws an icon of its own on the 24-unit grid'},
  {rule: 'text-editing', pattern: /\bcontent[Ee]ditable\b/g, say: () => 'makes a node editable as text'},
]);

/**
 * Reviewed musical surfaces. A surface is the music itself — a waveform, a
 * piano roll — that a click or a key acts on, as `<score-grid>`'s piano roll
 * owns its keys; it is not a control a kit object could stand in for. Each
 * row names one source, one rule and one detail, with its reason.
 */
export const componentSurfaceExemptions = Object.freeze([
  Object.freeze({
    source: 'packages/audio/src/react/views.tsx',
    rule: 'widget-role',
    detail: 'gives its own node the role "slider"',
    reason: 'WaveformView, SpectrogramView and PitchView are the drawing itself; with a player, a click on one and its arrow keys move the playhead, and the role says so.',
  }),
]);

/**
 * What an app's page does that is no Component's control (DEC-142): the page
 * is its author's layout of boxes, text and images, not a drawing of the
 * packages. Each row names one source, one rule and one detail, with its
 * reason, as a surface's does.
 */
export const appPageExemptions = Object.freeze([
  Object.freeze({
    source: 'bridges/score-audio/src/app/mount.ts',
    rule: 'widget-role',
    detail: 'gives its own node the role "button"',
    reason: 'A box, text or image the app\'s author made pressable takes the role so a key reaches it and a reader names it; it is the author\'s node, not a control the page draws.',
  }),
  Object.freeze({
    source: 'bridges/score-audio/src/app/document.ts',
    rule: 'form-control',
    detail: 'creates a native <input>',
    reason: 'A hidden file input whose only use is to open the browser\'s own file picker for an app\'s document; nothing is shown on the page.',
  }),
]);

/**
 * Controls a Component still draws itself because it was written on `dev`
 * before DEC-136's check reached it, when the two lines of work were merged
 * on 2026-12-10. Each is debt, not a review: open work in STATUS UIKIT-01,
 * to be composed from the kit's objects and its row removed. Any other
 * control of the same source still fails.
 */
export const controlsToBreakUp = Object.freeze([
  ...[
    ['own-icon', 'draws an icon of its own on the 24-unit grid'],
    ['form-control', 'creates a native <button>'],
    ['widget-role', 'gives its own node the role "listbox"'],
    ['widget-role', 'gives its own node the role "option"'],
  ].map(([rule, detail]) => Object.freeze({
    source: 'bridges/score-audio/src/component/arrangement-view.ts', rule, detail,
    reason: '<arrangement-view> (DEC-145) draws its toolbar, its icons and its list of tracks itself; the kit\'s buttons, glyphs and list are to take their place.',
  })),
]);

/** Every row that lets a control pass: reviewed surfaces, an app's page, and the debt still to break up. */
const passes = () => [...componentSurfaceExemptions, ...appPageExemptions, ...controlsToBreakUp];

/** Text with its comments blanked, keeping every line where it was. */
export function withoutComments(text) {
  let out = '';
  let quote;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    const next = text[index + 1];
    if (quote) {
      out += char;
      if (char === '\\') { out += next ?? ''; index += 1; } else if (char === quote) quote = undefined;
      continue;
    }
    if (char === '/' && next === '*') {
      const end = text.indexOf('*/', index + 2);
      const stop = end === -1 ? text.length : end + 2;
      out += text.slice(index, stop).replace(/[^\n]/g, ' ');
      index = stop - 1;
      continue;
    }
    if (char === '/' && next === '/') {
      const end = text.indexOf('\n', index);
      const stop = end === -1 ? text.length : end;
      out += ' '.repeat(stop - index);
      index = stop - 1;
      continue;
    }
    if (char === '\'' || char === '"' || char === '`') quote = char;
    out += char;
  }
  return out;
}

/** Every place `source` builds a control of its own, as `{source, line, rule, detail}`. */
export function findOwnControls(source, text) {
  const code = withoutComments(text);
  const found = [];
  const seen = new Set();
  for (const {rule, pattern, say} of rules) {
    pattern.lastIndex = 0;
    for (let match = pattern.exec(code); match; match = pattern.exec(code)) {
      const line = code.slice(0, match.index).split('\n').length;
      const detail = say(match);
      const key = `${line}\0${rule}\0${detail}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (passes().some((row) => row.source === source && row.rule === rule && row.detail === detail)) continue;
      found.push({source, line, rule, detail});
    }
  }
  return found.sort((a, b) => a.line - b.line);
}

/** Scan every TypeScript source under the component-control roots of `repositoryRoot`. */
export function scanComponentControls(repositoryRoot) {
  const found = [];
  const walk = (directory) => {
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) walk(absolute);
      else if (/\.(?:ts|tsx|mts)$/.test(entry.name) && !entry.name.endsWith('.d.ts')) {
        const source = path.relative(repositoryRoot, absolute).replaceAll(path.sep, '/');
        found.push(...findOwnControls(source, readFileSync(absolute, 'utf8')));
      }
    }
  };
  for (const directory of componentControlRoots) walk(path.join(repositoryRoot, ...directory.split('/')));
  return found;
}

/** The exemptions that no longer match anything, so a stale row cannot hide a later control. */
export function unusedSurfaceExemptions(repositoryRoot) {
  return passes().filter((row) => {
    const text = readFileSync(path.join(repositoryRoot, ...row.source.split('/')), 'utf8');
    const code = withoutComments(text);
    return !rules.some(({rule, pattern, say}) => {
      if (rule !== row.rule) return false;
      pattern.lastIndex = 0;
      for (let match = pattern.exec(code); match; match = pattern.exec(code)) if (say(match) === row.detail) return true;
      return false;
    });
  });
}

// ---------------------------------------------------------------------------
// What Score draws itself (DEC-156)
// ---------------------------------------------------------------------------

/**
 * A Score source draws when it creates an SVG node or a canvas, paints on a
 * 2D context, writes SVG markup or engraves with VexFlow. Only the element,
 * render and React layers are read: the code-only layers draw nothing by the
 * architecture rules, and MusicXML's `<line>` is not a drawing.
 */
const DRAWING = /createElementNS\(|createElement\(\s*['"`]canvas['"`]\)|\.getContext\(\s*['"`](?:2d|webgl2?|bitmaprenderer)['"`]|\.(?:fillRect|strokeRect|fillText|strokeText|arc|arcTo|ellipse|bezierCurveTo|quadraticCurveTo|lineTo)\(|<(?:svg|path|rect|circle|line|polyline|polygon|ellipse)\b|from\s+['"]vexflow/;
const DRAWING_LAYERS = /^packages\/score\/src\/(?:.+\/)?(?:element|render|react)\//;

const ANALYSIS = 'An analysis display of DEC-113, which the owner kept in Score on 2026-12-05: it paints its subject on the UI Kit\'s canvas stage, whose frame, slider and status are the kit\'s.';
const ENGRAVING = 'Notation engraved from the score — the domain view itself, kept in Score on 2026-12-05.';
const ROLL = 'Notes drawn on a time axis from the score — the domain view itself, kept in Score on 2026-12-05.';

/**
 * The Score sources that draw, each with what it draws. Everything else a
 * Score Component shows — controls, keys, rulers, staves of sounding notes,
 * status — is an object of the UI Kit; a new drawing in Score is either added
 * here with its reason or composed from the kit instead.
 */
export const scoreDrawingOwners = Object.freeze({
  'packages/score/src/analyze/render/chord-circles.ts': ANALYSIS,
  'packages/score/src/analyze/render/chord-displays.ts': ANALYSIS,
  'packages/score/src/analyze/render/draw.ts': ANALYSIS,
  'packages/score/src/analyze/render/interval-displays.ts': ANALYSIS,
  'packages/score/src/analyze/render/rhythm-displays.ts': ANALYSIS,
  'packages/score/src/analyze/render/scale-displays.ts': ANALYSIS,
  'packages/score/src/react/views.tsx': 'The SVG a React view hands its renderer to draw the score into; it draws nothing itself.',
  'packages/score/src/view/render/annotations.ts': `Expression marks of the score on its views. ${ENGRAVING}`,
  'packages/score/src/view/render/renderers/staff.ts': ENGRAVING,
  'packages/score/src/view/render/renderers/staff-barlines.ts': ENGRAVING,
  'packages/score/src/view/render/renderers/staff-directions.ts': ENGRAVING,
  'packages/score/src/view/render/renderers/tab.ts': `Tablature. ${ENGRAVING}`,
  'packages/score/src/view/render/renderers/piano-roll.ts': ROLL,
  'packages/score/src/view/render/renderers/waterfall.ts': ROLL,
  'packages/score/src/view/render/renderers/svg.ts': `The SVG shapes the piano roll and waterfall share. ${ROLL}`,
  'packages/score/src/view/render/score-visualizer.ts': 'The SVG a view mounts its renderer into; it draws nothing itself.',
  'packages/score/src/view/render/thumbnail.ts': `A whole score's notes in miniature. ${ROLL}`,
  'packages/score/src/view/render/live-notes.ts': 'The notes just played on a time axis — the domain view itself, as the piano roll and waterfall are (DEC-170); it paints on the UI Kit\'s canvas stage, whose frame and status are the kit\'s.',
  'packages/score/src/view/render/score-grid.ts': `The piano roll's notes, rows, bar lines and velocity stems. ${ROLL} Its keys, ruler and controls are the kit's (DEC-134, DEC-137, DEC-138).`,
});

/** Score sources that draw without a row, and rows whose source draws no longer. */
export function scoreDrawingProblems(repositoryRoot) {
  const problems = [];
  const drawing = new Set();
  const walk = (directory) => {
    for (const entry of readdirSync(directory, {withFileTypes: true})) {
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) { walk(absolute); continue; }
      if (!/\.(?:ts|tsx|mts)$/.test(entry.name) || entry.name.endsWith('.d.ts')) continue;
      const source = path.relative(repositoryRoot, absolute).replaceAll(path.sep, '/');
      if (DRAWING_LAYERS.test(source) && DRAWING.test(withoutComments(readFileSync(absolute, 'utf8')))) drawing.add(source);
    }
  };
  walk(path.join(repositoryRoot, 'packages', 'score', 'src'));
  for (const source of [...drawing].sort()) {
    if (!(source in scoreDrawingOwners)) problems.push(`${source} draws on its own; compose the UI Kit's object, or list it in scoreDrawingOwners with what it draws (DEC-156).`);
  }
  for (const source of Object.keys(scoreDrawingOwners)) {
    if (!drawing.has(source)) problems.push(`scoreDrawingOwners lists ${source}, which draws nothing any more; remove the row.`);
  }
  return problems;
}

/** Whether a Score source's text draws, for the policy's tests. */
export function drawsItself(source, text) {
  return DRAWING_LAYERS.test(source) && DRAWING.test(withoutComments(text));
}
