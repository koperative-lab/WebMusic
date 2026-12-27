// The pages of a package are grouped once, in `doc/shared/page-groups.ts`
// (DEC-235). The navigation reads that list; this check compares it with the
// pages that exist and with the inventories that readers land on. For Play's
// Headless classes the group is part of the import address too (DEC-232), and
// the pages of stateless functions are divided by the same words (DEC-236).

/** The part of a page under one heading, up to the next heading of its level or above. */
function section(source, marks, label) {
  const lines = source.split('\n');
  const start = lines.findIndex((line) => line.trim() === `${marks} ${label}`);
  if (start < 0) return undefined;
  const next = new RegExp(`^#{1,${marks.length}} `);
  const length = lines.slice(start + 1).findIndex((line) => next.test(line));
  return lines.slice(start + 1, length < 0 ? undefined : start + 1 + length).join('\n');
}

/** The Import section of a page. */
const importSection = (source) => /^## Import\s*$([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(source)?.[1] ?? '';

/**
 * The problems of the groups of one directory of pages. `groups` holds what the
 * catalog lists there: a slug, a label, and rows that are the slug of a page or a
 * `{label, href}` to a section of another page. `pages` are the slugs in
 * `directory`, `inventory` the page at `route` that lists them, under its
 * `## part`, and `words` every label the catalog knows: any other section of the
 * part is the page's own. `headingAt` gives the text of the heading a site link
 * leads to.
 */
export function pageGroupProblems({directory, groups, pages, inventory, inventoryName, route, part, words, headingAt}) {
  const problems = [];
  const listed = groups.flatMap(({label, rows}) => rows.filter((row) => typeof row === 'string').map((slug) => [slug, label]));
  for (const slug of pages) {
    const homes = listed.filter(([name]) => name === slug).length;
    if (homes !== 1) problems.push(`${directory}/${slug} is in ${homes} groups of the catalog; a page has one`);
  }
  for (const [slug] of listed) if (!pages.includes(slug)) problems.push(`${directory}/${slug} is in the catalog but does not exist`);
  for (const {label, href} of groups.flatMap(({rows}) => rows.filter((row) => typeof row !== 'string'))) {
    const heading = headingAt(href);
    if (heading !== label) problems.push(`the row "${label}" leads to ${href}, which is ${heading === undefined ? 'no heading' : `the heading "${heading}"`}`);
  }

  const filled = groups.filter(({rows}) => rows.length);
  for (const {slug, label} of filled) {
    if (headingAt(`${route}#${slug}`) !== label) problems.push(`${inventoryName}: #${slug} is not the anchor of "${label}"`);
  }

  const text = section(inventory, '##', part);
  if (text === undefined) return [...problems, `${inventoryName} has no "## ${part}" section`];
  const headings = [...text.matchAll(/^### (.+?)\s*$/gm)].map((match) => match[1]).filter((label) => words.includes(label));
  const expected = filled.map(({label}) => label);
  if (headings.join() !== expected.join()) {
    problems.push(`${inventoryName}, "${part}": its groups are ${headings.join(', ') || 'none'}; the catalog has ${expected.join(', ') || 'none'}`);
  }
  for (const {label, rows} of filled) {
    const body = section(text, '###', label);
    if (body === undefined) continue;
    // A row may lead to a section of the inventory itself, which then stands in the group.
    const places = rows.map((row) => {
      if (typeof row === 'string') return [row, `${directory}/${row}/`, body.indexOf(`](${directory}/${row}/)`)];
      return [row.label, row.href, body.indexOf(row.href.startsWith(`${route}#`) ? `#### ${row.label}\n` : `](${row.href})`)];
    });
    for (const [, href, at] of places) if (at < 0) problems.push(`${inventoryName}, "${label}": does not list ${href}`);
    const found = places.filter(([, , at]) => at >= 0);
    if (found.some(([, , at], index) => index && at < found[index - 1][2])) {
      problems.push(`${inventoryName}, "${label}": lists its rows in another order than the catalog, ${found.map(([name]) => name).join(', ')}`);
    }
  }
  return problems;
}

/**
 * The problems of the import addresses of one family's Play. `entries` are its
 * published subpaths, `barrel` the source of `/play/headless`, `values` and
 * `types` what each group exports, `inventory` the family's Headless page and
 * `pages` the pages of its Play classes by slug.
 */
export function playAddressProblems({family, groups, entries, barrel, values, types = {}, inventory, pages}) {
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

  for (const {slug, label, rows} of groups) {
    const text = section(inventory, '###', label);
    if (text === undefined) { problems.push(`${family}/headless/index.mdx has no "### ${label}" section for ${address}/${slug}`); continue; }
    if (!text.includes(`\`${address}/${slug}\``)) problems.push(`${family}/headless/index.mdx, "${label}": does not name the import address ${address}/${slug}`);
    for (const name of values[slug] ?? []) {
      if (!text.includes(`\`${name}\``)) problems.push(`${family}/headless/index.mdx, "${label}": does not list ${name}`);
    }
    for (const page of rows) {
      if (pages[page] !== undefined && !importSection(pages[page]).includes(`'${address}/${slug}'`)) {
        problems.push(`${family}/headless/play/${page}.mdx: its Import section does not import from ${address}/${slug}`);
      }
    }
  }
  return problems;
}

/** The tables of an API Reference: the entry each is about, and the names in its first column. */
function referenceTables(reference, entry, entries) {
  const tables = [];
  let part = entry;
  let table;
  for (const line of reference.split('\n')) {
    const named = [...line.matchAll(/`([^`]+)`/g)].map((match) => match[1]).find((name) => entries.includes(name));
    // A "###" heading that names no entry returns to the page's own; one below it stays in its entry.
    if (/^#{3,} /.test(line)) part = named ?? (line.startsWith('### ') ? entry : part);
    if (!line.startsWith('|')) { table = undefined; continue; }
    const cell = line.split(/(?<!\\)\|/)[1];
    if (!table) { tables.push(table = {entry: cell.includes(`\`${named}\``) ? named : part, names: []}); continue; }
    // A tag or an address is no name of an export, and is kept whole for the report.
    for (const [, code] of cell.matchAll(/`([^`]+)`/g)) table.names.push(/^[A-Za-z_$][\w$]*/.exec(code)?.[0] ?? code);
  }
  return tables;
}

/**
 * The problems of the page of one capability's stateless functions. `words` are
 * the function words of the capability in order, `groups` the family's groups
 * with the `links` to the Components and Headless inventories that list them,
 * and `exported` the names by entry: the page's own `entry` and the smaller
 * ones it documents.
 */
export function apiPageProblems({name, source: page, words, groups, entry, exported}) {
  const problems = [];
  // Headings and tables inside an example are not the page's.
  const source = page.replace(/^\s*```[\s\S]*?^\s*```\s*$/gm, '');
  const headings = [...source.matchAll(/^## (.+?)\s*$/gm)].map((match) => match[1]);
  const found = headings.filter((heading) => words.includes(heading));
  if (!found.length) problems.push(`${name}: no section is a function word of its capability`);
  const expected = words.filter((word) => found.includes(word));
  if (found.join() !== expected.join()) problems.push(`${name}: its functions are ${found.join(', ')}; the catalog's order is ${expected.join(', ')}`);
  const between = headings.slice(headings.indexOf(found[0]), headings.lastIndexOf(found.at(-1)) + 1).filter((heading) => !words.includes(heading));
  for (const heading of found.length ? between : []) problems.push(`${name}: "## ${heading}" stands between its functions; put it under one, or before or after them`);
  for (const label of new Set(found)) {
    const text = section(source, '##', label);
    if (!/^### /m.test(text)) problems.push(`${name}, "${label}": has no "###" section`);
    for (const href of groups.find((group) => group.label === label)?.links ?? []) {
      if (!text.includes(`](${href})`)) problems.push(`${name}, "${label}": does not link ${href}`);
    }
  }

  const reference = section(source, '##', 'API Reference');
  if (reference === undefined) return [...problems, `${name} has no "## API Reference"`];
  const tables = referenceTables(reference, entry, Object.keys(exported));
  for (const [address, names] of Object.entries(exported)) {
    const listed = tables.filter((table) => table.entry === address).flatMap((table) => table.names);
    for (const item of new Set(names)) if (!listed.includes(item)) problems.push(`${name}: the API Reference does not name ${item}, which ${address} exports`);
    for (const item of new Set(listed)) if (!names.includes(item)) problems.push(`${name}: the API Reference names ${item} for ${address}, which does not export it`);
  }
  return problems;
}
