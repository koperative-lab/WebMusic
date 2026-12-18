import {createDeviceClockSync, type DeviceClockExchange, type DeviceClockOptions} from './device-clock-sync';
import {decodeBeatFrame} from './network-frame';
import type {MicrophoneTempoTrackerSnapshot} from './microphone-tempo';

/** One continuous pair of render clocks. Dispose the entire fit on a new connection. */
export function createNetworkPlayout(options: DeviceClockOptions) {
  const sync = createDeviceClockSync();
  const {context, lookaheadSeconds = .02} = options;
  sync.connect('output', options);
  let roundTrip: number | undefined, jitter = 0;
  let last: {reference: number; local: number} | undefined;
  let first = Infinity;

  // Transit time already elapsed is accounted for by the projected clock.
  // Reserve a bounded margin for arrival variation, never shift the beat phase.
  const lead = () => lookaheadSeconds + Math.min(.15, (roundTrip ?? 0) / 2 + 2 * jitter);
  const estimate = () => sync.estimate('output');

  function project(frame: MicrophoneTempoTrackerSnapshot) {
    const source = frame.timing;
    if (!source) return Object.freeze({...frame, timing: undefined});
    const local = sync.project('output', frame);
    if (!local?.timing || source.nextBeatTime === undefined) return local;
    const safe = (target: MicrophoneTempoTrackerSnapshot) => target.timing?.scheduleTime !== undefined &&
      target.timing.scheduleTime > target.timing.contextTime + lead();
    if (safe(local)) return local;

    // A prediction can reach this device too late. Try later pulses,
    // bounded by the tracker's three-interval horizon. Never append to grids.
    const period = 60 / (source.contextGrid?.bpm ?? source.bpm);
    const beats = source.contextGrid?.beats;
    const lastBeat = beats ? beats[beats.length - 1] : source.contextTime;
    for (let skip = 1; skip <= 2; skip++) {
      const nextBeatTime = source.nextBeatTime + skip * period;
      if (nextBeatTime > lastBeat + 3 * period + .001) break;
      const next = sync.project('output', {...frame, timing: {...source, nextBeatTime}});
      if (next && safe(next)) return next;
    }
    // The ordinary device lookahead can be shorter than the network margin.
    return sync.project('output', {...frame, timing: {...source, nextBeatTime: undefined}});
  }

  return {
    get stats() {
      return {estimate: estimate(), roundTripSeconds: roundTrip, jitterSeconds: jitter, lookaheadSeconds: lead()};
    },
    observe(exchange: DeviceClockExchange) {
      if (!sync.observe('output', exchange)) return false;
      first = Math.min(first, exchange.referenceSent);
      const rtt = (exchange.referenceReceived - exchange.referenceSent) - (exchange.deviceSent - exchange.deviceReceived);
      roundTrip = roundTrip === undefined ? rtt : roundTrip + (rtt - roundTrip) / 4;
      return true;
    },
    receive(sent: number, data: unknown) {
      const fit = estimate();
      if (!fit || fit.samples < 2 || sent < first || (last && sent < last.reference)) return;
      const rate = 1 + fit.driftPpm / 1e6;
      const now = context.currentTime;
      const age = now - (fit.deviceTime + (sent - fit.referenceTime) * rate);
      if (age < -.035 || age > .5) return;
      const frame = decodeBeatFrame(data);
      if (!frame) return;
      if (frame.timing && (sent - frame.timing.contextTime > .5 || frame.timing.contextTime > sent + .035)) return;
      if (last) {
        // Transit variation cancels the unknown clock offset. Lost packets
        // contribute their actual send interval, not extra apparent jitter.
        const variation = Math.abs(now - last.local - (sent - last.reference) * rate);
        jitter += (variation - jitter) / 16;
      }
      last = {reference: sent, local: now};
      return project(frame);
    },
    dispose: () => sync.dispose(),
  };
}
