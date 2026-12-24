import type {TempoClock} from '@webmusic/kernel/transport';

/** One accepted deadline and the estimated time and period of its pulse, counted in beats of the piece. */
export interface BeatLock {
  time: number;
  expected: number;
  /** Seconds for one beat of the piece. */
  period: number;
  /** Beat of the piece at the deadline. It can be a half or a third when the input counts faster than the piece. */
  index: number;
  /** Beats of the piece for each beat of the input. */
  relation: number;
  /** The period that the last deadline asked for with a jump. A second deadline has to agree. */
  doubt?: number;
}

const RELATIONS = [1, 2, 1 / 2, 3, 1 / 3];
const MIN_RATE = .25, MAX_RATE = 4;
// A reading that differs by more than this from the last one is a jump and no change of tempo.
const JUMP = .1;
// Largest change of the speed for each beat: near the tempo of the input, and more than 5% away from it.
// Between two deadlines this many beats count, so that the speed does not leap after a gap.
const STEP = .02, CATCH_UP = .08, MOST_BEATS = 3;

const octaves = (a: number, b: number) => Math.abs(Math.log2(a / b));

// A player may tap every second or third beat of the piece, or halves and thirds of a beat, and a
// tracker may change the level that it reads. The count that asks for the speed nearest to the present
// one is meant. In doubt it is the plain one, and the one nearest to the authored tempo.
function relate(input: number, current: number) {
  let relation = 0, least = Infinity;
  for (const r of RELATIONS) {
    const rate = input * r, cost = octaves(rate, current) + .5 * octaves(rate, 1) + (r === 1 ? 0 : .3);
    if (rate >= MIN_RATE && rate <= MAX_RATE && cost < least) { least = cost; relation = r; }
  }
  return relation;
}

/** Compute a speed only. The existing Kernel clock remains the playback authority. */
export function followBeat(tempo: TempoClock, now: number, time: number, bpm: number, previous?: BeatLock) {
  const current = tempo.clock.rate, input = bpm / tempo.grid.bpm;
  const kept = previous && octaves(input * previous.relation, current) < Math.log2(1 + JUMP);
  const relation = kept ? previous.relation : relate(input, current);
  if (!relation) return;
  const incoming = 60 / bpm / relation, unit = Math.min(1, relation);
  let target = input * relation, expected = time, period = incoming, steps = 0, doubt: number | undefined;
  if (previous) {
    const elapsed = (time - previous.time) / previous.period;
    if (elapsed < .5 * unit) return; // repeated reports for the same pulse
    // Reacquire after a long gap. Up to two dropped deadlines can be
    // bridged without changing the beat number.
    if (elapsed < 3.5 * Math.max(1, relation)) {
      steps = Math.max(unit, Math.round(elapsed / unit) * unit);
      const change = Math.abs(incoming / previous.period - 1);
      const predicted = previous.expected + steps * previous.period;
      const residual = time - predicted;
      if (change > JUMP && !(previous.doubt && Math.abs(incoming / previous.doubt - 1) < JUMP / 2)) {
        doubt = incoming;
        expected = predicted;
        period = previous.period;
        target = 60 / period / tempo.grid.bpm;
      } else if (change <= JUMP && Math.abs(residual) < .16 * unit * incoming) {
        // Smooth ordinary timestamp noise, track tempo ramps faster, and
        // feed persistent phase residual back into the period estimate.
        const gain = Math.max(.1, Math.min(.8, (change - .005) / .02));
        expected = predicted + gain * residual;
        period = previous.period + gain * (incoming - previous.period) + .006 * residual / steps;
      }
    }
  }

  // The Kernel beat axis is continuous even across irregular loop intervals.
  // Keep the chosen beat through a half-beat tie to avoid opposite corrections
  // on successive noisy estimates. Release it if the phase has really slipped.
  const beat = tempo.beatAt(now) + (expected - now) / period;
  const near = (at: number) => Math.round(at / unit) * unit;
  let index = near(previous && steps ? previous.index + steps : beat);
  if (Math.abs(index - beat) > .65 * unit) index = near(beat);
  const error = index - beat;

  // Spread phase recovery across four beats. A lock can settle exactly
  // onto a small steady clock offset even inside the normal rate deadband.
  const settled = Math.abs(error) < .002 && Math.abs(incoming / period - 1) < .00005 &&
    Math.abs(expected - time) < .001 * incoming;
  let rate = settled ? target : (60 / period / tempo.grid.bpm) * (1 + error / 4);
  rate = Math.max(target * .95, Math.min(target * 1.05, rate));
  const away = Math.abs(current / target - 1) > .05;
  if (steps) {
    const slew = current * (away ? CATCH_UP : STEP) * Math.min(MOST_BEATS, steps);
    rate = Math.max(current - slew, Math.min(current + slew, rate));
  }
  if (!away && Math.abs(rate / current - 1) < (settled ? .00001 : .001)) rate = current;
  return {rate, lock: {time, expected, period, index, relation, doubt}};
}
