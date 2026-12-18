import {TransportClock} from '@webmusic/kernel/transport';
import type {DeviceClockOptions} from './device-clock-sync';
import type {MicrophoneTempoTrackerSnapshot} from './microphone-tempo';
import type {TempoTiming} from './tempo-timing';

type Frame = MicrophoneTempoTrackerSnapshot;
type Prediction = TempoTiming & {nextBeatTime: number};

/** Short, local continuation of an observed pulse. It can only schedule
 * playback. It neither generates observations nor publishes back to the room. */
export function createBeatContinuity(options: DeviceClockOptions, deliver: (frame: Frame) => void, fail: (error: unknown) => void) {
  const {context, playbackClock, lookaheadSeconds = .02} = options;
  const phase = new TransportClock();
  let last: {frame: Frame; timing: Prediction; lead: number} | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  let holding = false, switching = false;
  let blend: {start: number; duration: number; offset: number} | undefined;

  function clear(notify = false) {
    const previous = last;
    clearInterval(timer);
    timer = undefined;
    last = blend = undefined;
    holding = switching = false;
    if (notify && previous) deliver(Object.freeze({seconds: previous.frame.seconds, status: 'lost', confidence: 0, bpm: 0}));
  }

  function schedule(timing: TempoTiming, now: number, nextBeatTime: number): Prediction {
    const scheduleTime = nextBeatTime - timing.outputLatencySeconds;
    // A seek, loop or rate change can replace the player's anchor at any
    // time. Only the fresh deadline belongs to the current playback clock.
    const reader = typeof playbackClock === 'function' ? playbackClock() : playbackClock;
    const nextBeatPosition = reader && !reader.paused && now >= reader.state.originTime
      ? reader.positionAt(scheduleTime) : undefined;
    return Object.freeze({...timing, contextTime: now, nextBeatTime, scheduleTime, nextBeatPosition,
      playbackGrid: undefined, reportAgeSeconds: timing.reportAgeSeconds + now - timing.contextTime});
  }

  function tick() {
    const held = last;
    if (!held || context.state !== 'running') return;
    const {frame, timing, lead} = held;
    const now = context.currentTime, age = now - timing.contextTime;
    if (age < 0 || (!switching && age < Math.min(.16, 30 / timing.bpm))) return;
    if (age >= 4 || age + lead + timing.outputLatencySeconds >= 4) return clear(true);
    holding = true;
    const deadline = now + lead + timing.outputLatencySeconds;
    const index = Math.max(0, Math.floor(phase.positionAt(deadline)) + 1);
    const next = phase.timeAt(index);
    if (next - timing.contextTime > 4) return;
    try {
      const projected = schedule(timing, now, next);
      if (last === held) deliver(Object.freeze({...frame, nextBeat: undefined, phase: undefined, timing: projected}));
    } catch (error) { fail(error); }
  }

  return {
    clear,
    get holding() { return holding; },
    bridge() { holding = switching = !!last; },
    accept(frame: Frame, lead = lookaheadSeconds) {
      const source = frame.timing;
      if (!source || frame.status !== 'tracking' || source.nextBeatTime === undefined || !(source.bpm > 0)) {
        // The successor may still be listening, or a late report may
        // lack a safe deadline. Neither renews the last usable pulse.
        if (last && (switching || (source && frame.status === 'tracking' && source.bpm > 0))) return;
        clear();
        deliver(frame);
        return;
      }
      const now = source.contextTime, period = 60 / source.bpm;
      if (last && now - last.timing.contextTime >= 4) clear();
      // Sparse sources also need local forecasts between reports. Only
      // changing the reference starts a new four-beat phase correction.
      if (switching && last) {
        const nearest = phase.timeAt(Math.round(phase.positionAt(source.nextBeatTime)));
        blend = {start: now, duration: 4 * period, offset: nearest - source.nextBeatTime};
      }
      let timing: Prediction = {...source, nextBeatTime: source.nextBeatTime};
      if (blend) {
        const weight = 1 - (now - blend.start) / blend.duration;
        if (weight <= 0) blend = undefined;
        else {
          let next = source.nextBeatTime + blend.offset * weight;
          const deadline = now + lead + source.outputLatencySeconds;
          if (next <= deadline) next += (Math.floor((deadline - next) / period) + 1) * period;
          const previous = last;
          timing = schedule(source, now, next);
          if (last !== previous) return;
          frame = Object.freeze({...frame, timing});
        }
      }
      holding = switching = false;
      phase.setRate(source.bpm / 60, now);
      phase.start(timing.nextBeatTime, 0);
      last = {frame, timing, lead};
      timer ??= setInterval(tick, 40);
      deliver(frame);
    },
  };
}
