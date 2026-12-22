// What a user of an app makes is the app's document (DEC-146): its project as
// it stands — edited scores and sequences, its values and its page — and the
// takes recorded into its named buffers, each kept as WAV bytes. A store
// keeps a document: the browser's storage for a small one, a file for any.
//
// Pure apart from the stores, which use the browser's storage, a download
// and a file picker when they are called.

import {parseModuleProject, type ModuleProject} from '@webmusic/kernel/module';

/** The schema an app's document names (DEC-146). */
export const APP_DOCUMENT_SCHEMA = 'webmusic.app-document';
/** The version of an app's document this reads and writes. */
export const APP_DOCUMENT_VERSION = 1;

/** One take: a named buffer's samples, as 16-bit WAV bytes in base64. */
export interface AppDocumentTake {
  readonly name: string;
  readonly wav: string;
}

/** An app's document (DEC-146): its project as it stands, its page in its layout, and the named buffers recorded or changed in it. */
export interface AppDocument {
  readonly schema: typeof APP_DOCUMENT_SCHEMA;
  readonly version: typeof APP_DOCUMENT_VERSION;
  /** The project as it stands, its page in its layout. */
  readonly project: ModuleProject;
  /** The named buffers recorded or changed since they were made. */
  readonly takes: readonly AppDocumentTake[];
}

const NAME = /^[\w.-]{1,128}$/;
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Read a document from untrusted data: its project as `parseModuleProject`
 * reads one, and each take's name and bytes. Throws a readable error and
 * never returns part of one.
 */
export function parseAppDocument(input: unknown): AppDocument {
  const value = typeof input === 'string' ? JSON.parse(input) as unknown : input;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('An app document must be an object.');
  const item = value as Record<string, unknown>;
  if (item.schema !== APP_DOCUMENT_SCHEMA) throw new TypeError(`An app document's schema must be ${APP_DOCUMENT_SCHEMA}.`);
  if (item.version !== APP_DOCUMENT_VERSION) throw new RangeError(`App document version ${String(item.version)} is not supported; this build reads version ${APP_DOCUMENT_VERSION}.`);
  const project = parseModuleProject(item.project);
  if (item.takes !== undefined && !Array.isArray(item.takes)) throw new TypeError('An app document\'s takes must be a list.');
  const seen = new Set<string>();
  const takes = ((item.takes as unknown[] | undefined) ?? []).map((take, index) => {
    const entry = take as Record<string, unknown> | null;
    if (!entry || typeof entry.name !== 'string' || !NAME.test(entry.name)) throw new TypeError(`Take ${index} needs a buffer name.`);
    if (typeof entry.wav !== 'string' || !BASE64.test(entry.wav)) throw new TypeError(`Take ${entry.name} must hold its WAV bytes in base64.`);
    if (seen.has(entry.name)) throw new Error(`The document has two takes named ${entry.name}.`);
    seen.add(entry.name);
    return Object.freeze({name: entry.name, wav: entry.wav});
  });
  return Object.freeze({schema: APP_DOCUMENT_SCHEMA, version: APP_DOCUMENT_VERSION, project, takes: Object.freeze(takes)});
}

/** Bytes as base64, in pieces small enough for any engine. */
export function bytesToBase64(bytes: ArrayBuffer | Uint8Array): string {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let text = '';
  for (let index = 0; index < view.length; index += 0x8000) text += String.fromCharCode(...view.subarray(index, index + 0x8000));
  return btoa(text);
}

/** The bytes base64 text holds; `bytesToBase64` writes them back. */
export function base64ToBytes(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

/** Where a document is kept. */
export interface AppDocumentStore {
  /** Keep `document` under `name`. */
  save(document: AppDocument, name: string): Promise<void>;
  /** The document chosen or kept, or undefined when there is none or the choice was cancelled. */
  open(): Promise<AppDocument | undefined>;
}

/** The most a document kept in the browser's storage may take: its text, in characters. */
export const BROWSER_DOCUMENT_LIMIT = 4_000_000;

/**
 * A store in the browser's storage under `key`: one document, small enough
 * for it (`BROWSER_DOCUMENT_LIMIT`). A larger one is refused with a message
 * that says to keep it as a file.
 */
export function browserDocumentStore(key: string, storage: Pick<Storage, 'getItem' | 'setItem'> = globalThis.localStorage): AppDocumentStore {
  return {
    async save(document) {
      const text = JSON.stringify(document);
      if (text.length > BROWSER_DOCUMENT_LIMIT) throw new RangeError('This document is too large for the browser\'s storage: keep it as a file.');
      storage.setItem(key, text);
    },
    async open() {
      const text = storage.getItem(key);
      return text === null ? undefined : parseAppDocument(text);
    },
  };
}

/** Offer `bytes` to the person as a file named `name`. */
export function downloadFile(bytes: BlobPart, name: string, type: string, document: Document = globalThis.document): void {
  const view = document.defaultView ?? globalThis;
  const url = (view as typeof globalThis).URL.createObjectURL(new Blob([bytes], {type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => (view as typeof globalThis).URL.revokeObjectURL(url), 1000);
}

/**
 * A store of files: `save` offers the document as `<name>.webmusic.json`,
 * `open` asks for one with the browser's file picker. Any size.
 */
export function fileDocumentStore(options: {readonly document?: Document} = {}): AppDocumentStore {
  const document = options.document ?? globalThis.document;
  return {
    async save(saved, name) {
      downloadFile(JSON.stringify(saved), `${name.replace(/[^\w.-]+/g, '-') || 'document'}.webmusic.json`, 'application/json', document);
    },
    open() {
      return new Promise<AppDocument | undefined>((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.hidden = true;
        let settled = false;
        const finish = (value: AppDocument | undefined, error?: unknown) => {
          if (settled) return;
          settled = true;
          input.remove();
          if (error) reject(error); else resolve(value);
        };
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          if (!file) { finish(undefined); return; }
          file.text().then(text => finish(parseAppDocument(text)), error => finish(undefined, error));
        });
        input.addEventListener('cancel', () => finish(undefined));
        document.body.append(input);
        input.click();
      });
    },
  };
}
