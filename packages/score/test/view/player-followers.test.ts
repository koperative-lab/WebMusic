// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {Duration, Pitch, Rational, ScoreBuilder, VoiceId, type Score} from '../../src/core';
import {PitchViewElement, ScoreViewElement} from '../../src/view/element';
import {ScorePlayerElement} from '../../src/play/element/score-player';

const io = vi.hoisted(() => ({load: vi.fn()}));
vi.mock('../../src/io/load', () => ({loadScoreFromUrl: io.load}));
customElements.define('follower-keyboard', PitchViewElement);
customElements.define('follower-score', ScoreViewElement);
customElements.define('follower-player', ScorePlayerElement);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function music(pitches = ['C4', 'E4', 'G4', 'C5', 'C4', 'E4', 'G4', 'C5']): Score {
  const builder = new ScoreBuilder();
  const part = builder.newPartId();
  builder.addPart({id: part, name: 'Piano'});
  const voice = VoiceId('melody');
  pitches.forEach((pitch, index) => builder.addNote(part, {
    id: builder.newNoteId(), pitch: Pitch.parse(pitch), onsetQuarters: new Rational(index),
    duration: Duration.quarter(), voice,
  }));
  return builder.build();
}

function noteSource(id = 'source') {
  const state = {
    nominalSeconds: 1, transportSeconds: 0.5, transportDurationSeconds: 2,
    rate: 2, playing: true,
    activeNotes: [] as Array<{midi: number; startTime?: number}>,
  };
  const node = Object.assign(document.createElement('div'), {getPlaybackSnapshot: () => ({...state})});
  node.id = id;
  document.body.append(node);
  return {node, state};
}

function emit(node: Element, type: string, detail?: unknown) {
  node.dispatchEvent(new CustomEvent(`webscore:${type}`, {detail, bubbles: true}));
}

function keyboard(attributes: Record<string, string> = {input: '#source'}) {
  const node = document.createElement('follower-keyboard') as PitchViewElement;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  document.body.append(node);
  return node;
}

async function nativePlayer(score = music()) {
  const node = document.createElement('follower-player') as ScorePlayerElement;
  node.id = 'source';
  node.score = score;
  document.body.append(node);
  await flush();
  return node;
}

async function scoreView(attributes: Record<string, string> = {input: '#source'}) {
  const node = document.createElement('follower-score') as ScoreViewElement;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  document.body.append(node);
  await flush();
  return node;
}

afterEach(() => {
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe('composable View player followers', () => {
  it('hydrates duplicate held pitches, ignores the retired source attribute and reconciles pause snapshots', () => {
    const selected = noteSource();
    const legacy = noteSource('legacy');
    selected.state.activeNotes = [{midi: 60, startTime: 0}, {midi: 60, startTime: 1}, {midi: 64, startTime: 1}];
    const view = keyboard({input: '#source', source: '#legacy'});
    expect(view.active).toEqual([60, 64]);
    selected.state.activeNotes.splice(0, 1);
    emit(selected.node, 'noteoff', {midi: 60, startTime: 0});
    expect(view.active).toEqual([60, 64]);
    emit(legacy.node, 'noteon', {midi: 67});
    expect(view.active).toEqual([60, 64]);
    selected.state.activeNotes = [];
    selected.state.playing = false;
    emit(selected.node, 'statechange', selected.state);
    expect(view.active).toEqual([]);
    expect(view.querySelector('[data-midi="60"]')?.getAttribute('data-active')).toBe('false');
  });

  it('discovers and replaces late targets, rejects invalid/ambiguous selectors, and releases listeners', async () => {
    const view = keyboard();
    const first = noteSource();
    first.state.activeNotes = [{midi: 60}];
    await flush();
    expect(view.active).toEqual([60]);
    first.node.remove();
    const second = noteSource();
    second.state.activeNotes = [{midi: 64}];
    await flush();
    emit(first.node, 'noteon', {midi: 72});
    expect(view.active).toEqual([64]);
    const ambiguous = noteSource();
    await flush();
    expect(view.active).toEqual([]);
    ambiguous.node.remove();
    await flush();
    expect(view.active).toEqual([64]);
    view.setAttribute('input', '[');
    expect(view.active).toEqual([]);
    view.setAttribute('input', '#source');
    expect(view.active).toEqual([64]);
    view.remove();
    emit(second.node, 'noteon', {midi: 67});
    expect(view.active).toEqual([]);
  });

  it('follows a late custom element upgrade through input without requiring another event', async () => {
    const target = document.createElement('late-view-source');
    target.id = 'source';
    document.body.append(target);
    const view = keyboard({input: '#source'});
    customElements.define('late-view-source', class extends HTMLElement {
      getPlaybackSnapshot() {
        return {nominalSeconds: 0, rate: 1, playing: true, activeNotes: [{midi: 67}]};
      }
    });
    await flush();
    expect(view.active).toEqual([67]);
  });

  it('ignores descendant request events and clears seek/stop/source replacement note state', () => {
    const target = noteSource();
    target.state.activeNotes = [{midi: 60}];
    const view = keyboard();
    const child = document.createElement('div');
    target.node.append(child);
    emit(child, 'noteon', {midi: 72});
    expect(view.active).toEqual([60]);
    for (const type of ['seek', 'stop', 'scorechange']) {
      target.state.activeNotes = [];
      emit(target.node, type);
      expect(view.active).toEqual([]);
      target.state.activeNotes = [{midi: 64}];
      emit(target.node, 'noteon', {midi: 64});
    }
  });

  it('borrows one loaded score and follows actual paused nominal time across rate, seek and end', async () => {
    const score = music();
    io.load.mockResolvedValueOnce(score);
    const source = document.createElement('follower-player') as ScorePlayerElement;
    source.id = 'source';
    source.setAttribute('src', 'piece.mid');
    document.body.append(source);
    await flush();
    source.rate = 2;
    await source.seekNominal(1.25);
    const first = await scoreView();
    const second = await scoreView();
    expect(first.score).toBe(score);
    expect(second.score).toBe(score);
    expect(first.currentTime).toBeCloseTo(1.25);
    expect(first.active).toEqual([67]);
    expect(io.load).toHaveBeenCalledTimes(1);
    source.rate = 0.5;
    expect(first.currentTime).toBeCloseTo(1.25);
    expect(second.currentTime).toBeCloseTo(1.25);
    expect(source.currentTime).toBeCloseTo(2.5);
    await source.seekNominal(2.25);
    expect(first.currentTime).toBeCloseTo(2.25);
    expect(first.active).toEqual([60]);
    await source.seekNominal(score.durationSeconds);
    emit(source, 'end');
    expect(first.currentTime).toBeCloseTo(score.durationSeconds);
    expect(first.active).toEqual([]);
    expect(io.load).toHaveBeenCalledTimes(1);
  });

  it('retains explicit > src > player precedence and clears borrowed data when its source disappears', async () => {
    const source = await nativePlayer();
    const own = music(['D4', 'F4']);
    io.load.mockResolvedValueOnce(own);
    const view = await scoreView({input: '#source', src: 'own.mid'});
    expect(view.score).toBe(own);
    const explicit = music(['A4']);
    view.score = explicit;
    await flush();
    expect(view.score).toBe(explicit);
    expect(io.load).toHaveBeenCalledTimes(1);
    view.removeAttribute('src');
    view.score = undefined;
    await flush();
    expect(view.score).toBe(source.resolvedScore);
    source.remove();
    await flush();
    expect(view.score).toBeUndefined();
    expect(view.currentTime).toBe(0);
    // The borrowed notes are gone; the blank staff stays under the waiting layer (DEC-082).
    expect(view.querySelectorAll('[data-note-id], [data-index]')).toHaveLength(0);
    expect(view.querySelector('[part~="waiting"] .wui-status')?.getAttribute('data-kind')).toBe('waiting');
  });

  it('clears and rebinds a score view when a uniquely selected owner is replaced', async () => {
    const first = await nativePlayer();
    const view = await scoreView();
    await first.seekNominal(1);
    expect(view.currentTime).toBe(1);
    first.remove();
    const replacement = await nativePlayer(music(['D4', 'F4', 'A4', 'D5']));
    await replacement.seekNominal(0.75);
    await flush();
    expect(view.score).toBe(replacement.resolvedScore);
    expect(view.currentTime).toBeCloseTo(0.75);
    expect(view.active).toEqual([65]);
    view.remove();
    await replacement.seekNominal(0);
    expect(view.currentTime).toBe(0);
  });
});

describe('a player\'s box (DEC-094)', () => {
  it('without a score shows its transport, disabled, under the waiting indicator (DEC-082)', async () => {
    const player = document.createElement('follower-player') as ScorePlayerElement;
    document.body.append(player);
    await flush();
    const host = player.querySelector(':scope > [data-rack-transport]')!;
    const play = host.querySelector<HTMLButtonElement>('.webscore-strip button');
    expect(play).not.toBeNull();
    expect(play!.disabled).toBe(true);
    const layer = host.querySelector('[part~="waiting"]')!;
    expect(layer.querySelector('.wui-status')?.getAttribute('data-kind')).toBe('waiting');
    expect(player.score).toBeUndefined();
    // A score replaces both.
    player.score = music();
    await flush(); await flush();
    expect(host.querySelector('[part~="waiting"]')).toBeNull();
  });

  it('is a block, by a rule a page overrides, so a width given to it holds', async () => {
    const player = await nativePlayer();
    const rules = [...document.head.querySelectorAll('style[data-webmusic-host="follower-player:block"]')];
    expect(rules).toHaveLength(1);
    expect(rules[0]!.textContent).toBe(':where(follower-player:not([hidden])) { display: block; }');
    // A second player in the same document adds no second rule.
    await nativePlayer();
    expect(document.head.querySelectorAll('style[data-webmusic-host="follower-player:block"]')).toHaveLength(1);
    expect(getComputedStyle(player).display).toBe('block');
  });
});

describe('View companions by containment and input (DEC-068)', () => {
  it('borrows the enclosing player without a selector and follows input= like player=', async () => {
    const owner = document.createElement('follower-player') as ScorePlayerElement;
    owner.id = 'source';
    const score = music();
    owner.score = score;
    const nested = document.createElement('follower-score') as ScoreViewElement;
    owner.append(nested);
    document.body.append(owner);
    await flush(); await flush();
    expect(nested.getAttribute('data-player-state')).toBe('ready');
    expect((nested as unknown as {resolvedScore?: Score}).resolvedScore).toBe(score);
    const linked = await scoreView({input: '#source'});
    expect(linked.getAttribute('data-player-state')).toBe('ready');
    expect((linked as unknown as {resolvedScore?: Score}).resolvedScore).toBe(score);
    const unrelated = await scoreView({});
    expect(unrelated.getAttribute('data-player-state')).toBe('missing');
  });
});
