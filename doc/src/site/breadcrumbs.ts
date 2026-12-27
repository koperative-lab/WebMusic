import {isCurrent, links, overviewOf, type NavEntry, type NavGroup, type NavLink} from './navigation';

export interface Breadcrumb {
  label: string;
  /** Only ancestors are links; the final item names the current page. */
  href?: string;
}

export interface BreadcrumbOptions {
  pathname: string;
  base: string;
  title: string;
  /** The site's navigation, whose links leave out the deployment base. */
  tree?: readonly NavEntry[];
}

/** The groups that hold a page, from the section inwards. */
function trailOf(entries: readonly NavEntry[], path: string): readonly NavGroup[] | undefined {
  for (const entry of entries) {
    if (entry.type === 'link') {
      if (isCurrent(entry.href, path)) return [];
    } else {
      const inner = trailOf(entry.entries, path);
      if (inner) return [entry, ...inner];
    }
  }
  return undefined;
}

/** The page of a section or a part. API has no Overview: the page of its root entry maps the others. */
const pageOf = (group: NavGroup): NavLink | undefined =>
  overviewOf(group) ?? (group.label === 'API' ? links(group.entries)[0] : undefined);

/**
 * The way to a page through the navigation: its section, the part, then the
 * capability or the concern, which is a section of the part's page. A part
 * without a page (Guides, Objects) and the heading of a function are no step.
 */
export function getBreadcrumbs({pathname, base, title, tree = []}: BreadcrumbOptions): Breadcrumb[] {
  const prefix = base.replace(/\/+$/, '');
  const route = pathname.split(/[?#]/, 1)[0]!;
  const path = (prefix && (route === prefix || route.startsWith(`${prefix}/`)) ? route.slice(prefix.length) : route).replace(/\/*$/, '/');
  if (path === '/' || path === '/introduction/') return [{label: 'WebMusic'}];

  const crumbs: Breadcrumb[] = [{label: 'WebMusic', href: `${prefix}/`}];
  let part: string | undefined;
  for (const group of trailOf(tree, path) ?? []) {
    if (group.heading) continue;
    if (!group.anchor) part = pageOf(group)?.href;
    if (!part) continue;
    if (isCurrent(part, path)) return [...crumbs, {label: group.label}];
    crumbs.push({label: group.label, href: `${prefix}${part}${group.anchor ? `#${group.anchor}` : ''}`});
  }
  return [...crumbs, {label: title}];
}
