// @vitest-environment jsdom
import {afterEach, describe, expect, it, vi} from 'vitest';
import {parseModuleProject} from '@webmusic/kernel/module';
import {moduleRecord} from '../../../test/module-text';
import {Duration, Pitch, Rational, Score, ScoreBuilder, VoiceId} from '@webmusic/score';
import {serializeMIDI} from '@webmusic/score/io/formats';
import {
  componentAssetDataUri, componentAssetMediaType, componentStandaloneModuleSource, componentStandalonePageSource, embeddedProcessorPlugin,
  resolveComponentAsset,
} from '../src/component';

const object = (id: string, name: string, args = '') => moduleRecord(id, `${name} ${args}`);
const project = (extra: object = {}) => parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'arabesque-controls', contexts: [{id: 'root'}],
  assets: [{id: 'midi', uri: 'midi/Arabesque%20No.1.mid'}, {id: 'wav', uri: 'wav/Arabesque%20No.1.wav'}],
  session: {positionSeconds: 12, rate: 1},
  modules: [object('size', 'dial', '0 100'),
    {id: 'synth', contextId: 'root', plugin: {id: 'webmusic.reference.poly-synth', version: '1.0.0'}, config: {}},
    {id: 'gate', contextId: 'root', plugin: {id: 'example.gate', version: '1.0.0'}, config: {}}],
  ...extra});

/** A stand-in for the browser bundle: it records what the exported code asks of it. */
const runtime = `var WebMusicComponent = {
  defineComponentElement: (tag, project, options) => { globalThis.__defined.push({tag, project, options}); return 'constructor of ' + tag; },
  embeddedProcessorPlugin: (definition, worklet) => ({embedded: definition.id, worklet}),
}; /* a string that would end a script element: "</script>" and "<!--" */`;
const synth = {definition: {id: 'webmusic.reference.poly-synth', version: '1.0.0', noteInput: true, audioOutputs: [{id: 'output', channels: 2}]}, worklet: 'registerProcessor("x", class {}); // </script>'};
const midi = 'data:audio/midi;base64,TVRoZA==';

interface Defined { tag: string; project: ReturnType<typeof project>; options?: {extra?: unknown[]; embedded?: Record<string, string>} }
const defined = (): Defined[] => (globalThis as unknown as {__defined: Defined[]}).__defined;
afterEach(() => { vi.restoreAllMocks(); });
function reset() { (globalThis as unknown as {__defined: Defined[]}).__defined = []; }

describe('a component complete in one page (DEC-095)', () => {
  it('carries the runtime, the project from its beginning, its assets and its processors', () => {
    reset();
    const page = componentStandalonePageSource(project(), {
      tag: 'arabesque-controls', title: 'A <b>', runtime, assets: {'midi/Arabesque%20No.1.mid': midi}, processors: [synth],
    });
    expect(page).toContain('<arabesque-controls></arabesque-controls>');
    expect(page).toContain('<title>A &lt;b></title>');
    expect(page).not.toContain('cdn.jsdelivr.net');
    // Only the two script elements end: nothing inside them closes one early.
    expect(page.match(/<\/script>/g)).toHaveLength(2);
    expect(page).not.toContain('<!--');
    // What the file does not hold is said in it: the asset left out, the plugin nobody supplies.
    expect(page).toContain('//   wav/Arabesque%20No.1.wav');
    expect(page).toContain('//   example.gate');
    expect(page).not.toContain('//   webmusic.reference.poly-synth');

    const scripts = [...new DOMParser().parseFromString(page, 'text/html').querySelectorAll('script')].map(script => script.textContent ?? '');
    // Classic scripts share the page's global scope, as an indirect eval does.
    for (const script of scripts) (0, eval)(script);
    expect(defined()).toHaveLength(1);
    const [{tag, project: shipped, options}] = defined();
    expect(tag).toBe('arabesque-controls');
    expect(shipped.session.positionSeconds).toBe(0);
    // The project keeps its own short URIs; the bytes travel beside it, for the element to read in their place.
    expect(shipped.assets).toEqual([{id: 'midi', uri: 'midi/Arabesque%20No.1.mid'}, {id: 'wav', uri: 'wav/Arabesque%20No.1.wav'}]);
    expect(options!.embedded).toEqual({'midi/Arabesque%20No.1.mid': midi});
    expect(options!.extra).toEqual([{embedded: 'webmusic.reference.poly-synth', worklet: synth.worklet}]);
  });

  it('defines the element with no options when it carries no processor', () => {
    reset();
    const page = componentStandalonePageSource(project(), {tag: 'arabesque-controls', runtime});
    for (const script of new DOMParser().parseFromString(page, 'text/html').querySelectorAll('script')) (0, eval)(script.textContent ?? '');
    expect(defined()[0]!.options).toBeUndefined();
    expect(page).toContain('//   webmusic.reference.poly-synth');
  });

  it('carries an asset of any size beside a project whose schema refuses a long URI', () => {
    reset();
    const large = `data:audio/wav;base64,${'A'.repeat(40000)}`;
    const page = componentStandalonePageSource(project(), {tag: 'arabesque-controls', runtime, assets: {'wav/Arabesque%20No.1.wav': large, 'not/in/the/project.wav': large}});
    for (const script of new DOMParser().parseFromString(page, 'text/html').querySelectorAll('script')) (0, eval)(script.textContent ?? '');
    const [{project: shipped, options}] = defined();
    expect(shipped.assets.map(asset => asset.uri)).toEqual(['midi/Arabesque%20No.1.mid', 'wav/Arabesque%20No.1.wav']);
    expect(options!.embedded).toEqual({'wav/Arabesque%20No.1.wav': large});
    expect(() => parseModuleProject(shipped)).not.toThrow();
    expect(page).toContain('//   midi/Arabesque%20No.1.mid');
    expect(page).not.toContain('//   wav/Arabesque%20No.1.wav');
  });

  it('leaves the bundle\'s source map with the package', () => {
    const mapped = `${runtime}\n//# sourceMappingURL=component.global.js.map\n`;
    expect(componentStandalonePageSource(project(), {tag: 'arabesque-controls', runtime: mapped})).not.toContain('sourceMappingURL');
    expect(componentStandaloneModuleSource(project(), {tag: 'arabesque-controls', runtime: mapped})).not.toContain('sourceMappingURL');
  });

  it('refuses a missing runtime, a bad tag and an asset that is not embedded bytes', () => {
    expect(() => componentStandalonePageSource(project(), {tag: 'arabesque-controls', runtime: ''})).toThrow(/component\/global as `runtime`/);
    expect(() => componentStandalonePageSource(project(), {tag: 'NoHyphen', runtime})).toThrow(/custom element name/);
    expect(() => componentStandaloneModuleSource(project(), {tag: 'arabesque-controls', runtime, assets: {'midi/Arabesque%20No.1.mid': 'https://example.org/a.mid'}}))
      .toThrow(/must be a data: URI/);
  });
});

describe('a component complete in one module (DEC-095)', () => {
  it('is one module that defines the element and exports its project', () => {
    reset();
    const module = componentStandaloneModuleSource(project(), {tag: 'arabesque-controls', runtime, processors: [synth]});
    expect(module).not.toMatch(/^import /m);
    expect(module.match(/^export /gm)).toHaveLength(2);
    // Run it as a module would: its two exports become two results.
    const body = module.replace('export const project', 'const project').replace('export default', 'const element =');
    const result = new Function(`${body}\nreturn {project, element};`)() as {project: ReturnType<typeof project>; element: string};
    expect(result.element).toBe('constructor of arabesque-controls');
    expect(result.project.session.positionSeconds).toBe(0);
    expect(defined()[0]!.options!.extra).toHaveLength(1);
  });
});

describe('embedded resources (DEC-095)', () => {
  it('names an asset\'s media type from its file name and encodes its bytes', () => {
    expect(componentAssetMediaType('midi/Arabesque%20No.1.mid')).toBe('audio/midi');
    expect(componentAssetMediaType('a/b.MXL?v=2')).toBe('application/vnd.recordare.musicxml');
    expect(componentAssetMediaType('wav/x.wav')).toBe('audio/wav');
    expect(componentAssetMediaType('notes.txt')).toBeUndefined();
    // Nor is there one for a name that every object has.
    expect(componentAssetMediaType('notes.constructor')).toBeUndefined();
    expect(componentAssetDataUri('notes.constructor', new Uint8Array([1]))).toBe('data:application/octet-stream;base64,AQ==');
    const bytes = new Uint8Array(70000).map((_, index) => index % 251);
    const uri = componentAssetDataUri('x.wav', bytes);
    expect(uri.startsWith('data:audio/wav;base64,')).toBe(true);
    expect(Uint8Array.from(atob(uri.split(',')[1]!), character => character.charCodeAt(0))).toEqual(bytes);
    expect(componentAssetDataUri('x.bin', new Uint8Array([1]), 'audio/flac')).toBe('data:audio/flac;base64,AQ==');
    expect(componentAssetDataUri('x.bin', new Uint8Array([1]))).toBe('data:application/octet-stream;base64,AQ==');
  });

  it('carries nothing for an asset whose address is a name that every object has', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: unknown) => new Response(`from ${String(url)}`)));
    try {
      for (const uri of ['constructor', 'toString']) {
        expect(await resolveComponentAsset({id: 'worklet', uri, mediaType: 'text/javascript'}, new AbortController().signal, 'https://example.test/', {}), uri).toBe(`from https://example.test/${uri}`);
      }
    } finally { vi.unstubAllGlobals(); }
  });

  it('loads an embedded score by its media type and says which type it cannot read', async () => {
    const builder = new ScoreBuilder();
    const part = builder.newPartId();
    builder.addPart({id: part, name: 'Piano'});
    ['C4', 'E4', 'G4'].forEach((pitch, index) => builder.addNote(part, {id: builder.newNoteId(), pitch: Pitch.parse(pitch),
      onsetQuarters: new Rational(index), duration: Duration.quarter(), voice: VoiceId('v')}));
    const uri = componentAssetDataUri('three.mid', serializeMIDI(builder.build()));
    const signal = new AbortController().signal;
    // The asset keeps its address; the carried bytes are read in its place.
    const score = await resolveComponentAsset({id: 'midi', uri: 'midi/three.mid'}, signal, undefined, {'midi/three.mid': uri});
    expect(score).toBeInstanceOf(Score);
    expect((score as Score).parts[0]!.notes).toHaveLength(3);
    // Carried without a file name, it is read by its media type.
    expect(await resolveComponentAsset({id: 'midi', uri: 'score'}, signal, undefined, {score: uri})).toBeInstanceOf(Score);
    await expect(resolveComponentAsset({id: 'x', uri: 'data:application/x-unknown;base64,AQ=='}, signal)).rejects.toThrow(/embedded as application\/x-unknown/);
  });

  it('carries binary and JSON drawing resources without decoding their contents as music', async () => {
    const signal = new AbortController().signal;
    for (const type of ['application/octet-stream', 'application/json']) {
      const bytes = new TextEncoder().encode('{"value":1}');
      const embedded = {resource: componentAssetDataUri('resource', bytes, type)};
      const result = await resolveComponentAsset({id: 'x', uri: 'resource'}, signal, undefined, embedded);
      // By its kind, not its class: the page's Blob and the runtime's need not be one.
      expect(Object.prototype.toString.call(result)).toBe('[object Blob]');
      expect([...new Uint8Array(await (result as Blob).arrayBuffer())]).toEqual([...bytes]);
    }
  });

  it('decodes a compressed recording with the browser\'s decoder, in the context it is given', async () => {
    const signal = new AbortController().signal;
    // An MP3's first bytes; the context decodes it, so no optional decoder is asked for.
    const mp3 = componentAssetDataUri('take.mp3', new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, 1, 2, 3]));
    const decodeAudioData = vi.fn(async () => ({sampleRate: 22050, numberOfChannels: 1, length: 3, getChannelData: () => new Float32Array([0, 0.5, -0.5])}));
    const context = {decodeAudioData} as unknown as BaseAudioContext;
    const clip = await resolveComponentAsset({id: 'take', uri: 'mp3/take.mp3', mediaType: 'audio/mpeg'}, signal, undefined, {'mp3/take.mp3': mp3}, () => context);
    expect(decodeAudioData).toHaveBeenCalledTimes(1);
    expect(clip).toMatchObject({sampleRate: 22050, length: 3, numberOfChannels: 1});
    // A context that cannot be had leaves the optional decoders, which this checkout does not install.
    await expect(resolveComponentAsset({id: 'take', uri: 'mp3/take.mp3', mediaType: 'audio/mpeg'}, signal, undefined, {'mp3/take.mp3': mp3},
      () => { throw new Error('closed'); })).rejects.toThrow();
  });

  it('turns a processor\'s worklet text into one module URL per processor version', () => {
    const create = vi.fn(() => 'blob:worklet');
    vi.stubGlobal('URL', Object.assign(URL, {createObjectURL: create}));
    const definition = {...synth.definition, id: 'example.embedded-once'};
    const plugin = embeddedProcessorPlugin(definition, synth.worklet);
    expect([plugin.id, plugin.version]).toEqual(['example.embedded-once', '1.0.0']);
    expect(create).not.toHaveBeenCalled();
    expect(() => embeddedProcessorPlugin(definition, '  ')).toThrow(/worklet module as text/);
  });
});
