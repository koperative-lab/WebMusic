// @vitest-environment jsdom
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ScoreRecorderElement} from '../../src/play/element/score-recorder';
import {ScorePlayer} from '../../src/play/headless/score-player';
import {FakeAudioContext} from '../../../../test/web-audio';

customElements.define('monitoring-score-recorder', ScoreRecorderElement);

/** A context that is made suspended and runs when the test says so, as Safari's and Firefox's do after a press. */
class StartingContext extends FakeAudioContext {
  private started?: () => void;
  constructor() {
    super();
    this.state = 'suspended';
    this.resume.mockImplementation(() => new Promise<void>((resolve) => { this.started = resolve; }));
    contexts.push(this);
  }
  async run(): Promise<void> {
    this.state = 'running';
    this.dispatchEvent(new Event('statechange'));
    this.started?.();
    await settle();
  }
}

let contexts: StartingContext[] = [];
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

/** A recorder with a timbre that writes down what is heard of it. */
function setup() {
  const recorder = document.createElement('monitoring-score-recorder') as ScoreRecorderElement;
  const heard: string[] = [], errors: unknown[] = [];
  recorder.sound = {
    connect: () => () => {},
    noteOn: (midi) => { heard.push(`on ${midi}`); return midi; },
    noteOff: (midi) => { heard.push(`off ${midi}`); },
  };
  recorder.addEventListener('webscore:error', (event) => errors.push((event as CustomEvent).detail));
  document.body.append(recorder);
  const press = (midi: number) => recorder.input(midi, 100, true), release = (midi: number) => recorder.input(midi, 0, false);
  const notes = () => recorder.stop()?.notes.map((note) => note.pitch.midi);
  return {recorder, heard, errors, press, release, notes};
}

beforeEach(() => {
  contexts = [];
  vi.stubGlobal('AudioContext', function AudioContext() { return new StartingContext().native; });
});
afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('<score-recorder> while its AudioContext is starting', () => {
  it('records the first note, and sounds it once the context runs if it is still held', async () => {
    const {recorder, heard, errors, press, release, notes} = setup();
    recorder.record();
    press(60);
    expect([heard, contexts.length]).toEqual([[], 1]);
    await contexts[0]!.run();
    expect(heard).toEqual(['on 60']);
    release(60);
    press(62);
    release(62);
    expect(heard).toEqual(['on 60', 'off 60', 'on 62', 'off 62']);
    expect([notes(), errors]).toEqual([[60, 62], []]);
  });

  it('records a note let go before the context runs, and leaves none of it sounding', async () => {
    const {recorder, heard, press, release, notes} = setup();
    recorder.record();
    press(60);
    press(64);
    press(64);
    release(60);
    release(64);
    await contexts[0]!.run();
    expect(heard).toEqual(['on 64']);
    release(64);
    expect(heard).toEqual(['on 64', 'off 64']);
    expect(notes()).toEqual([60, 64, 64]);
  });

  it('records and sounds the first note after a take was played', async () => {
    const {recorder, heard, press, release} = setup();
    recorder.record();
    press(60);
    await contexts[0]!.run();
    release(60);
    recorder.stop();
    vi.spyOn(ScorePlayer.prototype, 'play').mockResolvedValue();
    recorder.playTake();
    await settle();
    heard.length = 0;
    press(65);
    expect(recorder.playing).toBe(false);
    await contexts.at(-1)!.run();
    expect(heard).toEqual(['on 65']);
    release(65);
    recorder.record();
    press(67);
    release(67);
    expect(recorder.stop()!.notes).toHaveLength(1);
    recorder.playTake();
    // The press that arms the next take starts the context for its first note.
    const made = contexts.length;
    recorder.record();
    expect(contexts).toHaveLength(made + 1);
    await contexts.at(-1)!.run();
    heard.length = 0;
    press(69);
    release(69);
    expect(heard).toEqual(['on 69', 'off 69']);
  });

  it('makes no AudioContext for a take that is fed by a source', () => {
    const {recorder} = setup();
    recorder.source = new EventTarget();
    recorder.record();
    expect(contexts).toEqual([]);
  });

  it('makes no AudioContext for a take outside the page, where nothing would close it', () => {
    const {recorder} = setup();
    recorder.remove();
    recorder.record();
    expect(contexts).toEqual([]);
  });

  it('lets go of a waiting note with the element', async () => {
    const {recorder, heard, errors, press} = setup();
    press(60);
    recorder.remove();
    await contexts[0]!.run();
    expect([heard, errors]).toEqual([[], []]);
  });
});

it('records what cannot be heard, and tells why it cannot', async () => {
  const {recorder, errors, press, release, notes} = setup();
  const failure = new Error('No voice');
  recorder.sound = {connect: () => () => {}, noteOn: () => { throw failure; }, noteOff: () => {}};
  recorder.record();
  await contexts[0]!.run();
  press(60);
  release(60);
  expect(errors).toEqual([{operation: 'play', error: failure}]);
  expect(recorder.shadowRoot!.querySelector('[role="alert"]')?.textContent).toBe('No voice');
  expect(notes()).toEqual([60]);
});
