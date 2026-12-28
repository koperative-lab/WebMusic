// The audio connections of the module graph, as counted leases: Web Audio
// coalesces identical `connect` calls, so leases of the same connection share
// it, and the last one released cuts it.
//
// Several can be changed together (DEC-186). A browser renders 128 samples at
// a time from the graph as it stands, so work between cutting one route and
// making the next is a click: silence, or a sound heard twice. Inside
// `changeAudioEdges` the leases change at once and the browser is told
// afterwards, by calls that stand side by side.

import {createConnectionLease, type ConnectionLease} from './lease';

/** A connection: how many leases hold it, and whether the browser has it. */
interface Edge { readonly source: AudioNode; readonly destination: AudioNode; leases: number; made: boolean }
const edges = new WeakMap<AudioNode, Map<AudioNode, Edge>>();
const connecting = new WeakSet<AudioNode>();
/** The connections touched, in that order, while several are changed. */
let changing: Set<Edge> | undefined;

function make(edge: Edge): void {
  const {source, destination} = edge;
  connecting.add(source);
  try { source.connect(destination); }
  catch (error) {
    // A custom backend can connect before reporting failure. Undo only our attempted edge.
    try { source.disconnect(destination); } catch { /* Preserve the construction failure. */ }
    throw error;
  } finally { connecting.delete(source); }
  edge.made = true;
}

/** @internal Take a connection from the browser. One that is cut already was let go by whoever owns its node. */
export function cutNative(disconnect: () => void): void {
  try { disconnect(); } catch (error) { if ((error as Partial<Error> | undefined)?.name !== 'InvalidAccessError') throw error; }
}

function cut(edge: Edge): void {
  const {source, destination} = edge;
  edge.made = false;
  cutNative(() => source.disconnect(destination));
}

/**
 * Connect two nodes until the lease is released. Refuses another context, and
 * a cycle through connections made here unless `loops` allows one: a graph of
 * modules has none, while whoever joins single nodes may close one over a delay.
 */
export function connectAudioEdge(source: AudioNode, destination: AudioNode, {loops = false} = {}): ConnectionLease {
  if (connecting.has(source)) throw new Error('Audio connections from the same node cannot re-enter');
  if (!destination || source.context !== destination.context) {
    throw new Error('Audio endpoints must use the same context');
  }
  if (source === destination && !loops) throw new Error('An audio output cannot feed itself');
  const visited = new Set<AudioNode>();
  const pending = loops ? [] : [destination];
  while (pending.length) {
    const node = pending.pop()!;
    if (node === source) throw new Error('Managed audio connections cannot form a feedback cycle');
    if (visited.has(node)) continue;
    visited.add(node);
    for (const edge of edges.get(node)?.values() ?? []) if (edge.leases) pending.push(edge.destination);
  }
  const outgoing = edges.get(source) ?? new Map<AudioNode, Edge>();
  const edge = outgoing.get(destination) ?? {source, destination, leases: 0, made: false};
  if (!edge.leases) { if (changing) changing.add(edge); else make(edge); }
  edge.leases++;
  outgoing.set(destination, edge);
  edges.set(source, outgoing);
  return createConnectionLease(() => {
    if (--edge.leases) return;
    if (changing) { changing.add(edge); return; }
    outgoing.delete(destination);
    cut(edge);
  });
}

/**
 * Tell the browser what differs. New connections are made in the order they
 * were asked for, and each is followed at once by the cut of one it takes the
 * place of at the same node: with sources asked for before what they feed,
 * every step between two calls is a whole route to the speakers. What only
 * goes, goes last.
 */
function settle(changes: Iterable<Edge>, onError: (error: unknown) => void): void {
  const differs = [...changes].filter(edge => edge.made !== edge.leases > 0), former = new Map<AudioNode, Edge[]>(), calls: Edge[] = [];
  for (const edge of differs) if (edge.made) former.set(edge.destination, [...former.get(edge.destination) ?? [], edge]);
  for (const edge of differs) if (!edge.made) { const before = former.get(edge.destination)?.shift(); calls.push(edge, ...(before ? [before] : [])); }
  calls.push(...[...former.values()].flat());
  for (const edge of calls) {
    if (!edge.made) { make(edge); continue; }
    try { cut(edge); } catch (error) { onError(error); }
  }
}

/**
 * Change audio connections together. What `edit` connects and releases counts
 * at once, and reaches the browser when it calls `settle` and at its end; a
 * connection released and made again is not touched. `settle` throws when the
 * browser refuses a connection: an `edit` that then takes back what it did
 * leaves the browser's graph as it was. Any other failure goes to `onError`.
 */
export function changeAudioEdges<T>(edit: (settle: () => void) => T, onError: (error: unknown) => void): T {
  // Part of a larger change: that one says when.
  if (changing) return edit(() => {});
  const changes = changing = new Set<Edge>();
  try { return edit(() => settle(changes, onError)); }
  finally {
    changing = undefined;
    try { settle(changes, onError); } catch (error) { onError(error); }
    for (const {source, destination, leases} of changes) if (!leases) edges.get(source)?.delete(destination);
  }
}
