// The words a drawing shows are read from what its code writes: a word counts
// where some of it is on the canvas and nothing has covered it, wherever the
// pen was moved to.
import vm from 'node:vm';
import {afterEach, describe, expect, it} from 'vitest';
import {ManualMessageClock, moduleControlOf, parseMessage} from '../src/module';
import {Drawing, type ScriptWorkerLike} from '../src/message';

function drawWorker(source: string): ScriptWorkerLike {
  const worker: ScriptWorkerLike = {onmessage: null, onerror: null, terminate() {},
    postMessage: (data: unknown) => { queueMicrotask(() => (global.onmessage as ((event: {data: unknown}) => void) | null)?.({data})); }};
  const global: Record<string, unknown> = {console, queueMicrotask, Math, postMessage: (data: unknown) => queueMicrotask(() => worker.onmessage?.({data: structuredClone(data)}))};
  global.self = global;
  vm.runInContext(source, vm.createContext(global));
  return worker;
}

/** A pen that keeps its state as a canvas's does and paints nothing. Its letters are 6 wide and, from their baseline, 8 up and 2 down. */
class Pen {
  font = '10px sans-serif'; fillStyle: unknown = '#000000'; strokeStyle: unknown = '#000000'; globalAlpha = 1; globalCompositeOperation = 'source-over'; lineWidth = 1;
  at = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};
  readonly #saved: object[] = [];
  getTransform() { return {...this.at}; }
  setTransform(a: number, b: number, c: number, d: number, e: number, f: number) { this.at = {a, b, c, d, e, f}; }
  transform(a: number, b: number, c: number, d: number, e: number, f: number) {
    const at = this.at;
    this.at = {a: at.a * a + at.c * b, b: at.b * a + at.d * b, c: at.a * c + at.c * d, d: at.b * c + at.d * d, e: at.a * e + at.c * f + at.e, f: at.b * e + at.d * f + at.f};
  }
  translate(x: number, y: number) { this.transform(1, 0, 0, 1, x, y); }
  scale(x: number, y: number) { this.transform(x, 0, 0, y, 0, 0); }
  rotate(turn: number) { this.transform(Math.cos(turn), Math.sin(turn), -Math.sin(turn), Math.cos(turn), 0, 0); }
  save() { this.#saved.push({at: this.at, fillStyle: this.fillStyle, globalAlpha: this.globalAlpha, globalCompositeOperation: this.globalCompositeOperation}); }
  restore() { Object.assign(this, this.#saved.pop()); }
  measureText(text: string) { const width = text.length * 6; return {width, actualBoundingBoxLeft: 0, actualBoundingBoxRight: width, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2}; }
  fillText() {} strokeText() {} fillRect() {} clearRect() {} beginPath() {} rect() {} roundRect() {} clip() {} fill() {} drawImage() {}
  createLinearGradient() { return {addColorStop() {}}; }
}
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };

const made: Drawing[] = [];
afterEach(() => { for (const each of made.splice(0)) each.dispose(); });
/** What a canvas of 100 × 50 shows after each of `frames` frames of `draw`, whose body is given: the words, or with `places` where they are too. */
async function reads(body: string, {frames = 1, ratio = 1, places = false}: {readonly frames?: number; readonly ratio?: number; readonly places?: boolean} = {}) {
  const failures: unknown[] = [];
  const drawing = new Drawing({clock: new ManualMessageClock(0), createWorker: drawWorker, print: () => {}, onError: error => failures.push(error),
    code: `let n = 0; function draw(ctx, {width, height}) { n += 1; ${body} }`});
  made.push(drawing);
  const surface = moduleControlOf(drawing)!.surface!, pen = new Pen();
  surface.attach({transferControlToOffscreen: () => ({width: 0, height: 0, getContext: () => pen})}, {width: 100, height: 50, ratio});
  const found = [];
  for (let frame = 0; frame < frames; frame++) {
    surface.frame();
    await settle();
    const {texts} = (await drawing.read())!;
    found.push(places ? texts : texts.map(({text}) => text));
  }
  expect(failures).toEqual([]);
  return frames === 1 ? found[0] : found;
}

describe('the words a drawing shows', () => {
  it('are those on the canvas: one beyond an edge is not there, and one that an edge cuts is', async () => {
    // The canvas is 100 × 50; "inside" is 36 wide.
    expect(await reads(`ctx.fillText('inside', 10, 20);
      ctx.fillText('left', -30, 20); ctx.fillText('right', 101, 20); ctx.fillText('above', 10, -3); ctx.fillText('below', 10, 60);
      ctx.fillText('cut left', -30, 30); ctx.fillText('cut right', 95, 30); ctx.fillText('cut top', 10, 2); ctx.fillText('cut bottom', 50, 55);`))
      .toEqual(['inside', 'cut left', 'cut right', 'cut top', 'cut bottom']);
  });

  it('go with what scrolls them away: credits, lyrics, a list', async () => {
    const lines = await reads(`ctx.fillText('line ' + n, 10, 45); if (n > 1) for (let i = 1; i < n; i++) ctx.fillText('line ' + i, 10, 45 - 15 * (n - i));`, {frames: 6});
    expect(lines).toEqual([['line 1'], ['line 2', 'line 1'], ['line 3', 'line 1', 'line 2'], ['line 4', 'line 1', 'line 2', 'line 3'],
      ['line 5', 'line 2', 'line 3', 'line 4'], ['line 6', 'line 3', 'line 4', 'line 5']]);
  });

  it('are where the pen was moved to, in CSS pixels', async () => {
    const body = `ctx.save(); ctx.translate(40, 30); ctx.fillText('moved', -20, -10); ctx.fillText('out', 70, 0); ctx.restore();
      ctx.save(); ctx.translate(-200, 0); ctx.fillText('back', 210, 40); ctx.fillText('gone', 20, 40); ctx.restore();
      ctx.save(); ctx.scale(2, 2); ctx.fillText('twice', 5, 20); ctx.fillText('beyond', 60, 10); ctx.restore();
      ctx.save(); ctx.translate(90, 45); ctx.rotate(-Math.PI / 2); ctx.fillText('up', 0, 0); ctx.fillText('over', 60, 0); ctx.restore();`;
    const found = [{text: 'moved', x: 20, y: 20}, {text: 'back', x: 10, y: 40}, {text: 'twice', x: 10, y: 40}, {text: 'up', x: 90, y: 45}];
    // One word at one place: the newer is read.
    found.splice(1, 1);
    expect(await reads(body, {places: true})).toEqual(found);
    expect(await reads(body, {places: true, ratio: 2})).toEqual(found);
  });

  it('are not those a turned pen writes beside the canvas, though the box around them meets it', async () => {
    // From below the corner up and to the right, along it: its box covers the corner, its letters do not.
    expect(await reads(`ctx.translate(90, 75); ctx.rotate(-Math.PI / 4); ctx.fillText('along the corner', 0, 0);`)).toEqual([]);
    expect(await reads(`ctx.translate(60, 60); ctx.rotate(-Math.PI / 4); ctx.fillText('across the corner', 0, 0);`)).toEqual(['across the corner']);
  });

  it('are cut by the panel they are clipped to', async () => {
    expect(await reads(`ctx.save(); ctx.beginPath(); ctx.rect(20, 10, 60, 20); ctx.clip();
      for (const [index, name] of ['first', 'second', 'third', 'fourth'].entries()) ctx.fillText(name, 25, 8 + 12 * index);
      ctx.fillText('beside', 82, 20); ctx.restore(); ctx.fillText('title', 82, 20);`)).toEqual(['second', 'third', 'title']);
  });

  it('go when something covers all of them, and stay while a part shows', async () => {
    expect(await reads(`ctx.fillText('one', 10, 10); ctx.fillText('two', 10, 30); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 20, 100, 30);`)).toEqual(['one']);
    // Half of it, then the other half.
    expect(await reads(`if (n === 1) ctx.fillText('halved', 10, 20); else { ctx.fillStyle = '#ffffff'; ctx.fillRect(n === 2 ? 0 : 27, 0, 30, 50); }`, {frames: 3})).toEqual([['halved'], ['halved'], []]);
    // A pen that was moved covers where it is.
    expect(await reads(`ctx.fillText('one', 10, 10); ctx.fillText('two', 10, 40); ctx.translate(0, 30); ctx.clearRect(0, 0, 100, 20);`)).toEqual(['one']);
    expect(await reads(`ctx.fillText('one', 10, 10); ctx.fillText('two', 10, 40); ctx.beginPath(); ctx.roundRect(0, 25, 100, 25, 4); ctx.fillStyle = '#ffffff'; ctx.fill();`)).toEqual(['one']);
    // What draws an outline, or in clear ink, covers nothing.
    expect(await reads(`ctx.fillText('one', 10, 10); ctx.fillStyle = 'rgba(0, 0, 0, 0)'; ctx.fillRect(0, 0, 100, 50);`)).toEqual(['one']);
  });

  it('fade with a trail: a faint ground, however its faintness is said, takes them in the frames it needs', async () => {
    // Half of what was there is left by each frame: after five there is a thirtieth.
    for (const ground of [`ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'; ctx.fillRect(0, 0, 100, 50);`, `ctx.save(); ctx.globalAlpha = 0.5; ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 100, 50); ctx.restore();`]) {
      const found = await reads(`${ground} ctx.fillStyle = '#000000'; if (n === 1) ctx.fillText('note', 10, 20);`, {frames: 7}) as string[][];
      expect(found.map(words => words.length)).toEqual([1, 1, 1, 1, 1, 0, 0]);
    }
    expect(await reads(`ctx.globalAlpha = 0.02; ctx.fillText('ghost', 10, 20); ctx.globalAlpha = 1; ctx.fillStyle = 'rgba(0, 0, 0, 0)'; ctx.fillText('clear', 50, 20);`)).toEqual([]);
  });

  it('are one word where it moves a little each frame without being cleared, as over a ground nobody can tell', async () => {
    expect(await reads(`ctx.drawImage({width: 0, height: 0}, 0, 0); ctx.fillText('Bar 12', 10 + n, 20);`, {frames: 3, places: true}))
      .toEqual([[{text: 'Bar 12', x: 11, y: 20}], [{text: 'Bar 12', x: 12, y: 20}], [{text: 'Bar 12', x: 13, y: 20}]]);
  });

  it('are gone when the canvas is given another size', async () => {
    const drawing = new Drawing({clock: new ManualMessageClock(0), createWorker: drawWorker, print: () => {}, code: 'function draw() {} let pen; function setup(ctx) { pen = ctx; ctx.fillText("ready", 10, 20); } function bang() { pen.fillText("again", 10, 20); }'});
    made.push(drawing);
    const surface = moduleControlOf(drawing)!.surface!, pen = new Pen(), words = async () => (await drawing.read())!.texts.map(({text}) => text);
    surface.attach({transferControlToOffscreen: () => ({width: 0, height: 0, getContext: () => pen})}, {width: 100, height: 50});
    await settle();
    expect(await words()).toEqual(['ready']);
    surface.resize!({width: 100, height: 60});
    expect(await words()).toEqual([]);
    drawing.inputs.control.receive(parseMessage('bang'));
    expect(await words()).toEqual(['again']);
  });
});
