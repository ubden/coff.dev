import type { Works } from '@coff/catalog';
import type { Kit } from './chips.ts';

/** Volts below the first voltage of the maker at which the current of such a light is down to nothing: its red crystal alone wants about two volts. */
const FADES = 1.5;

type Blinks = NonNullable<Works['blinks']>;

/** Straight lines between the points of the maker, flat outside of them. */
function between(points: readonly (readonly [number, number])[], x: number): number {
  const i = points.findIndex(([at]) => at >= x);
  if (i < 0) return points.at(-1)![1];
  const [[a, from], [b, to]] = [points[Math.max(0, i - 1)]!, points[i]!];
  return a === b ? to : from + ((x - a) / (b - a)) * (to - from);
}

/** The current of a light that blinks by itself. `on`: whether it shines just now. The chip in front of its crystal holds the current, so it needs no resistor. */
export function blinking({ milliamps }: Blinks, on: () => boolean): (volts: number) => number {
  const points = [[milliamps[0]![0] - FADES, 0] as const, ...milliamps];
  return (volts) => (on() ? between(points, volts) / 1000 : 0) + volts * 1e-9;
}

/** An LED with a small chip inside that switches it on and off by itself, slower at a higher voltage. It starts with light, and is dark as long as it shines. */
export function buildFlasher({ works, socket, chip, vcc, gnd }: Kit): void {
  const { memory } = chip;
  // Whether it shines.
  memory.push(0);
  const half = () => 0.5 / between(works.blinks!.hertz, socket.at(vcc) - socket.at(gnd));
  chip.react = (before) => {
    if (chip.bits[0] === before[0]) return;
    memory[0] = chip.bits[0] ? 1 : 0;
    chip.alarm = chip.bits[0] ? socket.now() + half() : Infinity;
  };
  chip.ring = () => {
    memory[0] = memory[0] ? 0 : 1;
    chip.alarm = socket.now() + half();
  };
  chip.share = () => memory[0]!;
  chip.mark = () => `${memory[0]}`;
}
