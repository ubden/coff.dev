import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bytesOf, writeHex, writeUf2, type Cable, type Drive } from '@coff/board-link';
import type { Item } from '@coff/catalog';
import type { Placed } from '@coff/project';
import { PlayedLeonardo, PlayedUno } from '../../../packages/board-link/test/played-avr.ts';
import { PlayedEsp } from '../../../packages/board-link/test/played-esp.ts';
import { PlayedPython } from '../../../packages/board-link/test/played-python.ts';
import { COPIES_KEPT, copiesNow, dropCopy, tooMany, type Copy } from '../src/board/backups.ts';
import { Loading, type Target } from '../src/board/loading.ts';
import type { Around, Place } from '../src/board/places.ts';
import { deskBoards } from '../src/board/program.ts';
import { LineError } from '../src/link.ts';

const place = (key: string, cable: Cable, usb?: [number, number]): Place => ({ key, name: key, usb: usb && { vid: usb[0], pid: usb[1] }, cable: () => cable });
const around = (more: Partial<Around> = {}): Around => ({ free: async () => undefined, pace: 0.1, ...more });
const target = (id: string, chip: string, speaks = false): Target => ({ id, name: id, chip, speaks });
const UNO = target('arduino/uno-r3', 'ATmega328P');
const PICO = target('raspberry-pi/pico', 'RP2040', true);
const text = (data: Uint8Array | undefined) => data && new TextDecoder().decode(data);

/** A program for an Uno: a table with 26 jumps, then some code. */
const program = (size: number, seed = 1) => Uint8Array.from({ length: size }, (_, i) => (i < 104 ? [0x0c, 0x94, 0x34, 0][i % 4]! : (i * seed * 7) & 127));
const hex = (data: Uint8Array) => bytesOf(writeHex([{ at: 0, data }]));

beforeEach(async () => {
  for (const c of copiesNow().copies) await dropCopy(c.key);
});
afterEach(() => void vi.unstubAllGlobals());

describe('an Arduino', () => {
  it('is looked at, kept and written', async () => {
    const board = new PlayedUno();
    const before = program(900, 3);
    before.set(bytesOf('\0Temperature: \0'), 499);
    board.flash.set(before);
    const l = new Loading(around());
    l.setTarget(UNO);
    l.setPlace(place('COM5', board, [0x2341, 0x43]));
    expect([l.way.kind, l.kind, l.fits]).toEqual(['avr', 'file', true]);
    expect(await l.look()).toBe(true);
    expect(l.seen?.rows[0]?.value.en).toBe('ATmega328P');
    expect(l.seen?.words).toContain('Temperature:');

    l.pick([{ name: 'blink.ino.hex', data: hex(program(700)) }]);
    expect(l.picked?.says.map((s) => s.en)).toEqual(['for the ATmega328P', 'takes 0.7 KB']);
    expect(await l.write()).toBe(true);
    expect([...board.flash.subarray(0, 700)]).toEqual([...program(700)]);
    expect(l.done?.en).toContain('checked');
    const [copy] = copiesNow().copies;
    expect(copy).toMatchObject({ what: 'hex', board: UNO.name });

    // The copy goes back the same way, but never onto another board.
    l.pick([]);
    l.bring({ ...copy!, id: 'arduino/nano' });
    expect(l.picked).toBeUndefined();
    l.bring(copy!);
    expect(l.picked?.kind).toBe('avr');
    expect(await l.write()).toBe(true);
    expect([...board.flash.subarray(0, 900)]).toEqual([...before]);
  });
  it('says what is wrong with a file before anything is written', () => {
    const l = new Loading(around());
    l.setTarget(UNO);
    const said = (name: string, data = hex(program(300))) => (l.pick([{ name, data }]), l.trouble?.text.en);
    expect(said('blink.ino')).toContain('text of a program');
    expect(said('blink.bin')).toContain('.hex');
    expect(said('blink.ino.with_bootloader.hex')).toContain('loader');
    expect(said('blink.hex', bytesOf(':00'))).toBeTruthy();
    expect(l.picked).toBeUndefined();
    for (const [id, chip, name] of [['arduino/uno-r3', 'ATmega328P', 'a.hex'], ['espressif/esp32-devkitc-v4', 'ESP32', 'a.bin'], ['raspberry-pi/pico', 'RP2040', 'a.uf2']] as const) {
      l.setTarget(target(id, chip), 'file');
      expect(said(name, new Uint8Array())).toContain('is empty');
    }
    l.setTarget(UNO);
    l.pick([]);
    expect(l.trouble?.kind).toBe('file');
  });
  it('comes back as its own loader on another port', async () => {
    const board = new PlayedLeonardo();
    const [running, loader] = [place('COM7', board, [0x2341, 0x8036]), place('COM8', board, [0x2341, 0x36])];
    let asked = 0;
    const l = new Loading(around({ ports: async () => (!board.left ? [running] : asked++ < 2 ? [] : [loader]) }));
    l.setTarget(target('arduino/leonardo', 'ATmega32U4'));
    l.setPlace(running);
    const image = program(600);
    image.fill(0, 0, 200);
    l.pick([{ name: 'a.hex', data: hex(image) }]);
    l.setKeep(false);
    expect(await l.write(), l.trouble?.text.en).toBe(true);
    expect([...board.flash.subarray(0, 600)]).toEqual([...image]);
  });
  it('asks the person for the port where nobody can list them', async () => {
    const board = new PlayedLeonardo();
    const l = new Loading(around());
    l.setTarget(target('arduino/leonardo', 'ATmega32U4'));
    l.setPlace(place('web 1', board));
    const image = new Uint8Array(200).fill(1);
    l.pick([{ name: 'a.hex', data: hex(image) }]);
    l.setKeep(false);
    const work = l.write();
    await vi.waitFor(() => expect(l.again).toBeDefined());
    l.again!(place('web 2', board));
    expect(await work).toBe(true);
    // And when nobody chooses, it gives up.
    expect(await l.write()).toBe(false);
    expect([l.trouble?.kind, l.again]).toEqual(['asleep', undefined]);
  });
  it('explains a port in use and a board that is silent', async () => {
    const l = new Loading(around());
    l.setTarget(UNO);
    l.setPlace(place('COM1', { ...new PlayedUno(), open: () => Promise.reject(new LineError('busy')) } as unknown as Cable));
    expect(await l.look()).toBe(false);
    expect(l.trouble?.text.en).toContain('Serial Monitor');
    l.setPlace(place('COM2', new PlayedUno({ mute: true })));
    expect(await l.look()).toBe(false);
    expect([l.trouble?.kind, l.trouble?.todo?.en]).toEqual(['silent', expect.stringContaining('only charge')]);
    l.setPlace(place('COM3', new PlayedUno({ signature: [0x1e, 0x98, 0x01] })));
    expect(await l.look()).toBe(false);
    expect(l.trouble?.kind).toBe('chip');
  });
  it('says so when a pulled cable leaves half a program', async () => {
    const board = new PlayedUno({ pulledAfter: 1500 });
    const l = new Loading(around());
    l.setTarget(UNO);
    l.setPlace(place('COM5', board));
    l.pick([{ name: 'a.hex', data: hex(program(3000)) }]);
    l.setKeep(false);
    expect(await l.write()).toBe(false);
    expect([l.trouble?.kind, l.trouble?.half]).toEqual(['gone', true]);
  });
});

describe('an ESP32', () => {
  it('refuses a file for another chip, and another chip on the port', async () => {
    const l = new Loading(around());
    l.setTarget(target('espressif/esp32-s3-devkitc-1', 'ESP32-S3-WROOM-1', true), 'file');
    const board = new PlayedEsp({ chip: 'ESP32' });
    l.setPlace(place('COM4', board));
    await l.look();
    expect([l.seen?.chip, l.trouble?.kind]).toEqual(['ESP32', 'chip']);
    const data = new Uint8Array(4096);
    data.set([0xe9, 1, 0, 0x20]);
    data[12] = 5;
    l.pick([{ name: 'x.bin', data }]);
    expect(l.picked?.kind).toBe('esp');
    expect(await l.write()).toBe(false);
    expect(l.trouble?.kind).toBe('chip');
    expect(board.flash.some((b) => b !== 0xff)).toBe(false);
  });
});

describe('a board that is a drive', () => {
  const info = 'UF2 Bootloader v3.0\r\nModel: Raspberry Pi RP2\r\nBoard-ID: RPI-RP2\r\n';
  const uf2 = writeUf2(new Uint8Array(1000), 0xe48bff56);
  it('is brought there, gets the file and leaves', async () => {
    let drives: Drive[] = [];
    const copied: unknown[] = [];
    const port = place('COM6', { open: async () => void (drives = [{ path: 'E:\\', info }]), write: async () => undefined, setSignals: async () => undefined, setSpeed: async () => undefined, close: async () => undefined });
    const l = new Loading(around({ ports: async () => [port], drives: async () => drives, copy: async (path, data) => (copied.push(path, data.length), (drives = []), true) }));
    l.setTarget(PICO, 'file');
    l.setPlace(port);
    l.pick([{ name: 'a.uf2', data: uf2 }]);
    expect(await l.write(), l.trouble?.text.en).toBe(true);
    expect(copied).toEqual(['E:\\', uf2.length]);
    drives = [{ path: 'E:\\', info }];
    await l.look();
    expect(l.seen?.chip).toBe('RP2040');
  });
  it('does not get a file for another chip, and a wrong one is no success', async () => {
    const drives = [{ path: 'E:\\', info: info.replace('RPI-RP2', 'RP2350') }];
    const copy = vi.fn(async () => true);
    const l = new Loading(around({ drives: async () => drives, copy }));
    l.setTarget(PICO, 'file');
    l.pick([{ name: 'a.uf2', data: uf2 }]);
    expect(await l.write()).toBe(false);
    expect([l.trouble?.kind, copy.mock.calls.length]).toEqual(['chip', 0]);
    drives[0] = { path: 'E:\\', info };
    expect(await l.write()).toBe(false);
    expect([l.trouble?.text.en, copy.mock.calls.length]).toEqual([expect.stringContaining('did not start'), 1]);
    drives.length = 0;
    expect(await l.write()).toBe(false);
    expect(l.trouble?.todo?.en).toContain('BOOTSEL');
  });
  it('tells what a micro:bit says about a file that it did not take', async () => {
    const details = '# DAPLink Firmware\r\nUnique ID: 9904360254384e45001440000000000000000097969901\r\n';
    const arm = new Uint8Array(600);
    arm.set([0, 4, 0, 0x20]);
    const drives: Drive[] = [{ path: 'F:\\', info: details, fail: null }];
    const l = new Loading(around({ drives: async () => drives, copy: async () => ((drives[0] = { path: 'F:\\', info: details, fail: 'error: The hex file cannot be decoded.' }), true) }));
    l.setTarget(target('bbc/microbit-v2', 'nRF52833', true), 'file');
    l.pick([{ name: 'microbit.hex', data: hex(arm) }]);
    expect(await l.write()).toBe(false);
    expect(l.trouble?.said).toContain('cannot be decoded');
  });
});

describe('a board with MicroPython', () => {
  const files = [{ name: 'main.py', data: bytesOf('import tones, ssd1306\nprint("new")\n') }, { name: 'tones.py', data: bytesOf('A = 440\n') }];
  const begin = async (board = new PlayedPython()) => {
    const l = new Loading(around());
    l.setTarget(PICO, 'python');
    l.setPlace(place('COM9', board));
    return { l, board };
  };
  it('compares, keeps the old files and saves the new ones', async () => {
    const { l, board } = await begin();
    board.put('main.py', 'print("old")\n');
    expect(await l.connect(files), l.trouble?.text.en).toBe(true);
    expect(l.compared?.map((f) => f.state)).toEqual(['changed', 'new']);
    expect(l.missing).toEqual(['ssd1306']);
    expect(l.seen?.rows[1]?.value.en).toMatch(/^MicroPython \d/);
    expect(await l.saveFiles(files)).toBe(true);
    expect(board.file('tones.py')).toBe('A = 440\n');
    expect([board.mode, l.done?.en]).toEqual(['program', expect.stringContaining('runs it now')]);
    expect(copiesNow().copies.map((c) => [c.what, text(c.files[0]?.data)])).toEqual([['files', 'print("old")\n']]);
    // Once more: there is nothing to do.
    await l.connect(files);
    expect(l.compared?.map((f) => f.state)).toEqual(['same', 'same']);
  });
  it('runs a program once and leaves the one of the board alone', async () => {
    const { l, board } = await begin();
    board.put('main.py', 'print("old")\n');
    expect(await l.runOnce([{ name: 'main.py', data: bytesOf('print("once", 6 * 7)\n') }])).toBe(true);
    expect([l.tab, l.talk.split('\n')[0]]).toEqual(['talk', 'once 42']);
    expect(board.file('main.py')).toBe('print("old")\n');
    expect(await l.runOnce([{ name: 'main.py', data: bytesOf('1 / 0\n') }])).toBe(false);
    expect([l.trouble?.kind, l.trouble?.said]).toEqual(['program', expect.stringContaining('ZeroDivisionError')]);
    // The board gets its own program back when the window closes.
    const { starts } = board;
    await l.hide();
    expect([board.starts, board.mode, board.opened]).toEqual([starts + 1, 'program', false]);
  });
  it('opens, deletes and keeps files', async () => {
    const { l, board } = await begin();
    board.put('data/log.csv', '1,2\n');
    await l.connect();
    expect(text(await l.readFile('data/log.csv'))).toBe('1,2\n');
    expect(await l.removeFile('data')).toBe(true);
    expect(l.files?.some((f) => f.name.startsWith('data'))).toBe(false);
    expect(copiesNow().copies[0]?.files.map((f) => f.name)).toEqual(['data/log.csv']);
  });
  it('talks in the terminal and completes a word', async () => {
    const { l } = await begin();
    await l.connect();
    await vi.waitFor(() => expect(l.talk).toMatch(/>>> $/));
    expect(await l.complete('import mac')).toEqual({ line: 'import machine', choices: [] });
    const before = l.talk;
    await l.type('2 + 2');
    expect(l.talk.slice(before.length)).toBe('2 + 2\n>>> ');
  });
  it('notices a pulled cable while nothing is going on', async () => {
    const { l, board } = await begin();
    await l.connect();
    board.pull();
    await vi.waitFor(() => expect(l.python).toBeUndefined());
    expect(l.trouble?.kind).toBe('gone');
  });
});

describe('what a person does besides the usual', () => {
  const files = (code: string) => [{ name: 'main.py', data: bytesOf(code) }];
  const connected = async (board = new PlayedPython(), code = 'print(1)\n') => {
    const l = new Loading(around());
    l.setTarget(PICO, 'python');
    l.setPlace(place('COM9', board));
    expect(await l.connect(files(code)), l.trouble?.text.en).toBe(true);
    return { l, board };
  };
  it('keeps the file and the last words when the port goes away by itself', async () => {
    const l = new Loading(around());
    l.setTarget(UNO);
    const board = new PlayedUno();
    l.setPlace(place('COM5', board));
    l.pick([{ name: 'a.hex', data: hex(program(300)) }]);
    expect(await l.write()).toBe(true);
    await l.look();
    l.pick([{ name: 'a.hex', data: hex(program(300)) }]);
    expect(await l.write()).toBe(true);
    const words = l.done;
    // A Leonardo has another port while its loader runs, and a pulled cable leaves none.
    l.setPlace(undefined, true);
    l.setPlace(place('COM6', board), true);
    expect([l.picked?.names, l.done]).toEqual([['a.hex'], words]);
    board.pull();
    l.setPlace(place('COM7', new PlayedUno({ pulledAfter: 300 })), true);
    l.setKeep(false);
    expect(await l.write()).toBe(false);
    l.setPlace(undefined, true);
    expect([l.trouble?.half, l.picked?.names]).toEqual([true, ['a.hex']]);
    // Another board that the person chose is another story, but the file is still for the chosen board.
    await l.look();
    l.setPlace(place('COM8', new PlayedUno()));
    expect([l.trouble, l.done, l.seen, l.picked?.names]).toEqual([undefined, undefined, undefined, ['a.hex']]);
  });
  it('lets go of the Python of a board before it talks to the loader of its chip', async () => {
    const board = new PlayedPython();
    const l = new Loading(around());
    l.setTarget(target('espressif/esp32-devkitc-v4', 'ESP32-WROOM-32E', true), 'python');
    let cable: Cable = board;
    l.setPlace({ key: 'COM9', name: 'COM9', usb: undefined, cable: () => cable });
    expect(await l.connect()).toBe(true);
    l.setKind('file');
    const chip = new PlayedEsp({ chip: 'ESP32' });
    cable = chip;
    expect(await l.look(), l.trouble?.text.en).toBe(true);
    expect([board.opened, board.mode, l.python, l.seen?.chip]).toEqual([false, 'program', undefined, 'ESP32']);
  });
  it('compares anew after the window was closed, because the program can be another one by then', async () => {
    const { l } = await connected();
    await l.saveFiles(files('print(1)\n'));
    expect(l.compared?.map((c) => c.state)).toEqual(['same']);
    await l.hide();
    l.show();
    expect([l.compared, l.files, l.seen, l.picked]).toEqual([undefined, undefined, undefined, undefined]);
  });
  it('does not say that the files of a copy are those of the project', async () => {
    const { l, board } = await connected();
    l.bring({ key: '1', made: 1, board: 'my Pico', id: PICO.id, what: 'files', files: files('print("from the copy")\n') });
    // The board is there, so the window looks by itself what is different on it.
    await vi.waitFor(() => expect(l.compared?.map((c) => c.state)).toEqual(['new']));
    expect(await l.saveFiles(l.brought!.files)).toBe(true);
    expect(board.file('main.py')).toContain('from the copy');
    // The window still shows the copy, so "the same" is true. Back at the project nothing is known.
    expect([l.brought?.name, l.compared?.map((c) => c.state)]).toEqual(['my Pico', ['same']]);
    l.dropBrought(files('print("of the project")\n'));
    expect(l.compared).toBeUndefined();
    await vi.waitFor(() => expect(l.compared?.map((c) => c.state)).toEqual(['changed']));
  });
  it('knows that two boards of one kind on the desk have a program each', async () => {
    const l = new Loading(around());
    l.setTarget({ ...PICO, uid: 'a' }, 'python');
    l.setPlace(place('COM9', new PlayedPython()));
    await l.saveFiles(files('print("first")\n'));
    await l.connect(files('print("first")\n'));
    expect(l.compared?.map((c) => c.state)).toEqual(['same']);
    l.setTarget({ ...PICO, uid: 'b' }, 'python');
    expect([l.compared, l.done]).toEqual([undefined, undefined]);
  });
  it('gets away from a program that does not listen to the stop key', async () => {
    const { l, board } = await connected(new PlayedPython({ deaf: 2 }));
    const endless = files('while True:\n  pass\n');
    let work = l.runOnce(endless);
    await vi.waitFor(() => expect(l.running).toBe(true));
    // The first two signs are swallowed. Another press is the end.
    l.stop();
    l.stop();
    await new Promise((go) => setTimeout(go, 60));
    expect(l.job).toBeDefined();
    l.stop();
    expect(await work).toBe(false);
    expect([l.trouble?.kind, l.trouble?.text.en, board.opened]).toEqual(['stopped', expect.stringContaining('may still run'), false]);
    // And so is closing the window.
    const other = await connected(new PlayedPython({ deaf: 1000 }));
    work = other.l.runOnce(endless);
    await vi.waitFor(() => expect(other.l.running).toBe(true));
    await other.l.hide();
    expect([await work, other.l.job, other.board.opened]).toEqual([false, undefined, false]);
  });
  it('stops a program with one press when it listens', async () => {
    const { l } = await connected();
    const work = l.runOnce(files('while True:\n  pass\n'));
    await vi.waitFor(() => expect(l.running).toBe(true));
    l.stop();
    expect(await work).toBe(true);
    expect([l.done?.en, l.python !== undefined]).toEqual(['You stopped the program.', true]);
  });
  it('does not say that the program runs when the cable is out', async () => {
    const { l, board } = await connected();
    await l.saveFiles(files('print(1)\n'));
    expect(l.done).toBeDefined();
    board.pull();
    await vi.waitFor(() => expect([l.trouble?.kind, l.done, l.python]).toEqual(['gone', undefined, undefined]));
  });
  it('puts several lines into the terminal at once', async () => {
    const { l, board } = await connected();
    await vi.waitFor(() => expect(l.talk).toMatch(/>>> $/));
    await l.type('for i in range(3):\r\n    print(i)\r\nprint("end")\r\n');
    expect(board.ran.at(-1)).toBe('for i in range(3):\n    print(i)\nprint("end")');
    expect(l.talk).toMatch(/\n0\n1\n2\nend\n>>> $/);
  });
});

describe('the program on the desk', () => {
  const items = new Map(['arduino/uno-r3', 'raspberry-pi/pico', 'raspberry-pi/5'].map((id) => [id, JSON.parse(readFileSync(resolve(import.meta.dirname, '../../../boards', id, 'board.json'), 'utf8')) as Item]));
  const desk = (...placed: Partial<Placed>[]) => deskBoards({ format: 1, name: '', wires: [], items: placed.map((p, i) => ({ uid: `b${i}`, item: 'arduino/uno-r3', at: [0, 0], rot: 0, ...p })) }, items);
  it('goes along with its files when it is in MicroPython', () => {
    const [pico, sketch] = desk({ item: 'raspberry-pi/pico', language: 'python', code: 'import bar\n', files: [{ name: 'bar.py', text: 'A = 1\n' }] }, { item: 'raspberry-pi/pico', code: 'void setup() {}\nvoid loop() {}' });
    expect(pico?.python?.map((f) => [f.name, text(f.data)])).toEqual([['main.py', 'import bar\n'], ['bar.py', 'A = 1\n']]);
    expect([pico?.speaks, sketch?.speaks, sketch?.python, sketch?.built]).toEqual([true, true, undefined, undefined]);
  });
  it('is ready for the board when it is in assembly or compiled, and not when it has a mistake', async () => {
    const [assembly, compiled, broken, sketch] = desk({ language: 'assembly', code: '.global main\nmain:\n  ldi r24, 32\n  out 4, r24\nloop:\n  rjmp loop\n' }, { language: 'compiled', code: new TextDecoder().decode(hex(program(300))) }, { language: 'assembly', code: 'main: nonsense r1\n' }, { code: 'void setup() {}\nvoid loop() {}' });
    expect([broken?.built, sketch?.built]).toEqual([undefined, undefined]);
    for (const { built } of [assembly!, compiled!]) {
      const board = new PlayedUno();
      const l = new Loading(around());
      l.setTarget(UNO);
      l.setPlace(place('COM5', board));
      l.pick([built!.file]);
      expect(await l.write(), l.trouble?.text.en).toBe(true);
      expect(board.flash[0]).not.toBe(0xff);
    }
  });
});

describe('copies', () => {
  const copy = (made: number, bytes = 10): Copy => ({ key: String(made), made, board: '', id: '', what: 'bin', files: [{ name: 'a', data: new Uint8Array(bytes) }] });
  it('make room for new ones, the oldest first, and the newest always stays', () => {
    const many = Array.from({ length: COPIES_KEPT.count + 2 }, (_, i) => copy(i));
    expect(tooMany(many).map((c) => c.made)).toEqual([1, 0]);
    expect(tooMany([copy(1, COPIES_KEPT.bytes / 2), copy(2, COPIES_KEPT.bytes / 2 + 1), copy(3, 5)]).map((c) => c.made)).toEqual([1]);
    expect(tooMany([copy(9, COPIES_KEPT.bytes + 1)])).toEqual([]);
  });
});
