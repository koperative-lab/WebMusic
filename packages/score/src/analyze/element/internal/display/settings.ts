// Musical attribute text the Score Analyze Elements share (DEC-113).

import type {BeatGroups, Key} from '../../../core';

/** `2+3` or `2+3 2+2+3`: one grouping per irregular meter numerator. */
export function parseBeatGroups(raw: string | null): BeatGroups | undefined {
  if (raw === null) return undefined;
  const lists = raw.trim().replace(/\s+/g, ' ').replace(/ ?\+ ?/g, '+').split(/[ ,;]+/).filter(Boolean)
    .map((list) => list.split('+').map((value) => Number(value.trim())));
  return lists.length === 0 ? undefined : lists;
}

/** `C major`, `F# minor`: a spelled tonic and a mode, or `undefined`. */
export function parseKey(raw: string | null): Key | undefined {
  if (!raw) return undefined;
  const match = /^([A-Ga-g](?:#|b)?)\s+(major|minor)$/i.exec(raw.trim());
  if (!match) return undefined;
  return {tonic: `${match[1]![0]!.toUpperCase()}${match[1]!.slice(1)}`, mode: match[2]!.toLowerCase() as Key['mode']};
}
