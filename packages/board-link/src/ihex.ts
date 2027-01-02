import { address, be16, hexOf } from './bytes.ts';
import { BoardTrouble, t } from './trouble.ts';

/** Bytes that belong together, and the address of the first one. */
export interface Piece {
  at: number;
  data: Uint8Array;
}

/** No chip that is written from such a file holds more. */
const MOST_TEXT = 12_000_000;
const MOST_BYTES = 4_000_000;

const broken = (line: number): BoardTrouble =>
  new BoardTrouble('file', t(`Bu .hex dosyası bozuk: ${line}. satır okunamıyor.`, `This .hex file is damaged: line ${line} cannot be read.`), t('Dosyayı yeniden oluştur ya da yeniden indir.', 'Make the file again, or download it again.'));

/** Reads an Intel HEX file. Gives its pieces in the order of their addresses. */
export function readHex(text: string): Piece[] {
  if (text.length > MOST_TEXT) throw new BoardTrouble('file', t('Bu dosya bir kart programı için çok büyük.', 'This file is too big for the program of a board.'));
  const rows: Piece[] = [];
  let base = 0;
  let bytes = 0;
  let over = false;
  for (const [i, raw] of text.split(/\r\n|\r|\n/).entries()) {
    const line = raw.trim();
    if (!line) continue;
    if (over || !/^:(?:[0-9a-f]{2}){5,}$/i.test(line)) throw broken(i + 1);
    const row = Uint8Array.from({ length: (line.length - 1) / 2 }, (_, k) => Number.parseInt(line.slice(1 + k * 2, 3 + k * 2), 16));
    const [count, kind] = [row[0]!, row[3]!];
    if (row.length !== count + 5 || row.reduce((sum, b) => sum + b, 0) & 255) throw broken(i + 1);
    const data = row.subarray(4, 4 + count);
    if (kind === 0) {
      if ((bytes += count) > MOST_BYTES) throw new BoardTrouble('file', t('Bu dosya bir kart programı için çok büyük.', 'This file is too big for the program of a board.'));
      if (count) rows.push({ at: base + ((row[1]! << 8) | row[2]!), data });
    } else if (kind === 1) over = true;
    else if (kind === 2 && count === 2) base = ((data[0]! << 8) | data[1]!) * 16;
    else if (kind === 4 && count === 2) base = ((data[0]! << 8) | data[1]!) * 65536;
    // 3 and 5 say where the program starts. The chips that we write know that by themselves.
    else if (kind !== 3 && kind !== 5) {
      // A file for both micro:bits has kinds of its own. It is copied as it is and never read here.
      throw broken(i + 1);
    }
  }
  if (!rows.length) throw new BoardTrouble('file', t('Bu .hex dosyasında program yok.', 'There is no program in this .hex file.'));
  if (!over) throw new BoardTrouble('file', t('Bu .hex dosyasının sonu eksik.', 'The end of this .hex file is missing.'), t('Dosyayı yeniden oluştur ya da yeniden indir.', 'Make the file again, or download it again.'));
  rows.sort((a, b) => a.at - b.at);
  const out: { at: number; rows: Uint8Array[]; length: number }[] = [];
  for (const { at, data } of rows) {
    const last = out.at(-1);
    const end = last ? last.at + last.length : -1;
    if (at < end) throw new BoardTrouble('file', t(`Bu .hex dosyası ${address(at)} adresini iki kez yazıyor.`, `This .hex file writes the address ${address(at)} twice.`));
    if (last && at === end) {
      last.rows.push(data);
      last.length += data.length;
    } else out.push({ at, rows: [data], length: data.length });
  }
  return out.map(({ at, rows: parts, length }) => {
    const data = new Uint8Array(length);
    let k = 0;
    for (const p of parts) {
      data.set(p, k);
      k += p.length;
    }
    return { at, data };
  });
}

const row = (kind: number, at: number, data: ArrayLike<number>): string => {
  const bytes = [data.length, ...be16(at & 0xffff), kind, ...Array.from(data)];
  return `:${hexOf([...bytes, -bytes.reduce((sum, b) => sum + b, 0) & 255])}\n`;
};

/** Writes an Intel HEX file. Rows that hold nothing but 0xFF are left out: that is empty flash. */
export function writeHex(pieces: readonly Piece[]): string {
  let out = '';
  let high = 0;
  for (const { at, data } of pieces)
    for (let i = 0; i < data.length; ) {
      const from = at + i;
      // A row never goes over the end of its 64 KB.
      const length = Math.min(16 - (from % 16), data.length - i);
      const part = data.subarray(i, i + length);
      i += length;
      if (part.every((b) => b === 0xff)) continue;
      if (from >>> 16 !== high) out += row(4, 0, be16((high = from >>> 16)));
      out += row(0, from, part);
    }
  return `${out}:00000001FF\n`;
}

/** The pieces as one, from `from` on. What lies between them is empty flash. */
export function flat(pieces: readonly Piece[], from = 0): Uint8Array {
  const end = pieces.reduce((n, p) => Math.max(n, p.at + p.data.length), from);
  const out = new Uint8Array(end - from).fill(0xff);
  for (const { at, data } of pieces) out.set(data, at - from);
  return out;
}
