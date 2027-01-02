import { describe, expect, it } from 'vitest';
import { CHIPS } from '../src/chips.ts';
import { chipOf, plainName, readBin, readElf, readHex, readImage, writeHex } from '../src/image.ts';
import { findInstruction, Listing, texts } from '../src/listing.ts';
import { INSTRUCTIONS } from '../src/table.ts';
import { readSaved, writeSaved } from '../src/saved.ts';
import { build } from './bench.ts';

/** Compiled programs: reading the files, and showing what stands in them. */

const uno = CHIPS['atmega328p']!;
const HEX = ':100000000C9434000C943E000C943E000C943E0082\n:0400100001020304E2\n:00000001FF\n';

/** An ELF file as a compiler makes it, with a program, variables, names and a table of lines. */
function elf({ machine = 83, chip = 'atmega328p' } = {}): Uint8Array {
  const program = [0x0c, 0x94, 0x04, 0x00, 1, 2, 3, 4, 0x08, 0x95];
  const start = [7, 8];
  const strings = '\0_Z5blinkv\0counter\0main\0';
  const sections = '\0.text\0.symtab\0.strtab\0.shstrtab\0.debug_line\0.note.gnu.avr.deviceinfo\0';
  const u16 = (n: number) => [n & 255, (n >> 8) & 255];
  const u32 = (n: number) => [...u16(n & 0xffff), ...u16(n >>> 16)];
  const text = (s: string) => [...new TextEncoder().encode(s)];
  const symbol = (name: string, value: number, size: number, kind: number) => [...u32(name ? strings.indexOf(`\0${name}\0`) + 1 : 0), ...u32(value), ...u32(size), 16 | kind, 0, ...u16(name ? 1 : 0)];
  const symbols = [...symbol('', 0, 0, 0), ...symbol('_Z5blinkv', 8, 2, 2), ...symbol('counter', 0x800100, 2, 1), ...symbol('main', 0, 4, 2)];
  // Two rows: address 0 is line 3, address 8 is line 5.
  const head = [1, 1, 0xfb, 14, 13, 0, 1, 1, 1, 1, 0, 0, 0, 1, 0, 0, 1, 0, ...text('blink.ino\0'), 0, 0, 0, 0];
  const steps = [0, 5, 2, ...u32(0), 3, 2, 1, 2, 8, 3, 2, 1, 2, 2, 0, 1, 1];
  const lines = [...u16(2), ...u32(head.length), ...head, ...steps];
  const parts: { name: string; kind: number; bytes: number[]; link?: number; at?: number }[] = [
    { name: '.text', kind: 1, bytes: program },
    { name: '.symtab', kind: 2, bytes: symbols, link: 3 },
    { name: '.strtab', kind: 3, bytes: text(strings) },
    { name: '.shstrtab', kind: 3, bytes: text(sections) },
    { name: '.debug_line', kind: 1, bytes: [...u32(lines.length), ...lines] },
    { name: '.note.gnu.avr.deviceinfo', kind: 7, bytes: [...u32(4), ...u32(20), ...u32(1), ...text('AVR\0'), 0, 0, 0, 0, ...text(`${chip}\0`)] },
  ];
  const out: number[] = new Array<number>(52 + 64).fill(0);
  const dataAt = out.length;
  out.push(...start);
  for (const p of parts) {
    p.at = out.length;
    out.push(...p.bytes);
  }
  const table = out.length;
  out.push(...new Array<number>(40).fill(0));
  for (const p of parts) out.push(...u32(sections.indexOf(`\0${p.name}\0`) + 1), ...u32(p.kind), ...u32(0), ...u32(0), ...u32(p.at!), ...u32(p.bytes.length), ...u32(p.link ?? 0), ...u32(0), ...u32(1), ...u32(0));
  const header = [0x7f, 0x45, 0x4c, 0x46, 1, 1, 1, ...new Array<number>(9).fill(0), ...u16(2), ...u16(machine), ...u32(1), ...u32(0), ...u32(52), ...u32(table), ...u32(0), ...u16(52), ...u16(32), ...u16(2), ...u16(40), ...u16(parts.length + 1), ...u16(4)];
  const piece = (from: number, to: number, real: number, size: number) => [...u32(1), ...u32(from), ...u32(to), ...u32(real), ...u32(size), ...u32(size), ...u32(5), ...u32(1)];
  out.splice(0, 52, ...header);
  // The program, and behind it the first values of the variables.
  out.splice(52, 64, ...piece(parts[0]!.at!, 0, 0, program.length), ...piece(dataAt, 0x800100, program.length, start.length));
  return Uint8Array.from(out);
}

describe('Intel HEX', () => {
  it('is read with its addresses and sums', () => {
    const { flash, size, first } = readHex(HEX);
    expect([flash.length, size, first]).toEqual([20, 20, 0]);
    expect([...flash.subarray(0, 4), ...flash.subarray(16)]).toEqual([0x0c, 0x94, 0x34, 0, 1, 2, 3, 4]);
    // Small letters, other ends of lines, and a start address that nobody needs.
    expect(readHex(HEX.toLowerCase().replaceAll('\n', '\r\n')).size).toBe(20);
  });
  it('reaches addresses above 64 KB in both ways', () => {
    expect(readHex(':020000040001F9\n:02000000AABB99\n:00000001FF').first).toBe(0x10000);
    expect(readHex(':020000021000EC\n:02000000AABB99\n:00000001FF').first).toBe(0x10000);
  });
  it('tells what is wrong with a broken file, and where', () => {
    const why = (text: string) => {
      try {
        readHex(text);
      } catch (e) {
        const { tr, en, at } = e as { tr: string; en: string; at: number };
        expect(tr).not.toBe(en);
        return `${at} ${en}`;
      }
      return '';
    };
    expect(why(HEX.replace('0C9434', '0C9435'))).toMatch(/^0 Line 1: Its checksum/);
    expect(why(HEX.replace(':0400100001020304E2', ':04001000010203'))).toMatch(/^1 Line 2/);
    expect(why(HEX.replace(':00000001FF\n', ''))).toMatch(/cut off/);
    expect(why('hello')).toMatch(/Line 1/);
    expect(why(':00000001FF')).toMatch(/no program/);
    expect(why(' \n')).toMatch(/empty/);
    expect(why(':020000040800F2\n:02000000AABB99\n:00000001FF')).toMatch(/0x8000000.*another kind of chip/);
  });
  it('may come with a line for each byte', () => {
    const line = (at: number) => `:01${at.toString(16).padStart(4, '0')}0001${((256 - ((2 + (at >> 8) + (at & 255)) & 255)) & 255).toString(16).padStart(2, '0')}`;
    const row = (n: number, from: number) => Array.from({ length: n }, (_, i) => line(from + i)).join('\n');
    // All of them again and again: more pieces than a call can have arguments.
    expect(readHex(`${Array.from({ length: 5 }, () => row(0x8000, 0)).join('\n')}\n:00000001FF`)).toMatchObject({ size: 0x8000, first: 0 });
  });
  it('is written so that it can be read again', () => {
    const flash = new Uint8Array(70000).fill(255);
    flash.set([1, 2, 3], 0);
    flash.set([4, 5], 69_998);
    const text = writeHex(flash);
    expect(text.split('\n')).toHaveLength(5);
    expect(readHex(text).flash).toEqual(flash);
  });
});

describe('ELF and others', () => {
  it('gives the program, the first values of variables, names and lines', () => {
    const image = readElf(elf());
    expect([...image.flash]).toEqual([0x0c, 0x94, 4, 0, 1, 2, 3, 4, 8, 0x95, 7, 8]);
    expect(image.chip).toBe('atmega328p');
    expect(image.marks).toEqual([
      { name: 'main', at: 0, size: 4, where: 'flash', kind: 'function' },
      { name: 'blink', at: 8, size: 2, where: 'flash', kind: 'function' },
      { name: 'counter', at: 0x100, size: 2, where: 'ram', kind: 'data' },
    ]);
    expect(image.lines).toEqual([{ at: 0, file: 'blink.ino', line: 3 }, { at: 8, file: 'blink.ino', line: 5 }]);
  });
  it('is not for other chips, and never breaks the reader', () => {
    expect(() => readElf(elf({ machine: 40 }))).toThrow(/not for an AVR/);
    const good = elf();
    for (let n = 0; n < good.length; n += 7) {
      try {
        readElf(good.subarray(0, n));
      } catch (e) {
        expect((e as { tr?: string }).tr, String(n)).toBeTruthy();
      }
    }
    for (let i = 16; i < good.length; i++) {
      const bad = good.slice();
      bad[i] = 255;
      try {
        readElf(bad);
      } catch (e) {
        expect((e as { tr?: string }).tr, String(i)).toBeTruthy();
      }
    }
  });
  it('reads one table of names, however many a broken file has', () => {
    // The same sections again and again, far more often than any compiler writes them.
    const good = elf();
    const view = new DataView(good.buffer);
    const [from, count] = [view.getUint32(32, true), view.getUint16(48, true)];
    const table = good.slice(from, from + 40 * count);
    const many = new Uint8Array(from + 40 * 200);
    many.set(good.subarray(0, from));
    for (let i = 0; i < 200; i++) many.set(table.subarray(40 * (i % count), 40 * (i % count) + 40), from + 40 * i);
    new DataView(many.buffer).setUint16(48, 200, true);
    expect(readElf(many)).toMatchObject({ marks: readElf(good).marks, lines: readElf(good).lines });
  });
  it('tells files for other chips, and those with the EEPROM, from programs', () => {
    const why = (name: string, ...bytes: number[]) => {
      try {
        return String(readImage(name, Uint8Array.from(bytes)).size);
      } catch (e) {
        return (e as { en: string }).en;
      }
    };
    expect(why('esp.bin', 0xe9, 4, 2, 0x20, 0, 0, 8, 0x40)).toMatch(/ESP32/);
    expect(why('arm.bin', 0, 0x80, 0, 0x20, 0x51, 1, 0, 0)).toMatch(/ARM/);
    // A table of interrupts that begins with rjmp, and another with jmp.
    expect([why('tiny.bin', 0xe9, 0xc0, 0, 0xc0, 1, 0xc0), why('uno.bin', 0x0c, 0x94, 0x34, 0, 0x0c, 0x94, 0x51, 0)]).toEqual(['6', '8']);
    expect(why('blink.eep', ...new TextEncoder().encode(HEX))).toMatch(/EEPROM/);
    expect(() => readBin(new Uint8Array(0x40002).fill(1))).toThrow(/0x40000/);
  });
  it('knows what it was given', () => {
    const bytes = (s: string) => new TextEncoder().encode(s);
    expect(readImage('a.hex', bytes(HEX)).size).toBe(20);
    expect(readImage('a.txt', bytes(HEX)).size).toBe(20);
    expect(readImage('a.elf', elf()).marks).toHaveLength(3);
    expect(readImage('a.bin', Uint8Array.of(1, 2)).size).toBe(2);
    expect(() => readImage('a.png', Uint8Array.of(0x89, 0x50))).toThrow(/not a compiled program/);
    expect(readBin(Uint8Array.of(1)).flash).toHaveLength(1);
  });
  it('takes the names out of what C++ makes of them', () => {
    expect(['_Z5blinkv', '_ZN6Serial5beginEm', '_ZN5ServoC2Ev', 'loop', '_ZL4name'].map(plainName)).toEqual(['blink', 'Serial::begin', 'Servo::Servo', 'loop', 'name']);
  });
  it('finds the chip by the table of interrupts', () => {
    const table = (chip: string, vectors: number, jump: string) => chipOf({ flash: build(`.rept ${vectors}\n${jump} end\n.endr\nend: nop\nrjmp end`, chip).flash, first: 0 })?.id;
    expect(table('atmega328p', 26, 'jmp')).toBe('atmega328p');
    expect(table('atmega2560', 57, 'jmp')).toBe('atmega2560');
    expect(table('attiny85', 15, 'rjmp')).toBe('attiny85');
    expect(chipOf({ flash: build('nop').flash, first: 0 })).toBeUndefined();
  });
});

describe('the listing', () => {
  it('finds the line of the table for every word', () => {
    // Everything that the table has is found again by its own bits.
    for (const i of INSTRUCTIONS) {
      const word = [...i.bits].reduce((w, c, n) => (c === '1' ? w | (1 << (15 - n)) : w), 0);
      const found = findInstruction(word, { large: true, wide: true });
      expect(found, i.name).toBeTruthy();
      expect(found!.long, i.name).toBe(i.long);
    }
    expect(findInstruction(0xffff, uno)).toBeUndefined();
    expect(findInstruction(0x9c00, CHIPS['attiny85']!)).toBeUndefined();
  });
  it('gives names, places and words', () => {
    const made = build('.rept 26\njmp main\n.endr\n.global main\nmain:\nldi r16, 32\nout DDRB, r16\n1: sbi PINB, 5\nrcall wait\nrjmp 1b\nwait: ldi r24, 10\n2: dec r24\nbrne 2b\nsts count, r24\nret\ntext: .asciz "Hello you"\n.data\ncount: .byte 1'.replace('.global main\nmain:', 'start:').replaceAll('jmp main', 'jmp start'));
    const list = new Listing(made.flash, uno, made.labels);
    const rows = list.rows.slice(26).map((r) => `${r.name} ${r.args.join(', ')}`.trim());
    expect(rows.slice(0, 10)).toEqual(['ldi r16, 0x20', 'out DDRB, r16', 'sbi PINB, 5', 'rcall wait', 'rjmp 0x006C', 'ldi r24, 0x0A', 'dec r24', 'brne 0x0074', 'sts count, r24', 'ret']);
    expect(rows.at(-1)).toBe('.asciz "Hello you"');
    expect(list.rows[29]).toMatchObject({ to: made.labels.find((l) => l.name === 'wait')!.at, kind: 'code', sure: true });
    expect(list.rows[26]!.en).toContain('r16');
    expect(list.rows[33]!.tr).not.toBe(list.rows[33]!.en);
    expect(texts(made.flash)).toEqual([{ at: made.labels.find((l) => l.name === 'text')!.at, text: 'Hello you' }]);
  });
  it('gives back the same program when its rows are assembled again', () => {
    const made = build('add r1, r2\nadiw r26, 5\nldd r3, Y+7\nstd Z+1, r4\nld r5, -X\nst Y+, r6\nlpm r7, Z+\nlpm\nsbrs r8, 3\nlds r9, 0x123\njmp 0x10\nmovw r2, r4\nclr r5\nlsl r6\nmulsu r16, r17\nbld r4, 2\nbrtc .\nsei\nbreak\nsleep\nwdr\nspm\nijmp');
    const again = build(new Listing(made.flash, uno).rows.map((r) => (r.to !== undefined && r.name !== 'jmp' ? `${r.name} .+${r.to! - r.at - 2}` : `${r.name} ${r.args.join(', ')}`)).join('\n'));
    expect([...again.flash]).toEqual([...made.flash]);
  });
});

describe('a program in a project', () => {
  const made = { ...readElf(elf()), eeprom: Uint8Array.of(1, 255) };
  it('comes back with all that its file knew', () => {
    const text = writeSaved(made, 'my  blink.elf');
    const back = readSaved(text);
    expect(back.file).toBe('my blink.elf');
    expect(back.image.chip).toBe('atmega328p');
    expect(back.image.marks.map((m) => `${m.where} ${m.at} ${m.name}`).sort()).toEqual(made.marks.map((m) => `${m.where} ${m.at} ${m.name}`).sort());
    expect(back.image.lines).toEqual(made.lines);
    expect(back.image.eeprom).toEqual(made.eeprom);
    expect(back.image.flash.subarray(0, made.size)).toEqual(made.flash.subarray(0, made.size));
  });
  it('is Intel HEX for everybody else, and plain Intel HEX is read as well', () => {
    expect(readSaved(HEX)).toMatchObject({ file: '', image: { size: 20, marks: [], lines: [] } });
    const text = writeSaved(made, 'x').split('\n').filter((l) => l[0] !== ';').join('\n');
    expect(readHex(text).size).toBe(made.size);
  });
  it('says what is broken, with the line in the whole text', () => {
    expect(() => readSaved('; file x\n; chip y\n:0400100001020304E3\n:00000001FF')).toThrow(/3/);
    expect(() => readSaved('; file x\n')).toThrow(/no program|program yok/);
  });
  it('does not wait long for a line of nothing but blanks', () => {
    const from = performance.now();
    expect(readSaved(`; file ${' '.repeat(1e6)}a.hex\n${HEX}`).image.size).toBe(20);
    expect(performance.now() - from).toBeLessThan(5000);
  });
  it('leaves out lines in front that make no sense, and more than it can use', () => {
    const wild = ['; file x', '; name moon 0 1 data a', '; name ram zz 1 data a', '; name ram 100 1 magic a', '; lines 4:0x file', '; eeprom 123', ...Array.from({ length: 5000 }, (_, i) => `; name ram ${(256 + i).toString(16)} 1 data v${i}`)];
    const { image } = readSaved(`${wild.join('\n')}\n${HEX}`);
    expect(image.marks).toHaveLength(4000);
    expect(image.eeprom).toBeUndefined();
    expect(image.lines).toEqual([]);
  });
});
