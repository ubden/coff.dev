import type { Kit } from './chips.ts';
import { Line, Reader } from './flow.ts';
import { clamp } from './math.ts';

/** As a share of the heat at which it trips: so far it has to cool down before it lets current through again. */
const RESETS = 0.75;
/** From there on its resistance grows by this many powers of ten for each share of heat. */
const STEEP = 12;
/** It never gets larger than this many times its cold resistance. */
const MOST = 5;
/** Heat changes by no more than this in a step, and a step takes no longer and no shorter than these seconds. */
const [STEP, LONG, TRIPPED, SHORT] = [0.02, 0.5, 0.05, 1e-4];
/** So near to where it is heading it is there. */
const THERE = 0.005;
/** Resistance follows the heat in so many steps for each power of ten, so that the circuit is not worked out again for nothing. */
const GRAINS = 20;

/**
 * A fuse that recovers: plastic with carbon in it. The current warms it; once the plastic melts, hardly anything gets
 * through, just enough to keep it hot. Without power it cools down and conducts again. What it takes to trip lies
 * between the current that it always holds and the one at which it always trips.
 */
export function buildFuse({ works, socket, chip, list }: Kit): void {
  const { uid, node, add } = socket;
  const { memory } = chip;
  const { holds, at, fast, watts } = works.trips!;
  const ends = [list('one')[0]!, list('other')[0]!] as const;
  const nodes = [node(ends[0]), node(ends[1])] as const;
  const cold = socket.prop('ohms') as number;
  // The heat it loses each second when it is just about to trip, and how slowly it follows.
  const loses = holds * at * cold;
  const lag = fast[1] / -Math.log(1 - (holds * at) / fast[0] ** 2);
  // How hot it is: 1 is where it trips. Whether it has, when that was worked out, and the watts since then.
  memory.push(0, 0, 0, 0);
  const powers = () => (memory[1] ? clamp(Math.round((memory[0]! - RESETS) * STEEP * GRAINS) / GRAINS, 0, MOST) : 0);
  const part = add(new Line(uid, ends, nodes, 1 / (cold * 10 ** powers())));
  const rate = (): number => (memory[3]! - (memory[1] ? watts : memory[0]! * loses)) / loses / lag;
  const settle = (): void => {
    const [heat, tripped, since, warms] = memory as [number, number, number, number];
    const seconds = Math.max(0, socket.now() - since);
    const goal = warms / loses;
    memory[0] = Math.max(0, tripped ? heat + rate() * seconds : goal + (heat - goal) * Math.exp(-seconds / lag));
    memory[2] = socket.now();
    if (!tripped && memory[0]! >= 1) [memory[0], memory[1]] = [RESETS, 1];
    else if (tripped && memory[0]! < RESETS) memory[1] = 0;
    part.passes = 1 / (cold * 10 ** powers());
    const change = Math.abs(rate());
    const rests = memory[1] ? change * TRIPPED < 1e-5 : Math.abs(goal - memory[0]!) < THERE;
    chip.alarm = rests ? Infinity : socket.now() + clamp(STEP / change, SHORT, memory[1] ? TRIPPED : LONG);
  };
  add(
    new Reader(uid, ends, nodes, (v) => {
      const volts = v[nodes[0]]! - v[nodes[1]]!;
      const warms = volts * volts * part.passes;
      if (Math.abs(warms - memory[3]!) < 1e-6) return;
      settle();
      memory[3] = warms;
      chip.alarm = Math.min(chip.alarm, socket.now() + SHORT);
    }),
  );
  chip.mark = () => `${powers()}`;
  chip.react = settle;
  chip.ring = settle;
}
