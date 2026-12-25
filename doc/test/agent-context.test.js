import {afterEach, describe, expect, it} from 'vitest';
import {mkdtemp, mkdir, readFile, writeFile, rm, symlink, cp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {
  agentContext, declaredAgentContextPaths, extractAgentMarkdown, generateAgentContext,
  patternSections, verifyAgentContextOutput, verifyReleaseBaseline,
} from '../scripts/agent-context.mjs';
import {assertPublicRuntimeSource} from '../scripts/agent-context-catalog.mjs';
import {audioBridgeContext} from '../scripts/agent-context-audio-bridge.mjs';

const root = fileURLToPath(new URL('../../', import.meta.url));
const temporary = [];
const digest = (value) => createHash('sha256').update(value).digest('hex');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const document = (body) => `---\ntitle: Fixture\ndescription: A test reference\n---\n\n${body}`;
const temp = async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'webmusic-agent-context-'));
  temporary.push(directory);
  return directory;
};
const write = async (directory, relative, contents) => {
  await mkdir(path.dirname(path.join(directory, relative)), {recursive: true});
  await writeFile(path.join(directory, relative), contents);
};
const releaseFixture = async () => {
  const directory = await temp();
  // Explicit expected contract in canonical top-level order. No production
  // fingerprint helper is used to construct the expected hash.
  const manifest = {
    dependencies: {parser: '^1.0.0'},
    exports: {'.': {import: './dist/index.js', default: './dist/index.cjs'}},
    name: '@webmusic/test',
    version: '0.1.0',
  };
  const source = 'export const value = 1;\n';
  await write(directory, 'package/package.json', json(manifest));
  await write(directory, 'package/src/index.ts', source);
  const baseline = {packages: [{name: manifest.name, version: manifest.version, directory: 'package', manifestSha256: digest(json(manifest)), sourceSha256: digest(json([['index.ts', digest(source)]]))}]};
  return {directory, manifest, baseline};
};
afterEach(async () => { await Promise.all(temporary.splice(0).map((directory) => rm(directory, {recursive: true, force: true}))); });

describe('agent context MDX extraction', () => {
  it('retains the parser cause behind a filename-qualified MDX error', async () => {
    const failure = await extractAgentMarkdown(document('<Unclosed'), {filename: 'broken.mdx'}).catch((error) => error);
    expect(failure).toBeInstanceOf(Error);
    expect(failure.name).toBe('Error');
    expect(failure.cause).toBeInstanceOf(Error);
    expect(failure.message).toBe(`broken.mdx: cannot parse MDX: ${failure.cause.message}`);
  });

  it('preserves Unicode prose, tables, literal examples and URLs inside code', async () => {
    const markdown = 'é — 😀\n\n| Units | Default |\n| --- | --- |\n| seconds | `0` |\n\n```ts\nconst path = "/asset.wav";\n```\n\n[Reference](/score/api/)';
    const result = await extractAgentMarkdown(document(markdown), {resolveLink: (url) => `https://example.test/WebMusic${url}`});
    expect(result.body).toContain(markdown.slice(0, markdown.indexOf('[Reference]')));
    expect(result.body).toContain('[Reference](<https://example.test/WebMusic/score/api/>)');
    expect(result.body).not.toContain('title: Fixture');
  });

  it('extracts exported code without evaluating JavaScript, including retained unused samples', async () => {
    const source = document('import ApiSandbox from "./ApiSandbox.astro";\n\nexport const rendered = (`import {ScorePlayer} from "@webmusic/score/play/headless";`);\n\nexport const extra = "const escaped = \\"ok\\";";\n\n<ApiSandbox code={rendered} />');
    const result = await extractAgentMarkdown(source);
    expect(result.body).toContain('```ts\nimport {ScorePlayer}');
    expect(result.body).toContain('### extra\n\n```ts\nconst escaped = "ok";');
    expect(result.body).not.toContain('export const rendered');
  });

  it('includes the actual allowlisted imported raw helper', async () => {
    const filename = 'doc/src/content/docs/quick-start.mdx';
    const source = await readFile(path.join(root, filename), 'utf8');
    const helper = await readFile(path.join(root, 'doc/src/components/quick-start-player-client.ts'), 'utf8');
    const result = await extractAgentMarkdown(source, {root, filename});
    expect(result.body).toContain(helper.trimEnd());
    expect(result.body).not.toContain('<Code');
    expect(result.body).toContain('## Register the components');
  });

  it('preserves copyable project instructions directly from the documentation page', async () => {
    const filename = 'doc/src/content/docs/agent-toolkit/agents-md.mdx';
    const source = await readFile(path.join(root, filename), 'utf8');
    const instructions = source.match(/```markdown\n[\s\S]*?\n```/)?.[0];
    expect(instructions).toBeTruthy();
    const result = await extractAgentMarkdown(source, {root, filename});
    expect(result.body).toContain(instructions);
  });

  it('links the Score editor demo while preserving its copyable API reference', async () => {
    const filename = 'doc/src/content/docs/score/headless/view/score-editor.mdx';
    const source = await readFile(path.join(root, filename), 'utf8');
    const canonical = 'https://docs.example.test/WebMusic/score/headless/view/score-editor/';
    const result = await extractAgentMarkdown(source, {root, filename, canonical});
    expect(result.body).toContain(`[Interactive example on the documentation page](${canonical})`);
    expect(result.body).toContain('createScoreEditor');
    expect(result.body).toContain('@webmusic/score/view/headless');
    expect(result.body).not.toContain('<ScoreEditorHeadlessDemo');
  });

  it.each([
    ['headless/view/audio-clip-editor', 'AudioClipEditorHeadlessDemo', 'createAudioClipEditor'],
    ['element/view/audio-clip', 'AudioClipDemo', 'loadAudioClipEditor'],
  ])('links the Audio %s demo while retaining its API reference', async (page, demo, api) => {
    const filename = `doc/src/content/docs/audio/${page}.mdx`;
    const source = await readFile(path.join(root, filename), 'utf8');
    const canonical = `https://docs.example.test/WebMusic/audio/${page}/`;
    const result = await extractAgentMarkdown(source, {root, filename, canonical, extension: audioBridgeContext});
    expect(result.body).toContain(`[Interactive example on the documentation page](${canonical})`);
    expect(result.body).toContain(api);
    expect(result.body).not.toContain(`<${demo}`);
  });

  it('preserves static HTML tables and rewrites links without rewriting fenced application HTML', async () => {
    const source = document('<details>\n<summary>Details</summary>\n\n```html\n<a href="/application">Open</a>\n```\n\n<table><tbody><tr><td><a href="/score/">Score</a></td></tr></tbody></table>\n\n</details>');
    const result = await extractAgentMarkdown(source, {resolveLink: (url) => `https://example.test/WebMusic${url}`});
    expect(result.body).toContain('<a href="/application">Open</a>');
    expect(result.body).toContain('<a href="https://example.test/WebMusic/score/">Score</a>');
  });

  it.each([
    ['computed export', 'export const code = (() => "should not run")();'],
    ['interpolated export', 'export const code = `hello ${process.env.USER}`;'],
    ['unknown component', 'import Unknown from "./Unknown.astro";\n\n<Unknown />'],
    ['computed content', '{1 + 2}'],
    ['computed HTML', '<table id={"computed"} />'],
    ['private raw import', 'import notes from "../../.agents/STATUS.md?raw";'],
    ['executable export', 'export default function run() { return "x"; }'],
  ])('rejects %s with the owning file in its diagnostic', async (_, source) => {
    await expect(extractAgentMarkdown(document(source), {filename: 'test.mdx'})).rejects.toThrow(/test\.mdx:/);
  });
});

describe('agent context release and output contracts', () => {
  it('declares only explicitly public routes without requiring private notes', async () => {
    const directory = await temp();
    for (const relative of ['index.mdx', 'quick-start.mdx', 'architecture.mdx', 'headless.mdx', 'optional-libraries.mdx', 'unlisted.mdx', 'score/api/index.mdx', 'agent-toolkit/index.mdx', 'audio/api.mdx', 'bridge/index.mdx', '.private/secrets.mdx']) {
      await write(directory, `doc/src/content/docs/${relative}`, document('Public content'));
    }
    await write(directory, 'doc/shared/ui-presenter-catalog.ts', 'export const UI_PRESENTER_CATALOG = [];\nexport const UI_OBJECT_FAMILIES = [];');
    await write(directory, 'doc/shared/ui-catalog.ts', 'export const UI_COMPOSITION_CATALOG = [];');
    const routes = await declaredAgentContextPaths({root: directory});
    expect([...routes]).toEqual(expect.arrayContaining(['/llms.txt', '/llms-full.txt', '/llms-components.txt', '/llms-patterns.txt', '/agent-context/manifest.json', '/agent-context/catalog.json', '/agent-context/agent-toolkit/index.md', '/agent-context/index.md', '/agent-context/quick-start.md', '/agent-context/architecture.md', '/agent-context/headless.md', '/agent-context/optional-libraries.md', '/agent-context/score/api/index.md']));
    expect([...routes].some((route) => /audio|bridge|private|unlisted/.test(route))).toBe(false);
    const development = await declaredAgentContextPaths({root: directory, extension: audioBridgeContext});
    expect([...development]).toEqual(expect.arrayContaining(['/agent-context/audio/api.md', '/agent-context/bridge/index.md']));
    expect([...development].some((route) => /private/.test(route))).toBe(false);
    expect([...development]).not.toContain('/agent-context/ui/index.md');
  });

  it('refuses symlinked documentation instead of exposing another directory', async () => {
    const directory = await temp();
    await write(directory, 'doc/src/content/docs/index.mdx', document('Public content'));
    await symlink(path.join(directory, 'doc/src/content/docs/index.mdx'), path.join(directory, 'doc/src/content/docs/linked.mdx'));
    await expect(declaredAgentContextPaths({root: directory})).rejects.toThrow(/symbolic link/);
  });

  it('fails when runtime code changes without a package version change', async () => {
    const {directory, baseline} = await releaseFixture();
    await expect(verifyReleaseBaseline({root: directory, baseline})).resolves.toEqual(baseline);
    await write(directory, 'package/src/index.ts', 'export const value = 2;\n');
    await expect(verifyReleaseBaseline({root: directory, baseline})).rejects.toThrow(/unchanged package versions are insufficient/);
  });

  it('allows development dependency changes, formatting and top-level key ordering only', async () => {
    const {directory, manifest, baseline} = await releaseFixture();
    for (const devDependencies of [{vitest: '^4.1.11'}, {vitest: '^5.0.0', typescript: '^5.9.3'}, {}]) {
      const reordered = {version: manifest.version, name: manifest.name, devDependencies, exports: manifest.exports, dependencies: manifest.dependencies};
      await write(directory, 'package/package.json', JSON.stringify(reordered));
      await expect(verifyReleaseBaseline({root: directory, baseline})).resolves.toEqual(baseline);
    }
    await write(directory, 'package/package.json', json(manifest));
    await expect(verifyReleaseBaseline({root: directory, baseline})).resolves.toEqual(baseline);
  });

  it.each([
    ['runtime dependencies', {dependencies: {parser: '^2.0.0'}}],
    ['optional dependencies', {optionalDependencies: {engine: '^1.0.0'}}],
    ['peer dependencies', {peerDependencies: {react: '^19.0.0'}}],
    ['export targets', {exports: {'.': {import: './dist/other.js', default: './dist/index.cjs'}}}],
    ['conditional export ordering', {exports: {'.': {default: './dist/index.cjs', import: './dist/index.js'}}}],
    ['package version', {version: '0.2.0'}],
    ['package name', {name: '@webmusic/renamed'}],
    ['package scripts', {scripts: {build: 'tsup'}}],
    ['unknown manifest fields', {futureContract: {enabled: true}}],
  ])('rejects changed %s even alongside a development dependency update', async (_label, changes) => {
    const {directory, manifest, baseline} = await releaseFixture();
    await expect(verifyReleaseBaseline({root: directory, baseline})).resolves.toEqual(baseline);
    await write(directory, 'package/package.json', json({...manifest, ...changes, devDependencies: {vitest: '^5.0.0'}}));
    await expect(verifyReleaseBaseline({root: directory, baseline})).rejects.toThrow(/release baseline mismatch/);
  });

  it('generates deterministic references for root and Pages deployments', async () => {
    const plain = await generateAgentContext({root, extension: audioBridgeContext, site: 'https://docs.example.test', base: '/'});
    const repeated = await generateAgentContext({root, extension: audioBridgeContext, site: 'https://docs.example.test', base: '/'});
    const pages = await generateAgentContext({root, extension: audioBridgeContext, site: 'https://docs.example.test', base: '/WebMusic/'});
    expect([...plain.files]).toEqual([...repeated.files]);
    expect(pages.files.get('llms.txt')).toContain('https://docs.example.test/WebMusic/agent-context/quick-start.md');
    expect(plain.files.get('llms.txt')).toContain('https://docs.example.test/agent-context/quick-start.md');
    expect(pages.files.get('agent-context/quick-start.md')).toContain('https://docs.example.test/WebMusic/mxl/Arabesque%20No.1.mxl');
    expect(pages.files.has('agent-context/uikit/catalog.md')).toBe(false);
    expect(pages.files.get('agent-context/uikit/values.md')).toContain('[Interactive example on the documentation page]');
    expect(pages.files.get('agent-context/uikit/api.md')).toContain('`@webmusic/ui/status`');
    expect(pages.files.get('agent-context/score/api/play.md')).toContain('renderScoreToBuffer');
    for (const tag of ['audio-meter', 'audio-level', 'audio-spectrum', 'audio-oscilloscope', 'audio-transient']) {
      const page = pages.files.get(`agent-context/audio/element/analyze/${tag}.md`);
      expect(page).toContain('[Interactive example on the documentation page]');
      expect(page).not.toContain('<AudioAnalyzeFeaturePlayground');
    }
    for (const route of ['score/element/play/score-effect', 'audio/element/play/audio-effect', 'bridge/modular-composition']) {
      const page = pages.files.get(`agent-context/${route}.md`);
      expect(page).toContain(`[Interactive example on the documentation page](https://docs.example.test/WebMusic/${route}/)`);
      expect(page).not.toContain('<ModularCompositionDemo');
      expect(page).not.toContain('<EffectDemo');
      expect(page).not.toContain('<ModularModulationDemo');
      expect(page).not.toContain('<ModularProjectDemo');
    }
    expect(pages.files.get('agent-context/bridge/modular-composition.md')).toContain('## Save and edit a project');
    expect(pages.files.get('agent-context/bridge/modular-composition.md')).toContain('## Sound and modulation');
    const sourcePackages = {
      '@webmusic/kernel': 'packages/kernel',
      '@webmusic/ui': 'packages/ui',
      '@webmusic/score': 'packages/score',
      '@webmusic/audio': 'packages/audio',
      '@webmusic/bridge': 'packages/bridge',
    };
    const sourceVersions = Object.fromEntries(await Promise.all(Object.entries(sourcePackages).map(async ([name, directory]) => {
      const manifest = JSON.parse(await readFile(path.join(root, directory, 'package.json'), 'utf8'));
      return [name, manifest.version];
    })));
    expect(pages.manifest.sourceSnapshot.packages).toEqual(sourceVersions);
    expect(pages.manifest.sourceSnapshot.adapter).toBe('source');
    expect(pages.manifest.mode).toBeUndefined();
    expect(pages.manifest.release).toBeUndefined();
    expect(pages.manifest.sourceSnapshot.revision).toMatch(/^[a-f0-9]{64}$/);
    expect(pages.files.get('llms.txt')).toContain('Source snapshot');
    expect(pages.files.get('llms.txt')).not.toContain('current verified release');
    expect(pages.manifest.inputs.every((input) => !input.source.includes('.agents/') && !input.source.endsWith('/AGENTS.md'))).toBe(true);
    expect([...await declaredAgentContextPaths({root, extension: audioBridgeContext})].sort()).toEqual([...pages.files.keys()].map((name) => `/${name}`).sort());
  }, 30_000);

  it('fingerprints unreleased source and version changes without accepting them as a release', async () => {
    const directory = await temp();
    const owners = ['packages/kernel', 'packages/ui', 'packages/score', 'packages/audio', 'packages/bridge'];
    for (const owner of owners) {
      await write(directory, `${owner}/package.json`, json({name: owner, version: '0.1.0'}));
      await write(directory, `${owner}/src/index.ts`, 'export const value = 1;');
    }
    const before = await audioBridgeContext.inspectSources(directory);
    await write(directory, 'packages/audio/src/index.ts', 'export const value = 2;');
    const after = await audioBridgeContext.inspectSources(directory);
    expect(after.sourceSnapshot.revision).not.toBe(before.sourceSnapshot.revision);
    expect(after.packages.map(({version}) => version)).toEqual(before.packages.map(({version}) => version));
    await write(directory, 'packages/audio/package.json', json({name: 'packages/audio', version: '0.2.0'}));
    const versioned = await audioBridgeContext.inspectSources(directory);
    expect(versioned.sourceSnapshot.packages['packages/audio']).toBe('0.2.0');
    expect(versioned.sourceSnapshot.revision).not.toBe(after.sourceSnapshot.revision);
    await expect(generateAgentContext({root: directory})).rejects.toThrow(/release mapping/);
  });

  it('generates from public inputs without Git history or private maintainer notes', async () => {
    const directory = await temp();
    const sources = [
      'LICENSE',
      'doc/src/content/docs',
      'doc/shared/ui-presenter-catalog.ts', 'doc/shared/ui-catalog.ts',
      'doc/src/components/quick-start-player-client.ts',
      'doc/src/components/bridges/bridge-composition-client.ts',
      'doc/src/components/bridges/independent-loops-client.ts',
      'doc/src/components/headless/arabesque-score.ts',
      'doc/src/components/headless/arabesque-audio.ts',
      'doc/scripts/agent-context.mjs',
      'doc/scripts/agent-context-catalog.mjs',
      'doc/scripts/agent-context-release.mjs',
      'doc/scripts/agent-context-audio-bridge.mjs',
      'scripts/element-composition-policy.mjs', 'scripts/package-policy.mjs',
      ...['packages/kernel', 'packages/ui', 'packages/score', 'packages/audio', 'packages/bridge'].flatMap((name) => [`${name}/src`, `${name}/package.json`]),
    ];
    for (const source of sources) {
      await mkdir(path.dirname(path.join(directory, source)), {recursive: true});
      await cp(path.join(root, source), path.join(directory, source), {recursive: true});
    }
    const generated = await generateAgentContext({root: directory, extension: audioBridgeContext});
    expect(generated.files.get('agent-context/quick-start.md')).toContain('mountQuickStartStatus');
    expect(generated.files.has('llms.txt')).toBe(true);
    expect(generated.manifest.inputs.some((input) => input.source.startsWith('.'))).toBe(false);
    await write(directory, 'doc/scripts/agent-context-catalog.mjs', '// A reviewed recipe selection change.\n');
    const pagePath = 'doc/src/content/docs/index.mdx';
    const importerPath = 'doc/src/content/docs/quick-start.mdx';
    const unchangedImporter = await readFile(path.join(directory, importerPath), 'utf8');
    const helperPath = 'doc/src/components/quick-start-player-client.ts';
    const runtimePath = 'packages/score/src/play/element/score-player.ts';
    const editedPage = `${await readFile(path.join(directory, pagePath), 'utf8')}\nFresh reference revision.\n`;
    await write(directory, pagePath, editedPage);
    await write(directory, helperPath, 'export const freshRawHelper = true;\n');
    const editedRuntime = `${await readFile(path.join(directory, runtimePath), 'utf8')}\n// Fresh runtime revision.\n`;
    await write(directory, runtimePath, editedRuntime);
    const fresh = await generateAgentContext({root: directory, extension: audioBridgeContext});
    expect(fresh.manifest.documentationRevision).not.toBe(generated.manifest.documentationRevision);
    expect(fresh.manifest.sourceSnapshot.revision).not.toBe(generated.manifest.sourceSnapshot.revision);
    expect(fresh.files.get('agent-context/index.md')).toContain('Fresh reference revision.');
    expect(await readFile(path.join(directory, importerPath), 'utf8')).toBe(unchangedImporter);
    expect(fresh.files.get('agent-context/quick-start.md')).toContain('freshRawHelper');
    expect(fresh.files.get(`agent-context/source/${runtimePath}.txt`)).toBe(editedRuntime);
    await rm(path.join(directory, helperPath));
    await symlink(path.join(directory, 'LICENSE'), path.join(directory, helperPath));
    await expect(extractAgentMarkdown(unchangedImporter, {root: directory, filename: importerPath})).rejects.toThrow(/does not follow symbolic links/);
  });

  it('separates task discovery, complete references, components and focused patterns', async () => {
    const {files, manifest} = await generateAgentContext({root, extension: audioBridgeContext});
    const full = files.get('llms-full.txt');
    const patterns = files.get('llms-patterns.txt');
    const bundles = Object.fromEntries(manifest.bundles.map((bundle) => [bundle.id, bundle]));
    expect(bundles.full.pages).toEqual(manifest.pages.map(({output}) => output));
    for (const page of manifest.pages) expect(full).toContain(files.get(page.output));
    expect(bundles.components.pages).toContain('agent-context/score/headless/play/score-player.md');
    expect(bundles.components.pages).toContain('agent-context/audio/headless/view/audio-clip-editor.md');
    expect(bundles.components.pages).toContain('agent-context/uikit/values.md');
    expect(bundles.components.pages).not.toContain('agent-context/score/api/io.md');
    expect(bundles.patterns.sections.find(({title}) => title === 'Style a custom music interface').headings).toContain('Shared roles');
    expect(patterns).toContain('<score-view input="#shared-player">');
    expect(patterns).toContain('## Customize With Hooks');
    expect(patterns).toContain('## Parse in a Worker');
    expect(patterns).not.toContain('## API Reference — @webmusic/score/io');
    expect(patterns).not.toContain('| `.resolvedScore`');
    expect(files.get('llms.txt')).toContain('## Load, parse and export music');
    expect(files.get('llms.txt')).toContain('## Display and edit audio waveforms and spectral data');
    const scoreEdit = files.get('llms.txt').split('## Display and edit scores, pitches and application state')[1]?.split('\n## ')[0] ?? '';
    for (const page of ['score/element/view/score-view.md', 'score/headless/view/score-editor.md', 'score/api/view.md']) expect(scoreEdit).toContain(`agent-context/${page}`);
    expect(patterns).toContain('## Data and editing');
    for (const page of manifest.pages) {
      expect(files.get('llms.txt').split(`](${page.url})`).length - 1).toBe(1);
    }
  });

  it('preserves fenced details examples while excluding actual member-table details in patterns', () => {
    const source = '## Setup\n\n```html\n<details>Application content</details>\n```\n\n<details class="component-section">\n<summary>API</summary>\n\nMember table\n</details>\n\n## Next\n';
    expect(patternSections(source, ['Setup'], 'test.md')).toBe('## Setup\n\n```html\n<details>Application content</details>\n```');
    expect(() => patternSections(source, ['Renamed'], 'test.md')).toThrow('test.md: missing curated pattern heading Renamed');
  });

  it('links stable component IDs to verified owning sources and contracts', async () => {
    const {files, manifest} = await generateAgentContext({root, extension: audioBridgeContext});
    const catalog = JSON.parse(files.get(manifest.catalog));
    expect(catalog.license).toEqual({id: 'Apache-2.0', output: 'agent-context/LICENSE.txt'});
    expect(files.get(catalog.license.output)).toBe(await readFile(path.join(root, 'LICENSE'), 'utf8'));
    expect(catalog.stylesFormat).toBe('public-documentation');
    const player = catalog.components.find(({id}) => id === 'element/score-player');
    expect(player.docs).toEqual(['agent-context/score/element/play/score-player.md']);
    expect(player.source).toEqual(['agent-context/source/packages/score/src/play/element/score-player.ts.txt']);
    expect(files.get(player.source[0])).toBe(await readFile(path.join(root, 'packages/score/src/play/element/score-player.ts'), 'utf8'));
    expect(catalog.components.find(({id}) => id === 'headless/score-player').styles).toEqual([]);
    expect(catalog.components.find(({id}) => id === 'headless/audio/audio-clip-player').source).toEqual(['agent-context/source/packages/audio/src/play/headless/player.ts.txt']);
    expect(catalog.components.find(({id}) => id === 'headless/audio/audio-clip-editor')).toMatchObject({
      docs: ['agent-context/audio/headless/view/audio-clip-editor.md'],
      source: ['agent-context/source/packages/audio/src/view/headless/audio-clip-editor.ts.txt'], styles: [],
    });
    expect(catalog.components.some(({id}) => id === 'element/audio-document' || id === 'element/score-document')).toBe(false);
    expect(catalog.components.find(({id}) => id === 'headless/bridge/score-audio-session').docs).toEqual(['agent-context/bridge/headless/score-audio-session.md']);
    expect(catalog.components.some(({id}) => id === 'headless/envelope-controller')).toBe(false);
    expect(catalog.components.find(({id}) => id === 'element/audio-view').docs).toEqual(['agent-context/audio/element/view/audio-view.md']);
    expect(catalog.components.find(({id}) => id === 'element/audio-meter')).toMatchObject({
      docs: ['agent-context/audio/element/analyze/audio-meter.md'],
      source: ['agent-context/source/packages/audio/src/analyze/element/audio-meter.ts.txt'],
    });
    expect(catalog.components.find(({id}) => id === 'element/score-rack-part').styles).toEqual([]);
    expect(catalog.components.find(({id}) => id === 'ui/status')).toMatchObject({docs: ['agent-context/uikit/api.md'], styles: expect.arrayContaining(['agent-context/uikit/theming.md'])});
    // Kernel's Headless classes are catalogued with their owning module (DEC-174).
    expect(catalog.components.find(({id}) => id === 'headless/kernel/session-transport')).toMatchObject({kind: 'headless', docs: ['agent-context/kernel/headless/session-transport.md'], source: ['agent-context/source/packages/kernel/src/session.ts.txt']});
    expect(catalog.components.find(({id}) => id === 'ui/controls').docs).toEqual(['agent-context/uikit/values.md']);
    for (const output of manifest.outputs) expect(digest(files.get(output.path))).toBe(output.sha256);
    expect(() => assertPublicRuntimeSource('.agents/STATUS.md', {packages: [{directory: 'packages/ui'}]})).toThrow(/outside verified runtime/);
    expect(() => assertPublicRuntimeSource('packages/ui/src/../private.ts', {packages: [{directory: 'packages/ui'}]})).toThrow(/outside verified runtime/);
  });

  it('verifies emitted bytes, the base and real built link targets', async () => {
    const directory = await temp();
    const files = new Map([['llms.txt', '[Score](https://docs.example.test/WebMusic/score/)\n']]);
    const generated = {files, manifest: {site: 'https://docs.example.test', base: '/WebMusic/', pages: []}};
    await write(directory, 'llms.txt', files.get('llms.txt'));
    await expect(verifyAgentContextOutput(directory, generated)).rejects.toMatchObject({
      name: 'Error',
      message: 'llms.txt: generated link has no built target: https://docs.example.test/WebMusic/score/',
      cause: {code: 'ENOENT', path: path.join(directory, 'score/index.html')},
    });
    await write(directory, 'score/index.html', '<h1>Score</h1>');
    await expect(verifyAgentContextOutput(directory, generated)).resolves.toBeUndefined();
    files.set('llms.txt', '<a href="https://docs.example.test/WebMusic/missing/">Missing</a>\n');
    await write(directory, 'llms.txt', files.get('llms.txt'));
    await expect(verifyAgentContextOutput(directory, generated)).rejects.toThrow(/no built target/);
    files.set('llms.txt', '[Score](https://docs.example.test/score/)\n');
    await write(directory, 'llms.txt', files.get('llms.txt'));
    await expect(verifyAgentContextOutput(directory, generated)).rejects.toThrow(/escapes documentation base/);
    await write(directory, 'llms.txt', 'stale');
    await expect(verifyAgentContextOutput(directory, generated)).rejects.toThrow(/output mismatch/);
  });

  it('retains the missing-file cause when a canonical page was not built', async () => {
    const directory = await temp();
    const generated = {files: new Map(), manifest: {pages: [{route: '/score/', canonical: 'https://docs.example.test/score/'}]}};
    await expect(verifyAgentContextOutput(directory, generated)).rejects.toMatchObject({
      name: 'Error',
      message: 'Agent context canonical page has no built target: https://docs.example.test/score/',
      cause: {code: 'ENOENT', path: path.join(directory, 'score/index.html')},
    });
  });

  it('uses only listening-server origins for local context when site is unset', async () => {
    const integration = agentContext({extension: audioBridgeContext});
    integration.hooks['astro:config:done']({config: {root: new URL('../', import.meta.url), base: '/WebMusic/', server: {port: 4321}}});
    let middleware;
    const server = {
      resolvedUrls: {local: ['http://127.0.0.1:4322/', 'http://localhost:4322/'], network: []},
      httpServer: {address: () => ({address: '127.0.0.1', port: 4322})},
      middlewares: {use: (handler) => { middleware = handler; }},
    };
    await integration.hooks['astro:server:setup']({server});
    const query = async (headers) => {
      let result;
      await middleware({url: '/WebMusic/llms.txt', headers}, {setHeader() {}, end: (value) => { result = value; }}, (error) => { throw error ?? new Error('Expected generated context'); });
      return result;
    };
    expect(await query({host: 'localhost:4322'})).toContain('http://localhost:4322/WebMusic/agent-context/audio/index.md');
    const hostile = await query({host: 'attacker.example/path', 'x-forwarded-host': 'attacker.example', 'x-forwarded-proto': 'https'});
    expect(hostile).toContain('http://127.0.0.1:4322/WebMusic/agent-context/audio/index.md');
    expect(hostile).not.toContain('attacker.example');
    server.resolvedUrls = undefined;
    expect(await query({host: 'attacker.example'})).toContain('http://localhost:4322/WebMusic/agent-context/audio/index.md');
  });

  describe('development generated-file middleware', () => {
    const setup = async () => {
      const integration = agentContext({extension: audioBridgeContext});
      integration.hooks['astro:config:done']({config: {root: new URL('../', import.meta.url), site: 'https://docs.example.test', base: '/WebMusic/'}});
      let middleware;
      await integration.hooks['astro:server:setup']({server: {middlewares: {use: (handler) => { middleware = handler; }}}});
      return async (url) => {
        const headers = {};
        let result;
        let nextCalled = false;
        const response = {setHeader: (key, value) => { headers[key] = value; }, end: (contents) => { result = contents; }};
        await middleware({url}, response, (error) => { if (error) throw error; nextCalled = true; });
        return {headers, result, nextCalled};
      };
    };

    // Each route triggers a fresh full generation. Keep independent HTTP
    // contracts separately timed instead of combining seven generations.
    it.each([
      '/WebMusic/llms.txt',
      '/WebMusic/llms-full.txt',
      '/WebMusic/llms-components.txt',
      '/WebMusic/llms-patterns.txt',
      '/WebMusic/agent-context/catalog.json',
      '/WebMusic/agent-context/agent-toolkit/agents-md.md',
      '/llms.txt',
    ])('serves %s with the configured base and no-store headers', async (url) => {
      const query = await setup();
      const {headers, result, nextCalled} = await query(url);
      expect(nextCalled).toBe(false);
      expect(result).toBeTruthy();
      expect(headers['Content-Type']).toBe(url.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8');
      expect(headers['Cache-Control']).toBe('no-store');
      if (url.endsWith('/llms.txt')) {
        expect(result).toContain('https://docs.example.test/WebMusic/agent-context/quick-start.md');
      }
    });

    it('passes unrelated requests to the next middleware', async () => {
      const query = await setup();
      const {headers, result, nextCalled} = await query('/unrelated/');
      expect(nextCalled).toBe(true);
      expect(result).toBeUndefined();
      expect(headers).toEqual({});
    });
  });
});
