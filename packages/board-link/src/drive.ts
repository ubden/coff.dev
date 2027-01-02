import { flat, readHex } from './ihex.ts';
import { madeFor } from './avr-chips.ts';
import { readLe32 } from './bytes.ts';
import { BoardTrouble, t } from './trouble.ts';
import { fitsChip, readUf2, staysOnPico, type Uf2 } from './uf2.ts';

/** A board that shows itself as a drive, and the file in which it says who it is. */
export interface Drive {
  /** `E:\` or `/Volumes/RPI-RP2`. */
  path: string;
  /** What stands in INFO_UF2.TXT or DETAILS.TXT. */
  info: string;
  /** What a micro:bit says about the last program that it did not take. */
  fail?: string | null;
}

export interface DriveFacts {
  /** What the file on it has to end in. */
  takes: '.uf2' | '.hex';
  /** The board in its own words. */
  name: string;
  chip: string;
  /** Version of the loader, when it says one. */
  loader: string | undefined;
}

const line = (info: string, name: string): string | undefined => new RegExp(`^${name}:[ \\t]*(.+?)[ \\t]*\\r?$`, 'mi').exec(info)?.[1];

/** Reads who a drive is. Undefined: no board that we know. */
export function readDrive(info: string): DriveFacts | undefined {
  const id = line(info, 'Board-ID');
  if (id) {
    const chip = /^RPI-RP2$/i.test(id) ? 'RP2040' : (/^(RP2350|RP2040|SAMD21|SAMD51|nRF52840|nRF52833|ESP32-S2|ESP32-S3)/i.exec(id)?.[1] ?? '');
    return { takes: '.uf2', name: line(info, 'Model') ?? id, chip: chip.toUpperCase().replace('NRF', 'nRF'), loader: /^UF2 Bootloader (\S+)/i.exec(info)?.[1] };
  }
  // The first four signs of its number are the kind of the board.
  const unique = line(info, 'Unique ID');
  if (!unique || !/DAPLink/i.test(info)) return undefined;
  const first = /^990[01]/.test(unique);
  if (!first && !/^990[3-6]/.test(unique)) return undefined;
  return { takes: '.hex', name: first ? 'micro:bit V1' : 'micro:bit V2', chip: first ? 'nRF51822' : 'nRF52833', loader: line(info, 'Interface Version') };
}

/** Looks at a .uf2 before it goes onto a drive. `chip`: of the drive, or of the board on the desk. */
export function checkUf2(data: Uint8Array, chip: string): Uf2 {
  const file = readUf2(data);
  if (chip) fitsChip(file, chip);
  return file;
}
export const vanishes = (file: Uf2, chip: string): boolean => chip.startsWith('RP2') && !staysOnPico(file);

/** Blocks of a file that holds one program for each micro:bit. */
const KINDS: Readonly<Record<string, string>> = { 9900: 'V1', 9901: 'V1', 9903: 'V2', 9904: 'V2' };

/** Looks at a .hex for a micro:bit. Says for which of them it is, as far as the file says it. */
export function checkMicrobit(text: string): { versions: string[]; bytes: number } {
  if (text.length > 12_000_000) throw new BoardTrouble('file', t('Bu dosya bir micro:bit programı için çok büyük.', 'This file is too big for the program of a micro:bit.'));
  const both = /^:04....0A(....)/m.test(text);
  if (both) {
    let bytes = 0;
    for (const [i, raw] of text.split(/\r?\n/).entries()) {
      const row = raw.trim();
      if (!row) continue;
      const numbers = /^:((?:[0-9a-f]{2}){5,})$/i.exec(row)?.[1]?.match(/../g)?.map((x) => Number.parseInt(x, 16));
      if (!numbers || numbers.length !== numbers[0]! + 5 || numbers.reduce((a, b) => a + b, 0) & 255) throw new BoardTrouble('file', t(`Bu .hex dosyası bozuk: ${i + 1}. satır okunamıyor.`, `This .hex file is damaged: line ${i + 1} cannot be read.`), t('Dosyayı yeniden indir.', 'Download the file again.'));
      // 0 is a program for the first one, 13 for the second one.
      if (numbers[3] === 0 || numbers[3] === 13) bytes += numbers[0]!;
    }
    return { versions: [...new Set([...text.matchAll(/^:04....0A(....)/gm)].map((m) => KINDS[m[1]!] ?? m[1]!))], bytes };
  }
  const pieces = readHex(text);
  const made = madeFor(flat(pieces.filter((p) => p.at < 0x1000).map((p) => ({ at: p.at, data: p.data.subarray(0, 4096) }))));
  if (made) throw new BoardTrouble('chip', t(`Bu program ${made} çipi için. micro:bit onu çalıştıramaz.`, `This program is for the chip ${made}. A micro:bit cannot run it.`), t('micro:bit için yapılmış .hex dosyasını seç.', 'Choose a .hex file that was made for the micro:bit.'));
  // The first word of a program for these chips is an address in their memory.
  const first = pieces.find((p) => p.at === 0);
  if (!first || readLe32(first.data, 0) >>> 24 !== 0x20) throw new BoardTrouble('file', t('Bu dosya bir micro:bit programı gibi başlamıyor.', 'This file does not begin like a program for the micro:bit.'), t('micro:bit için yapılmış .hex dosyasını seç.', 'Choose a .hex file that was made for the micro:bit.'));
  return { versions: [], bytes: pieces.reduce((n, p) => n + p.data.length, 0) };
}
