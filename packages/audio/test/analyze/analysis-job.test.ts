// An offline analysis is a job with a result (DEC-144, APPS-A11): a named
// buffer and a kind in, one message out; a new run, cancel or dispose drops
// a late result.
import {describe, expect, it} from 'vitest';
import {ManualMessageClock, ModuleAudioEnvironment, ModuleContext, parseMessage, type Message} from '@webmusic/kernel/module';
import {AnalysisJob} from '../../src/analyze/headless/job';
import {ANALYSIS_KINDS, analysisItems, analysisMessage} from '../../src/analyze/core/analysis-messages';
import {beatFixture} from './beat-fixture';
import {sharedBuffersFor} from '../../src/play/headless/buffers';

/** A buffer of clicks: a short burst every half second at 8 kHz. */
function clicks(context: BaseAudioContext, name: string) {
  const rate = 8000, length = rate * 3;
  const data = new Float32Array(length);
  for (const at of [0.5, 1, 1.5, 2, 2.5]) for (let i = 0; i < 80; i++) data[Math.round(at * rate) + i] = Math.sin(i * 0.9) * (1 - i / 80);
  const buffer = {numberOfChannels: 1, length, sampleRate: rate, duration: length / rate, getChannelData: () => data} as unknown as AudioBuffer;
  sharedBuffersFor(context).set(name, buffer);
}

function job(kind: 'onsets' | 'notes' | 'loudness' | 'tempo', buffer = 'take') {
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

  it('reports a silent recording without sending nonfinite message atoms', async () => {
    const {context, module, heard} = job('loudness');
    const silence = new Float32Array(8000);
    sharedBuffersFor(context).set('take', {numberOfChannels: 1, length: 8000, sampleRate: 8000, duration: 1, getChannelData: () => silence} as unknown as AudioBuffer);
    await module.run();
    expect(heard[0]?.atoms.map(atom => atom.value)).toEqual([-120, -120]);
    module.dispose();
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
    let items = 0;
    restarted.outputs.found.subscribe(() => { if (++items === 2) void restarted.run(); });
    await restarted.run();
    await new Promise(resolve => setTimeout(resolve, 0));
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
