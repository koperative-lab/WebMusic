import {describe, expect, it} from 'vitest';
import {CAPABILITIES, FUNCTION_GROUPS, KERNEL_CONCERNS, type GroupRow} from '../shared/page-groups';
import {UI_OBJECT_FAMILIES} from '../shared/ui-presenter-catalog';
import {docId, holds, isCurrent, links, navigationSections, navigationTree, overviewOf, pager, sectionFor, type NavEntry, type NavGroup} from '../src/site/navigation';
import {sitePages} from './site-pages';

const pages = sitePages();
const tree = navigationTree(pages);
const isGroup = (entry: NavEntry): entry is NavGroup => entry.type === 'group';

/** The group at the end of a way of labels from the top. */
function at(...way: string[]): NavGroup {
  return way.reduce<NavGroup>((parent, label) => {
    const found = parent.entries.filter(isGroup).find((entry) => entry.label === label);
    if (!found) throw new Error(`${parent.label} has no ${label}`);
    return found;
  }, {type: 'group', label: 'the site', entries: tree});
}
const labels = (group: NavGroup): string[] => group.entries.map((entry) => entry.label);
const every = (entries: readonly NavEntry[]): NavGroup[] => entries.flatMap((entry) => isGroup(entry) ? [entry, ...every(entry.entries)] : []);

describe('documentation navigation', () => {
  it('lists every page of the site once, and no route without one', () => {
    const whole = links(tree).filter((entry) => !entry.href.includes('#')).map((entry) => docId(entry.href.slice(1, -1) || 'index'));
    expect([...whole].sort()).toEqual(pages.map((entry) => entry.id).sort());
    // A row for a section leads into a page that has its own row elsewhere.
    for (const entry of links(tree).filter(({href}) => href.includes('#'))) expect(whole).toContain(docId(entry.href.split('#')[0]!.slice(1, -1)));
  });

  it('derives page ids from content paths', () => {
    expect(docId('index.mdx')).toBe('index');
    expect(docId('score/index.mdx')).toBe('score');
    expect(docId('score/element/play/score-player.mdx')).toBe('score/element/play/score-player');
  });

  it('gives every section the same parts in the same order, and leaves out what it does not have', () => {
    const order = ['Guides', 'Components', 'Headless', 'Objects', 'API'];
    const parts = Object.fromEntries(tree.filter(isGroup).map((section) => [section.label, labels(section)]));
    expect(parts).toEqual({
      'Agent Toolkit': ['Overview', 'Guides'],
      Score: ['Overview', 'Components', 'Headless', 'API'],
      Audio: ['Overview', 'Components', 'Headless', 'API'],
      Bridge: ['Overview', 'Guides', 'Headless', 'API'],
      'UI Kit': ['Overview', 'Guides', 'Objects', 'API'],
      Kernel: ['Overview', 'Guides', 'Headless', 'API'],
    });
    for (const [overview, ...own] of Object.values(parts)) {
      expect(overview).toBe('Overview');
      expect(own).toEqual(order.filter((part) => own.includes(part)));
    }
  });

  it('opens the parts, closes what they divide into, and puts functions as headings', () => {
    for (const section of tree.filter(isGroup)) {
      for (const part of section.entries.filter(isGroup)) {
        expect([part.label, part.collapsed, part.heading]).toEqual([part.label, undefined, undefined]);
        for (const branch of part.entries.filter(isGroup)) {
          expect([branch.label, branch.collapsed, branch.heading, Boolean(branch.anchor)]).toEqual([branch.label, true, undefined, true]);
          for (const heading of branch.entries.filter(isGroup)) {
            expect([heading.label, heading.collapsed, heading.heading]).toEqual([heading.label, undefined, true]);
            // Nothing is deeper than a page under the heading of a function.
            expect(heading.entries.every((entry) => entry.type === 'link')).toBe(true);
          }
        }
      }
    }
    expect(every(tree).filter((entry) => !entry.entries.length)).toEqual([]);
  });

  it.each([['score', 'Score'], ['audio', 'Audio']] as const)('divides Play, Analyze and View of %s by function, in Components and in Headless', (family, label) => {
    for (const [form, part] of [['element', 'Components'], ['headless', 'Headless']] as const) {
      expect(labels(at(label, part))).toEqual(['Overview', 'Play', 'Analyze', 'View']);
      for (const {slug, label: capability} of CAPABILITIES) {
        const groups = FUNCTION_GROUPS[family][slug].filter((entry) => entry[form].length);
        const shown = at(label, part, capability);
        expect(shown.entries.every(isGroup)).toBe(true);
        expect(labels(shown)).toEqual(groups.map((entry) => entry.label));
        const href = (row: GroupRow): string => typeof row === 'string' ? `/${family}/${form}/${slug}/${row}/` : row.href;
        for (const group of groups) expect(links([at(label, part, capability, group.label)]).map((entry) => entry.href)).toEqual(group[form].map(href));
      }
    }
  });

  it('uses one word for one function in both families and both forms', () => {
    const words = new Map<string, string>();
    for (const family of Object.values(FUNCTION_GROUPS)) {
      for (const [capability, groups] of Object.entries(family)) {
        for (const {slug, label} of groups) {
          expect(words.get(slug) ?? `${capability} ${label}`).toBe(`${capability} ${label}`);
          words.set(slug, `${capability} ${label}`);
        }
      }
    }
    expect(at('Score', 'Components', 'View').entries.map((entry) => entry.label)).toEqual(at('Audio', 'Components', 'View').entries.map((entry) => entry.label));
    expect(at('Score', 'Headless', 'View').entries.map((entry) => entry.label)).toEqual(at('Audio', 'Headless', 'View').entries.map((entry) => entry.label));
  });

  it('divides the classes and the entries of Kernel by the same concerns', () => {
    expect(labels(at('Kernel', 'Headless'))).toEqual(['Overview', ...KERNEL_CONCERNS.filter(({headless}) => headless.length).map(({label}) => label)]);
    expect(labels(at('Kernel', 'API'))).toEqual(['@webmusic/kernel', ...KERNEL_CONCERNS.map(({label}) => label)]);
    expect(labels(at('Kernel', 'API', 'Effects and meters'))).toEqual(['@webmusic/kernel/effect', '@webmusic/kernel/meter']);
    expect(labels(at('Kernel', 'Headless', 'Effects and meters'))).toEqual(['InsertChain', 'AnalyserMeter']);
    expect(labels(at('Kernel', 'Headless', 'Building blocks'))).toEqual(['Sources', 'Signals', 'Filters', 'Envelopes', 'Dynamics', 'Channels']);
  });

  it('lists the UI Kit object families from the catalog, one page each', () => {
    expect(labels(at('UI Kit', 'Objects'))).toEqual(UI_OBJECT_FAMILIES.map((family) => family.label));
    expect(links([at('UI Kit', 'Objects')]).map((entry) => entry.href)).toContain('/uikit/values/');
  });

  it('names a page by its title', () => {
    expect(links(tree).find((entry) => entry.href === '/score/headless/play/sound/')?.label).toBe('Sound');
    expect(links(tree).find((entry) => entry.href === '/score/element/play/score-player/')?.label).toBe('<score-player>');
  });

  it('makes the name of a group its Overview, where it has one', () => {
    const own = every(tree).flatMap((entry) => overviewOf(entry)?.href ?? []);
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
    expect(pager(tree, '/score/').next).toEqual({type: 'link', label: 'Components', href: '/score/element/'});
    expect(pager(tree, '/score/element/').prev).toEqual({type: 'link', label: 'Score', href: '/score/'});
  });

  it('marks and pages through whole pages only, never a section of one', () => {
    expect(isCurrent('/score/headless/#midi', '/score/headless/')).toBe(false);
    expect(isCurrent('/score/headless/', '/score/headless/')).toBe(true);
    // Modulation, MIDI and Recorder stand between them in the list, and are sections of other pages.
    expect(pager(tree, '/score/headless/play/rack/').next?.href).toBe('/score/headless/analyze/analysis-session/');
    expect(pager(tree, '/score/headless/analyze/analysis-session/').prev?.href).toBe('/score/headless/play/rack/');
  });

  it('fails when a listed page does not exist', () => {
    expect(() => navigationTree(pages.filter((entry) => entry.id !== 'score/headless/play/rack'))).toThrow('score/headless/play/rack does not exist');
  });

  it('makes one tab per section and finds the section of a route', () => {
    const sections = navigationSections(tree);
    expect(sections.map((section) => section.label)).toEqual(['Start', 'Agents', 'Score', 'Audio', 'Bridge', 'UI Kit', 'Kernel']);
    expect(sectionFor(sections, '/audio/element/play/audio-player/').label).toBe('Audio');
    expect(sectionFor(sections, '/agent-toolkit/skills/').label).toBe('Agents');
    expect(sectionFor(sections, '/quick-start/').label).toBe('Start');
    // The page that finds a class by task is a start page, not a family's Headless inventory.
    expect(sectionFor(sections, '/headless/').label).toBe('Start');
    expect(sectionFor(sections, '/').label).toBe('Start');
  });

  it('pages through every section in reading order', () => {
    expect(pager(tree, '/')).toEqual({prev: undefined, next: {type: 'link', label: 'Quick Start', href: '/quick-start/'}});
    expect(pager(tree, '/quick-start').next?.href).toBe('/architecture/');
    expect(pager(tree, '/architecture/').next?.href).toBe('/headless/');
    expect(pager(tree, '/headless/').next?.href).toBe('/optional-libraries/');
    expect(pager(tree, '/optional-libraries/').next?.href).toBe('/agent-toolkit/');
    expect(pager(tree, '/agent-toolkit/agents-md/').next?.href).toBe('/score/');
    // Kernel's entry pages close the reading order, the root page first (DEC-174).
    expect(pager(tree, '/kernel/api/').next?.href).toBe('/kernel/api/transport/');
    expect(pager(tree, '/kernel/api/react/').next).toBeUndefined();
    expect(pager(tree, '/not-listed/')).toEqual({});
    expect(links(tree).every((entry) => /^\/(?:[^#]*\/)?(?:#[^#/]+)?$/.test(entry.href))).toBe(true);
  });

  it('opens a collapsed group that holds the current page', () => {
    expect(holds(at('Score'), '/score/element/play/score-player/')).toBe(true);
    expect(holds(at('Score', 'Components', 'Play'), '/score/element/play/score-player/')).toBe(true);
    expect(holds(at('Score', 'Headless', 'Play'), '/score/element/play/score-player/')).toBe(false);
    // A row for a section of this page does not open the group it stands in.
    expect(holds(at('Audio', 'Headless', 'Play'), '/audio/api/play/')).toBe(false);
    expect(holds(at('Score'), '/audio/')).toBe(false);
  });
});
