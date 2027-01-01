import type { Text } from '@coff/catalog';
import type { Finding } from '@coff/project';
import { C } from '../texts-chat.ts';

/** Puts one text into another, in both languages. */
export const both = (text: Text, with_: Text): Text => ({ tr: text.tr.replace('{}', () => with_.tr), en: text.en.replace('{}', () => with_.en) });
/** A question about a finding of the check. */
export const aboutFinding = (f: Finding): Text => both(C.findingAsk, { tr: `${f.title.tr}. ${f.text.tr}`, en: `${f.title.en}. ${f.text.en}` });
/** A question about a program that does not start. The program itself is the one file that needs no name. */
export const aboutProgram = ({ file, line, text }: { file?: string | undefined; line: number; text: Text }): Text => {
  const where = (lang: 'tr' | 'en') => (file === undefined ? C.programLine : C.fileLine)[lang].replace('{line}', String(line)).replace('{file}', () => file!.replace('libraries/', ''));
  return both(C.programAsk, { tr: where('tr') + text.tr, en: where('en') + text.en });
};
