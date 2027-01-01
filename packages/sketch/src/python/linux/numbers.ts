import { Op } from '../code.ts';
import { call, got, type Steps } from '../later.ts';
import { computer, float, int, kind, type Table } from '../native.ts';
import { binary, getItem, length, truncate } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { repr } from '../show.ts';
import * as V from '../value.ts';
import { Bytes, Class, Float, INDEX_ERROR, Instance, isInt, raise, small, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';

/** math, random and statistics with the 64 bits that numbers have on a Raspberry Pi. */

const domain = (): never => raise(VALUE_ERROR, 'math domain error');
const range = (): never => raise(V.OVERFLOW_ERROR, 'math range error');
const number = (v: Value): number => {
  v = V.bare(v);
  return v instanceof Float || isInt(v) ? float(v) : raise(TYPE_ERROR, `must be real number, not ${typeOf(v).name}`);
};
const big = (v: Value): bigint => ((x) => (isInt(x) ? BigInt(x as number | bigint | boolean) : raise(TYPE_ERROR, `'${typeOf(v).name}' object cannot be interpreted as an integer`)))(V.bare(v));
/** A function of one number. */
const one = (f: (x: number) => number) => (_: Runner, x: Value) => {
  const v = number(x);
  const r = f(v);
  if (Number.isNaN(r) && !Number.isNaN(v)) domain();
  if (!Number.isFinite(r) && Number.isFinite(v)) range();
  return new Float(r);
};
/** log(0) lies outside of what the function knows, it is not only too large. */
const above = (f: (x: number) => number) => one((x) => (x <= 0 ? NaN : f(x)));
const cut = (f: (x: number) => number, name: string) => function* (m: Runner, x: Value): Steps {
  const own = x instanceof Instance && x.native === undefined ? m.method(x, name) : undefined;
  if (own !== undefined) return yield* call(own);
  const v = V.bare(x);
  return isInt(v) ? (typeof v === 'boolean' ? Number(v) : v) : truncate(f(number(v)));
};
/** The gamma function after Lanczos. */
function gamma(x: number): number {
  if (Number.isInteger(x) && x <= 0) return NaN;
  if (Number.isInteger(x) && x < 24) {
    let r = 1;
    for (let i = 2; i < x; i++) r *= i;
    return r;
  }
  if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  const c = [676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7];
  const y = x - 1;
  const t = y + 7.5;
  return Math.sqrt(2 * Math.PI) * t ** (y + 0.5) * Math.exp(-t) * c.reduce((sum, k, i) => sum + k / (y + i + 1), 0.9999999999998099);
}
function erfc(x: number): number {
  const z = Math.abs(x);
  if (z < 2.5) {
    let [term, sum] = [z, z];
    for (let n = 1; n < 60; n++) {
      term *= (-z * z) / n;
      sum += term / (2 * n + 1);
    }
    return 1 - (Math.sign(x) * 2 * sum) / Math.sqrt(Math.PI);
  }
  let f = z;
  for (let n = 60; n > 0; n--) f = z + n / 2 / f;
  const r = Math.exp(-z * z) / (f * Math.sqrt(Math.PI));
  return x < 0 ? 2 - r : r;
}
const gcd = (a: bigint, b: bigint): bigint => {
  while (b) [a, b] = [b, a % b];
  return a < 0n ? -a : a;
};
const root = (n: bigint): bigint => {
  if (n < 0n) raise(VALUE_ERROR, 'isqrt() argument must be nonnegative');
  let r = BigInt(Math.floor(Math.sqrt(Number(n))));
  while (r * r > n) r--;
  while ((r + 1n) * (r + 1n) <= n) r++;
  return r;
};
/** Adds up without losing anything: it keeps a list of numbers that do not overlap. */
function exactly(list: readonly number[]): number {
  const parts: number[] = [];
  for (let x of list) {
    let n = 0;
    for (let y of parts) {
      if (Math.abs(x) < Math.abs(y)) [x, y] = [y, x];
      const hi = x + y;
      const lo = y - (hi - x);
      if (lo) parts[n++] = lo;
      x = hi;
    }
    parts.length = n;
    parts.push(x);
  }
  return parts.reduceRight((a, b) => a + b, 0);
}
const product = (from: bigint, count: bigint): bigint => {
  let r = 1n;
  for (let i = 0n; i < count; i++) r *= from - i;
  return r;
};
const MATH = (): Table => ({
  pi: new Float(Math.PI), e: new Float(Math.E), tau: new Float(2 * Math.PI), inf: new Float(Infinity), nan: new Float(NaN),
  'sqrt(x, /)': one(Math.sqrt), 'cbrt(x, /)': one(Math.cbrt), 'exp(x, /)': one(Math.exp), 'exp2(x, /)': one((x) => 2 ** x), 'expm1(x, /)': one(Math.expm1),
  'sin(x, /)': one(Math.sin), 'cos(x, /)': one(Math.cos), 'tan(x, /)': one(Math.tan), 'asin(x, /)': one(Math.asin), 'acos(x, /)': one(Math.acos), 'atan(x, /)': one(Math.atan),
  'sinh(x, /)': one(Math.sinh), 'cosh(x, /)': one(Math.cosh), 'tanh(x, /)': one(Math.tanh), 'asinh(x, /)': one(Math.asinh), 'acosh(x, /)': one(Math.acosh), 'atanh(x, /)': one((x) => (Math.abs(x) >= 1 ? NaN : Math.atanh(x))),
  'fabs(x, /)': one(Math.abs), 'radians(x, /)': one((x) => x * (Math.PI / 180)), 'degrees(x, /)': one((x) => x * (180 / Math.PI)),
  'log2(x, /)': above(Math.log2), 'log10(x, /)': above(Math.log10), 'log1p(x, /)': one((x) => (x <= -1 ? NaN : Math.log1p(x))),
  'erf(x, /)': one((x) => 1 - erfc(x)), 'erfc(x, /)': one(erfc), 'gamma(x, /)': one(gamma), 'lgamma(x, /)': one((x) => Math.log(Math.abs(gamma(x)))),
  'atan2(y, x, /)': (_: Runner, y: Value, x: Value) => new Float(Math.atan2(number(y), number(x))),
  'pow(x, y, /)': (_: Runner, x: Value, y: Value) => {
    const [a, b] = [number(x), number(y)];
    const r = a === 1 ? 1 : a ** b;
    if (Number.isNaN(r) && !Number.isNaN(a) && !Number.isNaN(b)) domain();
    if (!Number.isFinite(r) && Number.isFinite(a) && Number.isFinite(b)) return a === 0 ? domain() : range();
    return new Float(r);
  },
  'log(x, base=None, /)': (_: Runner, x: Value, base: Value) => {
    const [v, b] = [number(x), base === null ? Math.E : number(base)];
    if (v <= 0 || b <= 0) domain();
    if (b === 1) raise(V.ZERO_DIVISION_ERROR, 'division by zero');
    return new Float(base === null ? Math.log(v) : Math.log(v) / Math.log(b));
  },
  'fmod(x, y, /)': (_: Runner, x: Value, y: Value) => (number(y) === 0 ? domain() : new Float(number(x) % number(y))),
  'remainder(x, y, /)': (_: Runner, x: Value, y: Value) => {
    const [a, b] = [number(x), number(y)];
    if (b === 0) domain();
    const q = a / b;
    const n = Math.abs(q % 1) === 0.5 ? 2 * Math.round(q / 2) : Math.round(q);
    return new Float(a - n * b);
  },
  'copysign(x, y, /)': (_: Runner, x: Value, y: Value) => new Float(Math.abs(number(x)) * (number(y) < 0 || Object.is(number(y), -0) ? -1 : 1)),
  'ceil(x, /)': cut(Math.ceil, '__ceil__'), 'floor(x, /)': cut(Math.floor, '__floor__'), 'trunc(x, /)': cut(Math.trunc, '__trunc__'),
  'isfinite(x, /)': (_: Runner, x: Value) => Number.isFinite(number(x)), 'isinf(x, /)': (_: Runner, x: Value) => Math.abs(number(x)) === Infinity, 'isnan(x, /)': (_: Runner, x: Value) => Number.isNaN(number(x)),
  'modf(x, /)': (_: Runner, x: Value) => new Tuple([new Float(number(x) - Math.trunc(number(x))), new Float(Math.trunc(number(x)))]),
  'frexp(x, /)': (_: Runner, x: Value) => {
    const v = number(x);
    const e = v === 0 || !Number.isFinite(v) ? 0 : Math.floor(Math.log2(Math.abs(v))) + 1;
    return new Tuple([new Float(v / 2 ** e), e]);
  },
  'ldexp(x, i, /)': (_: Runner, x: Value, e: Value) => ((r) => (Number.isFinite(r) ? new Float(r) : range()))(number(x) * 2 ** int(e)),
  'isclose(a, b, *, rel_tol=1e-9, abs_tol=0.0)': (_: Runner, a: Value, b: Value, rel: Value, abs: Value) => {
    const [x, y] = [number(a), number(b)];
    return x === y || Math.abs(x - y) <= Math.max(number(rel) * Math.max(Math.abs(x), Math.abs(y)), number(abs));
  },
  'factorial(n, /)': (m: Runner, n: Value) => {
    const v = big(n);
    if (v < 0n) raise(VALUE_ERROR, 'factorial() not defined for negative values');
    m.took(Number(v));
    return small(product(v, v));
  },
  'gcd(*integers)': (_: Runner, list: Value[]) => small(list.map(big).reduce(gcd, 0n)),
  'lcm(*integers)': (_: Runner, list: Value[]) => small(list.map(big).reduce((a, b) => (a && b ? ((r) => (r < 0n ? -r : r))((a / gcd(a, b)) * b) : 0n), 1n)),
  'isqrt(n, /)': (_: Runner, n: Value) => small(root(big(n))),
  'comb(n, k, /)': (_: Runner, n: Value, k: Value) => ((a, b) => (b > a ? 0 : small(product(a, b) / product(b, b))))(big(n), big(k)),
  'perm(n, k=None, /)': (_: Runner, n: Value, k: Value) => ((a, b) => (b > a ? 0 : small(product(a, b))))(big(n), k === null ? big(n) : big(k)),
  'hypot(*coordinates)': (_: Runner, list: Value[]) => new Float(Math.hypot(...list.map(number))),
  'dist(p, q, /)': (m: Runner, p: Value, q: Value) => {
    const [a, b] = [m.items(p)!.map(number), m.items(q)!.map(number)];
    if (a.length !== b.length) raise(VALUE_ERROR, 'both points must have the same number of dimensions');
    return new Float(Math.hypot(...a.map((v, i) => v - b[i]!)));
  },
  'fsum(seq, /)': (m: Runner, v: Value) => m.all(v, (list) => new Float(exactly(list.map(number)))),
  *'prod(iterable, /, *, start=1)'(m: Runner, v: Value, start: Value): Steps {
    let r = start;
    for (const x of (yield* call(V.LIST, v)) as Value[]) r = yield* got(binary(m, Op.MUL, false, r, x));
    return r;
  },
  'nextafter(x, y, /)': (_: Runner, x: Value, y: Value) => ((a, b) => new Float(a === b ? b : next(a, a < b)))(number(x), number(y)),
  'ulp(x, /)': (_: Runner, x: Value) => ((a) => new Float(next(a, true) - a))(Math.abs(number(x))),
});
function next(a: number, up: boolean): number {
  if (a === 0) return up ? Number.MIN_VALUE : -Number.MIN_VALUE;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, a);
  view.setBigInt64(0, view.getBigInt64(0) + (up === a > 0 ? 1n : -1n));
  return view.getFloat64(0);
}
computer('math', MATH);

// ---- random

/**
 * The Mersenne Twister of Matsumoto and Nishimura (MT19937), which Python uses as well. So after `seed(5)` the same numbers come
 * as on a real Raspberry Pi.
 */
class Dice extends Instance {
  private readonly state = new Uint32Array(624);
  private at = 624;
  /** `gauss` makes two numbers at a time. */
  spare: number | undefined;
  /** For a seed of any size, in pieces of 32 bits. */
  start(key: readonly number[]): void {
    const s = this.state;
    s[0] = 19650218;
    for (let i = 1; i < 624; i++) s[i] = Math.imul(1812433253, s[i - 1]! ^ (s[i - 1]! >>> 30)) + i;
    let [i, j] = [1, 0];
    const on = () => {
      if (++i >= 624) {
        s[0] = s[623]!;
        i = 1;
      }
    };
    for (let k = Math.max(624, key.length); k > 0; k--) {
      s[i] = (s[i]! ^ Math.imul(s[i - 1]! ^ (s[i - 1]! >>> 30), 1664525)) + key[j]! + j;
      on();
      if (++j >= key.length) j = 0;
    }
    for (let k = 623; k > 0; k--) {
      s[i] = (s[i]! ^ Math.imul(s[i - 1]! ^ (s[i - 1]! >>> 30), 1566083941)) - i;
      on();
    }
    s[0] = 0x80000000;
    this.at = 624;
    this.spare = undefined;
  }
  bits32(): number {
    const s = this.state;
    if (this.at >= 624) {
      for (let i = 0; i < 624; i++) {
        const y = (s[i]! & 0x80000000) | (s[(i + 1) % 624]! & 0x7fffffff);
        s[i] = s[(i + 397) % 624]! ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
      }
      this.at = 0;
    }
    let y = s[this.at++]!;
    y ^= y >>> 11;
    y ^= (y << 7) & 0x9d2c5680;
    y ^= (y << 15) & 0xefc60000;
    return (y ^ (y >>> 18)) >>> 0;
  }
  /** 53 bits between 0 and 1. */
  random(): number {
    const [a, b] = [this.bits32() >>> 5, this.bits32() >>> 6];
    return (a * 67108864 + b) / 9007199254740992;
  }
  bits(n: number): bigint {
    let r = 0n;
    for (let done = 0; done < n; done += 32) r |= BigInt(n - done < 32 ? this.bits32() >>> (32 - (n - done)) : this.bits32()) << BigInt(done);
    return r;
  }
  below(n: bigint): bigint {
    const length = n.toString(2).length;
    for (;;) {
      const r = this.bits(length);
      if (r < n) return r;
    }
  }
  index(n: number): number {
    return Number(this.below(BigInt(n)));
  }
  get(): unknown {
    return { state: this.state.slice(), at: this.at };
  }
  put(o: { state: Uint32Array; at: number }): void {
    this.state.set(o.state);
    this.at = o.at;
  }
}
class Kept extends Instance {
  readonly inside: unknown;
  constructor(inside: unknown) {
    super(new Class('state', [V.OBJECT]));
    this.inside = inside;
  }
}
function seed(m: Runner, d: Dice, v: Value): void {
  v = V.bare(v);
  let n: bigint;
  if (v === null || v === undefined) n = BigInt(Math.floor(m.world.chance() * 2 ** 52));
  else if (isInt(v)) n = ((x) => (x < 0n ? -x : x))(BigInt(v as number));
  // Python takes the SHA-512 of a text here. The numbers after a text as seed are others than on a real board.
  else if (typeof v === 'string' || v instanceof Bytes || v instanceof Float) n = [...repr(v)].reduce((a, c) => (a * 1099511628211n + BigInt(c.codePointAt(0)!)) & 0xffffffffffffffffn, 14695981039346656037n);
  else raise(TYPE_ERROR, 'The only supported seed types are: None,\nint, float, str, bytes, and bytearray.');
  const key: number[] = [];
  for (; n! > 0n; n! >>= 32n) key.push(Number(n! & 0xffffffffn));
  d.start(key.length ? key : [0]);
}
const range3 = (d: Dice, a: Value, b: Value, step: Value): Value => {
  const [from, to, by] = b === null ? [0n, big(a), 1n] : [big(a), big(b), big(step)];
  if (!by) raise(VALUE_ERROR, 'zero step for randrange()');
  const n = by > 0n ? (to - from + by - 1n) / by : (to - from + by + 1n) / by;
  if (n <= 0n) raise(VALUE_ERROR, b === null ? 'empty range for randrange()' : `empty range in randrange(${from}, ${to}${by === 1n ? '' : `, ${by}`})`);
  return small(from + by * d.below(n));
};
const methods: Record<string, unknown> = {
  'seed(a=None, version=2)': seed,
  'getrandbits(k, /)': (_: Runner, d: Dice, n: Value) => (int(n) < 0 ? raise(VALUE_ERROR, 'number of bits must be non-negative') : small(d.bits(int(n)))),
  'randbytes(n)': (_: Runner, d: Dice, n: Value) => {
    let r = d.bits(int(n) * 8);
    return new Bytes(Uint8Array.from({ length: int(n) }, () => ((b) => ((r >>= 8n), b))(Number(r & 255n))));
  },
  'random()': (_: Runner, d: Dice) => new Float(d.random()),
  'uniform(a, b)': (_: Runner, d: Dice, a: Value, b: Value) => new Float(number(a) + (number(b) - number(a)) * d.random()),
  'randint(a, b)': (_: Runner, d: Dice, a: Value, b: Value) => {
    const [from, to] = [big(a), big(b)];
    return to < from ? raise(VALUE_ERROR, `empty range in randrange(${from}, ${to + 1n})`) : small(from + d.below(to - from + 1n));
  },
  'randrange(start, stop=None, step=1)': (_: Runner, d: Dice, a: Value, b: Value, s: Value) => range3(d, a, b, s),
  *'choice(seq)'(m: Runner, d: Dice, v: Value): Steps {
    const n = length(m, v);
    if (!n) raise(INDEX_ERROR, 'Cannot choose from an empty sequence');
    return yield* got(getItem(m, v, d.index(n)));
  },
  *'choices(population, weights=None, *, cum_weights=None, k=1)'(m: Runner, d: Dice, v: Value, weights: Value, sums: Value, k: Value): Steps {
    const list = (yield* call(V.LIST, v)) as Value[];
    if (!list.length) raise(INDEX_ERROR, 'list index out of range');
    if (weights === null && sums === null) return Array.from({ length: int(k) }, () => list[Math.floor(d.random() * list.length)]);
    let sum = 0;
    const up = sums === null ? m.items(weights)!.map((w) => (sum += number(w))) : m.items(sums)!.map(number);
    if (up.length !== list.length) raise(VALUE_ERROR, 'The number of weights does not match the population');
    const total = up.at(-1)!;
    if (total <= 0) raise(VALUE_ERROR, 'Total of weights must be greater than zero');
    return Array.from({ length: int(k) }, () => ((r) => list[Math.min(up.findIndex((u) => r < u), list.length - 1)])(d.random() * total));
  },
  'shuffle(x)': (_: Runner, d: Dice, v: Value) => {
    const list = V.bare(v);
    if (!Array.isArray(list)) raise(TYPE_ERROR, `'${typeOf(v).name}' object does not support item assignment`);
    const items = list as Value[];
    for (let i = items.length - 1; i > 0; i--) {
      const j = d.index(i + 1);
      [items[i], items[j]] = [items[j], items[i]];
    }
  },
  *'sample(population, k, *, counts=None)'(_: Runner, d: Dice, v: Value, k: Value): Steps {
    if (v instanceof V.PySet || v instanceof V.Dict) raise(TYPE_ERROR, 'Population must be a sequence.  For dicts or sets, use sorted(d).');
    const list = [...((yield* call(V.LIST, v)) as Value[])];
    const n = list.length;
    const count = int(k);
    if (count < 0 || count > n) raise(VALUE_ERROR, 'Sample larger than population or is negative');
    // Few out of many are drawn with a set of those that had their turn, else from a list that gets shorter.
    const large = 21 + (count > 5 ? 4 ** Math.ceil(Math.log(count * 3) / Math.log(4)) : 0);
    if (n > large) {
      const seen = new Set<number>();
      return Array.from({ length: count }, () => {
        let j = d.index(n);
        while (seen.has(j)) j = d.index(n);
        seen.add(j);
        return list[j];
      });
    }
    return Array.from({ length: count }, (_x, i) => {
      const j = d.index(n - i);
      const out = list[j];
      list[j] = list[n - i - 1];
      return out;
    });
  },
  'triangular(low=0.0, high=1.0, mode=None)': (_: Runner, d: Dice, low: Value, high: Value, mode: Value) => {
    let [a, b, u] = [number(low), number(high), d.random()];
    let c = mode === null ? 0.5 : a === b ? 0 : (number(mode) - a) / (b - a);
    if (u > c) [u, c, a, b] = [1 - u, 1 - c, b, a];
    return new Float(a + (b - a) * Math.sqrt(u * c));
  },
  'gauss(mu=0.0, sigma=1.0)': (_: Runner, d: Dice, mu: Value, sigma: Value) => {
    let z = d.spare;
    d.spare = undefined;
    if (z === undefined) {
      const x = d.random() * 2 * Math.PI;
      const g = Math.sqrt(-2 * Math.log(1 - d.random()));
      z = Math.cos(x) * g;
      d.spare = Math.sin(x) * g;
    }
    return new Float(number(mu) + z * number(sigma));
  },
  'normalvariate(mu=0.0, sigma=1.0)': (_: Runner, d: Dice, mu: Value, sigma: Value) => {
    // Kinderman and Monahan: two numbers whose quotient is taken when it fits.
    const c = (4 * Math.exp(-0.5)) / Math.sqrt(2);
    for (;;) {
      const u = d.random();
      const v = 1 - d.random();
      const z = (c * (u - 0.5)) / v;
      if ((z * z) / 4 <= -Math.log(v)) return new Float(number(mu) + z * number(sigma));
    }
  },
  'expovariate(lambd=1.0)': (_: Runner, d: Dice, rate: Value) => new Float(-Math.log(1 - d.random()) / number(rate)),
  'getstate()': (_: Runner, d: Dice) => new Kept(d.get()),
  'setstate(state)': (_: Runner, d: Dice, state: Value) => (state instanceof Kept ? d.put(state.inside as never) : raise(TYPE_ERROR, 'state vector must be a tuple')),
};
const RANDOM = kind('Random(x=None)', (m: Runner, cls: Class, v: Value) => {
  const d = new Dice(cls);
  seed(m, d, v);
  return d;
}, { __module__: 'random', ...methods });
computer('random secrets', () => {
  const own = (m: Runner): Dice => m.keep(Dice, () => ((d) => (seed(m, d, null), d))(new Dice(RANDOM)));
  const out: Table = { Random: RANDOM, SystemRandom: RANDOM, 'randbelow(n)': (m: Runner, n: Value) => small(own(m).below(big(n))), 'token_hex(nbytes=32)': (m: Runner, n: Value) => own(m).bits(int(n) * 8).toString(16).padStart(int(n) * 2, '0') };
  for (const [name, f] of Object.entries(methods)) {
    // The same functions without an object: they share one that belongs to the module.
    const work = f as (m: Runner, d: Dice, ...values: Value[]) => unknown;
    out[name] = /function\*|^\*/.test(work.toString()) ? function* (m: Runner, ...values: Value[]): Steps {
      return yield* work(m, own(m), ...values) as Steps;
    } : (m: Runner, ...values: Value[]) => work(m, own(m), ...values);
  }
  return out;
});

computer('statistics', {}, `
from math import sqrt, fsum
class StatisticsError(ValueError):
    pass
def _data(data, least, what):
    data = list(data)
    if len(data) < least:
        raise StatisticsError(what)
    return data
def _total(data):
    return sum(data) if all(isinstance(x, int) for x in data) else fsum(data)
def _same(total, n):
    return total // n if isinstance(total, int) and total % n == 0 else total / n
def mean(data):
    data = _data(data, 1, 'mean requires at least one data point')
    return _same(_total(data), len(data))
def fmean(data, weights=None):
    data = _data(data, 1, 'fmean requires at least one data point')
    if weights is None:
        return fsum(data) / len(data)
    weights = list(weights)
    return fsum(x * w for x, w in zip(data, weights)) / fsum(weights)
def geometric_mean(data):
    from math import exp, log
    return exp(fmean([log(x) for x in data]))
def harmonic_mean(data, weights=None):
    data = _data(data, 1, 'harmonic_mean requires at least one data point')
    return len(data) / fsum(1 / x for x in data)
def median(data):
    data = sorted(_data(data, 1, 'no median for empty data'))
    n = len(data)
    return data[n // 2] if n % 2 else (data[n // 2 - 1] + data[n // 2]) / 2
def median_low(data):
    data = sorted(_data(data, 1, 'no median for empty data'))
    return data[(len(data) - 1) // 2]
def median_high(data):
    data = sorted(_data(data, 1, 'no median for empty data'))
    return data[len(data) // 2]
def multimode(data):
    seen = {}
    for x in data:
        seen[x] = seen.get(x, 0) + 1
    most = max(seen.values(), default=0)
    return [x for x in seen if seen[x] == most]
def mode(data):
    data = multimode(data)
    if not data:
        raise StatisticsError('no mode for empty data')
    return data[0]
def _spread(data, middle):
    if middle is None:
        middle = _total(data) / len(data)
    return fsum((x - middle) ** 2 for x in data)
def _exact(data, middle, n):
    if middle is None and all(isinstance(x, int) for x in data):
        k, total = len(data), sum(data)
        return _same(k * sum(x * x for x in data) - total * total, k * n)
    return _spread(data, middle) / n
def variance(data, xbar=None):
    data = _data(data, 2, 'variance requires at least two data points')
    return _exact(data, xbar, len(data) - 1)
def pvariance(data, mu=None):
    data = _data(data, 1, 'pvariance requires at least one data point')
    return _exact(data, mu, len(data))
def stdev(data, xbar=None):
    data = _data(data, 2, 'stdev requires at least two data points')
    return sqrt(_exact(data, xbar, len(data) - 1))
def pstdev(data, mu=None):
    data = _data(data, 1, 'pstdev requires at least one data point')
    return sqrt(_exact(data, mu, len(data)))
def quantiles(data, *, n=4, method='exclusive'):
    data = sorted(_data(data, 2, 'must have at least two data points'))
    size = len(data)
    out = []
    for i in range(1, n):
        if method == 'inclusive':
            j, rest = divmod(i * (size - 1), n)
            out.append((data[j] * (n - rest) + data[min(j + 1, size - 1)] * rest) / n)
        else:
            j = min(max(i * (size + 1) // n, 1), size - 1)
            rest = i * (size + 1) - j * n
            out.append((data[j - 1] * (n - rest) + data[j] * rest) / n)
    return out
def correlation(x, y, /):
    x, y = list(x), list(y)
    a, b = fsum(x) / len(x), fsum(y) / len(y)
    return fsum((p - a) * (q - b) for p, q in zip(x, y)) / sqrt(_spread(x, a) * _spread(y, b))
def linear_regression(x, y, /, *, proportional=False):
    from collections import namedtuple
    x, y = list(x), list(y)
    a, b = fsum(x) / len(x), fsum(y) / len(y)
    slope = fsum((p - a) * (q - b) for p, q in zip(x, y)) / _spread(x, a)
    return namedtuple('LinearRegression', 'slope intercept')(slope, b - slope * a)
`);
