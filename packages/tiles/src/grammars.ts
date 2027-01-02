import { ARDUINO } from './arduino.ts';
import { PYTHON } from './python/python.ts';
import type { Grammar } from './syntax.ts';
import type { Speech } from './types.ts';

/** The languages that can be read so far. A program in another one is a single grey block. `python` serves its relatives as well. */
const GRAMMARS: Partial<Record<Speech, Grammar>> = { arduino: ARDUINO, python: PYTHON };

/** What counts for this language: its own, or that of `python` for its relatives. */
export const forSpeech = <T>(by: Partial<Record<Speech, T>> | undefined, speech: Speech): T | undefined => by?.[speech] ?? (speech === 'arduino' ? undefined : by?.python);

export const grammarOf = (speech: Speech): Grammar | undefined => forSpeech(GRAMMARS, speech);
