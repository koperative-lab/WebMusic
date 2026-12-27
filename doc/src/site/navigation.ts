import {CAPABILITIES, FUNCTION_GROUPS, KERNEL_CONCERNS, type Family, type GroupRow} from '../../shared/page-groups';
import {UI_OBJECT_FAMILIES, uiObjectFamilyHref} from '../../shared/ui-presenter-catalog';

/**
 * The site's navigation, owned here rather than by a theme. The top bar shows
 * one tab per section; the list of all pages shows every section's tree.
 *
 * Every section has the same parts in the same order, and leaves out what it
 * does not have (DEC-235): Guides, Components, Headless, Objects, API. A part
 * lists its pages, or groups that open and close: the capabilities of a
 * family, or the concerns of Kernel. Inside a capability the pages stand under
 * a heading for each function. `doc/shared/page-groups.ts` owns those groups
 * and their order.
 *
 * A group that starts with its Overview is that page: its name is the link,
 * and the Overview has no line of its own (`overviewOf`). Every page of the
 * site is in the tree (test/navigation.test.ts), which the breadcrumbs and the
 * pager read.
 */

/**
 * A page's id is its route without slashes at either end: `score/index.mdx`
 * is `score`, and the site root is `index`.
 */
export const docId = (entry: string): string => {
  const route = entry.replace(/\.mdx?$/, '').replace(/(?:^|\/)index$/, '').toLowerCase();
  return route || 'index';
};

export interface NavPage {
  /** Route without slashes at either end; the root page is `index`. */
  id: string;
  title: string;
}

export interface NavLink {
  type: 'link';
  label: string;
  /** Site route with a trailing slash, before the deployment base is added. */
  href: string;
}

export interface NavGroup {
  type: 'group';
  label: string;
  entries: readonly NavEntry[];
  /** Section of the part's own page that lists a capability or a concern. */
  anchor?: string;
  /** Starts closed unless it holds the current page. */
  collapsed?: boolean;
  /** A heading over its pages, which does not close. */
  heading?: boolean;
}

export type NavEntry = NavLink | NavGroup;

export interface NavSection {
  /** First path segment the section owns (`''` for the start pages). */
  slug: string;
  label: string;
  /** Where the section's tab points. */
  href: string;
  entries: readonly NavEntry[];
}

type Spec =
  | {link: string; label: string}
  | {page: string}
  | {group: string; items: readonly Spec[]} & Pick<NavGroup, 'anchor' | 'collapsed' | 'heading'>;

const link = (label: string, href: string): Spec => ({link: href, label});
const page = (id: string): Spec => ({page: id});
/** A section, or one of its parts. */
const group = (label: string, items: readonly Spec[]): Spec => ({group: label, items});
/** A capability or a concern: it opens and closes inside its part. */
const branch = (label: string, anchor: string, items: readonly Spec[]): Spec => ({group: label, anchor, items, collapsed: true});
/** A function: a heading over the pages of a capability. */
const heading = (label: string, items: readonly Spec[]): Spec => ({group: label, items, heading: true});

/** A page by its slug, or the section of another page that explains a class without one. */
const row = (directory: string) => (entry: GroupRow): Spec =>
  typeof entry === 'string' ? page(`${directory}/${entry}`) : link(entry.label, entry.href);

/** Play, Analyze and View of one form, each by function. */
const capabilities = (family: Family, form: 'element' | 'headless'): readonly Spec[] => CAPABILITIES.map(({slug, label}) =>
  branch(label, slug, FUNCTION_GROUPS[family][slug]
    .filter((entry) => entry[form].length)
    .map((entry) => heading(entry.label, entry[form].map(row(`${family}/${form}/${slug}`))))));

/** The entries of a package by their import address; '' is the root. */
const entryLinks = (name: string, entries: readonly string[]): readonly Spec[] =>
  entries.map((entry) => link(`@webmusic/${name}${entry && `/${entry}`}`, `/${name}/api/${entry && `${entry}/`}`));

const domain = (family: Family, label: string, entries: readonly string[]): Spec => group(label, [
  link('Overview', `/${family}/`),
  group('Components', [link('Overview', `/${family}/element/`), ...capabilities(family, 'element')]),
  group('Headless', [link('Overview', `/${family}/headless/`), ...capabilities(family, 'headless')]),
  group('API', entryLinks(family, entries)),
]);

/** The published hierarchy. Top-level links are the start section; top-level groups are sections. */
export const SITE_NAVIGATION: readonly Spec[] = [
  link('Introduction', '/'),
  link('Quick Start', '/quick-start/'),
  link('Architecture', '/architecture/'),
  link('Find by task', '/headless/'),
  link('Optional libraries', '/optional-libraries/'),
  group('Agent Toolkit', [
    link('Overview', '/agent-toolkit/'),
    group('Guides', [
      link('llms.txt', '/agent-toolkit/llms-txt/'),
      link('Skills', '/agent-toolkit/skills/'),
      link('AGENTS.md', '/agent-toolkit/agents-md/'),
    ]),
  ]),
  domain('score', 'Score', ['', 'io', 'play', 'analyze', 'view', 'react']),
  domain('audio', 'Audio', ['', 'io', 'play', 'analyze', 'view', 'react']),
  group('Bridge', [
    link('Overview', '/bridge/'),
    group('Guides', [page('bridge/composition'), page('bridge/modular-composition'), page('bridge/components')]),
    group('Headless', [
      link('Overview', '/bridge/headless/'),
      page('bridge/headless/score-audio-session'),
      link('The arrangement', '/bridge/api/#the-arrangement'),
    ]),
    // One reference page per entry (DEC-174).
    group('API', entryLinks('bridge', ['', 'component', 'component/element', 'app', 'component/global'])),
  ]),
  group('UI Kit', [
    link('Overview', '/uikit/'),
    group('Guides', [link('Theming', '/uikit/theming/'), link('Styling and skins', '/uikit/styling/')]),
    // The object families come from the catalog, so labels and order stay one list (DEC-110).
    group('Objects', UI_OBJECT_FAMILIES.map((family) => link(family.label, uiObjectFamilyHref(family)))),
    group('API', [link('@webmusic/ui', '/uikit/api/')]),
  ]),
  group('Kernel', [
    link('Overview', '/kernel/'),
    group('Guides', [page('kernel/blocks'), page('kernel/processors')]),
    group('Headless', [
      link('Overview', '/kernel/headless/'),
      ...KERNEL_CONCERNS.filter(({headless}) => headless.length).map(({label, slug, headless}) =>
        branch(label, slug, headless.map(row('kernel/headless')))),
    ]),
    // The package map, then one reference page per entry (DEC-174).
    group('API', [
      ...entryLinks('kernel', ['']),
      ...KERNEL_CONCERNS.map(({label, slug, api}) => branch(label, slug, entryLinks('kernel', api))),
    ]),
  ]),
];

/** Short top-bar names; the group label stays the breadcrumb and heading. */
const TAB_LABELS: Record<string, string> = {'Agent Toolkit': 'Agents'};

const route = (id: string): string => id === 'index' ? '/' : `/${id}/`;

function resolve(specs: readonly Spec[], pages: readonly NavPage[]): NavEntry[] {
  return specs.map((spec): NavEntry => {
    if ('link' in spec) return {type: 'link', label: spec.label, href: spec.link};
    if ('page' in spec) {
      const found = pages.find((entry) => entry.id === spec.page);
      if (!found) throw new Error(`Navigation page ${spec.page} does not exist.`);
      return {type: 'link', label: found.title, href: route(found.id)};
    }
    const {group: label, items, ...rest} = spec;
    return {type: 'group', label, entries: resolve(items, pages), ...rest};
  });
}

/** The full tree. */
export function navigationTree(pages: readonly NavPage[]): NavEntry[] {
  return resolve(SITE_NAVIGATION, pages);
}

/** One section per top-level group, after the start section of top-level links. */
export function navigationSections(tree: readonly NavEntry[]): NavSection[] {
  const start = tree.filter((entry): entry is NavLink => entry.type === 'link');
  const sections: NavSection[] = [{slug: '', label: 'Start', href: '/', entries: start}];
  for (const entry of tree) {
    if (entry.type !== 'group') continue;
    const first = links(entry.entries)[0];
    if (!first) continue;
    sections.push({slug: first.href.split('/')[1] ?? '', label: TAB_LABELS[entry.label] ?? entry.label, href: first.href, entries: entry.entries});
  }
  return sections;
}

/** Every link in reading order. */
export function links(entries: readonly NavEntry[]): NavLink[] {
  return entries.flatMap((entry) => entry.type === 'link' ? [entry] : links(entry.entries));
}

/** The page a group's own name leads to: the Overview it starts with. */
export function overviewOf(group: Pick<NavGroup, 'entries'>): NavLink | undefined {
  const first = group.entries[0];
  return first?.type === 'link' && first.label === 'Overview' ? first : undefined;
}

/** Every link in reading order, an Overview by the name of its group. */
function namedLinks(entries: readonly NavEntry[]): NavLink[] {
  return entries.flatMap((entry): NavLink[] => {
    if (entry.type === 'link') return [entry];
    const own = overviewOf(entry);
    return own ? [{...own, label: entry.label}, ...namedLinks(entry.entries.slice(1))] : namedLinks(entry.entries);
  });
}

const normalize = (path: string): string => `/${path.split(/[?#]/, 1)[0]!.replace(/^\/+|\/+$/g, '')}`;

/** The section a route belongs to: its first path segment, or start. */
export function sectionFor(sections: readonly NavSection[], path: string): NavSection {
  const segment = normalize(path).split('/')[1] ?? '';
  return sections.find((section) => section.slug && section.slug === segment) ?? sections[0]!;
}

/** True when the link names the route, trailing slashes aside. A link to a section of a page never is the page. */
export const isCurrent = (href: string, path: string): boolean => !href.includes('#') && normalize(href) === normalize(path);

/** True when a group holds the current route. */
export const holds = (entry: NavEntry, path: string): boolean => entry.type === 'link'
  ? isCurrent(entry.href, path)
  : entry.entries.some((child) => holds(child, path));

/** The neighbours of a route in reading order across every section. */
export function pager(tree: readonly NavEntry[], path: string): {prev?: NavLink; next?: NavLink} {
  const order = namedLinks(tree).filter((entry) => !entry.href.includes('#'));
  const index = order.findIndex((entry) => isCurrent(entry.href, path));
  if (index < 0) return {};
  return {prev: order[index - 1], next: order[index + 1]};
}
