import { Bench, crc32, zip, type Hands } from '@coff/project';
import { boardOf, build as compile, LIBRARIES, Rig, type Controller } from '@coff/sketch';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { build, load } from '../../../packages/project/test/desk.ts';
import { LINK } from '../../../packages/sketch/src/libraries/link.ts';
import { readArrival } from '../src/arrive.ts';
import { checksum, CORE_NAMES, FrameReader, libraryFiles, Link, LinkSource, matches, pinsBehind, PlayedTransport, RealBoard, speedIn, sureMatch, UsbTransport, type Hello, type SerialPortLike } from '../src/link.ts';
import { powerSource } from '../src/power.ts';

LIBRARIES['CoffLink.h'] ??= LINK;

const bytes = (words: string) => new TextEncoder().encode(words);
let count = 0;
/** A message as a board sends it. */
const frame = (kind: 'h' | 's' | 'v', payload: string, version = '1') => {
  const words = `${version}${kind}${(count++ & 255).toString(16).toUpperCase().padStart(2, '0')}${payload}`;
  return `\x02${words}*${checksum(words)}\n`;
};
const hello = (words: string) => frame('h', `l=0.1.0;n=d;v=5000;${words}`);
beforeEach(() => void (count = 0));

describe('messages in the text of a program', () => {
  it('has the checksum of the protocol', () => {
    expect(checksum('123456789')).toBe('29B1');
    // The example in PROTOCOL.md.
    expect(checksum('1s0A13O')).toBe('94E0');
  });

  it('takes a message out of the middle of a line', () => {
    const r = new FrameReader();
    expect(r.read(bytes(`sicaklik: ${frame('s', '13O2u')}21\n`))).toEqual({ text: 'sicaklik: 21\n', frames: [{ kind: 'pins', pins: [{ n: 13, letter: 'O', value: 0 }, { n: 2, letter: 'u', value: 0 }] }] });
  });

  it('reads any pieces, also in the middle of a letter with two bytes', () => {
    const all = bytes(`ışık açık ${frame('s', '9P7F')}güneş ${frame('v', '14A80015V0CE4')}\n`);
    for (let size = 1; size < 40; size++) {
      const r = new FrameReader();
      let text = '';
      const frames = [];
      for (let at = 0; at < all.length; at += size) {
        const got = r.read(all.subarray(at, at + size));
        text += got.text;
        frames.push(...got.frames);
      }
      expect(text).toBe('ışık açık güneş \n');
      expect(frames).toEqual([
        { kind: 'pins', pins: [{ n: 9, letter: 'P', value: 127 }] },
        { kind: 'pins', pins: [{ n: 14, letter: 'A', value: 0x800 }, { n: 15, letter: 'V', value: 3300 }] },
      ]);
      expect(r).toMatchObject({ good: 2, broken: 0, lost: 0 });
    }
  });

  it('throws damaged messages away and counts them', () => {
    const r = new FrameReader();
    const [a, b, c, d] = [frame('s', '13O'), frame('s', '13o'), frame('s', '12O'), frame('s', '11O')];
    // A changed digit, a missing end, a cut in the middle.
    const got = r.read(bytes(`${a}x${b.replace('13', '14')}y${c.slice(0, 7)}${d}z`));
    expect(got.frames).toEqual([{ kind: 'pins', pins: [{ n: 13, letter: 'O', value: 0 }] }, { kind: 'pins', pins: [{ n: 11, letter: 'O', value: 0 }] }]);
    expect(got.text).toBe('xyz');
    expect(r).toMatchObject({ good: 2, broken: 2, lost: 2 });
  });

  it('does without the end of the line', () => {
    const r = new FrameReader();
    expect(r.read(bytes(`${frame('s', '13O').trimEnd()}selam`))).toMatchObject({ text: 'selam', frames: [{ kind: 'pins' }] });
  });

  it('leaves a program its own byte 2', () => {
    const r = new FrameReader();
    expect(r.read(bytes('kart \x02AB12\x03\r\n'))).toEqual({ text: 'kart \x02AB12\x03\r\n', frames: [] });
    expect(r.broken).toBe(0);
  });

  it('does not wait for the end of something endless', () => {
    const r = new FrameReader();
    r.read(bytes(`\x02${'1'.repeat(70)}`));
    expect(r.broken).toBe(1);
    expect(r.read(bytes('\nselam')).text).toBe('\nselam');
  });

  it('knows a library that is newer than the app', () => {
    const r = new FrameReader();
    expect(r.read(bytes(frame('s', '13O', '2'))).frames).toEqual([]);
    expect(r.newer).toBe(true);
    expect(r.broken).toBe(0);
  });

  it('reads messages up to a letter it does not know', () => {
    expect(new FrameReader().read(bytes(frame('s', '1O2Q3O'))).frames).toEqual([{ kind: 'pins', pins: [{ n: 1, letter: 'O', value: 0 }] }]);
  });
});

/** What a line at one speed looks like to somebody who reads it at another speed. */
function otherSpeed(sent: Uint8Array, from: number, to: number): Uint8Array {
  const levels = [1, 1, ...[...sent].flatMap((b) => [0, ...Array.from({ length: 8 }, (_, i) => (b >> i) & 1), 1]), 1, 1];
  const at = (bit: number) => levels[Math.floor((bit / to) * from)] ?? 1;
  const got: number[] = [];
  const end = (levels.length / from) * to;
  for (let i = 1; i < end; ) {
    // The falling edge, found as finely as a real receiver does.
    if (at(i) || !at(i - 1 / 16)) {
      i += 1 / 16;
      continue;
    }
    got.push(Array.from({ length: 8 }, (_, k) => at(i + 1.5 + k) << k).reduce((a, b) => a | b));
    i += 9.5;
  }
  return Uint8Array.from(got, Number);
}

describe('the connection', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const start = async () => {
    const [link, line] = [new Link(() => Date.now()), new PlayedTransport()];
    await link.connect(line);
    return { link, line };
  };

  it('waits, then talks, then ends', async () => {
    const { link, line } = await start();
    expect(link.phase).toBe('waiting');
    line.play(`${hello('b=AVR_UNO;c=ATmega328P')}${frame('s', '13O')}merhaba\r\n`);
    vi.advanceTimersByTime(300);
    expect(link.phase).toBe('on');
    expect(link.board.hello).toEqual({ library: '0.1.0', numbers: 'd', board: 'AVR_UNO', chip: 'ATmega328P', volts: 5 });
    expect(link.board.text).toBe('merhaba\n');
    link.send('selam\x02');
    expect(line.sent).toBe('selam\n');
    await link.disconnect();
    expect(link).toMatchObject({ phase: 'off', trouble: undefined });
    expect(line.opened).toBe(false);
  });

  it('asks who is there when nobody says so, but not at once', async () => {
    const { link, line } = await start();
    vi.advanceTimersByTime(2000);
    expect(line.sent).toBe('');
    vi.advanceTimersByTime(3000);
    expect(line.sent).toBe('\x02?\n\x02?\n'.slice(0, line.sent.length));
    expect(line.sent).not.toBe('');
    line.play(hello('b=ESP32_DEV'));
    vi.advanceTimersByTime(300);
    const before = line.sent;
    vi.advanceTimersByTime(20_000);
    expect(line.sent).toBe(before);
    expect(link.phase).toBe('on');
  });

  it('says after five seconds why it may be silent', async () => {
    const { link, line } = await start();
    vi.advanceTimersByTime(4500);
    expect(link.reason).toBeUndefined();
    vi.advanceTimersByTime(1000);
    expect(link.reason).toBe('nothing');
    line.play('sicaklik: 21\r\nsicaklik: 22\r\n');
    vi.advanceTimersByTime(300);
    expect(link.reason).toBe('text');
    line.play(frame('s', '1O', '3'));
    vi.advanceTimersByTime(300);
    expect(link.reason).toBe('newer');
  });

  it.each([9600, 57600, 74880, 230400])('knows another speed: %i baud', async (speed) => {
    const { link, line } = await start();
    line.play(otherSpeed(bytes('Sicaklik: 21.5 derece, nem: 40\r\n'.repeat(20)), speed, 115200));
    vi.advanceTimersByTime(5500);
    expect(link.reason).toBe('noise');
  });

  it('is a terminal for a program without the library', async () => {
    const { link, line } = await start();
    line.play('Park kapisi hazir\r\nArac 1 icin acildi\r\n');
    vi.advanceTimersByTime(300);
    expect(link).toMatchObject({ phase: 'waiting', reason: 'text' });
    expect(link.board.text).toBe('Park kapisi hazir\nArac 1 icin acildi\n');
    link.send('ac');
    line.play('MicroPython v1.25.0 on 2025-04-15; Raspberry Pi Pico\r\n>>> ');
    link.send('print(1)');
    expect(line.sent).toBe('ac\nprint(1)\r\n');
  });

  it('goes on at the speed that somebody chooses', async () => {
    const [link, line] = [new Link(() => Date.now()), new PlayedTransport()];
    await link.connect(line, 9600);
    expect(line.speed).toBe(9600);
    line.play('\xff\xfe\x00\x01');
    await link.setSpeed(57600);
    expect([line.speed, link.speed, link.board.text, link.phase]).toEqual([57600, 57600, '', 'waiting']);
    line.trouble = 'busy';
    await link.setSpeed(9600);
    expect(link).toMatchObject({ phase: 'off', trouble: 'gone' });
  });

  it.each([9600, 38400])('finds the speed by itself: %i baud', async (right) => {
    const { link, line } = await start();
    const talk = setInterval(() => line.play(otherSpeed(bytes('Sicaklik: 21.5 derece\r\n'), right, line.speed)), 500);
    void link.seek();
    await vi.advanceTimersByTimeAsync(40_000);
    clearInterval(talk);
    expect(link).toMatchObject({ speed: right, seeking: false, reason: 'text' });
    expect(link.board.text).toContain('Sicaklik: 21.5 derece\n');
  });

  it('goes back to the first speed when the board says nothing', async () => {
    const { link, line } = await start();
    void link.seek();
    await vi.advanceTimersByTimeAsync(60_000);
    expect([line.speed, link.seeking, link.reason]).toEqual([115200, false, 'nothing']);
    void link.seek();
    await vi.advanceTimersByTimeAsync(1000);
    await link.setSpeed(4800);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(line.speed).toBe(4800);
  });

  it('reads the right speed, to be sure that the test above means something', () => {
    expect(new TextDecoder().decode(otherSpeed(bytes('Sicaklik: 21\r\n'), 115200, 115200))).toBe('Sicaklik: 21\r\n');
  });

  it('tells why a port does not open, and that the cable is out', async () => {
    const [link, line] = [new Link(() => Date.now()), new PlayedTransport()];
    line.trouble = 'busy';
    await link.connect(line);
    expect(link).toMatchObject({ phase: 'off', trouble: 'busy' });
    line.trouble = undefined;
    await link.connect(line);
    expect(link).toMatchObject({ phase: 'waiting', trouble: undefined });
    line.pull();
    expect(link).toMatchObject({ phase: 'off', trouble: 'gone' });
  });

  it('notices that the board has fallen silent and keeps its last pins', async () => {
    const { link, line } = await start();
    line.play(`${hello('b=AVR_UNO')}${frame('s', '13O')}`);
    vi.advanceTimersByTime(3000);
    expect(link.silent).toBe(false);
    vi.advanceTimersByTime(20_000);
    expect(link.silent).toBe(true);
    expect([...link.board.pins]).toHaveLength(1);
    // It talks again, but not about this pin any more.
    line.play(frame('s', '12O'));
    vi.advanceTimersByTime(300);
    expect(link.silent).toBe(false);
    expect([...link.board.pins].map((p) => p.n)).toEqual([12]);
  });

  it('keeps only the end of a long text', async () => {
    const { link, line } = await start();
    for (let i = 0; i < 500; i++) line.play(`${'x'.repeat(98)}\r\n`);
    line.play('son\n');
    expect(link.board.text.length).toBe(20_000);
    expect(link.board.text.endsWith('x\nson\n')).toBe(true);
  });
});

describe('a port of the browser', () => {
  /** Plays the browser. */
  class Port implements SerialPortLike {
    readable: ReadableStream<Uint8Array> | null = null;
    writable: WritableStream<Uint8Array> | null = null;
    did: unknown[] = [];
    out!: ReadableStreamDefaultController<Uint8Array>;
    stream() {
      this.readable = new ReadableStream({ start: (c) => void (this.out = c) });
    }
    async open(how: object) {
      this.did.push(how);
      this.stream();
      this.writable = new WritableStream({ write: (b: Uint8Array) => void this.did.push(new TextDecoder().decode(b)) });
    }
    async setSignals(signals: object) {
      this.did.push(signals);
    }
    async close() {
      if (this.readable?.locked || this.writable?.locked) throw new Error('still in use');
      this.did.push('closed');
    }
  }
  const settle = () => new Promise((go) => setTimeout(go, 60));

  it('opens at 115200 with both control wires on, reads, writes and closes', async () => {
    const port = new Port();
    const link = new Link();
    await link.connect(new UsbTransport({ requestPort: async () => port }));
    port.out.enqueue(bytes(hello('b=AVR_UNO')));
    await settle();
    link.look();
    expect(link.phase).toBe('on');
    link.send('1');
    await settle();
    await link.disconnect();
    expect(port.did).toEqual([{ baudRate: 115200, bufferSize: 16384 }, { dataTerminalReady: true, requestToSend: true }, '1\n', 'closed']);
  });

  it('goes on after a damaged byte and ends when the cable is out', async () => {
    const port = new Port();
    const link = new Link();
    await link.connect(new UsbTransport({ requestPort: async () => port }));
    const old = port.out;
    port.stream();
    old.error(new DOMException('', 'FramingError'));
    await settle();
    port.out.enqueue(bytes('hala burada'));
    await settle();
    expect(link.board.text).toBe('hala burada');
    port.readable = null;
    port.out.error(new DOMException('', 'NetworkError'));
    await settle();
    expect(link).toMatchObject({ phase: 'off', trouble: 'gone' });
  });

  it('opens the same port again at another speed', async () => {
    const port = new Port();
    const link = new Link();
    let asked = 0;
    await link.connect(new UsbTransport({ requestPort: async () => (asked++, port) }), 115200);
    await link.setSpeed(9600);
    port.out.enqueue(bytes('merhaba, buradayim ve okunuyorum\n'));
    await settle();
    link.look();
    expect([asked, link.phase, link.board.text]).toEqual([1, 'waiting', 'merhaba, buradayim ve okunuyorum\n']);
    await link.disconnect();
    expect(port.did.filter((d) => d === 'closed' || typeof (d as { baudRate?: number }).baudRate === 'number')).toEqual([{ baudRate: 115200, bufferSize: 16384 }, 'closed', { baudRate: 9600, bufferSize: 16384 }, 'closed']);
  });

  it('takes the speed of the program on the desk', () => {
    const desk = (code?: string) => ({ format: 1, name: '', wires: [], items: [{ uid: 'a', item: 'arduino/uno-r3', at: [0, 0], rot: 0, ...(code && { code }) }] }) as never;
    expect([desk(), desk('void setup() { Serial.begin(9600); }'), desk('Serial.begin( 57600 )'), desk('Serial.begin(12345);')].map(speedIn)).toEqual([115200, 9600, 57600, 115200]);
    // The program can begin to talk in another of its files.
    expect(speedIn({ format: 1, name: '', wires: [], items: [{ uid: 'a', item: 'arduino/uno-r3', at: [0, 0], rot: 0, code: '#include "talk.h"', files: [{ name: 'talk.cpp', text: 'void talk() { Serial.begin(19200); }' }] }] })).toBe(19200);
  });

  it('tells a closed list from a port in use', async () => {
    const link = new Link();
    await link.connect(new UsbTransport({ requestPort: () => Promise.reject(new DOMException('', 'NotFoundError')) }));
    expect(link.trouble).toBe('cancelled');
    await link.connect(new UsbTransport({ requestPort: () => Promise.reject(new DOMException('', 'SecurityError')) }));
    expect(link.trouble).toBe('blocked');
    const port = new Port();
    port.open = () => Promise.reject(new DOMException('', 'NetworkError'));
    await link.connect(new UsbTransport({ requestPort: async () => port }));
    expect(link.trouble).toBe('busy');
  });
});

describe('which board and which pin', () => {
  const said = (board: string, chip: string): Hello => ({ library: '0.1.0', numbers: 'd', board, chip });
  const { project, items } = build({ a: 'arduino/uno-r3', b: 'arduino/nano', c: 'espressif/esp32-devkitc-v4', l: 'generic/led-5mm' }, []);

  it('finds the board by its name, then by its chip', () => {
    const find = (board: string, chip: string) => sureMatch(matches(said(board, chip), project, items))?.uid;
    expect(find('AVR_NANO', 'ATmega328P')).toBe('b');
    expect(find('ESP32_DEV', 'esp32')).toBe('c');
    expect(find('TTGO_T1', 'esp32')).toBe('c');
    // Both the Uno and the Nano have this chip.
    expect(find('AVR_PRO', 'ATmega328P')).toBeUndefined();
    expect(find('ESP32S3_DEV', 'esp32s3')).toBeUndefined();
    expect(find('', '')).toBeUndefined();
    // Any sender can call itself like this.
    for (const odd of ['constructor', '__proto__', 'toString', '$&', '<b>x</b>']) expect(find(odd, 'constructor'), odd).toBeUndefined();
    expect(matches(said('AVR_UNO', 'ATmega328P'), project, items).map((m) => m.by)).toEqual(['name', 'chip', 'nothing']);
  });

  it('names only boards that the catalogue has', () => {
    for (const id of new Set(Object.values(CORE_NAMES).flat())) expect(load(id).kind, id).toBe('board');
  });

  it.each([
    ['arduino/uno-r3', 'd', 14, 'A0'],
    ['arduino/uno-r3', 'd', 13, 'D13'],
    ['arduino/nano', 'd', 21, 'A7'],
    ['arduino/mega-2560-rev3', 'd', 69, 'A15'],
    ['arduino/leonardo', 'd', 18, 'A0'],
    ['espressif/esp32-devkitc-v4', 'g', 34, 'GPIO34'],
    ['arduino/nano-esp32', 'g', 48, 'D13'],
    ['arduino/nano-esp32', 'g', 6, 'D3'],
    ['wemos/d1-mini', 'g', 5, 'D1'],
    ['wemos/d1-mini', 'g', 17, 'A0'],
    ['raspberry-pi/pico', 'g', 25, 'GP25'],
    ['raspberry-pi/pico', 'g', 26, 'GP26'],
    ['stmicroelectronics/nucleo-f411re', 'p', 5, 'D13'],
    ['generic/blue-pill-f103c8', 'p', 45, 'PC13'],
  ])('knows on %s that %s %i is %s', (board, numbers, n, id) => {
    expect(pinsBehind(load(board), numbers)(n)).toContain(id);
  });

  it('does not take the number of the chip for one of the program', () => {
    // GPIO3 of a Nano ESP32 is no pin of the board, D3 is GPIO6.
    expect(pinsBehind(load('arduino/nano-esp32'), 'g')(3)).not.toContain('D3');
  });
});

describe('the drawing of a real board', () => {
  /** Runs a program with the library in the simulator and lets a real board be played by it. */
  function played(parts: Parameters<typeof build>[0], wires: string[], source: string, hands: Record<string, Hands> = {}, seconds = 0.6) {
    const { project, items } = build(parts, wires);
    const built = compile(source, items.get(project.items.find((p) => p.uid === 'u')!.item)!);
    if (built.problem) throw new Error(built.problem.text.en);
    const rig = new Rig(new Bench(project, items), new Map([['u', built.program]]));
    const all = new Map(Object.entries(hands));
    rig.bench.setHands(all);
    const board = rig.controllers[0]!;
    board.inbox.push(2, 0x3f, 10);
    rig.run(seconds);
    // The numbers of the drawing are a mean, here of 20 turns of the PWM.
    rig.bench.look();
    rig.run(20 / 490);
    const mean = rig.bench.look();
    expect(board.problem).toBeUndefined();
    const real = new RealBoard();
    real.hear(bytes(board.text), 0);
    expect(real.frames).toMatchObject({ broken: 0, lost: 0 });
    const now = new Map(all).set('u', { pins: Object.fromEntries(board.hands) });
    const simulated = powerSource(project, items, now, mean);
    return { project, items, board, real, simulated, source: new LinkSource(real, project, items, 'u') };
  }

  /** Both drawings say the same about these pins. */
  function equal({ source, simulated, board }: { source: LinkSource; simulated: ReturnType<typeof powerSource>; board: Controller }, pins: string[]): void {
    for (const pin of pins) {
      const [real, wanted] = [source.read('u', pin), simulated.read('u', pin)];
      expect(real, pin).toBeDefined();
      expect(real!.on, pin).toBe(wanted!.on);
      // An output under load gives a little less than its name says; nobody measures that on a real board.
      if (real!.volts !== undefined) expect(Math.abs(real!.volts - wanted!.volts!), pin).toBeLessThan(board.hands.has(pin) ? 0.8 : 0.03);
    }
  }

  const HEAD = '#include <CoffLink.h>\nvoid setup() { Serial.begin(115200); CoffLink.begin();';

  it('equals the simulated one on an Uno', () => {
    const p = played(
      { u: 'arduino/uno-r3', r: ['generic/resistor', { ohms: 220 }], d: 'generic/led-5mm', s: ['generic/resistor', { ohms: 220 }], e: 'generic/led-5mm', p: 'generic/potentiometer', b: 'generic/push-button-6mm', q: ['generic/resistor', { ohms: 220 }], f: 'generic/led-5mm' },
      ['u:D13 r:1', 'r:2 d:A', 'd:K u:GND1', 'u:D9 s:1', 's:2 e:A', 'e:K u:GND2', 'p:1 u:5V', 'p:3 u:GND3', 'p:2 u:A0', 'b:1 u:D2', 'b:3 u:GND1', 'u:D7 q:1', 'q:2 f:A', 'f:K u:GND1'],
      `${HEAD} pinMode(13, OUTPUT); digitalWrite(13, HIGH); pinMode(7, OUTPUT); pinMode(2, INPUT_PULLUP); analogWrite(9, 64); }\nvoid loop() { CoffLink.delay(20); }`,
      { p: { turned: 0.3 }, b: { closed: [0] } },
    );
    equal(p, ['D13', 'D9', 'D7', 'D2', 'A0']);
    const { source, simulated } = p;
    expect(source.read('u', 'D13')).toEqual({ on: true, volts: 5 });
    expect(source.read('u', 'D2')).toEqual({ on: false });
    expect(source.read('u', 'D9')!.volts).toBeCloseTo((5 * 64) / 255, 5);
    // The lights shine as bright as in the simulation.
    for (const led of ['d', 'e', 'f']) {
      const [real, wanted] = [source.read(led, 'lit')!, simulated.read(led, 'lit')!];
      expect(real.on, led).toBe(wanted.on);
      expect(real.level!, led).toBeCloseTo(wanted.level!, 2);
      expect(real).not.toHaveProperty('volts');
    }
    // 64 of 255: a quarter of the current, half of the shown brightness.
    expect(source.read('e', 'lit')!.level).toBeCloseTo(Math.sqrt(64 / 255) * Math.sqrt(source.wire('w0')! / 0.01), 1);
    // The other end of a wire has the measured value, a pin that nobody measures has no number.
    expect(source.read('p', '2')).toEqual(source.read('u', 'A0'));
    expect(source.read('d', 'A')).not.toHaveProperty('volts');
    expect(source.read('u', '5V')).toEqual({ on: true });
    expect(source.read('u', 'power')).toEqual({ on: true });
    // Something flows through the light on D13 and nothing through the one on D7.
    expect(source.wire('w0')).toBeGreaterThan(0.005);
    expect(source.wire('w11')).toBeCloseTo(0, 4);
  });

  it('equals the simulated one on an ESP32', () => {
    const p = played(
      { u: 'espressif/esp32-devkitc-v4', r: ['generic/resistor', { ohms: 220 }], d: 'generic/led-5mm', p: 'generic/potentiometer', b: 'generic/push-button-6mm' },
      ['u:GPIO23 r:1', 'r:2 d:A', 'd:K u:GND1', 'p:1 u:3V3', 'p:3 u:GND2', 'p:2 u:GPIO34', 'b:1 u:GPIO4', 'b:3 u:GND3'],
      `${HEAD} pinMode(23, OUTPUT); digitalWrite(23, HIGH); pinMode(4, INPUT_PULLUP); }\nvoid loop() { analogRead(34); digitalRead(4); CoffLink.delay(20); }`,
      { p: { turned: 0.6 } },
    );
    equal(p, ['GPIO23', 'GPIO34', 'GPIO4']);
    expect(p.source.read('u', 'GPIO23')).toEqual({ on: true, volts: 3.3 });
    expect(p.source.read('d', 'lit')!.on).toBe(true);
  });

  it('does not show what an open pin picks up, and nothing before the board has said who it is', () => {
    const { project, items } = build({ u: 'arduino/uno-r3', b: 'generic/push-button-6mm', o: 'arduino/nano' }, ['b:1 u:D4']);
    const real = new RealBoard();
    const source = new LinkSource(real, project, items, 'u');
    real.hear(bytes(frame('s', '3I4I5U6O')), 0);
    expect(source.read('u', 'D6')).toBeUndefined();
    expect(source.read('u', 'power')).toEqual({ on: false });
    real.hear(bytes(`${hello('b=AVR_UNO')}${frame('v', '14A80015EFFF')}`), 0);
    expect(source.read('u', 'D3')).toBeUndefined();
    expect(source.read('u', 'A0')).toBeUndefined();
    expect(source.read('u', 'D4')).toEqual({ on: true });
    expect(source.read('u', 'D5')).toEqual({ on: true });
    expect(source.read('u', 'D6')).toEqual({ on: true, volts: 5 });
    // The other board on the desk is not connected.
    expect(source.read('o', 'power')).toBeUndefined();
    real.hear(bytes(frame('s', '6N')), 0);
    expect(source.read('u', 'D6')).toBeUndefined();
  });

  it('lets nothing flow from a board that is not connected', () => {
    const { project, items } = build({ u: 'arduino/uno-r3', o: 'arduino/nano', p: 'generic/potentiometer', r: ['generic/resistor', { ohms: 220 }], d: 'generic/led-5mm' }, ['p:1 o:5V', 'p:3 o:GND1', 'p:2 u:A0', 'u:D8 r:1', 'r:2 d:A', 'd:K u:GND1']);
    const real = new RealBoard();
    real.hear(bytes(`${hello('b=AVR_UNO')}${frame('s', '8O')}${frame('v', '14A800')}`), 0);
    const source = new LinkSource(real, project, items, 'u');
    expect(source.wire('w0') ?? 0).toBe(0);
    expect(source.read('p', '1')?.on ?? false).toBe(false);
    expect(source.read('o', '5V')).toBeUndefined();
    expect(source.read('u', 'A0')).toEqual({ on: false, volts: 2.5 });
    expect(source.read('d', 'lit')!.on).toBe(true);
  });

  it('draws many messages as one picture, and follows changes on the desk', () => {
    vi.useFakeTimers();
    const { project, items } = build({ u: 'arduino/mega-2560-rev3' }, []);
    const real = new RealBoard();
    const source = new LinkSource(real, project, items, 'u');
    let drawn = 0;
    const end = source.subscribe(() => drawn++);
    real.hear(bytes(hello('b=AVR_MEGA2560')), 0);
    // A second with 20 pictures of 70 pins, each in several pieces.
    for (let turn = 0; turn < 20; turn++) {
      for (let from = 2; from < 70; from += 17) {
        real.hear(bytes(frame('s', Array.from({ length: Math.min(17, 70 - from) }, (_, i) => `${from + i}${(from + i + turn) % 2 ? 'O' : 'o'}`).join(''))), turn * 50);
        source.changed();
        vi.advanceTimersByTime(12);
      }
      for (const pin of items.get('arduino/mega-2560-rev3')!.pins) source.read('u', pin.id);
      const n = boardOf(items.get('arduino/mega-2560-rev3')!)!.numbers.get('D22')!;
      expect(source.read('u', 'D22')!.on).toBe((n + turn) % 2 === 1);
      expect(source.read('u', 'A15')!.on).toBe((69 + turn) % 2 === 1);
    }
    expect(drawn).toBeGreaterThan(10);
    expect(drawn).toBeLessThan(35);
    source.follow({ ...project, items: [] }, items, 'u');
    expect(source.read('u', 'D22')).toBeUndefined();
    end();
    vi.useRealTimers();
  });
});

describe('the library as a file', () => {
  it('has everything the Arduino IDE needs, with the licences', () => {
    const files = libraryFiles();
    expect([...files.keys()]).toEqual(['LICENSE-APACHE', 'LICENSE-MIT', 'PROTOCOL.md', 'README.md', 'examples/Blink/Blink.ino', 'examples/Sensor/Sensor.ino', 'examples/WiFi/WiFi.ino', 'keywords.txt', 'library.properties', 'src/CoffLink.cpp', 'src/CoffLink.h', 'src/CoffLinkWiFi.h'].map((f) => `CoffLink/${f}`));
    expect(files.get('CoffLink/library.properties')).toMatch(/^name=CoffLink$/m);
    const version = /^version=(.+)$/m.exec(files.get('CoffLink/library.properties')!)![1];
    expect(files.get('CoffLink/src/CoffLink.h')).toContain(`#define COFF_LINK_VERSION "${version}"`);
    // Both texts say that nobody has tried it with a board yet.
    expect(files.get('CoffLink/README.md')).toContain('Not tried with a real board yet');
    expect(files.get('CoffLink/README.md')).toContain('Henüz gerçek kartta denenmedi');
  });

  it('is a ZIP file that others can open', async () => {
    expect(crc32(bytes('123456789'))).toBe(0xcbf43926);
    const file = new Blob([zip(new Map([['a/ış.txt', 'ğ'], ['b/diagram.json', '{"parts":[],"connections":[]}'], ['b/sketch.ino', 'void setup() {}\n']]), new Date(2026, 11, 30, 14, 5, 8))]);
    expect((await readArrival(file, 'b.zip')).folder?.texts.map((f) => [f.name, f.text])).toEqual([['diagram.json', '{"parts":[],"connections":[]}'], ['sketch.ino', 'void setup() {}\n']]);
    const view = new DataView(await file.arrayBuffer());
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(view.getUint32(file.size - 22, true)).toBe(0x06054b50);
    // 2026-12-30 14:05:08.
    expect(view.getUint16(12, true)).toBe((46 << 9) | (12 << 5) | 30);
    expect(view.getUint16(10, true)).toBe((14 << 11) | (5 << 5) | 4);
  });
});
