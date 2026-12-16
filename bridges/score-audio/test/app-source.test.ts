// @vitest-environment jsdom
// Where an exported app page loads `/app` from: the release of the Bridge
// that wrote the page, read from the same constant an exported component
// page uses, unless a version or a module address is given.
import {describe, expect, it} from 'vitest';
import {parseModuleProject} from '@webmusic/kernel/module';
import {appPageSource} from '../src/app';
import manifest from '../package.json';

const project = parseModuleProject({schema: 'webmusic.module-project', version: 1, id: 'app', contexts: [{id: 'root'}], modules: [], layout: {modules: []}});

describe('the module address of an exported app page', () => {
  it('defaults to the release that wrote the page', () => {
    expect(appPageSource(project, {title: 'Arabesque'})).toContain(`https://cdn.jsdelivr.net/npm/@webmusic/bridge@${manifest.version}/app/+esm`);
  });

  it('takes a version or a module address instead', () => {
    expect(appPageSource(project, {title: 'Arabesque', version: '9.9.9'})).toContain('https://cdn.jsdelivr.net/npm/@webmusic/bridge@9.9.9/app/+esm');
    expect(appPageSource(project, {title: 'Arabesque', moduleUrl: './runtime.js'})).not.toContain('cdn.jsdelivr.net');
  });
});
