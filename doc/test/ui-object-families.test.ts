// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {loadScore} from '@webmusic/score/io';
import {afterEach, describe, expect, it, vi} from 'vitest';
import {createAudioClip} from '@webmusic/audio';
import {UI_OBJECT_FAMILIES} from '../shared/ui-presenter-catalog';

const boundaries = vi.hoisted(() => ({load: vi.fn(), audio: vi.fn()}));
vi.mock('../src/components/headless/arabesque-score', () => ({loadArabesqueScore: boundaries.load}));
// The recording is not fetched in a test: a second of a deterministic sine stands in for it.
vi.mock('../src/components/headless/arabesque-audio', () => ({loadArabesqueAudioExcerpt: boundaries.audio}));
const publicRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../public');
const scorePromise = loadScore(readFileSync(resolve(publicRoot, 'mxl/Arabesque No.1.mxl')), {format: 'mxl'});

afterEach(() => { document.body.replaceChildren(); vi.clearAllMocks(); });

/** The object a card body holds: the first node a presenter drew, past its stylesheet. */
const drawn = (body: Element): Element | undefined => body.querySelector('[class^="wui-"], [class*=" wui-"]') ?? undefined;

describe('UI Kit family canvases (DEC-110)', () => {
  it.each(UI_OBJECT_FAMILIES.map((family) => [family.slug, family] as const))('gives every %s object a card of its own with the object in it', async (_slug, family) => {
    boundaries.load.mockResolvedValue(await scorePromise);
    const sine = Float32Array.from({length: 48000}, (_, index) => .5 * Math.sin(2 * Math.PI * 440 * index / 48000));
    boundaries.audio.mockResolvedValue(createAudioClip({sampleRate: 48000, channelData: [sine, sine]}));
    const {mountUiObjectFamily} = await import('../src/lib/ui-object-demos');
    const host = document.createElement('div');
    document.body.append(host);
    const handle = mountUiObjectFamily(family.slug, host);
    // The read-outs mount once Arabesque No. 1 has loaded.
    for (let i = 0; i < 20 && host.querySelectorAll('.object-card__body > :not(style)').length < family.objects.length; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const cards = [...host.querySelectorAll<HTMLElement>('.object-card')];
    expect(cards.map((card) => card.dataset.object)).toEqual(family.objects.map((object) => object.name));
    for (const [index, card] of cards.entries()) {
      expect(card.getAttribute('aria-label')).toBe(family.objects[index].label);
      expect(drawn(card.querySelector('.object-card__body')!), `${family.slug}/${card.dataset.object}`).toBeDefined();
    }
    handle.destroy();
    expect(host.querySelector('.object-cards')).toBeNull();
  });

  it('refuses a body for an object the family does not have', async () => {
    const {objectCards} = await import('../src/lib/ui-object-demos/types');
    const cards = objectCards(document.createElement('div'), UI_OBJECT_FAMILIES[0]);
    expect(() => cards.body('no-such-object')).toThrow(/has no object named no-such-object/);
  });
});
