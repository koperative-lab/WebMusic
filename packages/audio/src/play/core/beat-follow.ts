import type {TempoClock} from '@webmusic/kernel/transport';

/** One accepted deadline and the estimated time and period of its input pulse. */
export interface BeatLock {
  time: number;
  expected: number;
  period: number;
  index: number;
}

/** Compute a speed only. The existing Kernel clock remains the playback authority. */
export function followBeat(tempo: TempoClock, now: number, time: number, bpm: number, previous?: BeatLock) {
  const incoming = 60 / bpm;
  const current = tempo.clock.rate, target = bpm / tempo.grid.bpm;
  let expected = time, period = incoming, steps = 0;
  if (previous) {
    const elapsed = (time - previous.time) / incoming;
    if (elapsed < .5) return; // repeated reports for the same pulse
    const change = Math.abs(incoming / previous.period - 1);
    // Reacquire after a long gap or a large tempo change. Up to two
    // dropped deadlines can be bridged without changing the beat number.
    if (elapsed < 3.5 && change < .05) {
      steps = Math.round(elapsed);
      const predicted = previous.expected + steps * previous.period;
      const residual = time - predicted;
      if (Math.abs(residual) < .16 * incoming) {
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
  let index = previous && steps ? previous.index + steps : Math.round(beat);
  if (Math.abs(index - beat) > .65) index = Math.round(beat);
  const error = index - beat;

  // Spread phase recovery across four beats. A lock can settle exactly
  // onto a small steady clock offset even inside the normal rate deadband.
  const settled = Math.abs(error) < .002 && Math.abs(incoming / period - 1) < .00005 &&
    Math.abs(expected - time) < .001 * incoming;
  let rate = settled ? target : (60 / period / tempo.grid.bpm) * (1 + error / 4);
  if (steps) {
    const slew = current * .02 * steps;
    rate = Math.max(current - slew, Math.min(current + slew, rate));
  }
  rate = Math.max(target * .95, Math.min(target * 1.05, rate));
  if (Math.abs(rate / current - 1) < (settled ? .00001 : .001) && Math.abs(current / target - 1) <= .05) {
    rate = current;
  }
  return {rate, lock: {time, expected, period, index}};
}
