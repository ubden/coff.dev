import { float, int, register, type Table } from '../native.ts';
import { truncate } from '../operate.ts';
import type { Runner } from '../runner.ts';
import { Float, raise, Tuple, VALUE_ERROR, ZERO_DIVISION_ERROR, type Value } from '../value.ts';

const domain = (): never => raise(VALUE_ERROR, 'math domain error');
/** A function of one number. Its result has to be a number again, or the board complains. */
const one = (f: (x: number) => number, us = 12) => (m: Runner, x: Value) => {
  const v = Math.fround(float(x));
  const r = f(v);
  m.took(us);
  if (Number.isNaN(r) && !Number.isNaN(v)) domain();
  if (!Number.isFinite(r) && Number.isFinite(v)) domain();
  return m.float(r);
};
const whole = (f: (x: number) => number) => (_: Runner, x: Value) => (typeof x === 'number' ? x : truncate(f(float(x))));

/** The gamma function after Lanczos. */
function gamma(x: number): number {
  if (Number.isInteger(x) && x <= 0) return NaN;
  if (x < 0.5) return Math.PI / (Math.sin(Math.PI * x) * gamma(1 - x));
  const c = [676.5203681218851, -1259.1392167224028, 771.3234287776531, -176.6150291621406, 12.507343278686905, -0.13857109526572012, 9.984369578019572e-6, 1.5056327351493116e-7];
  const y = x - 1;
  const t = y + 7.5;
  return Math.sqrt(2 * Math.PI) * t ** (y + 0.5) * Math.exp(-t) * c.reduce((sum, k, i) => sum + k / (y + i + 1), 0.9999999999998099);
}
/** The error function as a row of terms, and for large numbers the fraction that comes to rest sooner. */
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

const table: Table = {
  pi: new Float(Math.PI),
  e: new Float(Math.E),
  tau: new Float(2 * Math.PI),
  inf: new Float(Infinity),
  nan: new Float(NaN),
  'sqrt(x, /)': one(Math.sqrt, 8),
  'exp(x, /)': one(Math.exp),
  'sin(x, /)': one(Math.sin),
  'cos(x, /)': one(Math.cos),
  'tan(x, /)': one(Math.tan),
  'asin(x, /)': one(Math.asin),
  'acos(x, /)': one(Math.acos),
  'atan(x, /)': one(Math.atan),
  'fabs(x, /)': one(Math.abs, 2),
  'radians(x, /)': one((x) => (x * Math.PI) / 180, 2),
  'degrees(x, /)': one((x) => (x * 180) / Math.PI, 2),
  'atan2(y, x, /)': (m: Runner, y: Value, x: Value) => m.float(Math.atan2(float(y), float(x))),
  'pow(x, y, /)': (m: Runner, x: Value, y: Value) => {
    const r = float(x) ** float(y);
    return Number.isNaN(r) || (!Number.isFinite(r) && Number.isFinite(float(x))) ? domain() : m.float(r);
  },
  'log(x, base=None, /)': (m: Runner, x: Value, base: Value) => {
    const v = float(x);
    if (v <= 0) domain();
    m.took(12);
    if (base === null) return m.float(Math.log(v));
    const b = float(base);
    if (b <= 0) domain();
    if (b === 1) raise(ZERO_DIVISION_ERROR, 'divide by zero');
    return m.float(Math.log(v) / Math.log(b));
  },
  'fmod(x, y, /)': (m: Runner, x: Value, y: Value) => (float(y) === 0 ? domain() : m.float(float(x) % float(y))),
  'copysign(x, y, /)': (m: Runner, x: Value, y: Value) => m.float(Math.abs(float(x)) * (float(y) < 0 || Object.is(float(y), -0) ? -1 : 1)),
  'ceil(x, /)': whole(Math.ceil),
  'floor(x, /)': whole(Math.floor),
  'trunc(x, /)': whole(Math.trunc),
  'isfinite(x, /)': (_: Runner, x: Value) => Number.isFinite(float(x)),
  'isinf(x, /)': (_: Runner, x: Value) => Math.abs(float(x)) === Infinity,
  'isnan(x, /)': (_: Runner, x: Value) => Number.isNaN(float(x)),
  'modf(x, /)': (_: Runner, x: Value) => new Tuple([new Float(float(x) - Math.trunc(float(x))), new Float(Math.trunc(float(x)))]),
  'frexp(x, /)': (_: Runner, x: Value) => {
    const v = float(x);
    const e = v === 0 || !Number.isFinite(v) ? 0 : Math.floor(Math.log2(Math.abs(v))) + 1;
    return new Tuple([new Float(v / 2 ** e), e]);
  },
  'ldexp(x, exp, /)': (m: Runner, x: Value, e: Value) => m.float(float(x) * 2 ** int(e)),
  // The ones below are too large for the ESP8266.
  'expm1(x, /)': one(Math.expm1),
  'log2(x, /)': one((x) => (x <= 0 ? NaN : Math.log2(x))),
  'log10(x, /)': one((x) => (x <= 0 ? NaN : Math.log10(x))),
  'sinh(x, /)': one(Math.sinh),
  'cosh(x, /)': one(Math.cosh),
  'tanh(x, /)': one(Math.tanh),
  'asinh(x, /)': one(Math.asinh),
  'acosh(x, /)': one(Math.acosh),
  'atanh(x, /)': one(Math.atanh),
  'erf(x, /)': one((x) => 1 - erfc(x)),
  'erfc(x, /)': one(erfc),
  'gamma(x, /)': one(gamma),
  'lgamma(x, /)': one((x) => Math.log(Math.abs(gamma(x)))),
  'isclose(a, b, *, rel_tol=1e-9, abs_tol=0.0)': (_: Runner, a: Value, b: Value, rel: Value, abs: Value) => {
    const [x, y] = [float(a), float(b)];
    return x === y || Math.abs(x - y) <= Math.max(float(rel) * Math.max(Math.abs(x), Math.abs(y)), float(abs));
  },
  'factorial(n, /)': (m: Runner, n: Value) => {
    if (int(n) < 0) raise(VALUE_ERROR, 'negative factorial');
    let r = 1n;
    for (let i = 2; i <= int(n); i++) r *= BigInt(i);
    m.took(int(n) * 2);
    m.take(r.toString(16).length / 2);
    return r <= 9007199254740991n ? Number(r) : r;
  },
};
register('math', table);
