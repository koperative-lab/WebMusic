import {describe, expect, it} from 'vitest';
import {parseModuleProject} from '@webmusic/kernel/module';
import {appPageSource} from '../src/app';

const uri = 'music/Arabesque%20No.1.mp3';
const project = parseModuleProject({
  schema: 'webmusic.module-project', version: 1, id: 'app', contexts: [{id: 'root'}],
  modules: [], assets: [{id: 'music', uri}], layout: {modules: [], page: {
    id: 'page', type: 'box', version: 2, children: [{id: 'title', type: 'text', as: 'p', text: 'A </script> in text'}],
  }},
});
const runtime = 'globalThis.WebMusicComponent = {name: "</ScRiPt><!--"};\n//# sourceMappingURL=file.js.map';
const assets = {[uri]: 'data:audio/mpeg;base64,AQID', outside: 'data:image/png;base64,AAAA'};
const options = {title: 'A <page>', standalone: {runtime, assets}};

describe('an app carried in one HTML file', () => {
  it('embeds the supplied runtime and only declared assets, without rewriting the project or leaking markup', () => {
    const source = appPageSource(project, options);
    expect(source).toContain('data-node="title"');
    expect(source).toContain('A &lt;page&gt;');
    expect(source).toContain('globalThis.WebMusicComponent');
    expect(source).toContain('embedded: assets');
    expect(source).toContain(assets[uri]);
    expect(source).not.toMatch(/file\.js\.map|cdn\.jsdelivr|outside|<!--/);
    expect(source.match(/<\/script>/ig)).toHaveLength(2);
    expect(project.assets[0]?.uri).toBe(uri);
  });
  it('refuses missing runtime and incomplete or malformed asset maps while preserving ordinary module exports', () => {
    expect(() => appPageSource(project, {...options, standalone: {runtime: '', assets}})).toThrow(/runtime/);
    expect(() => appPageSource(project, {...options, standalone: {runtime}})).toThrow(/Arabesque/);
    expect(() => appPageSource(project, {...options, standalone: {runtime, assets: {[uri]: 'file.mp3'}}})).toThrow(/data:/);
    expect(appPageSource(project, {title: 'A', moduleUrl: './runtime.js'})).toContain('from "./runtime.js"');
  });
});
