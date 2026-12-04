import type {UiObjectFamily} from '../../../shared/ui-presenter-catalog';

/** A family canvas, or one part of it, as the page mounts and removes it. */
export interface UiObjectDemoHandle {
  destroy(): void;
}

/** The one caller-owned store a family canvas drives every object from. */
export interface DemoStore<T extends object> {
  get(): T;
  set(patch: Partial<T>): void;
  subscribe(listener: () => void): () => void;
  clear(): void;
}

export function createDemoStore<T extends object>(initial: T): DemoStore<T> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      state = {...state, ...patch};
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    clear: () => listeners.clear(),
  };
}

export interface ObjectCards {
  /** The grid of cards, the one node the family adds to its host. */
  grid: HTMLElement;
  /** The body of the card for the object of this style contract name. */
  body(name: string): HTMLElement;
}

/**
 * One card per object of the family, in the catalog's order: its name, then a
 * body of one size for every card (DEC-110). The catalog decides which cards
 * exist, so a family canvas cannot leave an object out without an empty card
 * showing it. Sizes and frames are the page's (`UiObjectFamily.astro`).
 */
export function objectCards(host: HTMLElement, family: UiObjectFamily): ObjectCards {
  const document = host.ownerDocument;
  const grid = document.createElement('div');
  grid.className = 'object-cards';
  grid.dataset.objectCards = family.slug;
  const bodies = new Map<string, HTMLElement>();
  for (const object of family.objects) {
    const card = document.createElement('section');
    card.className = 'object-card';
    card.dataset.object = object.name;
    card.setAttribute('aria-label', object.label);
    const name = document.createElement('div');
    name.className = 'object-card__name';
    name.textContent = object.label;
    name.setAttribute('aria-hidden', 'true');
    const body = document.createElement('div');
    body.className = 'object-card__body';
    card.append(name, body);
    grid.append(card);
    bodies.set(object.name, body);
  }
  host.append(grid);
  return {
    grid,
    body(name) {
      const body = bodies.get(name);
      if (!body) throw new Error(`The ${family.slug} family has no object named ${name}`);
      return body;
    },
  };
}
