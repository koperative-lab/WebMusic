import type {Note} from '../model/Note';
import type {Part} from '../model/Part';
import type {Rational} from '../primitives/Rational';

/** A merged sounding event produced by `mergedTiedNotes`. */
export interface MergedNoteEvent {
  /** The first (attack) note of the tie chain. */
  first: Note;
  /** All notes in the chain, in onset order (length 1 for untied notes). */
  notes: ReadonlyArray<Note>;
  /** Onset of the first note, in quarters. */
  onsetQuarters: Rational;
  /** Sum of the chained notes' durations, in quarters. */
  durationQuarters: Rational;
}

/**
 * Group a part's notes into tie chains: runs of notes connected by
 * `tie: 'start' | 'continue' | 'stop'` at the same sounding pitch, in onset
 * order: within a voice, or from another voice where the own one has no chain
 * that leads to a note. Untied notes appear as single-element
 * chains. Rest notes (no pitch) are skipped.
 *
 * Malformed ties are handled gracefully:
 * - a 'stop' (or 'continue') with no open chain starts/stands alone;
 * - a gap or overlap at a connection does not connect: a 'continue' there
 *   starts a new chain and a 'stop' stands alone;
 * - chains left open at the end of the part are emitted as-is.
 *
 * Two equal notes that overlap in a voice keep a chain each: a tied note goes
 * on with the chain that ends where it begins.
 *
 * Chains are returned ordered by their first note's onset.
 */
export function tieChains(part: Part): Note[][] {
  const chains: Note[][] = [];
  // Two equal notes that overlap in one voice can both be tied on.
  const open = new Map<number, Note[][]>();

  // part.notes is already sorted by onset (Part constructor invariant).
  for (const n of part.notes) {
    if (n.rest || n.pitch == null) continue;
    if (n.tie == null) {
      chains.push([n]);
      continue;
    }
    const key = n.pitch.midi;
    let waiting = open.get(key);
    if (!waiting) open.set(key, waiting = []);
    // A tie sustains one contiguous notated event. Summing disconnected
    // durations would shift a later attack into a gap or double an overlap.
    // Compare exact quarter positions so tuplets and cross-staff ties keep
    // their intended connections without an arbitrary floating tolerance.
    // Of two that end at one barline, the one that began first goes on first.
    const leadsHere = (notes: Note[]) => notes[notes.length - 1].offsetQuarters.eq(n.onsetQuarters);
    let index = n.tie === 'start' ? -1 : waiting.findIndex((notes) => notes[notes.length - 1].voice === n.voice && leadsHere(notes));
    if (index < 0 && n.tie !== 'start') index = waiting.findIndex(leadsHere);
    const chain = waiting[index];
    if (chain) {
      chain.push(n);
      if (n.tie === 'stop') waiting.splice(index, 1);
      continue;
    }
    // A 'start', or a 'continue' or 'stop' that no chain leads to.
    chains.push([n]);
    if (n.tie !== 'stop') waiting.push(chains[chains.length - 1]);
  }

  chains.sort((a, b) => a[0].onsetQuarters.cmp(b[0].onsetQuarters));
  return chains;
}

/**
 * Effective sounding events of a part: each tie chain merged into one event
 * with the chain's first onset and the summed duration. Untied notes become
 * single-element events. A grace note has no length of its own to join: it is
 * an event beside the note it is tied to. See `tieChains` for malformed-tie
 * handling.
 */
export function mergedTiedNotes(part: Part): MergedNoteEvent[] {
  return tieChains(part).flatMap((chain) => {
    const main = chain.findIndex((note) => !note.grace);
    return main > 0 ? [...chain.slice(0, main).map((note) => [note]), chain.slice(main)] : [chain];
  }).map((notes) => {
    let duration = notes[0].duration.quarters;
    for (let i = 1; i < notes.length; i++) duration = duration.add(notes[i].duration.quarters);
    return {
      first: notes[0],
      notes,
      onsetQuarters: notes[0].onsetQuarters,
      durationQuarters: duration,
    };
  });
}
