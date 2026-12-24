// An app as a web page (DEC-092, DEC-142): its page written out as plain
// markup with its styles inline, so it reads without a script, and one
// module script that mounts the app's project into that markup with
// `mountApp`, whose page saves and opens its document as a file (DEC-146) and
// tells the visitor what of that could not be done. The page needs nothing
// but the published packages.
//
// Pure: plain data in, a string out.

import type {ModuleProject} from '@webmusic/kernel/module';
import {BRIDGE_VERSION} from '../version';
import {carriedResources, inlineScript, type ComponentStandaloneOptions} from '../component/export';
import {styleDeclarations} from '../component/theme';
import {APP_PAGE_CSS, WRITTEN_PAGE, appPageMarkup, pageRules} from './mount';
import {isNodeStyle, parseAppPage, type AppPage} from './page';

/** Options of `appPageSource`: the page's title, where `/app` loads from, and the base its asset addresses resolve against. */
export interface AppPageOptions {
  readonly title: string;
  /** Where `@webmusic/bridge/app` loads from. Defaults to jsDelivr's ESM build of `version`. */
  readonly moduleUrl?: string;
  /** Package version for the default module URL. Defaults to the release of `@webmusic/bridge` that writes the page. */
  readonly version?: string;
  /** Base URL that asset URIs resolve against in the page. Defaults to the page itself. */
  readonly assetBase?: string;
  /** Carry the classic runtime, all project assets and any embedded processors instead of importing a module. */
  readonly standalone?: Pick<ComponentStandaloneOptions, 'runtime' | 'assets' | 'processors'>;
}

const text = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** JSON is valid JavaScript, but not inside a `<script>`: a `</script>` in a string would end it. */
const scriptSafe = (value: string) => value.replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, character => character === '\u2028' ? '\\u2028' : '\\u2029');

/** A standalone HTML page that is the app: its page as markup, mounted from the published packages. */
export function appPageSource(project: ModuleProject, options: AppPageOptions): string {
  let page: AppPage | undefined;
  try { page = parseAppPage(project.layout.page); } catch { page = undefined; }
  // The app's theme, until the script writes it on the root. A value that leaves something open would take the rules after it along.
  const theme = styleDeclarations(Object.fromEntries(Object.entries(project.layout.style ?? {}).filter(([name, value]) => isNodeStyle(name, value))));
  const moduleUrl = options.moduleUrl ?? `https://cdn.jsdelivr.net/npm/@webmusic/bridge@${options.version ?? BRIDGE_VERSION}/app/+esm`;
  let script = `<script type="module">\nimport {AppDocumentError, fileDocumentStore, mountApp} from ${scriptSafe(JSON.stringify(moduleUrl))};`;
  let base = options.assetBase === undefined ? '' : `component: {base: ${JSON.stringify(options.assetBase)}}`;
  if (options.standalone) {
    const {runtime, embedded, settings, carried} = carriedResources(project, options.standalone);
    const missing = project.assets.find(asset => !asset.uri.startsWith('data:') && !(asset.uri in embedded));
    if (missing) throw new TypeError(`The standalone page needs the bytes of ${missing.uri}.`);
    script = `<script>\n${inlineScript(runtime)}\n</script>\n<script type="module">\nconst {AppDocumentError, fileDocumentStore, mountApp} = WebMusicComponent;\n${scriptSafe(carried)}`;
    base = `component: {${settings.join(', ')}}`;
  }
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${text(options.title)}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; background: light-dark(#fff, #111); color: light-dark(#111, #eee); font: 16px/1.5 system-ui, sans-serif; }
  #notice { inset: auto 1rem 1rem; max-width: 40rem; padding: 0.75rem 1rem; border: var(--wm-line-width, 1px) solid; }
  #notice:empty { display: none; }
  ${APP_PAGE_CSS.split('\n').join('\n  ')}
  /* The app is the whole page: what it places fixed is placed in the window, and its ground fills it. */
  [data-wm-app] { contain: none !important; }
  @media screen { [data-wm-app] { min-height: 100dvh; } }
${[theme && `  ${WRITTEN_PAGE} { ${theme} }`, page && pageRules(page, WRITTEN_PAGE)].filter(Boolean).join('\n')}
</style>
</head>
<body>
<main id="app">
${page ? appPageMarkup(page) : ''}
</main>
<p id="notice" role="alert" popover></p>
${script}
const project = ${scriptSafe(JSON.stringify(project, null, 2))};
const notice = document.getElementById('notice');
mountApp(document.getElementById('app'), project, {store: fileDocumentStore()${base ? `, ${scriptSafe(base)}` : ''}, onError(error) {
  console.error(error);
  // What a visitor asked for and did not get, such as a file that is no document of an app, is said on the page.
  if (!(error instanceof AppDocumentError)) return;
  notice.textContent = error.message;
  notice.togglePopover?.(true);
}});
</script>
</body>
</html>
`;
}
