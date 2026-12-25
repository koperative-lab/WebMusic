// The project's automation, lent to its modules (DEC-145): an arrangement's
// lanes read and edit the automation records of the project they are in, as
// a metronome sets its tempo through the musical time it is lent. Whoever
// runs the project applies each change at once and saves it with the project.

import {createCapabilityKey, type CapabilityKey} from './capability';
import type {ProjectAutomationRecord} from './project-types';

/** A parameter automation may follow: a module's published parameter, with its label and range. */
export interface AutomatableParameter {
  readonly moduleId: string;
  readonly param: string;
  /** The module's label and the parameter's, for a list. */
  readonly label: string;
  /** Legal limits for values in a record, in parameter units. */
  readonly min: number;
  readonly max: number;
  /** The sweep of an editing control, when narrower than the legal limits. */
  readonly displayRange?: Readonly<{min: number; max: number}>;
  /** Current base in parameter units, for starting a lane without a jump. */
  readonly baseValue?: number;
}

/** The project's automation, as a runtime lends it to its modules (DEC-145): read it, list what it may name, replace it, and hear it change. */
export interface ProjectAutomationAccess {
  /** The project's automation records now. */
  records(): readonly ProjectAutomationRecord[];
  /** The parameters of the project's modules that a record may name. */
  parameters(): readonly AutomatableParameter[];
  /** Replace the records; they are validated first, and nothing changes when they do not read. */
  update(records: readonly ProjectAutomationRecord[]): void;
  /** Told after every update. */
  subscribe(listener: () => void): () => void;
}

/** The capability a project runtime lends its automation under. */
export const PROJECT_AUTOMATION: CapabilityKey<ProjectAutomationAccess> = /* @__PURE__ */ createCapabilityKey<ProjectAutomationAccess>('webmusic.project-automation', {shared: true});
