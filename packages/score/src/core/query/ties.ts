import type {Note} from '../model/Note';
import type {Part} from '../model/Part';
import type {Rational} from '../primitives/Rational';

/** A merged sounding event produced by `mergedTiedNotes`. */
export interface MergedNoteEvent {
  /** The attack: the first note of the tie chain that is no grace note, or the grace note of a chain of those alone. */
  first: Note;
  /** The notes that sound, from `first` on, in onset order (length 1 for untied notes). */
  notes: ReadonlyArray<Note>;
  /** Onset of the first note, in quarters. */
  onsetQuarters: Rational;
  /** Sum of the chained notes' durations, in quarters. */
  durationQuarters: Rational;
}

/** Chain key: a tie connects notes of one voice at the same (MIDI) pitch. */
function tieKey(n: Note): string {
  return `${n.voice}|${n.pitch.midi}`;
}

/**
 * Group a part's notes into tie chains: runs of notes connected by
 * `tie: 'start' | 'continue' | 'stop'` within the same voice and at the same
 * sounding pitch, in onset order. Untied notes appear as single-element
 * chains. Rest notes (no pitch) are skipped.
 *
 * Malformed ties are handled gracefully:
 * - a 'stop' (or 'continue') with no open chain starts/stands alone;
 * - a 'start' while a chain is already open closes the previous chain;
 * - a gap or overlap at a connection closes the previous chain; the next
 *   'continue' starts a new chain and the next 'stop' stands alone;
 * - chains left open at the end of the part are emitted as-is.
 *
 * A tie left open in one voice and closed in another, where a file moves a held
 * note to the voice that goes on, joins them at the place they share.
 *
 * Chains are returned ordered by their first note's onset.
 */
export function tieChains(part: Part): Note[][] {
  const chains: Note[][] = [];
  const open = new Map<string, Note[]>();

  // part.notes is already sorted by onset (Part constructor invariant).
  for (const n of part.notes) {
    if (n.rest || n.pitch == null) continue;
    if (n.tie == null) {
      chains.push([n]);
      continue;
    }
    const key = tieKey(n);
    let chain = open.get(key);
    // A tie sustains one contiguous notated event. Summing disconnected
    // durations would shift a later attack into a gap or double an overlap.
    // Compare exact quarter positions so tuplets and cross-staff ties keep
    // their intended connections without an arbitrary floating tolerance.
    if (chain && !chain[chain.length - 1].offsetQuarters.eq(n.onsetQuarters)) {
      chains.push(chain);
      open.delete(key);
      chain = undefined;
    }
    switch (n.tie) {
      case 'start':
        // 'start' while open = malformed: close the previous chain first.
        if (chain) chains.push(chain);
        open.set(key, [n]);
        break;
      case 'continue':
        if (chain) chain.push(n);
        else open.set(key, [n]); // 'continue' without 'start': treat as start.
        break;
      case 'stop':
        if (chain) {
          chain.push(n);
          chains.push(chain);
          open.delete(key);
        } else {
          chains.push([n]); // 'stop' without 'start': standalone.
        }
        break;
    }
  }
  // Unterminated chains (missing 'stop') are still valid groups.
  for (const chain of open.values()) chains.push(chain);

  const joined = joinAcrossVoices(chains);
  joined.sort((a, b) => a[0].onsetQuarters.cmp(b[0].onsetQuarters));
  return joined;
}

/** Give each chain that begins with the end of a tie to the open chain of its pitch that stops there. */
function joinAcrossVoices(chains: Note[][]): Note[][] {
  const place = (note: Note, quarters: Rational) => `${note.pitch.midi}|${quarters}`;
  const orphans = chains.filter(([first]) => first.tie === 'stop' || first.tie === 'continue');
  if (orphans.length === 0) return chains;
  const open = new Map<string, Note[]>();
  for (const chain of chains) {
    const last = chain[chain.length - 1];
    if (last.tie === 'start' || last.tie === 'continue') open.set(place(last, last.offsetQuarters), chain);
  }
  const joined = new Set<Note[]>();
  orphans.sort((a, b) => a[0].onsetQuarters.cmp(b[0].onsetQuarters));
  for (const orphan of orphans) {
    const key = place(orphan[0], orphan[0].onsetQuarters);
    const chain = open.get(key);
    if (!chain || chain === orphan) continue;
    open.delete(key);
    chain.push(...orphan);
    joined.add(orphan);
    const last = orphan[orphan.length - 1];
    if (last.tie === 'continue') open.set(place(last, last.offsetQuarters), chain);
  }
  return chains.filter((chain) => !joined.has(chain));
}

/**
 * Effective sounding events of a part: each tie chain merged into one event
 * with the chain's first onset and the summed duration. Untied notes become
 * single-element events. A grace note tied to its main note gives that note its
 * attack and takes no time. See `tieChains` for malformed-tie handling.
 */
export function mergedTiedNotes(part: Part): MergedNoteEvent[] {
  return tieChains(part).map((chain) => {
    const main = chain.findIndex((note) => !note.grace);
    const notes = main > 0 ? chain.slice(main) : chain;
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
