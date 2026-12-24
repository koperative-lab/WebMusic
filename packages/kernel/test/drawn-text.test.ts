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
  global.Path2D = Outline;
  global.OffscreenCanvas = class { getContext() { return new Pen(); } };
  vm.runInContext(source, vm.createContext(global));
  return worker;
}

/** A path as a canvas and a Path2D have one, of straight lines: an arc has 60 of them, a rounded corner is square. */
class Outline {
  at = {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0};
  lines: [number, number][][] = [];
  constructor(other?: Outline) { if (other instanceof Outline) this.lines = other.lines.map(line => [...line]); }
  beginPath() { this.lines = []; }
  moveTo(x: number, y: number) { this.lines.push([]); this.lineTo(x, y); }
  lineTo(x: number, y: number) {
    if (!this.lines.length) this.lines.push([]);
    const {a, b, c, d, e, f} = this.at;
    this.lines.at(-1)!.push([a * x + c * y + e, b * x + d * y + f]);
  }
  closePath() {}
  rect(x: number, y: number, width: number, height: number) { this.moveTo(x, y); this.lineTo(x + width, y); this.lineTo(x + width, y + height); this.lineTo(x, y + height); this.moveTo(x, y); }
  roundRect(x: number, y: number, width: number, height: number) { this.rect(x, y, width, height); }
  arc(x: number, y: number, radius: number, from: number, to: number) { for (let step = 0; step <= 60; step++) { const turn = from + (to - from) * step / 60; this.lineTo(x + radius * Math.cos(turn), y + radius * Math.sin(turn)); } }
  arcTo(x: number, y: number) { this.lineTo(x, y); }
  isPointInPath(...asked: [Outline, number, number] | [number, number]): boolean {
    const [path, px, py] = asked[0] instanceof Outline ? asked as [Outline, number, number] : [this, ...asked as [number, number]];
    // The path of a canvas is where its pen was; another is where the pen is now.
    const {a, b, c, d, e, f} = path === this ? {a: 1, b: 0, c: 0, d: 1, e: 0, f: 0} : this.at, area = a * d - b * c;
    const x = (d * (px - e) - c * (py - f)) / area, y = (a * (py - f) - b * (px - e)) / area;
    let turns = 0;
    for (const line of path.lines) line.forEach(([x1, y1], index) => {
      const [x2, y2] = line[(index + 1) % line.length]!;
      if (y1 <= y !== y2 <= y && x < x1 + (y - y1) / (y2 - y1) * (x2 - x1)) turns += y1 <= y ? 1 : -1;
    });
    return turns !== 0;
  }
}

/** A pen that keeps its state as a canvas's does and paints nothing. Its letters are 6 wide and, from their baseline, 8 up and 2 down. */
class Pen extends Outline {
  font = '10px sans-serif'; textAlign = 'left'; textBaseline = 'alphabetic'; fillStyle: unknown = '#000000'; strokeStyle: unknown = '#000000'; globalAlpha = 1; globalCompositeOperation = 'source-over'; lineWidth = 1;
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
  /** How many texts were measured, which takes longer than to draw them. */
  measured = 0;
  measureText(text: string) {
    this.measured++;
    const width = text.length * 6, left = {left: 0, center: 0.5, right: 1}[this.textAlign]! * width, up = {alphabetic: 8, top: 0, bottom: 10}[this.textBaseline]!;
    return {width, actualBoundingBoxLeft: left, actualBoundingBoxRight: width - left, actualBoundingBoxAscent: up, actualBoundingBoxDescent: 10 - up};
  }
  fillText() {} strokeText() {} fillRect() {} clearRect() {} clip() {} fill() {} drawImage() {}
  createLinearGradient() { return {addColorStop() {}}; }
}
const settle = async () => { for (let turn = 0; turn < 12; turn++) await new Promise(resolve => setTimeout(resolve, 0)); };

const made: Drawing[] = [];
afterEach(() => { for (const each of made.splice(0)) each.dispose(); });
/** What a canvas of 100 × 50 shows after each of `frames` frames of `draw`, whose body is given: the words, or with `places` where they are too. */
async function reads(body: string, {frames = 1, ratio = 1, places = false, setup = '', pen = new Pen()}: {readonly frames?: number; readonly ratio?: number; readonly places?: boolean; readonly setup?: string; readonly pen?: Pen} = {}) {
  const failures: unknown[] = [];
  const drawing = new Drawing({clock: new ManualMessageClock(0), createWorker: drawWorker, print: () => {}, onError: error => failures.push(error),
    code: `let n = 0; function setup(ctx) { ${setup} } function draw(ctx, {width, height}) { n += 1; ${body} }`});
  made.push(drawing);
  const surface = moduleControlOf(drawing)!.surface!;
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

  const CLIPS = {
    'a circle': 'ctx.beginPath(); ctx.arc(50, 25, 24, 0, Math.PI * 2); ctx.clip();',
    'two panels': 'ctx.beginPath(); ctx.rect(0, 0, 50, 50); ctx.rect(51, 0, 49, 50); ctx.clip();',
    'a card with corners drawn by arcs': 'ctx.beginPath(); ctx.moveTo(10, 2); ctx.arcTo(98, 2, 98, 48, 8); ctx.arcTo(98, 48, 2, 48, 8); ctx.arcTo(2, 48, 2, 2, 8); ctx.arcTo(2, 2, 98, 2, 8); ctx.closePath(); ctx.clip();',
    'a shape made for it': 'const shape = new Path2D(); shape.roundRect(2, 2, 96, 46, 8); ctx.clip(shape);',
    'a path made with a turned pen': 'ctx.beginPath(); for (let side = 0; side < 4; side++) { ctx.save(); ctx.translate(50, 25); ctx.rotate(side * Math.PI / 2); ctx.lineTo(24, 24); ctx.restore(); } ctx.closePath(); ctx.clip();',
    'a line through thousands of points': 'ctx.beginPath(); ctx.moveTo(2, 2); for (let x = 2; x < 98; x += 0.05) ctx.lineTo(x, 2); ctx.lineTo(98, 48); ctx.lineTo(2, 48); ctx.clip();',
  };
  it.each(Object.entries(CLIPS))('are covered inside %s, as by a gauge whose figure follows its needle', async (name, clip) => {
    const face = `ctx.fillStyle = '#eeeeee'; ctx.fillRect(0, 0, width, height); ctx.fillStyle = '#000000';`, figure = `ctx.fillText(String(n), 38 + 5 * (n % 4), 20 + 3 * (n % 5));`;
    // The clip is set for each frame, or once for all of them.
    if (name !== 'a line through thousands of points') expect(await reads(`ctx.save(); ${clip} ${face} ${figure} ctx.restore();`, {frames: 4})).toEqual([['1'], ['2'], ['3'], ['4']]);
    expect(await reads(`${face} ${figure}`, {frames: 4, setup: clip})).toEqual([['1'], ['2'], ['3'], ['4']]);
  });

  it('stay outside the clip that a ground was laid in, and go inside it', async () => {
    const written = `ctx.fillText('in', 44, 25); ctx.fillText('beside', 2, 48); ctx.fillText('across', 60, 25);`;
    expect(await reads(`${written} ${CLIPS['a circle']} ctx.clearRect(0, 0, width, height);`)).toEqual(['beside', 'across']);
    // What cannot be told lets them stay.
    expect(await reads(`${written} ${CLIPS['a line through thousands of points']} ctx.clearRect(0, 0, width, height);`)).toEqual(['in', 'beside', 'across']);
  });

  it('show in each part of a clip, not in the first alone', async () => {
    expect(await reads(`ctx.beginPath(); ctx.rect(0, 0, 40, 50); ctx.moveTo(96, 25); ctx.arc(76, 25, 20, 0, Math.PI * 2); ctx.clip();
      ctx.fillText('left', 5, 25); ctx.fillText('round', 62, 25); ctx.fillText('b', 45, 25); ctx.fillText('c', 90, 8);`)).toEqual(['left', 'round']);
  });

  it('are those in view of a long list that is written whole in each frame, which is hardly measured', async () => {
    const pen = new Pen();
    expect(await reads(`ctx.clearRect(0, 0, width, height); for (let i = 0; i < 1000; i++) ctx.fillText('line ' + i, 10, 20 + (i - 700) * 16);`, {frames: 2, pen}))
      .toEqual(Array(2).fill(['line 699', 'line 700', 'line 701', 'line 702']));
    expect(pen.measured).toBeLessThan(50);
    // A roll of 128 rows that are named at every bar, and then the title.
    expect(await reads(`for (let bar = 0; bar < 8; bar++) for (let row = 0; row < 128; row++) ctx.fillText(row + '.' + bar, 200 + bar * 30, row * 8 - 400); ctx.fillText('Arabesque', 20, 30);`)).toEqual(['Arabesque']);
  });

  it('are the last four hundred, where more show', async () => {
    const found = await reads(`for (let i = 0; i < 1000; i++) ctx.fillText('w' + i, i % 50 * 2, 5 + Math.floor(i / 50) * 2);`) as string[];
    expect(found).toEqual(Array.from({length: 400}, (_, i) => 'w' + (600 + i)));
  });

  it('are both read where two at one place lie beside each other, and the newer where it lies on the older', async () => {
    expect(await reads(`ctx.textAlign = 'right'; ctx.fillText('Tempo ', 40, 20); ctx.textAlign = 'left'; ctx.fillText('120 bpm', 40, 20);
      ctx.textAlign = 'center'; ctx.textBaseline = 'bottom'; ctx.fillText('Title', 50, 40); ctx.textBaseline = 'top'; ctx.fillText('12', 50, 40);`)).toEqual(['Tempo ', '120 bpm', 'Title', '12']);
    expect(await reads(`ctx.textAlign = 'right'; ctx.fillText('Tempo ', 40, 20); ctx.textAlign = 'left'; ctx.fillText(119 + n + ' bpm', 40, 20);`, {frames: 2})).toEqual([['Tempo ', '120 bpm'], ['Tempo ', '121 bpm']]);
  });

  it('go when something covers all of them, and stay while a part shows', async () => {
    expect(await reads(`ctx.fillText('one', 10, 10); ctx.fillText('two', 10, 30); ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 20, 100, 30);`)).toEqual(['one']);
    // Half of it, then the other half.
    expect(await reads(`if (n === 1) ctx.fillText('halved', 10, 20); else { ctx.fillStyle = '#ffffff'; ctx.fillRect(n === 2 ? 0 : 27, 0, 30, 50); }`, {frames: 3})).toEqual([['halved'], ['halved'], []]);
    // A pen that was moved covers where it is.
    expect(await reads(`ctx.fillText('one', 10, 10); ctx.fillText('two', 10, 40); ctx.translate(0, 30); ctx.clearRect(0, 0, 100, 20);`)).toEqual(['one']);
    expect(await reads(`ctx.fillText('one', 10, 10); ctx.fillText('two', 10, 40); ctx.beginPath(); ctx.roundRect(0, 25, 100, 25, 4); ctx.fillStyle = '#ffffff'; ctx.fill();`)).toEqual(['one']);
    expect(await reads(`ctx.fillText('one', 10, 10); ctx.fillText('two', 66, 27); ctx.beginPath(); ctx.arc(75, 25, 20, 0, Math.PI * 2); ctx.fillStyle = '#ffffff'; ctx.fill();`)).toEqual(['one']);
    // A curve through many points is taken for no ground.
    expect(await reads(`ctx.fillText('one', 10, 20); ctx.beginPath(); ctx.moveTo(0, 0); for (let x = 0; x <= 100; x += 0.5) ctx.lineTo(x, 50); ctx.lineTo(100, 0); ctx.fillStyle = '#ffffff'; ctx.fill();`)).toEqual(['one']);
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
