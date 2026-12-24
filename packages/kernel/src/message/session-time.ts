import type {ModuleContext} from '../module/context';
import {MUSICAL_TIME, createMusicalTimeSource, type MusicalTimeSource} from '../module/musical-time';
import type {ModuleSession} from '../session';
import {DEFAULT_MUSICAL_TEMPO, TempoMap} from '../transport';

/**
 * The musical time of the Session a module follows: the one its context lends
 * with that Session, or, for a module given a Session of its own, one made over
 * it at the tempo it was lent.
 */
export function musicalTimeOf(session: ModuleSession, lent: MusicalTimeSource | undefined, context: ModuleContext | undefined): MusicalTimeSource {
  if (lent && session === context?.session && lent === context.capabilities.get(MUSICAL_TIME)) return lent;
  const tempo = () => lent?.tempo() ?? DEFAULT_MUSICAL_TEMPO;
  const made = createMusicalTimeSource(session, tempo, undefined, () => lent?.map?.() ?? new TempoMap(tempo()));
  if (!lent) return made;
  return {...made, subscribe(listener) {
    const releases = [made.subscribe(listener), lent.subscribe((change, at) => { if (change === 'tempo') listener(change, at); })];
    return () => { for (const release of releases) release(); };
  }};
}
