import { OWN, titleOf, type Text } from '@coff/catalog';
import { BrokenChip, CHIP_FILE, chipItem, emptyProject, openChips, withChip, type NamedChip } from '@coff/project';
import type { Arrival } from './arrive.ts';
import { CHIPS } from './texts-chips.ts';

/** A file with chips is never bigger. */
const FILE_ROOM = 8_000_000;

async function read(file: File): Promise<NamedChip[]> {
  if (file.size > FILE_ROOM) throw new Error('too big');
  return openChips(new Uint8Array(await file.arrayBuffer()));
}

/** The chips in a file from the computer, or what is wrong with it. */
export async function chipsIn(file: File): Promise<NamedChip[] | Text> {
  try {
    return await read(file);
  } catch (e) {
    return e instanceof BrokenChip ? e.words() : CHIPS.noChip;
  }
}

/** A project with the chip of a .coffchip file on the desk, for somebody who opens it like a circuit. Undefined for other files. */
export async function chipArrival(file: File): Promise<Arrival | undefined> {
  if (!file.name.toLowerCase().endsWith(CHIP_FILE)) return undefined;
  const [named] = await read(file);
  if (!named) throw new Error('structure');
  const { item } = chipItem(named.name, named.chip);
  const name = item ? titleOf(item).en : named.name;
  const { project } = withChip(emptyProject(name), named)!;
  return { name, project: { ...project, items: [{ uid: 'i1', item: OWN + named.name, at: [0, 0], rot: 0 }] } };
}
