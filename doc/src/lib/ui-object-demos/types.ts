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

/**
 * The canvas's grid: objects stand 0.5rem apart (Visual design) and fill the
 * width in columns no narrower than `column`. A wide object spans every column.
 */
export function objectGrid(host: HTMLElement, column: string): {grid: HTMLElement; slot(wide?: boolean): HTMLElement} {
  const document = host.ownerDocument;
  const grid = document.createElement('div');
  grid.dataset.objectGrid = '';
  grid.style.cssText = `display:grid;grid-template-columns:repeat(auto-fill,minmax(${column},1fr));gap:.5rem;align-items:start;position:relative;min-width:0`;
  host.append(grid);
  return {
    grid,
    slot(wide = false) {
      const element = document.createElement('div');
      element.style.minWidth = '0';
      if (wide) element.style.gridColumn = '1 / -1';
      grid.append(element);
      return element;
    },
  };
}
