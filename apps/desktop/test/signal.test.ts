import { Format, type Message } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { loudness, signalOf, wordsOf, type Signal } from '../src/signal.ts';

const message = (m: Partial<Message>): Message => ({ n: 0, at: 0, bus: 'i2c', from: 'b', to: ['s'], pins: {}, hertz: undefined, sent: [], back: [], count: Math.max(m.sent?.length ?? 0, m.back?.length ?? 0), ...m });
const at = ({ lines }: Signal, name: string, x: number) => lines.find((l) => l.name === name)!.steps.findLast((s) => s[0] <= x)![1];
/** Reads the bits as a chip does: whenever the clock goes up. */
const read = (s: Signal, clock: string, data: string): string =>
  s.lines
    .find((l) => l.name === clock)!
    .steps.filter(([x, level]) => x > 0 && level)
    .map(([x]) => at(s, data, x))
    .join('');

describe('messages as they look on the wires', () => {
  it('I2C: start, address, answer after every byte, stop', () => {
    const s = signalOf(message({ address: 0x68, asks: false, answer: 0, sent: [0x75] }));
    // The last rise belongs to the stop.
    expect(read(s, 'SCL', 'SDA')).toBe('1101000' + '0' + '0' + '01110101' + '0' + '0');
    // At the start and the stop the data moves while the clock is up.
    expect([at(s, 'SCL', 0.6), at(s, 'SDA', 0.4), at(s, 'SDA', 0.6)]).toEqual([1, 1, 0]);
    expect([at(s, 'SDA', s.wide), at(s, 'SCL', s.wide)]).toEqual([1, 1]);
    expect(s.marks.map((m) => m.label)).toEqual(['START', '0x68', 'W', 'ACK', '75', 'ACK', 'STOP']);
  });

  it('I2C: whoever asks has enough after the last byte, and nobody leaves the wire up', () => {
    const labels = (m: Partial<Message>) => signalOf(message(m)).marks.map((x) => x.label);
    expect(labels({ address: 0x68, asks: true, answer: 0, back: [1, 2] })).toEqual(['START', '0x68', 'R', 'ACK', '01', 'ACK', '02', 'NACK', 'STOP']);
    expect(labels({ address: 0x3c, asks: false, answer: 2, sent: [9] })).toEqual(['START', '0x3C', 'W', 'NACK', 'STOP']);
  });

  it('SPI: both directions at once, and only as much as fits', () => {
    const s = signalOf(message({ bus: 'spi', pins: { MISO: 'D12' }, sent: Array.from({ length: 20 }, () => 0xa5), back: [0x3c], count: 5000 }));
    expect(read(s, 'SCK', 'MOSI').slice(0, 8)).toBe('10100101');
    expect(read(s, 'SCK', 'MISO').slice(0, 8)).toBe('00111100');
    expect(s.more).toBe(4992);
    expect(signalOf(message({ bus: 'spi', sent: [1], back: [255] })).lines.map((l) => l.name)).toEqual(['CS', 'SCK', 'MOSI']);
  });

  it('serial: a start bit, the smallest bit first, a stop bit', () => {
    const s = signalOf(message({ bus: 'uart', sent: [0x41] }));
    expect(Array.from({ length: 10 }, (_, i) => at(s, 'TX', 1.5 + i)).join('')).toBe('0' + '10000010' + '1');
  });

  it('serial: a check bit and two stop bits where the program asks for them', () => {
    const s = signalOf(message({ bus: 'uart', sent: [0x43], format: new Format(8, 'E', 2) }));
    expect(Array.from({ length: 12 }, (_, i) => at(s, 'TX', 1.5 + i)).join('')).toBe('0' + '11000010' + '1' + '11');
    expect(s.marks.map((m) => m.label)).toEqual(['0', "'C'", 'P', '1']);
  });

  it('SPI: in modes 2 and 3 the clock rests at 1, in modes 1 and 3 the second edge reads', () => {
    const reading = (mode: number): string => {
      const s = signalOf(message({ bus: 'spi', sent: [0xa6], back: [255], mode }));
      const clock = s.lines.find((l) => l.name === 'SCK')!.steps;
      expect(clock[0]![1], `mode ${mode}`).toBe(mode > 1 ? 1 : 0);
      // The first edge leaves the rest, the second one goes back to it.
      return clock.slice(1).filter((_, i) => i % 2 === mode % 2).map(([x]) => at(s, 'MOSI', x)).join('');
    };
    for (const mode of [0, 1, 2, 3]) expect(reading(mode)).toBe('10100110');
  });

  it('one wire: who was there, and bits that are long or short at 0', () => {
    const slots = (bytes: number[], way: 'write' | 'read') => bytes.flatMap((b) => Array.from({ length: 8 }, (_, i) => [`${way} ${(b >> i) & 1}`, 0] as NonNullable<Message['slots']>[number]));
    const s = signalOf(message({ bus: 'onewire', sent: [0xcc], back: [0x50], count: 2, slots: [['reset', 0], ...slots([0xcc], 'write'), ...slots([0x50], 'read')] }));
    expect(s.marks.map((m) => m.label)).toEqual(['RESET', 'ACK', 'CC', '50']);
    // A chip looks at the line 15 µs after a bit of 60 µs began.
    const [data] = s.marks.filter((m) => m.kind === 'data');
    expect(Array.from({ length: 16 }, (_, i) => at(s, 'DATA', data!.from + i + 0.25)).join('')).toBe('0011001100001010');
    expect(signalOf(message({ bus: 'onewire', count: 0, slots: [['alone', 0]] })).marks.at(-1)).toMatchObject({ label: 'NACK', good: false });
  });

  it('sound: WS falls one bit before the number of the left side, and SD counts when BCLK rises', () => {
    const m = message({ bus: 'i2s', sent: [0x12, 0x34, 0xff, 0xfe, 0, 0, 0, 0, 0, 0, 0, 0], count: 12, wide: 16 });
    const s = signalOf(m);
    expect(s.marks.map((k) => k.label)).toEqual(['L 4660', 'R -2', 'L 0', 'R 0']);
    expect(s.more).toBe(4);
    // The first rise is the last bit of the other side.
    expect(read(s, 'BCLK', 'SD').slice(0, 33)).toBe('0' + '0001001000110100' + '1111111111111110');
    expect(read(s, 'BCLK', 'WS').slice(0, 33)).toBe('0'.repeat(16) + '1'.repeat(16) + '0');
    expect(loudness(m)).toBeCloseTo(4660 / 32768, 5);
    // 24 bits lie in the upper part of 32, and a microphone sends them to the board.
    const ear = message({ bus: 'i2s', asks: true, back: [0xc0, 0, 0, 0, 0, 0, 1, 0], count: 8, wide: 32 });
    expect(signalOf(ear).marks.map((k) => k.label)).toEqual([`L ${-(2 ** 30)}`, 'R 256']);
    expect(loudness(ear)).toBe(0.5);
  });
  it('a DHT: the long 0 of the board, the answer, and bits that are long or short at 1', () => {
    const s = signalOf(message({ bus: 'dht', back: [0x01, 0xe0, 0x00, 0xeb, 0xcc], count: 5 }));
    expect(s.marks.map((m) => m.label)).toEqual(['START', 'ACK', '01', 'E0', '00', 'EB', 'CC']);
    const [data] = s.marks.filter((m) => m.kind === 'data');
    expect(Array.from({ length: 16 }, (_, i) => at(s, 'DATA', data!.from + i + 0.5)).join('')).toBe('0000000111100000');
    expect(signalOf(message({ bus: 'dht', count: 0 })).marks.at(-1)).toMatchObject({ label: 'NACK', good: false });
  });

  it('lights: a long 1 is a 1, a short one is a 0', () => {
    const s = signalOf(message({ bus: 'lights', sent: [0x80, 0x01, 0xff] }));
    expect(Array.from({ length: 16 }, (_, i) => at(s, 'DIN', 1.5 + i)).join('')).toBe('1000000000000001');
    expect(s.marks.map((m) => m.label)).toEqual(['80', '01', 'FF']);
  });

  it('finds words in the bytes', () => {
    const bytes = (s: string) => [...new TextEncoder().encode(s)];
    expect(wordsOf(bytes('Sıcaklık 21°\r\n'))).toBe('Sıcaklık 21°\r\n');
    expect(wordsOf(bytes('Sıcaklı').slice(0, -1))).toBe('Sıcakl');
    expect([wordsOf([0, 0xaf]), wordsOf([]), wordsOf([0x40, 0xff, 0xff])]).toEqual([undefined, undefined, undefined]);
  });
});
