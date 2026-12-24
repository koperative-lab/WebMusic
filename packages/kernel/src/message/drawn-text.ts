// The words on a drawing's canvas (DEC-186). A canvas holds pixels: what was
// written on it is noted as it is written, with the part of it that shows, and
// is gone when that was cleared or painted over. So a reading says what a
// person sees: not a word that has scrolled off the edge or behind a panel, and
// not one that a trail has faded away.
//
// A pen that is clipped to a shape writes and paints nowhere else. A word keeps
// the clip it was written in, so a ground laid in the same one covers it
// wherever the ground is. Whether another ground does is asked of the shape: its
// path is drawn again on a pen of our own, for the author's has gone on.
//
// Like the figures, the factory refers to nothing outside itself: its source
// travels with the Worker. Its functions are written as methods, for a bundler
// that keeps the names of functions wraps every other one that has a name in a
// helper of its own, which the Worker does not have.

/** A 2D context, of which one made for a test may lack all but the drawing methods. */
type Pen = OffscreenCanvasRenderingContext2D;

/** Follow what is written on the canvas of one pen at a time. */
export function createDrawnText() {
  /** So many words are kept, the newest that show. */
  const MOST = 400;
  /** What is fainter than this, or covered until it is, nobody reads. */
  const FAINT = 0.05;
  /** A word is followed at so many places along and across what shows of it, each a bit of a number. */
  const ALONG = 8, ACROSS = 3, ALL = (1 << ALONG * ACROSS) - 1;
  /** A path of more steps is not kept: a line through thousands of points is drawn, and hardly ever clipped to. */
  const STEPS = 1000;
  /** A filled path of more steps is a curve and no ground, and takes long to ask. */
  const SIDES = 100;
  /** Of clips within clips so many are looked at: a drawing that clips at each frame and never restores has thousands. */
  const CLIPS = 8;

  /** The left, top, right and bottom of what holds something. */
  type Box = readonly [number, number, number, number];
  interface Transform { readonly a: number; readonly b: number; readonly c: number; readonly d: number; readonly e: number; readonly f: number }
  /** A shape, in pixels of the canvas: what holds it, and whether a place is inside it. Of one that was not kept nobody can tell. */
  interface Area { readonly bounds: Box; readonly inside?: (x: number, y: number) => boolean }
  /** Where a pen draws: inside every one of the areas. */
  interface Clip { readonly areas: readonly Area[]; readonly bounds: Box }
  interface Step { readonly at: Transform; readonly name: string; readonly args: readonly number[] }
  /** A path as it is made, and what holds it. */
  interface Path { readonly steps: Step[]; left: number; top: number; right: number; bottom: number }
  interface Word {
    readonly text: string;
    /** Where it was written, in CSS pixels, and which pixel that is. */
    readonly x: number;
    readonly y: number;
    readonly pixel: number;
    /** The part of it that shows, turned as it is: where the square from 0 to 1 lies on the canvas; and what holds that. */
    readonly part: Transform;
    readonly bounds: Box;
    readonly clip: Clip;
    /** The places at which it still shows. */
    places: number;
    /** How much of its ink is left, 0 to 1, or how much at each place, once a part of it was covered. */
    ink: number;
    inks?: number[];
  }

  /** The words that show, the oldest first, and the last one of each text. */
  const words: Word[] = [], latest = new Map<string, Word>();
  let canvas = {width: 0, height: 0}, ratio = 1;
  /** How the pen is moved, until it is moved again. */
  let moved: Transform | undefined;
  /** A pen of our own, and what was drawn on it last. */
  let probe: Pen | null | undefined, drawn: unknown;
  /** What was found out once: how opaque a colour, a gradient and an image are, and the size of a font. */
  const colours = new Map<string, number>(), gradients = new WeakMap<object, number>(), solid = new WeakMap<object, boolean>(), sizes = new Map<string, number>();
  /** The pens that are followed. */
  const watched = new WeakSet<object>();

  const {remove, clear, transformOf, back, onto, shared, overlap, within, rectangle, begun, reach,
    insideOf, move, shapeOf, alphaOf, opacity, cover, sizeOf, isFar, note, isSolid, watch} = {
    remove(index: number): void {
      const [word] = words.splice(index, 1);
      if (latest.get(word!.text) === word) latest.delete(word!.text);
    },
    clear(): void { words.length = 0; latest.clear(); moved = undefined; },

    transformOf(pen: Pen): Transform {
      if (moved) return moved;
      const at = typeof pen.getTransform === 'function' ? pen.getTransform() as Transform | undefined : undefined;
      return moved = at && Number.isFinite(at.a) ? {a: at.a, b: at.b, c: at.c, d: at.d, e: at.e, f: at.f} : {a: ratio, b: 0, c: 0, d: ratio, e: 0, f: 0};
    },
    /** What leads back from a pixel of the canvas to where `at` draws it from; undefined where it draws everything on a line. */
    back({a, b, c, d, e, f}: Transform): Transform | undefined {
      const area = a * d - b * c;
      return area && Number.isFinite(area) ? {a: d / area, b: -b / area, c: -c / area, d: a / area, e: (c * f - d * e) / area, f: (b * e - a * f) / area} : undefined;
    },
    /** What holds a box once `at` has moved it. */
    onto({a, b, c, d, e, f}: Transform, [left, top, right, bottom]: Box): Box {
      return [e + Math.min(a * left, a * right) + Math.min(c * top, c * bottom), f + Math.min(b * left, b * right) + Math.min(d * top, d * bottom),
        e + Math.max(a * left, a * right) + Math.max(c * top, c * bottom), f + Math.max(b * left, b * right) + Math.max(d * top, d * bottom)];
    },
    /** The part two boxes share: with nothing in it, its right is left of its left, or its bottom above its top. */
    shared(one: Box, other: Box): Box {
      return [Math.max(one[0], other[0]), Math.max(one[1], other[1]), Math.min(one[2], other[2]), Math.min(one[3], other[3])];
    },
    /** Whether two boxes share so much of the smaller one, of its width and of its height. */
    overlap(one: Box, other: Box, share: number): boolean {
      const both = shared(one, other);
      return both[2] - both[0] >= share * Math.min(one[2] - one[0], other[2] - other[0]) && both[3] - both[1] >= share * Math.min(one[3] - one[1], other[3] - other[1]);
    },
    /** Of these places of a word, those inside all of the areas. */
    within({a, b, c, d, e, f}: Transform, places: number, areas: readonly Area[]): number {
      for (const {bounds: [left, top, right, bottom], inside} of areas) for (let index = 0; inside && index < ALONG * ACROSS; index++) {
        if (!(places & 1 << index)) continue;
        const u = (index % ALONG + 0.5) / ALONG, v = (Math.floor(index / ALONG) + 0.5) / ACROSS, x = a * u + c * v + e, y = b * u + d * v + f;
        if (x < left || x > right || y < top || y > bottom || !inside(x, y)) places &= ~(1 << index);
      }
      return places;
    },

    rectangle(at: Transform, x: number, y: number, width: number, height: number): Area | undefined {
      const from = back(at), left = Math.min(x, x + width), right = Math.max(x, x + width), top = Math.min(y, y + height), bottom = Math.max(y, y + height);
      if (!from || !Number.isFinite(right - left) || !Number.isFinite(bottom - top)) return undefined;
      const {a, b, c, d, e, f} = from;
      return {bounds: onto(at, [left, top, right, bottom]), inside(px, py) {
        const u = a * px + c * py + e, v = b * px + d * py + f;
        return u >= left && u <= right && v >= top && v <= bottom;
      }};
    },

    begun(): Path { return {steps: [], left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity}; },
    /** A path comes to a point, or goes around it so far away. */
    reach(path: Path, {a, b, c, d, e, f}: Transform, x: number, y: number, around: number): void {
      const px = a * x + c * y + e, py = b * x + d * y + f, across = around * (Math.abs(a) + Math.abs(c)), down = around * (Math.abs(b) + Math.abs(d));
      if (px - across < path.left) path.left = px - across;
      if (px + across > path.right) path.right = px + across;
      if (py - down < path.top) path.top = py - down;
      if (py + down > path.bottom) path.bottom = py + down;
    },
    /** What is inside a shape that `draw` draws, whenever it is asked. */
    insideOf(draw: (pen: Pen) => void, ask: (pen: Pen, x: number, y: number) => boolean): Area['inside'] {
      if (probe === undefined) probe = typeof OffscreenCanvas === 'function' ? new OffscreenCanvas(1, 1).getContext('2d') : null;
      const pen = probe;
      return pen ? (x, y) => {
        if (drawn !== draw) { draw(pen); drawn = draw; }
        return ask(pen, x, y);
      } : undefined;
    },
    move(pen: Pen, {a, b, c, d, e, f}: Transform): void { pen.setTransform(a, b, c, d, e, f); },
    /** The shape that a path has now. What the author adds to it later is not in it. */
    shapeOf(path: Path, rule?: CanvasFillRule): Area {
      const {left, top, right, bottom} = path, bounds: Box = [left, top, right, bottom], steps = [...path.steps], first = steps[0];
      if (steps.length === 1 && first!.name === 'rect') return rectangle(first!.at, ...first!.args as [number, number, number, number]) ?? {bounds};
      return {bounds, inside: steps.length < STEPS ? insideOf(pen => {
        let at: Transform | undefined;
        pen.beginPath();
        for (const step of steps) {
          if (step.at !== at) move(pen, at = step.at);
          (pen as unknown as Record<string, (...args: readonly number[]) => void>)[step.name]!(...step.args);
        }
      }, (pen, x, y) => pen.isPointInPath(x, y, rule)) : undefined};
    },

    alphaOf(style: unknown, unknown: number): number {
      if (typeof style !== 'string') return (style && typeof style === 'object' ? gradients.get(style) : undefined) ?? unknown;
      let alpha = colours.get(style);
      if (alpha === undefined) {
        const last = /^(?:rgba|hsla)\(.*,\s*([\d.e+-]+)(%?)\s*\)$|\/\s*([\d.e+-]+)(%?)\s*\)$/i.exec(style);
        alpha = last ? Number(last[1] ?? last[3]) / (last[2] || last[4] ? 100 : 1) : style === 'transparent' ? 0 : 1;
        if (colours.size > 1000) colours.clear();
        colours.set(style, alpha);
      }
      return alpha;
    },
    opacity(pen: Pen): number { return typeof pen.globalAlpha === 'number' ? pen.globalAlpha : 1; },

    /** `ground` was painted over, or cleared, which is an alpha of 1, by a pen clipped to `clip`: of the words under it as much is left as shines through. */
    cover(ground: Area, alpha: number, clip: Clip): void {
      if (!(alpha > 0)) return;
      const [left, top, right, bottom] = shared(ground.bounds, clip.bounds), known = clip.areas.every(({inside}) => inside);
      const alone = [ground], cut = [ground, ...clip.areas];
      for (let index = words.length - 1; index >= 0; index--) {
        const word = words[index]!, {bounds} = word;
        if (bounds[2] < left || bounds[0] > right || bounds[3] < top || bounds[1] > bottom) continue;
        // What was written in the same clip shows nowhere else.
        const same = word.clip === clip, covered = same || known ? within(word.part, word.places, same ? alone : cut) : 0;
        if (!covered) continue;
        if (!word.inks && covered === word.places) word.ink *= 1 - alpha;
        else {
          const inks = word.inks ??= Array<number>(ALONG * ACROSS).fill(word.ink);
          word.ink = 0;
          for (let place = 0; place < inks.length; place++) {
            if (covered & 1 << place && (inks[place]! *= 1 - alpha) < FAINT) word.places &= ~(1 << place);
            if (word.places & 1 << place) word.ink = Math.max(word.ink, inks[place]!);
          }
        }
        if (word.ink < FAINT) remove(index);
      }
    },

    sizeOf({font, letterSpacing = '0px', wordSpacing = '0px'}: Pen): number {
      if (letterSpacing !== '0px' || wordSpacing !== '0px') return NaN;
      let size = sizes.get(font);
      if (size === undefined) {
        size = Number(/([\d.]+)px/.exec(font)?.[1] ?? NaN);
        if (sizes.size > 1000) sizes.clear();
        sizes.set(font, size);
      }
      return size;
    },
    /** Whether a text of so many letters is nowhere near the canvas. That is told without measuring it, for most of a long list is not. */
    isFar(pen: Pen, {a, b, c, d}: Transform, letters: number, x: number, y: number): boolean {
      if (x >= 0 && y >= 0 && x <= canvas.width && y <= canvas.height) return false;
      const size = sizeOf(pen), along = size * (2 * letters + 12), up = size * 4;
      const across = Math.abs(a) * along + Math.abs(c) * up, down = Math.abs(b) * along + Math.abs(d) * up;
      return x + across < 0 || x - across > canvas.width || y + down < 0 || y - down > canvas.height;
    },

    /** Note one text at the place it was written, in place of what it lies on there. */
    note(pen: Pen, stroke: boolean, clip: Clip, written: unknown, x: number, y: number, room?: number): void {
      const whole = String(written), text = whole.slice(0, 200), ink = opacity(pen) * alphaOf(stroke ? pen.strokeStyle : pen.fillStyle, 1);
      if (!text.trim() || !(ink >= FAINT) || !Number.isFinite(x) || !Number.isFinite(y) || (room !== undefined && !(room > 0))) return;
      const at = transformOf(pen), {a, b, c, d, e, f} = at, px = a * x + c * y + e, py = b * x + d * y + f, from = back(at);
      if (!from || isFar(pen, at, whole.length, px, py)) return;
      // Of a pen that cannot measure, the place the text was written at is all that is known.
      let box: Box = [x - 1, y - 1, x + 1, y + 1];
      const size = typeof pen.measureText === 'function' ? pen.measureText(whole) as TextMetrics | undefined : undefined;
      if (size && Number.isFinite(size.actualBoundingBoxLeft)) {
        const narrow = room !== undefined && size.width > room ? room / size.width : 1, line = stroke ? pen.lineWidth / 2 : 0;
        box = [x - size.actualBoundingBoxLeft * narrow - line, y - size.actualBoundingBoxAscent - line, x + size.actualBoundingBoxRight * narrow + line, y + size.actualBoundingBoxDescent + line];
      }
      // The part of it that shows: on the canvas, and in the panels it is clipped to.
      const [left, top, right, bottom] = shared(box, onto(from, shared([0, 0, canvas.width, canvas.height], clip.bounds)));
      if (!(right > left) || !(bottom > top)) return;
      const part = {a: a * (right - left), b: b * (right - left), c: c * (bottom - top), d: d * (bottom - top), e: a * left + c * top + e, f: b * left + d * top + f};
      const bounds = onto(part, [0, 0, 1, 1]);
      // Less than a pixel shows nothing.
      if (bounds[2] - bounds[0] < 1 || bounds[3] - bounds[1] < 1) return;
      // Turned against the canvas or a panel, or written in a round one, a word may miss them though its box does not.
      const places = b || c || clip.areas.length ? within(part, ALL, [rectangle({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}, 0, 0, canvas.width, canvas.height)!, ...clip.areas]) : ALL;
      if (!places) return;
      // The same text over most of its earlier self has moved, or is drawn twice for its shadow: it is one word.
      const before = latest.get(text);
      if (before && overlap(before.bounds, bounds, 0.7)) remove(words.lastIndexOf(before));
      // So is a figure that changes at its place, over a ground nobody can tell. One that lies beside it is another.
      const across = Math.round(px / ratio * 10) / 10, down = Math.round(py / ratio * 10) / 10, pixel = Math.round(across) * 65536 + Math.round(down);
      for (let index = words.length - 1; index >= 0; index--) if (words[index]!.pixel === pixel && overlap(words[index]!.bounds, bounds, 0.3)) remove(index);
      const word: Word = {text, x: across, y: down, pixel, part, bounds, clip, places, ink, inks: undefined};
      words.push(word);
      latest.set(text, word);
      if (words.length > MOST) remove(0);
    },

    isSolid(image: CanvasImageSource): boolean {
      let known = solid.get(image);
      if (known === undefined) {
        known = false;
        try {
          const small = new OffscreenCanvas(8, 8).getContext('2d', {willReadFrequently: true})!;
          small.drawImage(image, 0, 0, 8, 8);
          known = small.getImageData(0, 0, 8, 8).data.every((value, index) => index % 4 !== 3 || value > 250);
        } catch { /* What cannot be read may let a word through. */ }
        solid.set(image, known);
      }
      return known;
    },

    /** Follow what is drawn with `pen`, whose canvas `shown` has `scale` pixels for one of CSS. */
    watch(pen: Pen, shown: {width: number; height: number}, scale: number): void {
      canvas = shown;
      ratio = scale;
      clear();
      if (watched.has(pen)) return;
      watched.add(pen);
      const EVERYWHERE: Box = [-Infinity, -Infinity, Infinity, Infinity], open: Clip = {areas: [], bounds: EVERYWHERE};
      let clip = open, saved: Clip[] = [], path = begun();
      const {fresh, after, ground, step} = {
        fresh(): void { clear(); clip = open; saved = []; path = begun(); },
        after(name: string, look: (...args: never[]) => void): void {
          const own = (pen as unknown as Record<string, unknown>)[name];
          if (typeof own !== 'function') return;
          Object.defineProperty(pen, name, {configurable: true, writable: true, value(...args: never[]) {
            const result = own.apply(pen, args);
            // What is only noted never stops what is drawn.
            try { look(...args); } catch { /* It is then read without this. */ }
            return result;
          }});
        },
        /** Something was painted over `area`. How much of what lies under it is left depends on how it was laid. */
        ground(area: Area | undefined, alpha: number): void {
          const mode = typeof pen.globalCompositeOperation === 'string' ? pen.globalCompositeOperation : 'source-over';
          if (mode === 'copy') cover({bounds: EVERYWHERE, inside() { return true; }}, 1, clip);
          else if (area && (mode === 'source-over' || mode === 'source-atop' || mode === 'destination-out')) cover(area, alpha * opacity(pen), clip);
        },
        /** Note a step of the path, and how the pen was moved at it. */
        step(name: string, args: readonly number[]): Transform {
          const at = transformOf(pen);
          if (path.steps.length < STEPS) path.steps.push({at, name, args});
          return at;
        },
      };
      after('fillText', (text: string, x: number, y: number, room?: number) => note(pen, false, clip, text, Number(x), Number(y), room));
      after('strokeText', (text: string, x: number, y: number, room?: number) => note(pen, true, clip, text, Number(x), Number(y), room));
      after('clearRect', (x: number, y: number, width: number, height: number) => {
        const area = words.length ? rectangle(transformOf(pen), x, y, width, height) : undefined;
        if (area) cover(area, 1, clip);
      });
      after('fillRect', (x: number, y: number, width: number, height: number) => {
        if (words.length) ground(rectangle(transformOf(pen), x, y, width, height), alphaOf(pen.fillStyle, 0));
      });
      for (const name of ['setTransform', 'resetTransform', 'transform', 'translate', 'scale', 'rotate']) after(name, () => { moved = undefined; });
      after('save', () => { saved.push(clip); });
      after('restore', () => { clip = saved.pop() ?? clip; moved = undefined; });
      after('reset', fresh);
      after('beginPath', () => { path = begun(); });
      // Of each step: how many of the numbers it begins with are points that it leads to, or stays inside of.
      for (const [name, points] of Object.entries({closePath: 0, moveTo: 2, lineTo: 2, arc: 2, ellipse: 2, quadraticCurveTo: 4, arcTo: 4, bezierCurveTo: 6})) {
        after(name, (...args: number[]) => {
          const at = step(name, args);
          // An arc goes around the first point. So does one that rounds a corner, a little further off where the corner is sharp.
          const around = name === 'arc' ? args[2]! : name === 'ellipse' ? Math.max(args[2]!, args[3]!) : name === 'arcTo' ? 2 * args[4]! : 0;
          for (let index = 0; index < points; index += 2) reach(path, at, args[index]!, args[index + 1]!, index ? 0 : around);
        });
      }
      for (const name of ['rect', 'roundRect']) after(name, (...args: number[]) => {
        const at = step(name, args), [x, y, width, height] = args as [number, number, number, number];
        for (const u of [x, x + width]) for (const v of [y, y + height]) reach(path, at, u, v, 0);
      });
      after('fill', (shape?: unknown) => {
        // How far a Path2D reaches it does not say.
        if (!words.length || (shape && typeof shape === 'object') || path.steps.length > SIDES) return;
        const {left, top, right, bottom} = path;
        ground({bounds: [left, top, right, bottom], inside(x, y) { return pen.isPointInPath(x, y, shape as CanvasFillRule | undefined); }}, alphaOf(pen.fillStyle, 0));
      });
      after('clip', (shape?: unknown, rule?: CanvasFillRule) => {
        let area: Area;
        if (shape && typeof shape === 'object') {
          // The author may go on with the shape, or move the pen, before anything is asked.
          const own = new Path2D(shape as Path2D), at = transformOf(pen);
          area = {bounds: EVERYWHERE, inside: insideOf(other => move(other, at), (other, x, y) => other.isPointInPath(own, x, y, rule))};
        } else area = shapeOf(path, shape as CanvasFillRule | undefined);
        clip = {areas: [...clip.areas, area].slice(-CLIPS), bounds: shared(clip.bounds, area.bounds)};
      });
      after('drawImage', (image: CanvasImageSource & {readonly width: number; readonly height: number}, ...where: number[]) => {
        if (!words.length) return;
        const [x, y, width = image.width, height = image.height] = where.length > 4 ? where.slice(4) : where;
        const area = rectangle(transformOf(pen), x!, y!, width, height);
        // An image is looked at only where it may cover something.
        if (area && words.some(({part, places}) => within(part, places, [area]))) ground(area, isSolid(image) ? 1 : 0);
      });
      after('putImageData', (image: ImageData, x: number, y: number, left = 0, top = 0, width = image.width, height = image.height) => {
        const area = rectangle({a: 1, b: 0, c: 0, d: 1, e: 0, f: 0}, x + left, y + top, width, height);
        if (area) cover(area, 1, open);
      });
      for (const name of ['createLinearGradient', 'createRadialGradient', 'createConicGradient'] as const) {
        const own = pen[name] as ((...args: number[]) => CanvasGradient) | undefined;
        if (typeof own !== 'function') continue;
        Object.defineProperty(pen, name, {configurable: true, writable: true, value(...args: number[]) {
          const gradient = own.apply(pen, args), add = gradient.addColorStop;
          // As opaque as its faintest colour; without one it paints nothing.
          gradient.addColorStop = (offset, colour) => {
            add.call(gradient, offset, colour);
            const {fillStyle} = pen;
            pen.fillStyle = colour;
            gradients.set(gradient, Math.min(gradients.get(gradient) ?? 1, alphaOf(pen.fillStyle, 0)));
            pen.fillStyle = fillStyle;
          };
          return gradient;
        }});
      }
      // A canvas given a size, also the one it has, is blank and as it was made.
      for (const side of ['width', 'height'] as const) {
        let holder: object | null = shown, own: PropertyDescriptor | undefined;
        while (holder && !(own = Object.getOwnPropertyDescriptor(holder, side))) holder = Object.getPrototypeOf(holder) as object | null;
        if (own?.get && own.set) Object.defineProperty(shown, side, {configurable: true, get: own.get.bind(shown), set(value: number) { own.set!.call(shown, value); fresh(); }});
      }
    },
  };

  return {
    watch,
    /** The canvas was given a new size, which made it blank, and has `scale` pixels for one of CSS. */
    resized(scale: number): void { ratio = scale; clear(); },
    /** The words that show, in the order they were written, each where it was written. */
    read(): {text: string; x: number; y: number}[] { return words.map(({text, x, y}) => ({text, x, y})); },
  };
}
