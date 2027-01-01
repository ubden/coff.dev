import type { Kit } from './chips.ts';
import { Reader } from './flow.ts';

/** Seconds in which the current in the coil and the heavy rod come two thirds of the way. A spring and some grams of iron do not follow a PWM signal, only its mean. */
const LAG = 0.008;

/**
 * A rod of iron in a coil. The current pulls it in against its spring, either way round. Getting it to move takes most
 * of the rated voltage; once it touches the end of the coil a small part of that holds it. So a program can push with
 * full power and then hold with little.
 */
export function buildSolenoid({ works, socket, chip, list }: Kit): void {
  const ends = [list('one')[0]!, list('other')[0]!] as const;
  const nodes = [socket.node(ends[0]), socket.node(ends[1])] as const;
  const { memory } = chip;
  const { at, holds } = works.pulls!;
  // The mean voltage so far, whether the rod has moved, when that was, and the volts since then.
  memory.push(0, 0, 0, 0);
  const settle = (volts = memory[3]!): void => {
    const [was, out, since, given] = memory as [number, number, number, number];
    const mean = given + (was - given) * Math.exp(-Math.max(0, socket.now() - since) / LAG);
    memory[0] = mean;
    memory[1] = Math.abs(mean) >= at - 1e-9 ? 1 : Math.abs(mean) <= holds + 1e-9 ? 0 : out;
    memory[2] = socket.now();
    memory[3] = volts;
    // The moment at which it will have got over the edge: on its way up the one of the new voltage, on its way down the one it comes from.
    const edge = memory[1] ? Math.sign(mean) * holds : Math.sign(volts) * at;
    const left = (mean - volts) / (edge - volts);
    const turns = memory[1] ? Math.abs(volts) < holds : Math.abs(volts) > at;
    chip.alarm = turns && left > 1 ? socket.now() + LAG * Math.log(left) + 1e-6 : Infinity;
  };
  socket.add(
    new Reader(socket.uid, ends, nodes, (v) => {
      const volts = v[nodes[0]]! - v[nodes[1]]!;
      if (Math.abs(volts - memory[3]!) > 1e-3) settle(volts);
    }),
  );
  chip.ring = () => settle();
  chip.pulled = () => memory[1] === 1;
  // What flows in the coil does not depend on where the rod is.
  chip.mark = () => '';
}
