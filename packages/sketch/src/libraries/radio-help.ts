import { SerialLine } from '../core.ts';
import type { Device } from '../devices/device.ts';
import type { Machine } from '../machine.ts';
import type { Spi } from './spi.ts';

/** The part of this kind whose select pin hangs on a pin of the board. */
export function partAt<T extends Device>(m: Machine, select: number, kind: abstract new (...values: never[]) => T): T | undefined {
  return m.world.bus.at(select).find((c): c is { device: T; pin: string } => c.device instanceof kind && c.pin === c.device.ports[0]?.select)?.device;
}

/**
 * The part does not say back what was written to it. A wire that is missing on one side only is not noticed
 * by the lines of the board, because the part still takes part in the talk.
 */
export function explainWires(m: Machine, spi: Spi, part: Device, key: string, tr: string, en: string): void {
  const port = part.ports[0]!;
  const { mosi, miso } = spi.of(m).pins;
  for (const [name, n, id] of [['MOSI', mosi, port.hears], ['MISO', miso, port.speaks]] as const) {
    if (n === undefined || m.world.bus.at(n).some((c) => c.device === part && c.pin === id)) continue;
    const pin = m.world.chip.pins.get(n)?.id ?? String(n);
    return m.world.note(`${key} ${name}`, `${tr} kartla konuşamıyor: ${id} ucu kartın ${pin} pinine bağlı olmalı.`, `${en} cannot talk to the board: its ${id} belongs to pin ${pin} of the board.`);
  }
}

/** Text on the serial line that programs call Serial. */
export function say(m: Machine, text: string): void {
  (m.code.consts.find((c) => c instanceof SerialLine) as SerialLine | undefined)?.write(m, text);
}

/**
 * Looks at something again and again until `look` gives a value, first after `first` microseconds and then
 * after the time that `each` gives. The other boards go on meanwhile. After `limit` the program goes on with `late`.
 */
export function until(m: Machine, first: number, each: () => number, look: () => unknown, limit = Infinity, late: () => unknown = () => 0): number {
  const end = m.time + limit;
  return paced(m, first, (next) => {
    const value = look() ?? (m.time >= end ? late() : undefined);
    next(Math.min(each(), end - m.time));
    return value;
  });
}

/** Does one thing after the other, each some microseconds after the one before. Gives what the last one gives. */
export function stages(m: Machine, ...list: [us: number, act: () => unknown][]): number {
  let i = 0;
  return paced(m, list[0]![0], (next) => {
    const value = list[i++]![1]();
    if (i >= list.length) return value ?? 0;
    next(list[i]![0]);
    return undefined;
  });
}

/** Calls `act` after a while and again after the time that it gives to `next`, until it has a value for the program. */
function paced(m: Machine, first: number, act: (next: (us: number) => void) => unknown): number {
  let due = m.time + first;
  const wait = {
    until: Infinity,
    each: Math.max(1, first),
    test: () => {
      // The machine also looks when the turn of the other boards comes, which may be too early.
      const value = m.time < due - 0.01 ? undefined : act((us) => (due = m.time + Math.max(1, us)));
      wait.each = Math.max(1, due - m.time);
      return value;
    },
  };
  m.wait = wait;
  return 0;
}

export const hex = (n: number, digits = 2): string => `0x${n.toString(16).padStart(digits, '0')}`;
