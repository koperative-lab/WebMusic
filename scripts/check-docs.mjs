#!/usr/bin/env node
// ============================================================================
// Source-based documentation gates. .agents/docs/DOCS-CONVENTIONS.md describes their
// exact coverage; templates also contain manual acceptance requirements.
//
//   1. params catalog  ==  each element's `static observedAttributes`
//   2. catalog integrity — every tag has a page, an entry and a live href
//   3. one Component page shape and type switch, shared Score Headless leaf/demo shape and exports
//   4. live demo integration — every rendered demo uses LiveDemoCanvas
//   5. plan rules — both family form inventories exist and carry no demos,
//      UI Kit labels mirror the catalog, root API entry coverage
//   6. supported internal-link and anchor forms resolve, and so does every redirect
//   7. page groups — one list groups the pages, the inventories and Play's addresses
//
// Runs on source, not on `dist/`, so it is cheap enough for `npm run check`.
// TypeScript catalogs are loaded through Node's type stripping: every catalog
// file's own imports are `import type`, so they have no runtime graph to
// resolve. Keep it that way and this script needs no bundler.
// ============================================================================

import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync, readdirSync, statSync} from 'node:fs';
import {join, relative, dirname} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {headlessDocProblems} from './headless-docs-policy.mjs';
import {apiPageProblems, pageGroupProblems, playAddressProblems} from './page-groups-policy.mjs';
import {elementDocProblems, headlessShapeProblems} from './element-docs-policy.mjs';
import {redirectProblems} from './redirects-policy.mjs';
import {capabilityAliases, packageDirectories, requiredFeatureLayers} from './package-policy.mjs';
import {declaredAgentContextPaths} from '../doc/scripts/agent-context.mjs';
import {audioBridgeContext} from '../doc/scripts/agent-context-audio-bridge.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = 'doc/src/content/docs';
const failures = [];
const notes = [];

const fail = (check, message) => failures.push({check, message});
const abs = (path) => join(ROOT, path);
const read = (path) => readFileSync(abs(path), 'utf8');
const load = (path) => import(pathToFileURL(abs(path)).href);

function walk(dir, out = []) {
  for (const name of readdirSync(abs(dir))) {
    const path = `${dir}/${name}`;
    if (statSync(abs(path)).isDirectory()) walk(path, out);
    else if (name.endsWith('.mdx') || name.endsWith('.md')) out.push(path);
  }
  return out;
}

// ---------------------------------------------------------------------------
// 1. The parameter catalog must equal `static observedAttributes`, in order.
// ---------------------------------------------------------------------------

/**
 * Attribute names out of a `const NAME … = [ … ]` spread source. Two shapes
 * occur: a flat `['a', 'b']` list, and a `[['attr', 'key'], …]` option table
 * whose first tuple slot is the attribute. The type annotation may itself
 * contain brackets (`readonly string[]`), so the array is found by balancing
 * from the assignment rather than by the first `[`.
 */
function resolveList(source, name) {
  const start = source.indexOf(`const ${name}`);
  if (start < 0) return null;
  const assign = source.indexOf('=', start);
  const open = source.indexOf('[', assign);
  if (assign < 0 || open < 0) return null;
  let depth = 0;
  let close = -1;
  for (let i = open; i < source.length; i++) {
    if (source[i] === '[') depth++;
    else if (source[i] === ']' && --depth === 0) {
      close = i;
      break;
    }
  }
  if (close < 0) return null;
  const body = source.slice(open + 1, close);
  const pairs = [...body.matchAll(/\[\s*'([a-z0-9-]+)'/g)].map((m) => m[1]);
  if (pairs.length) return pairs;
  return [...body.matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);
}

/** Each workspace package's name, mapped to its source directory. */
const workspaceSources = new Map(packageDirectories.map((directory) => [
  JSON.parse(read(`${directory}/package.json`)).name,
  `${directory}/src`,
]));

/** The source module behind a relative path or a workspace package entry such as `@webmusic/kernel/effect`. */
function moduleSource(file, specifier) {
  let base;
  if (specifier.startsWith('.')) base = join(dirname(file), specifier);
  else {
    const entry = /^(@webmusic\/[^/]+)(?:\/(.+))?$/.exec(specifier);
    const root = entry && workspaceSources.get(entry[1]);
    if (!root) return null;
    base = join(root, entry[2] ?? 'index');
  }
  return [`${base}.ts`, join(base, 'index.ts')].find((candidate) => existsSync(abs(candidate))) ?? null;
}

/** A list constant in a module, or in a module it re-exports by `export *` or by name. */
function resolveModuleList(file, name, seen = new Set()) {
  if (seen.has(file)) return null;
  seen.add(file);
  const source = read(file);
  const own = resolveList(source, name);
  if (own) return own;
  for (const match of source.matchAll(/export\s*(?:\*|\{([^}]*)\})\s*from\s*['"]([^'"]+)['"]/g)) {
    if (match[1] !== undefined && !match[1].split(',').some((part) => part.trim() === name)) continue;
    const target = moduleSource(file, match[2]);
    const found = target && resolveModuleList(target, name, seen);
    if (found) return found;
  }
  return null;
}

/**
 * A list constant imported by name, from a relative module such as a shared
 * base class or from a workspace package's entry, such as Kernel's effect
 * attributes that both families' effect declarations observe (DEC-158).
 */
function resolveImportedList(source, file, name) {
  for (const match of source.matchAll(/import\s*\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)) {
    if (!match[1].split(',').some((part) => part.trim() === name)) continue;
    const target = moduleSource(file, match[2]);
    return target ? resolveModuleList(target, name) : null;
  }
  return null;
}

/**
 * The element's observed attributes, with every `...spread` resolved. An
 * element with no getter observes nothing — `<score-rack-control>` is driven only by
 * `.rack` — which is an empty list, not a failure.
 */
function observedAttributes(source, file, seen = new Set()) {
  const body = /static get observedAttributes\(\)[^{]*\{\s*return\s*\[([\s\S]*?)\];/.exec(source);
  if (!body) {
    if (/static get observedAttributes/.test(source)) return null;
    const adapter = /export\s*\{[^}]*\}\s*from\s*['"](\.[^'"]+)['"]/.exec(source);
    if (adapter && !seen.has(file)) {
      const target = join(dirname(file), `${adapter[1]}.ts`);
      if (existsSync(abs(target))) {
        seen.add(file);
        return observedAttributes(read(target), target, seen);
      }
    }
    return [];
  }
  const names = [];
  for (const line of body[1].split(',')) {
    const literal = /['"]([a-z][a-z0-9-]*)['"]/.exec(line);
    if (literal) {
      names.push(literal[1]);
      continue;
    }
    const spread = /\.\.\.([A-Z_][A-Z0-9_]*)/.exec(line);
    if (!spread) continue;
    const resolved = resolveList(source, spread[1]) ?? resolveImportedList(source, file, spread[1]);
    if (!resolved) {
      fail('params', `${file}: cannot resolve spread \`...${spread[1]}\` in observedAttributes`);
      continue;
    }
    names.push(...resolved);
  }
  return names;
}

function elementSources() {
  const byTag = {};
  for (const family of ['score', 'audio']) {
    for (const [capability, layers] of Object.entries(requiredFeatureLayers[`@webmusic/${family}`] ?? {})) {
      if (!layers.element) continue;
      const dir = `packages/${family}/src/${capability}/element`;
      for (const name of readdirSync(abs(dir))) {
        if (!name.endsWith('.ts')) continue;
        if (['index.ts', 'auto.ts', 'global.ts', 'base.ts'].includes(name)) continue;
        // A reviewed alias re-exports an Element another capability owns (DEC-167).
        if (capabilityAliases[`@webmusic/${family}`]?.[`${capability}/element/${name}`]) continue;
        byTag[name.replace(/\.ts$/, '')] = {path: `${dir}/${name}`, family, capability};
      }
    }
  }
  return byTag;
}

async function checkParams(sources) {
  const groups = ['score', 'audio'].flatMap((family) => Object.entries(requiredFeatureLayers[`@webmusic/${family}`] ?? {})
    .filter(([, layers]) => layers.element).map(([capability]) => `${family}-${capability}`));
  const catalog = {};
  for (const group of groups) {
    const module = await load(`doc/src/lib/params/${group}.ts`);
    Object.assign(catalog, Object.values(module)[0]);
  }

  for (const [tag, spec] of Object.entries(catalog)) {
    const source = sources[tag];
    if (!source) {
      fail('params', `catalog documents <${tag}>, which has no element source`);
      continue;
    }
    const truth = observedAttributes(read(source.path), source.path);
    if (!truth) {
      fail('params', `${source.path}: no \`static get observedAttributes()\` found`);
      continue;
    }
    const got = spec.params.map((p) => p.name);
    const missing = truth.filter((name) => !got.includes(name));
    const extra = got.filter((name) => !truth.includes(name));
    if (missing.length) fail('params', `<${tag}>: catalog is missing ${missing.join(', ')}`);
    if (extra.length) fail('params', `<${tag}>: catalog invents ${extra.join(', ')}`);
    if (!missing.length && !extra.length && got.join() !== truth.join()) {
      fail('params', `<${tag}>: catalog order differs from observedAttributes (${truth.join(', ')})`);
    }
  }

  for (const tag of Object.keys(sources)) {
    if (!catalog[tag]) fail('params', `<${tag}> has an element source but no catalog entry`);
  }
  return catalog;
}

// ---------------------------------------------------------------------------
// 2. Catalog integrity — hrefs land on pages, consumer tags are real.
// ---------------------------------------------------------------------------

async function checkCatalogs(pages, paramsCatalog) {
  const {UI_COMPOSITION_CATALOG} = await load('doc/shared/ui-catalog.ts');
  const {UI_PRESENTER_CATALOG, UI_OBJECT_FAMILIES} = await load('doc/shared/ui-presenter-catalog.ts');

  const tags = new Set(UI_COMPOSITION_CATALOG.map((entry) => entry.tag));
  for (const entry of UI_COMPOSITION_CATALOG) {
    const [pageHref, fragment] = entry.href.split('#');
    const page = pages.get(pageHref);
    if (!page) fail('catalog', `ui-catalog <${entry.tag}> href ${entry.href} is not a page`);
    else if (fragment && !page.headings.has(fragment)) {
      fail('catalog', `ui-catalog <${entry.tag}> href ${entry.href} has no matching heading`);
    }
    if (!paramsCatalog[entry.tag]) fail('catalog', `ui-catalog <${entry.tag}> has no parameter catalog entry`);
  }
  for (const tag of Object.keys(paramsCatalog)) {
    if (!tags.has(tag)) fail('catalog', `<${tag}> is in the parameter catalog but not in ui-catalog`);
  }

  // DEC-110: a family is one page; an entry has no page of its own.
  for (const family of UI_OBJECT_FAMILIES) {
    const href = `/uikit/${family.slug}/`;
    if (!pages.has(href)) fail('catalog', `UI object family ${family.slug} has no page at ${href}`);
  }
  for (const entry of UI_PRESENTER_CATALOG) {
    for (const tag of entry.consumerTags) {
      if (!tags.has(tag)) fail('catalog', `presenter ${entry.presenter}: consumer <${tag}> is not a catalog tag`);
    }
  }
}

// ---------------------------------------------------------------------------
// 3. Element page shape.
// ---------------------------------------------------------------------------

function frontmatter(source) {
  const match = /^---\n([\s\S]*?)\n---/.exec(source);
  if (!match) return {};
  const data = {};
  for (const line of match[1].split('\n')) {
    const kv = /^([a-z]+):\s*(.+)$/.exec(line);
    if (kv) data[kv[1]] = kv[2].trim();
  }
  return data;
}

function checkElementPages(files, paramsCatalog) {
  for (const file of files) {
    const match = /\/element\/(play|view|analyze)\/([a-z-]+)\.mdx$/.exec(file);
    if (!match || match[2] === 'index') continue;
    const tag = match[2];
    const source = read(file);
    const page = relative(DOCS, file);

    if (!paramsCatalog[tag]) {
      fail('page', `${page}: no element named <${tag}> — page name must be the tag`);
      continue;
    }
    const title = frontmatter(source).title;
    if (title !== `'<${tag}>'`) fail('page', `${page}: title is ${title}, expected '<${tag}>'`);
  }
}

/**
 * The catalog's `switch` marks the one attribute an Element demo offers as its
 * type switch. It must be an enum with at least two values whose fallback names
 * the value an absent attribute resolves to, so the switch starts pressed on
 * the drawing the element actually shows.
 */
async function checkTypeSwitches(catalog) {
  const {defaultType} = await load('doc/src/components/element-demo-types.ts');
  for (const [tag, spec] of Object.entries(catalog)) {
    const switches = spec.params.filter((param) => param.switch);
    if (switches.length > 1) fail('params', `<${tag}> marks ${switches.length} switch attributes; at most one`);
    for (const param of switches) {
      if (param.kind !== 'enum' || (param.options?.length ?? 0) < 2) {
        fail('params', `<${tag}> ${param.name}: a switch must be an enum with at least two options`);
      } else if (!defaultType(param.options, param.fallback)) {
        fail('params', `<${tag}> ${param.name}: the fallback must start with the default option`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 3b. Title form, per DOCS-SITE-PLAN.md §"Titles and labels": a title names the
// thing — a tag in angle brackets, or an entry as imported. Titles are
// deliberately NOT unique site-wide; the navigation and breadcrumb disambiguate.
// ---------------------------------------------------------------------------

function checkTitles(files) {
  for (const file of files) {
    const page = relative(DOCS, file);
    const raw = frontmatter(read(file)).title;
    if (!raw) {
      fail('title', `${page}: no title`);
      continue;
    }
    const title = raw.replace(/^['"]|['"]$/g, '');

    const api = /^(score|audio)\/api\/([a-z-]+)\.mdx$/.exec(page);
    if (api) {
      const entry = api[2] === 'index' ? `@webmusic/${api[1]}` : `@webmusic/${api[1]}/${api[2]}`;
      if (title !== entry) fail('title', `${page}: title is "${title}", expected '${entry}'`);
    }

    // The UI Kit root API page follows the same rule as every other API page:
    // its title is the entry as imported.
    if (page === 'uikit/api.mdx' && title !== '@webmusic/ui') {
      fail('title', `${page}: title is "${title}", expected '@webmusic/ui'`);
    }
    if (page === 'bridge/api/index.mdx' && title !== '@webmusic/bridge') {
      fail('title', `${page}: title is "${title}", expected '@webmusic/bridge'`);
    }
  }
}

// ---------------------------------------------------------------------------
// 3c. Rules DOCS-SITE-PLAN.md states that a machine can hold it to.
// ---------------------------------------------------------------------------

/**
 * Each family's `element/index.mdx` and `headless/index.mdx` inventory every
 * tag and every exported value in one place, so a capability has no Overview
 * leaf of its own, and neither carries demos — a demo belongs on the page
 * owning the element or object.
 */
function checkInventories(files) {
  for (const file of files) {
    const match = /^(score|audio)\/element\/(play|analyze|view)\/index\.mdx$/.exec(relative(DOCS, file));
    if (match) fail('plan', `${match[1]}/${match[2]}: a capability group has no Overview leaf; inventory it on ${match[1]}/element/index.mdx`);
  }
  for (const family of ['score', 'audio']) {
    for (const [form, what] of [['element', 'Components'], ['headless', 'Headless']]) {
      const inventory = `${DOCS}/${family}/${form}/index.mdx`;
      if (!existsSync(abs(inventory))) {
        fail('plan', `${family}/${form}/index.mdx: the family ${what} inventory is missing`);
        continue;
      }
      const demos = read(inventory).match(/^<[A-Z][A-Za-z]*(?:Playground|Demo)\b[^>]*\/>/gm) ?? [];
      if (demos.length) {
        fail('plan', `${family}/${form}/index.mdx: the ${what} inventory carries no demos (found ${demos.join(', ')})`);
      }
    }
  }
}

/**
 * The pages of a package are grouped once, in `doc/shared/page-groups.ts`
 * (DEC-235): every page is in one group, and the inventories have the groups
 * and their pages in the order the navigation shows them. Play's Headless
 * classes have the group in their import address too (DEC-232).
 */
async function checkPageGroups(pages) {
  const {CAPABILITIES, FUNCTION_GROUPS, FUNCTION_WORDS: words, KERNEL_CONCERNS} = await load('doc/shared/page-groups.ts');
  const slugs = (dir) => readdirSync(abs(`${DOCS}/${dir}`)).filter((name) => name.endsWith('.mdx') && name !== 'index.mdx').map((name) => name.slice(0, -4));
  const headingAt = (href) => { const [route, anchor] = href.split('#'); return pages.get(route)?.titles.get(anchor); };
  const compare = (dir, inventoryName, part, groups, words) => {
    for (const message of pageGroupProblems({
      directory: `/${dir}`, groups, pages: slugs(dir), part, words, headingAt,
      inventory: read(`${DOCS}/${inventoryName}`), inventoryName, route: `/${dirname(inventoryName)}/`,
    })) fail('page-groups', message);
  };

  const findByTask = read(`${DOCS}/headless.mdx`);
  for (const [family, capabilities] of Object.entries(FUNCTION_GROUPS)) {
    for (const {slug: capability, label} of CAPABILITIES) {
      const groups = capabilities[capability];
      for (const form of ['element', 'headless']) {
        compare(`${family}/${form}/${capability}`, `${family}/${form}/index.mdx`, label, groups.map((group) => ({slug: group.slug, label: group.label, rows: group[form]})), words);
      }
      for (const group of groups.filter(({headless}) => headless.length)) {
        const href = `/${family}/headless/#${group.slug}`;
        if (!findByTask.includes(`](${href})`)) fail('page-groups', `headless.mdx, "Every group": does not link ${href}`);
      }
    }
    for (const {slug: capability} of CAPABILITIES) {
      const packageJson = `packages/${family}/package.json`;
      // The classes, the tags and what runs in or talks to a Worker have their own owners.
      const entries = entryNames(packageJson).filter((entry) => entry === capability ||
        (entry.startsWith(`${capability}/`) && !/^(headless|element|auto|global|worker|worker-client)(\/|$)/.test(entry.slice(capability.length + 1))));
      const labels = new Set(Object.values(FUNCTION_GROUPS).flatMap((each) => each[capability]).map(({label}) => label));
      for (const message of apiPageProblems({
        name: `${family}/api/${capability}.mdx`,
        source: read(`${DOCS}/${family}/api/${capability}.mdx`),
        words: words.filter((word) => labels.has(word)),
        groups: capabilities[capability].map((group) => ({
          label: group.label,
          links: ['headless', 'element'].filter((form) => group[form].length).map((form) => `/${family}/${form}/#${group.slug}`),
        })),
        entry: `@webmusic/${family}/${capability}`,
        exported: Object.fromEntries(entries.map((entry) => {
          const exports = JSON.parse(read(packageJson)).exports[`./${entry}`];
          const types = typeof exports === 'string' ? exports : exports.import?.types ?? exports.types;
          const barrel = typesSource(packageJson, types);
          if (!barrel) fail('page-groups', `${family}/api/${capability}.mdx: cannot find the source of @webmusic/${family}/${entry}`);
          return [`@webmusic/${family}/${entry}`, barrel ? [...valueExports(barrel), ...typeExports(barrel)] : []];
        })),
      })) fail('page-groups', message);
    }
    const play = capabilities.play.filter(({headless}) => headless.length).map(({slug, label, headless}) => ({slug, label, rows: headless}));
    const source = `packages/${family}/src/play/headless`;
    const exportsOf = (reader) => Object.fromEntries(play.filter(({slug}) => existsSync(abs(`${source}/groups/${slug}.ts`)))
      .map(({slug}) => [slug, reader(`${source}/groups/${slug}.ts`)]));
    for (const message of playAddressProblems({
      family, groups: play,
      entries: entryNames(`packages/${family}/package.json`),
      barrel: read(`${source}/index.ts`),
      values: exportsOf(valueExports), types: exportsOf(typeExports),
      inventory: read(`${DOCS}/${family}/headless/index.mdx`),
      pages: Object.fromEntries(slugs(`${family}/headless/play`).map((name) => [name, read(`${DOCS}/${family}/headless/play/${name}.mdx`)])),
    })) fail('page-groups', message);
  }

  const concerns = KERNEL_CONCERNS.map(({label}) => label);
  compare('kernel/headless', 'kernel/headless/index.mdx', 'Classes by concern', KERNEL_CONCERNS.map(({slug, label, headless}) => ({slug, label, rows: headless})), concerns);
  compare('kernel/api', 'kernel/api/index.mdx', 'Entry map', KERNEL_CONCERNS.map(({slug, label, api}) => ({slug, label, rows: api})), concerns);
}

/** The UI Kit family labels have one source; the navigation lists its family pages from it. */
async function checkUiKitLabels() {
  const navigation = read('doc/src/site/navigation.ts');
  const start = navigation.indexOf("group('UI Kit'");
  const group = navigation.slice(start, navigation.indexOf("group('Kernel'", start));
  if (start < 0 || !/UI_OBJECT_FAMILIES\.map\(\(family\) => link\(family\.label, uiObjectFamilyHref\(family\)\)\)/.test(group)) {
    fail('plan', 'src/site/navigation.ts must list the UI Kit family pages from UI_OBJECT_FAMILIES (label and href)');
  }
}

/** Every sub-entry section of a root API page carries its subpath (API template). */
/**
 * A package whose entries each have a reference page (DEC-174): `<dir>/<entry>.mdx`
 * for every published entry, nested as the entry is (`component/element`), and
 * no page for anything else; each titled with its entry path, and each page's
 * `## API Reference` naming every value its entry's barrel exports. Values
 * only, as `valueExports` reads them.
 */
function checkEntryPages(dir, packageJson, packageName) {
  const entries = entryNames(packageJson);
  const pages = [];
  const collect = (sub) => {
    for (const name of readdirSync(abs(sub ? `${dir}/${sub}` : dir))) {
      const path = sub ? `${sub}/${name}` : name;
      if (statSync(abs(`${dir}/${path}`)).isDirectory()) collect(path);
      else if (name.endsWith('.mdx') && path !== 'index.mdx') pages.push(path.slice(0, -4));
    }
  };
  collect('');
  for (const entry of entries) {
    if (!pages.includes(entry)) fail('plan', `${relative(DOCS, dir)}: no page for the ${packageName}/${entry} entry`);
  }
  for (const page of pages) {
    if (!entries.includes(page)) { fail('plan', `${relative(DOCS, dir)}/${page}.mdx documents ${page}, which is not an entry`); continue; }
    const file = `${dir}/${page}.mdx`;
    const title = /^title:\s*['"]?([^'"\n]+)['"]?\s*$/m.exec(read(file))?.[1];
    if (title !== `${packageName}/${page}`) fail('plan', `${relative(DOCS, file)}: title must be '${packageName}/${page}'`);
    const exports = JSON.parse(read(packageJson)).exports[`./${page}`];
    const types = typeof exports === 'string' ? exports : exports.import?.types ?? exports.types;
    const barrel = typesSource(packageJson, types);
    if (!barrel) { fail('plan', `${relative(DOCS, file)}: cannot find the source of ${packageName}/${page}`); continue; }
    const stars = new Set([...read(barrel).matchAll(/^export \* from '\.\/([^']+)';/gm)].map((match) => match[1]));
    const parts = entries.filter((entry) => entry !== page && stars.has(entry))
      .map((entry) => ({entry: `${packageName}/${entry}`, barrel: `${dirname(barrel)}/${entry}.ts`}));
    checkReferenceNames(file, barrel, `${packageName}/${page}`, parts);
  }
}

/**
 * A page's `## API Reference` names every value and every type `barrel`
 * exports, in the first column of its tables (DEC-174, DEC-175). Given
 * several pages, between them: an entry the UI Kit documents across two
 * family pages (DEC-176). `parts` are the entries this one exports whole.
 */
function checkReferenceNames(files, barrel, entry, parts = []) {
  const list = [files].flat();
  const where = list.map((file) => relative(DOCS, file)).join(' and ');
  const named = new Set();
  for (const file of list) {
    const source = read(file);
    const at = source.indexOf('\n## API Reference');
    if (at < 0) { fail('plan', `${relative(DOCS, file)}: no ## API Reference`); return; }
    for (const row of source.slice(at).matchAll(/^\|([^|\n]*)\|/gm)) {
      for (const name of row[1].matchAll(/`([A-Za-z_$][\w$]*)/g)) named.add(name[1]);
    }
  }
  // An entry that exports other entries whole names them, not their names:
  // each name has one row, on the page of the entry it belongs to (DEC-232).
  for (const part of parts) {
    const owned = new Set([...valueExports(part.barrel), ...typeExports(part.barrel)]);
    for (const name of named) if (owned.has(name)) fail('plan', `${where}: the API Reference repeats ${name}, whose row is on the page of ${part.entry}`);
    if (!list.some((file) => read(file).includes(`\`${part.entry}\``))) fail('plan', `${where}: does not name ${part.entry}, which ${entry} exports whole`);
  }
  const elsewhere = new Set(parts.flatMap((part) => [...valueExports(part.barrel), ...typeExports(part.barrel)]));
  for (const name of valueExports(barrel)) {
    if (!named.has(name) && !elsewhere.has(name)) fail('plan', `${where}: the API Reference does not name ${name}, which ${entry} exports`);
  }
  for (const name of new Set(typeExports(barrel))) {
    if (!named.has(name) && !elsewhere.has(name)) fail('plan', `${where}: the API Reference does not name the type ${name}, which ${entry} exports`);
  }
}

/**
 * The UI Kit's API References (DEC-110, DEC-176): what an object entry
 * exports is named on the family pages of its objects, a shared entry's on
 * the `@webmusic/ui` page, and everything the root exports on one of them.
 */
async function checkUiReferenceNames() {
  const {UI_PRESENTER_CATALOG, UI_OBJECT_FAMILIES} = await load('doc/shared/ui-presenter-catalog.ts');
  const api = `${DOCS}/uikit/api.mdx`;
  for (const {presenter, level} of UI_PRESENTER_CATALOG) {
    const homes = level === 'shared' ? [api]
      : UI_OBJECT_FAMILIES.filter((family) => family.objects.some((object) => object.entry === presenter)).map((family) => `${DOCS}/uikit/${family.slug}.mdx`);
    if (!homes.length) { fail('plan', `@webmusic/ui/${presenter} has no page whose API Reference names its exports`); continue; }
    checkReferenceNames(homes, `packages/ui/src/${presenter}.ts`, `@webmusic/ui/${presenter}`);
  }
  checkReferenceNames([...UI_OBJECT_FAMILIES.map((family) => `${DOCS}/uikit/${family.slug}.mdx`), api], 'packages/ui/src/index.ts', '@webmusic/ui');
}

/** The source module behind a built declaration path such as `./dist/elements.d.ts`. */
function typesSource(packageJson, types) {
  if (!types) return undefined;
  const base = packageJson.replace(/package\.json$/, '');
  const stem = types.replace(/^\.\/dist\//, '').replace(/\.d\.ts$/, '');
  for (const candidate of [`${base}src/${stem}.ts`, `${base}src/${stem}.tsx`, `${base}src/${stem}/index.ts`]) {
    if (existsSync(abs(candidate))) return candidate;
  }
  return undefined;
}

/** The package's published subpaths, without the leading "./". */
function entryNames(packageJson) {
  return Object.keys(JSON.parse(read(packageJson)).exports)
    .filter((name) => name !== '.' && name !== './package.json')
    .map((name) => name.slice(2));
}

/**
 * A root API page accounts for every published entry of its package, and for
 * nothing that is not one (API template §"Entry map" / §"API Reference", and
 * DOCS-SITE-PLAN.md §"Install": the package subpath table lives on the root
 * API page only).
 *
 * Kernel's and Bridge's root pages map their entries, each of which has a page
 * of its own (DEC-174); the family roots carry a subpath table whose rows link
 * to the capability, headless and element pages. Both satisfy the same rule —
 * the entry is NAMED on the root page — so this check looks for the entry
 * specifier rather than prescribing which form it appears in.
 */
function checkRootEntryCoverage(page, packageJson, packageName) {
  const source = read(page);
  const entries = entryNames(packageJson);
  const named = new Set(
    [...source.matchAll(new RegExp(`${packageName.replace('/', '\\/')}\\/([a-z0-9-]+(?:\\/[a-z0-9-]+)*)`, 'g'))].map(
      (match) => match[1],
    ),
  );
  for (const entry of entries) {
    if (!named.has(entry)) {
      fail('plan', `${relative(DOCS, page)}: does not name the ${packageName}/${entry} entry`);
    }
  }
  for (const name of named) {
    if (!entries.includes(name)) {
      fail('plan', `${relative(DOCS, page)}: names ${packageName}/${name}, which is not a published entry`);
    }
  }
}


/**
 * Value exports of one barrel, following `export * from './x'` into the file
 * it names.
 *
 * Values only. The barrels also export ~160 option, event and state types,
 * which the template documents beside the object that produces them rather
 * than as table rows; listing them would bury the objects a reader is looking
 * for.
 *
 * Following the star is what makes this a reading of the published entry
 * rather than of one file: a star re-export names nothing, so a scan that
 * stops at the barrel sees an empty line where a whole module's exports are —
 * today the analysis worker client, whose values no page had to account for.
 */
function valueExports(file, seen = new Set()) {
  if (seen.has(file)) return []; // A cycle would otherwise recurse forever.
  seen.add(file);
  const source = read(file);
  const names = [];
  // `export {a, b as c, type D}` — the re-export form every barrel here uses.
  for (const block of source.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of block[1].split(',')) {
      const name = part.trim();
      if (!name || name.startsWith('type ')) continue;
      names.push(name.split(/\s+as\s+/).pop().trim());
    }
  }
  // `export const|function|class X` — declarations made directly in the file.
  for (const decl of source.matchAll(/export\s+(?:declare\s+)?(?:async\s+|abstract\s+)?(?:const|function\*?|class)\s+([A-Za-z0-9_$]+)/g)) {
    names.push(decl[1]);
  }
  // `export * from './x'` — everything that file exports, on the same terms.
  const dir = file.slice(0, file.lastIndexOf('/'));
  for (const star of source.matchAll(/export\s+\*\s+from\s+'(\.[^']*)'/g)) {
    const base = join(dir, star[1]);
    const resolved = [`${base}.ts`, `${base}/index.ts`].find((candidate) => existsSync(abs(candidate)));
    if (resolved) names.push(...valueExports(resolved, seen));
    else fail('plan', `${file}: export * from '${star[1]}' resolves to no file`);
  }
  return names;
}

/**
 * Type exports of one barrel, followed through `export * from './x'` as
 * {@link valueExports} follows them: the `type` names of an `export {…}`
 * list, every name of an `export type {…}` list, and the interfaces and type
 * aliases the file declares. Kernel's and Bridge's API Reference gives each
 * its row (DEC-175); the families' Headless pages describe theirs beside the
 * object that takes them, as `valueExports` explains.
 */
function typeExports(file, seen = new Set()) {
  if (seen.has(file)) return [];
  seen.add(file);
  const source = read(file);
  const names = [];
  const named = (part) => part.trim().split(/\s+as\s+/).pop().trim();
  for (const block of source.matchAll(/export\s+type\s*\{([^}]*)\}/g)) {
    for (const part of block[1].split(',')) if (part.trim()) names.push(named(part));
  }
  for (const block of source.matchAll(/export\s*\{([^}]*)\}/g)) {
    for (const part of block[1].split(',')) if (part.trim().startsWith('type ')) names.push(named(part.trim().slice(5)));
  }
  for (const decl of source.matchAll(/export\s+(?:declare\s+)?(?:interface|type)\s+([A-Za-z0-9_$]+)/g)) names.push(decl[1]);
  const dir = file.slice(0, file.lastIndexOf('/'));
  for (const star of source.matchAll(/export\s+\*\s+from\s+'(\.[^']*)'/g)) {
    const base = join(dir, star[1]);
    const resolved = [`${base}.ts`, `${base}/index.ts`].find((candidate) => existsSync(abs(candidate)));
    if (resolved) names.push(...typeExports(resolved, seen));
  }
  return names;
}

/**
 * A family's Headless documentation accounts for every VALUE each `/headless`
 * barrel exports (HEADLESS-PAGE-TEMPLATE.md §"The family `index.mdx`": listing
 * every value there "is the manual completeness requirement for the whole
 * capability; the gate behind it is weaker" — this is that weaker gate).
 *
 * A new engine, controller, session or helper appearing with nobody
 * documenting it is the drift this catches. The export table lives on the
 * family inventory page, so that page is always read; the capability's own
 * object pages count too, because naming a value beside the object that
 * produces it documents it just as well.
 */
function checkHeadlessExports(family, capability) {
  const barrel = `packages/${family}/src/${capability}/headless/index.ts`;
  if (!existsSync(abs(barrel))) return; // No headless entry for this capability.
  // A capability is either still one aggregated page or already split into a
  // directory of object pages; either way the family inventory is read with it.
  const inventory = `${DOCS}/${family}/headless/index.mdx`;
  const aggregated = `${DOCS}/${family}/headless/${capability}.mdx`;
  const directory = `${DOCS}/${family}/headless/${capability}`;
  const pages = [
    ...(existsSync(abs(inventory)) ? [inventory] : []),
    ...(existsSync(abs(aggregated))
      ? [aggregated]
      : readdirSync(abs(directory)).filter((name) => name.endsWith('.mdx')).map((name) => `${directory}/${name}`)),
  ];
  // The label names the capability, not just the family: one inventory answers
  // for three barrels, and "which barrel drifted" is the useful half.
  const label = existsSync(abs(aggregated))
    ? `${family}/headless/${capability}.mdx`
    : `${family}/headless/ (${capability})`;
  const exported = new Set(valueExports(barrel));
  const documented = pages.map((file) => read(file)).join('\n');
  const missing = [...exported].filter((name) => !new RegExp(`\`${name}\``).test(documented));
  for (const name of missing.sort()) {
    fail('plan', `${label}: no entry for the ${name} export (${barrel})`);
  }
}

// ---------------------------------------------------------------------------
// 4. Every live demo rendered by a page must reach the shared canvas.
// ---------------------------------------------------------------------------

function componentUsesLiveCanvas(file, seen = new Set()) {
  if (seen.has(file)) return false;
  seen.add(file);
  if (!existsSync(abs(file))) return false;
  if (file.endsWith('/LiveDemoCanvas.astro')) return true;

  const source = read(file);
  for (const match of source.matchAll(/from\s+['"]([^'"]+\.astro)['"]/g)) {
    if (!match[1].startsWith('.')) continue;
    const imported = join(dirname(file), match[1]);
    if (componentUsesLiveCanvas(imported, seen)) return true;
  }
  return false;
}

function checkLiveDemoCanvases(files) {
  const names = /(?:Demo|Playground|Showcase|Sandbox)$/;
  let instances = 0;
  const pages = new Set();

  for (const file of files.filter((path) => path.endsWith('.mdx'))) {
    const source = read(file);
    for (const match of source.matchAll(/import\s+([A-Z][A-Za-z0-9]*)\s+from\s+['"]([^'"]+\.astro)['"]/g)) {
      const [, name, specifier] = match;
      if (!names.test(name) || !new RegExp(`<${name}\\b`).test(source)) continue;
      const component = join(dirname(file), specifier);
      instances += source.match(new RegExp(`<${name}\\b`, 'g'))?.length ?? 0;
      pages.add(file);
      if (!componentUsesLiveCanvas(component)) {
        fail(
          'live-demo',
          `${relative(DOCS, file)}: <${name}> does not use components/LiveDemoCanvas.astro`,
        );
      }
    }
  }

  notes.push(`${pages.size} live-demo pages · ${instances} instances`);
}

// ---------------------------------------------------------------------------
// 6. Internal links and anchors.
// ---------------------------------------------------------------------------

/** github-slugger's rule, which is what Astro generates heading ids with. */
function slug(heading) {
  return heading
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_]/g, '')
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .replace(/ /g, '-');
}

function pageUrl(file) {
  const path = relative(DOCS, file).replace(/\.mdx?$/, '');
  return path === 'index' ? '/' : `/${path.replace(/\/index$/, '')}/`;
}

function collectPages(files) {
  const pages = new Map();
  for (const file of files) {
    const source = read(file);
    const headings = new Set();
    const titles = new Map();
    let fenced = false;
    for (const line of source.split('\n')) {
      if (/^\s*```/.test(line)) fenced = !fenced;
      if (fenced) continue;
      const heading = /^#{2,6}\s+(.+?)\s*$/.exec(line);
      if (heading) {
        headings.add(slug(heading[1]));
        titles.set(slug(heading[1]), heading[1].replaceAll('`', ''));
      }
      // Components render their own ids; honour an explicit one when a page writes it.
      for (const explicit of line.matchAll(/\bid="([^"]+)"/g)) headings.add(explicit[1]);
    }
    pages.set(pageUrl(file), {file, headings, titles});
  }
  return pages;
}

function astroRedirects() {
  const config = read('doc/astro.config.mjs');
  const block = /redirects:\s*\{([\s\S]*?)\n {2}\},/.exec(config);
  const map = new Map();
  for (const line of block?.[1].split('\n') ?? []) {
    const entry = /'([^']+)':\s*withDocsBase\('([^']+)'\)/.exec(line);
    // A target may carry its own fragment (a legacy URL folded into a section of
    // the page that absorbed it). Normalising that to a trailing slash would
    // produce a route matching no page at all.
    if (entry) map.set(`${entry[1]}/`, entry[2].includes('#') ? entry[2] : `${entry[2].replace(/\/$/, '')}/`);
  }
  return map;
}

/**
 * Anchors that a page's own Astro component renders, so they are absent from
 * the .mdx headings. Keep this list short: each entry is a page whose anchors
 * this checker cannot see.
 */
const COMPONENT_ANCHORS = new Map();

/** Files served straight out of `public/` — links to them are not page links. */
function publicAssets() {
  const assets = new Set();
  const scan = (dir, prefix) => {
    for (const name of readdirSync(abs(dir))) {
      const path = `${dir}/${name}`;
      if (statSync(abs(path)).isDirectory()) scan(path, `${prefix}${name}/`);
      else assets.add(`/${prefix}${encodeURIComponent(name)}`);
    }
  };
  scan('doc/public', '');
  return assets;
}

function checkLinks(files, pages, redirects, assets) {
  for (const file of files) {
    const source = read(file);
    const page = relative(DOCS, file);
    for (const link of source.matchAll(/\]\(([/#][^)\s"]*)\)/g)) {
      const [path, fragment] = link[1].split('#');
      if (assets.has(path)) continue;
      const url = path === '' ? pageUrl(file) : path.endsWith('/') ? path : `${path}/`;
      const direct = pages.get(url);
      // A redirect is for a bookmark, not for a link this repository controls:
      // the plan requires inbound links to name the owning page, and Astro's
      // static redirect is a meta refresh that DROPS the fragment, so a bounced
      // anchor silently lands at the top of the replacement page.
      const bounce = direct ? undefined : redirects.get(url);
      const target = direct ?? pages.get(bounce?.split('#')[0] ?? '');
      if (!target) {
        fail('link', `${page}: → ${link[1]} is not a page`);
        continue;
      }
      if (bounce) {
        const lost = fragment ? `, and the redirect drops #${fragment}` : '';
        fail('link', `${page}: → ${link[1]} only resolves through the redirect to ${bounce}${lost} — link the owning page`);
        continue;
      }
      if (!fragment) continue;
      const allowed = COMPONENT_ANCHORS.get(url);
      if (allowed?.test(fragment)) continue;
      if (!target.headings.has(fragment)) {
        fail('link', `${page}: → ${link[1]} — no heading #${fragment} on that page`);
      }
    }
  }
}

// ---------------------------------------------------------------------------
// 9. The docs site's own component kit must not squat on @webmusic/ui's class
//    names.
//
//    doc/shared/ui.css loads globally on every page, and the elements the
//    docs demo mount kit presenters into the LIGHT DOM — so a docs rule sharing
//    a name with a kit class silently restyles the shipped component it is
//    supposed to be demonstrating, with the winner decided by document order.
//    Nine names collided when this check was written; `.wui-fader` was setting
//    `flex-direction: column` on the transport's horizontal volume control.
//
//    A docs page may still target a kit class deliberately — that is what the
//    documented class contract is for — so only the shared component stylesheet
//    is held to this rule.
// ---------------------------------------------------------------------------

function checkDocsCssNamespace() {
  // `walk` only collects doc pages, so the kit sources are read directly.
  const sourceFiles = (dir) =>
    readdirSync(abs(dir)).flatMap((name) => {
      const path = `${dir}/${name}`;
      if (statSync(abs(path)).isDirectory()) return sourceFiles(path);
      return name.endsWith('.ts') ? [path] : [];
    });
  const kit = new Set();
  for (const file of sourceFiles('packages/ui/src')) {
    const source = read(file);
    for (const match of source.matchAll(/["'`](wui-[a-z0-9-]+(?:__[a-z0-9-]+)?)/g)) kit.add(match[1]);
    for (const match of source.matchAll(/\.(wui-[a-z0-9-]+(?:__[a-z0-9-]+)?)/g)) kit.add(match[1]);
  }
  const stylesheet = 'doc/shared/ui.css';
  const declared = new Set(
    [...read(stylesheet).matchAll(/\.(wui-[a-z0-9_-]+)/g)].map((match) => match[1]),
  );
  for (const name of [...declared].sort()) {
    if (kit.has(name)) {
      fail(
        'docs-css',
        `${stylesheet} declares .${name}, which @webmusic/ui also renders — a docs rule would restyle the shipped presenter. Use a doc- prefixed name.`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 10. A documented CSS variable must have something behind it.
//
//     An element's `--wa*-*` / `--rc-*` / `--webscore-*` variables are promises
//     to a caller, and a promise with no reader is worse than no promise: it
//     looks supported. Six were dead when this check was written — five
//     `--wam-empty-*` for a placeholder that is really the kit's status
//     surface, and one `--wui-mixer-fill` left behind when the mixer's strips
//     moved onto the shared fader.
//
//     Live means one of three things in package source: the value is READ
//     (`var(--x`), WRITTEN for callers to read (`setProperty('--x'`), or
//     DECLARED in a stylesheet string (`--x:`). The `--wm-*` tokens are held to
//     the style contracts instead, which need the built packages:
//     `doc/test/style-tokens.test.ts`.
// ---------------------------------------------------------------------------

function checkDocumentedCssVariables(files) {
  const sources = [];
  const collect = (dir) => {
    for (const name of readdirSync(abs(dir))) {
      const path = `${dir}/${name}`;
      if (statSync(abs(path)).isDirectory()) collect(path);
      // React components read their variables in `.tsx`.
      else if (name.endsWith('.ts') || name.endsWith('.tsx')) sources.push(read(path));
    }
  };
  for (const pkg of ['packages/score/src', 'packages/audio/src', 'packages/ui/src']) collect(pkg);
  const source = sources.join('\n');
  const live = (name) =>
    source.includes(`var(${name}`) ||
    source.includes(`setProperty('${name}'`) ||
    source.includes(`setProperty("${name}"`) ||
    source.includes(`${name}:`);

  for (const file of files) {
    const seen = new Set();
    for (const match of read(file).matchAll(/`(--(?!wm-)[a-z][a-z0-9-]*)`/g)) {
      const name = match[1];
      if (seen.has(name) || live(name)) continue;
      seen.add(name);
      fail(
        'css-variable',
        `${relative(DOCS, file)} documents ${name}, which nothing in packages/*/src reads, writes or declares.`,
      );
    }
  }
}

// ---------------------------------------------------------------------------
// 11. Retired names stay retired.
//
//     AGENTS.md and PRODUCT.md retire three names for the packages' tags and
//     the Headless form. They kept coming back in new writing — on the site's
//     home page, in a reference written after the rule, in a source comment —
//     so every tracked text file is read for the two that have no other
//     meaning: the browser technology's name for a package's tag, and the
//     Headless form called an object or a component. (The third, a graph of
//     objects called a patch, shares its word with patching a value and a
//     cord, so it stays a review item.) Dated records keep their wording:
//     decisions, audits, logs, plans, prototypes, the changelog, the archived
//     release pipeline and the packages' historical notes. AGENTS.md and
//     PRODUCT.md name the words to retire them, and this file to find them.
// ---------------------------------------------------------------------------

const RETIRED_NAMES = /\bWeb(?: |\n[ \t>*]*)Components?\b|\bHeadless(?: |\n[ \t>*]*)(?:objects?|components?)\b/gi;
const DATED_OR_DEFINING = /^(?:\.agents\/(?:DECISIONS|DECISION-INDEX|PRODUCT)\.md|\.agents\/(?:audits|log|plans|prototypes|notes)\/|\.agents\/release\/pipeline-archive\/|CHANGELOG\.md|AGENTS\.md|scripts\/check-docs\.mjs|doc\/public\/)/;

function checkRetiredNames() {
  const tracked = execFileSync('git', ['ls-files', '-z'], {cwd: ROOT, encoding: 'utf8'}).split('\0');
  for (const file of tracked) {
    if (!/\.(?:md|mdx|astro|ts|tsx|mjs|cjs|js)$/.test(file) || DATED_OR_DEFINING.test(file) || !existsSync(abs(file))) continue;
    const text = read(file);
    for (const match of text.matchAll(RETIRED_NAMES)) {
      const line = text.slice(0, match.index).split('\n').length;
      fail('vocabulary', `${file}:${line}: "${match[0].replace(/\s+/g, ' ')}" is retired; write Component for a package's tag, and Headless class or Headless instance (AGENTS.md)`);
    }
  }
}

// ---------------------------------------------------------------------------

const files = walk(DOCS);
const sources = elementSources();
const paramsCatalog = await checkParams(sources);
const pages = collectPages(files);
await checkCatalogs(pages, paramsCatalog);
checkElementPages(files, paramsCatalog);
for (const message of elementDocProblems({
  pages: files.filter((file) => /\/(?:score|audio)\/element\//.test(file)).map((file) => ({file, source: read(file)})),
  readFile: read,
  frameFile: 'doc/src/components/ElementDemo.astro',
})) fail('page', message);
await checkTypeSwitches(paramsCatalog);
for (const message of headlessShapeProblems({
  pages: files.filter((file) => /\/(?:score|audio|bridge|kernel)\/headless\//.test(file)).map((file) => ({file, source: read(file)})),
  readFile: read,
  frameFile: 'doc/src/components/HeadlessDemoFrame.astro',
})) fail('headless-page', message);
for (const message of headlessDocProblems({
  pages: files.filter((file) => file.startsWith(`${DOCS}/score/headless/`) || file.startsWith(`${DOCS}/audio/headless/`)).map((file) => ({file, source: read(file)})),
  readFile: read,
  frameFile: 'doc/src/components/HeadlessDemoFrame.astro',
})) fail('headless-page', message);
checkLiveDemoCanvases(files);
checkTitles(files);
checkInventories(files);
await checkUiKitLabels();
// Kernel organizes its entries by concern, one reference page each (DEC-174):
// a page per entry, titled with its path, and its API Reference names every
// value and every type the entry exports.
checkEntryPages(`${DOCS}/kernel/api`, 'packages/kernel/package.json', '@webmusic/kernel');
checkRootEntryCoverage(`${DOCS}/kernel/api/index.mdx`, 'packages/kernel/package.json', '@webmusic/kernel');
checkRootEntryCoverage(`${DOCS}/score/api/index.mdx`, 'packages/score/package.json', '@webmusic/score');
checkRootEntryCoverage(`${DOCS}/audio/api/index.mdx`, 'packages/audio/package.json', '@webmusic/audio');
checkRootEntryCoverage(`${DOCS}/uikit/api.mdx`, 'packages/ui/package.json', '@webmusic/ui');
// The UI Kit names every export on the page that owns it (DEC-176).
await checkUiReferenceNames();
// The Bridge organizes its entries by concern as Kernel does (DEC-174): the
// root page maps them all, each has its page, and every page's API Reference
// names every value and every type its barrel exports.
checkRootEntryCoverage(`${DOCS}/bridge/api/index.mdx`, 'packages/bridge/package.json', '@webmusic/bridge');
checkEntryPages(`${DOCS}/bridge/api`, 'packages/bridge/package.json', '@webmusic/bridge');
checkReferenceNames(`${DOCS}/bridge/api/index.mdx`, 'packages/bridge/src/index.ts', '@webmusic/bridge');
for (const [packageName, capabilities] of Object.entries(requiredFeatureLayers)) {
  const family = packageName.slice('@webmusic/'.length);
  for (const [capability, layers] of Object.entries(capabilities)) {
    if (!layers.headless) continue;
    checkHeadlessExports(family, capability);
  }
}
await checkPageGroups(pages);
checkDocsCssNamespace();
checkDocumentedCssVariables(files);
checkRetiredNames();
// Use the same Audio/Bridge additions as the docs integration. Built-output
// verification checks emitted files; this source gate checks declared routes.
const generatedAssets = await declaredAgentContextPaths({root: ROOT, extension: audioBridgeContext});
const redirects = astroRedirects();
checkLinks(files, pages, redirects, new Set([...publicAssets(), ...generatedAssets]));
for (const message of redirectProblems({redirects, pages})) fail('redirect', message);

notes.push(`${files.length} pages · ${Object.keys(paramsCatalog).length} elements · ${pages.size} routes · ${redirects.size} redirects`);

if (failures.length) {
  const byCheck = {};
  for (const {check, message} of failures) (byCheck[check] ??= []).push(message);
  for (const [check, messages] of Object.entries(byCheck)) {
    console.error(`\n${check} (${messages.length})`);
    for (const message of messages) console.error(`  ${message}`);
  }
  console.error(`\ncheck-docs: ${failures.length} problem(s) — ${notes.join(', ')}`);
  process.exit(1);
}
console.log(`check-docs: clean — ${notes.join(', ')}`);
