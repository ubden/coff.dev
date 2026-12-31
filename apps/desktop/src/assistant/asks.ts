import type { Text } from '@coff/catalog';
import type { Finding } from '@coff/project';
import { C } from '../texts-chat.ts';

/** Puts one text into another, in both languages. */
export const both = (text: Text, with_: Text): Text => ({ tr: text.tr.replace('{}', () => with_.tr), en: text.en.replace('{}', () => with_.en) });
/** A question about a finding of the check. */
export const aboutFinding = (f: Finding): Text => both(C.findingAsk, { tr: `${f.title.tr}. ${f.text.tr}`, en: `${f.title.en}. ${f.text.en}` });
/** A question about a program that does not start. */
export const aboutProgram = ({ line, text }: { line: number; text: Text }): Text => both(C.programAsk, { tr: C.programLine.tr.replace('{}', String(line)) + text.tr, en: C.programLine.en.replace('{}', String(line)) + text.en });
