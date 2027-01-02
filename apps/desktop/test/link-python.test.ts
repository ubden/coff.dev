import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlayedPython, type PlayedPythonWith } from '../../../packages/board-link/test/played-python.ts';
import { PlayedUno } from '../../../packages/board-link/test/played-avr.ts';
import { boardSide, PythonTransport } from '../src/link-python.ts';
import { checksum, Link, RealBoard } from '../src/link.ts';

// firmware/coff-link-micropython/coff_link.py with the registers of a chip that is only played. The addresses stand here as
// the papers of the makers have them, written down a second time. No real board has run it yet.

const python = ['python3', 'python'].find((p) => /^Python 3\.(?:[89]|\d\d)/.test(spawnSync(p, ['--version'], { encoding: 'utf8' }).stdout ?? ''));

/** Plays the module `machine`. Each step writes some registers, then the timer comes round. */
const DRIVER = `
import json, os, sys, types
code = open('code.txt', encoding='utf-8').read()
play = json.load(open('play.json', encoding='utf-8'))
sys.implementation = types.SimpleNamespace(_machine=play['machine'])
regs = {}
def write(step):
    regs.update((int(at, 16), value) for at, value in step.items())
class Memory:
    def __getitem__(self, at):
        if at % 4: raise ValueError('address %08x is not aligned to 4 bytes' % at)
        value = regs.get(at, 0)
        return value - (1 << 32) if value >> 31 else value
class Pin:
    def __init__(self, n):
        if n > play.get('last', 29): raise ValueError('invalid pin')
        self.n = n
class ADC:
    def __init__(self, n): self.n = n.n if isinstance(n, Pin) else n
    def read_u16(self): return play['measured'][str(self.n)]
    def read_uv(self): return self.read_u16() * 1000
class Timer:
    PERIODIC = 1
    def __init__(self, n=-1):
        if n > play.get('timers', 3): raise ValueError('Timer')
        play['timer'] = n
    callback = None
    def init(self, period, mode, callback): self.callback = callback
    def deinit(self): self.callback = None
sys.modules['machine'] = types.SimpleNamespace(mem32=Memory(), Pin=Pin, ADC=ADC, Timer=Timer, freq=lambda: play.get('hertz', 125000000))
write(play['steps'][0])
exec(compile(code, 'coff_link', 'exec'), {})
for step in play['steps'][1:]:
    write(step)
    timer = sys.modules['coff_link']
    if timer.callback: timer.callback(None)
sys.stdout.flush()
`;

interface Play {
  machine: string;
  /** Registers by their address, in hex. */
  steps: Record<string, number>[];
  /** What the converter says, by pin in millivolts or by channel in steps. */
  measured?: Record<string, number>;
  last?: number;
  timers?: number;
  hertz?: number;
}

/** What the program of ours sends from such a board. `main`: the program of the person. */
function sends(play: Play, main = ''): string {
  const dir = mkdtempSync(join(tmpdir(), 'coff-py-'));
  try {
    writeFileSync(join(dir, 'main.py'), main);
    writeFileSync(join(dir, 'code.txt'), boardSide(play.machine)!);
    writeFileSync(join(dir, 'play.json'), JSON.stringify({ measured: {}, ...play }));
    const { stdout, stderr } = spawnSync(python!, ['-I', '-c', DRIVER], { cwd: dir, encoding: 'latin1' });
    expect(stderr).toBe('');
    return stdout;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const bytes = (words: string) => Uint8Array.from(words, (c) => c.charCodeAt(0));
function heard(words: string): RealBoard {
  const board = new RealBoard();
  board.hear(bytes(words), 0);
  expect(board.frames).toMatchObject({ broken: 0, lost: 0, strange: 0 });
  for (const frame of words.match(/\x02[^\n]*\n/g)!) expect(frame.length).toBeLessThanOrEqual(62);
  return board;
}
/** `25O 26P128`: numbers, letters and values. */
const said = (board: RealBoard) =>
  [...board.pins]
    .sort((a, b) => a.n - b.n)
    .map((p) => `${p.n}${p.letter}${p.value || ''}`)
    .join(' ');

const bits = (...n: number[]) => n.reduce((all, b) => (all | (1 << b)) >>> 0, 0);
const hex = (at: number) => at.toString(16);

describe.skipIf(!python)('the program of ours on a board with MicroPython', () => {
  // RP2040 datasheet: 2.3.1.7 SIO, 2.19.6 IO_BANK0 and PADS_BANK0, 4.5.3 PWM.
  const pico = (pins: Record<number, number>, pads: Record<number, number> = {}) => ({
    ...Object.fromEntries(Array.from({ length: 30 }, (_, n) => [hex(0x40014004 + 8 * n), pins[n] ?? 31])),
    ...Object.fromEntries(Array.from({ length: 30 }, (_, n) => [hex(0x4001c004 + 4 * n), pads[n] ?? 0x56])),
  });

  it('sees inputs, outputs, resistors, other uses and a voltage of a Pico', () => {
    const board = heard(
      sends({
        machine: 'Raspberry Pi Pico with RP2040',
        measured: { 0: 0x8000 },
        steps: [{ ...pico({ 0: 2, 14: 5, 15: 5, 16: 5, 25: 5, 26: 31 }, { 14: 0x5a, 15: 0x56, 26: 0x10 }), d0000004: bits(0, 14, 25), d0000020: bits(25, 16) }],
      }),
    );
    expect(board.hello).toEqual({ library: '0.1.0', numbers: 'g', board: 'Raspberry Pi Pico', chip: 'RP2040', volts: 3.3 });
    expect(said(board)).toBe('0X 14U 15i 16o 25O 26A2048');
  });

  it('tells a servo from a light that is dimmed', () => {
    // Pin 2 is channel A of slice 1, pin 15 channel B of slice 7. 125 MHz: a divider of 64 makes 0.512 microseconds.
    const [one, seven] = [0x40050000 + 20, 0x40050000 + 7 * 20];
    const board = heard(
      sends({
        machine: 'Raspberry Pi Pico W with RP2040',
        steps: [{ ...pico({ 2: 4, 15: 4, 25: 5 }), [hex(one + 4)]: 64 << 4, [hex(one + 16)]: 39_061, [hex(one + 12)]: 2930, [hex(seven + 4)]: 16, [hex(seven + 16)]: 999, [hex(seven + 12)]: 250 << 16 }],
      }),
    );
    // 2930 x 0.512 = 1500 microseconds. Pin 25 belongs to the WiFi of this board.
    expect(said(board)).toBe('2S1500 15P64');
    expect(board.hello?.board).toBe('Raspberry Pi Pico W');
  });

  it('sends only what changed, and everything again after a while', () => {
    const line = sends({ machine: 'Raspberry Pi Pico with RP2040', steps: [{ ...pico({ 25: 5 }), d0000020: bits(25) }, { d0000004: bits(25) }, {}, { d0000004: 0 }, ...Array.from({ length: 30 }, () => ({}))] });
    const states = line.match(/\x021s[^\n]*/g)!.map((f) => f.slice(5, -5));
    expect(states).toEqual(['25o', '25O', '25o', '25o']);
  });

  it('knows the other places of an RP2350, and the pins of the large one', () => {
    // RP2350 datasheet: 3.1.11, 9.11.1, 9.11.3, 12.5.3.
    const pins = (all: Record<number, number>) => Object.fromEntries(Array.from({ length: 48 }, (_, n) => [hex(0x40028004 + 8 * n), all[n] ?? 31]));
    const pads = Object.fromEntries(Array.from({ length: 48 }, (_, n) => [hex(0x40038004 + 4 * n), n === 40 ? 0x10 : 0x116]));
    const nine = 0x400a8000 + 9 * 20;
    const step = { ...pins({ 5: 5, 33: 5, 35: 4 }), ...pads, d0000004: bits(5), d0000008: bits(1), d0000034: bits(1), [hex(nine + 4)]: 16, [hex(nine + 16)]: 99, [hex(nine + 12)]: 50 << 16 };
    expect(said(heard(sends({ machine: 'Pimoroni Pico Plus 2 with RP2350', last: 47, measured: { 0: 0xffff }, steps: [step] })))).toBe('5I 33O 35P128 40A4095');
    expect(said(heard(sends({ machine: 'Raspberry Pi Pico2 with RP2350', steps: [step] })))).toBe('5I');
  });

  // ESP32 technical reference manual: 4.12 GPIO and IO_MUX, 14.4 LEDC.
  const MUX: Record<number, number> = { 2: 0x40, 4: 0x48, 5: 0x6c, 18: 0x70, 21: 0x7c, 22: 0x80, 25: 0x24, 26: 0x28, 27: 0x2c, 32: 0x1c, 34: 0x14, 35: 0x18 };
  const esp32 = (pins: Record<number, number>) => Object.fromEntries(Object.entries(pins).flatMap(([n, signal]) => [[hex(0x3ff49000 + MUX[Number(n)]!), (2 << 12) | bits(9)], [hex(0x3ff44530 + 4 * Number(n)), signal]]));

  it('sees the pins of an ESP32, also above 31', () => {
    const channel = 0x3ff59000;
    const board = heard(
      sends({
        machine: 'Generic ESP32 module with SPIRAM with ESP32',
        last: 39,
        measured: { 35: 1234 },
        steps: [
          {
            ...esp32({ 2: 256, 4: 256, 5: 71, 18: 72, 21: 29, 32: 256 }),
            // Output 2 is high. 4 has its resistor in the second switch. 32 is an input that is high.
            '3ff4403c': bits(2, 21),
            '3ff44040': bits(0),
            '3ff44020': bits(2),
            '3ff48494': bits(27),
            '3ff48480': bits(28),
            // Channel 0: 50 Hz at 16 bits, 1.5 ms. Channel 1: timer 1, 10 bits, a quarter.
            [hex(channel)]: 0,
            [hex(channel + 0x10)]: 4915 << 4,
            [hex(channel + 0x140)]: (16 | (Math.round((80e6 / 50 / 65536) * 256) << 5) | bits(25)) >>> 0,
            [hex(channel + 0x14)]: 1,
            [hex(channel + 0x14 + 0x10)]: 256 << 4,
            [hex(channel + 0x148)]: (10 | (78 << 13) | bits(25)) >>> 0,
          },
        ],
      }),
    );
    expect(board.hello).toMatchObject({ board: 'Generic ESP32 module with SPIRAM', chip: 'ESP32' });
    expect(said(board)).toBe('2O 4u 5S1500 18P64 21X 32I 35V1234');
  });

  it('leaves a pin alone that feels a finger, and shows the converter to a voltage', () => {
    const step = { '3ff48494': bits(19), '3ff48484': (bits(17, 18) | (128 << 19)) >>> 0 };
    expect(said(heard(sends({ machine: 'Generic ESP32 module with ESP32', measured: { 4: 500 }, steps: [step] }, 'from machine import TouchPad\n')))).toBe('25V1656');
    expect(said(heard(sends({ machine: 'Generic ESP32 module with ESP32', measured: { 4: 500 }, steps: [step] })))).toBe('4V500 25V1656');
  });

  it('finds the measured pins of an ESP32-C3 in the program, because no register tells', () => {
    // ESP32-C3 technical reference manual: 5.14 GPIO and IO_MUX, 32.5 LEDC.
    const step = { '60009024': (1 << 12) | bits(9, 8), '60004574': 128, '6000403c': bits(8), '60009010': (1 << 12) | bits(9), '60004560': 45, '60019000': 0, '60019010': 128 << 4, '600190a0': 8 | (256 << 4), '600190d0': 1 };
    const play = { machine: 'ESP32C3 module with ESP32C3', timers: 1, measured: { 2: 2500 }, steps: [step] };
    expect(said(heard(sends(play, 'from machine import ADC, Pin\nlight = ADC(Pin(2), atten=ADC.ATTN_11DB)\n')))).toBe('2V2500 3P128 8U');
    expect(said(heard(sends(play)))).toBe('3P128 8U');
  });

  it('sees the pins of an ESP8266', () => {
    const step = { '60000318': bits(2, 14), '6000030c': bits(2), '6000078c': 1, '60000774': 1 };
    const board = heard(sends({ machine: 'ESP module with ESP8266', measured: { 0: 0x4000 }, steps: [step] }));
    expect(said(board)).toBe('0i 2O 4i 5i 12i 13i 14I 15i 16O 17A1024');
  });

  it('ends quietly when something is wrong with it', () => {
    const line = sends({ machine: 'ESP module with ESP8266', steps: [{}, {}] });
    expect(heard(line).text).toBe("CoffLink: KeyError('0')\n");
  });
});

describe('what goes to a board', () => {
  it('is only the part for its chip, and says nothing about other chips', () => {
    const pico = boardSide('Raspberry Pi Pico W with RP2040')!;
    expect(pico).toContain('0x40014000');
    expect(pico).not.toMatch(/ESP32S2|#|^ {4}import/m);
    expect(boardSide('Generic ESP32S3 module with Octal-SPIRAM with ESP32S3')).not.toContain('0x40014000');
    for (const other of ['micro:bit with nRF52833', 'PYBv1.1 with STM32F405RG', 'ESP32P4 with ESP32P4', 'x with constructor', '']) expect(boardSide(other)).toBeUndefined();
  });
});

describe('the line to a board with MicroPython', () => {
  const open: Link[] = [];
  afterEach(() => Promise.all(open.splice(0).map((l) => l.disconnect())));
  const connect = async (board: PlayedPython | PlayedUno) => {
    const link = new Link();
    open.push(link);
    await link.connect(new PythonTransport(board, 0.1));
    return link;
  };
  const SAID = `\x021h00l=1;n=g;c=RP2040*${checksum('1h00l=1;n=g;c=RP2040')}\n`;
  const live = (more: PlayedPythonWith = {}) => {
    const board = new PlayedPython({ endless: (code) => (code.includes('coff_link()') ? `tur 1\r\n${SAID}tur 2\r\n` : undefined), ...more });
    board.put('main.py', 'print(1)\n');
    return board;
  };

  it('starts our program and then the one of the board, and stores nothing', async () => {
    const board = live();
    const link = await connect(board);
    link.look();
    expect([link.phase, link.python, link.empty, link.board.text]).toEqual(['on', true, false, 'tur 1\ntur 2\n']);
    expect(board.ran.at(-1)).toMatch(/^def coff_link\(\):[^]*\ncoff_link\(\)\nexecfile\('main\.py'\)\n$/);
    expect(board.file('main.py')).toBe('print(1)\n');
    await link.disconnect();
    // Its own program runs again, without ours.
    expect([board.mode, board.opened]).toEqual(['program', false]);
  });

  it('sends a line to the program, but not the question of the library', async () => {
    const board = live();
    const link = await connect(board);
    const write = vi.spyOn(board, 'write');
    link.send('merhaba');
    expect(write.mock.calls.map(([b]) => new TextDecoder().decode(b))).toEqual(['merhaba\r']);
    const transport = new PythonTransport(board);
    await transport.send('\x02?\n');
    expect(write).toHaveBeenCalledTimes(1);
  });

  it('goes on when the program has ended, and then takes Python', async () => {
    const board = new PlayedPython();
    const link = await connect(board);
    expect(link.empty).toBe(true);
    expect(board.ran.at(-1)).toMatch(/\ncoff_link\(\)\n$/);
    await vi.waitFor(() => expect(link.board.text).toContain('>>> '));
    link.send('x');
    await vi.waitFor(() => expect(link.board.text).toMatch(/>>> x\n>>> $/));
  });

  it('lets go of a program that does not want to end', async () => {
    const board = live({ deaf: 99 });
    const link = await connect(board);
    await link.disconnect();
    expect(board.opened).toBe(false);
  });

  it('says what is wrong in the words of people', async () => {
    const uno = await connect(new PlayedUno());
    expect([uno.phase, uno.trouble]).toEqual(['off', 'board']);
    expect(uno.words.map((w) => w.en).join(' ')).toMatch(/MicroPython/);
    const old = await connect(new PlayedPython({ mute: true }));
    expect(old.trouble).toBe('board');
  });

  it('notices that the cable is out', async () => {
    const board = live();
    const link = await connect(board);
    board.pull();
    expect([link.phase, link.trouble]).toEqual(['off', 'gone']);
  });
});
