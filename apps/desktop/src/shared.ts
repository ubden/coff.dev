import { ask, installed } from './shell.ts';

/** Circuits that a school lays down on its computers, see docs/schools.md. */
let known: Promise<string[]> | undefined;

/** Their files, in the order in which a person counts: 2 comes before 10. Only the installed program has some. */
export const classCircuits = (): Promise<string[]> =>
  (known ??= installed() ? ask<string[]>('shared_circuits').then((names) => names.sort(new Intl.Collator(['tr', 'en'], { numeric: true }).compare), () => []) : Promise.resolve([]));

/** One of them as a file that the person could have opened. It stays as it is: whoever opens it gets a copy. */
export const classFile = async (name: string): Promise<File> => new File([await ask<ArrayBuffer>('shared_circuit', { name })], name);

/** `1 - Blinking light.coff` without its ending. */
export const classTitle = (name: string): string => name.replace(/\.coff$/i, '');
