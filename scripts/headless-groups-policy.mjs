// Play's Headless classes are grouped by function once, in
// `doc/shared/headless-groups.ts` (DEC-232). The import addresses, the
// aggregate `/play/headless`, the sections of the inventory and the Import
// block of each class's page follow that list; this check compares them.

/** The part of a page under one `### ` heading, up to the next heading of that level or above. */
function section(source, label) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => line.trim() === `### ${label}`);
  if (start < 0) return undefined;
  const length = lines.slice(start + 1).findIndex((line) => /^#{1,3} /.test(line));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n');
}

/** The Import section of a page. */
const importSection = (source) => /^## Import\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(source)?.[1] ?? '';

/**
 * The problems of one family. `entries` are its published subpaths, `barrel`
 * the source of `/play/headless`, `values` and `types` what each group
 * exports, `inventory` the family's Headless page and `pages` the pages of
 * its Play classes by slug.
 */
export function headlessGroupProblems({family, groups, entries, barrel, values, types = {}, inventory, pages}) {
  const problems = [];
  const address = `@webmusic/${family}/play/headless`;
  const slugs = groups.map((group) => group.slug);

  const published = entries.filter((entry) => entry.startsWith('play/headless/')).map((entry) => entry.slice('play/headless/'.length));
  for (const slug of slugs) if (!published.includes(slug)) problems.push(`${address}/${slug} is in the catalog but not in the export map`);
  for (const slug of published) if (!slugs.includes(slug)) problems.push(`${address}/${slug} is published but not in the catalog`);

  const starred = [...barrel.matchAll(/^export \* from '\.\/groups\/([^']+)';/gm)].map((match) => match[1]);
  for (const slug of slugs) if (!starred.includes(slug)) problems.push(`${address} does not export its group ${slug}`);
  for (const slug of starred) if (!slugs.includes(slug)) problems.push(`${address} exports ${slug}, which is not in the catalog`);

  const home = new Map();
  for (const slug of slugs) {
    for (const name of new Set([...(values[slug] ?? []), ...(types[slug] ?? [])])) {
      if (home.has(name)) problems.push(`${name} is in two groups of ${address}: ${home.get(name)} and ${slug}`);
      else home.set(name, slug);
    }
  }

  for (const {slug, label} of groups) {
    const text = section(inventory, label);
    if (text === undefined) { problems.push(`${family}/headless/index.mdx has no "### ${label}" section for ${address}/${slug}`); continue; }
    if (!text.includes(`\`${address}/${slug}\``)) problems.push(`${family}/headless/index.mdx, "${label}": does not name the import address ${address}/${slug}`);
    for (const name of values[slug] ?? []) {
      if (!text.includes(`\`${name}\``)) problems.push(`${family}/headless/index.mdx, "${label}": does not list ${name}`);
    }
  }

  const listed = groups.flatMap((group) => group.pages.map((page) => [page, group.slug]));
  for (const page of Object.keys(pages)) {
    const homes = listed.filter(([name]) => name === page).map(([, slug]) => slug);
    if (homes.length !== 1) problems.push(`${family}/headless/play/${page}.mdx is in ${homes.length} groups of the catalog; a page has one`);
  }
  for (const [page, slug] of listed) {
    if (pages[page] === undefined) problems.push(`${family}/headless/play/${page}.mdx is in the catalog but does not exist`);
    else if (!importSection(pages[page]).includes(`'${address}/${slug}'`)) problems.push(`${family}/headless/play/${page}.mdx: its Import section does not import from ${address}/${slug}`);
  }
  return problems;
}
