import assert from 'node:assert/strict';
import test from 'node:test';
import {appPageExemptions, componentSurfaceExemptions, controlsToBreakUp, drawsItself, findOwnControls, scoreDrawingOwners, withoutComments} from './component-controls-policy.mjs';

const source = 'packages/score/src/view/render/example.ts';
const rules = (text, file = source) => findOwnControls(file, text).map((found) => `${found.line}:${found.rule}`);

test('finds a native form control created, written as markup or in JSX', () => {
  assert.deepEqual(rules("const button = document.createElement('button');"), ['1:form-control']);
  assert.deepEqual(rules('const field = owner.createElement("input");\nconst list = doc.createElement(`select`);'), ['1:form-control', '2:form-control']);
  assert.deepEqual(rules("host.innerHTML = '<textarea rows=2></textarea>';"), ['1:form-control']);
  assert.deepEqual(rules('return (\n  <div>\n    <button type="button" onClick={go} />\n  </div>\n);'), ['3:form-control']);
});

test('finds a widget role given to a node of its own', () => {
  assert.deepEqual(rules("knob.setAttribute('role', 'slider');"), ['1:widget-role']);
  assert.deepEqual(rules("cell.role = 'switch';"), ['1:widget-role']);
  assert.deepEqual(rules('<div role="slider" tabIndex={0} />'), ['1:widget-role']);
  assert.deepEqual(rules("<div role={seekable ? 'slider' : undefined} />"), ['1:widget-role']);
});

test('finds an icon drawn on the kit\'s grid and a node made editable as text', () => {
  assert.deepEqual(rules('const icon = `<svg viewBox="0 0 24 24"><path d="M7 5v14"/></svg>`;'), ['1:own-icon']);
  assert.deepEqual(rules('title.contentEditable = "true";'), ['1:text-editing']);
});

test('leaves what composes the kit, reads a role or draws music alone', () => {
  const clean = [
    "import {mountButton, mountToggle} from '@webmusic/ui/controls';",
    "const handle = mountButton(place, binding, {glyph: 'undo'});",
    "const cell = handle.element.querySelector<HTMLButtonElement>('button');",
    "if (node.getAttribute('role') === 'slider') rename(node);",
    "const span = document.createElement('span');",
    "svg.setAttribute('viewBox', `0 0 ${width} ${height}`);",
    "root.setAttribute('role', 'toolbar');",
    "surface.setAttribute('role', 'img');",
  ].join('\n');
  assert.deepEqual(rules(clean), []);
});

test('ignores comments, keeping the lines where they were', () => {
  const text = [
    '// The old toolbar drew a <button> with an icon on viewBox="0 0 24 24".',
    '/* It gave the track role="slider";',
    "   and createElement('input') for the tempo. */",
    "const url = 'https://example.test/<button>';",
    "const later = document.createElement('button');",
  ].join('\n');
  assert.equal(withoutComments(text).split('\n').length, 5);
  assert.deepEqual(rules(text), ['4:form-control', '5:form-control']);
});

test('exempts only the reviewed surface, for its own rule and detail', () => {
  const [row] = componentSurfaceExemptions;
  assert.ok(row.reason.length > 20);
  const surface = "<div role={player && seekOnClick ? 'slider' : undefined} />";
  assert.deepEqual(rules(surface, row.source), []);
  // The same source gets no pass for another role or for a control of its own.
  assert.deepEqual(rules("<div role={open ? 'switch' : undefined} />", row.source), ['1:widget-role']);
  assert.deepEqual(rules('<button type="button" />', row.source), ['1:form-control']);
  // And no other source shares it.
  assert.deepEqual(rules(surface), ['1:widget-role']);
});

test('finds what a Score element, renderer or React view draws itself (DEC-156)', () => {
  const render = 'packages/score/src/view/render/example.ts';
  for (const text of [
    "const svg = document.createElementNS(SVG, 'svg');",
    "const canvas = document.createElement('canvas');",
    "const context = canvas.getContext('2d');",
    'context.fillText(label, x, y);',
    "host.innerHTML = '<svg viewBox=\"0 0 10 10\"></svg>';",
    'return <rect x={0} width={4} />;',
    "import {Stave} from 'vexflow/bravura';",
  ]) assert.equal(drawsItself(render, text), true, text);
  for (const text of [
    "import {mountKeyboard} from '@webmusic/ui/pitch';",
    'const now = this.host.getContext()?.currentTime;',
    "// The old staff was a <svg> engraved with VexFlow.\nconst span = document.createElement('span');",
  ]) assert.equal(drawsItself(render, text), false, text);
  // Only the element, render and React layers are read: MusicXML's <line> is not a drawing.
  assert.equal(drawsItself('packages/score/src/io/formats/musicxml/parser.ts', "requireNumber(line, '<clef><line>');"), false);
  assert.equal(drawsItself('packages/score/src/analyze/element/internal/display/new.ts', 'context.arc(0, 0, 1, 0, 6);'), true);
});

test('lists each Score drawing with what it draws', () => {
  for (const [source, reason] of Object.entries(scoreDrawingOwners)) {
    assert.match(source, /^packages\/score\/src\//);
    assert.ok(reason.length > 30, source);
  }
  // The staff of sounding notes and the grid's keys and ruler are the kit's now.
  assert.equal('packages/score/src/view/render/pitch-staff.ts' in scoreDrawingOwners, false);
});

test('an app page\'s cases and the debt to break up pass only their own rows', () => {
  for (const row of [...appPageExemptions, ...controlsToBreakUp]) assert.ok(row.reason.length > 20, row.source);
  const page = 'bridges/score-audio/src/app/mount.ts';
  assert.deepEqual(rules("element.setAttribute('role', 'button');", page), []);
  assert.deepEqual(rules("element.setAttribute('role', 'slider');", page), ['1:widget-role']);
  const view = 'bridges/score-audio/src/component/arrangement-view.ts';
  assert.deepEqual(rules("document.createElement('button');", view), []);
  // The arrangement view gets no pass for a control it does not draw yet.
  assert.deepEqual(rules("document.createElement('select');", view), ['1:form-control']);
  assert.deepEqual(rules("document.createElement('button');"), ['1:form-control']);
});
