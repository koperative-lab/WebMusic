import {globSync, readFileSync} from 'node:fs';
import {join} from 'node:path';
import {docId, type NavPage} from '../src/site/navigation';

const ROOT = join(import.meta.dirname, '../src/content/docs');

/** The pages of the site itself, as the build reads them. */
export function sitePages(): NavPage[] {
  return globSync('**/*.{md,mdx}', {cwd: ROOT}).map((entry) => {
    const head = /^---\n([\s\S]*?)\n---/.exec(readFileSync(join(ROOT, entry), 'utf8'))?.[1] ?? '';
    return {id: docId(entry), title: /^title:\s*(.+)$/m.exec(head)?.[1]?.replace(/^['"]|['"]$/g, '') ?? ''};
  });
}
