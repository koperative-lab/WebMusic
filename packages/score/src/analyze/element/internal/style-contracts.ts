/**
 * The style contracts of these Elements (DEC-101): the presenters each
 * mounts, the parts it renders itself, its own tokens with the chain each
 * falls back through, and the attributes that give it a look. Each Element
 * exposes its entry as the static `styleContract` of its class, and the
 * package's tests hold it to what the Element renders and reads.
 */

import type {StyleContract} from '@webmusic/ui';

/** A contract and everything in it, frozen. */
function contract(value: StyleContract): StyleContract {
  const freeze = <T>(item: T): T => {
    if (item && typeof item === 'object' && !Object.isFrozen(item)) { Object.freeze(item); for (const each of Object.values(item)) freeze(each); }
    return item;
  };
  return freeze(value);
}

/** One entry per Element of this entry, by tag. */
export const SCORE_ANALYZE_STYLE_CONTRACTS = {
  'score-chord-analysis': contract({
    name: 'score-chord-analysis',
    uses: ['flow-lane', 'nameplate', 'workbench'],
    parts: [
      {name: 'score-chord-analysis-root', kind: 'box', role: 'The read-out: the workbench and the views it holds'},
    ],
    states: [],
    tokens: [
    ],
    attributes: ['density', 'scheme'],
  }),
  'score-interval-analysis': contract({
    name: 'score-interval-analysis',
    uses: ['flow-lane', 'nameplate', 'workbench'],
    parts: [
      {name: 'score-interval-analysis-root', kind: 'box', role: 'The read-out: the workbench and the views it holds'},
    ],
    states: [],
    tokens: [
    ],
    attributes: ['density', 'scheme'],
  }),
  'score-scale-analysis': contract({
    name: 'score-scale-analysis',
    uses: ['flow-lane', 'nameplate', 'workbench'],
    parts: [
      {name: 'score-scale-analysis-root', kind: 'box', role: 'The read-out: the workbench and the views it holds'},
    ],
    states: [],
    tokens: [
    ],
    attributes: ['density', 'scheme'],
  }),
  'score-rhythm-analysis': contract({
    name: 'score-rhythm-analysis',
    uses: ['flow-lane', 'nameplate', 'workbench'],
    parts: [
      {name: 'score-rhythm-analysis-root', kind: 'box', role: 'The read-out: the workbench and the views it holds'},
    ],
    states: [],
    tokens: [
    ],
    attributes: ['density', 'scheme'],
  }),
} as const satisfies Record<string, StyleContract>;
