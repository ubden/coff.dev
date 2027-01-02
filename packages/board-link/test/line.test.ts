import { describe, expect, it } from 'vitest';
import { AVR_BOARDS, avrImage, BoardTrouble, ESP_CHIPS, Line, openAvr, openEsp, openPython, planEsp, readHex, writeAvr, type Cable } from '../src/index.ts';
import { PlayedMega, PlayedUno } from './played-avr.ts';
import { PlayedEsp } from './played-esp.ts';
import { PlayedPython } from './played-python.ts';

const PACE = 0.05;
const uno = AVR_BOARDS['arduino/uno-r3']!;
const mega = AVR_BOARDS['arduino/mega-2560-rev3']!;
const trouble = async (work: Promise<unknown>): Promise<BoardTrouble> => {
  const e = await work.then(() => undefined, (e: unknown) => e);
  expect(e).toBeInstanceOf(BoardTrouble);
  return e as BoardTrouble;
};
/** Says how the work ended, or that it goes on for ever. */
const within = <T>(ms: number, work: Promise<T>): Promise<T | 'for ever'> => Promise.race([work, new Promise<'for ever'>((done) => setTimeout(done, ms, 'for ever'))]);

describe('a board that takes no more bytes', () => {
  it('does not hold up the stop button', async () => {
    const stop = new AbortController();
    const open = await openAvr(new PlayedUno({ fullAfter: 1000 }), uno, { pace: 1, signal: stop.signal });
    const work = trouble(writeAvr(open, new Uint8Array(4000).fill(1)));
    setTimeout(() => stop.abort(), 50);
    expect(await within(1500, work)).toMatchObject({ kind: 'stopped', half: true });
  });
  it('is noticed after a while, whatever it is', async () => {
    for (const open of [() => openEsp(new PlayedEsp({ fullAfter: 200 }), { pace: PACE }), () => openPython(new PlayedPython({ fullAfter: 40 }), { pace: PACE })]) expect(await within(4000, trouble(open()))).toMatchObject({ kind: 'silent' });
  });
  it('is not the same as a cable that is out', async () => {
    const line = (why: unknown) => {
      const cable = { open: async () => undefined, write: () => Promise.reject(why), close: async () => undefined } as unknown as Cable;
      return trouble(new Line(cable).write([1]));
    };
    expect((await line('stuck')).kind).toBe('silent');
    expect((await line(new Error('The device has been lost.'))).kind).toBe('gone');
  });
});

describe('a board that never stops talking', () => {
  // 0x1B begins a message of the Mega, 0xC0 one of an ESP32.
  it.each([
    ['a Mega', () => openAvr(new PlayedMega({ chatters: [0x1b, 200, 0, 2, 0x0e, 0x01, 0, 0x1b ^ 200 ^ 2 ^ 0x0e ^ 1], swallows: 1 }), mega, { pace: PACE })],
    ['an ESP32', () => openEsp(new PlayedEsp({ chatters: [0xc0, 0xc0], byHand: true }), { pace: PACE })],
  ])('does not keep us for ever: %s', async (_, open) => {
    expect(await within(8000, trouble(open()))).toBeInstanceOf(BoardTrouble);
  }, 10_000);
});

describe('files from anywhere', () => {
  it('a .hex in hundreds of thousands of pieces gets an answer like every other file', () => {
    let text = '';
    const row = (bytes: number[]) => `:${[...bytes, -bytes.reduce((a, b) => a + b, 0) & 255].map((b) => b.toString(16).padStart(2, '0')).join('')}\n`;
    for (let high = 0; high < 14; high++) {
      text += row([2, 0, 0, 4, 0, high]);
      for (let at = 0; at < 0x10000; at += 2) text += row([1, at >> 8, at & 255, 0, 1]);
    }
    const pieces = readHex(`${text}:00000001FF\n`);
    expect(pieces.length).toBeGreaterThan(400_000);
    expect(() => avrImage(pieces, uno, 'a.hex')).toThrow(BoardTrouble);
  }, 30_000);
  it('the sector that says whose turn it is goes where the table of the same program puts it', () => {
    const part = (type: number, subtype: number, at: number, size: number) => [0xaa, 0x50, type, subtype, ...[at, size].flatMap((n) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255, n >>> 24]), ...Array<number>(20).fill(0)];
    const table = Uint8Array.from([...part(1, 2, 0x9000, 0x4000), ...part(1, 0, 0xd000, 0x2000), ...part(0, 0x10, 0x20000, 0x100000), ...Array<number>(0xba0).fill(255)]);
    const files = [{ name: 'x.partitions.bin', data: table }, { name: 'boot_app0.bin', data: Uint8Array.from({ length: 0x2000 }, (_, i) => (i ? 255 : 1)) }];
    const plan = planEsp(files, ESP_CHIPS.find((c) => c.name === 'ESP32')!);
    expect(plan.pieces.map((p) => [p.kind, p.at])).toEqual([['table', 0x8000], ['turns', 0xd000]]);
  });
});
