import { chars } from '../libraries/net-base.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { crew } from '../tasks.ts';

/** errno.h: why the last function for files or sockets said no. The numbers and the words are those of newlib, the C library of the chip. */

const ALL = {
  EPERM: [1, 'Not owner'],
  ENOENT: [2, 'No such file or directory'],
  EINTR: [4, 'Interrupted system call'],
  EIO: [5, 'I/O error'],
  EBADF: [9, 'Bad file number'],
  EAGAIN: [11, 'No more processes'],
  ENOMEM: [12, 'Not enough space'],
  EACCES: [13, 'Permission denied'],
  EBUSY: [16, 'Device or resource busy'],
  EEXIST: [17, 'File exists'],
  EXDEV: [18, 'Cross-device link'],
  ENODEV: [19, 'No such device'],
  ENOTDIR: [20, 'Not a directory'],
  EISDIR: [21, 'Is a directory'],
  EINVAL: [22, 'Invalid argument'],
  ENFILE: [23, 'Too many open files in system'],
  EMFILE: [24, 'File descriptor value too large'],
  EFBIG: [27, 'File too large'],
  ENOSPC: [28, 'No space left on device'],
  ESPIPE: [29, 'Illegal seek'],
  EROFS: [30, 'Read-only file system'],
  EPIPE: [32, 'Broken pipe'],
  EDOM: [33, 'Mathematics argument out of domain of function'],
  ERANGE: [34, 'Result too large'],
  ENOSYS: [88, 'Function not implemented'],
  ENOTEMPTY: [90, 'Directory not empty'],
  ENAMETOOLONG: [91, 'File or path name too long'],
  EOPNOTSUPP: [95, 'Operation not supported on socket'],
  EPFNOSUPPORT: [96, 'Protocol family not supported'],
  ECONNRESET: [104, 'Connection reset by peer'],
  ENOBUFS: [105, 'No buffer space available'],
  EAFNOSUPPORT: [106, 'Address family not supported by protocol family'],
  EPROTOTYPE: [107, 'Protocol wrong type for socket'],
  ENOTSOCK: [108, 'Socket operation on non-socket'],
  ENOPROTOOPT: [109, 'Protocol not available'],
  ESHUTDOWN: [110, "Can't send after socket shutdown"],
  ECONNREFUSED: [111, 'Connection refused'],
  EADDRINUSE: [112, 'Address already in use'],
  ECONNABORTED: [113, 'Software caused connection abort'],
  ENETUNREACH: [114, 'Network is unreachable'],
  ENETDOWN: [115, 'Network interface is not configured'],
  ETIMEDOUT: [116, 'Connection timed out'],
  EHOSTDOWN: [117, 'Host is down'],
  EHOSTUNREACH: [118, 'Host is unreachable'],
  EINPROGRESS: [119, 'Connection already in progress'],
  EALREADY: [120, 'Socket already connected'],
  EDESTADDRREQ: [121, 'Destination address required'],
  EMSGSIZE: [122, 'Message too long'],
  EPROTONOSUPPORT: [123, 'Unknown protocol'],
  EADDRNOTAVAIL: [125, 'Address not available'],
  EISCONN: [127, 'Socket is already connected'],
  ENOTCONN: [128, 'Socket is not connected'],
  ENOTSUP: [134, 'Not supported'],
  EWOULDBLOCK: [11, 'No more processes'],
} as const satisfies Record<string, readonly [number, string]>;
export type Why = keyof typeof ALL;
export const whyNumber = (why: Why): number => ALL[why][0];
export const whyWords = (n: number): string => (n ? (Object.values(ALL).find(([x]) => x === n)?.[1] ?? '') : 'Success');

/** Each task has its own. */
const cells = new WeakMap<object, number[]>();
const cellOf = (m: Machine): number[] => {
  const task = (crew(m).now as object | undefined) ?? m;
  let c = cells.get(task);
  if (!c) cells.set(task, (c = [0]));
  return c;
};
/** How a function says no to the task that calls it: -1, and the reason in errno. */
export function refusing(m: Machine): (why: Why | number) => number {
  const cell = cellOf(m);
  return (why) => ((cell[0] = typeof why === 'number' ? why : whyNumber(why)), -1);
}

/** The reason that the task got last. */
export const whyNow = (m: Machine): number => cellOf(m)[0]!;

/** What strerror() gives lies in one place for all. */
const words = new WeakMap<Machine, Ref>();
export const ERRNO: Library = {
  // `errno` is a macro: what this address points at.
  functions: {
    'int* __errno()': (m: Machine) => new Ref(cellOf(m), 0),
    'char* strerror(int number)': (m: Machine, n: number) => {
      const text = chars(whyWords(n));
      words.set(m, text);
      return text;
    },
  },
  constants: Object.fromEntries(Object.entries(ALL).map(([name, [n]]) => [name, n])),
};
