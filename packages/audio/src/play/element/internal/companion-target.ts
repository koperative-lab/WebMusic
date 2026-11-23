import {moduleOwner, observeCompanionInput, type ElementTargetState} from '@webmusic/kernel/element';
import type {ModuleHandle} from '@webmusic/kernel/module';
import {AUDIO_PLAYER_OWNER} from '../../../core/player-owner';

/**
 * Resolve the element an Audio companion (view or analyser) follows (DEC-068):
 * an assigned `.inputModule` first (DEC-094) — `null` follows nothing, a
 * module follows the Element that owns it, through any relays — then the
 * `input` selector's target or, with neither, the enclosing `<audio-player>`
 * scope by containment. Discovery is Kernel's shared companion resolution; an
 * Audio `port` attribute names an audio tap, so it never selects a source port.
 */
export function observeCompanionTarget(
  host: Element,
  callback: (target: Element | undefined, state: ElementTargetState) => void,
  assigned?: ModuleHandle | null,
): () => void {
  if (assigned === null) {
    callback(undefined, 'missing');
    return () => {};
  }
  if (assigned !== undefined) return observeAssignedOwner(host, assigned, callback);
  return observeCompanionInput(host, {capability: AUDIO_PLAYER_OWNER, portAttribute: false},
    (input) => callback(input.element, input.state === 'pending' ? 'missing' : input.state));
}

/**
 * Follow the Element that owns an assigned module: now, when the module (or
 * a relay it stands behind) changes, and when an Element announces a module,
 * which is how an owner that connects later is found. Reports only a change.
 */
function observeAssignedOwner(
  host: Element,
  assigned: ModuleHandle,
  callback: (target: Element | undefined, state: ElementTargetState) => void,
): () => void {
  let active = true;
  let current = moduleOwner(assigned);
  callback(current, current ? 'ready' : 'missing');
  const resolve = (): void => {
    if (!active) return;
    const next = moduleOwner(assigned);
    if (next === current) return;
    current = next;
    callback(next, next ? 'ready' : 'missing');
  };
  const unsubscribe = assigned.subscribe?.(resolve);
  const document = host.ownerDocument;
  // Module announcements bubble and are composed: any Element announcing one may be the owner.
  document?.addEventListener('webmusic:modulechange', resolve, true);
  return () => {
    if (!active) return;
    active = false;
    unsubscribe?.();
    document?.removeEventListener('webmusic:modulechange', resolve, true);
  };
}
