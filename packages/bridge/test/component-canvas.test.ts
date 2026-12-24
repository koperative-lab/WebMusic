// @vitest-environment jsdom
// A picture drawn by code and a list of numbers drawn, in a component's
// interface (DEC-144, DEC-146): each box is shown by its control, and a
// drawing is lent its canvas, off the page when the browser can.
import {afterEach, describe, expect, it, vi} from 'vitest';
import {ModuleAudioEnvironment, parseModuleProject} from '@webmusic/kernel/module';
import type {ScriptWorkerLike} from '@webmusic/kernel/message';
import {controlKindOf, controlSize} from '../src/component';
import {mountComponent, type ComponentHandle} from '../src/component/element';
import {FakeAudioContext} from '../../../test/web-audio';

const handles: ComponentHandle[] = [];
afterEach(() => { for (const handle of handles.splice(0)) handle.destroy(); document.body.replaceChildren(); vi.restoreAllMocks(); });

function worker() {
  const sent: {type?: string}[] = [];
  const made: ScriptWorkerLike = {onmessage: null, onerror: null, postMessage: data => { sent.push(data as {type?: string}); }, terminate: () => {}};
  return {sent, made};
}

describe('drawn boxes in a component (DEC-144, DEC-146)', () => {
  it('shows a plot and a canvas in the interface, the canvas lent to the drawing off the page', async () => {
    expect([controlKindOf({plugin: {id: 'webmusic.plot'}, config: {}}), controlKindOf({plugin: {id: 'webmusic.canvas'}, config: {}})]).toEqual(['plot', 'canvas']);
    expect(controlSize('canvas', {width: 240, height: 120})).toEqual({width: 240, height: 120});
    const offscreen = {};
    const transfer = vi.fn(() => offscreen);
    (HTMLCanvasElement.prototype as unknown as {transferControlToOffscreen: unknown}).transferControlToOffscreen = transfer;
    const {sent, made} = worker();
    const host = document.createElement('div');
    document.body.append(host);
    const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'drawn', contexts: [{id: 'root'}],
      modules: [
        {id: 'plot', contextId: 'root', label: 'plot bars', plugin: {id: 'webmusic.plot', version: '1.0.0'}, config: {mode: 'bars', values: [0.2, 0.8]}},
        {id: 'draw', contextId: 'root', label: 'canvas', plugin: {id: 'webmusic.canvas', version: '1.0.0'}, config: {width: 160, height: 80}},
      ],
      layout: {modules: [], presentation: [{moduleId: 'plot', x: 0, y: 0, width: 192, height: 96}, {moduleId: 'draw', x: 200, y: 0, width: 160, height: 80}]}});
    const handle = mountComponent(host, project, {audio: new ModuleAudioEnvironment({context: new FakeAudioContext().native}), modules: {createScriptWorker: () => made}});
    handles.push(handle);
    await handle.ready;
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(host.querySelectorAll('[part~="plot-mark"]').length + (host.shadowRoot?.querySelectorAll('[part~="plot-mark"]').length ?? 0)).toBeGreaterThan(0);
    const root = host.shadowRoot ?? host;
    expect(root.querySelector('[part~="canvas-area"]')).not.toBeNull();
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(sent.find(item => item.type === 'canvas')).toMatchObject({type: 'canvas', canvas: offscreen});
    // Once its code says that it takes a pointer, the drawing is a button that a key presses, in the middle until the arrows move the point.
    made.onmessage!({data: {type: 'loaded', pointer: true}} as never);
    const box = root.querySelector<HTMLElement>('[part~="canvas-root"]')!;
    expect([box.getAttribute('role'), box.tabIndex]).toEqual(['button', 0]);
    for (const [type, key] of [['keydown', ' '], ['keyup', ' '], ['keydown', 'ArrowRight']] as const) box.dispatchEvent(new KeyboardEvent(type, {key, bubbles: true, cancelable: true}));
    expect(sent.filter(item => item.type === 'pointer')).toMatchObject([
      {event: {type: 'down', id: -1, kind: 'keyboard', x: 96, y: 48, pressed: true}}, {event: {type: 'up', id: -1, x: 96, y: 48, pressed: false}}, {event: {type: 'move', pressed: false}}]);
    delete (HTMLCanvasElement.prototype as unknown as {transferControlToOffscreen?: unknown}).transferControlToOffscreen;
  });
});
