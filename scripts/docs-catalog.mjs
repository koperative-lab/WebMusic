import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {existsSync, lstatSync, readFileSync, writeFileSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {packageDirectories, requiredFeatureLayers} from './package-policy.mjs';
import {elementCompositionPolicy} from './element-composition-policy.mjs';
import {FUNCTION_GROUPS} from '../doc/shared/page-groups.ts';
import {UI_COMPOSITION_CATALOG} from '../doc/shared/ui-catalog.ts';
import {UI_OBJECT_FAMILIES, UI_PRESENTER_CATALOG} from '../doc/shared/ui-presenter-catalog.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = 'doc/src/content/docs';
const OUTPUTS = ['.agents/COMPONENTS.md', '.agents/DOCUMENTATION-MAP.md', '.agents/DECISION-INDEX.md'];
const read = (file) => readFileSync(path.join(ROOT, file), 'utf8');
const exists = (file) => existsSync(path.join(ROOT, file));
const posix = (file) => file.split(path.sep).join('/');
const relative = (from, to) => posix(path.relative(path.dirname(from), to));
const link = (from, to, label) => `[${label}](<${relative(from, to)}>)`;
const clean = (value = '') => String(value).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|')
  .replace(/(`[^`]*`)|[<>]/g, (match, span) => span ?? (match === '<' ? '&lt;' : '&gt;')).trim();
const code = (value) => `\`${value}\``;
const list = (values) => values.length ? values.map(code).join(', ') : 'None declared in this catalog.';

function documentationFiles() {
  // Include tracked and non-ignored files, including AGENTS.md and the
  // hidden .agents/ directory, which holds every development document.
  // Ignored personal instructions and build output stay out.
  const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
    cwd: ROOT, encoding: 'utf8',
  }).split('\0').filter(Boolean);
  return [...new Set(files)].filter((file) => {
    if (!/\.mdx?$/.test(file)) return false;
    if (file.split('/').some((part, index) =>
      part.startsWith('.') && !(index === 0 && part === '.agents') ||
      ['node_modules', 'dist', 'pages-dist', 'coverage'].includes(part))) return false;
    return lstatSync(path.join(ROOT, file), {throwIfNoEntry: false})?.isFile();
  }).sort();
}

function frontmatter(source, key) {
  const block = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? '';
  const raw = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(block)?.[1] ?? '';
  return raw.replace(/^(['"])([\s\S]*)\1$/, '$2');
}

function pageForRoute(route) {
  const [pathname, fragment] = route.split('#');
  const base = `${DOCS}/${pathname.replace(/^\/|\/$/g, '')}`;
  const file = [`${base}.mdx`, `${base}/index.mdx`].find(exists);
  if (!file) throw new Error(`No source page for ${route}`);
  return {file, fragment};
}

function pageLink(from, route, label) {
  const {file, fragment} = pageForRoute(route);
  return `[${label}](<${relative(from, file)}${fragment ? `#${fragment}` : ''}>)`;
}

function elementPurpose(entry, page) {
  const source = read(page);
  const lines = source.split('\n');
  const heading = lines.findIndex((line) => /^##\s/.test(line) && line.includes(`<${entry.tag}>`));
  if (heading >= 0) {
    const paragraph = lines.slice(heading + 1).join('\n').trimStart().split(/\n\s*\n/)[0];
    if (paragraph) return clean(paragraph.split(/(?<=\.)\s+/)[0]);
  }
  return clean(frontmatter(source, 'description') || entry.ui);
}

/** The family page that documents an object entry's first object. */
function uiEntryPage(presenter) {
  const family = UI_OBJECT_FAMILIES.find((candidate) => candidate.objects.some((object) => object.entry === presenter));
  if (!family) throw new Error(`UI object entry ${presenter} has no family`);
  return `${DOCS}/uikit/${family.slug}.mdx`;
}

function referenceForEntry(manifest, entry) {
  const family = manifest.name.split('/')[1];
  // Kernel organizes its entries by concern, one reference page each (DEC-174).
  if (family === 'kernel') return entry === '.' ? `${DOCS}/kernel/api/index.mdx` : `${DOCS}/kernel/api/${entry.slice(2)}.mdx`;
  if (family === 'bridge') return entry === '.' ? `${DOCS}/bridge/api/index.mdx` : `${DOCS}/bridge/api/${entry.slice(2)}.mdx`;
  if (family === 'ui') {
    // DEC-110: an object entry is documented on its objects' family page; a
    // shared entry in the root page's shared exports (DEC-126, DEC-127).
    const presenter = UI_PRESENTER_CATALOG.find((p) => `./${p.presenter}` === entry);
    if (!presenter) return `${DOCS}/uikit/api.mdx`;
    if (presenter.level === 'shared') return `${DOCS}/uikit/api.mdx#shared-exports`;
    return uiEntryPage(presenter.presenter);
  }
  if (entry === '.') return `${DOCS}/${family}/api/index.mdx`;
  const [capability, form, group] = entry.slice(2).split('/');
  // The `/element` and `/headless` forms are inventoried per family rather than
  // per capability: one page lists every tag or every exported value, with a
  // section per capability, and routes each to its owning leaf page. The
  // capability anchor is what keeps the six element entries and the three
  // headless entries distinguishable from one another in the generated map.
  // Play's are divided by function, a section for each address (DEC-232).
  if (form === 'headless') return `${DOCS}/${family}/headless/index.mdx#${group ?? capability}`;
  if (['element', 'auto', 'global'].includes(form)) return `${DOCS}/${family}/element/index.mdx#${capability}`;
  return `${DOCS}/${family}/api/${capability}.mdx`;
}

/** The source barrel of a Play class's group, as its import address names it (DEC-232). */
const headlessGroup = ([family, , capability, page]) => {
  const group = capability === 'play' && FUNCTION_GROUPS[family]?.play.find(({headless}) => headless.includes(page.replace(/\.mdx$/, '')));
  return group ? `groups/${group.slug}` : undefined;
};

async function componentIndex(files) {
  const output = OUTPUTS[0];
  const params = {};
  for (const family of ['score', 'audio']) {
    for (const [capability, layers] of Object.entries(requiredFeatureLayers[`@webmusic/${family}`] ?? {})) {
      if (!layers.element) continue;
      const file = path.join(ROOT, `doc/src/lib/params/${family}-${capability}.ts`);
      const module = await import(pathToFileURL(file).href);
      Object.assign(params, Object.values(module)[0]);
    }
  }
  const headlessPages = files.filter((file) => file.startsWith(`${DOCS}/`) && /\/headless\//.test(file) && !file.endsWith('/index.mdx'));
  const manifests = packageDirectories.map((directory) => ({directory, manifest: JSON.parse(read(`${directory}/package.json`))}));
  const entryCount = manifests.reduce((sum, {manifest}) => sum + Object.keys(manifest.exports).length, 0);
  const lines = [
    '# Component and capability index', '',
    '> Generated by npm run docs:sync from reviewed element policies, documentation catalogs, page descriptions, and package manifests. Do not hand-edit. The design contract is [COMPONENT-DESIGN.md](design/COMPONENT-DESIGN.md); current readiness is [STATUS.md](STATUS.md).', '',
    `This checkout contains **${UI_COMPOSITION_CATALOG.length} public element tags**, **${UI_PRESENTER_CATALOG.length} presenter entries**, **${headlessPages.length} Headless reference pages**, and **${entryCount} manifest exports including package.json metadata entries**. A page may own a class, factories, and helpers; page counts are not object or API completeness counts.`, '',
    '## How to use this index', '',
    'Every Element entry links its task, Headless collaboration, reviewed UI composition, source, and owning reference page. Attribute/property/event names below are derived from the documentation parameter catalog; they are navigation, not a second signature/default table. Source and the reference page own the complete contract.', '',
    'Static data has no running clock. The component design contract requires each scheduling participant, follower, or interaction driver to declare its timing and resource ownership. Shared workflow pages are intentional for declarations and companions.', '',
    '## Components', '',
  ];
  for (const family of ['Score', 'Audio']) {
    for (const capability of ['Play', 'Analyze', 'View']) {
      if (!UI_COMPOSITION_CATALOG.some((entry) => entry.family === family && entry.capability === capability)) continue;
      lines.push(`### ${family} / ${capability}`, '');
      for (const entry of UI_COMPOSITION_CATALOG.filter((e) => e.family === family && e.capability === capability)) {
        const policy = elementCompositionPolicy.find((e) => e.tag === entry.tag);
        const spec = params[entry.tag];
        if (!policy || !spec) throw new Error(`Missing reviewed composition or params for ${entry.tag}`);
        const {file} = pageForRoute(entry.href);
        lines.push(`#### ${code(`<${entry.tag}>`)}`, '', elementPurpose(entry, file), '',
          `- Behavior/data collaboration: ${clean(entry.headless)}.`,
          `- Reviewed UI composition: ${policy.behaviorOnly ? 'Nonvisual behavior/declaration; no presenter required.' : list(policy.ui.map((p) => `@webmusic/ui/${p}`)) + '.'}`,
          `- Attribute controls: ${list(spec.params.map((p) => p.name))}`,
          `- Properties and methods: ${list((spec.properties ?? []).map((p) => p.name))}`,
          `- Events: ${list((spec.events ?? []).map((p) => p.name))}`,
          `- ${pageLink(output, entry.href, 'Owning workflow and contract')} · ${link(output, policy.source, 'Element source')} · ${link(output, `doc/src/lib/params/${family.toLowerCase()}-${capability.toLowerCase()}.ts`, 'Parameter catalog')}`, '');
      }
    }
  }
  lines.push('## UI presenters', '', 'Under DEC-110 the UI Kit holds objects: an object entry is documented on its family page, whose API Reference names what it exports, and a shared entry every object and component builds on — the status part, the stage — among the `@webmusic/ui` page\'s shared exports (DEC-126, DEC-127); the component-level entries were removed in 0.5.0 (DEC-176).', '', '| Entry | Responsibility | Level | Contract and implementation |', '|---|---|---|---|');
  for (const presenter of UI_PRESENTER_CATALOG) {
    const page = presenter.level === 'object' ? uiEntryPage(presenter.presenter) : `${DOCS}/uikit/api.mdx`;
    lines.push(`| ${code(`@webmusic/ui/${presenter.presenter}`)} | ${clean(presenter.summary)} | ${presenter.level === 'object' ? 'Object' : 'Shared'} | ${link(output, page, 'Reference')} · ${link(output, `packages/ui/src/${presenter.presenter}.ts`, 'Source')} |`);
  }
  lines.push('', '## Headless classes and related helpers', '', 'These are the currently documented ownership pages, not a proof that every exported member has complete reference coverage.', '', '| Reference owner | Task | Public source entry |', '|---|---|---|');
  for (const file of headlessPages) {
    const source = read(file);
    const segments = file.slice(DOCS.length + 1).split('/');
    // A Kernel object page imports its object from the entry that carries it (DEC-174).
    const kernelEntry = segments[0] === 'kernel' ? /from '@webmusic\/kernel\/([a-z-]+)'/.exec(source)?.[1] : undefined;
    const barrel = segments[0] === 'bridge' ? 'packages/bridge/src/index.ts'
      : segments[0] === 'kernel' ? `packages/kernel/src/${kernelEntry === 'element' ? 'elements' : kernelEntry ?? 'index'}.ts`
        : `packages/${segments[0]}/src/${segments[2]}/headless/${headlessGroup(segments) ?? 'index'}.ts`;
    lines.push(`| ${link(output, file, clean(frontmatter(source, 'title')))} | ${clean(frontmatter(source, 'description'))} | ${link(output, barrel, 'Barrel and contracts')} |`);
  }
  lines.push('', '## API and resource entry map', '', 'This manifest-derived map includes worker, driver, render, registration, framework, and metadata entries. The referenced page owns usage; each manifest remains authoritative for resolution and packaging. Some entries have import side effects or optional runtime requirements.', '', '| Import | Manifest | Owning reference |', '|---|---|---|');
  for (const {directory, manifest} of manifests) {
    for (const entry of Object.keys(manifest.exports)) {
      const name = entry === '.' ? manifest.name : `${manifest.name}/${entry.slice(2)}`;
      const reference = entry === './package.json' ? `${directory}/package.json` : referenceForEntry(manifest, entry);
      if (!exists(reference.split('#')[0])) throw new Error(`Missing owning reference for ${name}: ${reference}`);
      lines.push(`| ${code(name)} | ${link(output, `${directory}/package.json`, 'Manifest')} | ${link(output, reference, entry === './package.json' ? 'Metadata' : 'Reference')} |`);
    }
  }
  return `${lines.join('\n')}\n`;
}

// `.agents/` holds every development document. Its dated records, the
// package notes and the archived release pipeline keep their recorded
// baseline; their README files are maintained navigation.
const DEV_HISTORY = /^\.agents\/(audits|plans|log|prototypes)\//;
const PACKAGE_NOTES = /^\.agents\/notes\//;
const PIPELINE_ARCHIVE = /^\.agents\/release\/pipeline-archive\//;
const isToolkit = (file) => /^\.agents\/(?:TOOLKIT\.md$|TOOLS\.md$|(?:rules|skills|workflows)\/)/.test(file);
const isHistory = (file) => DEV_HISTORY.test(file) || PACKAGE_NOTES.test(file) || PIPELINE_ARCHIVE.test(file);
const isMaintainedGuide = (file) => file.startsWith('.agents/') &&
  (!isHistory(file) || file.endsWith('/README.md'));

function role(file) {
  if (path.posix.basename(file) === 'AGENTS.md') return 'Agent onboarding, documentation routing and development workflow';
  if (file.startsWith('.agents/skills/') && file.endsWith('/SKILL.md')) return 'Project skill source, in the location a client that reads .agents/skills discovers';
  if (isToolkit(file)) return 'Project agent toolkit / workflow / rule-owner map; accepted contracts remain in their owning documents';
  if (file === 'skills/README.md') return 'Public consumer skill installation and maintenance';
  if (file.startsWith('skills/') && file.endsWith('/SKILL.md')) return 'Portable application-development skill entry point';
  if (file.startsWith('skills/') && file.includes('/assets/')) return 'Bundled consumer-project instruction fragment';
  if (file.startsWith('skills/') && file.includes('/evals/')) return 'Consumer skill behavioral acceptance scenarios';
  if (file.startsWith('skills/')) return 'Public consumer skill reference';
  if (file.startsWith(`${DOCS}/`)) return 'Public reference / orientation; page type governed by the page templates';
  if (PACKAGE_NOTES.test(file)) return 'Historical package notes; current reference is in the docs site';
  if (PIPELINE_ARCHIVE.test(file)) return 'Archived release design, not an active workflow';
  if (file.startsWith('.agents/') && file.endsWith('/README.md')) return DEV_HISTORY.test(file)
    ? 'Maintained navigation to historical records or prototypes; not a current work queue'
    : 'Current documentation navigation and ownership';
  if (DEV_HISTORY.test(file)) return 'Historical evidence / proposal / workflow record / prototype; current work is in STATUS';
  if (file === '.agents/STATUS.md') return 'Current implementation and verification status';
  if (OUTPUTS.includes(file)) return 'Derived inventory; regenerate rather than hand-edit';
  if (file === 'README.md') return 'Navigation and project entry';
  if (file === 'CONTRIBUTING.md') return 'Public contribution process and verification entry point';
  if (file === 'SECURITY.md') return 'Security reporting process and supported-version policy';
  if (file === 'CHANGELOG.md') return 'Release notes; Unreleased does not establish publication';
  if (/TEMPLATE\.md$/.test(file)) return 'Current public-page authoring contract';
  if (file === '.agents/DEVELOPMENT.md' || /(?:PUBLISHING|RELEASING)\.md$/.test(file) || file === 'doc/README.md') return 'Current contributor / operational reference';
  if (file.startsWith('.agents/') || /ARCHITECTURE\.md$/.test(file)) return 'Current design / technical contract; proposals explicitly marked inside';
  return 'Package usage and technical reference';
}

function documentationMap(files) {
  const output = OUTPUTS[1];
  const groups = new Map([
    ['Project and agent entry points', []],
    ['Project agent toolkit', []],
    ['Consumer Agent Toolkit', []],
    ['Core development guidance and generated indexes', []],
    ['Component design', []],
    ['Documentation authoring', []],
    ['Release operations', []],
    ['Package references', []],
    ['Public documentation', []],
    ['Plans, audits, workflow logs and prototypes', []],
    ['Package notes and release archive', []],
  ]);
  for (const file of files) {
    const group = !file.includes('/') ? 'Project and agent entry points'
      : isToolkit(file) ? 'Project agent toolkit'
      : file.startsWith('skills/') ? 'Consumer Agent Toolkit'
      : PACKAGE_NOTES.test(file) || PIPELINE_ARCHIVE.test(file) ? 'Package notes and release archive'
      : file.startsWith('.agents/design/') ? 'Component design'
      : file.startsWith('.agents/docs/') ? 'Documentation authoring'
      : file.startsWith('.agents/release/') ? 'Release operations'
      : DEV_HISTORY.test(file) ? 'Plans, audits, workflow logs and prototypes'
      : file.startsWith('.agents/') ? 'Core development guidance and generated indexes'
      : file.startsWith(`${DOCS}/`) ? 'Public documentation'
      : 'Package references';
    groups.get(group).push(file);
  }
  const sections = [...groups].filter(([, members]) => members.length).flatMap(([title, members]) => [
    `## ${title}`, '', '| Document | Role |', '|---|---|',
    ...members.map((file) => `| ${link(output, file, file)} | ${role(file)} |`), '',
  ]);
  return [
    '# Repository documentation map', '',
    '> Generated by npm run docs:sync. Regular repository Markdown/MDX documents are indexed outside dependencies, builds, coverage and hidden directories, with the root .agents directory explicitly included. Symlink targets are not traversed. This map assigns reading roles, not a claim that historical statements or API examples are current.', '',
    `**${files.length} documents** are indexed. Start at [.agents/README.md](README.md) for ownership and reading order; consult [STATUS.md](STATUS.md) for open work and [COMPONENTS.md](COMPONENTS.md) for capabilities.`, '',
    'Current rules link to source/configuration. Package-local legacy notes, expansion plans, old pipeline descriptions, and audits retain history rather than compete with current contracts. Public pages own user-facing member details; design documents own intent and decisions.', '',
    ...sections,
  ].join('\n');
}

// Reading routes through the decision register. Every decision belongs to
// exactly one topic; a new DEC entry fails the check until it is filed here.
const DECISION_TOPICS = [
  ['Foundations', [1, 2, 3, 4, 5, 6, 7, 8, 9, 74, 81, 94, 97, 221, 234]],
  ['Playback binding and transport commands', [11, 17, 18, 171, 195, 196, 197, 198, 199, 202]],
  ['Modular composition and Session', [63, 64, 65, 68, 69, 73, 75, 76, 77, 78, 79, 80, 84, 85, 86, 87, 88, 89, 90, 91, 92, 93, 95, 100, 107, 108, 111, 141, 142, 143, 144, 145, 146, 147, 148, 155, 183, 184, 185, 186, 187, 188, 189, 190, 191, 192, 193, 207, 208, 209, 210, 211, 212, 213, 214, 215, 216, 217, 218, 220, 231]],
  ['Editing', [53, 55, 57, 58, 60, 61, 96, 205]],
  ['Score components', [12, 13, 14, 15, 16, 19, 24, 32, 34, 38, 39, 40, 41, 42, 43, 47, 48, 49, 50, 54, 56, 67, 113, 129, 130, 170, 233]],
  ['Audio components', [25, 26, 27, 28, 29, 30, 31, 35, 36, 37, 44, 51, 62, 140, 151, 154, 158, 159, 160, 161, 162, 163, 164, 165, 166, 167, 169, 172, 194, 200, 201, 203, 204, 206, 224, 225, 226, 227, 228, 229, 230]],
  ['Visual language and UI Kit', [23, 52, 59, 82, 83, 98, 99, 101, 102, 103, 104, 105, 106, 109, 110, 114, 115, 116, 117, 118, 119, 120, 121, 122, 123, 124, 125, 126, 127, 131, 132, 133, 134, 135, 136, 137, 138, 139, 156, 157, 168, 176, 177, 178, 179, 180, 181, 182, 219, 222, 223]],
  ['Documentation and demos', [10, 20, 22, 33, 66, 70, 71, 72, 235, 236]],
  ['Packaging and release scope', [21, 45, 46, 112, 128, 173, 174, 175, 232]],
];
const decisionId = (number) => `DEC-${String(number).padStart(3, '0')}`;
const headingSlug = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ /g, '-');

function decisionReferences(body) {
  const found = new Set();
  for (const match of body.matchAll(/DEC-(\d{3})((?:[–/-]\d{3})*)/g)) {
    let previous = Number(match[1]);
    found.add(previous);
    for (const [, separator, digits] of match[2].matchAll(/([–/-])(\d{3})/g)) {
      const next = Number(digits);
      if (separator === '/') found.add(next);
      else for (let number = previous + 1; number <= next; number++) found.add(number);
      previous = next;
    }
  }
  return found;
}

function parseDecisions(source) {
  const decisions = [];
  for (const section of source.split(/^(?=## )/m)) {
    const heading = /^## (DEC-(\d{3}) — (.+))$/m.exec(section.split('\n', 1)[0]);
    if (!heading) continue;
    const lines = section.split('\n');
    const ownerHeading = /^\s*\*\*Owners?[:.]\*\*\s*/;
    const ownerStart = lines.findIndex((line) => ownerHeading.test(line));
    let owner = '';
    for (let index = ownerStart; index >= 0 && index < lines.length && lines[index].trim(); index++) owner += ` ${lines[index].trim()}`;
    decisions.push({
      number: Number(heading[2]),
      title: heading[3].trim(),
      anchor: headingSlug(heading[1]),
      date: /^\*\*(?:Date \/ status|Date|Recorded):\*\*\s*(\d{4}-\d{2}-\d{2})/m.exec(section)?.[1] ?? '',
      owner: owner.replace(ownerHeading, '').replace(/\]\(#/g, '](DECISIONS.md#').replace(/\|/g, '\\|'),
      references: decisionReferences(lines.slice(1).join('\n')),
    });
  }
  return decisions;
}

/** DEC-001 to DEC-010 were confirmed together; the register's opening gives their day. */
const FIRST_DATED_DECISION = 11;

function decisionIndex(source = read('.agents/DECISIONS.md'), topics = DECISION_TOPICS) {
  const decisions = parseDecisions(source);
  const filed = topics.flatMap(([, numbers]) => numbers);
  const problems = [
    ...decisions.filter(({number, date}) => number >= FIRST_DATED_DECISION && !date)
      .map(({number}) => `${decisionId(number)} has no date: begin it with **Date / status:** and the day, as YYYY-MM-DD`),
    ...decisions.filter(({number}) => filed.filter((value) => value === number).length !== 1)
      .map(({number}) => `${decisionId(number)} must be filed under exactly one topic in DECISION_TOPICS (scripts/docs-catalog.mjs)`),
    ...filed.filter((number) => !decisions.some((decision) => decision.number === number))
      .map((number) => `DECISION_TOPICS lists ${decisionId(number)}, which .agents/DECISIONS.md does not define`),
  ];
  assert.deepEqual(problems, [], problems.join('\n'));
  const entry = (number) => decisions.find((decision) => decision.number === number);
  const linked = ({number, anchor}) => `[${decisionId(number)}](DECISIONS.md#${anchor})`;
  const citedBy = (number) => decisions.filter((later) => later.number > number && later.references.has(number)).map(linked).join(', ');
  const sections = topics.flatMap(([topic, numbers]) => [
    `## ${topic}`, '', '| Decision | Recorded | Owner | Cited by later decisions |', '|---|---|---|---|',
    ...numbers.map(entry).map((decision) =>
      `| ${linked(decision)} ${clean(decision.title)} | ${decision.date || '—'} | ${decision.owner || '—'} | ${citedBy(decision.number) || '—'} |`), '',
  ]);
  return [
    '# Decision index', '',
    '> Generated by npm run docs:sync from the headings, owner lines and cross-references in [DECISIONS.md](DECISIONS.md), grouped by the topic map in scripts/docs-catalog.mjs. Do not hand-edit.', '',
    `**${decisions.length} decisions** are indexed. An entry keeps its dated wording, so a later decision may refine or supersede it without editing it. Before relying on an entry, read the later decisions listed in its last column; the owner column names the document that carries the current rule. A citation is not always a change: it can also be a reuse of the earlier rule.`, '',
    ...sections,
  ].join('\n');
}

function runDecisionIndexProbes() {
  const sample = [
    '# Register', '',
    '## DEC-001 — First rule', '', '**Owner:** [Product](PRODUCT.md).', '',
    '## DEC-002 — Second rule', '', '**Date / status:** 2026-01-02; accepted.', '', 'Refines DEC-001.', '',
    '**Owners:** [Later](#dec-003--third-rule, with punctuation),', 'and Architecture.', '',
    '## DEC-003 — Third rule, with punctuation', '', 'Supersedes DEC-001/002 and DEC-001–002.', '',
    '## Recording the next decision', '', 'DEC-001 is not cited by this section.',
  ].join('\n');
  const later = (line) => ['## DEC-011 — Eleventh rule', '', line, '', '**Owner:** Product.'].join('\n');
  const index = decisionIndex(sample, [['Topic', [1, 2, 3]]]);
  assert(index.includes('| [DEC-001](DECISIONS.md#dec-001--first-rule) First rule | — | [Product](PRODUCT.md). | [DEC-002](DECISIONS.md#dec-002--second-rule), [DEC-003](DECISIONS.md#dec-003--third-rule-with-punctuation) |'), 'owner, anchor and later citations are derived');
  assert(index.includes('| 2026-01-02 | [Later](DECISIONS.md#dec-003--third-rule, with punctuation), and Architecture. | [DEC-003]'), 'date, multi-line owner and in-register anchors are derived');
  assert.throws(() => decisionIndex(sample, [['Topic', [1, 2]]]), /DEC-003 must be filed/, 'an unfiled decision fails');
  assert.throws(() => decisionIndex(sample, [['Topic', [1, 2, 3, 4]]]), /DEC-004, which/, 'an undefined decision fails');
  assert.throws(() => decisionIndex(sample, [['A', [1, 2, 3]], ['B', [3]]]), /DEC-003 must be filed/, 'a decision filed twice fails');
  for (const line of ['**Recorded:** 2026-01-03', '**Date:** 2026-01-03. **Status:** Accepted.']) {
    assert(decisionIndex(later(line), [['Topic', [11]]]).includes('Eleventh rule | 2026-01-03 | Product. |'), 'every form of the date line is read');
  }
  assert.throws(() => decisionIndex(later('**Decision.** No day is given.'), [['Topic', [11]]]), /DEC-011 has no date/, 'an undated decision fails');
  return 8;
}

function withoutFences(source) {
  let fence = null;
  return source.split('\n').map((line) => {
    const match = /^\s*(`{3,}|~{3,})/.exec(line);
    if (match) {
      if (!fence) fence = match[1];
      else if (match[1][0] === fence[0] && match[1].length >= fence.length) fence = null;
      return '';
    }
    return fence ? '' : line;
  }).join('\n');
}

const HISTORICAL_BODY_MARKER = '<!-- docs:historical-body -->';

function currentLinkSource(file, source) {
  const prose = withoutFences(source);
  const archive = /^\.agents\/plans\//.test(file) || PACKAGE_NOTES.test(file) || PIPELINE_ARCHIVE.test(file);
  // README indexes and archive runbooks are current navigation, even when
  // they sit beside historical notes. Only an explicit, standalone marker
  // in a non-index archive note ends its current, checked preamble.
  if (!archive || path.posix.basename(file) === 'README.md') return prose;
  const boundary = prose.split('\n').findIndex((line) => line.trim() === HISTORICAL_BODY_MARKER);
  return boundary < 0 ? prose : prose.split('\n').slice(0, boundary).join('\n');
}

function markdownFileTargets(source) {
  const targets = [];
  for (const match of source.matchAll(/\[[^\]]*\]\((?:<([^>]+)>|([^\s)]+)(?:\s+"[^"]*")?)\)/g)) {
    targets.push(match[1] ?? match[2]);
  }
  // Reference destinations are declarations, so check them independently of
  // whether their use is full, collapsed, or shortcut reference syntax.
  // Accept angle destinations, optional titles and a destination on the next
  // indented line, including definitions inside blockquotes.
  for (const match of source.matchAll(/^ {0,3}(?:>[ \t]*)*\[[^\]\n]+\]:[ \t]*(?:\n[ \t]+)?(?:<([^>\n]+)>|([^\s]+))/gm)) {
    targets.push(match[1] ?? match[2]);
  }
  return targets;
}

let publishable;
function publishableTarget(file) {
  // A file only an ignored local copy provides passes existsSync but is absent
  // from every clean checkout and CI run, so links must reach published files,
  // or directories containing at least one.
  if (!publishable) {
    const files = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {cwd: ROOT, encoding: 'utf8'})
      .split('\0').filter(Boolean);
    const directories = new Set(['.']);
    for (const name of files) for (let index = name.indexOf('/'); index > 0; index = name.indexOf('/', index + 1)) directories.add(name.slice(0, index));
    publishable = {files: new Set(files), directories};
  }
  const target = file.replace(/\/+$/, '') || '.';
  return (publishable.files.has(target) || publishable.directories.has(target)) && existsSync(path.join(ROOT, target));
}

function fileLinkProblems(files, {readFile = read, targetExists = publishableTarget} = {}) {
  const failures = [];
  for (const file of files) {
    const source = currentLinkSource(file, readFile(file));
    for (const target of markdownFileTargets(source)) {
      if (/^(?:file:|[a-z]:[\\/]|\\\\)/i.test(target)) {
        failures.push(`${file}: machine-local link ${target}`);
        continue;
      }
      if (/^(?:[a-z][a-z0-9+.-]*:|#)/i.test(target)) continue;
      if (target.startsWith('/')) {
        if (/^\/(?:Users|home|private|tmp)\//.test(target)) failures.push(`${file}: machine-local link ${target}`);
        continue; // Site-absolute routes belong to check:docs.
      }
      const pathname = decodeURI(target.split('#')[0]);
      if (!pathname) continue;
      if (!targetExists(posix(path.normalize(path.join(path.dirname(file), pathname))))) failures.push(`${file}: missing local target ${target}`);
    }
  }
  return failures;
}

const TABLE_DELIMITER = /^\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?$/;
const BLOCK_START = /^(?:#{1,6}\s|<[/!a-z]|[-+*]\s|\d+[.)]\s|(?:[-*_]\s*){3,}$)/i;

/** How many cells a row holds as GitHub and the site read it: a `|` ends a cell even in a code span, unless a backslash stands before it. */
function tableCells(line) {
  const row = line.trim().replace(/^\|/, '');
  let cells = 1;
  for (let index = 0; index < row.length; index++) {
    if (row[index] === '\\') index++;
    else if (row[index] === '|' && row.slice(index + 1).trim()) cells++;
  }
  return cells;
}

// A table drops the cells a row has too many and leaves blank those it has too
// few, and with another number of cells in its header it is no table at all.
function tableProblems(files, {readFile = read} = {}) {
  const failures = [];
  for (const file of files) {
    const lines = withoutFences(readFile(file)).split('\n').map((line) => line.replace(/^\s*(?:>\s?)*/, '').trimEnd());
    const expect = (index, columns) => {
      const cells = tableCells(lines[index]);
      if (cells !== columns) failures.push(`${file}:${index + 1}: ${cells} cells in a table of ${columns} columns; a bar inside a cell is written \\|`);
    };
    lines.forEach((line, delimiter) => {
      if (!line.includes('|') || !TABLE_DELIMITER.test(line)) return;
      if (!lines[delimiter - 1]) {
        failures.push(`${file}:${delimiter + 1}: a table without a header row`);
        return;
      }
      const columns = tableCells(line);
      expect(delimiter - 1, columns);
      for (let row = delimiter + 1; lines[row] && !BLOCK_START.test(lines[row]); row++) expect(row, columns);
    });
  }
  return failures;
}

function runTableProbes() {
  const file = '.agents/probe.md';
  const wrong = (line, cells, columns) => [`${file}:${line}: ${cells} cells in a table of ${columns} columns; a bar inside a cell is written \\|`];
  const probes = [
    {name: 'rows of one width', lines: ['| A | B |', '|---|:-:|', '| 1 | 2 |', '| 3 | |', '', 'After | the table'], expected: []},
    {name: 'rows without outer bars', lines: ['A | B', '--- | ---', '1 | 2'], expected: []},
    {name: 'an escaped bar stays in its cell', lines: ['| A | B |', '|---|---|', '| `a\\|b` | 2 |'], expected: []},
    {name: 'a bar in a code span ends the cell', lines: ['| A | B |', '|---|---|', '| `a|b` | 2 |'], expected: wrong(3, 3, 2)},
    {name: 'an escaped backslash escapes no bar', lines: ['| A | B |', '|---|---|', '| a\\\\| 2 | 3 |'], expected: wrong(3, 3, 2)},
    {name: 'a missing cell', lines: ['| A | B |', '|---|---|', '| 1 |'], expected: wrong(3, 1, 2)},
    {name: 'a header of another width', lines: ['| A | B | C |', '|---|---|', '| 1 | 2 |'], expected: wrong(1, 3, 2)},
    {name: 'a text on the line after a table is a row of it', lines: ['| A | B |', '|---|---|', '| 1 | 2 |', 'A sentence.'], expected: wrong(4, 1, 2)},
    {name: 'another block ends a table', lines: ['| A | B |', '|---|---|', '| 1 | 2 |', '</details>', '', '| C |', '|---|', '| 3 |', '## Next'], expected: []},
    {name: 'a table in a quotation', lines: ['> | A | B |', '> |---|---|', '> | 1 | 2 | 3 |'], expected: wrong(3, 3, 2)},
    {name: 'a delimiter row alone', lines: ['', '|---|---|', '| 1 | 2 |'], expected: [`${file}:2: a table without a header row`]},
    {name: 'a table in a code block is text', lines: ['```md', '| A | B |', '|---|---|', '| 1 |', '```'], expected: []},
    {name: 'a rule and a heading underline are no table', lines: ['Title', '---', '', '- - -'], expected: []},
  ];
  for (const probe of probes) assert.deepEqual(tableProblems([file], {readFile: () => probe.lines.join('\n')}), probe.expected, probe.name);
  return probes.length;
}

function navigationTargets(source) {
  const definitions = new Map();
  const normalize = (label) => label.trim().replace(/\s+/g, ' ').toLowerCase();
  // File-link validation also checks unused definitions. Reading routes need
  // visible links, so exclude comments/code and resolve only used references.
  let prose = source.replace(/<!--[\s\S]*?(?:-->|$)/g, '');
  prose = prose.replace(/(`+)([\s\S]*?)\1(?!`)/g, '');
  prose = prose.replace(/^ {0,3}(?:>[ \t]*)*\[([^\]\n]+)\]:[ \t]*(?:\n[ \t]+)?(?:<([^>\n]+)>|([^\s]+))[^\n]*$/gm,
    (_, label, angle, plain) => {
      const key = normalize(label);
      if (!definitions.has(key)) definitions.set(key, angle ?? plain);
      return '';
    });
  const targets = [];
  prose = prose.replace(/\[[^\]]*\]\((?:<([^>]+)>|([^\s)]+)(?:\s+"[^"]*")?)\)/g,
    (_, angle, plain) => {
      targets.push(angle ?? plain);
      return '';
    });
  for (const match of prose.matchAll(/\[([^\]\n]+)\](?:\[([^\]\n]*)\])?/g)) {
    const target = definitions.get(normalize(match[2] || match[1]));
    if (target) targets.push(target);
  }
  return targets;
}

function devNavigationProblems(files, {readFile = read} = {}) {
  const guides = new Set(files.filter(isMaintainedGuide));
  const reachable = new Set();
  const pending = ['AGENTS.md'];
  while (pending.length) {
    const file = pending.pop();
    if (reachable.has(file)) continue;
    reachable.add(file);
    // An automatically generated list must not conceal a missing reading route.
    if (OUTPUTS.includes(file)) continue;
    for (const target of navigationTargets(currentLinkSource(file, readFile(file)))) {
      if (/^(?:[a-z][a-z0-9+.-]*:|\/|#)/i.test(target)) continue;
      const pathname = decodeURI(target.split(/[?#]/)[0]);
      const next = posix(path.normalize(path.join(path.dirname(file), pathname)));
      if (guides.has(next)) pending.push(next);
    }
  }
  return [...guides].filter((file) => !reachable.has(file))
    .map((file) => `${file}: no maintained reading route from AGENTS.md; link it from the appropriate .agents index`);
}

function runDevNavigationProbes() {
  const guide = '.agents/design/component.md';
  const orphan = [`${guide}: no maintained reading route from AGENTS.md; link it from the appropriate .agents index`];
  const probes = [
    {name: 'guide reached through section index', docs: {
      'AGENTS.md': '[Guides](.agents/README.md)',
      '.agents/README.md': '[Design](design/README.md)',
      '.agents/design/README.md': '[Component](component.md#contract)',
      [guide]: '[Back](README.md)',
    }, expected: []},
    {name: 'orphaned guide fails', docs: {'AGENTS.md': '', [guide]: ''}, expected: orphan},
    {name: 'generated inventory does not mask an orphan', docs: {
      'AGENTS.md': '[Map](.agents/DOCUMENTATION-MAP.md)',
      '.agents/DOCUMENTATION-MAP.md': '[Component](design/component.md)',
      [guide]: '',
    }, expected: orphan},
    {name: 'historical body does not establish current navigation', docs: {
      'AGENTS.md': '[Old](.agents/plans/old.md)',
      '.agents/plans/old.md': '[Component](../design/component.md)',
      [guide]: '',
    }, expected: orphan},
    {name: 'archive directory index is maintained navigation', docs: {
      'AGENTS.md': '[Plans](.agents/plans/README.md)',
      '.agents/plans/README.md': '[Component](../design/component.md)',
      [guide]: '',
    }, expected: []},
    {name: 'reference destination and cyclic links', docs: {
      'AGENTS.md': '[Guide][guide]\n[guide]: <.agents/design/component.md> "Guide"',
      [guide]: '[Self](component.md)',
    }, expected: []},
    {name: 'fenced link does not create navigation', docs: {
      'AGENTS.md': '```md\n[Component](.agents/design/component.md)\n```',
      [guide]: '',
    }, expected: orphan},
    {name: 'unused reference definition is not navigation', docs: {
      'AGENTS.md': '[unused]: .agents/design/component.md', [guide]: '',
    }, expected: orphan},
    {name: 'inline code is not navigation', docs: {
      'AGENTS.md': '`[Component](.agents/design/component.md)`', [guide]: '',
    }, expected: orphan},
    {name: 'commented link is not navigation', docs: {
      'AGENTS.md': '<!-- [Component](.agents/design/component.md) -->', [guide]: '',
    }, expected: orphan},
    {name: 'collapsed and shortcut references are navigation', docs: {
      'AGENTS.md': '[Component][]\n[Component]: .agents/design/component.md',
      [guide]: '[Back]\n[Back]: README.md',
      '.agents/design/README.md': '',
    }, expected: []},
    {name: 'first normalized reference definition wins', docs: {
      'AGENTS.md': '[Guide]\n\n[guide]: https://example.com\n[GUIDE]: .agents/design/component.md',
      [guide]: '',
    }, expected: orphan},
    {name: 'project toolkit routes to a skill', docs: {
      'AGENTS.md': '[Toolkit](.agents/TOOLKIT.md)',
      '.agents/TOOLKIT.md': '[Skill](skills/review/SKILL.md)',
      '.agents/skills/review/SKILL.md': '',
    }, expected: []},
    {name: 'unlinked project skill fails', docs: {
      'AGENTS.md': '', '.agents/skills/review/SKILL.md': '',
    }, expected: ['.agents/skills/review/SKILL.md: no maintained reading route from AGENTS.md; link it from the appropriate .agents index']},
  ];
  for (const probe of probes) {
    assert.deepEqual(devNavigationProblems(Object.keys(probe.docs), {
      readFile: (file) => probe.docs[file],
    }), probe.expected, probe.name);
  }
  return probes.length;
}

function runFileLinkProbes() {
  const ordinary = '.agents/probe.md';
  const plan = '.agents/plans/probe.md';
  const note = '.agents/notes/audio/README-play.md';
  const index = '.agents/notes/audio/README.md';
  const pipeline = '.agents/release/pipeline-archive/README.md';
  const missing = (file, target = 'missing.md') => [`${file}: missing local target ${target}`];
  const machine = (file, target) => [`${file}: machine-local link ${target}`];
  const history = `${HISTORICAL_BODY_MARKER}\n\n[Old reference](retired.md)\n[old]: /Users/old/checkout.md\n`;
  const probes = [
    {name: 'missing inline destination', source: '[Current](missing.md)', expected: missing(ordinary)},
    {name: 'missing reference destination', source: '[Current][ref]\n\n[ref]: missing.md', expected: missing(ordinary)},
    {name: 'angle reference with title', source: '[ref]: <missing.md> "Title"', expected: missing(ordinary)},
    {name: 'reference destination on next line', source: '[ref]:\n  missing.md', expected: missing(ordinary)},
    {name: 'blockquote reference definition', source: '> [ref]: missing.md', expected: missing(ordinary)},
    {name: 'missing inline in current archive preamble', file: plan, source: `[Current](missing.md)\n\n${history}`, expected: missing(plan)},
    {name: 'missing reference in current package preamble', file: note, source: `[ref]: missing.md\n\n${history}`, expected: missing(note)},
    {name: 'preserved history is allowed', file: plan, source: `[Current](exists.md)\n\n${history}`, expected: []},
    {name: 'package history is allowed', file: note, source: `[ref]: exists.md\n\n${history}`, expected: []},
    {name: 'unmarked archive is checked', file: plan, source: '[Current](missing.md)', expected: missing(plan)},
    {name: 'archive index is always checked', file: index, source: `${HISTORICAL_BODY_MARKER}\n\n[Current](missing.md)`, expected: missing(index)},
    {name: 'release archive README is always checked', file: pipeline, source: `${HISTORICAL_BODY_MARKER}\n\n[ref]: missing.md`, expected: missing(pipeline)},
    {name: 'marker cannot exempt a current document', source: `${HISTORICAL_BODY_MARKER}\n[ref]: missing.md`, expected: missing(ordinary)},
    {name: 'machine-local inline target', source: '[Local](/Users/person/file.md)', expected: machine(ordinary, '/Users/person/file.md')},
    {name: 'machine-local reference target', source: '[ref]: /home/person/file.md', expected: machine(ordinary, '/home/person/file.md')},
    {name: 'file URI reference target', source: '[ref]: file:///Users/person/file.md', expected: machine(ordinary, 'file:///Users/person/file.md')},
    {name: 'Windows reference target', source: '[ref]: C:\\Users\\person\\file.md', expected: machine(ordinary, 'C:\\Users\\person\\file.md')},
    {name: 'fenced links and marker are not prose', file: plan, source: `\`\`\`md\n[Ignored](retired.md)\n${HISTORICAL_BODY_MARKER}\n\`\`\`\n[ref]: missing.md`, expected: missing(plan)},
    {name: 'valid inline and reference targets', source: '[Current](exists.md#heading)\n[ref]: <exists.md> "Title"', expected: []},
    {name: 'external and route boundaries', source: '[Web](https://example.com/)\n[Page](#heading)\n[Route](/score/)\n[ref]: mailto:maintainer@example.com', expected: []},
  ];
  for (const probe of probes) {
    const result = fileLinkProblems([probe.file ?? ordinary], {
      readFile: () => probe.source,
      targetExists: (file) => file.endsWith('/exists.md'),
    });
    assert.deepEqual(result, probe.expected, probe.name);
  }
  // `.git` exists in every checkout and is never published, so it proves the
  // default check rejects present-but-unpublished targets.
  assert(existsSync(path.join(ROOT, '.git')) && !publishableTarget('.git'), 'a present unpublished path is not a publishable link target');
  assert(publishableTarget('AGENTS.md') && publishableTarget('.agents/audits/'), 'published files and their directories are link targets');
  assert.deepEqual(fileLinkProblems(['AGENTS.md'], {readFile: () => '[Local](.git)'}), ['AGENTS.md: missing local target .git'],
    'the documentation check applies the publishable-target rule by default');
  return probes.length + 3;
}

const probeCount = runFileLinkProbes();
const navigationProbeCount = runDevNavigationProbes();
const decisionProbeCount = runDecisionIndexProbes();
const tableProbeCount = runTableProbes();
if (process.argv.includes('--self-test')) {
  console.log(`Documentation probes passed: ${probeCount} file-link cases, ${navigationProbeCount} navigation cases, ${decisionProbeCount} decision-index cases, ${tableProbeCount} table cases.`);
} else {
  assert(lstatSync(path.join(ROOT, 'AGENTS.md'), {throwIfNoEntry: false})?.isFile(),
    'AGENTS.md must exist as the canonical instruction file.');
  const files = [...new Set([...documentationFiles(), ...OUTPUTS])].sort();
  assert(files.includes('AGENTS.md'), 'AGENTS.md must be included in the repository documentation inventory.');
  const outputs = new Map([[OUTPUTS[0], await componentIndex(files)], [OUTPUTS[1], documentationMap(files)], [OUTPUTS[2], decisionIndex()]]);
  if (process.argv.includes('--write')) {
    for (const [file, body] of outputs) writeFileSync(path.join(ROOT, file), body);
    console.log(`Documentation inventories generated: ${files.length} documents, ${UI_COMPOSITION_CATALOG.length} elements, ${UI_PRESENTER_CATALOG.length} presenters.`);
  } else {
    const failures = [];
    for (const [file, body] of outputs) if (!exists(file) || read(file) !== body) failures.push(`${file}: stale or missing; run npm run docs:sync`);
    failures.push(...fileLinkProblems(files.filter(exists)));
    failures.push(...devNavigationProblems(files.filter(exists)));
    failures.push(...tableProblems(files.filter(exists)));
    if (failures.length) {
      console.error(`Development documentation check failed:\n${failures.map((f) => `- ${f}`).join('\n')}`);
      process.exitCode = 1;
    } else console.log(`Development documentation check passed: ${files.length} documents; generated inventories, local file links, .agents reading routes and table shapes are consistent.`);
  }
}
