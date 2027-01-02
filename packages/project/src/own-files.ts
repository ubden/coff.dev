import { BrokenChip, chipName, isChipName, readChip, type ChipFiles } from './own-form.ts';
import { isModelChip } from './spice-item.ts';
import { PICTURE_ROOM, TOO_BIG, type Drawing } from './own-picture.ts';
import { fullChip, plainChip } from './own-plain.ts';
import { isZip, textOf, unzip, zip, type Loose } from './zip.ts';

// A chip on its way from one person to another: as one file (.coffchip), or as the two files that other tools know,
// counter.chip.json and counter.chip.c, together in a .zip. The model of a maker has its text in counter.chip.lib.

export interface NamedChip {
  name: string;
  chip: ChipFiles;
}

/** End of the name of a chip in one file. */
export const CHIP_FILE = '.coffchip';

/** A chip in one file. */
export const writeChip = ({ name, chip }: NamedChip): string => `${JSON.stringify({ format: 1, chip: name, ...chip }, null, 1)}\n`;

const ENDS: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/svg+xml': 'svg' };
const KINDS: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', svg: 'image/svg+xml' };

/** The files of a chip under the names that the documentation of the chips interface uses, and its picture. */
export function chipFiles({ name, chip }: NamedChip): Map<string, string | Uint8Array> {
  const files = new Map<string, string | Uint8Array>([[`${name}.chip.json`, plainChip(chip.description)], [`${name}.chip.${isModelChip(chip) ? 'lib' : 'c'}`, chip.program]]);
  const picture = /^data:([a-z/+]+)(?:;[a-z0-9=-]+)*?(;base64)?,(.*)$/is.exec(chip.picture ?? '');
  const end = ENDS[picture?.[1] ?? ''];
  if (picture && end) files.set(`${name}.${end}`, picture[2] ? Uint8Array.from(atob(picture[3]!), (c) => c.charCodeAt(0)) : decodeURIComponent(picture[3]!));
  return files;
}
export const zipChip = (named: NamedChip): Uint8Array<ArrayBuffer> => zip(chipFiles(named));

/** The picture of a file as an address, before anybody has looked at it. */
export function pictureHref(name: string, data: Uint8Array): Drawing['href'] | undefined {
  const kind = KINDS[name.toLowerCase().split('.').at(-1)!];
  if (!kind || data.length > PICTURE_ROOM) return undefined;
  let letters = '';
  for (let i = 0; i < data.length; i += 8192) letters += String.fromCharCode(...data.subarray(i, i + 8192));
  return `data:${kind};base64,${btoa(letters)}`;
}

const DESCRIPTION = /(?:^|\/)(?:([^/]+)\.)?chip\.json$/i;

/** Chips among some files: each has a description, and next to it a program with the same name. */
export function chipsAmong(files: readonly Loose[]): NamedChip[] {
  const found: NamedChip[] = [];
  const text = (data: Uint8Array): string => {
    const words = textOf(data);
    if (words === undefined) throw new Error('structure');
    return words.replace(/^\uFEFF/, '');
  };
  for (const f of files) {
    const named = DESCRIPTION.exec(f.name);
    if (!named) continue;
    const base = f.name.slice(0, -'.json'.length);
    const same = (name: string) => files.find((o) => o.name.toLowerCase() === name.toLowerCase());
    const program = same(`${base}.c`) ?? same(`${base}.cpp`) ?? same(`${base}.lib`) ?? same(`${base.replace(/chip$/i, '')}model.lib`);
    if (!program) continue;
    // `chip.json` in a folder has the name of the folder.
    const word = named[1] ?? f.name.split('/').at(-2) ?? 'chip';
    const stem = base.replace(/\.?chip$/i, '');
    const picture = Object.keys(KINDS).map((end) => same(`${stem || 'chip'}.${end}`) ?? same(`${base}.${end}`)).find((p) => p);
    const href = picture && pictureHref(picture.name, picture.data);
    const name = isChipName(word) ? word : chipName(word);
    if (picture && (!href || href.length > PICTURE_ROOM)) throw new BrokenChip(name, { line: 0, col: 1, length: 1, text: TOO_BIG.wrong });
    found.push({ name: chipName(name, found.map((o) => o.name)), chip: readChip(name, { description: fullChip(text(f.data)), program: text(program.data), ...(href && { picture: href }) }) });
  }
  return found;
}

/** Reads the chips out of a file that may come from anywhere: one chip, or a .zip with some. Throws an Error when there is none. */
export async function openChips(data: Uint8Array): Promise<NamedChip[]> {
  if (isZip(data)) {
    const chips = chipsAmong(await unzip(data, (name) => /\.(json|c|cpp|lib|png|jpe?g|svg)$/i.test(name)));
    if (!chips.length) throw new Error('structure');
    return chips;
  }
  const one = JSON.parse(textOf(data) ?? '') as { format?: unknown; chip?: unknown };
  if (typeof one !== 'object' || one === null || one.format !== 1 || typeof one.chip !== 'string') throw new Error('structure');
  return [{ name: one.chip, chip: readChip(one.chip, one) }];
}
