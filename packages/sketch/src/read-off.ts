import { readDht, readI2c, readI2s, readLights, readOneWire, readSerial, readSpi, type End, type Found, type Lane } from '@coff/project';
import type { FastLines } from './fast-lines.ts';
import type { Message } from './tap.ts';

/** What somebody with a scope at a pin reads off the edges there. */
export interface ReadOff {
  /** The bytes, as they stand above the picture. Separated by a space: `START 0x27 W ACK 48 ACK STOP`. */
  words: string;
  found: Found[];
  /** Seconds in which a line with a pull-up resistor climbs from 30 to 70 percent. */
  climbs: number | undefined;
}

/** Reads the last exchange of a pin from its edges alone, never from the bytes that the program has sent. */
export function readOff(lines: FastLines, messages: readonly Message[], end: End, from: number, to: number): ReadOff | undefined {
  const pieces = lines.levels(messages, end, from, to);
  const last = pieces.findLast((p) => p.message);
  if (!last) return undefined;
  const { bus, message } = last;
  const lane = (pin: string | undefined): Lane | undefined => {
    if (pin === undefined) return undefined;
    const all = pin === end[1] ? pieces : lines.levels(messages, [message!.from, pin], from, to);
    return all.flatMap((p) => p.steps);
  };
  const own = pieces.flatMap((p) => p.steps);
  const { pins } = message!;
  const found = (() => {
    if (bus === 'i2c') return readI2c(lane(pins['SDA']) ?? [], lane(pins['SCL']) ?? []);
    if (bus === 'spi') return readSpi({ clock: lane(pins['SCK']) ?? [], [last.line === 'MISO' ? 'into' : 'out']: own }, { mode: message!.mode ?? 0 });
    if (bus === 'uart') return readSerial(own, { ...(message!.hertz && { baud: message!.hertz }), ...(message!.format && { data: message!.format.data, check: message!.format.check }) });
    if (bus === 'dht') return readDht(own);
    if (bus === 'i2s') return readI2s({ data: lane(pins['SD']) ?? [], clock: lane(pins['BCLK']) ?? [], word: lane(pins['WS']) ?? [] });
    return bus === 'onewire' ? readOneWire(own) : readLights(own);
  })();
  const { climbs } = lines.look(messages, end, message!.at, message!.at + 1e-3, 1e-7, () => undefined);
  return { words: found.map((f) => f.label).join(' '), found, climbs };
}
