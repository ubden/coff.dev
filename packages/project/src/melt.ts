import { limitOf } from '@coff/catalog';
import type { Kit } from './chips.ts';
import { Line, Reader } from './flow.ts';
import { clamp } from './math.ts';

/** Ohms of a wire that is gone: nothing gets through. */
const GONE = 1e12;
/** The wire gets hotter by no more than this share in a step, and a step takes no longer and no shorter than these seconds. */
const [STEP, LONG, SHORT] = [0.05, 0.5, 1e-5];

/**
 * A fuse with a thin wire. The current warms the wire and the wire gives the heat away, so its rated current can flow
 * for ever. With more the wire melts, the sooner the more it is: the current squared times the time is what its maker
 * names. Then nothing flows until somebody puts a new fuse in.
 */
export function buildMelt({ works, socket, chip, list }: Kit): void {
  const { uid, item, node, add } = socket;
  const { memory } = chip;
  const props = Object.fromEntries(Object.keys(item.props ?? {}).map((name) => [name, socket.prop(name) as string | number]));
  const read = (name: 'fuseMilliamps' | 'meltEnergy' | 'coldOhms', or: number) => limitOf(item, name, { props })?.value ?? or;
  const rated = read('fuseMilliamps', 1000) / 1000;
  const energy = read('meltEnergy', rated * rated);
  const cold = Math.max(1e-4, read('coldOhms', 0.1));
  // With this current the wire just does not melt, however long it flows. It follows from that how quickly it cools.
  const least = rated * works.melts!;
  const lag = energy / (least * least);
  const ends = [list('one')[0]!, list('other')[0]!] as const;
  const nodes = [node(ends[0]), node(ends[1])] as const;
  // How hot it is: 1 is where it melts. The amperes that melted it, when that was worked out, and the amperes since then.
  memory.push(0, 0, 0, 0);
  const part = add(new Line(uid, ends, nodes, 1 / cold));
  const settle = (): void => {
    const now = socket.now();
    if (!memory[1]) {
      const goal = (memory[3]! / least) ** 2;
      memory[0] = goal + (memory[0]! - goal) * Math.exp(-Math.max(0, now - memory[2]!) / lag);
      if (memory[0]! >= 1) memory[1] = memory[3]!;
      // It is never asked for the moment at which it gets there, only for one a little later.
      const left = goal > 1 ? lag * Math.log((goal - memory[0]!) / (goal - 1)) : Infinity;
      const change = Math.abs(goal - memory[0]!) / lag;
      chip.alarm = memory[1] || change < 1e-6 ? Infinity : now + clamp(Math.min(left * 1.001, STEP / change), SHORT, LONG);
    } else chip.alarm = Infinity;
    memory[2] = now;
    part.passes = memory[1] ? 1 / GONE : 1 / cold;
  };
  add(
    new Reader(uid, ends, nodes, (v) => {
      const amps = Math.abs(v[nodes[0]]! - v[nodes[1]]!) * part.passes;
      if (memory[1] || Math.abs(amps - memory[3]!) < 1e-4 * rated) return;
      settle();
      memory[3] = amps;
      chip.alarm = Math.min(chip.alarm, socket.now() + SHORT);
    }),
  );
  chip.melted = () => (memory[1] ? { amps: memory[1], rated } : undefined);
  chip.mark = () => (memory[1] ? 'melted' : '');
  chip.react = settle;
  chip.ring = settle;
  chip.rest = () => {
    if (memory[1] || memory[3]! <= least) return false;
    memory[1] = memory[3]!;
    settle();
    return true;
  };
}
