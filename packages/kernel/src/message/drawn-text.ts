// The words on a drawing's canvas (DEC-186). A canvas holds pixels: what was
// written on it is noted as it is written, with the part of it that shows, and
// is gone when that was cleared or painted over. So a reading says what a
// person sees: not a word that has scrolled off the edge or behind a panel, and
// not one that a trail has faded away.
//
// Like the figures, the factory refers to nothing outside itself: its source
// travels with the Worker.

/** A 2D context, of which one made for a test may lack all but the drawing methods. */
type Pen = OffscreenCanvasRenderingContext2D;

/** Follow what is written on the canvas of one pen at a time. */
export function createDrawnText() {
  /** So many words are kept, and noted between two messages of the page: a picture made of thousands of letters is drawn as fast as before. */
  const MOST = 400;
  /** What is fainter than this, or covered until it is, nobody reads. */
  const FAINT = 0.05;
  /** A word that is partly covered is followed at so many places along and across what shows of it. */
  const ALONG = 8, ACROSS = 3;

  /** Whether a place on the canvas, in its pixels, is inside some shape. */
  type Inside = (x: number, y: number) => boolean;
  /** The left, top, right and bottom of what holds a shape. */
  type Box = readonly [number, number, number, number];
  interface Area { readonly inside: Inside; readonly bounds: Box }
  interface Transform { readonly a: number; readonly b: number; readonly c: number; readonly d: number; readonly e: number; readonly f: number }
  interface Place { readonly x: number; readonly y: number; ink: number }
  interface Word {
    readonly text: string;
    /** Where it was written, in CSS pixels. */
    readonly x: number;
    readonly y: number;
    /** The corners of what shows of it, in pixels of the canvas, and what holds them. */
    readonly corners: readonly (readonly [number, number])[];
    readonly bounds: Box;
    /** How much of its ink is left, 0 to 1. */
    ink: number;
    /** The same at the places it is followed at, once only a part of it is left. */
    places?: Place[];
    readonly spread: () => Place[];
  }
  /** Where a pen draws: inside every one of `within`, and in less where it was clipped by a shape that is not a rectangle. */
  interface Clip { readonly within: readonly Area[]; readonly known: boolean }

  const words = new Map<string, Word>();
  /** The place each text was written at last. */
  const latest = new Map<string, string>();
  let noted = 0;
  let canvas: {width: number; height: number} | undefined;
  let ratio = 1;

  const remove = (key: string): void => {
    const word = words.get(key);
    words.delete(key);
    if (word && latest.get(word.text) === key) latest.delete(word.text);
  };
  const clear = (): void => { words.clear(); latest.clear(); };

  const transformOf = (pen: Pen): Transform => {
    const at = typeof pen.getTransform === 'function' ? pen.getTransform() as Transform | undefined : undefined;
    return at && Number.isFinite(at.a) ? at : {a: ratio, b: 0, c: 0, d: ratio, e: 0, f: 0};
  };
  /** What maps a pixel of the canvas to where `at` draws it from; undefined where it draws everything on a line. */
  const back = ({a, b, c, d, e, f}: Transform): ((x: number, y: number) => [number, number]) | undefined => {
    const area = a * d - b * c;
    return area && Number.isFinite(area) ? (x, y) => [(d * (x - e) - c * (y - f)) / area, (a * (y - f) - b * (x - e)) / area] : undefined;
  };
  const onto = ({a, b, c, d, e, f}: Transform, x: number, y: number): [number, number] => [a * x + c * y + e, b * x + d * y + f];
  const cornersOf = (box: Box, map: (x: number, y: number) => [number, number]): [number, number][] =>
    [map(box[0], box[1]), map(box[2], box[1]), map(box[2], box[3]), map(box[0], box[3])];
  const boundsOf = (corners: readonly (readonly [number, number])[]): Box => {
    const xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
    return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  };
  /** The part two boxes share: with nothing in it, its right is left of its left, or its bottom above its top. */
  const shared = (one: Box, other: Box): Box => [Math.max(one[0], other[0]), Math.max(one[1], other[1]), Math.min(one[2], other[2]), Math.min(one[3], other[3])];

  const rectangle = (at: Transform, x: number, y: number, width: number, height: number): Area | undefined => {
    const from = back(at), left = Math.min(x, x + width), right = Math.max(x, x + width), top = Math.min(y, y + height), bottom = Math.max(y, y + height);
    if (!from || !Number.isFinite(right - left) || !Number.isFinite(bottom - top)) return undefined;
    return {
      inside: (px, py) => { const [u, v] = from(px, py); return u >= left - 1e-6 && u <= right + 1e-6 && v >= top - 1e-6 && v <= bottom + 1e-6; },
      bounds: boundsOf(cornersOf([left, top, right, bottom], (u, v) => onto(at, u, v))),
    };
  };

  /** How opaque a colour is, as a canvas gives it back: `#rrggbb`, or a function whose alpha comes last. */
  const colours = new Map<string, number>();
  const gradients = new WeakMap<object, number>();
  const alphaOf = (style: unknown, unknown: number): number => {
    if (typeof style !== 'string') return (style && typeof style === 'object' ? gradients.get(style) : undefined) ?? unknown;
    let alpha = colours.get(style);
    if (alpha === undefined) {
      const last = /^(?:rgba|hsla)\(.*,\s*([\d.e+-]+)(%?)\s*\)$|\/\s*([\d.e+-]+)(%?)\s*\)$/i.exec(style);
      alpha = last ? Number(last[1] ?? last[3]) / (last[2] || last[4] ? 100 : 1) : style === 'transparent' ? 0 : 1;
      if (colours.size > 1000) colours.clear();
      colours.set(style, alpha);
    }
    return alpha;
  };
  const opacity = (pen: Pen): number => typeof pen.globalAlpha === 'number' ? pen.globalAlpha : 1;

  /** `area` was painted over, or cleared, which is an alpha of 1: of the words under it as much is left as shines through. */
  const cover = ({inside, bounds}: Area, alpha: number, clip: Clip): void => {
    if (!(alpha > 0) || !clip.known) return;
    const covered: Inside = (x, y) => inside(x, y) && clip.within.every(area => area.inside(x, y));
    for (const [key, word] of words) {
      if (word.bounds[2] < bounds[0] || word.bounds[0] > bounds[2] || word.bounds[3] < bounds[1] || word.bounds[1] > bounds[3]) continue;
      if (!word.places && word.corners.every(([x, y]) => covered(x, y))) word.ink *= 1 - alpha;
      else {
        word.places ??= word.spread();
        word.ink = 0;
        for (const place of word.places) {
          if (covered(place.x, place.y)) place.ink *= 1 - alpha;
          word.ink = Math.max(word.ink, place.ink);
        }
      }
      if (word.ink < FAINT) remove(key);
    }
  };

  /** Note one text at the place it was written, in place of what was there. */
  const note = (pen: Pen, stroke: boolean, clip: Clip, written: unknown, x: number, y: number, room?: number): void => {
    if (noted >= MOST) return;
    const text = String(written).slice(0, 200), ink = opacity(pen) * alphaOf(stroke ? pen.strokeStyle : pen.fillStyle, 1);
    if (!text.trim() || !(ink >= FAINT) || !Number.isFinite(x) || !Number.isFinite(y) || (room !== undefined && !(room > 0))) return;
    noted++;
    const at = transformOf(pen), from = back(at);
    if (!from) return;
    const size = typeof pen.measureText === 'function' ? pen.measureText(String(written)) as TextMetrics | undefined : undefined;
    // Of a pen that cannot measure, the place the text was written at is all that is known.
    let part: Box = [x - 1, y - 1, x + 1, y + 1];
    if (size && Number.isFinite(size.actualBoundingBoxLeft)) {
      const narrow = room !== undefined && size.width > room ? room / size.width : 1, line = stroke ? pen.lineWidth / 2 : 0;
      part = [x - size.actualBoundingBoxLeft * narrow - line, y - size.actualBoundingBoxAscent - line, x + size.actualBoundingBoxRight * narrow + line, y + size.actualBoundingBoxDescent + line];
    }
    // The part of it that shows, turned as the text is: on the canvas, and in the panels it is clipped to.
    if (canvas) part = shared(part, boundsOf(cornersOf([0, 0, canvas.width, canvas.height], from)));
    for (const {bounds} of clip.within) part = shared(part, boundsOf(cornersOf(bounds, from)));
    if (!(part[2] > part[0]) || !(part[3] > part[1])) return;
    const corners = cornersOf(part, (u, v) => onto(at, u, v)), bounds = boundsOf(corners);
    // Less than a pixel shows nothing.
    if (bounds[2] - bounds[0] < 1 || bounds[3] - bounds[1] < 1) return;
    const shown = canvas;
    const spread = (): Place[] => {
      const places: Place[] = [];
      for (let row = 0; row < ACROSS; row++) for (let column = 0; column < ALONG; column++) {
        const [px, py] = onto(at, part[0] + (part[2] - part[0]) * (column + 0.5) / ALONG, part[1] + (part[3] - part[1]) * (row + 0.5) / ACROSS);
        if ((!shown || (px >= 0 && py >= 0 && px <= shown.width && py <= shown.height)) && clip.within.every(area => area.inside(px, py))) places.push({x: px, y: py, ink});
      }
      return places;
    };
    // Turned against the canvas or a panel, a word may miss them though its box does not.
    const places = at.b || at.c || clip.within.length ? spread() : undefined;
    if (places && !places.length) return;
    const [left, top] = onto(at, x, y).map(value => Math.round(value / ratio * 10) / 10) as [number, number], key = Math.round(left) + ',' + Math.round(top);
    // The same text over most of its earlier self has moved, or is drawn twice for its shadow: it is one word.
    const before = latest.get(text), earlier = before === undefined ? undefined : words.get(before);
    if (earlier && overlap(earlier.bounds, bounds)) remove(before!);
    remove(key);
    words.set(key, {text, x: left, y: top, corners, bounds, ink, places, spread});
    latest.set(text, key);
    if (words.size > MOST) remove(words.keys().next().value!);
  };
  const overlap = (one: Box, other: Box): boolean => {
    const both = shared(one, other);
    return [0, 1].every(side => both[side + 2]! - both[side]! >= 0.7 * Math.min(one[side + 2]! - one[side]!, other[side + 2]! - other[side]!));
  };

  /** Whether every pixel of an image is opaque: looked at once, in small. */
  const solid = new WeakMap<object, boolean>();
  const isSolid = (image: CanvasImageSource): boolean => {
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
  };

  const watched = new WeakSet<object>();
  /** Follow what is drawn with `pen`, whose canvas `shown` has `scale` pixels for one of CSS. */
  const watch = (pen: Pen, shown: {width: number; height: number}, scale: number): void => {
    canvas = shown;
    ratio = scale;
    clear();
    if (watched.has(pen)) return;
    watched.add(pen);
    const open: Clip = {within: [], known: true};
    let clip = open, saved: Clip[] = [], path: Area[] = [];
    const fresh = (): void => { clear(); clip = open; saved = []; path = []; };
    const after = (name: string, look: (...args: never[]) => void): void => {
      const own = (pen as unknown as Record<string, unknown>)[name];
      if (typeof own !== 'function') return;
      Object.defineProperty(pen, name, {configurable: true, writable: true, value(...args: never[]) {
        const result = own.apply(pen, args);
        // What is only noted never stops what is drawn.
        try { look(...args); } catch { /* It is then read without this. */ }
        return result;
      }});
    };
    /** Something was painted over `area`. How much of what lies under it is left depends on how it was laid. */
    const ground = (area: Area | undefined, alpha: number): void => {
      const mode = typeof pen.globalCompositeOperation === 'string' ? pen.globalCompositeOperation : 'source-over';
      if (mode === 'copy') cover({inside: () => true, bounds: [-Infinity, -Infinity, Infinity, Infinity]}, 1, clip);
      else if (area && (mode === 'source-over' || mode === 'source-atop' || mode === 'destination-out')) cover(area, alpha * opacity(pen), clip);
    };
    after('fillText', (text: string, x: number, y: number, room?: number) => note(pen, false, clip, text, Number(x), Number(y), room));
    after('strokeText', (text: string, x: number, y: number, room?: number) => note(pen, true, clip, text, Number(x), Number(y), room));
    after('clearRect', (x: number, y: number, width: number, height: number) => {
      const area = words.size ? rectangle(transformOf(pen), x, y, width, height) : undefined;
      if (area) cover(area, 1, clip);
    });
    after('fillRect', (x: number, y: number, width: number, height: number) => {
      if (words.size) ground(rectangle(transformOf(pen), x, y, width, height), alphaOf(pen.fillStyle, 0));
    });
    // Of paths, the rectangles are known: a ground with round corners, a panel a list is clipped to.
    const box = (x: number, y: number, width: number, height: number): void => { const area = rectangle(transformOf(pen), x, y, width, height); if (area) path.push(area); };
    after('beginPath', () => { path = []; });
    after('rect', box);
    after('roundRect', box);
    after('fill', (shape?: unknown, rule?: CanvasFillRule) => {
      if (!words.size || !path.length || (shape && typeof shape === 'object')) return;
      const boxes = path, filled = rule ?? shape as CanvasFillRule | undefined ?? 'nonzero';
      const bounds = boxes.reduce<Box>((all, {bounds: [left, top, right, bottom]}) => [Math.min(all[0], left), Math.min(all[1], top), Math.max(all[2], right), Math.max(all[3], bottom)], [Infinity, Infinity, -Infinity, -Infinity]);
      ground({inside: (x, y) => boxes.some(({inside}) => inside(x, y)) && (typeof pen.isPointInPath !== 'function' || pen.isPointInPath(x, y, filled)), bounds}, alphaOf(pen.fillStyle, 0));
    });
    after('clip', (shape?: unknown) => {
      clip = path.length === 1 && !(shape && typeof shape === 'object') ? {within: [...clip.within, path[0]!], known: clip.known} : {within: clip.within, known: false};
    });
    after('save', () => { saved.push(clip); });
    after('restore', () => { clip = saved.pop() ?? clip; });
    after('reset', fresh);
    after('drawImage', (image: CanvasImageSource & {readonly width: number; readonly height: number}, ...where: number[]) => {
      if (!words.size) return;
      const [x, y, width = image.width, height = image.height] = where.length > 4 ? where.slice(4) : where;
      const area = rectangle(transformOf(pen), x!, y!, width, height);
      // An image is looked at only where it may cover something.
      if (area && [...words.values()].some(({corners}) => corners.some(([left, top]) => area.inside(left, top)))) ground(area, isSolid(image) ? 1 : 0);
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
      if (own?.get && own.set) Object.defineProperty(shown, side, {configurable: true, get: own.get.bind(shown), set: (value: number) => { own.set!.call(shown, value); fresh(); }});
    }
  };

  return {
    watch,
    /** The canvas was given a new size, which made it blank, and has `scale` pixels for one of CSS. */
    resized(scale: number): void { ratio = scale; clear(); },
    /** The page has said something: what follows is noted anew. */
    begin(): void { noted = 0; },
    /** The words that show, in the order they were written, each where it was written. */
    read: (): {text: string; x: number; y: number}[] => [...words.values()].map(({text, x, y}) => ({text, x, y})),
  };
}
