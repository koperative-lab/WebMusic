import {Rational} from '../../../core';

/** MIDI velocity of the marks that hold until the next one; a note under no mark has the 80 of mf. */
const LASTING: ReadonlyMap<string, number> = new Map(Object.entries({
  pppppp: 4, ppppp: 6, pppp: 8, ppp: 16, pp: 33, p: 49, mp: 64, mf: 80,
  f: 96, ff: 112, fff: 126, ffff: 127, fffff: 127, ffffff: 127, n: 1,
}));
/** Marks that stress the notes they stand at; `fp` and its kind go on softly. */
const STRESS: ReadonlyMap<string, readonly [number, string?]> = new Map<string, readonly [number, string?]>(Object.entries({
  sf: [112], sfz: [112], fz: [112], rf: [112], rfz: [112], sffz: [126],
  fp: [96, 'p'], sfp: [112, 'p'], sfpp: [112, 'pp'], sfzp: [112, 'p'], pf: [96, 'f'],
}) as [string, [number, string?]][]);

/**
 * How loud the notes of a part are. The file writes one voice of a bar after
 * another, so what holds for a note is known only when the part is read: the
 * level of the note itself, then a stress at its onset, then the last mark.
 */
export class MusicXmlLevels {
  private readonly lasting: {at: Rational; velocity: number; sound: boolean}[] = [];
  private readonly stresses = new Map<string, number>();
  private readonly passing = new Set<string>();
  private readonly notes = new Map<string, number>();
  private sorted = false;

  /** `<sound dynamics>` and `<note dynamics>` count in percent of a forte of 90. */
  sound(at: Rational, percent: number): void {
    // The number beside a mark that only stresses is that of the stressed notes.
    if (this.passing.has(at.toString())) this.stresses.set(at.toString(), fromPercent(percent));
    else this.lasting.push({at, velocity: fromPercent(percent), sound: true});
  }
  note(id: string, percent: number): void { this.notes.set(id, fromPercent(percent)); }

  mark(at: Rational, marks: readonly string[]): void {
    for (const mark of marks) {
      const stress = STRESS.get(mark);
      const after = stress ? stress[1] : mark;
      if (stress && !after) this.passing.add(at.toString());
      if (stress) this.stresses.set(at.toString(), stress[0]);
      if (after && LASTING.has(after)) this.lasting.push({at, velocity: LASTING.get(after)!, sound: false});
    }
  }

  /** Undefined before the first mark of a part. */
  velocity(id: string, onset: Rational): number | undefined {
    const own = this.notes.get(id) ?? this.stresses.get(onset.toString());
    if (own !== undefined) return own;
    // What a file says in numbers is truer than the letters printed beside it.
    if (!this.sorted) this.lasting.sort((left, right) => left.at.cmp(right.at) || Number(left.sound) - Number(right.sound));
    this.sorted = true;
    let low = 0;
    let high = this.lasting.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.lasting[middle].at.gt(onset)) high = middle; else low = middle + 1;
    }
    return this.lasting[low - 1]?.velocity;
  }
}

function fromPercent(percent: number): number {
  return Math.max(1, Math.min(127, Math.round(percent * 0.9)));
}
