import type { Functions } from './library.ts';
import type { Machine } from './machine.ts';

/** What the compiler of these boards brings for bits, `__builtin_bswap16(color)`. The chips do each in a step or two.
 * bswap64 is missing: numbers are exact up to 53 bits here. */
const wide = (m: Machine): number => (m.world.chip.kind === 'avr' ? 16 : 32);
const count = (v: number): number => {
  let n = 0;
  for (let rest = v >>> 0; rest; rest &= rest - 1) n++;
  return n;
};
/** The place of the lowest bit that is set. There is none in 0, and then a real chip gives anything. */
const lowest = (m: Machine, v: number): number => (v ? 31 - Math.clz32(v & -v) : wide(m));

/** The same for long long, such as a mask of pins: the lower and the upper 32 bits. */
const halves = (v: number): [low: number, high: number] => [Number(BigInt.asUintN(32, BigInt(Math.trunc(v)))), Number(BigInt.asUintN(64, BigInt(Math.trunc(v))) >> 32n)];
const lowest64 = (m: Machine, v: number): number => {
  const [low, high] = halves(v);
  return low ? lowest(m, low) : high ? 32 + lowest(m, high) : 64;
};
const highest64 = (v: number): number => {
  const [low, high] = halves(v);
  return high ? Math.clz32(high) : 32 + Math.clz32(low);
};

export const bits: Functions = {
  'uint16_t __builtin_bswap16(uint16_t value)': (_m: Machine, v: number) => ((v & 255) << 8) | (v >> 8),
  'uint32_t __builtin_bswap32(uint32_t value)': (_m: Machine, v: number) => ((v << 24) | ((v & 0xff00) << 8) | ((v >>> 8) & 0xff00) | (v >>> 24)) >>> 0,
  'int __builtin_popcount(unsigned int value)': (_m: Machine, v: number) => count(v),
  'int __builtin_clz(unsigned int value)': (m: Machine, v: number) => Math.clz32(v) - 32 + wide(m),
  'int __builtin_ctz(unsigned int value)': lowest,
  'int __builtin_ffs(int value)': (m: Machine, v: number) => (v ? lowest(m, v) + 1 : 0),
  'int __builtin_popcountl(unsigned long value)': (_m: Machine, v: number) => count(v),
  'int __builtin_clzl(unsigned long value)': (_m: Machine, v: number) => Math.clz32(v),
  'int __builtin_ctzl(unsigned long value)': (_m: Machine, v: number) => (v ? 31 - Math.clz32(v & -v) : 32),
  'int __builtin_ffsl(long value)': (_m: Machine, v: number) => (v ? 32 - Math.clz32(v & -v) : 0),
  'int __builtin_popcountll(unsigned long long value)': (_m: Machine, v: number) => halves(v).reduce((n, half) => n + count(half), 0),
  'int __builtin_clzll(unsigned long long value)': (_m: Machine, v: number) => highest64(v),
  'int __builtin_ctzll(unsigned long long value)': lowest64,
  'int __builtin_ffsll(long long value)': (m: Machine, v: number) => (v ? lowest64(m, v) + 1 : 0),
  // What the program expects makes it faster on a real chip, and changes no value.
  'long __builtin_expect(long value, long guess)': (_m: Machine, v: number) => v,
};
