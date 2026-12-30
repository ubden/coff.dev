import { float, int, register } from '../native.ts';
import type { Runner } from '../runner.ts';
import { raise, Tuple, TYPE_ERROR, type Value } from '../value.ts';

/** Ticks start again from zero after 2 to the 30th. Programs have to use `ticks_diff`. */
const PERIOD = 2 ** 30;
/** Seconds between the start of the year 1970 and that of 2000. */
const Y2K = 946_684_800;

const ticks = (each: number) => (m: Runner) => Math.floor(m.time / each) % PERIOD;
/** Seconds since 1970 when the clock of the board shows zero. */
const epoch = (m: Runner): number => (m.world.chip.family === 'rp2040' ? 0 : Y2K);
export const now = (m: Runner): number => m.clock + m.time / 1e6;

/** Year, month, day, hour, minute, second, day of the week from Monday = 0, day of the year from 1. */
export function calendar(m: Runner, seconds: number): Tuple {
  const d = new Date((Math.floor(seconds) + epoch(m)) * 1000);
  const year = d.getUTCFullYear();
  return new Tuple([year, d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), (d.getUTCDay() + 6) % 7, Math.floor((d.getTime() - Date.UTC(year, 0, 1)) / 86_400_000) + 1]);
}
const local = (m: Runner, v: Value) => calendar(m, v === null ? now(m) : float(v));

register('time utime', {
  'sleep(seconds, /)': (m: Runner, s: Value) => m.sleep(float(s) * 1e6),
  'sleep_ms(ms, /)': (m: Runner, ms: Value) => m.sleep(int(ms) * 1000),
  'sleep_us(us, /)': (m: Runner, us: Value) => m.sleep(int(us)),
  'ticks_ms()': ticks(1000),
  'ticks_us()': ticks(1),
  'ticks_cpu()': ticks(1),
  'ticks_add(ticks, delta, /)': (_: Runner, t: Value, d: Value) => (((int(t) + int(d)) % PERIOD) + PERIOD) % PERIOD,
  'ticks_diff(ticks1, ticks2, /)': (_: Runner, a: Value, b: Value) => ((((int(a) - int(b) + PERIOD / 2) % PERIOD) + PERIOD) % PERIOD) - PERIOD / 2,
  'time()': (m: Runner) => Math.floor(now(m)),
  'time_ns()': (m: Runner) => Math.floor(m.clock * 1e9 + m.time * 1000),
  'localtime(seconds=None, /)': local,
  'gmtime(seconds=None, /)': local,
  'mktime(date, /)': (m: Runner, t: Value) => {
    const items = m.items(t);
    if (!items || items.length < 8) raise(TYPE_ERROR, 'mktime needs a tuple of length 8 or 9');
    const [y, mo, d, h, mi, s] = items!.map((v) => int(v)) as [number, number, number, number, number, number];
    return Date.UTC(y, mo - 1, d, h, mi, s) / 1000 - epoch(m);
  },
});
