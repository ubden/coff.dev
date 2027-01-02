import { describe, expect, it } from 'vitest';
import { AVR_BOARDS, avrImage, BoardTrouble, leaveAvr, madeFor, openAvr, readAvr, readHex, touch, writeAvr, writeHex, type AvrBoard, type Cable, type Step } from '../src/index.ts';
import { PlayedLeonardo, PlayedMega, PlayedUno } from './played-avr.ts';

const PACE = 0.05;
const uno = AVR_BOARDS['arduino/uno-r3']!;
const nano = AVR_BOARDS['arduino/nano']!;
const mega = AVR_BOARDS['arduino/mega-2560-rev3']!;
const leonardo = AVR_BOARDS['arduino/leonardo']!;

/** A program of this size with a table of jumps at its beginning, as the compiler makes it. */
function program(size: number, jumps: number): Uint8Array {
  const out = Uint8Array.from({ length: size }, (_, i) => (i * 7 + (i >> 8)) & 255);
  for (let i = 0; i < jumps; i++) out.set([0x0c, 0x94, i, 0], i * 4);
  out.set([0x11, 0x24], jumps * 4);
  return out;
}

async function load(cable: Cable, board: AvrBoard, image: Uint8Array, steps: Step[] = [], signal?: AbortSignal): Promise<string> {
  const open = await openAvr(cable, board, { pace: PACE, signal });
  await writeAvr(open, image, { progress: (s) => steps.push(s) });
  await leaveAvr(open);
  return open.chip;
}
const trouble = async (work: Promise<unknown>): Promise<BoardTrouble> => {
  const e = await work.then(() => undefined, (e: unknown) => e);
  expect(e).toBeInstanceOf(BoardTrouble);
  return e as BoardTrouble;
};

describe('the file', () => {
  it('reads what it wrote, also above 64 KB', () => {
    const pieces = [{ at: 0, data: program(300, 26) }, { at: 0x1fff8, data: program(40, 0) }];
    expect(readHex(writeHex(pieces))).toEqual(pieces);
  });
  it('reads the addresses of both kinds', () => {
    expect(readHex(':020000021000EC\n:0400000001020304F2\n:00000001FF')).toEqual([{ at: 0x10000, data: new Uint8Array([1, 2, 3, 4]) }]);
  });
  it.each([
    ['a wrong sum', ':0400000001020304F3\n:00000001FF', /line 1/],
    ['a missing end', ':0400000001020304F2\n', /end/],
    ['something else', 'hello', /line 1/],
    ['nothing', ':00000001FF', /no program/],
    ['an address twice', ':0400000001020304F2\n:0400000001020304F2\n:00000001FF', /twice/],
  ])('says what is wrong with %s', (_, text, words) => expect(() => readHex(text)).toThrow(words));

  const pieces = (size: number, jumps = 26, at = 0) => [{ at, data: program(size, jumps) }];
  it('does not take the file with the loader in it', () => {
    const both = [...pieces(2000), { at: 0x7e00, data: program(500, 0) }];
    expect(() => avrImage(both, uno, 'lamp.ino.with_bootloader.hex')).toThrow(/loader/);
    expect(() => avrImage(both, uno, 'x.hex')).toThrow(/loader/);
    try {
      avrImage(both, uno, 'lamp.ino.with_bootloader.hex');
    } catch (e) {
      expect((e as BoardTrouble).todo?.tr).toContain('"lamp.ino.hex"');
    }
  });
  it('sees which chip a program was built for', () => {
    expect(madeFor(program(400, 57))).toBe('ATmega2560');
    expect(madeFor(program(400, 12))).toBeUndefined();
    expect(() => avrImage(pieces(400, 57), uno)).toThrow(/ATmega2560/);
    expect(() => avrImage(pieces(40000, 26), uno)).toThrow(/does not fit/);
    expect(avrImage(pieces(400, 43), leonardo)).toHaveLength(400);
  });
});

describe('Uno and Nano', () => {
  it('writes a program, reads it back and starts it', async () => {
    const board = new PlayedUno({ noise: 'Hello from the old program\r\n' });
    const image = program(1000, 26);
    const steps: Step[] = [];
    expect(await load(board, uno, image, steps)).toBe('ATmega328P');
    expect(board.flash.subarray(0, 1000)).toEqual(image);
    expect(board.awake).toBe(false);
    expect(board.opened).toBe(false);
    expect(steps.filter((s) => s.doing === 'write')).toHaveLength(8);
    expect(steps.at(-1)).toEqual({ doing: 'check', done: 1024, all: 1024 });
  });
  it('finds the speed of an old Nano', async () => {
    const board = new PlayedUno({ baud: 57600 });
    await load(board, nano, program(300, 26));
    expect(board.speeds).toEqual([115200, 57600]);
  });
  it('makes a copy that can be written again', async () => {
    const board = new PlayedUno();
    board.flash.set(program(5000, 26));
    const open = await openAvr(board, uno, { pace: PACE });
    const copy = await readAvr(open);
    expect(copy).toEqual(program(5000, 26));
    expect(avrImage(readHex(writeHex([{ at: 0, data: copy }])), uno)).toEqual(copy);
  });
  it('writes nothing onto another chip', async () => {
    const board = new PlayedUno({ signature: [0x1e, 0x94, 0x06] });
    const e = await trouble(load(board, uno, program(300, 26)));
    expect([e.kind, e.half]).toEqual(['chip', false]);
    expect(e.text.en).toMatch(/ATmega168\./);
    expect(board.flash.every((b) => b === 0xff)).toBe(true);
    expect(board.opened).toBe(false);
  });
  it('says so when nothing answers', async () => {
    const e = await trouble(load(new PlayedUno({ mute: true }), uno, program(300, 26)));
    expect(e.kind).toBe('silent');
    expect(e.todo?.en).toMatch(/only charge/);
  });
  it('knows a board that talks without a loader', async () => {
    const board = new PlayedUno({ baud: 9600, noise: 'temperature 21\r\n' });
    expect((await trouble(load(board, uno, program(300, 26)))).kind).toBe('asleep');
  });
  it('notices the pulled cable and says that the program is not whole', async () => {
    const e = await trouble(load(new PlayedUno({ pulledAfter: 700 }), uno, program(3000, 26)));
    expect([e.kind, e.half]).toEqual(['gone', true]);
  });
  it('does not call it done when bytes get lost', async () => {
    const e = await trouble(load(new PlayedUno({ swallows: 500 }), uno, program(3000, 26)));
    expect(['silent', 'refused']).toContain(e.kind);
    expect(e.half).toBe(true);
    const back = await trouble(load(new PlayedUno({ loses: 300 }), uno, program(3000, 26)));
    expect(['silent', 'refused', 'differs']).toContain(back.kind);
  });
  it('finds a worn place in the memory', async () => {
    const e = await trouble(load(new PlayedUno({ worn: 0x123 }), uno, program(3000, 26)));
    expect([e.kind, e.text.en]).toEqual(['differs', expect.stringContaining('0x123')]);
  });
  it('stops when the person says so', async () => {
    const stop = new AbortController();
    const open = await openAvr(new PlayedUno(), uno, { pace: PACE, signal: stop.signal });
    const e = await trouble(writeAvr(open, program(3000, 26), { progress: ({ done }) => done > 500 && stop.abort() }));
    expect([e.kind, e.half]).toEqual(['stopped', true]);
  });
});

describe('Mega', () => {
  it('writes and reads above 128 KB', async () => {
    const board = new PlayedMega();
    const image = program(140_000, 57);
    expect(await load(board, mega, image)).toBe('ATmega2560');
    expect(board.flash.subarray(0, image.length)).toEqual(image);
  });
  it('refuses another chip and a silent board', async () => {
    expect((await trouble(load(new PlayedMega({ signature: [0x1e, 0x95, 0x0f] }), mega, program(300, 57)))).kind).toBe('chip');
    expect((await trouble(load(new PlayedMega({ mute: true }), mega, program(300, 57)))).kind).toBe('silent');
  });
  it('notices damaged answers', async () => {
    const e = await trouble(load(new PlayedMega({ loses: 700 }), mega, program(5000, 57)));
    expect(['silent', 'refused', 'differs']).toContain(e.kind);
  });
});

describe('Leonardo', () => {
  it('is touched, comes back as its loader and takes the program', async () => {
    const board = new PlayedLeonardo();
    await touch(board, { pace: PACE });
    expect(board.left).toBe(true);
    const image = program(1500, 43);
    expect(await load(board, leonardo, image)).toBe('ATmega32U4');
    expect(board.flash.subarray(0, 1500)).toEqual(image);
    expect(board.awake).toBe(false);
  });
  it('says what to do when it was not touched', async () => {
    const e = await trouble(load(new PlayedLeonardo({}), leonardo, program(300, 43)));
    expect(e.kind).toBe('silent');
  });
});
