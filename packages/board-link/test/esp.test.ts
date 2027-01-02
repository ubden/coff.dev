import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { aboutOn, BoardTrouble, closeEsp, ESP_CHIPS, hurryEsp, kindOfBin, md5, nameOfCopy, oldWipe, openEsp, partsOn, placed, planEsp, readEsp, readHead, remarks, slip, span, startsFrom, unslip, writeEsp, type Cable, type EspOptions, type Part, type Step } from '../src/index.ts';
import { PlayedEsp } from './played-esp.ts';

const PACE = 0.05;
const open = (cable: Cable, more: EspOptions = {}) => openEsp(cable, { pace: PACE, ...more });
const trouble = async (work: Promise<unknown>): Promise<BoardTrouble> => {
  const e = await work.then(() => undefined, (e: unknown) => e);
  expect(e).toBeInstanceOf(BoardTrouble);
  return e as BoardTrouble;
};
const chip = (name: string) => ESP_CHIPS.find((c) => c.name === name)!;

const le32 = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24];
const words = (text: string, room: number) => [...new TextEncoder().encode(text.padEnd(room, '\0'))];
/** A program with the head of its chip. */
function program(name: string, size: number, { mb = 4, about = '' } = {}): Uint8Array {
  // Half of it can be packed, like a real program.
  let n = 7;
  const out = Uint8Array.from({ length: size }, (_, i) => (i & 64 ? (n = (n * 48271) % 2147483647) >> 8 : i) & 255);
  const { id } = chip(name);
  out.set([0xe9, 2, 2, (Math.log2(mb) << 4) | 15, ...le32(0x40080000)]);
  if (id === undefined) out.set([0x10, 0x10, 0x10, 0x40, 0xf0, 0x01, 0, 0, 1, 2, 3, 4, 5, 6, 7, 8], 8);
  else out.set([0xee, 0, 0, 0, id, 0, 0, 0, 0, 99, 1, 0, 0, 0, 0, 1], 8);
  out.fill(0, 0x20, 0x120);
  if (about) out.set([...le32(0xabcd5432), ...Array<number>(12).fill(0), ...words('1.4.2', 32), ...words(about, 32), ...words('12:30:00', 16), ...words('Jan  1 2027', 16), ...words('v5.5.1', 32)], 0x20);
  return out;
}
const part = (type: number, subtype: number, at: number, size: number, label: string) => [0xaa, 0x50, type, subtype, ...le32(at), ...le32(size), ...words(label, 16), 0, 0, 0, 0];
const table = Uint8Array.from([...part(1, 2, 0x9000, 0x5000, 'nvs'), ...part(1, 0, 0xe000, 0x2000, 'otadata'), ...part(0, 0x10, 0x10000, 0x140000, 'app0'), ...part(0, 0x11, 0x150000, 0x140000, 'app1'), ...Array<number>(0xb80).fill(255)]);
/** The part "otadata" as the tools ship it: the first program is next. */
const first = Uint8Array.from({ length: 0x2000 }, (_, i) => [1, 0, 0, 0][i] ?? [0x9a, 0x98, 0x43, 0x47][i - 28] ?? 255);
function whole(name: string, app: Uint8Array): Uint8Array {
  const out = new Uint8Array(0x10000 + app.length).fill(0xff);
  out.set(program(name, 0x3000), chip(name).boot);
  out.set(table, 0x8000);
  out.set(first, 0xe000);
  out.set(app, 0x10000);
  return out;
}

describe('the pieces of the protocol', () => {
  it('has the sum of RFC 1321', () => {
    expect(md5(new Uint8Array())).toBe('d41d8cd98f00b204e9800998ecf8427e');
    for (const n of [1, 55, 56, 64, 1000, 70001]) {
      const data = Uint8Array.from({ length: n }, (_, i) => (i * 17) & 255);
      expect(md5(data)).toBe(createHash('md5').update(data).digest('hex'));
    }
  });
  it('hides the mark inside of a message', () => {
    expect([...slip([1, 0xc0, 0xdb, 2])]).toEqual([0xc0, 1, 0xdb, 0xdc, 0xdb, 0xdd, 2, 0xc0]);
    expect([...unslip(slip([1, 0xc0, 0xdb, 2]).subarray(1, -1))]).toEqual([1, 0xc0, 0xdb, 2]);
  });
  it('asks an ESP8266 for less than it should wipe', () => {
    for (const at of [0, 0x1000, 0xf000, 0x10000])
      for (const sectors of [1, 2, 7, 16, 17, 20, 31, 32, 33, 100]) {
        const asked = oldWipe(at, sectors * 4096) / 4096;
        const wiped = asked + Math.min(asked, 16 - ((at / 4096) % 16));
        expect(wiped, `${at} ${sectors}`).toBeGreaterThanOrEqual(sectors);
        expect(wiped).toBeLessThanOrEqual(sectors + 1);
      }
  });
});

describe('the files', () => {
  it('reads the head of a program', () => {
    expect(readHead(program('ESP32-S3', 5000, { mb: 8, about: 'lamp' }))).toEqual({ chip: 'ESP32-S3', flash: 8 * 2 ** 20, about: { name: 'lamp', version: '1.4.2', built: 'Jan  1 2027 12:30:00', idf: 'v5.5.1' } });
    expect(readHead(program('ESP8266', 5000))?.chip).toBeUndefined();
    expect(readHead(new Uint8Array(100))).toBeUndefined();
  });
  it('knows what each file is', () => {
    const esp = chip('ESP32');
    const app = program('ESP32', 3000, { about: 'lamp' });
    expect(kindOfBin({ name: 'a.bin', data: whole('ESP32', app) }, esp)).toBe('whole');
    expect(kindOfBin({ name: 'mp.bin', data: whole('ESP32', app).subarray(0x1000) }, esp)).toBe('firmware');
    expect(kindOfBin({ name: 'mp.bin', data: whole('ESP32-C3', app) }, chip('ESP32-C3'))).toBe('whole');
    expect(kindOfBin({ name: 'lamp.ino.bootloader.bin', data: program('ESP32', 3000) }, esp)).toBe('loader');
    expect(kindOfBin({ name: 'lamp.ino.partitions.bin', data: table }, esp)).toBe('table');
    expect(kindOfBin({ name: 'boot_app0.bin', data: first }, esp)).toBe('turns');
    expect(kindOfBin({ name: 'lamp.ino.bin', data: app }, esp)).toBe('program');
    expect(kindOfBin({ name: 'cat.bin', data: new Uint8Array(500) }, esp)).toBe('unknown');
  });
  it('puts each file into its place', () => {
    const app = program('ESP32', 3000, { about: 'lamp' });
    const files = [{ name: 'lamp.ino.bin', data: app }, { name: 'lamp.ino.bootloader.bin', data: program('ESP32', 3000) }, { name: 'lamp.ino.partitions.bin', data: table }, { name: 'boot_app0.bin', data: first }];
    const plan = planEsp(files, chip('ESP32'), { flash: 4 * 2 ** 20 });
    expect(plan.pieces.map((p) => [p.name, p.at])).toEqual([['lamp.ino.bootloader.bin', 0x1000], ['lamp.ino.partitions.bin', 0x8000], ['boot_app0.bin', 0xe000], ['lamp.ino.bin', 0x10000]]);
    expect(plan.alone).toBe(false);
    expect(span(plan)).toEqual({ at: 0x1000, size: 0x10000 });
    expect(planEsp(files.slice(0, 1), chip('ESP32')).alone).toBe(true);
    expect(planEsp([{ name: 'x.bin', data: program('ESP8266', 3000) }], chip('ESP8266')).pieces[0]?.at).toBe(0);
  });
  it('puts a copy back to where its name says it came from', () => {
    const copy = { name: 'flash-0x9000 (1).bin', data: new Uint8Array(0x2000) };
    expect(kindOfBin(copy, chip('ESP32'))).toBe('copy');
    const plan = planEsp([copy], chip('ESP32'));
    expect([plan.pieces[0]?.at, plan.alone, remarks(plan, 4 * 2 ** 20, chip('ESP32'))]).toEqual([0x9000, false, []]);
    const app = planEsp([{ name: nameOfCopy(0x150000), data: program('ESP32', 3000, { about: 'lamp' }) }], chip('ESP32'));
    expect([app.pieces[0]?.at, app.alone]).toEqual([0x150000, false]);
    expect(() => planEsp([{ ...copy, name: 'flash-0xfffffff.bin' }], chip('ESP32'))).toThrow(/multiple/);
  });
  it('refuses what does not fit', () => {
    const s3 = { name: 's3.bin', data: whole('ESP32-S3', program('ESP32-S3', 3000)) };
    expect(() => planEsp([s3], chip('ESP32'))).toThrow();
    expect(() => planEsp([{ name: 'app.bin', data: program('ESP32-S3', 3000) }], chip('ESP32'))).toThrow(/ESP32-S3.*ESP32\./);
    expect(() => planEsp([{ name: 'app.bin', data: program('ESP32', 3000) }], chip('ESP8266'))).toThrow(/ESP32/);
    expect(() => planEsp([{ name: 'app.bin', data: program('ESP8266', 3000) }], chip('ESP32'))).toThrow(/ESP8266/);
    expect(() => planEsp([{ name: 'cat.bin', data: new Uint8Array(500) }], chip('ESP32'))).toThrow(/not clear/);
    expect(() => planEsp([{ name: 'cat.bin', data: new Uint8Array(500) }], chip('ESP32'), { at: { 'cat.bin': 0x1234 } })).toThrow(/0x1000/);
    const app = { name: 'app.bin', data: program('ESP32', 300_000) };
    expect(() => planEsp([app], chip('ESP32'), { flash: 2 ** 18 })).toThrow(/does not fit/);
    expect(() => planEsp([app, { name: 'b.bin', data: app.data }], chip('ESP32'))).toThrow(/same place/);
    const big = planEsp([{ name: 'big.bin', data: whole('ESP32-C3', program('ESP32-C3', 3000)) }], chip('ESP32-C3'));
    expect(remarks(big, 2 * 2 ** 20, chip('ESP32-C3'))[0]?.en).toMatch(/4 MB.*2 MB/);
  });
  it('knows whose turn it is', () => {
    const at = (n: number, size = 0x1000) => ({ label: '', type: 0, subtype: n, at: n * 0x10000, size }) satisfies Part;
    const second = first.slice();
    // The second sector with a higher number and its sum.
    second.set([2, 0, 0, 0], 0x1000);
    expect(startsFrom([at(0x11), at(0x10)], first)?.subtype).toBe(0x10);
    expect(startsFrom([at(0x10), at(0x11)], second)?.subtype, 'a wrong sum does not count').toBe(0x10);
    second.set([0x74, 0x37, 0xf6, 0x55], 0x1000 + 28);
    expect(startsFrom([at(0x10), at(0x11)], second)?.subtype).toBe(0x11);
    expect(startsFrom([at(0), at(0x10)], undefined)?.subtype).toBe(0);
  });
});

describe('a chip', () => {
  it.each(ESP_CHIPS.map((c) => c.name))('%s is asked who it is, written and checked', async (name) => {
    const own = !['ESP8266', 'ESP32', 'ESP32-C2', 'ESP32-S2'].includes(name);
    const board = new PlayedEsp({ chip: name, own, megabytes: 4 });
    const esp = await open(board, { port: own ? 'chip' : 'bridge' });
    expect(esp.facts.flash).toBe(4 * 2 ** 20);
    expect(esp.facts.mac).toBe(name === 'ESP8266' ? '18:fe:34:24:6f:28' : '24:6f:28:ab:cd:ef');
    await hurryEsp(esp, own ? 'chip' : 'bridge');
    const image = name === 'ESP8266' ? program(name, 200_000) : whole(name, program(name, 200_000, { about: 'lamp' }));
    board.flash.fill(0);
    const steps: Step[] = [];
    const { checked } = await writeEsp(esp, planEsp([{ name: 'x.bin', data: image }], esp.facts.chip), (s) => steps.push(s));
    expect(checked).toBe(name !== 'ESP8266');
    expect(createHash('md5').update(board.flash.subarray(0, image.length)).digest('hex')).toBe(md5(image));
    expect(steps.at(-1)).toMatchObject({ doing: 'write', done: image.length, all: image.length });
    await closeEsp(esp, own ? 'chip' : 'bridge');
    expect(board.loading).toBe(false);
    expect(board.opened).toBe(false);
  });
  it('reads its version', async () => {
    const at = chip('ESP32-C3').mac;
    const esp = await open(new PlayedEsp({ chip: 'ESP32-C3', words: { [at + 12]: 4 << 18, [at + 20]: 0 } }));
    expect(esp.facts.revision).toBe('0.4');
    const old = await open(new PlayedEsp({ words: { 0x3ff5a00c: 1 << 15, 0x3ff5a014: (1 << 20) | (1 << 24), 0x3ff6607c: 0x80000000 } }));
    expect(old.facts.revision).toBe('3.1');
  });
  it('makes a backup that is the same', async () => {
    const board = new PlayedEsp();
    const image = whole('ESP32', program('ESP32', 9000, { about: 'lamp' }));
    board.flash.set(image);
    const esp = await open(board);
    expect(await readEsp(esp, 0x8000, 0x9000)).toEqual(board.flash.slice(0x8000, 0x11000));
    expect((await partsOn(esp)).map((p) => p.label)).toEqual(['nvs', 'otadata', 'app0', 'app1']);
    expect(await aboutOn(esp)).toMatchObject({ name: 'lamp', idf: 'v5.5.1' });
  });
  it('puts a program alone where the board starts from', async () => {
    const board = new PlayedEsp();
    const app = program('ESP32', 9000, { about: 'new' });
    const plan = planEsp([{ name: 'app.bin', data: app }], chip('ESP32'));
    const empty = await open(board);
    expect((await trouble(placed(empty, plan))).todo?.en).toMatch(/merged/);
    board.flash.set(whole('ESP32', program('ESP32', 9000, { about: 'old' })));
    await writeEsp(empty, await placed(empty, plan));
    expect(await aboutOn(empty)).toMatchObject({ name: 'new' });
  });
  it('sends a block again that arrived damaged', async () => {
    const board = new PlayedEsp({ hurts: 2 });
    const esp = await open(board);
    const image = whole('ESP32', program('ESP32', 9000));
    await writeEsp(esp, planEsp([{ name: 'x.bin', data: image }], esp.facts.chip));
    expect(md5(board.flash.subarray(0, image.length))).toBe(md5(image));
  });
  it('goes back to the old speed when the converter is slow', async () => {
    const board = new PlayedEsp({ slow: true });
    const esp = await open(board, { port: 'bridge' });
    await hurryEsp(esp, 'bridge');
    expect(board.speed).toBe(115200);
    expect(await readEsp(esp, 0, 64)).toHaveLength(64);
  });
});

describe('when it goes wrong', () => {
  it('says to hold BOOT when the board only starts its program', async () => {
    const board = new PlayedEsp({ byHand: true });
    const work = open(board, { port: 'bridge' });
    board.begin(false);
    const e = await trouble(work);
    expect([e.kind, e.todo?.en]).toEqual(['asleep', expect.stringContaining('BOOT')]);
    expect(board.opened).toBe(false);
  });
  it('works when somebody held BOOT', async () => {
    const board = new PlayedEsp({ byHand: true });
    board.begin(true);
    expect((await open(board)).facts.chip.name).toBe('ESP32');
  });
  it('says so when nothing answers', async () => {
    expect((await trouble(open(new PlayedEsp({ mute: true })))).kind).toBe('silent');
  });
  it('does not write the program of another chip', async () => {
    const board = new PlayedEsp({ chip: 'ESP32-C3', own: true });
    const esp = await open(board);
    expect(() => planEsp([{ name: 'x.bin', data: whole('ESP32-S3', program('ESP32-S3', 3000)) }], esp.facts.chip)).toThrow(/ESP32-S3.*ESP32-C3/);
  });
  it('notices the pulled cable', async () => {
    const esp = await open(new PlayedEsp({ pulledAfter: 20_000 }));
    const e = await trouble(writeEsp(esp, planEsp([{ name: 'x.bin', data: whole('ESP32', program('ESP32', 90_000)) }], esp.facts.chip)));
    expect([e.kind, e.half]).toEqual(['gone', true]);
  });
  it('never says "done" when bytes get lost', async () => {
    for (const faults of [{ swallows: 9000 }, { loses: 700 }, { loses: 90 }]) {
      const e = await trouble(
        (async () => {
          const esp = await open(new PlayedEsp(faults));
          await writeEsp(esp, planEsp([{ name: 'x.bin', data: whole('ESP32', program('ESP32', 90_000)) }], esp.facts.chip));
        })(),
      );
      expect(['silent', 'refused', 'differs', 'asleep', 'unable']).toContain(e.kind);
    }
  }, 60_000);
  it('leaves a new ESP32-P4 alone', async () => {
    const at = chip('ESP32-P4').mac;
    const esp = await open(new PlayedEsp({ chip: 'ESP32-P4', own: true, words: { [at + 8]: (3 << 4) | 1 } }));
    expect(esp.facts.revision).toBe('3.1');
    expect((await trouble(writeEsp(esp, planEsp([{ name: 'x.bin', data: whole('ESP32-P4', program('ESP32-P4', 3000)) }], esp.facts.chip)))).kind).toBe('unable');
  });
  it('says that an ESP8266 cannot be read back', async () => {
    const esp = await open(new PlayedEsp({ chip: 'ESP8266' }));
    expect((await trouble(readEsp(esp, 0, 64))).kind).toBe('unable');
  });
});
