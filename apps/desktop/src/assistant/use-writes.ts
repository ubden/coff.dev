import type { Text } from '@coff/catalog';
import { useSyncExternalStore } from 'react';
import { GHOST } from '../texts-ghost.ts';
import { isOpen, lock } from './lock.ts';
import { settings } from './settings.ts';

/** Why no model writes on in a program now. False: one does when it is asked. */
export function useNoNext(): Text | false {
  const [set, locked] = [() => settings.now, () => lock.now];
  const now = useSyncExternalStore(settings.subscribe, set, set);
  const who = useSyncExternalStore(lock.subscribe, locked, locked);
  return !isOpen(now, who) || now.way === 'program' ? GHOST.needs : now.write === 'off' && GHOST.isOff;
}
