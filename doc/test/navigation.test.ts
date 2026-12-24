import {globSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {UI_OBJECT_FAMILIES} from '../shared/ui-presenter-catalog';
import {docId, holds, links, navigationSections, navigationTree, pager, sectionFor, type NavGroup, type NavPage} from '../src/site/navigation';

const page = (id: string, title: string, sidebar: NavPage['sidebar'] = {}): NavPage => ({id, title, sidebar});

/** One page per listed directory, so every directory group resolves. */
function fixture(extra: NavPage[] = []): NavPage[] {
  const directories = [
    ...['score', 'audio'].flatMap((family) => ['element', 'headless'].flatMap((form) =>
      ['play', 'analyze', 'view'].map((capability) => `${family}/${form}/${capability}`))),
    'bridge/headless',
    'kernel/headless',
  ];
  return [...directories.map((directory) => page(`${directory}/only`, `${directory} only`)), ...extra];
}

/** The pages of the site itself, as the build reads them. */
function sitePages(): NavPage[] {
  const root = fileURLToPath(new URL('../src/content/docs/', import.meta.url));
  return globSync('**/*.{md,mdx}', {cwd: root}).map((entry) => {
    const head = /^---\n([\s\S]*?)\n---/.exec(readFileSync(`${root}${entry}`, 'utf8'))?.[1] ?? '';
    const value = (key: string) => new RegExp(`^\\s*${key}:\\s*(.+)$`, 'm').exec(head)?.[1]?.replace(/^['"]|['"]$/g, '');
    const order = value('order');
    return page(docId(entry), value('title') ?? '', {label: value('label'), order: order === undefined ? undefined : Number(order), hidden: value('hidden') === 'true'});
  });
}

describe('documentation navigation', () => {
  it('lists every page of the site, and no route without one', () => {
    const pages = sitePages();
    const listed = links(navigationTree(pages)).map((entry) => docId(entry.href.slice(1, -1) || 'index'));
    expect(pages.filter((entry) => !entry.sidebar.hidden && !listed.includes(entry.id)).map((entry) => entry.id)).toEqual([]);
    expect(listed.filter((id) => !pages.some((entry) => entry.id === id))).toEqual([]);
  });

  it('derives page ids from content paths', () => {
    expect(docId('index.mdx')).toBe('index');
    expect(docId('score/index.mdx')).toBe('score');
    expect(docId('score/element/play/score-player.mdx')).toBe('score/element/play/score-player');
  });

  it('lists a directory by order, then title, without hidden pages', () => {
    const tree = navigationTree(fixture([
      page('score/element/play/b', 'B', {order: 2}),
      page('score/element/play/a', 'A', {order: 1, label: 'First'}),
      page('score/element/play/z', 'Z'),
      page('score/element/play/hidden', 'Hidden', {order: 0, hidden: true}),
    ]));
    const score = tree.find((entry): entry is NavGroup => entry.type === 'group' && entry.label === 'Score')!;
    const components = score.entries.find((entry): entry is NavGroup => entry.type === 'group' && entry.label === 'Components')!;
    const play = components.entries.find((entry): entry is NavGroup => entry.type === 'group' && entry.label === 'Play')!;
    expect(play.entries.map((entry) => entry.label)).toEqual(['First', 'B', 'score/element/play only', 'Z']);
    expect(play.collapsed).toBe(true);
  });

  it('lists the UI Kit object families from the catalog, one page each', () => {
    const uikit = navigationTree(fixture()).find((entry): entry is NavGroup => entry.type === 'group' && entry.label === 'UI Kit')!;
    expect(uikit.entries.every((entry) => entry.type === 'link')).toBe(true);
    expect(uikit.entries.map((entry) => entry.label)).toEqual([
      'Overview', ...UI_OBJECT_FAMILIES.map((family) => family.label), 'Theming', 'Styling and skins', '@webmusic/ui',
    ]);
    expect(links(uikit.entries).map((entry) => entry.href)).toContain('/uikit/values/');
  });

  it('fails when a listed directory has no pages', () => {
    expect(() => navigationTree([])).toThrow(/lists no pages/);
  });

  it('makes one tab per section and finds the section of a route', () => {
    const sections = navigationSections(navigationTree(fixture()));
    expect(sections.map((section) => section.label)).toEqual(['Start', 'Agents', 'Score', 'Audio', 'Bridge', 'UI Kit', 'Kernel']);
    expect(sectionFor(sections, '/audio/element/play/audio-player/').label).toBe('Audio');
    expect(sectionFor(sections, '/agent-toolkit/skills/').label).toBe('Agents');
    expect(sectionFor(sections, '/quick-start/').label).toBe('Start');
    expect(sectionFor(sections, '/').label).toBe('Start');
  });

  it('pages through every section in reading order', () => {
    const tree = navigationTree(fixture());
    expect(pager(tree, '/')).toEqual({prev: undefined, next: {type: 'link', label: 'Quick Start', href: '/quick-start/'}});
    expect(pager(tree, '/quick-start').next?.href).toBe('/agent-toolkit/');
    expect(pager(tree, '/agent-toolkit/agents-md/').next?.href).toBe('/score/');
    // Kernel's entry pages close the reading order, the root page first (DEC-174).
    expect(pager(tree, '/kernel/api/').next?.href).toBe('/kernel/api/events/');
    expect(pager(tree, '/kernel/api/react/').next).toBeUndefined();
    expect(pager(tree, '/not-listed/')).toEqual({});
    expect(links(tree).every((entry) => entry.href.startsWith('/') && entry.href.endsWith('/'))).toBe(true);
  });

  it('opens a collapsed group that holds the current page', () => {
    const tree = navigationTree(fixture());
    const score = tree.find((entry): entry is NavGroup => entry.type === 'group' && entry.label === 'Score')!;
    expect(holds(score, '/score/element/play/only/')).toBe(true);
    expect(holds(score, '/audio/')).toBe(false);
  });
});
