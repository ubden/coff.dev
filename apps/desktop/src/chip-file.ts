import { OWN, titleOf, type Lang, type Text } from '@coff/catalog';
import { BrokenChip, CHIP_FILE, chipItem, emptyProject, isZip, openChips, unzip, withChip, type NamedChip } from '@coff/project';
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

const CIRCUIT = /(^|\/)[^/]*\.coff$|(^|\/)diagram\.json$|\.html?$/i;
/** A .zip with the files of chips and without a circuit. */
async function onlyChips(file: File): Promise<boolean> {
  const data = new Uint8Array(await file.slice(0, FILE_ROOM).arrayBuffer());
  if (file.size > FILE_ROOM || !isZip(data)) return false;
  const files = await unzip(data, (name) => CIRCUIT.test(name) || /(^|[./])chip\.json$/i.test(name));
  return files.length > 0 && !files.some((f) => CIRCUIT.test(f.name));
}

/** A project with the chips of a file on the desk, for somebody who opens it like a circuit. Undefined for other files. */
export async function chipArrival(file: File, lang: Lang = 'en'): Promise<Arrival | undefined> {
  if (!file.name.toLowerCase().endsWith(CHIP_FILE) && !(await onlyChips(file).catch(() => false))) return undefined;
  let project = emptyProject('');
  let x = 0;
  for (const named of await read(file)) {
    const made = withChip(project, named);
    const { item } = chipItem(named.name, named.chip);
    if (!made || !item) continue;
    project = { ...made.project, name: project.name || titleOf(item)[lang], items: [...made.project.items, { uid: `i${project.items.length + 1}`, item: OWN + made.name, at: [x, 0], rot: 0 }] };
    x += item.size[0] + 15;
  }
  return { name: project.name, project };
}
