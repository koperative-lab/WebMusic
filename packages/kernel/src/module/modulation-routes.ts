// Connecting a modulation from inside a graph (DEC-106). Whoever runs a
// project lends this to its modules, so that a control of modulations — a
// matrix of sources against parameters — connects a control signal to a
// parameter nobody cabled it to, and the project keeps what was connected as
// one more of its modulations: saved, exported and shown as any other.
//
// Ownership: the lender owns what is connected and releases it with the
// project. A module that asks borrows the mapping it is given, to read its
// depth and to set it; it never releases it.

import {createCapabilityKey, type CapabilityKey} from './capability';
import type {ParamMapping} from './param-audio';

/** One modulation to connect: a module's control outlet, a parameter of a module, and how far it is carried. */
export interface ModulationRoute {
  readonly source: Readonly<{moduleId: string; port: string}>;
  readonly target: Readonly<{moduleId: string; param: string}>;
  /** How far the signal carries the parameter, in the parameter's unit; below zero turns the signal over. */
  readonly depth: number;
  readonly polarity?: 'bipolar' | 'unipolar';
}

/**
 * The modulations of a running project, kept with it: connect one more, or take
 * one away, as an edit of the project.
 */
export interface ModulationRoutes {
  /**
   * Connect one more modulation and keep it with the project. Returns the
   * mapping, borrowed; undefined when the source has no such signal or the
   * parameter is not there, and then nothing is changed. Throws when the
   * project cannot be edited now or the parameter takes no modulation.
   */
  connect(route: ModulationRoute): ParamMapping | undefined;
}

/** The capability key under which a context lends its modules the making of modulations. */
export const MODULATION_ROUTES: CapabilityKey<ModulationRoutes> = /* @__PURE__ */ createCapabilityKey<ModulationRoutes>('webmusic.modulation-routes', {shared: true});
