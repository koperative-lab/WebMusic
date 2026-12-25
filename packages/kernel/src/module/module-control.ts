// What a module that shows a control offers a presenter, with no DOM
// (DEC-097): which control it is, the state to draw, and how a user action
// reaches it. A UI Kit `/controls` presenter is bound to it by a host.

import {ModuleCapabilities, createCapabilityKey, type CapabilityKey} from './capability';
import {GraphModule} from './graph-module';
import type {MappableParameter} from './mapping';
import {floatAtom, intAtom, message, type JsonValue, type Message} from './message';
import type {ModuleHandle} from './registry';
import {inputClockFor} from '../input-clock';

/**
 * The control a module offers a host (DEC-078): the kind that shows it, the state
 * to draw, change notifications, and the commands it takes.
 */
export interface ModuleControl {
  /** Which control shows the module, such as `toggle`, `slider` or `matrix`. */
  readonly kind: string;
  /** The state to draw; its shape depends on `kind` (see the Kernel reference). */
  snapshot(): JsonValue;
  /** Notified after every change of the snapshot. */
  subscribe(listener: () => void): () => void;
  /**
   * A user action, as a message into the module's first input. With the
   * gesture that made it, an untimed message carries the gesture's time on
   * the audio clock (DEC-143), as heard.
   */
  interact(message: Message, gesture?: {readonly timeStamp: number}): void;
  /**
   * What the module shows of something that moves by itself (DEC-104): a
   * parameter's value as its modulation has it now. Read when a frame is
   * drawn; no listener is told when it changes, and it is not in the
   * snapshot. Undefined when nothing moves it.
   */
  live?(): JsonValue | undefined;
  /**
   * True for a control of a parameter (DEC-100): it holds no value, and what
   * drives it drives that parameter. A device learned on it is a binding of
   * the parameter, and a mapping finds no value of the control's own to write.
   */
  readonly ofParameter?: boolean;
  /**
   * For a control of kind `canvas` (DEC-146): what its canvas is lent to. The
   * module draws there off the page, once each time the page draws a frame.
   * Read it again when the control changes: a drawing that was started again
   * has another surface, which needs a canvas of its own.
   */
  readonly surface?: DrawingSurface;
}

/**
 * What a pointer does on a drawing (DEC-188): a mouse, a finger, a pen or the
 * keyboard, whose arrow keys move a point and whose Space or Enter presses
 * there. `x` and `y` are CSS pixels from the drawing's top left, as `draw`
 * counts them; a press that is dragged off the canvas goes on, so they may lie
 * outside it.
 */
export interface DrawingPointer {
  /** `down` and `up` of a press, `move` while it is held or, but for a finger, over the canvas, `cancel` when the browser takes the press away. */
  readonly type: 'down' | 'move' | 'up' | 'cancel';
  /** The same for one press from its `down` to its `up`; fingers held together differ, and the keyboard's is −1. */
  readonly id: number;
  readonly x: number;
  readonly y: number;
  /** Whether this pointer is held down now. */
  readonly pressed: boolean;
  /** 0 to 1; 0.5 for a pressed mouse or key. */
  readonly pressure: number;
  readonly kind: 'mouse' | 'touch' | 'pen' | 'keyboard';
  readonly shift: boolean;
}

/** What a page lends a drawing (DEC-146): a canvas, the frames it draws, and the size it is shown at. */
export interface DrawingSurface {
  /** Take `canvas` (an `HTMLCanvasElement` the drawing may move off the page), shown at `size`; returns what gives it back. */
  attach(canvas: unknown, size: {readonly width: number; readonly height: number; readonly ratio?: number}): () => void;
  /** Called once each time the page draws a frame. */
  frame(): void;
  /** Hold one frame at the given Session position in seconds, or resume with null. Does not seek the player. */
  freeze?(seconds: number | null): void;
  /** Completed and skipped frame requests, recent frames per second and the last draw's wall time in milliseconds. */
  statistics?(): {readonly frames: number; readonly dropped: number; readonly fps: number; readonly drawMs: number};
  /** The canvas is shown at a new size, or on a screen of another pixel ratio. */
  resize(size: {readonly width: number; readonly height: number; readonly ratio?: number}): void;
  /**
   * Hand it what a pointer did (DEC-188), with the gesture that did it: the
   * code's `pointer(event)` is called with the gesture's `time` on the audio
   * clock. A drawing whose code has no such function says so in its control's
   * snapshot, by having no `pointer: true` there, and is given nothing.
   */
  pointer?(event: DrawingPointer, gesture?: {readonly timeStamp: number}): void;
  /**
   * Read what it shows now (DEC-186), whether or not the page is shown;
   * undefined while it has no canvas, and where its code does not answer. With
   * `image` the reading holds its picture too, which a hidden page's own canvas
   * element does not (DEC-189).
   */
  read?(options?: {readonly image?: boolean}): Promise<DrawingReading | undefined>;
}

/** What a drawing shows now, read where it is drawn (DEC-186). */
export interface DrawingReading {
  /**
   * The words that show on it: each text of which a part is on the canvas, in
   * the clip it was written in, and neither cleared nor painted over since, and
   * where it was written, in CSS pixels. Where more than 400 do, the last ones.
   */
  readonly texts: readonly {readonly text: string; readonly x: number; readonly y: number}[];
  /** How many frames it has drawn. */
  readonly frames: number;
  /** A number that is the same while the picture is; absent where the browser does not let it be read. */
  readonly picture?: number;
  /** How much of it holds ink, 0 to 1. */
  readonly ink?: number;
  /** The picture itself, where it was asked for and the browser can make it; the reader closes it. */
  readonly image?: ImageBitmap;
}

/** The capability key under which a module offers its control. */
export const MODULE_CONTROL: CapabilityKey<ModuleControl> = /* @__PURE__ */ createCapabilityKey<ModuleControl>('webmusic.module-control', {shared: true});

/** Read a module's control from any module handle that offers one. */
export function moduleControlOf(module: ModuleHandle | undefined): ModuleControl | undefined {
  return module?.capabilities?.get(MODULE_CONTROL);
}

/**
 * The parameter name by which a mapping targets the value a control module
 * holds itself (DEC-100), as a preset names it: a toggle's state, the number
 * of a number box, a slider or a dial, the choice of a menu or of tabs. Such
 * a value is no parameter — the module has no `ParamHandle` for it — so a
 * project names it with this word where a parameter's ID would stand. The
 * depth a `ModulationDepth` sets (DEC-104) is named the same way: it is a
 * modulation's, and no parameter either.
 */
export const CONTROL_VALUE = '#value';

const VALUE_CONTROLS: readonly string[] = ['toggle', 'number', 'slider', 'dial', 'menu', 'tab', 'list'];

/**
 * The value a control module holds, as something a mapping writes: its range
 * from the control's own state and a write as an untimed message into the
 * module, which then sends the value on as it does for a user. A toggle runs
 * 0 to 1, a menu or tabs over their items, a number over the range it was
 * given — 0 to 127 where it has none — and a modulation's depth over the
 * span its control shows, below zero and above. Undefined for a module that
 * shows no such control; for a control of a parameter (`ofParameter`), which
 * holds no value: its parameter is the target; and while the control says it
 * is `disabled`, when there is nothing for a write to reach.
 */
export function controlValueParameter(module: ModuleHandle | undefined): MappableParameter | undefined {
  const control = moduleControlOf(module);
  if (!control || !VALUE_CONTROLS.includes(control.kind)) return undefined;
  const read = (): Record<string, JsonValue> => {
    const state = control.snapshot();
    return state !== null && typeof state === 'object' && !Array.isArray(state) ? state as Record<string, JsonValue> : {};
  };
  if (control.ofParameter) return undefined;
  const state = read();
  if (state.disabled === true) return undefined;
  const finite = (value: JsonValue | undefined, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const range = control.kind === 'toggle' ? {min: 0, max: 1}
    : control.kind === 'menu' || control.kind === 'tab' || control.kind === 'list' ? {min: 0, max: Math.max(0, (Array.isArray(state.items) ? state.items.length : 1) - 1)}
    : {min: finite(state.min, 0), max: finite(state.max, 127)};
  return {
    descriptor: {range},
    snapshot: {disposed: false},
    setBaseValue: value => {
      if (!Number.isFinite(value)) return;
      control.interact(read().float === true ? message('float', [floatAtom(value)]) : message('int', [intAtom(Math.round(value))]));
    },
  };
}

/** A module that shows a control: it lends its state and takes user actions. */
export abstract class ControlModule extends GraphModule {
  #capabilities?: ModuleCapabilities;
  /** Which control shows this module. */
  abstract readonly kind: string;
  /** The state a presenter draws. */
  abstract snapshot(): JsonValue;
  /** A message at the first input; `false` for one it has no use for (DEC-190). */
  protected abstract receive(value: Message): void | false;
  /** A message given the time of the gesture that made it; as it was when there is no audio clock to place it on. */
  #timed(value: Message, gesture: {readonly timeStamp: number}): Message {
    try { return {...value, time: inputClockFor(this.audio()).timeOfEvent(gesture)}; } catch { return value; }
  }
  /** What moves by itself, for a presenter that draws it on a frame (DEC-104); nothing unless a module says so. */
  live(): JsonValue | undefined { return undefined; }
  /** Whether this is a control of a parameter, which holds no value of its own (DEC-100); false unless a module says so. */
  get ofParameter(): boolean { return false; }

  override get capabilities(): ModuleCapabilities {
    return this.#capabilities ??= new ModuleCapabilities().with(MODULE_CONTROL, Object.freeze<ModuleControl>({
      kind: this.kind,
      snapshot: () => this.snapshot(),
      subscribe: listener => this.watch(listener),
      interact: (value, gesture) => { if (!this.disposed) this.guard(() => {
        if (this.receive(value.time === undefined && gesture ? this.#timed(value, gesture) : value) !== false) return;
        const first = this.describePorts().find(port => port.direction === 'input');
        this.ignored({port: first?.id ?? 'input', message: value, takes: first?.label ?? 'nothing'});
      }); },
      live: () => this.disposed ? undefined : this.live(),
      ...(this.ofParameter ? {ofParameter: true} : {}),
    }));
  }
}
