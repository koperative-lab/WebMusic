import {moduleOwner, observeCompanionInput, type ElementTargetState} from '@webmusic/kernel/element';
import {SOURCE_SCHEMAS, type ModuleHandle, type SourcePort} from '@webmusic/kernel/module';
import type {AudioClip} from '../../../core';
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

/**
 * A Session-aware Element owns transport commands even when it exposes
 * a Headless player. Calling the engine directly bypasses the shared clock.
 * Legacy hosts may expose only a nested player or be the player themselves.
 */
export function companionPlayer<T extends {seek?(seconds: number): unknown}>(target?: EventTarget): T | undefined {
  const host = target as (T & {readonly player?: T; readonly sessionTransport?: unknown}) | undefined;
  if (host?.sessionTransport && host.seek) return host;
  return host?.player ?? host;
}

/**
 * Resolve what an Audio view of a recording follows (DEC-169): as
 * {@link observeCompanionTarget}, until the view's `port` names a source port
 * of its input module — then, as a Score view's `port` does, the module found
 * through `.inputModule`, `input` or containment lends that port, whose
 * `webmusic.audio-clip` the view draws, and the module's owner its time.
 * `pending` (the module publishes no port of that name yet) reports `missing`.
 */
export function observeCompanionSource(
  host: Element,
  callback: (target: Element | undefined, state: ElementTargetState, source?: SourcePort<AudioClip>) => void,
  assigned?: ModuleHandle | null,
): () => void {
  if (assigned === null || host.getAttribute('port') === null) {
    return observeCompanionTarget(host, (target, state) => callback(target, state), assigned);
  }
  return observeCompanionInput(host, {capability: AUDIO_PLAYER_OWNER, assigned, port: 'source', schemaId: SOURCE_SCHEMAS.audioClip},
    (input) => {
      const owner = input.module ? moduleOwner(input.module) : input.element;
      const state = input.state === 'pending' ? 'missing' : input.state;
      callback(state === 'ready' ? owner : undefined, state, input.port as SourcePort<AudioClip> | undefined);
    });
}
