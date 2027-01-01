import { Format, type Message } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { signalOf, wordsOf, type Signal } from '../src/signal.ts';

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

  it('finds words in the bytes', () => {
    const bytes = (s: string) => [...new TextEncoder().encode(s)];
    expect(wordsOf(bytes('Sıcaklık 21°\r\n'))).toBe('Sıcaklık 21°\r\n');
    expect(wordsOf(bytes('Sıcaklı').slice(0, -1))).toBe('Sıcakl');
    expect([wordsOf([0, 0xaf]), wordsOf([]), wordsOf([0x40, 0xff, 0xff])]).toEqual([undefined, undefined, undefined]);
  });
});
