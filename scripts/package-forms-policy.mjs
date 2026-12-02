// DEC-097: the packages hold no objects. A package exports Components,
// Headless classes and API; what a graph places is a module saved by its type
// and its options by name. This policy is the executable part of that rule.

const RULES = Object.freeze([
  [/webmusic\.object\b/, 'names an object-prefixed module type; a module type names the module, such as `webmusic.metro`'],
  [/\b(?:ALL_)?OBJECT_(?:NAMES|DEFINITIONS|PLUGIN_PREFIX)\b/, 'declares a list of object names or an object prefix; object names are a graph editor\'s'],
  [/\bparseArgs\b|\bconfig\.args\b|\bconfig\[\s*['"]args['"]\s*\]/, 'reads object argument text; a record carries its options by name'],
]);

/** An export map key that names an object entry: `./objects`, `./play/object`. */
const OBJECT_ENTRY = /(?:^|[./-])objects?(?:$|[/-])/;

/**
 * The problems of one package against DEC-097. `entries` are its export map
 * keys; `files` its source modules as `{path, text}`.
 */
export function packageFormProblems({entries, files}) {
  const problems = [];
  for (const entry of entries) {
    if (OBJECT_ENTRY.test(entry)) problems.push(`exports the entry \`${entry}\`; the packages hold no objects (DEC-097).`);
  }
  for (const {path, text} of files) {
    for (const [pattern, reason] of RULES) {
      if (pattern.test(text)) problems.push(`${path} ${reason} (DEC-097).`);
    }
  }
  return problems;
}
