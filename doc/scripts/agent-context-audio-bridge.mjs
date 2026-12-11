import {createHash} from 'node:crypto';
import {readFile, readdir, realpath} from 'node:fs/promises';
import path from 'node:path';
import {packageDirectories} from '../../scripts/package-policy.mjs';
import {releaseBaseline} from './agent-context-release.mjs';

const digest = (value) => createHash('sha256').update(value).digest('hex');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const headlessSources = {
  'play/audio-player': ['audio-player'],
  'play/audio-clip-player': ['player'],
  'play/audio-mixer': ['mixer'],
  'play/audio-playlist': ['playlist'],
  'play/audio-recorder': ['recorder'],
  'play/effects': ['effects'],
  'play/engines': ['engines/buffer-engine', 'engines/media-engine'],
  'analyze/audio-analysis-session': ['session'],
  'analyze/realtime-analyzer': ['realtime'],
  'analyze/audio-meter': ['meter', 'meter-display'],
  'view/audio-clip-editor': ['audio-clip-editor'],
  'view/audio-timeline': ['timeline', 'binding'],
  'view/live-projection': ['live'],
  'view/view-models': ['audio-view', 'waveform', 'spectrogram'],
};

/** Each Kernel Headless page's owning module (DEC-174). */
const kernelHeadlessSources = Object.freeze({
  'analyser-meter': 'meter', 'event-emitter': 'events', 'graph-module': 'module/graph-module', 'insert-chain': 'effect-chain',
  'module-context': 'module/context', 'module-project-runtime': 'module/project-runtime', 'param-handle': 'module/parameter',
  'processor-module': 'processor/module', 'sequence-player': 'sequence/player', 'session-transport': 'session',
  'transport-clock': 'transport', 'web-music-element': 'elements',
});

async function inspectSources(root) {
  const expected = releaseBaseline.packages.map(({directory}) => directory);
  if (JSON.stringify(packageDirectories) !== JSON.stringify(expected)) throw new Error('Agent context must cover exactly the packages of the release baseline.');
  root = await realpath(root);
  const read = async (relative) => {
    const filename = path.join(root, relative);
    if (await realpath(filename) !== filename) throw new Error(`Agent context rejects symbolic links: ${relative}`);
    return readFile(filename, 'utf8');
  };
  const walk = async (directory, prefix = '') => {
    const result = [];
    for (const entry of (await readdir(path.join(root, directory, prefix), {withFileTypes: true})).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      if (entry.isSymbolicLink()) throw new Error(`Agent context rejects symbolic links: ${directory}/${prefix}${entry.name}`);
      if (entry.name.startsWith('.')) continue;
      const relative = `${prefix}${entry.name}`;
      if (entry.isDirectory()) result.push(...await walk(directory, `${relative}/`));
      else if (entry.isFile()) result.push(relative);
    }
    return result;
  };
  const packages = [];
  for (const directory of expected) {
    const manifest = JSON.parse(await read(`${directory}/package.json`));
    const contract = Object.fromEntries(Object.keys(manifest).filter((key) => key !== 'devDependencies').sort().map((key) => [key, manifest[key]]));
    const sources = [];
    const filenames = await walk(`${directory}/src`);
    // Each request fingerprints fresh checked bytes. Bounded concurrent reads
    // avoid a filesystem round trip per source while retaining sorted output.
    for (let index = 0; index < filenames.length; index += 16) {
      sources.push(...await Promise.all(filenames.slice(index, index + 16).map(async (filename) =>
        [filename, digest(await read(`${directory}/src/${filename}`))])));
    }
    packages.push({directory, name: manifest.name, version: manifest.version, manifestSha256: digest(json(contract)), sourceSha256: digest(json(sources))});
  }
  return {packages, sourceSnapshot: {
    adapter: 'source', revision: digest(json(packages)),
    packages: Object.fromEntries(packages.map(({name, version}) => [name, version])),
    fingerprints: packages,
    verification: 'working-tree-source-and-manifest-sha256',
    releaseComparison: {commit: releaseBaseline.commit, packages: Object.fromEntries(releaseBaseline.packages.map((baseline) => {
      const actual = packages.find(({directory}) => directory === baseline.directory);
      return [baseline.name, Object.keys(baseline).every((key) => actual[key] === baseline[key])];
    }))},
  }};
}

// The documentation context of this checkout: every page of the five packages,
// the source snapshot it was built from, and how each package compares with
// the last release (the baseline in agent-context-release.mjs).
export const audioBridgeContext = Object.freeze({
  pageRoots: ['audio', 'bridge'],
  inputs: ['doc/scripts/agent-context-audio-bridge.mjs'],
  rawInputs: [
    'doc/src/components/bridges/bridge-composition-client.ts',
    'doc/src/components/bridges/independent-loops-client.ts',
    'doc/src/components/headless/arabesque-score.ts',
    'doc/src/components/headless/arabesque-audio.ts',
  ],
  htmlElements: ['kbd'],
  demoComponents: [
    'AudioAnalysisDemo', 'AudioAnalysisTimelinePlayground', 'AudioAnalysisViewDemo',
    'HlAudioPlayerDemo', 'HlAudioClipPlayerDemo', 'HlAudioMixerDemo', 'HlAudioPlaylistDemo', 'HlAudioRecorderDemo', 'HlEffectsDemo', 'HlBufferEngineDemo',
    'HlAudioAnalysisSessionDemo', 'HlRealtimeAnalyzerDemo', 'HlAudioMeterControllerDemo', 'HlAudioTimelineDemo', 'HlLiveProjectionDemo', 'HlViewModelsDemo',
    'AudioPlayerDemo', 'AudioRecorderDemo', 'AudioMicrophoneDemo', 'AudioPanelDemo', 'AudioClipSummaryPlayground',
    'AudioCustomStyleDemo', 'AudioHistogramPlayground',
    'AudioClipEditorHeadlessDemo', 'AudioClipDemo',
    'AudioLivePlayground', 'AudioMixerDemo',
    'AudioPlaylistPlayground', 'AudioViewDemo', 'AudioWorkbenchDemo',
    'MultibandWaveformDemo', 'WaveformExamplesDemo', 'IndependentLoopsDemo', 'ScoreAudioSessionDemo',
    'ComponentMountDemo',
  ],
  componentInventories: ['/audio/element/', '/audio/headless/'],
  sourceScope: 'Selected owning implementation files from the identified source snapshot. Package version labels do not establish release compatibility; imports and internal selectors are not public entries.',
  owner: (relative) => relative.startsWith('audio/') ? '@webmusic/audio' : relative.startsWith('bridge/') ? '@webmusic/bridge' : null,
  inspectSources,
  provenance: ({sourceSnapshot}, owner) => {
    const versions = owner ? {[owner]: sourceSnapshot.packages[owner]} : sourceSnapshot.packages;
    const release = releaseBaseline.packages[0].version;
    const changed = Object.entries(sourceSnapshot.releaseComparison.packages).filter(([name, same]) => !same && (!owner || name === owner)).map(([name]) => name);
    const comparison = changed.length
      ? `Changed since the ${release} release: ${changed.join(', ')}; the published ${release} packages may lack what these pages describe, so match the installed exports and declarations.`
      : `Equal to the ${release} release.`;
    return `Source snapshot ${sourceSnapshot.revision}: ${Object.entries(versions).map(([name, version]) => `${name}@${version}`).join(', ')}. ${comparison} The manifest records the comparison package by package.`;
  },
  components(pages, record) {
    return pages.flatMap((page) => {
      const kernel = /^\/kernel\/headless\/([^/]+)\/$/.exec(page.route);
      if (kernel) {
        const module = kernelHeadlessSources[kernel[1]];
        if (!module) throw new Error(`Agent context has no reviewed source mapping: ${page.route}`);
        return [record(`headless/kernel/${kernel[1]}`, 'headless', page, [`platform/kernel/src/${module}.ts`], {styles: false})];
      }
      if (page.route === '/bridge/headless/score-audio-session/') return [record('headless/bridge/score-audio-session', 'headless', page, ['session', 'audio-participant'].map((name) => `bridges/score-audio/src/${name}.ts`), {styles: false})];
      const match = /^\/audio\/headless\/(play|analyze|view)\/([^/]+)\/$/.exec(page.route);
      if (!match) return [];
      const [, family, name] = match;
      const modules = headlessSources[`${family}/${name}`];
      if (!modules) throw new Error(`Agent context has no reviewed source mapping: ${page.route}`);
      return [record(`headless/audio/${name}`, 'headless', page, modules.map((module) => `packages/audio/src/${family}/headless/${module}.ts`), {styles: false})];
    });
  },
  functionalIndexGroup({route}) {
    if (route.startsWith('/bridge/')) return 'Coordinate Score and Audio';
    if (route === '/audio/api/io/') return 'Load, decode and write audio';
    if (/^\/audio\/(?:element|headless|api)\/play\//.test(route)) return 'Play audio, record and mix';
    if (/^\/audio\/(?:element|headless|api)\/view\//.test(route)) return 'Display and edit audio waveforms and spectral data';
    if (/^\/audio\/(?:element|headless|api)\/analyze\//.test(route)) return 'Analyze audio and follow playback';
    return undefined;
  },
  patterns: [
    {title: 'Play a decoded audio clip from custom UI', page: 'audio/headless/play/audio-clip-player.mdx', sections: ['Import', 'Ownership and the tap', 'Scratch sessions']},
    {title: 'Attach an audio waveform and choose its interaction', page: 'audio/element/view/audio-view.mdx', sections: ['Three ways in', 'Dragging and seeking']},
    {title: 'Edit an audio document and audition committed revisions', page: 'audio/element/view/audio-clip.mdx', sections: ['Import', 'Data and editing', 'Playback']},
    {title: 'Coordinate Score and Audio from one session', page: 'bridge/composition.mdx', sections: ['Setup in your application', 'Three integration choices in one session', 'Independent loop lengths']},
  ],
  serverOrigin(server, request) {
    const origins = [...(server.resolvedUrls?.local ?? []), ...(server.resolvedUrls?.network ?? [])].flatMap((value) => {
      try {
        const url = new URL(value);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password && !url.search && !url.hash ? [url.origin] : [];
      } catch { return []; }
    });
    const known = origins.find((origin) => new URL(origin).host === request.headers?.host);
    if (known || origins.length) return known ?? origins[0];
    const address = server.httpServer?.address();
    const port = typeof address === 'object' && address ? address.port : 4321;
    return `${server.config?.server?.https ? 'https' : 'http'}://localhost:${Number.isInteger(port) && port > 0 && port <= 65535 ? port : 4321}`;
  },
});
