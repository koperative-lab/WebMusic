// @vitest-environment jsdom
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {scoreNotes, type Score} from '../../src/core';
import {defineAllScoreViewElements, type ScoreViewErrorDetail} from '../../src/view/element';

defineAllScoreViewElements();

/** `test/music.ts` finds the files by an address, which a test with a page does not have. */
const readMusic = (file: string) => new Uint8Array(readFileSync(join(import.meta.dirname, '../../../../test/music', file)));
const FILES = ['midi/banzai-bushi-shamisen.mid', 'musicxml/irish-meeting-of-the-waters.musicxml', 'mxl/webern-dormi-jesu.mxl', 'abc/trad-atholl-highlanders.abc'];
/** What the server gives for each address, and when. */
const served = new Map<string, {body: Uint8Array; status?: number; after?: Promise<void>}>();

beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: string) => {
    const {body, status = 200, after} = served.get(url)!;
    await after;
    return new Response(body as unknown as BodyInit, {status});
  });
});
afterEach(() => { document.body.replaceChildren(); served.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

type View = HTMLElement & {readonly score?: Score};
function mount(tag: string, src: string): {view: View; errors: ScoreViewErrorDetail[]} {
  const view = document.createElement(tag) as View, errors: ScoreViewErrorDetail[] = [];
  view.addEventListener('webscore:error', (event) => errors.push((event as CustomEvent<ScoreViewErrorDetail>).detail));
  view.setAttribute('src', src);
  document.body.append(view);
  return {view, errors};
}

describe.each(['score-view', 'score-grid', 'score-sheet'])('<%s src>', (tag) => {
  it.each(FILES)('loads %s', async (file) => {
    served.set('/tune', {body: readMusic(file)});
    const {view, errors} = mount(tag, '/tune');
    await vi.waitFor(() => expect(view.score).toBeDefined(), 10_000);
    expect(scoreNotes(view.score!).length).toBeGreaterThan(10);
    expect(errors).toEqual([]);
  });

  it('tells a file that does not load, and shows the next one', async () => {
    served.set('/gone', {body: new Uint8Array(), status: 404});
    served.set('/page', {body: new TextEncoder().encode('<!doctype html><title>Sorry</title>')});
    served.set('/tune', {body: readMusic(FILES[3]!)});
    const {view, errors} = mount(tag, '/gone');
    await vi.waitFor(() => expect(errors).toHaveLength(1));
    expect(errors[0]).toMatchObject({operation: tag, error: {message: 'Failed to load score from /gone: 404 '}});
    view.setAttribute('src', '/page');
    await vi.waitFor(() => expect(errors).toHaveLength(2));
    expect(errors[1]!.error.message).toMatch(/web page/);
    expect(view.textContent).toMatch(/web page/);
    view.setAttribute('src', '/tune');
    await vi.waitFor(() => expect(view.score).toBeDefined());
    expect(errors).toHaveLength(2);
    expect(view.textContent).not.toMatch(/web page/);
  });

  it('keeps the last file set, however late the one before arrives', async () => {
    let arrive!: () => void;
    served.set('/slow', {body: new TextEncoder().encode('no score'), after: new Promise((resolve) => { arrive = resolve; })});
    served.set('/tune', {body: readMusic(FILES[3]!)});
    const {view, errors} = mount(tag, '/slow');
    view.setAttribute('src', '/tune');
    await vi.waitFor(() => expect(view.score).toBeDefined());
    const {score} = view;
    arrive();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(view.score).toBe(score);
    expect(errors).toEqual([]);
  });
});
