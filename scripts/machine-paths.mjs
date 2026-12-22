// A tracked file never names a directory of the machine it was written on:
// a user's home, a Windows profile or the system's temporary directories.
// Logs and evidence kept in the repository write a placeholder instead
// (`<local-worktree>`, `<local-home>`, `<local-tmp>`), as the audit index
// describes. `scripts/check-format.mjs` applies this to every tracked file.
import {homedir} from 'node:os';

/** Made-up users of test fixtures and documentation examples. */
const exampleUsers = new Set(['person', 'old', 'you', 'user', 'username', 'name']);

const shapes = /(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)([A-Za-z0-9._-]+)(?=[/\\])|\/var\/folders\/[A-Za-z0-9_+-]+\/|\/private\/(?:tmp|var)\//g;

/** The machine directories `text` names: the first on each line, with its 1-based line. */
export function machinePathsIn(text, {home = homedir()} = {}) {
  // A home such as `/root` is too short to tell from an ordinary string.
  const ownHome = home.split(/[\\/]/).filter(Boolean).length > 1 ? home : undefined;
  const found = [];
  const lines = text.split('\n');
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (ownHome !== undefined && line.includes(ownHome)) {
      found.push({line: index + 1, path: ownHome});
      continue;
    }
    for (const match of line.matchAll(shapes)) {
      if (match[1] !== undefined && exampleUsers.has(match[1])) continue;
      found.push({line: index + 1, path: match[0]});
      break;
    }
  }
  return found;
}
