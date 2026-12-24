// The order an output delivers in. An output calls its listeners in the order
// they joined it, which is the order a project lists its cords in as long as
// the graph is only opened. After an edit it is not: a cord made again joins
// last. Each cord and module is therefore remembered as the owner of the
// listeners it added, and an edit puts them where the document has them.
//
// Nothing is disconnected for it: a note that is held stays held, and a value
// that waits for its time still arrives.

/** Listeners that joined, each with the list it joined. */
export type JoinedListeners = readonly {readonly list: Set<object>; readonly entry: object}[];

let noting: {readonly list: Set<object>; readonly entry: object}[] | undefined;
const owned = new WeakMap<object, JoinedListeners>();

/** Told by a list of listeners that one joined it. */
export function listenerJoined(list: Set<object>, entry: object): void { noting?.push({list, entry}); }

/** Run `action` and say which listeners it added. */
export function noteListeners<T>(action: () => T): {readonly value: T; readonly joined: JoinedListeners} {
  const outer = noting, joined: {list: Set<object>; entry: object}[] = [];
  noting = joined;
  try { return {value: action(), joined}; }
  finally { noting = outer; outer?.push(...joined); }
}

/** Remember `joined` as the listeners of `owner`: a cord's lease, or a module's instance. */
export function ownListeners(owner: object, joined: JoinedListeners): void { if (joined.length) owned.set(owner, joined); }

/** Have every output that `owners` listen to deliver in their order; a listener of nobody here keeps its place after them. */
export function arrangeListeners(owners: Iterable<object>): void {
  const places = new Map<object, number>(), lists = new Set<Set<object>>();
  for (const owner of owners) for (const {list, entry} of owned.get(owner) ?? []) { places.set(entry, places.size); lists.add(list); }
  for (const list of lists) {
    const entries = [...list];
    const place = (entry: object) => places.get(entry) ?? places.size;
    // A stable sort: those without a place stay as they were among themselves.
    const ordered = [...entries].sort((first, second) => place(first) - place(second));
    if (ordered.every((entry, index) => entry === entries[index])) continue;
    list.clear();
    for (const entry of ordered) list.add(entry);
  }
}
