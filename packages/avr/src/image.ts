import { CHIPS, planOf, type ChipPlan } from './chips.ts';
import { Fault } from './expression.ts';

/** Programs that somebody else has compiled: Intel HEX, a plain row of bytes, or ELF. */

/** A name that the compiler has left in the file. */
export interface Mark {
  name: string;
  /** Flash counts bytes, the RAM has its data address. */
  at: number;
  size: number;
  where: 'flash' | 'ram' | 'eeprom';
  kind: 'function' | 'data' | 'place';
}
export interface Image {
  /** The program memory from 0 on. What the file does not say is 255. */
  flash: Uint8Array;
  /** Bytes that the file really holds, and the lowest address of them. */
  size: number;
  first: number;
  eeprom?: Uint8Array;
  /** Its chip, if the file says so. */
  chip?: string;
  marks: Mark[];
  /** The line of the program for an address in bytes, as the compiler noted it. */
  lines: { at: number; file: string; line: number }[];
}

/** No AVR chip has more. */
const MOST = 1 << 18;
/** What is put behind the program memory in files for these chips: RAM, EEPROM, fuses and the like. */
const RAM = 0x800000;
const EEPROM = 0x810000;
const hex = (n: number, digits = 4): string => `0x${n.toString(16).padStart(digits, '0')}`;

/** Collects bytes that come in any order. */
class Collector {
  private readonly parts: { at: number; bytes: Uint8Array }[] = [];
  put(at: number, bytes: Uint8Array): void {
    if (bytes.length) this.parts.push({ at, bytes });
  }
  /** Everything between two addresses in one row. */
  row(from: number, to: number): { bytes: Uint8Array; size: number; first: number } | undefined {
    const inside = this.parts.filter((p) => p.at >= from && p.at < to);
    if (!inside.length) return undefined;
    // A file can hold a piece for each single byte, which is too much for the arguments of one call.
    const end = inside.reduce((n, p) => Math.max(n, p.at + p.bytes.length), 0) - from;
    const first = inside.reduce((n, p) => Math.min(n, p.at), Infinity) - from;
    const bytes = new Uint8Array(end).fill(255);
    const used = new Uint8Array(end);
    for (const p of inside) {
      bytes.set(p.bytes, p.at - from);
      used.fill(1, p.at - from, p.at - from + p.bytes.length);
    }
    return { bytes, size: used.reduce((n, u) => n + u, 0), first };
  }
  outside(): number | undefined {
    const far = this.parts.find((p) => p.at + p.bytes.length > MOST && !(p.at >= RAM && p.at < RAM + 0x50000));
    return far && Math.max(far.at, MOST);
  }
}
const finish = (parts: Collector): Image => {
  const far = parts.outside();
  if (far !== undefined) throw new Fault(`Dosya ${hex(far)} adresine bir şey koymak istiyor. AVR çiplerinde bu kadar bellek yok: dosya başka tür bir çip için.`, `The file wants to put something at ${hex(far)}. AVR chips do not have that much memory: the file is for another kind of chip.`);
  const program = parts.row(0, MOST);
  if (!program) throw new Fault('Dosyanın içinde program yok.', 'There is no program in the file.');
  const eeprom = parts.row(EEPROM, EEPROM + 0x10000);
  return { flash: program.bytes, size: program.size, first: program.first, ...(eeprom ? { eeprom: eeprom.bytes } : {}), marks: [], lines: [] };
};

/** Reads Intel HEX. Each line carries its length, its address, its kind and a sum that has to come out right. */
export function readHex(text: string): Image {
  const parts = new Collector();
  let base = 0;
  let done = false;
  let seen = 0;
  for (const [i, raw] of text.split(/\r\n|\n|\r/).entries()) {
    const line = raw.trim();
    if (!line || done) continue;
    const fail = (tr: string, en: string): never => {
      throw new Fault(`${i + 1}. satır: ${tr}`, `Line ${i + 1}: ${en}`, i);
    };
    if (line[0] !== ':') fail('Her satır ":" ile başlamalı. Bu bir Intel HEX dosyası değil ya da bozuk.', 'Each line has to begin with ":". This is not an Intel HEX file, or it is broken.');
    if (!/^:(?:[\da-fA-F]{2}){5,}$/.test(line)) fail('Satır yarım ya da içinde rakam olmayan harfler var.', 'The line is cut off or has letters in it that are no digits.');
    const bytes = Uint8Array.from(line.slice(1).match(/../g)!, (b) => parseInt(b, 16));
    const length = bytes[0]!;
    if (bytes.length !== length + 5) fail(`${length} bayt olmalıydı, ${bytes.length - 5} bayt var.`, `It should hold ${length} bytes, but there are ${bytes.length - 5}.`);
    if (bytes.reduce((a, b) => (a + b) & 255, 0) !== 0) fail('Sağlama toplamı tutmuyor: satırın bir harfi değişmiş. Dosyayı yeniden indir.', 'Its checksum is wrong: a letter of the line has changed. Get the file again.');
    const data = bytes.subarray(4, 4 + length);
    const word = (data[0] ?? 0) * 256 + (data[1] ?? 0);
    switch (bytes[3]) {
      case 0:
        if ((seen += length) > 2 * MOST) fail('Dosya çok büyük.', 'The file is too large.');
        parts.put(base + bytes[1]! * 256 + bytes[2]!, data);
        break;
      case 1: done = true; break;
      case 2: base = word * 16; break;
      case 4: base = word * 65536; break;
      case 3: case 5: break;
      default: fail(`${bytes[3]} türünde bir satır yoktur.`, `There are no lines of the kind ${bytes[3]}.`);
    }
  }
  if (!text.trim()) throw new Fault('Dosya boş.', 'The file is empty.');
  if (!done) throw new Fault('Dosya yarım: sonunu gösteren satır (:00000001FF) yok.', 'The file is cut off: the line that marks its end (:00000001FF) is missing.');
  return finish(parts);
}

/** Writes Intel HEX, 16 bytes in a line. Parts that are empty are left out. */
export function writeHex(flash: Uint8Array): string {
  const out: string[] = [];
  const line = (at: number, kind: number, data: readonly number[]) => {
    const all = [data.length, (at >> 8) & 255, at & 255, kind, ...data];
    out.push(`:${[...all, -all.reduce((a, b) => a + b, 0) & 255].map((b) => b.toString(16).padStart(2, '0')).join('').toUpperCase()}`);
  };
  let high = 0;
  for (let at = 0; at < flash.length; at += 16) {
    const row = [...flash.subarray(at, at + 16)];
    if (row.every((b) => b === 255)) continue;
    if (at >> 16 !== high) line(0, 4, [0, (high = at >> 16)]);
    line(at & 0xffff, 0, row);
  }
  line(0, 1, []);
  return `${out.join('\n')}\n`;
}

/** A row of bytes, as it stands in the program memory. Files for some other chips have a head that no program for an AVR begins with. */
export function readBin(bytes: Uint8Array): Image {
  const word = (at: number) => bytes.length > at + 3 ? new DataView(bytes.buffer, bytes.byteOffset).getUint32(at, true) : 0;
  const esp = bytes[0] === 0xe9 && bytes[1]! > 0 && bytes[1]! <= 16;
  // An ARM chip finds its stack in the RAM at 0x20000000 first, and then an odd address at which it begins.
  const arm = word(0) >>> 20 === 0x200 && word(4) % 2 === 1 && word(4) < 0x20000000;
  if (esp || arm) throw new Fault(`Bu dosya ${esp ? 'bir ESP32 ya da ESP8266' : 'ARM tabanlı bir çip'} için, AVR çipi için değil. Arduino Uno, Mega ya da Digispark için derlenmiş bir dosya seç.`, `This file is for ${esp ? 'an ESP32 or ESP8266' : 'a chip with an ARM core'}, not for an AVR chip. Choose one that was compiled for an Arduino Uno, a Mega or a Digispark.`);
  const parts = new Collector();
  parts.put(0, bytes.subarray());
  return finish(parts);
}

/** The name without what C++ puts around it. */
export function plainName(name: string): string {
  if (!name.startsWith('_Z')) return name;
  let rest = name.slice(2).replace(/^(L|GV|TV|TI|TS|St)/, '');
  const nested = rest[0] === 'N';
  if (nested) rest = rest.slice(1).replace(/^[KVr]+/, '');
  const out: string[] = [];
  for (;;) {
    const n = /^\d+/.exec(rest)?.[0];
    if (n) {
      out.push(rest.slice(n.length, n.length + Number(n)));
      rest = rest.slice(n.length + Number(n));
    } else if (/^[CD][0-3]/.test(rest) && out.length) {
      out.push(rest[0] === 'C' ? out.at(-1)! : `~${out.at(-1)}`);
      rest = rest.slice(2);
    } else break;
    if (!nested) break;
  }
  return out.length && out.every(Boolean) ? out.join('::') : name;
}

/** Reads an ELF file as avr-gcc makes it. Every number of it is checked, as the file may be broken. */
export function readElf(bytes: Uint8Array): Image {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const broken = (): never => {
    throw new Fault('ELF dosyası yarım ya da bozuk.', 'The ELF file is cut off or broken.');
  };
  const u8 = (at: number) => (at >= 0 && at < bytes.length ? bytes[at]! : broken());
  const u16 = (at: number) => (at >= 0 && at + 2 <= bytes.length ? view.getUint16(at, true) : broken());
  const u32 = (at: number) => (at >= 0 && at + 4 <= bytes.length ? view.getUint32(at, true) : broken());
  const word = (at: number, limit = 512) => {
    let end = at;
    while (end < at + limit && u8(end)) end++;
    return new TextDecoder().decode(bytes.subarray(at, end));
  };
  if (bytes.length < 52 || u32(0) !== 0x464c457f) return broken();
  if (u8(4) !== 1 || u8(5) !== 1 || u16(18) !== 83) throw new Fault('Bu dosya bir AVR çipi için değil. Arduino Uno, Mega ya da Digispark için derlenmiş bir dosya seç.', 'This file is not for an AVR chip. Choose one that was compiled for an Arduino Uno, a Mega or a Digispark.');
  const parts = new Collector();
  const [pieces, size, count] = [u32(28), u16(42), u16(44)];
  if (count > 64) return broken();
  for (let i = 0; i < count; i++) {
    const at = pieces + i * size;
    if (u32(at) !== 1) continue;
    const [from, to, length] = [u32(at + 4), u32(at + 12), u32(at + 16)];
    if (from + length > bytes.length) return broken();
    parts.put(to, bytes.subarray(from, from + length));
  }
  const image = finish(parts);

  const [table, each, many, naming] = [u32(32), u16(46), u16(48), u16(50)];
  if (!table || many > 200 || naming >= many) return image;
  const sections = Array.from({ length: many }, (_, i) => {
    const at = table + i * each;
    return { name: u32(at), kind: u32(at + 4), from: u32(at + 16), length: u32(at + 20), link: u32(at + 24) };
  });
  const texts = sections[naming]!.from;
  // A compiler writes one table of names and one of lines. Without this a broken file could keep the page busy for minutes.
  let [named, lined] = [false, false];
  for (const s of sections) {
    if (s.kind !== 8 && s.from + s.length > bytes.length) return broken();
    const name = word(texts + s.name, 64);
    if (name === '.note.gnu.avr.deviceinfo') {
      // Behind the head of the note stand sizes, and then the name of the chip.
      const inside = new TextDecoder('latin1').decode(bytes.subarray(s.from, s.from + Math.min(s.length, 512)));
      const chip = /at(?:mega|tiny)\w+/.exec(inside)?.[0];
      if (chip) image.chip = chip;
    }
    if (name === '.debug_line' && !lined) {
      lined = true;
      try {
        // Only the name of a file: the folders of whoever compiled it are nobody's business.
        image.lines = readLines(bytes.subarray(s.from, s.from + s.length)).map((l) => ({ ...l, file: l.file.split(/[\\/]/).at(-1)! }));
      } catch {
        // Without the lines the program runs as well.
      }
    }
    if (s.kind !== 2 || named) continue;
    named = true;
    const names = sections[s.link]?.from ?? broken();
    for (let at = s.from; at + 16 <= s.from + Math.min(s.length, 16 * 50_000); at += 16) {
      const [value, length, info, home] = [u32(at + 4), u32(at + 8), u8(at + 12), u16(at + 14)];
      const text = word(names + u32(at), 200);
      const kind = info & 15;
      if (!text || !home || kind > 2 || (home >= 0xff00 && kind === 0)) continue;
      const where = value >= EEPROM ? 'eeprom' : value >= RAM ? 'ram' : 'flash';
      if (value >= EEPROM + 0x10000) continue;
      image.marks.push({ name: plainName(text), at: value & 0xffff | (where === 'flash' ? value & 0xff0000 : 0), size: length, where, kind: kind === 2 ? 'function' : kind === 1 ? 'data' : 'place' });
    }
  }
  image.marks.sort((a, b) => a.at - b.at);
  return image;
}

/** The table of lines that a compiler leaves (DWARF 2 to 4): a small program that says for each address where it came from. */
function readLines(bytes: Uint8Array): Image['lines'] {
  const out: Image['lines'] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let p = 0;
  const number = (signed = false): number => {
    let v = 0;
    let shift = 0;
    let b: number;
    do {
      b = view.getUint8(p++);
      v |= (b & 127) << shift;
      shift += 7;
    } while (b & 128 && shift < 35);
    return signed && shift < 32 && b & 64 ? v | (-1 << shift) : v;
  };
  const text = (): string => {
    const from = p;
    while (view.getUint8(p)) p++;
    return new TextDecoder().decode(bytes.subarray(from, p++));
  };
  while (p + 10 < bytes.length && out.length < 200_000) {
    const end = p + 4 + view.getUint32(p, true);
    const version = view.getUint16(p + 4, true);
    const start = p + 10 + view.getUint32(p + 6, true);
    if (version < 2 || version > 4 || end > bytes.length) return out;
    p += 10;
    const least = view.getUint8(p++);
    if (version === 4) p++;
    p++;
    const base = view.getInt8(p++);
    const range = view.getUint8(p++);
    const first = view.getUint8(p++);
    const lengths = Array.from({ length: first - 1 }, () => view.getUint8(p++));
    while (view.getUint8(p)) text();
    p++;
    const files: string[] = [''];
    while (view.getUint8(p)) {
      files.push(text().split(/[\\/]/).at(-1)!);
      for (let i = 0; i < 3; i++) number();
    }
    p = start;
    let [at, file, line] = [0, 1, 1];
    const note = () => out.push({ at, file: files[file] ?? '', line });
    while (p < end) {
      const op = view.getUint8(p++);
      if (op >= first) {
        at += Math.floor((op - first) / range) * least;
        line += base + ((op - first) % range);
        note();
      } else if (op === 0) {
        const length = number();
        const next = p + length;
        const kind = view.getUint8(p++);
        if (kind === 1) [at, file, line] = [0, 1, 1];
        else if (kind === 2) at = length >= 5 ? view.getUint32(p, true) : view.getUint16(p, true);
        p = next;
      } else if (op === 1) note();
      else if (op === 2) at += number() * least;
      else if (op === 3) line += number(true);
      else if (op === 4) file = number();
      else if (op === 8) at += Math.floor((255 - first) / range) * least;
      else if (op === 9) {
        at += view.getUint16(p, true);
        p += 2;
      } else for (let i = 0; i < lengths[op - 1]!; i++) number();
    }
    p = end;
  }
  const rows = out.filter((r) => r.at < MOST).sort((a, b) => a.at - b.at);
  return rows.filter((r, i) => r.at !== rows[i + 1]?.at);
}

/** Reads a compiled program, whatever of the three it is. */
export function readImage(name: string, bytes: Uint8Array): Image {
  if (bytes.length > 8 << 20) throw new Fault('Dosya çok büyük. Derlenmiş programlar birkaç yüz kilobaytı geçmez.', 'The file is too large. Compiled programs do not have more than some hundred kilobytes.');
  if (bytes[0] === 0x7f && bytes[1] === 0x45) return readElf(bytes);
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 64)).trimStart();
  if (/\.eep$/i.test(name)) throw new Fault('Bu dosyada program yok, yalnız EEPROM belleğinin içeriği var. Yanındaki .hex dosyasını seç.', 'There is no program in this file, only what belongs into the EEPROM. Choose the .hex file next to it.');
  if (head[0] === ':' || /\.(hex|ihx)$/i.test(name)) return readHex(new TextDecoder('latin1').decode(bytes));
  if (/\.bin$/i.test(name)) return readBin(bytes);
  throw new Fault('Bu dosya derlenmiş bir program değil. .hex, .elf ya da .bin dosyası seç.', 'This file is not a compiled program. Choose a .hex, .elf or .bin file.');
}

/** For which chip a program is, as far as the file shows it: by its name, or by the length of its table of interrupts. */
export function chipOf(image: Pick<Image, 'flash' | 'first'> & { chip?: string }): ChipPlan | undefined {
  if (image.chip) return planOf(image.chip);
  if (image.first > 0) return undefined;
  const { flash } = image;
  const word = (i: number) => (flash[2 * i] ?? 255) | ((flash[2 * i + 1] ?? 255) << 8);
  let far = 0;
  while ((word(2 * far) & 0xfe0e) === 0x940c) far++;
  let near = 0;
  while ((word(near) & 0xf000) === 0xc000) near++;
  return Object.values(CHIPS).find((c) => c.vectors === (far || near) && (c.vector === 2) === far > 0);
}
