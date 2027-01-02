import { bytesInto, bytesOf } from '../libraries/radio-bytes.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { toConsole } from '../core.ts';
import type { Type } from '../types.ts';
import { refusing } from './errno.ts';

/** unistd.h: files and sockets are numbers for a program in C, and the same functions read, write and close both. */

/** Something behind such a number. What a function gives back goes to the program, which may wait for it. */
export interface Open {
  /** `into` puts the bytes where the program wants them. */
  read(m: Machine, count: number, into: (bytes: readonly number[]) => void): number;
  write(m: Machine, bytes: readonly number[]): number;
  close(m: Machine): number;
  seek?(m: Machine, offset: number, from: number): number;
  sync?(m: Machine): number;
}
const tables = new WeakMap<Machine, Map<number, Open>>();
export const openOf = (m: Machine): Map<number, Open> => {
  let t = tables.get(m);
  if (!t) tables.set(m, (t = new Map()));
  return t;
};
/** The first free number of these, for something new. Undefined: all are taken. */
export function take(m: Machine, from: number, most: number, what: Open): number | undefined {
  const all = openOf(m);
  for (let n = from; n < from + most; n++) if (!all.has(n)) return all.set(n, what), n;
  return undefined;
}

const close = (m: Machine, n: number): number => {
  const all = openOf(m);
  const what = all.get(n);
  if (!what) return n >= 0 && n < 3 ? 0 : refusing(m)('EBADF');
  all.delete(n);
  return what.close(m);
};
export const UNISTD: Library = {
  functions: {
    'int read(int which, any to, size_t count)': (m: Machine, n: number, to: Ref, t: Type, count: number) => openOf(m).get(n)?.read(m, count, (bytes) => bytesInto(m, to, t, bytes)) ?? refusing(m)('EBADF'),
    'int write(int which, any from, size_t count)': (m: Machine, n: number, from: unknown, t: Type, count: number) => {
      const bytes = bytesOf(m, from, t, count);
      if (n === 1 || n === 2) return toConsole(m, String.fromCharCode(...bytes)), count;
      return openOf(m).get(n)?.write(m, bytes) ?? refusing(m)('EBADF');
    },
    'int close(int which)': close,
    'int closesocket(int which)': close,
    'long lseek(int which, long offset, int from)': (m: Machine, n: number, offset: number, from: number) => openOf(m).get(n)?.seek?.(m, offset, from) ?? refusing(m)(openOf(m).has(n) ? 'ESPIPE' : 'EBADF'),
    'int fsync(int which)': (m: Machine, n: number) => openOf(m).get(n)?.sync?.(m) ?? (n >= 0 && n < 3 ? 0 : refusing(m)('EBADF')),
    'int usleep(unsigned int us)': (m: Machine, us: number) => ((m.wait = { until: m.time + us, late: 0 }), 0),
    'unsigned int sleep(unsigned int seconds)': (m: Machine, s: number) => ((m.wait = { until: m.time + s * 1e6, late: 0 }), 0),
  },
  constants: { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, STDIN_FILENO: 0, STDOUT_FILENO: 1, STDERR_FILENO: 2 },
  needs: ['errno.h'],
};
