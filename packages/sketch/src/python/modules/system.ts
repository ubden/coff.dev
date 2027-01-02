import { Disk } from '../disk.ts';
import { call, wait, type Steps } from '../later.ts';
import { float, int, kind, register, text, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { ERRNO, errnos } from '../show.ts';
import { Bytes, Class, Dict, Exc, Instance, OS_ERROR, raise, RUNTIME_ERROR, SYSTEM_EXIT, Tuple, TYPE_ERROR, type Value } from '../value.ts';
import { MOUNTING } from './cards.ts';
import { tuples } from './collections.ts';
import { STREAM } from './files.ts';
import { WIFI_PIN } from './pins.ts';

/** Modules about the board itself: sys, os, gc, micropython, errno, select. */

const PORT: Record<string, string> = { rp2040: 'rp2', esp32: 'esp32', esp8266: 'esp8266' };
/** The version these programs run as if it were it. */
const VERSION = [1, 25, 0] as const;
const familyOf = (m: Runner | undefined): string => m?.world.chip.family ?? 'rp2040';
const boardName = (m: Runner): string => {
  const { family, model, pins } = m.world.chip;
  if (family === 'rp2040') {
    const radio = pins.has(WIFI_PIN);
    // The three names are written in three ways there, too.
    return `Raspberry Pi Pico${model.startsWith('rp2350') ? `${radio ? ' 2 W' : '2'} with RP2350` : `${radio ? ' W' : ''} with RP2040`}`;
  }
  return family === 'esp8266' ? 'ESP module with ESP8266' : `Generic ${model.toUpperCase().replace('-', '')} module with ${model.toUpperCase().replace('-', '')}`;
};
/** The kind of processor, as `sys.implementation._mpy` has it above the version 6.3 of compiled files. */
const processorOf = (m: Runner): number => {
  const { family, model } = m.world.chip;
  if (family === 'rp2040') return model.startsWith('rp2350') ? 7 : 4;
  return family === 'esp8266' ? 9 : /^esp32-[ch]/.test(model) ? 11 : 10;
};
// These two show no name in front of their brackets, as on the board.
const NAMED = tuples('', ['name', 'version', '_machine', '_mpy']);
const UNAME = tuples('', ['sysname', 'nodename', 'release', 'version', 'machine']);

// ---- the serial line as a file

export class Serial extends Instance {
  readonly texts: boolean;
  constructor(cls: Class, texts: boolean) {
    super(cls);
    this.texts = texts;
  }
}
/** Waits for so many bytes from the computer, or for the end of a line. */
function* typed(m: Runner, count: number, line: boolean): Steps {
  const out: number[] = [];
  while (count < 0 || out.length < count) {
    const c = Number(yield* wait(Infinity, () => m.world.inbox.shift()));
    out.push(c);
    if (line && c === 10) break;
  }
  return new Bytes(Uint8Array.from(out));
}
function* give(m: Runner, self: Serial, count: number, line: boolean): Steps {
  const bytes = (yield* typed(m, count, line)) as Bytes;
  return self.texts ? new TextDecoder().decode(bytes.data) : bytes;
}
const SERIAL = kind('FileIO', undefined, {
  *'read(size=-1, /)'(m: Runner, self: Serial, n: Value): Steps {
    return yield* give(m, self, int(n), false);
  },
  *'readline(size=-1, /)'(m: Runner, self: Serial, n: Value): Steps {
    return yield* give(m, self, int(n), true);
  },
  'write(data, /)': (m: Runner, _: Serial, v: Value) => {
    if (typeof v === 'string') m.print(v);
    else if (v instanceof Bytes) m.write(Array.from(v.data, (b) => String.fromCharCode(b)).join(''));
    else raise(TYPE_ERROR, 'object with buffer protocol required');
    return typeof v === 'string' ? Array.from(v).length : (v as Bytes).data.length;
  },
  'flush()': () => null,
  'close()': () => null,
  '__enter__()': STREAM['__enter__()'],
  '__exit__(*args)': () => null,
});
const serial = (buffer: boolean): Serial => {
  const s = new Serial(SERIAL, !buffer);
  if (!buffer) s.attrs.set('buffer', serial(true));
  return s;
};

const path = (m: Runner, v: Value): string => Disk.path(text(v), folder(m).path);
const folder = (m: Runner) => m.keep('folder', () => ({ path: '' }));
const error = (name: string): never => raise(OS_ERROR, ERRNO[name]);

register('sys', (m) => ({
  version: `3.4.0; MicroPython v${VERSION.join('.')}`,
  version_info: new Tuple([3, 4, 0]),
  implementation: new Tuple(['micropython', new Tuple([...VERSION, '']), m ? boardName(m) : '', m ? (((processorOf(m) << 2) | 3) << 8) | 6 : 0], NAMED),
  platform: PORT[familyOf(m)] ?? 'rp2',
  byteorder: 'little',
  maxsize: 2147483647,
  path: ['', '.frozen', '/lib'],
  argv: [],
  modules: m?.listed ?? new Dict(),
  stdin: serial(false),
  stdout: serial(false),
  stderr: serial(false),
  'exit(status=None, /)': (_: Runner, v: Value) => (v === null ? raise(SYSTEM_EXIT) : raise(SYSTEM_EXIT, v)),
  *'print_exception(exc, file=None, /)'(m: Runner, exc: Value, file: Value): Steps {
    if (!(exc instanceof Exc)) return null;
    if (file === null) m.print(m.traceback(exc));
    else yield* call(m.attr(file, 'write'), m.traceback(exc));
    return null;
  },
}));

const info = (m: Runner, p: string): Tuple => {
  const there = m.disk.read(p);
  if (!there && !m.disk.isFolder(p)) error('ENOENT');
  const time = Math.floor(m.disk.time(p));
  return new Tuple([there ? 0x8000 : 0x4000, 0, 0, 0, 0, 0, there?.length ?? 0, time, time, time]);
};
const remove = (m: Runner, v: Value): void => {
  if (!m.disk.read(path(m, v))) error(m.disk.isFolder(path(m, v)) ? 'EISDIR' : 'ENOENT');
  m.sleep(10_000);
  m.disk.remove(path(m, v));
};

register('os uos', {
  sep: '/',
  'listdir(path=None, /)': (m: Runner, v: Value) => {
    const p = v === null ? folder(m).path : path(m, v);
    if (!m.disk.isFolder(p)) error('ENOENT');
    m.took(2000);
    return m.disk.inside(p);
  },
  'ilistdir(path=None, /)': (m: Runner, v: Value) => {
    const p = v === null ? folder(m).path : path(m, v);
    if (!m.disk.isFolder(p)) error('ENOENT');
    return m.iterate(m.disk.inside(p).map((n) => {
      const size = m.disk.read(p ? `${p}/${n}` : n)?.length;
      return new Tuple([n, size === undefined ? 0x4000 : 0x8000, 0, size ?? 0]);
    }));
  },
  'remove(path, /)': remove,
  'unlink(path, /)': remove,
  'rename(old, new, /)': (m: Runner, a: Value, b: Value) => {
    if (!m.disk.read(path(m, a)) && !m.disk.isFolder(path(m, a))) error('ENOENT');
    // A file does not move from one memory to another this way.
    if (m.disk.mounted(path(m, a)) !== m.disk.mounted(path(m, b))) error('EPERM');
    m.sleep(10_000);
    m.disk.rename(path(m, a), path(m, b));
  },
  'mkdir(path, /)': (m: Runner, v: Value) => {
    const p = path(m, v);
    if (m.disk.isFolder(p) || m.disk.read(p)) error('EEXIST');
    if (!m.disk.isFolder(p.split('/').slice(0, -1).join('/'))) error('ENOENT');
    m.sleep(10_000);
    m.disk.addFolder(p);
  },
  'rmdir(path, /)': (m: Runner, v: Value) => {
    const p = path(m, v);
    if (!m.disk.isFolder(p) || !p) error('ENOENT');
    if (m.disk.inside(p).length) raise(OS_ERROR, m.disk.mounted(p) ? ERRNO['EACCES'] : 39);
    m.disk.removeFolder(p);
  },
  'chdir(path, /)': (m: Runner, v: Value) => {
    if (!m.disk.isFolder(path(m, v))) error('ENOENT');
    folder(m).path = path(m, v);
  },
  'getcwd()': (m: Runner) => `/${folder(m).path}`,
  'stat(path, /)': (m: Runner, v: Value) => info(m, path(m, v)),
  'statvfs(path, /)': (m: Runner, v: Value) => {
    const { room, used } = m.disk.space(path(m, v));
    const free = Math.floor((room - used) / 4096);
    return new Tuple([4096, 4096, Math.floor(room / 4096), free, free, 0, 0, 0, 0, 255]);
  },
  ...MOUNTING,
  'sync()': () => null,
  'uname()': (m: Runner) => {
    const port = PORT[familyOf(m)]!;
    return new Tuple([port, port, VERSION.join('.'), `v${VERSION.join('.')}`, boardName(m)], UNAME);
  },
  'urandom(n, /)': (m: Runner, n: Value) => new Bytes(Uint8Array.from({ length: int(n) }, () => Math.floor(m.world.chance() * 256))),
});

register('gc', {
  'collect()': (m: Runner) => {
    const before = m.used;
    m.collect();
    return Math.max(0, Math.round((before - m.used) / 64));
  },
  'mem_free()': (m: Runner) => Math.max(0, Math.floor((m.chip.heap - m.used) / 16) * 16),
  'mem_alloc()': (m: Runner) => Math.ceil(m.used / 16) * 16,
  'enable()': (m: Runner) => void (m.keep('gc', () => ({ on: true })).on = true),
  'disable()': (m: Runner) => void (m.keep('gc', () => ({ on: true })).on = false),
  'isenabled()': (m: Runner) => m.keep('gc', () => ({ on: true })).on,
  'threshold(amount=None, /)': (_: Runner, v: Value) => (v === null ? -1 : null),
});

const same: Table = {};
/** Decorators that make a function faster on the board. Here it only runs as it is. */
for (const name of ['const', 'native', 'viper', 'asm_thumb']) same[`${name}(x, /)`] = (_: Runner, v: Value) => v;
register('micropython', {
  ...same,
  'opt_level(level=None, /)': (_: Runner, v: Value) => (v === null ? 0 : null),
  'alloc_emergency_exception_buf(size, /)': () => null,
  'kbd_intr(chr, /)': (m: Runner, c: Value) => void (m.breaksAt = int(c)),
  'heap_lock()': () => null,
  'heap_unlock()': () => 0,
  'stack_use()': () => 400,
  'mem_info(verbose=None, /)': (m: Runner) => m.print(`GC: total: ${m.chip.heap}, used: ${Math.round(m.used)}, free: ${Math.max(0, Math.round(m.chip.heap - m.used))}\n`),
  'schedule(fn, arg, /)': (m: Runner, f: Value, arg: Value) => (m.interrupt(f, arg) ? null : raise(RUNTIME_ERROR, 'schedule queue full')),
});

register('errno uerrno', (m) => {
  const all = errnos(m?.world.chip.family);
  return { ...all, errorcode: new Dict(Object.entries(all).map(([k, v]) => [v, k] as const)) };
});

// ---- select: whether there is something to read

const IN = 1;
const OUT = 4;
/** Things that can be asked whether they have news. Classes of other modules, such as sockets, may have this method. */
export interface Ready {
  ready(m: Runner): { read: boolean; write: boolean };
}
const news = (m: Runner, o: Value): { read: boolean; write: boolean } => {
  if (o instanceof Serial) return { read: m.world.inbox.length > 0, write: true };
  const r = (o as Partial<Ready> | null)?.ready?.(m);
  return r ?? raise(TYPE_ERROR, 'stream operation not supported');
};
class Poll extends Instance {
  readonly list = new Map<Value, number>();
  look(m: Runner): Value[] {
    return [...this.list].flatMap(([o, mask]) => {
      const { read, write } = news(m, o);
      const now = (read ? mask & IN : 0) | (write ? mask & OUT : 0);
      return now ? [new Tuple([o, now])] : [];
    });
  }
  *wait(m: Runner, ms: number): Steps {
    return (yield* wait(ms < 0 ? Infinity : m.time + ms * 1000, () => {
      const list = this.look(m);
      return list.length ? list : undefined;
    }, 1000)) ?? [];
  }
}
const POLL = kind('poll', (_: Runner, cls: Class) => new Poll(cls), {
  'register(object, eventmask=5, /)': (m: Runner, self: Poll, o: Value, mask: Value) => {
    news(m, o);
    self.list.set(o, int(mask));
  },
  'unregister(object, /)': (_: Runner, self: Poll, o: Value) => void self.list.delete(o),
  'modify(object, eventmask, /)': (_: Runner, self: Poll, o: Value, mask: Value) => void self.list.set(o, int(mask)),
  *'poll(timeout=-1, /)'(m: Runner, self: Poll, ms: Value): Steps {
    return yield* self.wait(m, ms === null ? -1 : int(ms));
  },
  *'ipoll(timeout=-1, flags=0, /)'(m: Runner, self: Poll, ms: Value): Steps {
    return yield* self.wait(m, ms === null ? -1 : int(ms));
  },
});
register('select uselect', {
  POLLIN: IN,
  POLLOUT: OUT,
  POLLERR: 8,
  POLLHUP: 16,
  'poll()': () => new Poll(POLL),
  *'select(rlist, wlist, xlist, timeout=None, /)'(m: Runner, r: Value, w: Value, _: Value, seconds: Value): Steps {
    const [read, write] = [m.items(r) ?? [], m.items(w) ?? []];
    const look = () => [read.filter((o) => news(m, o).read), write.filter((o) => news(m, o).write)] as const;
    yield* wait(seconds === null ? Infinity : m.time + float(seconds) * 1e6, () => (look().some((l) => l.length) ? true : undefined), 1000);
    return new Tuple([...look(), []]);
  },
});
