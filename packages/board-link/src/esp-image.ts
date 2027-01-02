import { address, fixedWords, readLe16, readLe32 } from './bytes.ts';
import { chipName, type EspChip } from './esp-chips.ts';
import type { Piece } from './ihex.ts';
import { BoardTrouble, t } from './trouble.ts';

// The head of a program for a chip of Espressif, and the table of the parts of its flash. Both are described in their programming guide.

const MAGIC = 0xe9;
const ROOM_MB = [1, 2, 4, 8, 16, 32, 64, 128];

export interface EspHead {
  /** Undefined for an ESP8266: its programs do not say it. */
  chip: string | undefined;
  /** Size of the flash that the program counts on, in bytes. */
  flash: number | undefined;
  /** What the program says about itself. */
  about: EspAbout | undefined;
}
export interface EspAbout {
  name: string;
  version: string;
  built: string;
  /** Version of the base it was built on. */
  idf: string;
}

/** What the program of a chip says about itself. It lies behind the first two heads. */
export function readAbout(image: Uint8Array): EspAbout | undefined {
  if (readLe32(image, 0x20) !== 0xabcd5432) return undefined;
  const words = (at: number, length: number) => fixedWords(image.subarray(0x20 + at, 0x20 + at + length));
  return { version: words(16, 32), name: words(48, 32), built: `${words(96, 16)} ${words(80, 16)}`.trim(), idf: words(112, 32) };
}

/** Reads the head of a program. Undefined: these bytes are none. */
export function readHead(image: Uint8Array): EspHead | undefined {
  const [magic, segments] = image;
  if (magic !== MAGIC || !segments || segments > 16 || image.length < 24) return undefined;
  const flash = ROOM_MB[image[3]! >> 4];
  // Chips newer than the ESP8266 have sixteen more bytes here. The first one names a pin, or 0xEE for none.
  const id = readLe16(image, 12);
  const long = image[23]! <= 1 && chipName(id) !== undefined && image.subarray(19, 23).every((b) => b === 0);
  return { chip: long ? chipName(id) : undefined, flash: flash && flash * 1024 * 1024, about: readAbout(image) };
}

/** One part of the flash. */
export interface Part {
  label: string;
  type: number;
  subtype: number;
  at: number;
  size: number;
}

/** Reads the table of the parts. Empty: these bytes are none. */
export function readParts(table: Uint8Array): Part[] {
  const out: Part[] = [];
  for (let at = 0; at + 32 <= table.length && out.length < 95; at += 32) {
    if (readLe16(table, at) !== 0x50aa) break;
    out.push({ type: table[at + 2]!, subtype: table[at + 3]!, at: readLe32(table, at + 4), size: readLe32(table, at + 8), label: fixedWords(table.subarray(at + 12, at + 28)) });
  }
  return out;
}

const TABLE = 0x8000;
/** The parts that hold a program: the only one of a board, or one of several that take turns. */
export const programsIn = (parts: readonly Part[]): Part[] => parts.filter((p) => p.type === 0 && (p.subtype === 0 || (p.subtype >= 0x10 && p.subtype < 0x20))).sort((a, b) => a.subtype - b.subtype);

/** The sum behind a turn. It counts like the one of a ZIP file, but begins with other bits. */
function turnSum(turn: Uint8Array): number {
  let sum = 0;
  for (const b of turn) {
    sum ^= b;
    for (let i = 0; i < 8; i++) sum = sum & 1 ? (sum >>> 1) ^ 0xedb88320 : sum >>> 1;
  }
  return ~sum >>> 0;
}

/** The part that a board starts from. `turns`: what the part `otadata` holds, two sectors of 4 KB. The higher number with a good sum counts. */
export function startsFrom(parts: readonly Part[], turns: Uint8Array | undefined): Part | undefined {
  const all = programsIn(parts);
  const slots = all.filter((p) => p.subtype);
  const last = Math.max(0, ...[0, 0x1000].map((at) => (turns && turns.length >= at + 32 && turnSum(turns.subarray(at, at + 4)) === readLe32(turns, at + 28) ? readLe32(turns, at) : 0)));
  return (last && slots.length ? slots[(last - 1) % slots.length] : undefined) ?? all[0];
}

/** What a file for a chip of Espressif is. */
export type EspKind = 'whole' | 'firmware' | 'loader' | 'table' | 'turns' | 'program' | 'copy' | 'unknown';

export interface EspFile {
  name: string;
  data: Uint8Array;
}

/** A copy of a stretch of the flash says in its name where it came from: `flash-0x1000.bin`. Browsers put a number behind it. */
export const nameOfCopy = (at: number): string => `flash-0x${at.toString(16)}.bin`;
const placeInName = (name: string): number | undefined => {
  const said = /^flash-0x([\da-f]{1,8})\b/i.exec(name)?.[1];
  return said === undefined ? undefined : parseInt(said, 16);
};

/** Looks at the bytes first and at the name second. */
export function kindOfBin({ name, data }: EspFile, { boot }: EspChip): EspKind {
  const head = readHead(data);
  if (readParts(data).length) return 'table';
  // Everything from the first byte of the flash on.
  if (readParts(data.subarray(TABLE, TABLE + 0xc00)).length && (boot ? readHead(data.subarray(boot)) : head)) return 'whole';
  // The same without the empty bytes in front. MicroPython comes like this.
  if (boot && head && readParts(data.subarray(TABLE - boot, TABLE - boot + 0xc00)).length) return 'firmware';
  if (/boot_app0\.bin$/i.test(name) || (data.length === 0x2000 && readLe32(data, 0) === 1)) return 'turns';
  if (!head) return placeInName(name) === undefined ? 'unknown' : 'copy';
  if (head.about) return 'program';
  return /bootloader/i.test(name) ? 'loader' : 'program';
}

/** Pieces for the flash, with the names of their files. */
export interface EspPlan {
  pieces: (Piece & { name: string; kind: EspKind })[];
  /** Only the program is there. The rest has to lie on the board already, and the board knows where the program belongs. */
  alone: boolean;
}

const MEBI = 1024 * 1024;

/**
 * Works out where each file belongs. `at`: places that the person typed in, by the name of the file.
 * Throws when a file is made for another chip, does not fit or has no place.
 */
export function planEsp(files: readonly EspFile[], chip: EspChip, { flash, at = {} }: { flash?: number | undefined; at?: Readonly<Record<string, number>> } = {}): EspPlan {
  if (!files.length) throw new BoardTrouble('file', t('Dosya seçilmedi.', 'No file was chosen.'));
  const kinds = files.map((f) => kindOfBin(f, chip));
  const table = files[kinds.indexOf('table')];
  const parts = table ? readParts(table.data) : [];
  const program = programsIn(parts)[0]?.at ?? 0x10000;
  const turns = parts.find((p) => p.type === 1 && p.subtype === 0)?.at ?? 0xe000;
  const old = chip.name === 'ESP8266';
  const usual: Record<EspKind, number | undefined> = { whole: 0, firmware: chip.boot, loader: chip.boot, table: TABLE, turns, program: old ? 0 : program, copy: undefined, unknown: undefined };
  const pieces = files.map(({ name, data }, i) => {
    const kind = kinds[i]!;
    const place = at[name] ?? placeInName(name) ?? usual[kind];
    if (place === undefined)
      throw new BoardTrouble(
        'file',
        t(`"${name}" dosyasının nereye yazılacağı belli değil.`, `It is not clear where the file "${name}" belongs.`),
        t('Adı ".merged.bin" ile biten dosyayı seç: her şey onun içindedir. Ya da adresi kendin yaz.', 'Choose the file whose name ends in ".merged.bin": it holds everything. Or type the address yourself.'),
      );
    return { name, data, at: place, kind };
  });
  pieces.sort((a, b) => a.at - b.at);
  for (const [i, { name, at: place, data, kind }] of pieces.entries()) {
    if (!data.length) throw new BoardTrouble('file', t(`"${name}" dosyası boş.`, `The file "${name}" is empty.`));
    if (!Number.isInteger(place) || place < 0 || place % 0x1000) throw new BoardTrouble('file', t(`"${name}" için adres 0x1000'in katı olmalı.`, `The address for "${name}" has to be a multiple of 0x1000.`));
    const next = pieces[i + 1];
    if (next && place + data.length > next.at) throw new BoardTrouble('file', t(`"${name}" ile "${next.name}" aynı yere yazılacaktı.`, `"${name}" and "${next.name}" would be written to the same place.`), t('Yalnızca ".merged.bin" dosyasını seç ya da adresleri düzelt.', 'Choose only the ".merged.bin" file, or correct the addresses.'));
    const head = readHead(kind === 'whole' ? data.subarray(chip.boot) : data);
    if (head?.chip && head.chip !== chip.name) throw new BoardTrouble('chip', t(`"${name}" ${head.chip} çipi için yapılmış. Kartındaki çip ${chip.name}.`, `"${name}" was made for the chip ${head.chip}. The chip of your board is ${chip.name}.`), t('Derlerken kartını doğru seç ya da kartına uygun dosyayı indir.', 'Choose the right board when you build it, or download the file that fits your board.'));
    if (head && !head.chip && !old) throw new BoardTrouble('chip', t(`"${name}" ${chip.name} için yapılmamış. ESP8266 programı olabilir.`, `"${name}" was not made for the ${chip.name}. It may be a program for the ESP8266.`));
    if (head?.chip && old) throw new BoardTrouble('chip', t(`"${name}" ${head.chip} çipi için yapılmış. Kartındaki çip ${chip.name}.`, `"${name}" was made for the chip ${head.chip}. The chip of your board is ${chip.name}.`));
    if (flash && place + data.length > flash) throw new BoardTrouble('room', t(`"${name}" karta sığmıyor: kartın belleği ${flash / MEBI} MB.`, `"${name}" does not fit: the board has ${flash / MEBI} MB of memory.`), t('Derlerken kartının bellek boyutunu doğru seç.', 'Choose the right flash size of your board when you build it.'));
  }
  return { pieces, alone: !old && pieces.length === 1 && pieces[0]!.kind === 'program' && (at[pieces[0]!.name] ?? placeInName(pieces[0]!.name)) === undefined };
}

/** What the person should know before a file is written, although it can be written. */
export function remarks(plan: EspPlan, flash: number | undefined, chip: EspChip): { tr: string; en: string }[] {
  const out: { tr: string; en: string }[] = [];
  for (const { data, kind, name } of plan.pieces) {
    const head = readHead(kind === 'whole' ? data.subarray(chip.boot) : data);
    if (flash && head?.flash && head.flash > flash && kind !== 'program') out.push(t(`"${name}" ${head.flash / MEBI} MB bellek için yapılmış, kartında ${flash / MEBI} MB var. Kart başlamayabilir.`, `"${name}" was made for ${head.flash / MEBI} MB of memory, your board has ${flash / MEBI} MB. It may not start.`));
    if (kind === 'unknown') out.push(t(`"${name}" bir program gibi görünmüyor. ${address(plan.pieces.find((p) => p.name === name)!.at)} adresine olduğu gibi yazılacak.`, `"${name}" does not look like a program. It will be written to ${address(plan.pieces.find((p) => p.name === name)!.at)} as it is.`));
  }
  return out;
}
