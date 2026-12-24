// An Element under more than one tag. A page may keep the tag an earlier
// release used, or name one of its own, beside the family's. A browser takes
// a class once, so a further tag is registered with a subclass: it has to be
// the same Element, by `instanceof`, by its static members and by what it
// draws. Score and Audio hold every Element of theirs to that with this.

import {expect} from 'vitest';
import {partTokensOf, stubCanvas, surveyElement} from './element-contract';

/** An Element's class with the tag its family registers it at and the function that registers it. */
export interface NamedElement {
  readonly tag: string;
  readonly type: CustomElementConstructor;
  readonly define: (tag?: string) => void;
}

/** Every Element an entry exports: `AudioMeterElement` with `defineAudioMeterElement`, and so on. */
export function namedElements(entry: object): NamedElement[] {
  const members = entry as Readonly<Record<string, unknown>>;
  const defines = Object.keys(members).filter((name) => /^define(?!All).+Element$/.test(name));
  expect(defines.length).toBeGreaterThan(0);
  return defines.map((name) => {
    const type = members[name.slice('define'.length)] as CustomElementConstructor & {styleContract: {name: string}};
    return {tag: type.styleContract.name, type, define: members[name] as NamedElement['define']};
  });
}

/** What an Element mounted at `tag` draws: its parts, and its stylesheets with its own tag taken out. */
async function drawn(tag: string, type: CustomElementConstructor): Promise<{parts: string[]; css: string}> {
  const element = document.createElement(tag);
  expect(element, `<${tag}>`).toBeInstanceOf(type);
  document.body.append(element);
  await new Promise((resolve) => setTimeout(resolve, 5));
  try {
    const survey = surveyElement(element);
    const host = [...document.head.querySelectorAll<HTMLStyleElement>('style')].filter((style) => style.dataset.webmusicHost?.startsWith(`${tag}:`));
    const css = [survey.css, ...host.map((style) => style.textContent)].join('\n');
    return {parts: survey.nodes.flatMap(partTokensOf), css: css.replace(new RegExp(`(?<![\\w-])${tag}(?![\\w-])`, 'g'), 'self')};
  } finally { element.remove(); }
}

/** `name` is registered for the Element its family registers at `tag`, and is that Element. */
export async function expectSameElement({tag, type}: NamedElement, name: string): Promise<void> {
  stubCanvas();
  const [own, named] = [tag, name].map((each) => customElements.get(each) as unknown as Record<string, unknown> | undefined);
  expect(own, `<${tag}> is registered`).toBeDefined();
  expect(named, `<${name}> is registered`).toBeDefined();
  for (const member of ['styleContract', 'hostFit', 'observedAttributes']) {
    expect(named![member], `${member} of <${name}>`).toEqual((type as unknown as Record<string, unknown>)[member]);
  }
  expect(await drawn(name, type), `<${name}> draws what <${tag}> draws`).toEqual(await drawn(tag, type));
}
