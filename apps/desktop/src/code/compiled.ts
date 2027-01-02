import type { Item, Text } from '@coff/catalog';
import { boardOf, FileFault, misfit, planOf, readSaved, savedFrom } from '@coff/sketch';
import type { DragEvent } from 'react';
import { MACHINE } from '../texts-machine.ts';

/** What the tools for these chips write. */
const ENDINGS = /\.(hex|ihx|elf|bin)$/i;
/** With all that helps to find mistakes an ELF file of a large program comes close to this. */
const LARGEST = 8 << 20;

export const isCompiled = (name: string): boolean => ENDINGS.test(name);

const withFiles = (e: DragEvent): void => void (e.dataTransfer.types.includes('Files') && e.preventDefault());
/**
 * A compiled program that is dropped on the code goes to `take`, in place of its letters landing in the text. Other
 * files are left to the editor, and never to the browser, which would show them in place of the app.
 */
export const dropCompiled = (take: (file: File) => void) => ({
  onDragOver: withFiles,
  onDropCapture: (e: DragEvent): void => {
    const file = [...e.dataTransfer.files].find((f) => isCompiled(f.name));
    if (!file) return;
    e.preventDefault();
    e.stopPropagation();
    take(file);
  },
  onDrop: withFiles,
});

/** What to do with the program of a board that somebody opens as if it were a project. */
export const notAProject = (name: string): Text | undefined => (isCompiled(name) || /\.(s|asm)$/i.test(name) ? { tr: MACHINE.deskFirst.tr.replace('{}', name), en: MACHINE.deskFirst.en.replace('{}', name) } : undefined);

/** Reads a compiled program for a board, as it is kept in a project, or says why it does not work. */
export async function readProgramFile(file: File, item: Item): Promise<{ saved: string } | { wrong: Text }> {
  const plan = planOf(boardOf(item)?.chip.model ?? '');
  const filled = (t: Text): Text => ({ tr: t.tr.replace('{}', file.name), en: t.en.replace('{}', file.name) });
  if (!plan || file.size > LARGEST) return { wrong: filled(plan ? MACHINE.tooLarge : MACHINE.noChip) };
  try {
    const saved = savedFrom(file.name.normalize('NFC'), new Uint8Array(await file.arrayBuffer()));
    const wrong = misfit(readSaved(saved).image, plan);
    return wrong ? { wrong } : { saved };
  } catch (e) {
    return { wrong: e instanceof FileFault ? { tr: `${file.name}: ${e.tr}`, en: `${file.name}: ${e.en}` } : filled(MACHINE.unread) };
  }
}
