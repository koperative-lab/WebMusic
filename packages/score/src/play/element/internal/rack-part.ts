import type {Rack} from '../../headless/rack';
import type {ModuleHandle} from '@webmusic/kernel/module';

/**
 * How a mixing desk tells the player wrapping it which rack to drive.
 *
 * ```html
 * <score-player>              <!-- the transport -->
 *   <score-rack-control></score-rack-control>   <!-- the desk, over a headless Rack -->
 * </score-player>
 * ```
 *
 * The rack's MEMBERS are headless — a member is a score and a sound, not an
 * element — so nothing below the desk is a custom element. Only this one hop is
 * a DOM concern: which rack the transport above should take.
 *
 * The desk announces, and the player also pulls at its own mount and when a
 * desk comes or goes below it. Both, because custom-element upgrade is grouped
 * by tag rather than by tree position: this package's demo defines
 * `score-player` before `score-rack-control`, so whichever half of the exchange
 * happens depends on which tag was defined first, and neither half is
 * guaranteed to be the one that lands.
 */

/** The official tag of a desk; one at a tag of the page's is known by {@link isRackDesk}. */
const RACK_DESK_TAG = 'score-rack-control';

/** Bubbles from a desk when its rack changes. */
export const RACK_SHARE_EVENT = 'webscore:rack';

export interface RackShareDetail {
  rack: Rack | undefined;
}

/** Bubbles from a part when its declaration changes; the desk reconciles. */
export const RACK_PART_EVENT = 'webscore:rack-part';

/** What a declared part contributes to the rack its desk owns. */
export interface RackPartDeclaration {
  id: string;
  score: import('../../../core').Score;
  sound?: import('../../headless/audio-contracts').HeadlessSynth;
}

export interface RackPartElementLike extends Element {
  /** The declaration, or undefined until this part has resolved a score. */
  rackPartDeclaration(): RackPartDeclaration | undefined;
  /** Visual readiness is rendered by the owning desk, never the declaration. */
  rackPartStatus?(): {kind: 'ready' | 'loading' | 'waiting' | 'error'; message?: string};
}

export function isRackPart(node: Element): node is RackPartElementLike {
  return typeof (node as {rackPartDeclaration?: unknown}).rackPartDeclaration === 'function';
}

/** Whether this node is the desk a part belongs to. */
export function isRackDesk(node: Element): boolean {
  return node.tagName.toLowerCase() === RACK_DESK_TAG ||
    (typeof (node as Partial<ModuleRackPartHost>).rackPartModule === 'function');
}

/** Whether a node that came or went is a desk or holds one. */
export function holdsRackDesk(node: Node): boolean {
  if (node.nodeType !== 1) return false;
  const element = node as Element;
  return isRackDesk(element) || [...element.querySelectorAll('*')].some(isRackDesk);
}

/** Public structural capability used by custom-tag modular desks and parts. */
export interface ModuleRackPartHost extends Element {
  rackPartModule(part: RackPartElementLike): ModuleHandle | undefined;
}
