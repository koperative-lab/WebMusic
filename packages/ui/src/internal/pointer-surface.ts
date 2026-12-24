/**
 * Reusable multi-pointer interaction for discrete pitch surfaces: the keys of
 * a keyboard that is played (DEC-114).
 */

import {followLift, selectNothing} from './drag';

export interface PointerSurfaceOptions {
  /** Root used for hit-testing; playable nodes are scoped to the attached board. */
  root: () => Document | ShadowRoot | undefined;
  /** Selector matching playable nodes carrying `data-midi` or `data-pitch`. */
  keySelector: string;
  /** Called once when the first holder presses a pitch and the last releases it. */
  fire: (pitch: number, on: boolean) => void;
  /** Class toggled while a node is held. Defaults to `down`. */
  downClass?: string;
}

export interface PointerSurfaceHit {
  pitch: number;
  element: HTMLElement;
}

/**
 * Reusable multi-pointer interaction for piano keys, pads and other discrete
 * pitch surfaces. It ref-counts both pitches and nodes, supports drag
 * glissando, and guarantees `releaseAll()` emits every outstanding note-off.
 */
export class PointerSurface {
  private readonly pointerKeys = new Map<number, PointerSurfaceHit | null>();
  /** What hears each pointer leave. */
  private readonly lifts = new Map<number, () => void>();
  private readonly held = new Map<number, number>();
  private readonly elementHeld = new Map<HTMLElement, number>();
  private activeMidis = new Set<number>();
  private board?: HTMLElement;
  private select?: () => void;

  constructor(private readonly options: PointerSurfaceOptions) {}

  attach(board: HTMLElement): void {
    if (this.board === board) return;
    this.releaseAll();
    this.detach();
    this.board = board;
    board.addEventListener("pointerdown", this.onDown);
    board.addEventListener("pointermove", this.onMove);
    this.select = selectNothing(board, () => this.pointerKeys.size > 0);
  }

  detach(): void {
    const board = this.board;
    if (!board) return;
    board.removeEventListener("pointerdown", this.onDown);
    board.removeEventListener("pointermove", this.onMove);
    this.select?.();
    this.board = undefined;
  }

  /** Repaint caller-held pitches without changing pointer/key holders or firing notes. */
  setActiveMidis(midis: readonly number[] = []): void {
    this.activeMidis = new Set(midis);
    for (const element of this.board?.querySelectorAll<HTMLElement>(this.options.keySelector) ?? []) {
      this.paintPressed(element);
    }
  }

  private paintPressed(element: HTMLElement): void {
    const raw = element.dataset.pitch ?? element.dataset.midi;
    const pressed = (this.elementHeld.get(element) ?? 0) > 0 || (raw != null && this.activeMidis.has(Number(raw)));
    element.classList.toggle(this.options.downClass ?? 'down', pressed);
    element.setAttribute('aria-pressed', String(pressed));
  }

  private hitAt(event: PointerEvent): PointerSurfaceHit | null {
    const node = this.options.root()?.elementFromPoint(event.clientX, event.clientY) as HTMLElement | null;
    const element = node?.closest?.(this.options.keySelector) as HTMLElement | null;
    if (!element || !this.board?.contains(element)) return null;
    const raw = element.dataset.pitch ?? element.dataset.midi;
    if (raw == null) return null;
    const pitch = Number(raw);
    return Number.isFinite(pitch) ? {pitch, element} : null;
  }

  private keyElement(pitch: number): HTMLElement | null {
    if (!this.board) return null;
    for (const element of this.board.querySelectorAll<HTMLElement>(this.options.keySelector)) {
      const raw = element.dataset.pitch ?? element.dataset.midi;
      if (raw != null && Number(raw) === pitch) return element;
    }
    return null;
  }

  private setDown(element: HTMLElement, on: boolean): void {
    const count = this.elementHeld.get(element) ?? 0;
    if (on) {
      this.elementHeld.set(element, count + 1);
      this.paintPressed(element);
      return;
    }
    if (count <= 1) {
      this.elementHeld.delete(element);
    } else {
      this.elementHeld.set(element, count - 1);
    }
    this.paintPressed(element);
  }

  press(pitch: number, element?: HTMLElement): void {
    const count = this.held.get(pitch) ?? 0;
    this.held.set(pitch, count + 1);
    const target = element ?? this.keyElement(pitch);
    if (target) this.setDown(target, true);
    if (count === 0) this.options.fire(pitch, true);
  }

  release(pitch: number, element?: HTMLElement): void {
    const count = this.held.get(pitch) ?? 0;
    if (count <= 0) return;
    const target = element ?? this.keyElement(pitch);
    if (target) this.setDown(target, false);
    if (count === 1) {
      this.held.delete(pitch);
      this.options.fire(pitch, false);
    } else {
      this.held.set(pitch, count - 1);
    }
  }

  releaseAll(): void {
    const elements = [...this.elementHeld.keys()];
    this.elementHeld.clear();
    for (const element of elements) this.paintPressed(element);
    const sounding = [...this.held.keys()];
    this.held.clear();
    this.pointerKeys.clear();
    for (const stop of this.lifts.values()) stop();
    this.lifts.clear();
    for (const pitch of sounding) this.options.fire(pitch, false);
  }

  private sameHit(a: PointerSurfaceHit | null, b: PointerSurfaceHit | null): boolean {
    if (a == null || b == null) return a === b;
    if (a.element === b.element) return true;
    if (a.pitch !== b.pitch) return false;
    const aCode = a.element.dataset.code;
    const bCode = b.element.dataset.code;
    return aCode == null && bCode == null ? true : aCode === bCode;
  }

  private readonly onDown = (event: PointerEvent): void => {
    const board = this.board;
    // Another button opens the page's menu, under which nobody hears it lift.
    if (!board || event.button > 0) return;
    const hit = this.hitAt(event);
    if (!hit) return;
    // A press whose lift nobody heard ends with the next of the same pointer.
    this.onUp(event);
    try {
      board.setPointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events need not support pointer capture.
    }
    this.pointerKeys.set(event.pointerId, hit);
    this.lifts.set(event.pointerId, followLift(board, event.pointerId, this.onUp));
    this.press(hit.pitch, hit.element);
  };

  private readonly onMove = (event: PointerEvent): void => {
    if (!this.pointerKeys.has(event.pointerId)) return;
    const current = this.pointerKeys.get(event.pointerId) ?? null;
    const next = this.hitAt(event);
    if (this.sameHit(current, next)) return;
    const board = this.board;
    if (current) this.release(current.pitch, current.element);
    if (this.board !== board || !this.pointerKeys.has(event.pointerId)) return;
    this.pointerKeys.set(event.pointerId, next);
    if (next) this.press(next.pitch, next.element);
  };

  private readonly onUp = (event: PointerEvent): void => {
    if (!this.pointerKeys.has(event.pointerId)) return;
    const current = this.pointerKeys.get(event.pointerId) ?? null;
    const board = this.board;
    this.pointerKeys.delete(event.pointerId);
    this.lifts.get(event.pointerId)?.();
    this.lifts.delete(event.pointerId);
    if (current) this.release(current.pitch, current.element);
    try {
      board?.releasePointerCapture?.(event.pointerId);
    } catch {
      // Synthetic pointer events need not support pointer capture.
    }
  };
}
