import {readFileSync, readdirSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

/** The openly licensed test music, by format. */
const root = new URL('./music/', import.meta.url);

/** The names of the files of a format, such as `midi/vivaldi-spring-allegro.mid`. */
export function musicFiles(format: string): string[] {
  return readdirSync(new URL(`${format}/`, root)).filter((name) => !name.startsWith('.')).sort().map((name) => `${format}/${name}`);
}

/** The bytes of a file. */
export function readMusic(file: string): Uint8Array {
  return new Uint8Array(readFileSync(fileURLToPath(new URL(file, root))));
}

/** What other programs read from the files, by name. */
export const musicReference = JSON.parse(readFileSync(new URL('./reference.json', root), 'utf8')) as Record<string, any>;
