#!/usr/bin/env node
// Compile the examples of the site and of the package READMEs against built package declarations. Extraction
// includes supported fences, inline HTML scripts and literal MDX code exports.
// A name the prose gives is looked up among what the entries export.
// See .agents/docs/DOCS-CONVENTIONS.md for selection and fragment-input limitations.

import {mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS = join(ROOT, 'doc/src/content/docs');
const PACKAGES = join(ROOT, 'packages');
const LANGUAGES = new Map([
  ['ts', 'ts'], ['typescript', 'ts'], ['tsx', 'tsx'],
  ['js', 'js'], ['javascript', 'js'], ['jsx', 'jsx'],
]);
/** How the packages' built declarations are read. */
const DECLARATIONS = {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler, jsx: ts.JsxEmit.ReactJSX,
  lib: ['lib.es2022.d.ts', 'lib.dom.d.ts', 'lib.dom.iterable.d.ts'], types: [], skipLibCheck: true,
};
const MISSING = new Set([2304, 2552, 18004]);
const NAMED = [
  /Cannot find name '([A-Za-z_$][\w$]*)'/,
  /No value exists in scope for the shorthand property '([A-Za-z_$][\w$]*)'/,
];
const lineAt = (source, offset) => source.slice(0, offset).split('\n').length;

function isUnresolvedApiReference(diagnostic, message) {
  const file = diagnostic.file;
  if (!file) return false;
  const suggested = /Did you mean '([^']+)'/.exec(message)?.[1];
  let preserve = false;
  const visit = (node) => {
    if (ts.isIdentifier(node)) {
      // Missing constructors cannot be treated as host-supplied data: doing
      // so also hides every invalid member access on their instances.
      if (ts.isNewExpression(node.parent) && node.parent.expression === node &&
          node.getStart(file) === diagnostic.start) preserve = true;
      if (node.text === suggested && (ts.isImportSpecifier(node.parent) ||
          ts.isImportClause(node.parent) || ts.isNamespaceImport(node.parent))) preserve = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return preserve;
}

function importsWebMusic(code, extension) {
  const file = ts.createSourceFile(`snippet.${extension}`, code, ts.ScriptTarget.Latest, true);
  let found = false;
  const visit = (node) => {
    const specifier = (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
      ? node.moduleSpecifier
      : ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword
        ? node.arguments[0]
        : ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)
          ? node.argument.literal
          : undefined;
    if (specifier && ts.isStringLiteralLike(specifier) && specifier.text.startsWith('@webmusic/')) found = true;
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found;
}

function hasSuppression(code, extension) {
  const file = ts.createSourceFile(`snippet.${extension}`, code, ts.ScriptTarget.Latest, true);
  let suppressed = false;
  const visit = (node) => {
    for (const range of ts.getLeadingCommentRanges(code, node.pos) ?? []) {
      if (/@ts-(?:nocheck|ignore|expect-error)\b/.test(code.slice(range.pos, range.end))) suppressed = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return suppressed;
}

/** Extract supported source without evaluating MDX or running an example. */
export function collectSnippets(source, page = 'example.mdx') {
  const snippets = [];
  const masked = source.split('\n');
  const lines = source.split('\n');
  let fence;
  const add = (code, extension, line, carrier, placeholders = true) => {
    // A TypeScript fence is read whether or not it imports: one that goes on from the block before it is copied too.
    const continues = !importsWebMusic(code, extension);
    if (continues && !(placeholders && /^tsx?$/.test(extension))) return;
    if (hasSuppression(code, extension)) throw new Error(`${page}:${line}: ${carrier} suppresses type checking; runnable examples must pass without @ts-nocheck, @ts-ignore or @ts-expect-error`);
    snippets.push({page, code, extension, line, carrier, placeholders, continues});
  };
  const scripts = (code, firstLine, carrier) => {
    for (const match of code.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
      const attrs = match[1];
      if (/(?:^|\s)src\s*=/i.test(attrs)) continue;
      const type = /(?:^|\s)type\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs)?.slice(1).find((value) => value !== undefined)?.toLowerCase();
      if (type && !['module', 'text/javascript', 'application/javascript'].includes(type)) continue;
      const offset = match.index + match[0].indexOf('>') + 1;
      add(match[2], 'js', firstLine + lineAt(code, offset) - 1, `${carrier} script`);
    }
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!fence) {
      const open = /^\s{0,3}(`{3,}|~{3,})([^\s`~]*).*$/u.exec(line);
      if (!open) continue;
      fence = {delimiter: open[1], language: open[2].toLowerCase(), start: i + 1, body: []};
    } else {
      const close = /^\s{0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (close && close[1][0] === fence.delimiter[0] && close[1].length >= fence.delimiter.length) {
        const code = fence.body.join('\n');
        const extension = LANGUAGES.get(fence.language);
        if (extension) add(code, extension, fence.start + 1, `${fence.language} fence`);
        else if (fence.language === 'html') scripts(code, fence.start + 1, 'HTML fence');
        fence = undefined;
      } else fence.body.push(line);
    }
    masked[i] = ' '.repeat(line.length);
  }
  if (fence && (LANGUAGES.has(fence.language) || fence.language === 'html')) {
    throw new Error(`${page}:${fence.start}: unclosed ${fence.language} code fence`);
  }

  // Only top-level exported literal strings are code carriers. Parsing an
  // initializer with TypeScript handles escapes and nested quotes without eval.
  // Mask the whole declaration so its contents cannot become another export or
  // inline script. Interpolated code is rejected when it targets our packages.
  let prose = masked.join('\n');
  const exports = /^[ \t]*export\s+const\s+/gm;
  for (let match; (match = exports.exec(prose));) {
    const file = ts.createSourceFile('mdx-export.tsx', prose.slice(match.index), ts.ScriptTarget.Latest, true);
    const statement = file.statements[0];
    if (!statement || !ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      let initializer = declaration.initializer;
      if (!initializer) continue;
      while (ts.isParenthesizedExpression(initializer)) initializer = initializer.expression;
      const name = declaration.name.getText(file);
      if (ts.isStringLiteralLike(initializer)) {
        add(initializer.text, 'ts', lineAt(source, match.index + initializer.getStart(file)), `MDX export ${name}`, false);
      } else if (initializer.getText(file).includes('@webmusic/')) {
        throw new Error(`${page}:${lineAt(source, match.index)}: nonliteral MDX code export ${name} cannot be checked; use a literal runnable example`);
      }
    }
    const end = match.index + statement.end;
    prose = prose.slice(0, match.index) + prose.slice(match.index, end).replace(/[^\n]/g, ' ') + prose.slice(end);
    exports.lastIndex = end;
  }
  scripts(prose, 1, 'inline HTML');
  return snippets;
}

/**
 * The names a page's prose gives that a reader cannot reach. Nothing compiles
 * prose, so a name that opens an inline code span is looked up: one that a
 * package's module exports, or that is formed as the packages form their
 * functions, must be `known`, or be the page's own. Single words are left
 * alone, since they are as often plain English or CSS.
 */
export function unreachableNames(source, page, {known, internal}) {
  let examples = '';
  const prose = source.replace(/^\s{0,3}(`{3,}|~{3,})[\s\S]*?^\s{0,3}\1/gm, (fence) => {
    examples += fence;
    return fence.replace(/[^\n]/g, ' ');
  });
  const own = new Set(examples.match(/[\w$]+/g));
  const failures = [];
  for (const span of prose.matchAll(/(`+)([^`]+)\1/g)) {
    const name = /^[\w$]*/.exec(span[2])[0];
    if (!/[a-z][A-Z]/.test(name) || known.has(name) || own.has(name)) continue;
    if (internal.has(name) || /^(?:create|define|mount)[A-Z]\w/.test(name)) {
      failures.push(`${page}:${lineAt(prose, span.index)}: ${name} is a name no entry exports`);
    }
  }
  return failures;
}

/**
 * The names a reader can meet: what the packages' built entries export, the members and parameters of what is declared
 * with it, and the browser's. A type that a declaration only refers to is none of them. And `internal`: what the
 * packages' modules export among themselves.
 */
export function packageNames(packages = PACKAGES) {
  const known = new Set();
  const internal = new Set();
  const entries = [];
  for (const directory of packageDirectories(packages)) {
    for (const target of Object.values(JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).exports)) {
      const types = target.import?.types ?? target.types;
      if (types) entries.push(join(directory, types));
    }
    for (const file of walk(join(directory, 'src'), /\.tsx?$/)) {
      const exported = /^export\s+(?:(?:abstract|async|declare)\s+)*(?:class|const|enum|function|interface|type)\s+([\w$]+)/gm;
      for (const [, id] of readFileSync(file, 'utf8').matchAll(exported)) internal.add(id);
    }
  }
  const program = ts.createProgram(entries, {...DECLARATIONS, noEmit: true});
  const checker = program.getTypeChecker();
  for (const entry of entries) {
    const module = checker.getSymbolAtLocation(program.getSourceFile(entry));
    for (const {name} of module ? checker.getExportsOfModule(module) : []) known.add(name);
  }
  for (const file of program.getSourceFiles()) {
    const browser = program.isSourceFileDefaultLibrary(file);
    if (!browser && relative(packages, file.fileName).startsWith('..')) continue;
    const visit = (node) => {
      if (ts.isStringLiteralLike(node) || (browser && ts.isIdentifier(node))) known.add(node.text);
      else if ((ts.isClassElement(node) || ts.isTypeElement(node) || ts.isParameter(node)) && node.name && ts.isIdentifier(node.name)) known.add(node.name.text);
      ts.forEachChild(node, visit);
    };
    visit(file);
  }
  return {known, internal};
}

function packageDirectories(packages) {
  return readdirSync(packages, {withFileTypes: true}).filter((entry) => entry.isDirectory()).map((entry) => join(packages, entry.name));
}

function walk(directory, pattern) {
  return readdirSync(directory, {withFileTypes: true}).flatMap((entry) => {
    const file = join(directory, entry.name);
    return entry.isDirectory() ? walk(file, pattern) : pattern.test(entry.name) ? [file] : [];
  });
}

export function compilerDiagnostics(files, options) {
  const program = ts.createProgram(files, options);
  return ts.getPreEmitDiagnostics(program).filter((diagnostic) => diagnostic.category === ts.DiagnosticCategory.Error);
}

/** The run owns a unique cache directory; independent callers never delete it. */
export function checkSnippets(snippets, {root = ROOT, compile = compilerDiagnostics} = {}) {
  const cache = join(root, 'node_modules/.cache');
  mkdirSync(cache, {recursive: true});
  const work = mkdtempSync(join(cache, 'webmusic-snippets-'));
  const options = {
    ...DECLARATIONS, noEmit: true, strict: true, noImplicitAny: false, allowJs: true, checkJs: true,
    moduleDetection: ts.ModuleDetectionKind.Force, noUncheckedSideEffectImports: true,
  };
  const files = snippets.map((snippet, index) => join(work, `snippet-${index}.${snippet.extension}`));
  const byFile = new Map(files.map((file, index) => [file, index]));
  const preludes = snippets.map(() => '');
  const write = () => files.forEach((file, index) => writeFileSync(file, preludes[index] + snippets[index].code + '\n'));
  // Vite's addresses of assets and workers.
  const ambient = join(work, 'vite.d.ts');
  writeFileSync(ambient, "declare module '*?url' { const url: string; export default url; }\ndeclare module '*?worker&url' { const url: string; export default url; }\n");
  const compiled = [...files, ambient];
  try {
    write();
    const declared = snippets.map(() => new Set());
    for (const diagnostic of compile(compiled, options)) {
      const index = diagnostic.file && byFile.get(diagnostic.file.fileName);
      if (index === undefined || !snippets[index].placeholders || !MISSING.has(diagnostic.code)) continue;
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
      if (isUnresolvedApiReference(diagnostic, message)) continue;
      const name = NAMED.map((pattern) => pattern.exec(message)?.[1]).find(Boolean);
      if (name) declared[index].add(name);
    }
    declared.forEach((names, index) => {
      const js = ['js', 'jsx'].includes(snippets[index].extension);
      preludes[index] = [...names].map((name) => js
        ? `var ${name} = /** @type {*} */ (undefined);\n`
        : `declare let ${name}: any;${snippets[index].continues ? ` type ${name} = any;` : ''}\n`).join('');
    });
    write();
    return compile(compiled, options).map((diagnostic) => {
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n');
      const index = diagnostic.file && byFile.get(diagnostic.file.fileName);
      if (index === undefined) return `compiler: TS${diagnostic.code} ${message}`;
      const snippet = snippets[index];
      const position = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
      const snippetLine = position.line + 1 - (preludes[index].match(/\n/g)?.length ?? 0);
      // Literal exports may contain escaped newlines; report their source
      // declaration plus a code-relative line, rather than a false source line.
      const sourceLine = snippet.carrier.startsWith('MDX export') ? snippet.line : snippet.line + snippetLine - 1;
      return `${snippet.page}:${sourceLine} [${snippet.carrier}, code line ${snippetLine}]: TS${diagnostic.code} ${message}`;
    });
  } finally {
    rmSync(work, {recursive: true, force: true});
  }
}

function main() {
  const read = (file, from) => [readFileSync(file, 'utf8'), relative(from, file)];
  const pages = walk(DOCS, /\.mdx?$/).map((file) => read(file, DOCS));
  // A README also describes its package from within, so only its examples are read.
  const readmes = packageDirectories(PACKAGES).map((directory) => read(join(directory, 'README.md'), ROOT));
  const snippets = [...pages, ...readmes].flatMap(([source, page]) => collectSnippets(source, page));
  if (!snippets.length) throw new Error('No supported documentation examples import @webmusic/*; check extraction and source paths.');
  const names = packageNames();
  const failures = [...checkSnippets(snippets), ...pages.flatMap(([source, page]) => unreachableNames(source, page, names))];
  if (failures.length) {
    console.error(`Doc snippet check failed with ${failures.length} problem(s):\n${failures.map((failure) => `- ${failure}`).join('\n')}`);
    console.error(`Checked ${snippets.length} examples against built declarations; rebuild packages if dist is stale.`);
    process.exitCode = 1;
  } else console.log(`Doc snippet check passed: ${snippets.length} examples (fences, inline scripts, and literal MDX code exports) compile against built declarations, and the names in the prose are exported.`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { main(); } catch (error) { console.error(error); process.exitCode = 1; }
}
