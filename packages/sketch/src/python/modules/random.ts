import { got, type Steps } from '../later.ts';
import { float, int, register } from '../native.ts';
import { getItem, length } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { INDEX_ERROR, raise, VALUE_ERROR, type Value } from '../value.ts';

/** A small generator of 32 bits. It is not the one of MicroPython, so the numbers after `seed(5)` are others than on the board. */
class Dice {
  private state = 0;
  constructor(seed: number) {
    this.seed(seed);
  }
  seed(n: number): void {
    this.state = n >>> 0;
  }
  next(): number {
    this.state = (this.state + 0x9e3779b9) >>> 0;
    let x = this.state;
    x = Math.imul(x ^ (x >>> 16), 0x21f0aaad);
    x = Math.imul(x ^ (x >>> 15), 0x735a2d97);
    return (x ^ (x >>> 15)) >>> 0;
  }
  below(n: number): number {
    return Math.floor((this.next() / 2 ** 32) * n);
  }
}
/** Without a seed the numbers come from the noise of the chip. */
const dice = (m: Runner): Dice => m.keep(Dice, () => new Dice(Math.floor(m.world.chance() * 2 ** 32)));

register('random urandom', {
  'seed(n=None, /)': (m: Runner, n: Value) => dice(m).seed(n === null ? Math.floor(m.world.chance() * 2 ** 32) : int(n)),
  'getrandbits(n, /)': (m: Runner, n: Value) => {
    const bits = int(n);
    if (bits < 0 || bits > 32) raise(VALUE_ERROR, 'bits must be 32 or less');
    return bits ? dice(m).next() >>> (32 - bits) : 0;
  },
  'random()': (m: Runner) => m.float((dice(m).next() >>> 8) / 2 ** 24),
  'uniform(a, b, /)': (m: Runner, a: Value, b: Value) => m.float(float(a) + (float(b) - float(a)) * ((dice(m).next() >>> 8) / 2 ** 24)),
  'randint(a, b, /)': (m: Runner, a: Value, b: Value) => (int(a) > int(b) ? raise(VALUE_ERROR, '') : int(a) + dice(m).below(int(b) - int(a) + 1)),
  'randrange(start, stop=None, step=1, /)': (m: Runner, a: Value, b: Value, s: Value) => {
    const [from, to, step] = b === null ? [0, int(a), 1] : [int(a), int(b), int(s)];
    const n = step ? Math.ceil((to - from) / step) : 0;
    return n > 0 ? from + step * dice(m).below(n) : raise(VALUE_ERROR, '');
  },
  *'choice(sequence, /)'(m: Runner, v: Value): Steps {
    const n = length(m, v);
    if (!n) raise(INDEX_ERROR, '');
    return yield* got(getItem(m, v, dice(m).below(n)));
  },
});
