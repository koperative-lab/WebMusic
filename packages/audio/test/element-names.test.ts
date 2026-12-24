// @vitest-environment jsdom

import {afterEach, describe, expect, it, vi} from 'vitest';
import * as analyze from '../src/analyze/element/index';
import * as play from '../src/play/element/index';
import * as view from '../src/view/element/index';
import {expectSameElement, namedElements} from '../../../test/element-names';

/** The tags 0.4.0 used, which a page may keep. */
const FORMER: Readonly<Record<string, string>> = {
  'audio-level': 'audio-level-analyzer', 'audio-spectrum': 'audio-spectrum-analyzer', 'audio-transient': 'audio-transient-analyzer',
  'audio-live': 'audio-live-view', 'audio-clip': 'audio-clip-view',
};
const elements = [analyze, play, view].flatMap(namedElements);
const before = (tag: string) => FORMER[tag] ?? `page-${tag}`;

afterEach(() => { vi.restoreAllMocks(); document.body.replaceChildren(); });

describe('Audio Elements under a tag of the page\'s', () => {
  it('registers every family beside the tags a page registered first', async () => {
    for (const {tag, define} of elements) define(before(tag));
    const [autoAnalyze] = await Promise.all([import('../src/analyze/element/auto'), import('../src/play/element/auto'), import('../src/view/element/auto')]);
    for (const {tag, type} of elements) expect(document.createElement(tag), tag).toBeInstanceOf(type);
    // The auto entry's class is the entry's own, whichever name came first.
    for (const [name, value] of Object.entries(analyze)) expect((autoAnalyze as Record<string, unknown>)[name], name).toBe(value);
  });

  it.each(elements)('draws <$tag> the same under a tag registered before the family and one after it', async (element) => {
    element.define(`later-${element.tag}`);
    await expectSameElement(element, before(element.tag));
    await expectSameElement(element, `later-${element.tag}`);
  });
});
