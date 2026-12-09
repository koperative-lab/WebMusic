// ============================================================================
// @webmusic/kernel/react — React readings of Kernel's module contracts
// (DEC-165): a Session's committed snapshot and a module's ports. Each hook
// borrows what it reads: it subscribes while mounted and never commands or
// disposes it. Nothing here is Score's or Audio's, so both families' `/react`
// entries carry these hooks, as their `/play/drivers` carry Kernel's drivers.
//
// React is an optional peer: importing this entry without React installed is
// a caller error, as for a family's `/react` entry.
// ============================================================================

import {useCallback, useRef, useSyncExternalStore} from 'react';
import type {ModuleHandle, ModulePort} from './module';
import type {ModuleSession, SessionTransportSnapshot} from './session';

/**
 * Read a Session's committed snapshot in React (DEC-068). The hook borrows the
 * Session: it subscribes while mounted and never commands or disposes it.
 */
export function useSessionSnapshot(session: ModuleSession | undefined): SessionTransportSnapshot | undefined {
  // `snapshot` is a fresh frozen value per read; cache the committed one per
  // Session so React sees a stable value between notifications.
  const cache = useRef<{session?: ModuleSession; value?: SessionTransportSnapshot}>({});
  const read = () => {
    if (cache.current.session !== session) cache.current = {session, value: session?.snapshot};
    return cache.current.value;
  };
  const subscribe = useCallback((notify: () => void) => session?.subscribe((event) => {
    cache.current = {session, value: event.snapshot};
    notify();
  }) ?? (() => {}), [session]);
  return useSyncExternalStore(subscribe, read, read);
}

/**
 * Read a module's current ports in React, refreshed on the module's change
 * notifications. The module stays borrowed.
 */
export function useModulePorts(module: ModuleHandle | undefined): readonly ModulePort[] {
  const empty = useRef<readonly ModulePort[]>(Object.freeze([]));
  const subscribe = useCallback((notify: () => void) => module?.subscribe?.(() => notify()) ?? (() => {}), [module]);
  const read = () => module?.ports?.() ?? empty.current;
  return useSyncExternalStore(subscribe, read, read);
}
