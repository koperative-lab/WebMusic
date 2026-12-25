/** Identity is the symbol token, not its diagnostic name. Types do not validate arbitrary inputs. */
export interface CapabilityKey<T> {
  readonly name: string;
  readonly identity: symbol;
  readonly type?: T;
}

/** Options of `createCapabilityKey`. */
export interface CapabilityKeyOptions {
  /**
   * The same key wherever the name is the same, in every copy of the packages
   * a page has loaded: its script-tag bundles each carry their own, and what
   * one of them lends the others borrow. The name then needs a prefix of its
   * owner. Default `false`.
   */
  readonly shared?: boolean;
}

/** A new key a context lends a capability under; two keys with the same name are still distinct, unless both are `shared`. Throws a `TypeError` for an empty name. */
export function createCapabilityKey<T>(name: string, options: CapabilityKeyOptions = {}): CapabilityKey<T> {
  if (!name.trim()) throw new TypeError('Capability name must not be empty');
  return Object.freeze({name, identity: options.shared ? Symbol.for(`webmusic.capability:${name}`) : Symbol(name)});
}

/** Immutable directory of borrowed capabilities; contained resources are never frozen or disposed. */
export class ModuleCapabilities {
  readonly #values: ReadonlyMap<symbol, unknown>;

  constructor() { this.#values = new Map(); }

  get<T>(key: CapabilityKey<T>): T | undefined {
    return this.#values.get(key.identity) as T | undefined;
  }

  has<T>(key: CapabilityKey<T>): boolean { return this.#values.has(key.identity); }

  with<T>(key: CapabilityKey<T>, value: T): ModuleCapabilities {
    const next = new ModuleCapabilities();
    const values = next.#values as Map<symbol, unknown>;
    for (const [identity, item] of this.#values) values.set(identity, item);
    values.set(key.identity, value);
    return next;
  }
}
