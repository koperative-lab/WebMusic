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

/**
 * What a person asked of an app's document and did not get: one that does not
 * read, or cannot be opened, saved, started or exported. Its message says why,
 * in sentences to show them; `cause` is the error behind it, when there is one.
 */
export class AppDocumentError extends Error {
  /** Stable across releases, as the families' error codes are (DEC-174). */
  readonly code = 'bridge-app-document';
  /** The underlying failure, when there is one. */
  readonly cause?: unknown;
  constructor(message: string, options: {readonly cause?: unknown} = {}) {
    super(message);
    this.name = 'AppDocumentError';
    this.cause = options.cause;
  }
}

/** What an error says, whatever was thrown and in whichever window. */
export const reasonOf = (error: unknown): string => {
  const message = (error as {message?: unknown} | null | undefined)?.message;
  return typeof message === 'string' && message ? message : String(error);
};

/** What was given, read when it is JSON text, as a file holds it. */
export const fromJson = (input: unknown): unknown => {
  if (typeof input !== 'string') return input;
  try { return JSON.parse(input) as unknown; } catch (cause) { throw new AppDocumentError('It is not an app document: it does not read as JSON.', {cause}); }
};

const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

/**
 * Read a document from untrusted data, or from its JSON text: its project as
 * `parseModuleProject` reads one, and each take's name and bytes. Throws an
 * `AppDocumentError` that says what is wrong and never returns part of one.
 */
export function parseAppDocument(input: unknown): AppDocument {
  const value = fromJson(input);
  if (!value || typeof value !== 'object' || Array.isArray(value) || (value as Record<string, unknown>).schema !== APP_DOCUMENT_SCHEMA) {
    throw new AppDocumentError(`It is not an app document: its schema is not ${APP_DOCUMENT_SCHEMA}.`);
  }
  const item = value as Record<string, unknown>;
  if (item.version !== APP_DOCUMENT_VERSION) throw new AppDocumentError(`It is an app document of version ${String(item.version)}, and version ${APP_DOCUMENT_VERSION} is the one read here.`);
  let project: ModuleProject;
  try { project = parseModuleProject(item.project); } catch (cause) { throw new AppDocumentError(`The document's project does not read: ${reasonOf(cause)}`, {cause}); }
  if (item.takes !== undefined && !Array.isArray(item.takes)) throw new AppDocumentError('The document\'s takes are not a list.');
  const seen = new Set<string>();
  // Every place of the list is looked at, one that holds nothing too.
  const takes = Array.from((item.takes as unknown[] | undefined) ?? []).map((take, index) => {
    const entry = take as Record<string, unknown> | null;
    // Any name a buffer may have: what an app holds it also saves.
    if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) throw new AppDocumentError(`Take ${index} in the document has no buffer name.`);
    if (typeof entry.wav !== 'string' || !BASE64.test(entry.wav)) throw new AppDocumentError(`Take ${entry.name} in the document does not hold its WAV bytes in base64.`);
    if (seen.has(entry.name)) throw new AppDocumentError(`The document has two takes named ${entry.name}.`);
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

/** Where a document is kept. One that cannot be kept or opened rejects, best with an `AppDocumentError`, whose message a page shows. */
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
 * for it (`BROWSER_DOCUMENT_LIMIT`). A larger one, or one the browser has no
 * room for, is refused with a message that says to keep it as a file.
 */
export function browserDocumentStore(key: string, storage: Pick<Storage, 'getItem' | 'setItem'> = globalThis.localStorage): AppDocumentStore {
  return {
    async save(document) {
      const text = JSON.stringify(document);
      if (text.length > BROWSER_DOCUMENT_LIMIT) throw new AppDocumentError('This document is too large for the browser\'s storage: keep it as a file.');
      try { storage.setItem(key, text); } catch (cause) { throw new AppDocumentError(`The browser's storage does not take this document: keep it as a file. ${reasonOf(cause)}`, {cause}); }
    },
    async open() {
      const text = storage.getItem(key);
      if (text === null) return undefined;
      try { return parseAppDocument(text); } catch (cause) { throw new AppDocumentError(`The document kept in this browser cannot be opened. ${reasonOf(cause)}`, {cause}); }
    },
  };
}

/** What a file system refuses in a name: separators, what Windows and its shares keep for themselves, controls, line separators and halves of a character. */
const REFUSED = /[\\/:*?"<>|\p{Cc}\p{Zl}\p{Zp}\p{Cs}]+/gu;
/** The names Windows gives its devices, whatever extension follows. */
const DEVICE = /^(?:con|prn|aux|nul|(?:com|lpt)[0-9\u00b9\u00b2\u00b3])(?=\s*(?:\.|$))/i;

/**
 * `name` as a file may be called: in its own script, with what a file system
 * refuses replaced by a hyphen. It neither starts with a dot, which hides a
 * file, nor ends with a dot or a space, which Windows drops; one of which
 * nothing is left is `document`.
 */
export function fileName(name: string): string {
  const kept = name.replace(REFUSED, '-').replace(/^[\s.]+|[\s.]+$/g, '').replace(DEVICE, '$&-');
  return /[^-\s.]/.test(kept) ? kept : 'document';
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
 * `open` asks for one with the browser's file picker. Any size. A file that
 * is not a document rejects with an `AppDocumentError` that names it. A
 * choice the person cancels resolves to undefined, as does one still open
 * when the next is asked for. Call it from a gesture: with none, a browser
 * opens no picker, and `open` rejects.
 */
export function fileDocumentStore(options: {readonly document?: Document} = {}): AppDocumentStore {
  const document = options.document ?? globalThis.document;
  /** Ends the choice asked for last, if the browser has not said what became of it. */
  let dismiss = () => {};
  return {
    async save(saved, name) {
      downloadFile(JSON.stringify(saved), `${fileName(name)}.webmusic.json`, 'application/json', document);
    },
    async open() {
      dismiss();
      // Asked with no gesture behind it, a browser opens no picker and says nothing.
      if (document.defaultView?.navigator.userActivation?.isActive === false) throw new AppDocumentError('The browser opens a file dialog for a press or a key alone.');
      return new Promise<AppDocument | undefined>((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.json,application/json';
        input.hidden = true;
        const cancel = dismiss = () => { input.remove(); resolve(undefined); };
        input.addEventListener('cancel', cancel);
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          if (!file) { cancel(); return; }
          input.remove();
          file.text().then(parseAppDocument).then(resolve, cause => { reject(new AppDocumentError(`${file.name} cannot be opened. ${reasonOf(cause)}`, {cause})); });
        });
        document.body.append(input);
        input.click();
      });
    },
  };
}
