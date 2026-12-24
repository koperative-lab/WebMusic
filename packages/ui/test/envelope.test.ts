// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { authored } from "../../../test/style-contract";
import {
  envelopeStyle,
  mountEnvelope,
  type EnvelopeBinding,
  type EnvelopeSnapshot,
  type EnvelopeState,
} from "../src/envelope";

class FakeEnvelope implements EnvelopeBinding {
  state: EnvelopeSnapshot = {
    envelope: { attack: 0.05, decay: 0.2, sustain: 0.6, release: 0.4 },
    ranges: { attackMax: 2, decayMax: 2, releaseMax: 2 },
  };
  readonly changes: EnvelopeState[] = [];
  readonly subscribers = new Set<() => void>();

  snapshot(): EnvelopeSnapshot {
    return this.state;
  }

  setEnvelope(envelope: EnvelopeState): void {
    this.changes.push({ ...envelope });
    this.state = { ...this.state, envelope: { ...envelope } };
    this.subscribers.forEach((notify) => notify());
  }

  subscribe(notify: () => void): () => void {
    this.subscribers.add(notify);
    return () => this.subscribers.delete(notify);
  }
}

function range(host: ParentNode, stage: keyof EnvelopeState): HTMLInputElement {
  const input = host.querySelector<HTMLInputElement>(
    `input[data-stage="${stage}"]`,
  );
  if (!input) throw new Error(`Missing ${stage} input`);
  return input;
}

function inputValue(input: HTMLInputElement, value: number): void {
  input.value = String(value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function pointer(
  target: Element,
  type: string,
  values: { pointerId: number; clientX?: number; clientY?: number },
): void {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: values.pointerId },
    clientX: { value: values.clientX ?? 0 },
    clientY: { value: values.clientY ?? 0 },
  });
  target.dispatchEvent(event);
}

/** A hand-driven animation-frame queue: drags apply at most once per frame. */
function installFrames(): { flush(): void; readonly pending: number } {
  const queue = new Map<number, FrameRequestCallback>();
  let next = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    queue.set(++next, callback);
    return next;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => queue.delete(id));
  return {
    flush(): void {
      const callbacks = [...queue.values()];
      queue.clear();
      for (const callback of callbacks) callback(0);
    },
    get pending(): number {
      return queue.size;
    },
  };
}

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: unknown) => void;
} {
  let resolve!: () => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<void>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("mountEnvelope", () => {
  it("renders the canonical ADSR geometry with customizable legacy classes", () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const handle = mountEnvelope(host, binding, {
      classNames: {
        root: "wrap",
        grid: "grid",
        area: "area",
        curve: "curve",
        handle: "handle",
      },
      parts: { root: "editor", handle: "point" },
    });

    expect(handle.element.classList).toContain("wrap");
    expect(handle.element.getAttribute("part")).toContain("editor");
    expect(host.querySelectorAll(".grid")).toHaveLength(3);
    expect(
      [...host.querySelectorAll<SVGRectElement>("rect.handle")].map(
        (node) => node.dataset.h,
      ),
    ).toEqual(["a", "ds", "s", "r"]);
    expect(host.querySelector('.handle[data-h="a"]')?.getAttribute("data-cx")).toBe(
      "0.625",
    );
    expect(host.querySelector('.handle[data-h="ds"]')?.getAttribute("data-cx")).toBe(
      "3.125",
    );
    expect(host.querySelector('.handle[data-h="ds"]')?.getAttribute("data-cy")).toBe(
      "40",
    );
    // No figures (DEC-177): the values are said to assistive technology only, and a page draws its own.
    expect(host.querySelector(".wui-envelope__readout")).toBeNull();
    expect(handle.element.textContent).toBe("");
    expect(
      ["attack", "decay", "sustain", "release"].map((stage) => range(host, stage as never).getAttribute("aria-valuetext")),
    ).toEqual(["0.05 seconds", "0.20 seconds", "60%", "0.40 seconds"]);
    // A dotted line marks where the attack, the decay and the held level end.
    expect(
      [...host.querySelectorAll(".wui-envelope__divider")].map((line) => line.getAttribute("x1")),
    ).toEqual(["0.625", "3.125", "28.125"]);
    expect(host.querySelector(".curve")?.getAttribute("fill")).toBe("none");
    expect(host.querySelector(".area")?.getAttribute("fill")).toBe("none");
  });

  it("shows the diamond of a stage too short for one while the keyboard is on its bend", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const binding = new FakeEnvelope();
    binding.state = {envelope: {attack: 0.001, decay: 0.5, sustain: 0.5, release: 1, curve: {attack: 0, decay: 0, release: 0}}, ranges: {attackMax: 2, decayMax: 2, releaseMax: 2}};
    mountEnvelope(host, binding);
    const diamond = host.querySelector('.wui-envelope__bend[data-bend="attack"]')!, bend = host.querySelector<HTMLInputElement>('input[data-bend="attack"]')!;
    const shown = () => authored(diamond, "visibility") || diamond.getAttribute("visibility");
    expect(shown()).toBe("hidden");
    bend.focus();
    expect(shown()).toBe("visible");
    bend.blur();
    expect(shown()).toBe("hidden");
  });

  it("bends its timed stages where the binding plays bent stages, by a diamond in the middle of each (DEC-178)", () => {
    const frames = installFrames();
    // A binding that plays straight stages only: no diamonds and no bend keys.
    const plain = document.createElement("div");
    mountEnvelope(plain, new FakeEnvelope());
    expect([...plain.querySelectorAll(".wui-envelope__bend")].map((diamond) => diamond.getAttribute("visibility"))).toEqual(["hidden", "hidden", "hidden"]);
    expect(plain.querySelectorAll("input[data-bend]")).toHaveLength(0);
    expect(plain.querySelectorAll('input[type="range"]')).toHaveLength(4);

    const host = document.createElement("div");
    document.body.append(host);
    const binding = new FakeEnvelope();
    binding.state = {envelope: {attack: 0.5, decay: 0.5, sustain: 0.5, release: 1, curve: {attack: 0, decay: 0, release: 0}}, ranges: {attackMax: 2, decayMax: 2, releaseMax: 2}};
    mountEnvelope(host, binding);
    const svg = host.querySelector("svg")!;
    Object.defineProperty(svg, "getBoundingClientRect", {value: () => ({left: 0, top: 0, width: 100, height: 100})});
    const line = () => host.querySelector(".wui-envelope__curve")!.getAttribute("points")!;
    const diamond = (stage: string) => host.querySelector<SVGRectElement>(`.wui-envelope__bend[data-bend="${stage}"]`)!;
    // Straight, each diamond halfway along its stage.
    expect(line()).toBe("0,100 6.25,0 12.5,50 37.5,50 50,100");
    expect(["attack", "decay", "release"].map((stage) => [diamond(stage).dataset.cx, diamond(stage).dataset.cy, diamond(stage).getAttribute("visibility")]))
      .toEqual([["3.125", "50", "visible"], ["9.375", "25", "visible"], ["43.75", "75", "visible"]]);

    // Up bulges the decay up: thirty pixels is half a bend, and the stage stays high longer.
    pointer(diamond("decay"), "pointerdown", {pointerId: 1, clientX: 9.375, clientY: 25});
    pointer(svg, "pointermove", {pointerId: 1, clientX: 9.375, clientY: -5});
    frames.flush();
    pointer(svg, "pointerup", {pointerId: 1, clientX: 9.375, clientY: -5});
    expect(binding.changes.at(-1)).toEqual({attack: 0.5, decay: 0.5, sustain: 0.5, release: 1, curve: {attack: 0, decay: 0.5, release: 0}});
    expect(Number(diamond("decay").dataset.cy)).toBeCloseTo(50 * ((Math.exp(1.5) - 1) / (Math.exp(3) - 1)), 3);
    expect(line().split(" ")).toHaveLength(2 + 24 + 1 + 1);
    // Up on the attack bulges it up too: it starts quickly.
    pointer(diamond("attack"), "pointerdown", {pointerId: 2, clientX: 3.125, clientY: 50});
    pointer(svg, "pointermove", {pointerId: 2, clientX: 3.125, clientY: 38});
    frames.flush();
    pointer(svg, "pointerup", {pointerId: 2, clientX: 3.125, clientY: 38});
    expect(binding.changes.at(-1)!.curve!.attack).toBeCloseTo(-0.2);

    // A double-click straightens a stage. The press before it captured the pointer, so it reaches the plot, where the diamond is.
    const at = {x: Number(diamond("decay").dataset.cx), y: Number(diamond("decay").dataset.cy)};
    svg.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, clientX: at.x + 2, clientY: at.y - 2}));
    expect(binding.changes.at(-1)!.curve).toEqual({attack: -0.2, decay: 0, release: 0});
    // On a handle it straightens nothing, however near a diamond is.
    const before = binding.changes.length;
    svg.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, clientX: 12.5, clientY: 50}));
    expect(binding.changes).toHaveLength(before);

    // From the keyboard: a range for each stage's bend, read out in words, its diamond shown as focused.
    const release = host.querySelector<HTMLInputElement>('input[data-bend="release"]')!;
    expect(host.querySelectorAll('input[type="range"]')).toHaveLength(7);
    expect([release.getAttribute("aria-label"), release.getAttribute("aria-valuetext")]).toEqual(["Release curve", "straight"]);
    release.focus();
    expect(diamond("release").classList.contains("is-focused")).toBe(true);
    release.value = "0.4";
    release.dispatchEvent(new Event("input", {bubbles: true}));
    expect(binding.changes.at(-1)!.curve!.release).toBe(0.4);
    expect(release.getAttribute("aria-valuetext")).toBe("slow start, 40%");
    // A time typed into its own range keeps the bends.
    range(host, "attack").value = "1";
    range(host, "attack").dispatchEvent(new Event("input", {bubbles: true}));
    expect(binding.changes.at(-1)).toMatchObject({attack: 1, curve: {attack: -0.2, decay: 0, release: 0.4}});
    document.body.replaceChildren();
  });

  it("keeps square handles square across non-uniform SVG resizes", () => {
    let resize!: ResizeObserverCallback;
    const observe = vi.fn();
    const disconnect = vi.fn();
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) {
        resize = callback;
      }
      observe = observe;
      disconnect = disconnect;
    });
    const host = document.createElement("div");
    const handle = mountEnvelope(host, new FakeEnvelope());
    const svg = host.querySelector<SVGSVGElement>("svg")!;
    let scaleX = 4;
    Object.defineProperty(svg, "getScreenCTM", {
      configurable: true,
      value: () => ({a: scaleX, b: 0, c: 0, d: 1}),
    });

    resize([], {} as ResizeObserver);

    const circles = [...host.querySelectorAll<SVGRectElement>("rect.wui-envelope__handle")];
    expect(observe).toHaveBeenCalledWith(svg);
    expect(host.querySelectorAll("circle")).toHaveLength(0);
    expect(circles).toHaveLength(4);
    expect(circles.every((circle) => circle.classList.contains("wui-envelope__handle"))).toBe(true);
    expect(circles.every((circle) => circle.getAttribute("transform")?.includes("scale(0.25 1)"))).toBe(true);

    scaleX = 2;
    resize([], {} as ResizeObserver);
    expect(circles.every((circle) => circle.getAttribute("transform")?.includes("scale(0.5 1)"))).toBe(true);
    // A handle is a nine-pixel square on screen whatever the plot's height, centred on its point: here one unit of the viewBox is one pixel.
    expect(circles.every((circle) => circle.getAttribute("width") === "9" && circle.getAttribute("height") === "9")).toBe(true);
    expect(circles.every((circle) => Number(circle.getAttribute("x")) === Number(circle.dataset.cx) - 4.5)).toBe(true);
    Object.defineProperty(svg, "getScreenCTM", {configurable: true, value: () => ({a: 2, b: 0, c: 0, d: 0.5})});
    resize([], {} as ResizeObserver);
    expect(circles.every((circle) => circle.getAttribute("width") === "18")).toBe(true);

    handle.destroy();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("exposes four native named ranges and maps keyboard focus to visible handles", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const binding = new FakeEnvelope();
    mountEnvelope(host, binding);
    const inputs = host.querySelectorAll<HTMLInputElement>(
      'input[type="range"]',
    );

    expect(inputs).toHaveLength(4);
    expect(
      [...inputs].map((input) => input.getAttribute("aria-label")),
    ).toEqual(["Attack", "Decay", "Sustain", "Release"]);
    expect(range(host, "attack").getAttribute("aria-valuetext")).toBe(
      "0.05 seconds",
    );
    expect(range(host, "sustain").getAttribute("aria-valuetext")).toBe("60%");

    range(host, "decay").focus();
    expect(
      host
        .querySelector('.wui-envelope__handle[data-h="ds"]')
        ?.classList.contains("is-focused"),
    ).toBe(true);
    range(host, "decay").blur();
    expect(
      host
        .querySelector('.wui-envelope__handle[data-h="ds"]')
        ?.classList.contains("is-focused"),
    ).toBe(false);

    inputValue(range(host, "release"), 1.25);
    expect(binding.changes.at(-1)).toEqual({
      attack: 0.05,
      decay: 0.2,
      sustain: 0.6,
      release: 1.25,
    });
    expect(range(host, "release").getAttribute("aria-valuetext")).toBe(
      "1.25 seconds",
    );
  });

  it("drags each legacy handle, captures one pointer, and cancels safely", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    mountEnvelope(host, binding);
    const svg = host.querySelector("svg") as SVGSVGElement & {
      setPointerCapture: Mock<SVGSVGElement["setPointerCapture"]>;
      releasePointerCapture: Mock<SVGSVGElement["releasePointerCapture"]>;
      hasPointerCapture: Mock<SVGSVGElement["hasPointerCapture"]>;
    };
    Object.defineProperty(svg, "getBoundingClientRect", {
      value: () => ({ left: 0, top: 0, width: 100, height: 100 }),
    });
    svg.setPointerCapture = vi.fn<SVGSVGElement["setPointerCapture"]>();
    svg.releasePointerCapture = vi.fn<SVGSVGElement["releasePointerCapture"]>();
    svg.hasPointerCapture = vi.fn(() => true);
    const decay = host.querySelector('.wui-envelope__handle[data-h="ds"]')!;

    pointer(decay, "pointerdown", { pointerId: 7 });
    pointer(svg, "lostpointercapture", { pointerId: 8 });
    pointer(svg, "pointermove", { pointerId: 8, clientX: 20, clientY: 25 });
    expect(binding.changes).toHaveLength(0);
    pointer(svg, "pointermove", { pointerId: 7, clientX: 20, clientY: 25 });
    frames.flush();
    expect(binding.changes.at(-1)?.decay).toBeCloseTo(1.55);
    expect(binding.changes.at(-1)?.sustain).toBe(0.75);
    expect(svg.setPointerCapture).toHaveBeenCalledWith(7);

    // A cancelled gesture drops the position it had not yet applied.
    const count = binding.changes.length;
    pointer(svg, "pointermove", { pointerId: 7, clientX: 22, clientY: 30 });
    pointer(svg, "pointercancel", { pointerId: 7 });
    expect(svg.releasePointerCapture).toHaveBeenCalledWith(7);
    expect(frames.pending).toBe(0);
    frames.flush();
    expect(binding.changes).toHaveLength(count);
    pointer(svg, "pointermove", { pointerId: 7, clientX: 25, clientY: 50 });
    frames.flush();
    expect(binding.changes).toHaveLength(count);
  });

  it("applies a drag at most once per frame, reads layout once per press and commits the release exactly", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const setEnvelope = vi.spyOn(binding, "setEnvelope");
    const handle = mountEnvelope(host, binding);
    const svg = host.querySelector("svg")!;
    const bounds = vi.fn(() => ({ left: 0, top: 0, width: 100, height: 100 }));
    Object.defineProperty(svg, "getBoundingClientRect", { value: bounds });
    const curve = host.querySelector(".wui-envelope__curve")!;
    const drawn = curve.getAttribute("points");

    pointer(host.querySelector('[data-h="a"]')!, "pointerdown", { pointerId: 3 });
    for (const clientX of [5, 10, 15, 20]) {
      pointer(svg, "pointermove", { pointerId: 3, clientX, clientY: 0 });
    }
    // Nothing is painted or sent between frames, and layout was read at the press only.
    expect(setEnvelope).not.toHaveBeenCalled();
    expect(curve.getAttribute("points")).toBe(drawn);
    expect(frames.pending).toBe(1);
    expect(bounds).toHaveBeenCalledOnce();

    frames.flush();
    expect(setEnvelope).toHaveBeenCalledOnce();
    expect(setEnvelope.mock.calls[0]?.[0].attack).toBeCloseTo(1.6);

    pointer(svg, "pointermove", { pointerId: 3, clientX: 6, clientY: 0 });
    pointer(svg, "pointermove", { pointerId: 3, clientX: 12.5, clientY: 0 });
    pointer(svg, "pointerup", { pointerId: 3, clientX: 12.5, clientY: 0 });
    // The release commits the last position once, without waiting for a frame.
    expect(setEnvelope).toHaveBeenCalledTimes(2);
    expect(setEnvelope.mock.calls[1]?.[0].attack).toBeCloseTo(1);
    expect(frames.pending).toBe(0);
    frames.flush();
    pointer(svg, "lostpointercapture", { pointerId: 3 });
    expect(setEnvelope).toHaveBeenCalledTimes(2);
    expect(bounds).toHaveBeenCalledOnce();

    // A frame still pending at destroy never runs a command.
    pointer(host.querySelector('[data-h="a"]')!, "pointerdown", { pointerId: 4 });
    pointer(svg, "pointermove", { pointerId: 4, clientX: 2, clientY: 0 });
    handle.destroy();
    frames.flush();
    expect(setEnvelope).toHaveBeenCalledTimes(2);
  });

  it("coalesces a synchronous subscriber re-entry and preserves the live control", () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const handle = mountEnvelope(host, binding);
    const attack = range(host, "attack");

    inputValue(attack, 0.75);
    handle.update();

    expect(range(host, "attack")).toBe(attack);
    expect(attack.value).toBe("0.75");
    expect(binding.changes).toHaveLength(1);
  });

  it("keeps drag values tied to the resized plot when the editor is taller than it", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const handle = mountEnvelope(host, binding);
    const svg = host.querySelector("svg")!;
    let plot = {left: 20, top: 30, width: 100, height: 80};
    Object.defineProperty(handle.element, "getBoundingClientRect", {
      value: () => ({...plot, height: 240}),
    });
    Object.defineProperty(svg, "getBoundingClientRect", {value: () => plot});
    pointer(host.querySelector('[data-h="ds"]')!, "pointerdown", {pointerId: 1});
    pointer(svg, "pointermove", {pointerId: 1, clientX: 40, clientY: 50});
    frames.flush();
    expect(binding.changes.at(-1)?.decay).toBeCloseTo(1.55);
    expect(binding.changes.at(-1)?.sustain).toBe(0.75);
    pointer(svg, "pointerup", {pointerId: 1, clientX: 40, clientY: 50});
    // The plot is measured at each press, so the next drag sees the resize.
    plot = {...plot, width: 200, height: 120};
    pointer(host.querySelector('[data-h="ds"]')!, "pointerdown", {pointerId: 1});
    pointer(svg, "pointermove", {pointerId: 1, clientX: 60, clientY: 60});
    frames.flush();
    expect(binding.changes.at(-1)?.decay).toBeCloseTo(1.55);
    expect(binding.changes.at(-1)?.sustain).toBe(0.75);
    handle.destroy();
  });

  it("keeps the last good drawing through a transient snapshot failure", () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const onError = vi.fn();
    const snapshot = binding.snapshot.bind(binding);
    let fail = false;
    binding.snapshot = () => {
      if (fail) throw new Error("snapshot failed");
      return snapshot();
    };
    const handle = mountEnvelope(host, binding, { onError });
    const points = host
      .querySelector(".wui-envelope__curve")
      ?.getAttribute("points");

    fail = true;
    handle.update();

    expect(onError).toHaveBeenCalledOnce();
    expect(
      host.querySelector(".wui-envelope__curve")?.getAttribute("points"),
    ).toBe(points);
  });

  it("normalizes hostile values and ranges without producing invalid geometry", () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    binding.state = {
      envelope: {
        attack: Number.NaN,
        decay: Number.POSITIVE_INFINITY,
        sustain: -2,
        release: 9,
      },
      ranges: { attackMax: 0, decayMax: -1, releaseMax: Number.NaN },
    };

    mountEnvelope(host, binding);

    const curve = host
      .querySelector(".wui-envelope__curve")
      ?.getAttribute("points");
    expect(curve).not.toMatch(/NaN|Infinity/);
    expect(range(host, "attack").max).toBe("2");
    expect(range(host, "sustain").value).toBe("0");
  });

  it("reports synchronous and asynchronous command failures and repaints", async () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const failure = new Error("command failed");
    const rejection = new Error("command rejected");
    const pending = deferred();
    const onError = vi.fn();
    binding.setEnvelope = vi
      .fn()
      .mockImplementationOnce(() => {
        throw failure;
      })
      .mockReturnValueOnce(pending.promise);
    mountEnvelope(host, binding, { onError });

    inputValue(range(host, "attack"), 0.4);
    inputValue(range(host, "decay"), 0.8);
    pending.reject(rejection);
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith(failure);
    expect(onError).toHaveBeenCalledWith(rejection);
    expect(range(host, "attack").value).toBe("0.05");
  });

  it("suppresses stale rejected commands after destroy", async () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const pending = deferred();
    const onError = vi.fn();
    binding.setEnvelope = () => pending.promise;
    const handle = mountEnvelope(host, binding, { onError });
    inputValue(range(host, "attack"), 0.4);

    handle.destroy();
    pending.reject(new Error("late"));
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).not.toHaveBeenCalled();
  });

  it("ignores an older command rejection after the latest command settles", async () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const first = deferred();
    const second = deferred();
    const onError = vi.fn();
    const snapshot = vi.spyOn(binding, "snapshot");
    binding.setEnvelope = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    mountEnvelope(host, binding, { onError });

    inputValue(range(host, "attack"), 0.4);
    inputValue(range(host, "attack"), 0.8);
    second.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const settledSnapshots = snapshot.mock.calls.length;
    const settledValue = range(host, "attack").value;

    first.reject(new Error("stale rejection"));
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).not.toHaveBeenCalled();
    expect(snapshot).toHaveBeenCalledTimes(settledSnapshots);
    expect(range(host, "attack").value).toBe(settledValue);
  });

  it("ignores an older command resolution after the latest command settles", async () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const first = deferred();
    const second = deferred();
    const snapshot = vi.spyOn(binding, "snapshot");
    binding.setEnvelope = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    mountEnvelope(host, binding);

    inputValue(range(host, "release"), 0.6);
    inputValue(range(host, "release"), 1.1);
    second.resolve();
    await Promise.resolve();
    await Promise.resolve();
    const settledSnapshots = snapshot.mock.calls.length;
    const settledValue = range(host, "release").value;

    first.resolve();
    await Promise.resolve();
    await Promise.resolve();

    expect(snapshot).toHaveBeenCalledTimes(settledSnapshots);
    expect(range(host, "release").value).toBe(settledValue);
  });

  it("contains an onError throw at the asynchronous command boundary", async () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    binding.setEnvelope = () => Promise.reject(new Error("rejected"));
    const onError = vi.fn(() => {
      throw new Error("reporting failed");
    });
    mountEnvelope(host, binding, { onError });

    inputValue(range(host, "attack"), 0.4);
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledOnce();
  });

  it("best-effort releases active pointer capture during destroy", () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    const handle = mountEnvelope(host, binding);
    const svg = host.querySelector("svg") as SVGSVGElement & {
      setPointerCapture: Mock<SVGSVGElement["setPointerCapture"]>;
      releasePointerCapture: Mock<SVGSVGElement["releasePointerCapture"]>;
    };
    svg.setPointerCapture = vi.fn<SVGSVGElement["setPointerCapture"]>();
    svg.releasePointerCapture = vi.fn<SVGSVGElement["releasePointerCapture"]>();
    const attack = host.querySelector('.wui-envelope__handle[data-h="a"]')!;
    pointer(attack, "pointerdown", { pointerId: 12 });

    handle.destroy();

    expect(svg.releasePointerCapture).toHaveBeenCalledWith(12);
  });

  it("replaces one host presenter, cleans subscriptions, and preserves unrelated DOM", () => {
    const host = document.createElement("div");
    const unrelated = document.createElement("p");
    host.append(unrelated);
    const first = new FakeEnvelope();
    const second = new FakeEnvelope();
    const old = mountEnvelope(host, first);
    const next = mountEnvelope(host, second);

    expect(first.subscribers.size).toBe(0);
    expect(second.subscribers.size).toBe(1);
    expect(host.querySelectorAll(".wui-envelope")).toHaveLength(1);
    expect(host.contains(unrelated)).toBe(true);

    old.destroy();
    expect(host.contains(next.element)).toBe(true);
    next.destroy();
    expect(second.subscribers.size).toBe(0);
    expect(host.contains(unrelated)).toBe(true);
  });

  it("disables both pointer and native-input editing", () => {
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    binding.state.disabled = true;
    mountEnvelope(host, binding);

    expect(
      host.querySelector(".wui-envelope")?.classList.contains("is-disabled"),
    ).toBe(true);
    expect(
      [...host.querySelectorAll<HTMLInputElement>("input")].every(
        (input) => input.disabled,
      ),
    ).toBe(true);
    inputValue(range(host, "attack"), 1);
    expect(binding.changes).toHaveLength(0);
  });
  it("draws, drags and steps a time where its binding places it, and says it in the binding's words (DEC-104)", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    // Times from 0.01 to 10 seconds placed by their logarithm: 0.1 s is a third of the way, 1 s two thirds.
    class Placed extends FakeEnvelope {
      place(_stage: string, value: number): number { return Math.log10(Math.max(0.01, value) / 0.01) / 3; }
      valueAt(_stage: string, place: number): number { return 0.01 * 10 ** (3 * place); }
      format(stage: string, value: number): string { return stage === "sustain" ? `${value.toFixed(1)}` : `${Math.round(value * 1000)} ms`; }
    }
    const binding = new Placed();
    binding.state = {envelope: {attack: 0.1, decay: 1, sustain: 0.5, release: 0.01}, ranges: {attackMax: 10, decayMax: 10, releaseMax: 10}};
    mountEnvelope(host, binding);
    const svg = host.querySelector("svg")!;
    Object.defineProperty(svg, "getBoundingClientRect", {value: () => ({left: 0, top: 0, width: 100, height: 100})});
    const at = (name: string) => Number(host.querySelector(`[data-h="${name}"]`)!.getAttribute("data-cx"));
    // A third of the attack's quarter, then two thirds of the decay's, the held quarter, and none of the release's.
    expect(at("a")).toBeCloseTo(25 / 3);
    expect(at("ds")).toBeCloseTo(25 / 3 + 50 / 3);
    expect(at("r")).toBeCloseTo(25 / 3 + 50 / 3 + 25);
    expect(["attack", "decay", "sustain", "release"].map((stage) => range(host, stage as never).getAttribute("aria-valuetext"))).toEqual(["100 ms", "1000 ms", "0.5", "10 ms"]);

    // A drag to the middle of the attack's quarter is the middle of its placing, not half its longest.
    pointer(host.querySelector('[data-h="a"]')!, "pointerdown", {pointerId: 1});
    pointer(svg, "pointermove", {pointerId: 1, clientX: 12.5, clientY: 0});
    frames.flush();
    expect(binding.changes.at(-1)?.attack).toBeCloseTo(0.01 * 10 ** 1.5);
    pointer(svg, "pointerup", {pointerId: 1, clientX: 12.5, clientY: 0});

    // A key steps along the placing too, and what is read out is the binding's words.
    const release = range(host, "release");
    expect([release.min, release.max, release.value]).toEqual(["0", "1", "0"]);
    inputValue(release, 2 / 3);
    expect(binding.changes.at(-1)?.release).toBeCloseTo(1);
    expect(range(host, "release").getAttribute("aria-valuetext")).toBe("1000 ms");
    // Sustain is a level, placed by no one.
    expect(range(host, "sustain").max).toBe("1");
  });
  it("fills a box its host sized, the curve taking the whole box, from one stylesheet for every envelope there (DEC-104)", () => {
    const first = document.body.appendChild(document.createElement("div"));
    const second = document.body.appendChild(document.createElement("div"));
    const one = mountEnvelope(first, new FakeEnvelope(), {fill: true, stylesheet: "shared"});
    const two = mountEnvelope(second, new FakeEnvelope(), {fill: true, stylesheet: "shared"});
    expect(one.element.dataset.fill).toBe("true");
    expect(first.querySelector("style")).toBeNull();
    expect(document.head.querySelectorAll("style").length).toBe(1);
    // An editor that keeps its own height says nothing.
    const own = document.createElement("div");
    expect(mountEnvelope(own, new FakeEnvelope()).element.dataset.fill).toBeUndefined();
    // What makes it fill is written after the plot's own height, so it is what holds.
    const at = (text: string) => { const index = envelopeStyle.indexOf(text); expect(index).toBeGreaterThan(-1); return index; };
    expect(at(".wui-envelope[data-fill='true'] > .wui-envelope__svg")).toBeGreaterThan(at(":where(.wui-envelope__svg) {"));
    expect(at(".wui-envelope[data-fill='true'])")).toBeGreaterThan(at(":where(.wui-envelope) {"));
    one.destroy();
    two.destroy();
    document.body.replaceChildren();
  });
  it("takes hold of the nearest handle a press just misses, and of the held level alone where the press is on it", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEnvelope();
    // In a plot 100 by 100: attack at 2.5, 0 · decay and sustain at 5, 40 · the held level runs to 30, 40 · release at 35, 100.
    binding.state = {envelope: {attack: 0.2, decay: 0.2, sustain: 0.6, release: 0.4}, ranges: {attackMax: 2, decayMax: 2, releaseMax: 2}};
    mountEnvelope(host, binding);
    const svg = host.querySelector("svg")!;
    Object.defineProperty(svg, "getBoundingClientRect", {value: () => ({left: 0, top: 0, width: 100, height: 100})});
    const press = (x: number, y: number, toX: number, toY: number) => {
      pointer(svg, "pointerdown", {pointerId: 1, clientX: x, clientY: y});
      pointer(svg, "pointermove", {pointerId: 1, clientX: toX, clientY: toY});
      frames.flush();
      pointer(svg, "pointerup", {pointerId: 1, clientX: toX, clientY: toY});
    };
    // Ten pixels from the release handle, on the plot itself: the release is dragged.
    press(41, 92, 45, 92);
    expect(binding.changes.at(-1)).toMatchObject({attack: 0.2, decay: 0.2, sustain: 0.6});
    expect(binding.changes.at(-1)!.release).toBeCloseTo(1.2);
    // On the held level, away from its handle: the level moves and no time does, however far across the drag goes.
    const before = binding.changes.length;
    press(20, 44, 60, 75);
    expect(binding.changes.at(-1)).toMatchObject({attack: 0.2, decay: 0.2, sustain: 0.25});
    expect(binding.changes.at(-1)!.release).toBeCloseTo(1.2);
    expect(binding.changes.length).toBeGreaterThan(before);
    // The held level has a handle of its own, at the end of the held line, and that handle shows it is held.
    const held = host.querySelector('[data-h="s"]')!;
    expect([held.getAttribute("data-cx"), held.getAttribute("data-cy")]).toEqual(["30", "75"]);
    pointer(svg, "pointerdown", {pointerId: 2, clientX: 20, clientY: 75});
    expect(held.classList.contains("is-dragging")).toBe(true);
    pointer(svg, "pointerup", {pointerId: 2, clientX: 20, clientY: 75});
    expect(held.classList.contains("is-dragging")).toBe(false);
    // Dragged itself, it moves the level and no time, wherever the pointer goes across.
    pointer(held, "pointerdown", {pointerId: 3});
    pointer(svg, "pointermove", {pointerId: 3, clientX: 90, clientY: 10});
    frames.flush();
    pointer(svg, "pointerup", {pointerId: 3, clientX: 90, clientY: 10});
    expect(binding.changes.at(-1)).toMatchObject({attack: 0.2, decay: 0.2, sustain: 0.9});
    press(20, 12, 20, 75);
    expect(binding.changes.at(-1)).toMatchObject({sustain: 0.25});
    // A press on nothing takes hold of nothing.
    const count = binding.changes.length;
    press(80, 30, 90, 60);
    expect(binding.changes).toHaveLength(count);
  });

  it("reads a drag inside the room the plot keeps round itself", () => {
    const frames = installFrames();
    const host = document.body.appendChild(document.createElement("div"));
    const binding = new FakeEnvelope();
    mountEnvelope(host, binding, {fill: true});
    const svg = host.querySelector<SVGSVGElement>("svg")!;
    // A box of 120 by 120 with ten pixels kept on every side: the plot is the 100 by 100 inside it.
    svg.style.padding = "10px";
    Object.defineProperty(svg, "getBoundingClientRect", {value: () => ({left: 0, top: 0, width: 120, height: 120})});
    pointer(host.querySelector('[data-h="ds"]')!, "pointerdown", {pointerId: 1});
    pointer(svg, "pointermove", {pointerId: 1, clientX: 30, clientY: 35});
    frames.flush();
    expect(binding.changes.at(-1)?.decay).toBeCloseTo(1.55);
    expect(binding.changes.at(-1)?.sustain).toBe(0.75);
    pointer(svg, "pointerup", {pointerId: 1, clientX: 30, clientY: 35});
    document.body.replaceChildren();
  });
});
