import {describe, expect, it} from 'vitest';
import {ELEMENT_PARAMS, paramGroup} from '../src/lib/params';
import * as scoreView from '@webmusic/score/view/element';
import * as scorePlay from '@webmusic/score/play/element';
import * as scoreAnalyze from '@webmusic/score/analyze/element';
import * as audioView from '@webmusic/audio/view/element';
import * as audioPlay from '@webmusic/audio/play/element';
import * as audioAnalyze from '@webmusic/audio/analyze/element';

// The three groups a tool such as the component library shows apart. The
// expectations pin the name rule against attributes it must not misfile.
const groupOf = (tag: string, name: string) => {
  const param = ELEMENT_PARAMS[tag]?.params.find((candidate) => candidate.name === name);
  if (!param) throw new Error(`<${tag}> has no ${name}`);
  return paramGroup(param);
};

describe('parameter groups', () => {
  it('files sources, links, sessions and ids as data', () => {
    for (const [tag, name] of [['score-player', 'src'], ['score-player', 'session'], ['score-rack-part', 'id'], ['score-view', 'input'],
      ['score-effect', 'target'], ['audio-meter', 'port'], ['audio-view', 'port'], ['audio-live', 'port'], ['score-live', 'input'], ['score-live', 'port'], ['audio-view', 'peaks-src'], ['audio-recorder', 'device-id']] as const) {
      expect(groupOf(tag, name), `${tag} ${name}`).toBe('data');
    }
  });

  it('files appearance-only attributes as style', () => {
    for (const [tag, name] of [['score-view', 'note-color'], ['score-view', 'height'], ['audio-view', 'wave-color'], ['audio-view', 'amplitude'],
      ['audio-view', 'pitch-color'], ['audio-live', 'pitch-color'], ['audio-meter', 'theme'], ['score-pitch', 'white-key-width'], ['score-live', 'active-note-color'], ['score-live', 'height'], ['score-chord', 'theme']] as const) {
      expect(groupOf(tag, name), `${tag} ${name}`).toBe('style');
    }
  });

  it('keeps behaviour, types and musical choices as param', () => {
    for (const [tag, name] of [['score-view', 'type'], ['score-note-input', 'map'], ['score-player', 'volume'], ['score-effect', 'wet'],
      ['audio-view', 'pixels-per-second'], ['audio-meter', 'mode'], ['score-live', 'type'], ['score-live', 'window-seconds'], ['score-scale', 'tonic']] as const) {
      expect(groupOf(tag, name), `${tag} ${name}`).toBe('param');
    }
  });

  it('lets a catalog entry override the name rule', () => {
    expect(paramGroup({name: 'height', kind: 'number', note: 'Rows of data.', group: 'param'})).toBe('param');
  });
});

describe('style attributes (DEC-101)', () => {
  // Each Element names its style attributes in its static `styleContract`; this catalog files the same ones as style.
  const contracts = new Map<string, readonly string[]>();
  for (const entry of [scoreView, scorePlay, scoreAnalyze, audioView, audioPlay, audioAnalyze]) {
    for (const value of Object.values(entry)) {
      const contract = (value as {styleContract?: {name: string; attributes?: readonly string[]}} | undefined)?.styleContract;
      if (contract) contracts.set(contract.name, contract.attributes ?? []);
    }
  }

  it('finds a contract for every Element in the catalog', () => {
    expect([...contracts.keys()].sort()).toEqual(Object.keys(ELEMENT_PARAMS).sort());
  });

  it.each(Object.keys(ELEMENT_PARAMS))('<%s> declares the attributes this catalog files as style', (tag) => {
    const style = ELEMENT_PARAMS[tag]!.params.filter((param) => paramGroup(param) === 'style').map((param) => param.name);
    expect([...contracts.get(tag)!].sort()).toEqual([...style].sort());
  });
});
