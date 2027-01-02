import { hex, readLe32 } from './bytes.ts';
import { BoardTrouble, t } from './trouble.ts';

/** Chips by the number that a UF2 file carries for them. From the list of the UF2 project and the datasheets of Raspberry Pi. */
export const FAMILIES: ReadonlyMap<number, string> = new Map([
  [0xe48bff56, 'RP2040'],
  [0xe48bff57, 'RP2350'],
  [0xe48bff58, 'RP2350'],
  [0xe48bff59, 'RP2350'],
  [0xe48bff5a, 'RP2350'],
  [0xe48bff5b, 'RP2350'],
  [0x68ed2b88, 'SAMD21'],
  [0x55114460, 'SAMD51'],
  [0xada52840, 'nRF52840'],
  [0x621e937a, 'nRF52833'],
  [0x1c5f21b0, 'ESP32'],
  [0xbfdd4eee, 'ESP32-S2'],
  [0xc47e5767, 'ESP32-S3'],
  [0xd42ba06c, 'ESP32-C3'],
  [0x7be8976d, 'RA4M1'],
]);
/** Blocks for both chips of the Pico family: data, or addresses that are not sorted by chip. */
const ANY_RP2 = new Set([0xe48bff57, 0xe48bff58]);

const BLOCK = 512;
/** The first and the biggest address, with room for the biggest flash that a Pico board has. */
const FLASH = 0x10000000;
const MOST = 64_000_000;

export interface Uf2 {
  /** Chips that the file is made for. Empty: it does not say. */
  chips: string[];
  /** Bytes of the program. */
  bytes: number;
  blocks: number;
  /** Where the program begins. */
  from: number;
}

const wrong = (tr: string, en: string): BoardTrouble => new BoardTrouble('file', t(tr, en), t('Dosyayı yeniden oluştur ya da yeniden indir.', 'Make the file again, or download it again.'));

/** Looks at every block of a UF2 file. Throws when one of them is damaged or missing. */
export function readUf2(data: Uint8Array): Uf2 {
  if (data.length < BLOCK || readLe32(data, 0) !== 0x0a324655) throw new BoardTrouble('file', t('Bu bir .uf2 dosyası değil.', 'This is not a .uf2 file.'));
  if (data.length > MOST) throw new BoardTrouble('file', t('Bu dosya bir kart programı için çok büyük.', 'This file is too big for the program of a board.'));
  if (data.length % BLOCK) throw wrong('Bu .uf2 dosyasının sonu eksik.', 'The end of this .uf2 file is missing.');
  const families = new Map<number, { all: number; seen: Set<number> }>();
  let [bytes, from] = [0, Number.POSITIVE_INFINITY];
  for (let at = 0; at < data.length; at += BLOCK) {
    const n = at / BLOCK + 1;
    const [flags, target, size, block, all, family] = [8, 12, 16, 20, 24, 28].map((o) => readLe32(data, at + o)) as [number, number, number, number, number, number];
    if (readLe32(data, at) !== 0x0a324655 || readLe32(data, at + 4) !== 0x9e5d5157 || readLe32(data, at + 508) !== 0x0ab16f30) throw wrong(`Bu .uf2 dosyasının ${n}. bloğu bozuk.`, `Block ${n} of this .uf2 file is damaged.`);
    // Some blocks are not for the flash at all.
    if (flags & 1) continue;
    if (size > 476 || block >= all) throw wrong(`Bu .uf2 dosyasının ${n}. bloğu bozuk.`, `Block ${n} of this .uf2 file is damaged.`);
    const key = flags & 0x2000 ? family : 0;
    let one = families.get(key);
    if (!one) families.set(key, (one = { all, seen: new Set() }));
    if (one.all !== all || one.seen.has(block)) throw wrong(`Bu .uf2 dosyasının blokları karışmış: ${n}. blok uymuyor.`, `The blocks of this .uf2 file are mixed up: block ${n} does not fit.`);
    one.seen.add(block);
    bytes += size;
    from = Math.min(from, target);
  }
  if (!families.size) throw wrong('Bu .uf2 dosyasında program yok.', 'There is no program in this .uf2 file.');
  // The tools of the Pico 2 put one block in front that says "1 of 2" and never brings the second. It goes around a fault of the chip.
  const whole = [...families].filter(([f]) => f !== 0xe48bff57 || families.size === 1).map(([, one]) => one);
  for (const { all, seen } of whole) if (seen.size !== all) throw wrong(`Bu .uf2 dosyasında ${all - seen.size} blok eksik.`, `${all - seen.size} blocks of this .uf2 file are missing.`);
  const own = [...families.keys()].filter((f) => !ANY_RP2.has(f) || families.size === 1);
  const chips = [...new Set(own.filter((f) => f).map((f) => FAMILIES.get(f) ?? `0x${hex(f, 8)}`))];
  return { chips, bytes, blocks: data.length / BLOCK, from };
}

/** Says no when the file is for another chip. `chip`: what the drive or the board on the desk says. */
export function fitsChip({ chips }: Uf2, chip: string): void {
  if (!chips.length || chips.some((c) => chip.toUpperCase().startsWith(c.toUpperCase()))) return;
  throw new BoardTrouble('chip', t(`Bu dosya ${chips.join(', ')} çipi için. Kartındaki çip ise ${chip}.`, `This file is for the chip ${chips.join(', ')}. The chip of your board is ${chip}.`), t('Programı kartın için yeniden derle ya da kartına uygun dosyayı indir.', 'Build the program again for your board, or download the file that fits it.'));
}

/** Whether the program lies in the flash of a Pico. Otherwise it runs from memory and is gone without power. */
export const staysOnPico = ({ from }: Uf2): boolean => from >= FLASH && from < 0x20000000;

/** A UF2 file as the tools make it. Our own tests and the pretended board need some. */
export function writeUf2(data: Uint8Array, family: number, from = FLASH): Uint8Array {
  const all = Math.ceil(data.length / 256);
  const out = new Uint8Array(all * BLOCK);
  const view = new DataView(out.buffer);
  for (let i = 0; i < all; i++) {
    const at = i * BLOCK;
    [0x0a324655, 0x9e5d5157, 0x2000, from + i * 256, 256, i, all, family].forEach((n, k) => view.setUint32(at + k * 4, n, true));
    out.set(data.subarray(i * 256, (i + 1) * 256), at + 32);
    view.setUint32(at + 508, 0x0ab16f30, true);
  }
  return out;
}
