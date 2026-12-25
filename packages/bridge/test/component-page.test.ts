// The table of official boxes on the page of `@webmusic/bridge/component`: what each takes and gives, as its
// manifest says. A reader places a box by it, so a port or an argument it leaves out is one nobody finds.
import {readFileSync} from 'node:fs';
import {describe, expect, it} from 'vitest';
import {COMPONENT_PLUGIN_VERSION, OFFICIAL_COMPONENTS, componentAssetRoles, findComponentManifest, manifestFor} from '../src/component';

const page = readFileSync(new URL('../../../doc/src/content/docs/bridge/api/component.mdx', import.meta.url), 'utf8');
const table = page.slice(page.indexOf('| Box | Element | Ports | Arguments |')).split('\n\n')[0]!;
const rows = new Map(table.split('\n').slice(2).map(line => {
  const [box, element, ports, args] = line.slice(2, -2).split(' | ') as [string, string, string, string];
  return [box.slice(1, -1), {element, ports, args}];
}));

describe('the table of official boxes', () => {
  it('has a row for each, and none for another', () => {
    expect([...rows.keys()].sort()).toEqual(OFFICIAL_COMPONENTS.map(manifest => manifest.name).sort());
  });

  it.each(OFFICIAL_COMPONENTS.map(manifest => [manifest.name, manifest] as const))('says the Element, the ports and the arguments of %s', (name, manifest) => {
    const {element, ports, args} = rows.get(name)!;
    expect(element.startsWith(`\`<${manifest.tag}`)).toBe(true);
    // Every port by its name, with its family and direction in the same part of the cell; a desk's channels are counted.
    const said = ports.split(/[;,] (?=`)/);
    for (const {id, family, direction} of manifest.ports) {
      if (/^in[3-9]$/.test(id)) continue;
      const from = said.findIndex(part => part.includes(`\`${id}\``));
      expect(from, `${name} ${id}`).toBeGreaterThanOrEqual(0);
      const rest = said.slice(from).find(part => / (?:in|out)\b/.test(part.replace(/`[^`]*`/g, '')))!;
      expect(rest.replace(/`[^`]*`/g, ''), `${name} ${id}`).toMatch(new RegExp(`${family} ${direction === 'input' ? 'in' : 'out'}\\b`));
    }
    if (!manifest.ports.length) expect(ports).toBe('—');
    // It names no other port; a box a cord comes from may be named too.
    const known = [...manifest.ports, ...manifestFor(manifest, {outputs: 2}).ports].map(port => `\`${port.id}\``);
    for (const id of ports.match(/`[a-z]+\d*`/g) ?? []) expect([...known, '`player`', '`track`'], name).toContain(id);
    // Every argument in its order, with its words and what it is without one.
    let at = 0;
    for (const {label, fallback, choices} of manifest.parameters) {
      const found = args.indexOf(label === 'name' ? 'name' : label.split(' ')[0]!, at);
      expect(found, `${name} ${label}`).toBeGreaterThanOrEqual(at);
      at = found;
      if (choices) for (const choice of choices) expect(args, `${name} ${label}`).toContain(`\`${choice}\``);
      if (fallback !== '') expect(args.slice(at).replaceAll(/[()]/g, ' ').split(/[\s,;]+/), `${name} ${label}`).toContain(String(fallback));
    }
    if (!manifest.parameters.length) expect(args.startsWith('—')).toBe(true);
  });
});

describe('the pages of components', () => {
  it('name every kind of asset a new box can be given', () => {
    const row = page.split('\n').find(line => line.startsWith('| `componentAssetRoles`'))!;
    const sources = {score: 'midi', clip: 'wav', entries: ['wav'], media: ['wav', 'midi']};
    for (const kind of Object.keys(sources)) expect(row).toContain(`${kind}?`);
    for (const role of Object.keys(componentAssetRoles(findComponentManifest('arrange')!, sources)!)) expect(row).toContain(`\`${role}\``);
  });

  it('show a transport in the component that is to be played', () => {
    const text = readFileSync(new URL('../../../doc/src/content/docs/bridge/api/component/element.mdx', import.meta.url), 'utf8');
    const example = text.split('```ts\n').map(part => part.split('```')[0]!).find(part => part.includes("defineComponentElement('arabesque-filter'"))!;
    const {plugin} = findComponentManifest('playbar')!;
    const [, id] = new RegExp(`\\{id: '(\\w+)'[^\\n]*plugin: \\{id: '${plugin}', version: '${COMPONENT_PLUGIN_VERSION}'\\}`).exec(example) ?? [];
    expect(id).toBeDefined();
    // Its presentation shows it: a box that is not placed there is not drawn.
    expect(example.slice(example.indexOf('presentation:'))).toContain(`moduleId: '${id}'`);
  });
});
