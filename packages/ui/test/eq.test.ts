// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from "vitest";
import {eqStyle, mountEq, type EqBinding, type EqState} from "../src/eq";

function pointer(target: Element, type: string, init: Record<string, number>): void {
  const event = new Event(type, {bubbles: true});
  Object.assign(event, {clientX: 0, clientY: 0}, init);
  target.dispatchEvent(event);
}

/** A hand-driven animation-frame queue: drags apply at most once per frame. */
function installFrames(): {flush(): void; readonly pending: number} {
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

class FakeEq implements EqBinding {
  state: EqState = {
    ready: true,
    bands: [
      {frequency: 120, gain: 0, q: 0.8},
      {frequency: 1_000, gain: 3, q: 0.9},
    ],
    response: [
      {x: 0, gain: 0},
      {x: 1, gain: 6},
    ],
  };
  readonly writes: Array<{index: number; frequency: number; gain: number}> = [];
  readonly subscribers = new Set<() => void>();

  snapshot(): EqState {
    return this.state;
  }

  setBand(index: number, band: {frequency: number; gain: number}): void {
    this.writes.push({index, ...band});
    this.state.bands[index] = {...this.state.bands[index], ...band};
    this.subscribers.forEach((notify) => notify());
  }

  subscribe(notify: () => void): () => void {
    this.subscribers.add(notify);
    return () => this.subscribers.delete(notify);
  }
}

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("mountEq", () => {
  afterEach(() => document.body.replaceChildren());

  it("exposes the empty-state node through the handle and keeps caller content", () => {
    const host = document.createElement("div");
    const binding = new FakeEq();
    const handle = mountEq(host, binding, {emptyLabel: "No graph yet"});

    const empty = handle.emptyElement();
    expect(handle.element.contains(empty)).toBe(true);
    expect(empty.textContent).toBe("No graph yet");

    const code = document.createElement("code");
    code.textContent = ".context";
    empty.replaceChildren("Assign ", code);
    handle.update();
    expect(handle.emptyElement()).toBe(empty);
    expect(empty.querySelector("code")?.textContent).toBe(".context");
    handle.destroy();
  });

  it("renders response, points, parts and accessible band inputs", () => {
    const host = document.createElement("div");
    const binding = new FakeEq();
    const handle = mountEq(host, binding, {
      classNames: {root: "graph", point: "point"},
      parts: {root: "control", point: "handle"},
    });

    expect(handle.element.classList).toContain("graph");
    expect(handle.element.getAttribute("part")).toContain("control");
    expect(host.querySelectorAll(".point")).toHaveLength(2);
    expect(host.querySelector(".point")?.getAttribute("part")).toContain("handle");
    expect(host.querySelector(".wui-eq__curve")?.getAttribute("points")).toBe("0,50 100,33.333333333333336");
    // No figures (DEC-177): the bands' values are said to assistive technology only, and a page draws its own.
    expect(host.querySelector(".wui-eq__readout")).toBeNull();
    expect([...handle.element.children].map((node) => node.getAttribute("class"))).toEqual(["wui-eq__svg", "wui-eq__empty", "wui-eq__inputs"]);
    // The response is shaded against 0 dB, not against the floor.
    expect(host.querySelector(".wui-eq__area")?.getAttribute("points")).toBe("0,50 0,50 100,33.333333333333336 100,50");
    // A sparse dotted log grid: a line at each decade, and 12 dB up and down.
    expect([...host.querySelectorAll(".wui-eq__grid line")].map((line) => [line.getAttribute("x1"), line.getAttribute("y1")]))
      .toEqual([["18.82", "0"], ["54.82", "0"], ["90.81", "0"], ["0", "83.33"], ["0", "16.67"]]);
    expect(host.querySelectorAll('input[type="range"]')).toHaveLength(4);
    expect(host.querySelector("input")?.getAttribute("aria-label")).toBe("Band 1 frequency");
  });

  it("keeps square points square across non-uniform SVG resizes", () => {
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
    const handle = mountEq(host, new FakeEq());
    let scaleX = 5;
    Object.defineProperty(handle.svg, "getScreenCTM", {
      configurable: true,
      value: () => ({a: scaleX, b: 0, c: 0, d: 1}),
    });

    resize([], {} as ResizeObserver);

    const circles = [...host.querySelectorAll<SVGRectElement>("rect.wui-eq__point")];
    expect(observe).toHaveBeenCalledWith(handle.svg);
    expect(host.querySelectorAll("circle")).toHaveLength(0);
    expect(circles).toHaveLength(2);
    expect(circles.every((circle) => circle.classList.contains("wui-eq__point"))).toBe(true);
    expect(circles.every((circle) => circle.getAttribute("transform")?.includes("scale(0.2 1)"))).toBe(true);

    scaleX = 2;
    resize([], {} as ResizeObserver);
    expect(circles.every((circle) => circle.getAttribute("transform")?.includes("scale(0.5 1)"))).toBe(true);
    // Nine pixels on screen, centred on the band's place.
    expect(circles.every((circle) => circle.getAttribute("width") === "9")).toBe(true);
    expect(circles.every((circle) => Math.abs(Number(circle.getAttribute("y")) - (Number(circle.dataset.cy) - 4.5)) < 0.001)).toBe(true);

    handle.destroy();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it("keeps pointer ownership and submits logarithmic frequency plus gain", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEq();
    mountEq(host, binding);
    const svg = host.querySelector<SVGSVGElement>("svg")!;
    Object.defineProperty(svg, "getBoundingClientRect", {
      value: () => ({left: 0, top: 0, width: 100, height: 100}),
    });
    const point = host.querySelector(".wui-eq__point")!;

    pointer(point, "pointerdown", {pointerId: 4, clientX: 0, clientY: 0});
    pointer(svg, "pointermove", {pointerId: 7, clientX: 100, clientY: 100});
    frames.flush();
    expect(binding.writes).toHaveLength(0);
    pointer(svg, "pointermove", {pointerId: 4, clientX: 100, clientY: 0});
    frames.flush();
    expect(binding.writes[0]).toEqual({index: 0, frequency: 18_000, gain: 18});
  });

  it("coalesces a drag to one band write per frame and commits the release once", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEq();
    const snapshot = vi.spyOn(binding, "snapshot");
    const handle = mountEq(host, binding);
    const bounds = vi.fn(() => ({left: 0, top: 0, width: 100, height: 100}));
    Object.defineProperty(handle.svg, "getBoundingClientRect", {value: bounds});
    const point = host.querySelector(".wui-eq__point")!;

    pointer(point, "pointerdown", {pointerId: 2});
    const reads = snapshot.mock.calls.length;
    for (const clientY of [10, 20, 30, 40, 50]) {
      pointer(handle.svg, "pointermove", {pointerId: 2, clientX: 50, clientY});
    }
    expect(binding.writes).toHaveLength(0);
    expect(snapshot.mock.calls.length).toBe(reads);
    expect(frames.pending).toBe(1);
    frames.flush();
    expect(binding.writes).toEqual([{index: 0, frequency: 735, gain: -0}]);

    pointer(handle.svg, "pointermove", {pointerId: 2, clientX: 50, clientY: 25});
    pointer(handle.svg, "pointerup", {pointerId: 2, clientX: 50, clientY: 25});
    expect(binding.writes).toHaveLength(2);
    expect(binding.writes[1]).toEqual({index: 0, frequency: 735, gain: 9});
    frames.flush();
    expect(binding.writes).toHaveLength(2);
    expect(bounds).toHaveBeenCalledOnce();

    pointer(point, "pointerdown", {pointerId: 5});
    pointer(handle.svg, "pointermove", {pointerId: 5, clientX: 10, clientY: 10});
    pointer(handle.svg, "pointercancel", {pointerId: 5});
    frames.flush();
    expect(binding.writes).toHaveLength(2);
    handle.destroy();
  });

  it("exposes focusable band ranges, announces physical values and marks the focused band", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const binding = new FakeEq();
    const handle = mountEq(host, binding);
    const frequency = host.querySelector<HTMLInputElement>('input[data-i="1"][data-axis="frequency"]')!;
    const gain = host.querySelector<HTMLInputElement>('input[data-i="1"][data-axis="gain"]')!;
    const point = host.querySelector('.wui-eq__point[data-i="1"]')!;
    expect(frequency.closest("[hidden]")).toBeNull();
    expect(frequency.getAttribute("aria-valuetext")).toBe("1000 hertz");
    expect(gain.getAttribute("aria-valuetext")).toBe("3.0 decibels");

    frequency.focus();
    expect(document.activeElement).toBe(frequency);
    expect(point.classList.contains("is-focused")).toBe(true);
    expect(host.querySelectorAll(".is-focused")).toHaveLength(1);
    gain.focus();
    expect(point.classList.contains("is-focused")).toBe(true);
    gain.value = "1";
    gain.dispatchEvent(new Event("input", {bubbles: true}));
    expect(binding.writes.at(-1)).toEqual({index: 1, frequency: 1000, gain: 18});
    expect(gain.getAttribute("aria-valuetext")).toBe("18.0 decibels");
    gain.blur();
    expect(point.classList.contains("is-focused")).toBe(false);
    handle.destroy();
  });

  it("clears band focus when the binding replaces its band controls", () => {
    const host = document.createElement("div");
    document.body.append(host);
    const binding = new FakeEq();
    const handle = mountEq(host, binding);
    host.querySelector<HTMLInputElement>('input[data-i="1"]')!.focus();
    binding.state.bands = [{frequency: 400, gain: -2}];
    handle.update();
    expect(host.querySelector(".is-focused")).toBeNull();
    expect(host.querySelector<HTMLInputElement>('input[data-axis="gain"]')!.getAttribute("aria-valuetext")).toBe("-2.0 decibels");
    expect(host.querySelectorAll('input[type="range"]')).toHaveLength(2);
    handle.destroy();
  });

  it("fills a box its host sized, the plot taking the whole box and pointers mapped inside the room it keeps for its points", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEq();
    const handle = mountEq(host, binding, {fill: true});
    expect(handle.element.dataset.fill).toBe("true");
    expect(mountEq(document.createElement("div"), new FakeEq()).element.dataset.fill).toBeUndefined();
    // What makes it fill is written after the plot's own height, so it is what holds.
    const at = (text: string) => { const index = eqStyle.indexOf(text); expect(index).toBeGreaterThan(-1); return index; };
    expect(at(".wui-eq[data-fill='true'] > .wui-eq__svg")).toBeGreaterThan(at(":where(.wui-eq__svg) {"));
    expect(at(".wui-eq[data-fill='true'])")).toBeGreaterThan(at(":where(.wui-eq) {"));
    // A plot 100 by 80 inside ten pixels of room: the middle of the room is the middle of the plot.
    handle.svg.style.padding = "10px";
    Object.defineProperty(handle.svg, "getBoundingClientRect", {value: () => ({left: 0, top: 0, width: 120, height: 100})});
    pointer(host.querySelector(".wui-eq__point")!, "pointerdown", {pointerId: 1});
    pointer(handle.svg, "pointermove", {pointerId: 1, clientX: 60, clientY: 50});
    frames.flush();
    expect(binding.writes.at(-1)).toEqual({index: 0, frequency: 735, gain: -0});
    pointer(handle.svg, "pointerup", {pointerId: 1});
    handle.destroy();
  });

  it("adds a band where the plot is double-clicked or after a band with Enter, and takes one out by a double-click or Delete (DEC-178)", () => {
    // Without the commands the bands are what it is given.
    const fixed = mountEq(document.createElement("div"), new FakeEq());
    expect(fixed.svg.dataset.add).toBe("false");
    fixed.svg.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, clientX: 50, clientY: 50}));
    expect(fixed.svg.querySelectorAll(".wui-eq__point")).toHaveLength(2);

    class Editable extends FakeEq {
      readonly added: Array<{frequency: number; gain: number; q: number}> = [];
      addBand(band: {frequency: number; gain: number; q: number}): void {
        this.added.push(band);
        this.state.bands = [...this.state.bands, band].sort((a, b) => a.frequency - b.frequency);
        this.subscribers.forEach((notify) => notify());
      }
      removeBand(index: number): void {
        this.state.bands = this.state.bands.filter((_, at) => at !== index);
        this.subscribers.forEach((notify) => notify());
      }
    }
    const host = document.createElement("div");
    document.body.append(host);
    const binding = new Editable();
    const handle = mountEq(host, binding);
    Object.defineProperty(handle.svg, "getBoundingClientRect", {value: () => ({left: 0, top: 0, width: 100, height: 100})});
    expect(handle.svg.dataset.add).toBe("true");
    const frequencies = () => binding.state.bands.map((band) => band.frequency);
    // The middle of the plot across and a quarter down: 735 Hz, 9 dB up.
    handle.svg.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, clientX: 50, clientY: 25}));
    expect(binding.added.at(-1)).toEqual({frequency: 735, gain: 9, q: 1});
    expect(host.querySelectorAll(".wui-eq__point")).toHaveLength(3);
    expect(host.querySelectorAll('input[type="range"]')).toHaveLength(6);
    // A double-click on a point takes its band out. The press before it captured the pointer, so the
    // double-click reaches the plot: the point is found by where it is, not as the event's target.
    const added = host.querySelector<SVGRectElement>('.wui-eq__point[data-i="1"]')!;
    handle.svg.dispatchEvent(new MouseEvent("dblclick", {bubbles: true, clientX: Number(added.dataset.cx) + 3, clientY: Number(added.dataset.cy) + 3}));
    expect(frequencies()).toEqual([120, 1000]);
    expect(binding.added).toHaveLength(1);

    // Enter adds a band halfway, by ratio, to the next and moves the focus to it; Delete takes it out again.
    const first = host.querySelector<HTMLInputElement>('input[data-i="0"][data-axis="frequency"]')!;
    expect(first.getAttribute("aria-keyshortcuts")).toBe("Enter Delete");
    first.focus();
    first.dispatchEvent(new KeyboardEvent("keydown", {key: "Enter", bubbles: true, cancelable: true}));
    expect(binding.added.at(-1)).toEqual({frequency: 346, gain: 0, q: 0.8});
    expect(document.activeElement).toBe(host.querySelector('input[data-i="1"][data-axis="frequency"]'));
    (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent("keydown", {key: "Delete", bubbles: true, cancelable: true}));
    expect(frequencies()).toEqual([120, 1000]);
    expect(document.activeElement).toBe(host.querySelector('input[data-i="0"][data-axis="frequency"]'));
    // A disabled band stays.
    binding.state.bands[1]!.disabled = true;
    handle.update();
    host.querySelector('.wui-eq__point[data-i="1"]')!.dispatchEvent(new MouseEvent("dblclick", {bubbles: true}));
    expect(frequencies()).toEqual([120, 1000]);
    handle.destroy();
    document.body.replaceChildren();
  });

  it("maps dragging to the resized SVG rather than its taller root", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEq();
    const handle = mountEq(host, binding);
    let plot = {left: 20, top: 30, width: 100, height: 80};
    Object.defineProperty(handle.element, "getBoundingClientRect", {
      value: () => ({...plot, height: 240}),
    });
    Object.defineProperty(handle.svg, "getBoundingClientRect", {value: () => plot});
    pointer(host.querySelector(".wui-eq__point")!, "pointerdown", {pointerId: 1});
    pointer(handle.svg, "pointermove", {pointerId: 1, clientX: 70, clientY: 70});
    frames.flush();
    expect(binding.writes.at(-1)).toEqual({index: 0, frequency: 735, gain: -0});
    pointer(handle.svg, "pointerup", {pointerId: 1});
    // The plot is measured at each press, so the next drag sees the resize.
    plot = {...plot, width: 200, height: 120};
    pointer(host.querySelector(".wui-eq__point")!, "pointerdown", {pointerId: 1});
    pointer(handle.svg, "pointermove", {pointerId: 1, clientX: 120, clientY: 90});
    frames.flush();
    expect(binding.writes.at(-1)).toEqual({index: 0, frequency: 735, gain: -0});
    handle.destroy();
  });

  it("preserves caller DOM, replaces same-host mounts and cleans subscriptions", () => {
    const host = document.createElement("div");
    const caller = document.createElement("span");
    host.append(caller);
    const firstBinding = new FakeEq();
    const first = mountEq(host, firstBinding);
    const secondBinding = new FakeEq();
    const second = mountEq(host, secondBinding);

    expect(host.contains(caller)).toBe(true);
    expect(host.querySelectorAll(".wui-eq")).toHaveLength(1);
    expect(firstBinding.subscribers.size).toBe(0);
    expect(secondBinding.subscribers.size).toBe(1);
    first.destroy();
    expect(host.querySelectorAll(".wui-eq")).toHaveLength(1);
    second.destroy();
    expect(host.contains(caller)).toBe(true);
    expect(secondBinding.subscribers.size).toBe(0);
  });

  it("rolls back an async command failure and contains a throwing reporter", async () => {
    const host = document.createElement("div");
    const error = new Error("write failed");
    const binding = new FakeEq();
    binding.setBand = vi.fn(() => Promise.reject(error));
    const onError = vi.fn(() => {
      throw new Error("report failed");
    });
    mountEq(host, binding, {onError});
    const input = host.querySelector<HTMLInputElement>('input[data-i="0"][data-axis="gain"]')!;
    input.value = "1";
    input.dispatchEvent(new Event("input", {bubbles: true}));
    await Promise.resolve();
    await Promise.resolve();

    expect(onError).toHaveBeenCalledWith(error);
    expect(input.value).toBe("0.5");
  });

  it("moves a band by a key at every frequency, up and down, and leaves what the key does not set", () => {
    const host = document.createElement("div");
    const binding = new FakeEq();
    mountEq(host, binding);
    const range = (axis: string) => host.querySelector<HTMLInputElement>(`input[data-i="0"][data-axis="${axis}"]`)!;
    /** An arrow on a native range: one of its steps from where it stands. */
    const press = (axis: string, way: number) => {
      const input = range(axis), next = Math.min(1, Math.max(0, Number(input.value) + way * Number(input.step)));
      input.value = String(next);
      input.dispatchEvent(new Event("input", {bubbles: true}));
      return binding.state.bands[0]!;
    };
    /** Every place a held arrow stops moving the band, on its way to `end`. */
    const walk = (way: number, end: number) => {
      const stuck: number[] = [];
      for (let presses = 0; binding.state.bands[0]!.frequency !== end && !stuck.length && presses < 2_000; presses++) {
        const from = binding.state.bands[0]!.frequency;
        if ((press("frequency", way).frequency - from) * way <= 0) stuck.push(from);
      }
      return stuck;
    };
    for (const frequency of [30, 31, 40.4, 72, 120.5]) {
      binding.state.bands[0] = {frequency, gain: 1.3, q: 0.8};
      binding.setBand(1, {frequency: 1_000, gain: 3});
      expect(press("frequency", 1).frequency).toBeGreaterThan(frequency);
      expect(press("frequency", 1).gain).toBe(1.3);
    }
    binding.setBand(0, {frequency: 30, gain: 0});
    expect([walk(1, 18_000), binding.state.bands[0]!.frequency]).toEqual([[], 18_000]);
    expect([walk(-1, 30), binding.state.bands[0]!.frequency]).toEqual([[], 30]);
    // Its gain is another field: the frequency stays what it is, a fraction too.
    binding.setBand(0, {frequency: 440.5, gain: 0});
    const {frequency, gain} = press("gain", 1);
    expect([frequency, gain! > 0]).toEqual([440.5, true]);
  });

  it("ends a drag when its band is taken away, and goes on when another is", () => {
    const frames = installFrames();
    const host = document.createElement("div");
    const binding = new FakeEq();
    binding.state.bands.push({frequency: 6_000, gain: -3, q: 1}, {frequency: 9_000, gain: -6, q: 1});
    const handle = mountEq(host, binding);
    vi.spyOn(handle.svg, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 100, 100));
    const drag = (clientX: number, clientY: number) => { pointer(handle.svg, "pointermove", {pointerId: 1, clientX, clientY}); frames.flush(); };
    const take = (index: number) => { binding.state = {...binding.state, bands: binding.state.bands.filter((_, at) => at !== index)}; binding.subscribers.forEach((notify) => notify()); };
    pointer(host.querySelector('[data-i="1"]')!, "pointerdown", {pointerId: 1, button: 0});
    drag(40, 20);
    expect(binding.writes.at(-1)?.index).toBe(1);
    // The last one: the band in the hand is where it was.
    take(3);
    drag(45, 25);
    expect(binding.writes).toHaveLength(2);
    // The one in the hand: the next has its place, and nothing holds it.
    take(1);
    const next = {...binding.state.bands[1]!};
    drag(10, 10);
    expect(binding.writes).toHaveLength(2);
    expect(binding.state.bands[1]).toEqual(next);
    expect(host.querySelector(".is-dragging")).toBeNull();
    handle.destroy();
  });
});
