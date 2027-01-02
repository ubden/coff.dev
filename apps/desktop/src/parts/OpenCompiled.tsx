import type { Item } from '@coff/catalog';
import { boardOf, speaksChip } from '@coff/sketch';
import { useRef } from 'react';
import { readProgramFile } from '../code/compiled.ts';
import { say, useText } from '../store.ts';
import { MACHINE } from '../texts-machine.ts';
import { Icon } from './Icon.tsx';

/** Hands a compiled program over in the form in which a project keeps it. When it does not work it says why, and nothing changes. */
export async function takeCompiled(file: File, item: Item, onOpen: (saved: string, name: string) => void): Promise<void> {
  const read = await readProgramFile(file, item);
  if ('saved' in read) onOpen(read.saved, file.name);
  else say(read.wrong);
}

/** Brings a program that was compiled elsewhere onto a board with one of the chips that are built here. */
export function OpenCompiled({ item, onOpen }: { item: Item; onOpen: (saved: string, name: string) => void }) {
  const text = useText();
  const input = useRef<HTMLInputElement>(null);
  if (!speaksChip(boardOf(item))) return null;
  return (
    <>
      <button type="button" className="file-libraries open-compiled" title={text(MACHINE.openHint)} aria-label={text(MACHINE.open)} onClick={() => input.current?.click()}>
        <Icon name="chip" />
        <span>{text(MACHINE.open)}</span>
      </button>
      <input
        ref={input}
        type="file"
        accept=".hex,.ihx,.elf,.bin"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void takeCompiled(file, item, onOpen);
          // The same file can be taken again.
          e.target.value = '';
        }}
      />
    </>
  );
}
