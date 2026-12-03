// What a module that shows a control offers a presenter, with no DOM
// (DEC-097): which control it is, the state to draw, and how a user action
// reaches it. A UI Kit `/controls` presenter is bound to it by a host.

import {ModuleCapabilities, createCapabilityKey, type CapabilityKey} from './capability';
import {GraphModule} from './graph-module';
import type {JsonValue, Message} from './message';
import type {ModuleHandle} from './registry';

export interface ModuleControl {
  /** Which control shows the module, such as `toggle`, `slider` or `matrix`. */
  readonly kind: string;
  /** The state to draw; its shape depends on `kind` (see the Kernel reference). */
  snapshot(): JsonValue;
  /** Notified after every change of the snapshot. */
  subscribe(listener: () => void): () => void;
  /** A user action, as an untimed message into the module's first input. */
  interact(message: Message): void;
  /**
   * What the module shows of something that moves by itself (DEC-104): a
   * parameter's value as its modulation has it now. Read when a frame is
   * drawn; no listener is told when it changes, and it is not in the
   * snapshot. Undefined when nothing moves it.
   */
  live?(): JsonValue | undefined;
}

/** The capability key under which a module offers its control. */
export const MODULE_CONTROL: CapabilityKey<ModuleControl> = createCapabilityKey<ModuleControl>('webmusic.module-control');

/** Read a module's control from any module handle that offers one. */
export function moduleControlOf(module: ModuleHandle | undefined): ModuleControl | undefined {
  return module?.capabilities?.get(MODULE_CONTROL);
}

/** A module that shows a control: it lends its state and takes user actions. */
export abstract class ControlModule extends GraphModule {
  #capabilities?: ModuleCapabilities;
  /** Which control shows this module. */
  abstract readonly kind: string;
  /** The state a presenter draws. */
  abstract snapshot(): JsonValue;
  /** A message at the first input. */
  protected abstract receive(value: Message): void;
  /** What moves by itself, for a presenter that draws it on a frame (DEC-104); nothing unless a module says so. */
  live(): JsonValue | undefined { return undefined; }

  override get capabilities(): ModuleCapabilities {
    return this.#capabilities ??= new ModuleCapabilities().with(MODULE_CONTROL, Object.freeze<ModuleControl>({
      kind: this.kind,
      snapshot: () => this.snapshot(),
      subscribe: listener => this.watch(listener),
      interact: value => { if (!this.disposed) this.guard(() => this.receive(value)); },
      live: () => this.disposed ? undefined : this.live(),
    }));
  }
}
