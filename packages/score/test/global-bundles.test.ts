// @vitest-environment jsdom
// The script-tag bundles of the Score page's "From a CDN", as built. Each has
// its own copy of the model and of Kernel, and a page loads the three together.
import {afterEach, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import {hasBundle, loadBundle, wrappedModules} from '../../../test/global-bundle';

const bundles = ['play', 'view', 'analyze'].map((capability) => `score/dist/${capability}/auto`);
const ABC = 'X:1\nT:Study\nM:4/4\nL:1/4\nK:G\nG A B c|(3def g2 z|\n';

describe.skipIf(!bundles.every(hasBundle))('the script-tag bundles of Score', () => {
  beforeAll(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
    bundles.forEach(loadBundle);
  });
  beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => new Response(ABC, {headers: {'content-type': 'text/vnd.abc'}}))); });
  afterEach(() => {
    document.body.replaceChildren();
    vi.unstubAllGlobals();
  });

  it.each(bundles)('%s starts every module it wraps', (name) => {
    const {count, unstarted} = wrappedModules(name);
    expect(count).toBeGreaterThan(50);
    expect(unstarted).toEqual([]);
  });

  const companions = ['score-view type="staff"', 'score-view type="tab"', 'score-view type="piano-roll"', 'score-sheet', 'score-grid', 'score-pitch', 'score-chord', 'score-interval', 'score-scale', 'score-rhythm'];
  it.each(companions)('draws <%s> from the player of another bundle, nested in it or by `input`', async (tag) => {
    const name = tag.split(' ')[0]!;
    document.body.innerHTML = `<score-player id="p" src="/study.abc"><${tag} id="nested"></${name}></score-player><${tag} id="named" input="#p"></${name}>`;
    const states = () => ['nested', 'named'].map((id) => document.getElementById(id)!).map((element) => element.dataset.playerState);
    await vi.waitFor(() => expect(states()).toEqual(['ready', 'ready']));
    for (const id of ['nested', 'named']) {
      const element = document.getElementById(id)!;
      expect((element.shadowRoot ?? element).textContent).not.toMatch(/requires integers|Waiting for a score/);
    }
  });
});
