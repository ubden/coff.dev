import { describe, expect, it } from 'vitest';
import { bytesFor, bytesOf, BoardTrouble, compare, openPython, importsOf, missing, readCompletion, readRepr, save, textFor, type Cable, type LineOptions } from '../src/index.ts';
import { PlayedMicrobit, PlayedPython } from './played-python.ts';
import { PlayedUno } from './played-avr.ts';

const open = (cable: Cable, more: LineOptions = {}) => openPython(cable, { pace: 0.1, ...more });
const trouble = async (work: Promise<unknown>): Promise<BoardTrouble> => {
  const e = await work.then(() => undefined, (e: unknown) => e);
  expect(e).toBeInstanceOf(BoardTrouble);
  return e as BoardTrouble;
};

describe('the values of Python', () => {
  it('reads what repr writes', () => {
    expect(readRepr(`'it\\'s \\u011f and \\\\n'`)).toBe("it's ğ and \\n");
    expect(readRepr(`"it's"`)).toBe("it's");
    expect(readRepr(`b'a\\x00\\xff\\n'`)).toEqual(Uint8Array.of(97, 0, 255, 10));
    expect(readRepr('-12')).toBe(-12);
    expect(readRepr('None')).toBeNull();
    for (const bad of ['', 'hello', `b'\\xzz'`, `'\\q'`, `'open`]) expect(readRepr(bad)).toBeUndefined();
  });
  it('writes what it reads', () => {
    const text = 'Işık\n"ab\'\\ 🙂\t';
    expect(readRepr(textFor(text))).toBe(text);
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(readRepr(bytesFor(all))).toEqual(all);
  });
});

describe('a board with MicroPython', () => {
  it('stops what runs and asks who it is', async () => {
    const board = new PlayedPython({ noise: 'x' });
    const py = await open(board);
    expect(py.facts).toMatchObject({ kind: 'micropython', platform: 'rp2', machine: expect.stringContaining('RP2040') });
    expect(py.facts!.free).toBeGreaterThan(1_000_000);
    expect(board.mode).toBe('raw');
  });
  it.each(['paste', 'refuses', 'old'] as const)('sends programs when the board says "%s"', async (knows) => {
    const board = new PlayedPython({ knows });
    const py = await open(board);
    let heard = '';
    const long = `s=0\nfor i in range(10):\n s+=i # ${'-'.repeat(700)}\nprint('sum', s, 'ğ')\n`;
    expect(await py.run(long, (w) => (heard += w))).toMatchObject({ error: '' });
    expect(heard.trim()).toBe('sum 45 ğ');
    expect(board.starts).toBe(1);
  });
  it.each(['paste', 'refuses', 'old'] as const)('ends a program that nobody wants any more while it still goes over, when the board says "%s"', async (knows) => {
    const py = await open(new PlayedPython({ knows }));
    const work = py.run(`while True:\n  pass\n# ${'-'.repeat(3000)}\n`, () => undefined);
    await py.stop();
    expect((await work).error).toContain('KeyboardInterrupt');
    // The line is in order for the next one.
    expect((await py.run("print('next')\n", () => undefined)).out.trim()).toBe('next');
  });
  it('gives the error of a program word for word', async () => {
    const py = await open(new PlayedPython());
    const { out, error } = await py.run("print('a')\n1/0\n", () => undefined);
    expect(out.trim()).toBe('a');
    expect(error).toMatch(/Traceback[^]*ZeroDivisionError/);
  });
  it('writes, lists, reads and deletes files', async () => {
    const board = new PlayedPython();
    const py = await open(board);
    const data = Uint8Array.from({ length: 1500 }, (_, i) => (i * 7) & 255);
    await py.write('lib/tones/data.bin', data);
    await py.write('main.py', bytesOf('print("Işık")\n'));
    expect(await py.read('lib/tones/data.bin')).toEqual(data);
    expect((await py.list()).map((f) => [f.name, f.size, f.folder])).toEqual([['lib', 0, true], ['lib/tones', 0, true], ['lib/tones/data.bin', 1500, false], ['main.py', 16, false]]);
    expect(board.file('main.py')).toBe('print("Işık")\n');
    await py.remove('lib');
    expect((await py.list()).map((f) => f.name)).toEqual(['main.py']);
    expect((await trouble(py.read('nothing.txt'))).kind).toBe('file');
  });
  it('compares before it saves, and keeps what was there', async () => {
    const board = new PlayedPython();
    board.put('main.py', 'print("old")\n');
    board.put('lib/a.py', 'A = 1\n');
    const py = await open(board);
    const files = [{ name: 'main.py', data: bytesOf('print("new")\n') }, { name: 'lib/a.py', data: bytesOf('A = 1\n') }, { name: 'note.txt', data: bytesOf('hello') }];
    const all = await compare(py, files);
    expect(all.map((f) => f.state)).toEqual(['changed', 'same', 'new']);
    expect(all[0]?.old).toEqual(bytesOf('print("old")\n'));
    board.ran.length = 0;
    await save(py, all);
    expect(board.file('main.py')).toBe('print("new")\n');
    expect(board.file('note.txt')).toBe('hello');
    expect(board.ran.some((code) => code.includes('a.py'))).toBe(false);
    expect((await py.list()).some((f) => f.name.endsWith('.new'))).toBe(false);
  });
  it('knows which modules a program needs and the board does not have', async () => {
    const program = 'from machine import Pin, I2C\nimport time, ssd1306 as screen\ntry:\n  import socket\nexcept ImportError: pass\nfrom umqtt.simple import MQTTClient # import nothing\nimport tones\nimport sensors.heat\n';
    expect(importsOf(program)).toEqual(['machine', 'time', 'ssd1306', 'socket', 'umqtt', 'tones', 'sensors']);
    const py = await open(new PlayedPython());
    expect(missing([program], await py.modules(), ['main.py', 'lib/tones.mpy', 'sensors/heat.py'])).toEqual(['ssd1306']);
  });
  it('starts the program of the board again', async () => {
    const board = new PlayedPython();
    const py = await open(board);
    await py.start();
    expect([board.mode, board.starts]).toEqual(['program', 1]);
  });
  it('asks the board how a word goes on', async () => {
    const board = new PlayedPython();
    const py = await open(board);
    await py.friendly();
    await py.line.quiet(20);
    expect(await py.complete('import mac')).toEqual({ line: 'import machine', choices: [] });
    expect(await py.complete('import m')).toEqual({ line: 'import m', choices: ['machine', 'math', 'micropython'] });
    expect(await py.complete('x')).toEqual({ line: 'x', choices: [] });
    expect(readCompletion('ab', 'something else')).toBeUndefined();
  });
  it('knows the small file system of a micro:bit', async () => {
    const board = new PlayedMicrobit({ knows: 'old' });
    const py = await open(board);
    expect(py.facts).toMatchObject({ machine: 'micro:bit with nRF52833', free: undefined });
    await py.write('main.py', bytesOf("x = 'a\\b'\n".repeat(90)));
    expect(await py.list()).toEqual([{ name: 'main.py', size: 900, folder: false }]);
    expect(new TextDecoder().decode(await py.read('main.py'))).toBe("x = 'a\\b'\n".repeat(90));
    expect((await trouble(py.write('lib/a.py', bytesOf('1')))).kind).toBe('unable');
    await py.remove('main.py');
    expect(board.files.size).toBe(0);
  });
});

describe('when it goes wrong', () => {
  it('gets through to a program that catches the stop key', async () => {
    expect((await open(new PlayedPython({ stubborn: 5 }))).facts?.kind).toBe('micropython');
  });
  it('says so when nothing answers, and when something else is on the board', async () => {
    expect(await trouble(open(new PlayedPython({ mute: true })))).toMatchObject({ kind: 'silent', todo: { en: expect.stringContaining('MicroPython has to be written') } });
    const e = await trouble(open(new PlayedUno({ noise: 'temperature 21\r\n' })));
    expect([e.kind, e.text.en]).toEqual(['asleep', expect.stringContaining('MicroPython')]);
  });
  it('explains a board whose files are locked', async () => {
    const py = await open(new PlayedPython({ locked: true }));
    const e = await trouble(py.write('main.py', bytesOf('1')));
    expect([e.kind, e.todo?.en]).toEqual(['unable', expect.stringContaining('CIRCUITPY')]);
  });
  it('does not begin when the files are too big', async () => {
    const board = new PlayedPython();
    const py = await open(board);
    const e = await trouble(save(py, [{ name: 'big.bin', data: new Uint8Array(1_500_000), state: 'new', old: undefined }]));
    expect(e.kind).toBe('room');
    expect(board.file('big.bin')).toBeUndefined();
  });
  it('keeps the old file when the cable is pulled or bytes get lost', async () => {
    const data = bytesOf('print(1234567890)\n'.repeat(200));
    for (const faults of [{ pulledAfter: 4000 }, { swallows: 2500 }, { loses: 1900 }]) {
      const board = new PlayedPython(faults);
      board.put('main.py', 'print("old")\n');
      const e = await trouble((async () => (await open(board)).write('main.py', data))());
      expect(board.file('main.py'), e.text.en).toBe('print("old")\n');
      expect(e.half).toBe(false);
    }
  }, 60_000);
  it('stops in the middle and leaves nothing half behind', async () => {
    const board = new PlayedPython();
    board.put('main.py', 'print("old")\n');
    const stop = new AbortController();
    const py = await open(board, { signal: stop.signal });
    const e = await trouble(py.write('main.py', bytesOf('print(1)\n'.repeat(400)), (n) => n > 1000 && stop.abort()));
    expect(e.kind).toBe('stopped');
    expect(board.file('main.py')).toBe('print("old")\n');
    expect(board.file('main.py.new')).toBeUndefined();
  });
});
