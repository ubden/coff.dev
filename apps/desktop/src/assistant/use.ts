import { useSyncExternalStore } from 'react';
import { follow } from './follow-desk.ts';
import { keys } from './keys.ts';
import { isOpen, lock } from './lock.ts';
import { settings } from './settings.ts';

export const useSettings = () => useSyncExternalStore(settings.subscribe, () => settings.now);
export const useLock = () => useSyncExternalStore(lock.subscribe, () => lock.now);
export const useKeys = () => useSyncExternalStore(keys.subscribe, () => keys.now);
/** The file that the desk is tied to, or null. */
export const useFollowing = () => useSyncExternalStore(follow.subscribe, () => follow.now);
/** Whether the assistant is switched on and not locked. */
export const useAssistant = (): boolean => isOpen(useSettings(), useLock());
