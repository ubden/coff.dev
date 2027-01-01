/** The key that goes with a letter, as it is written on this computer. */
export const MOD = /Mac/.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl+';

/** A name that every system accepts as a file name. */
export const fileName = (name: string): string => name.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.+$/, '') || 'coff';
