import type {UiObjectFamilySlug} from '../../../shared/ui-presenter-catalog';
import {mountDrawnFamily} from './drawn';
import {mountReadoutsFamily} from './readouts';
import {mountSignalsFamily} from './signals';
import {mountValuesFamily} from './values';
import type {UiObjectDemoHandle} from './types';

const FAMILIES: Readonly<Record<UiObjectFamilySlug, (host: HTMLElement) => UiObjectDemoHandle>> = {
  values: mountValuesFamily,
  drawn: mountDrawnFamily,
  readouts: mountReadoutsFamily,
  signals: mountSignalsFamily,
};

/** Mount every object of one family, with its defaults, in one canvas (DEC-110). */
export function mountUiObjectFamily(family: string, host: HTMLElement): UiObjectDemoHandle {
  const mount = FAMILIES[family as UiObjectFamilySlug];
  if (!mount) throw new Error(`No canvas is registered for the UI object family ${family}`);
  return mount(host);
}
