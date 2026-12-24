// An offline analysis is a job with a result (DEC-144, APPS-A11): a named
// buffer and a kind in, one message out; a new run, cancel or dispose drops
// a late result.
import {describe, expect, it, vi} from 'vitest';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleContext, parseMessage, type Message} from '@webmusic/kernel/module';
import {AnalysisJob} from '../../src/analyze/headless/job';
import {ANALYSIS_KINDS, analysisFrame, analysisItems, analysisMessage, type AnalysisKind, type AnalysisResult} from '../../src/analyze/core/analysis-messages';
import {beatFixture} from './beat-fixture';
import {knocks, midiToHz, whiteNoise} from './signals';
import {sharedBuffersFor} from '../../src/play/headless/buffers';

// Whole recordings are analysed here, which takes seconds on a busy machine.
vi.setConfig({testTimeout: 40_000});

/** A buffer of clicks: a short burst every half second at 8 kHz. */
function clicks(context: BaseAudioContext, name: string) {
  const rate = 8000, length = rate * 3;
  const data = new Float32Array(length);
  for (const at of [0.5, 1, 1.5, 2, 2.5]) for (let i = 0; i < 80; i++) data[Math.round(at * rate) + i] = Math.sin(i * 0.9) * (1 - i / 80);
  const buffer = {numberOfChannels: 1, length, sampleRate: rate, duration: length / rate, getChannelData: () => data} as unknown as AudioBuffer;
  sharedBuffersFor(context).set(name, buffer);
}

function job(kind: AnalysisKind, buffer = 'take') {
  const context = {currentTime: 0, sampleRate: 8000, state: 'running'} as unknown as BaseAudioContext;
  const scope = new ModuleContext({id: 'job', audio: new ModuleAudioEnvironment({context})});
  const module = new AnalysisJob({context: scope, clock: new ManualMessageClock(0), kind, buffer});
  const heard: Message[] = [];
  module.outputs.result.subscribe(value => heard.push(value));
  return {context, module, heard};
}

describe('an analysis job (DEC-144, APPS-A11)', () => {
  it('holds every additional Session report and reads a frame on demand without sending the full matrix', async () => {
    const {context, module, heard} = job('onsets');
    const {left, right, sampleRate} = beatFixture({sampleRate: 22050});
    const length = 6 * sampleRate;
    sharedBuffersFor(context).set('take', {numberOfChannels: 2, length, sampleRate, duration: length / sampleRate,
      getChannelData: (i: number) => (i === 0 ? left : right).subarray(0, length)} as unknown as AudioBuffer);
    const found: Message[] = [];
    module.outputs.found.subscribe(value => found.push(value));
    expect(new Set(ANALYSIS_KINDS).size).toBe(16);
    for (const kind of ['peaks', 'pitch', 'spectrogram', 'features', 'drums', 'downbeats', 'chords', 'sections', 'stereo', 'bands', 'parts']) {
      found.length = 0;
      module.inputs.run.receive(parseMessage('kind ' + kind));
      const result = await module.run();
      expect(result?.kind).toBe(kind);
      expect(result && 'report' in result && result.report[kind === 'pitch' ? 'pitchTrack' : kind as keyof typeof result.report]).toBeTruthy();
      expect(heard.at(-1)?.selector).toBe(kind);
      if (['drums', 'downbeats', 'chords', 'sections'].includes(kind)) {
        expect(found.length).toBe(heard.at(-1)?.atoms[0]!.value);
      } else {
        expect(found).toHaveLength(0);
        module.inputs.run.receive(parseMessage('at 0.55'));
        expect(found).toHaveLength(1);
        expect(found[0]!.selector).toBe(kind);
        expect(found[0]!.atoms[0]!.value).toBeCloseTo(.55, 0);
        if (kind === 'stereo') expect(found[0]?.atoms.length).toBe(4);
      }
    }
    module.dispose();
  });

  /** An hour of one kind's frames, spaced as its estimator spaces them, each holding its own number. */
  interface Hour {step: number; count: number; report: unknown; read?: (atoms: Message['atoms']) => number}
  const hour = (rate: number): Record<'stereo' | 'pitch' | 'spectrogram' | 'features' | 'bands' | 'parts' | 'peaks', Hour> => {
    const frames = (step: number, first = 0) => {
      const count = Math.floor((3600 - first) / step);
      return {step, count, times: Float32Array.from({length: count}, (_, frame) => first + frame * step), numbers: Float32Array.from({length: count}, (_, frame) => frame)};
    };
    const stereo = frames(.1, .2), pitch = frames(512 / rate, 1024 / rate), features = frames(512 / rate, 256 / rate), bands = frames(Math.round(.02 * rate) / rate, 1024 / rate), parts = frames(.1);
    const peaks = {step: 256 / rate, count: Math.ceil(3600 * rate / 256)};
    const data = new Int8Array(peaks.count * 4);
    for (let frame = 0; frame < peaks.count; frame++) for (let digit = 0; digit < 4; digit++) data[frame * 4 + digit] = (frame >> 7 * digit) & 127;
    return {
      stereo: {...stereo, report: {stereo: {times: stereo.times, correlation: stereo.numbers, width: stereo.numbers, balance: stereo.numbers}}},
      pitch: {...pitch, report: {pitchTrack: {times: pitch.times, frequencies: pitch.numbers, confidences: pitch.numbers}}},
      spectrogram: {...pitch, report: {spectrogram: {times: pitch.times, magnitudes: pitch.numbers, binsPerFrame: 1}}},
      features: {...features, report: {features: {times: features.times, featureNames: ['rms'], features: {rms: features.numbers}}}},
      bands: {...bands, report: {bands: {times: bands.times, levels: bands.numbers, bands: [[20, 200]]}}},
      parts: {...parts, report: {parts: {times: parts.times, activity: parts.numbers, parts: ['kick']}}},
      peaks: {...peaks, report: {peaks: {sampleRate: rate, channels: 2, levels: [{samplesPerPeak: 256, data}]}},
        read: ([, a, b, c, d]) => [d, c, b, a].reduce((sum, digit) => sum * 128 + (digit!.value as number) * 128, 0)},
    };
  };

  it.each([44100, 48000])('answers a time between two frames with the one before it, and the time that reply names with the same frame, at %i Hz', rate => {
    for (const [kind, frames] of Object.entries(hour(rate))) {
      const {step, count, report, read = atoms => atoms[1]!.value as number}: Hour = frames;
      const every = count > 200_000 ? 7 : 1; // The kinds with a frame every few milliseconds share the search of the others.
      const result = {kind, report} as AnalysisResult;
      const ask = (seconds: number) => {
        const {atoms} = analysisFrame(result, seconds, 0)!;
        return {time: atoms[0]!.value as number, frame: read(atoms)};
      };
      const first = ask(0).time;
      let wrong = 0, example = '';
      for (let frame = 0; frame < count; frame += every) {
        const asked = first + (frame + .5) * step, reply = ask(asked), again = ask(reply.time);
        // Within the step of a Float32, which is 0.24 ms at the end of the hour.
        if (reply.frame === frame && again.frame === frame && Math.abs(reply.time - (first + frame * step)) < 2.5e-4) continue;
        example ||= `asked ${asked}: frame ${reply.frame} at ${reply.time}, asked ${reply.time}: frame ${again.frame} at ${again.time}`;
        wrong++;
      }
      expect(`${kind}: ${wrong} of ${count} ${example}`).toBe(`${kind}: 0 of ${count} `);
    }
  });

  it('names a frame time as a person writes it', () => {
    const {stereo, parts} = hour(48000);
    for (const seconds of [.3, .7, 2.1, 59.9, 3599.9]) {
      for (const [kind, report] of [['stereo', stereo.report], ['parts', parts.report]] as const) {
        expect(analysisFrame({kind, report} as AnalysisResult, seconds, 0)!.atoms[0]!.value).toBe(seconds);
      }
    }
  });

  it('reports a silent recording without sending nonfinite message atoms', async () => {
    const {context, module, heard} = job('loudness');
    const silence = new Float32Array(8000);
    sharedBuffersFor(context).set('take', {numberOfChannels: 1, length: 8000, sampleRate: 8000, duration: 1, getChannelData: () => silence} as unknown as AudioBuffer);
    await module.run();
    expect(heard[0]?.atoms.map(atom => atom.value)).toEqual([-120, -120]);
    module.dispose();
  });

  it('sends no beat, bar line or key that it did not find, and says so in its summary', async () => {
    const rate = 22050, length = 5 * rate;
    const click = new Float32Array(length);
    click.fill(0.9, rate, rate + 4);
    const chord = Float32Array.from({length}, (_, i) => [57, 61, 64].reduce((sum, midi) => sum + 0.1 * Math.sin(2 * Math.PI * midiToHz(midi) * i / rate), 0));
    const said = async (kind: AnalysisKind, ...channels: readonly Float32Array[]) => {
      const {context, module, heard} = job(kind);
      const items: string[] = [];
      module.outputs.found.subscribe(value => items.push(value.selector));
      const {length} = channels[0]!;
      sharedBuffersFor(context).set('take', {numberOfChannels: channels.length, length, sampleRate: rate, duration: length / rate, getChannelData: (channel: number) => channels[channel]} as unknown as AudioBuffer);
      const result = await module.run();
      module.dispose();
      return {result, items, summary: heard.map(value => [value.selector, ...value.atoms.map(atom => atom.value)].join(' '))};
    };
    for (const [name, pcm] of [['silence', new Float32Array(length)], ['noise', whiteNoise(5, rate, 0.4)], ['near silence', whiteNoise(5, rate, 1e-5)], ['one click', click], ['a held chord', chord]] as const) {
      const tempo = await said('tempo', pcm);
      expect(tempo, name).toMatchObject({items: [], summary: ['tempo 0 0 0'], result: {bpm: 0, confidence: 0, beats: []}});
      expect(await said('downbeats', pcm), name).toMatchObject({items: [], summary: ['downbeats 0 0']});
      const key = await said('key', pcm);
      expect(key.summary[0], name).toMatch(name === 'a held chord' ? /^key A major 0\.\d+$/ : /^key none$/);
    }
    // What is there is sent as before, the bars now with their confidence.
    const {left, right, sampleRate, bpm} = beatFixture({sampleRate: rate});
    expect(sampleRate).toBe(rate);
    const take = [left, right].map(channel => channel.subarray(0, 12 * rate));
    const tempo = await said('tempo', ...take), bars = await said('downbeats', ...take);
    expect(tempo.summary[0]).toMatch(new RegExp(`^tempo \\d+(\\.\\d+)? 0\\.\\d+ ${tempo.items.length}$`));
    expect((tempo.result as {bpm: number}).bpm).toBeCloseTo(bpm, 0);
    expect(tempo.items.length).toBeGreaterThan(15);
    expect(bars.summary[0]).toMatch(new RegExp(`^downbeats ${bars.items.length} (0\\.\\d+|1)$`));
    expect(bars.items.length).toBeGreaterThan(3);
    // Any sound with attacks has a likeliest tempo. One that may be chance is not sent, and no bars on it; the job's result keeps it.
    const random = knocks(20, rate, 5);
    const weak = await said('tempo', random), {confidence, beats} = weak.result as {confidence: number; beats: readonly number[]};
    expect([confidence > 0.05, confidence < 0.3, beats.length > 20]).toEqual([true, true, true]);
    expect([weak.items, weak.summary]).toEqual([[], [`tempo 0 ${Math.round(confidence * 100) / 100} 0`]]);
    expect(await said('downbeats', random)).toMatchObject({items: [], summary: ['downbeats 0 0']});
    // A host that sends a result itself is held to the same.
    expect(analysisItems({kind: 'tempo', bpm: 120, confidence: 0.29, beats: [0, 0.5]})).toEqual([]);
    expect(analysisMessage({kind: 'key', tonic: 'C', mode: 'major', confidence: 0.004}).atoms.map(atom => atom.value)).toEqual(['none']);
  });

  it('analyzes a named buffer once and sends one message, keeping the whole result', async () => {
    const {context, module, heard} = job('onsets');
    clicks(context, 'take');
    const result = await module.run();
    expect(result?.kind).toBe('onsets');
    const onsets = (result as {onsets: readonly number[]}).onsets;
    expect(onsets.length).toBeGreaterThanOrEqual(4);
    expect(onsets.every((time, index) => Math.abs(time - [0.5, 1, 1.5, 2, 2.5][index]!) < 0.06)).toBe(true);
    expect(heard.map(value => value.selector)).toEqual(['onsets']);
    expect(module.exportOptions()).toEqual({kind: 'onsets', buffer: 'take'});
    module.dispose();
  });

  it('sends each thing it found before its result: every onset with its time and strength, every beat', async () => {
    const {context, module, heard} = job('onsets');
    clicks(context, 'take');
    const found: Message[] = [];
    module.outputs.found.subscribe(value => { found.push(value); heard.push(value); });
    const result = await module.run() as {onsets: readonly number[]; strengths: readonly number[]};
    expect(result.strengths).toHaveLength(result.onsets.length);
    expect(result.strengths.every(strength => strength > 0 && strength <= 1)).toBe(true);
    expect(found.map(value => value.selector)).toEqual(result.onsets.map(() => 'onset'));
    expect(found.map(value => value.atoms[0]!.value)).toEqual(result.onsets.map(time => Math.round(time * 1000) / 1000));
    // The list is complete when the result comes.
    expect(heard.at(-1)!.selector).toBe('onsets');
    expect(analysisItems({kind: 'tempo', bpm: 120, confidence: 1, beats: [0.5, 1]}).map(value => `${value.selector} ${value.atoms[0]!.value}`)).toEqual(['beat 0.5', 'beat 1']);
    expect(analysisItems({kind: 'key', tonic: 'E', mode: 'major', confidence: 0.9})).toEqual([]);
    // A run a receiver starts stops the list it interrupts: that run sends its own.
    const {context: other, module: restarted, heard: results} = job('onsets');
    clicks(other, 'take');
    let items = 0, again: Promise<unknown> | undefined;
    restarted.outputs.found.subscribe(() => { if (++items === 2) again = restarted.run(); });
    await restarted.run();
    await again;
    expect(results.map(value => value.selector)).toEqual(['onsets']);
    module.dispose();
    restarted.dispose();
  });

  it('finds the onsets of notes, each with the note most likely beginning, and sends them before its count', async () => {
    const {context, module, heard} = job('notes');
    clicks(context, 'take');
    const found: Message[] = [];
    module.outputs.found.subscribe(value => found.push(value));
    const result = await module.run() as {kind: string; notes: readonly {seconds: number; midi: number; strength: number}[]};
    expect(result.kind).toBe('notes');
    expect(result.notes.map(note => Math.round(note.seconds * 10) / 10)).toEqual([0.5, 1, 1.5, 2, 2.5]);
    expect(found.map(value => `${value.selector} ${value.atoms.length}`)).toEqual(result.notes.map(() => 'note 3'));
    expect(found[0]!.atoms.map(atom => atom.type)).toEqual(['float', 'int', 'float']);
    expect(found[0]!.atoms[1]!.value).toBe(result.notes[0]!.midi);
    expect(heard.map(value => `${value.selector} ${value.atoms[0]!.value}`)).toEqual(['notes 5']);
    module.dispose();
  });

  it('finds the notes of a long recording a slice at a time, so a cancel between slices stops it', async () => {
    const {context, module, heard} = job('notes', 'long');
    const length = 8000 * 40, data = new Float32Array(length);
    for (let at = 0.5; at < 40; at += 0.5) for (let i = 0; i < 80; i++) data[Math.round(at * 8000) + i] = Math.sin(i * 0.9) * (1 - i / 80);
    sharedBuffersFor(context).set('long', {numberOfChannels: 1, length, sampleRate: 8000, duration: 40, getChannelData: () => data} as unknown as AudioBuffer);
    const pending = module.run();
    await new Promise(resolve => setTimeout(resolve, 0));
    module.cancel();
    expect(await pending).toBeUndefined();
    expect(heard).toEqual([]);
    expect((await module.run() as {notes: readonly unknown[]}).notes.length).toBeGreaterThan(70);
    module.dispose();
  });

  it('leaves the page a turn between runs that its own result starts', async () => {
    const {context, module, heard} = job('loudness');
    const silence = new Float32Array(80);
    sharedBuffersFor(context).set('take', {numberOfChannels: 1, length: 80, sampleRate: 8000, duration: 0.01, getChannelData: () => silence} as unknown as AudioBuffer);
    // Its result back into run, as one cord does.
    module.outputs.result.subscribe(() => { if (heard.length < 2000) module.inputs.run.receive(parseMessage('run')); });
    module.inputs.run.receive(parseMessage('run'));
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(heard.length).toBeLessThan(2000);
    module.dispose();
  });

  it.each<[string, () => ModuleContext | undefined, string]>([
    ['has no module context', () => undefined, 'failed webmusic.analyze needs a module context for its audio.'],
    ['has no AudioContext', () => new ModuleContext({id: 'job', audio: new ModuleAudioEnvironment({create: () => { throw new Error('No AudioContext here'); }})}), 'failed No AudioContext here'],
    ['cannot copy its buffer', () => {
      const context = {currentTime: 0, sampleRate: 8000, state: 'running'} as unknown as BaseAudioContext;
      sharedBuffersFor(context).set('take', {numberOfChannels: 1, length: 8, sampleRate: 8000, duration: .001,
        getChannelData: () => { throw new RangeError('Array buffer allocation failed'); }} as unknown as AudioBuffer);
      return new ModuleContext({id: 'job', audio: new ModuleAudioEnvironment({context})});
    }, 'failed Array buffer allocation failed'],
  ])('that %s sends its failure, whether a message or a host runs it', async (_case, scope, failure) => {
    const context = scope(), module = new AnalysisJob({...(context ? {context} : {}), clock: new ManualMessageClock(0), buffer: 'take'});
    const heard: string[] = [];
    module.outputs.result.subscribe(value => heard.push([value.selector, ...value.atoms.map(atom => atom.value)].join(' ')));
    module.inputs.run.receive(parseMessage('bang'));
    await vi.waitFor(() => expect(heard).toEqual([failure]));
    expect(await module.run()).toBeUndefined();
    expect(heard).toEqual([failure, failure]);
    module.dispose();
  });

  it('reports a missing buffer, changes kind by message, and drops a run that was cancelled or outlived', async () => {
    const {context, module, heard} = job('loudness');
    await module.run('nothing');
    expect(heard.at(-1)).toMatchObject({selector: 'failed'});
    clicks(context, 'take');
    module.inputs.run.receive(parseMessage('kind onsets'));
    expect(module.kind).toBe('onsets');
    const pending = module.run();
    module.cancel();
    expect(await pending).toBeUndefined();
    const late = module.run();
    module.dispose();
    expect(await late).toBeUndefined();
    expect(heard.filter(value => value.selector === 'onsets')).toHaveLength(0);
    expect(analysisMessage({kind: 'tempo', bpm: 92.345, confidence: 0.8, beats: [0, 0.65]}, 3)).toMatchObject({selector: 'tempo', time: 3});
  });
});
