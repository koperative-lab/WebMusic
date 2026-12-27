import {globSync, readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {describe, expect, it} from 'vitest';
import {HEADLESS_GROUPS} from '../shared/headless-groups';
import {UI_OBJECT_FAMILIES} from '../shared/ui-presenter-catalog';
import {docId, holds, isCurrent, links, navigationSections, navigationTree, overviewOf, pager, sectionFor, type NavEntry, type NavGroup, type NavPage} from '../src/site/navigation';

const page = (id: string, title: string, sidebar: NavPage['sidebar'] = {}): NavPage => ({id, title, sidebar});

/** One page per listed directory and per Headless class of Play, so every group resolves. */
function fixture(extra: NavPage[] = []): NavPage[] {
  const directories = [
    ...['score', 'audio'].flatMap((family) => ['element', 'headless'].flatMap((form) =>
      ['play', 'analyze', 'view'].map((capability) => `${family}/${form}/${capability}`)))
      .filter((directory) => !directory.endsWith('/headless/play')),
    'bridge/headless',
    'kernel/headless',
  ];
  const playHeadless = (['score', 'audio'] as const).flatMap((family) => HEADLESS_GROUPS[family].flatMap((entry) =>
    entry.pages.map((slug) => page(`${family}/headless/play/${slug}`, slug))));
  return [...directories.map((directory) => page(`${directory}/only`, `${directory} only`)), ...playHeadless, ...extra];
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
    const listed = links(navigationTree(pages)).map((entry) => docId(entry.href.split('#')[0]!.slice(1, -1) || 'index'));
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

  it('divides the Headless classes of Play by function, in the order of the catalog', () => {
    const tree = navigationTree(fixture([]).map((entry) => entry.id === 'score/headless/play/sound' ? {...entry, title: 'Sound'} : entry));
    for (const [family, label] of [['score', 'Score'], ['audio', 'Audio']] as const) {
      const play = [label, 'Headless', 'Play'].reduce<readonly NavEntry[]>((entries, name) =>
        entries.find((entry): entry is NavGroup => entry.type === 'group' && entry.label === name)!.entries, tree);
      expect(play.map((entry) => entry.label)).toEqual(HEADLESS_GROUPS[family].map((entry) => entry.label));
      for (const [index, {slug, label: name, pages}] of HEADLESS_GROUPS[family].entries()) {
        const entry = play[index]!;
        // A group without a page of its own leads to its section of the inventory.
        if (!pages.length) expect(entry).toEqual({type: 'link', label: name, href: `/${family}/headless/#${slug}`});
        else expect(links([entry]).map((page) => page.href)).toEqual(pages.map((page) => `/${family}/headless/play/${page}/`));
      }
    }
    expect(links(tree).find((entry) => entry.href === '/score/headless/play/sound/')?.label).toBe('Sound');
  });

  it('makes the name of a group its Overview, where it has one', () => {
    const tree = navigationTree(sitePages());
    const groups = (entries: readonly NavEntry[]): NavGroup[] => entries.flatMap((entry) => entry.type === 'group' ? [entry, ...groups(entry.entries)] : []);
    const own = groups(tree).flatMap((entry) => overviewOf(entry)?.href ?? []);
    expect(own).toEqual([
      '/agent-toolkit/',
      '/score/', '/score/element/', '/score/headless/',
      '/audio/', '/audio/element/', '/audio/headless/',
      '/bridge/', '/bridge/headless/', '/uikit/', '/kernel/', '/kernel/headless/',
    ]);
    // An Overview is the first of its group, or the list would show it twice over.
    expect(links(tree).filter((entry) => entry.label === 'Overview').map((entry) => entry.href)).toEqual(own);
    expect(overviewOf({entries: [{type: 'link', label: 'Player', href: '/score/element/play/score-player/'}]})).toBeUndefined();
    expect(overviewOf({entries: []})).toBeUndefined();
  });

  it('names an Overview by its group in the previous and next pages', () => {
    const tree = navigationTree(fixture());
    expect(pager(tree, '/score/').next).toEqual({type: 'link', label: 'Components', href: '/score/element/'});
    expect(pager(tree, '/score/element/').prev).toEqual({type: 'link', label: 'Score', href: '/score/'});
  });

  it('marks and pages through whole pages only, never a section of one', () => {
    const tree = navigationTree(fixture());
    expect(isCurrent('/score/headless/#midi', '/score/headless/')).toBe(false);
    expect(isCurrent('/score/headless/', '/score/headless/')).toBe(true);
    expect(pager(tree, '/score/headless/play/rack/').next?.href).toBe('/score/headless/analyze/only/');
    expect(pager(tree, '/score/headless/analyze/only/').prev?.href).toBe('/score/headless/play/rack/');
  });

  it('fails when a listed directory or page does not exist', () => {
    expect(() => navigationTree([])).toThrow(/lists no pages/);
    expect(() => navigationTree(fixture().filter((entry) => entry.id !== 'score/headless/play/rack'))).toThrow('score/headless/play/rack does not exist');
  });

  it('makes one tab per section and finds the section of a route', () => {
    const sections = navigationSections(navigationTree(fixture()));
    expect(sections.map((section) => section.label)).toEqual(['Start', 'Agents', 'Score', 'Audio', 'Bridge', 'UI Kit', 'Kernel']);
    expect(sectionFor(sections, '/audio/element/play/audio-player/').label).toBe('Audio');
    expect(sectionFor(sections, '/agent-toolkit/skills/').label).toBe('Agents');
    expect(sectionFor(sections, '/quick-start/').label).toBe('Start');
    // The page that finds a class by task is a start page, not a family's Headless inventory.
    expect(sectionFor(sections, '/headless/').label).toBe('Start');
    expect(sectionFor(sections, '/').label).toBe('Start');
  });

  it('pages through every section in reading order', () => {
    const tree = navigationTree(fixture());
    expect(pager(tree, '/')).toEqual({prev: undefined, next: {type: 'link', label: 'Quick Start', href: '/quick-start/'}});
    expect(pager(tree, '/quick-start').next?.href).toBe('/architecture/');
    expect(pager(tree, '/architecture/').next?.href).toBe('/headless/');
    expect(pager(tree, '/headless/').next?.href).toBe('/optional-libraries/');
    expect(pager(tree, '/optional-libraries/').next?.href).toBe('/agent-toolkit/');
    expect(pager(tree, '/agent-toolkit/agents-md/').next?.href).toBe('/score/');
    // Kernel's entry pages close the reading order, the root page first (DEC-174).
    expect(pager(tree, '/kernel/api/').next?.href).toBe('/kernel/api/events/');
    expect(pager(tree, '/kernel/api/react/').next).toBeUndefined();
    expect(pager(tree, '/not-listed/')).toEqual({});
    expect(links(tree).every((entry) => /^\/(?:[^#]*\/)?(?:#[^#/]+)?$/.test(entry.href))).toBe(true);
  });

  it('opens a collapsed group that holds the current page', () => {
    const tree = navigationTree(fixture());
    const score = tree.find((entry): entry is NavGroup => entry.type === 'group' && entry.label === 'Score')!;
    expect(holds(score, '/score/element/play/only/')).toBe(true);
    expect(holds(score, '/audio/')).toBe(false);
  });
});
