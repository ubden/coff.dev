import type { Runner } from '../runner.ts';
import { Disk } from '../disk.ts';
import { call, Later, wait, type Steps } from '../later.ts';
import { COMPUTER, computer, float, func, int, kind, text, type Table } from '../native.ts';
import { STREAM, Stream } from '../modules/files.ts';
import { tuples } from '../modules/collections.ts';
import { errnos, repr } from '../show.ts';
import * as V from '../value.ts';
import { BUILTINS_3, Bytes, Class, Dict, DONE, Float, hinted, Instance, Iter, OS_ERROR, raise, SYSTEM_EXIT, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { Trace, TRACE } from './classes.ts';
import { PERMISSION_ERROR, strerror } from './errors.ts';
import { decoded, encode } from './types.ts';

/** What the system of a Raspberry Pi gives to a program: files, folders, the terminal, sys, os, platform and signal. */

/** The boards by the last part of their name in the catalogue, as /proc/device-tree/model names them. */
const BOARDS: Record<string, { name: string; cores: number; arch: string; bytes: number }> = {
  '1-model-b-plus': { name: 'Raspberry Pi Model B Plus Rev 1.2', cores: 1, arch: 'armv6l', bytes: 512 },
  '2-model-b': { name: 'Raspberry Pi 2 Model B Rev 1.1', cores: 4, arch: 'armv7l', bytes: 1024 },
  '3-model-a-plus': { name: 'Raspberry Pi 3 Model A Plus Rev 1.0', cores: 4, arch: 'aarch64', bytes: 512 },
  '3-model-b': { name: 'Raspberry Pi 3 Model B Rev 1.2', cores: 4, arch: 'aarch64', bytes: 1024 },
  '4-model-b': { name: 'Raspberry Pi 4 Model B Rev 1.5', cores: 4, arch: 'aarch64', bytes: 4096 },
  '5': { name: 'Raspberry Pi 5 Model B Rev 1.0', cores: 4, arch: 'aarch64', bytes: 8192 },
  zero: { name: 'Raspberry Pi Zero Rev 1.3', cores: 1, arch: 'armv6l', bytes: 512 },
  'zero-w': { name: 'Raspberry Pi Zero W Rev 1.1', cores: 1, arch: 'armv6l', bytes: 512 },
  'zero-2-w': { name: 'Raspberry Pi Zero 2 W Rev 1.0', cores: 4, arch: 'aarch64', bytes: 512 },
};
export const boardOf = (m: Runner) => BOARDS[m.world.chip.model] ?? BOARDS['4-model-b']!;
/** The kernel of Raspberry Pi OS Trixie. The 64 bits run from the Raspberry Pi 3 on. */
const KERNEL = (m: Runner): string => `6.12.34+rpt-rpi-${m.world.chip.model === '5' ? '2712' : boardOf(m).arch === 'aarch64' ? 'v8' : boardOf(m).arch === 'armv7l' ? 'v7' : 'v6'}`;

// ---- files that the system makes up when somebody reads them

type Shown = (m: Runner, path: string, ask: boolean) => string | readonly string[] | undefined;
const SHOWN: Shown[] = [];
/** Adds files under /sys and /proc: a text for a file, a list for a folder. `ask`: somebody only wants to know whether it is there. */
export const shows = (show: Shown): void => void SHOWN.push(show);
/** Files that take a while to read. The other threads go on in the meantime, as they do on a real board. */
type Slow = (m: Runner, path: string) => Steps<string> | undefined;
const SLOW: Slow[] = [];
export const slowly = (slow: Slow): void => void SLOW.push(slow);
const madeUp = (m: Runner, path: string, ask = false) => {
  for (const s of SHOWN) {
    const v = s(m, path, ask);
    if (v !== undefined) return v;
  }
  return undefined;
};
/** The simulator has no idea how warm the processor is. */
export const HEAT = 45;
export const warm = (m: Runner): number => {
  m.world.note('processor', `İşlemcinin sıcaklığı benzetilmez. Program hep ${HEAT} °C okur.`, `The temperature of the processor is not simulated. The program always reads ${HEAT} °C.`);
  return HEAT;
};
shows((m, path) => {
  if (path === 'sys/class/thermal/thermal_zone0/temp') return `${warm(m) * 1000}\n`;
  if (path === 'proc/device-tree/model' || path === 'sys/firmware/devicetree/base/model') return `${boardOf(m).name}\0`;
  if (path === 'proc/uptime') return `${(m.time / 1e6 + 30).toFixed(2)} ${(m.time / 1e6 * boardOf(m).cores).toFixed(2)}\n`;
  return undefined;
});

const folder = (m: Runner) => m.keep('folder', () => ({ path: 'home/pi' }));
/** The place on the disk that a name of the program means: a text or a Path. */
export function place(m: Runner, v: Value): string {
  const name = nameOf(m, v);
  return Disk.path(name, folder(m).path);
}
export function nameOf(m: Runner, v: Value): string {
  const f = v instanceof Instance && v.native === undefined ? m.method(v, '__fspath__') : undefined;
  if (f !== undefined) return text(m.now(f));
  return v instanceof Bytes ? new TextDecoder().decode(v.data) : typeof V.bare(v) === 'string' ? text(v) : raise(TYPE_ERROR, `expected str, bytes or os.PathLike object, not ${typeOf(v).name}`);
}
const systemError = (name: string, about: string): never => {
  const n = errnos('linux')[name]!;
  return raise(OS_ERROR, n, strerror(n), about);
};
/** Only the folder of the user and /tmp can be written to without sudo. */
const mayWrite = (path: string): boolean => /^(home\/pi|tmp)(\/|$)/.test(path);
const upTo = (path: string): string => path.split('/').slice(0, -1).join('/');

const UNSUPPORTED = new Class('UnsupportedOperation', [OS_ERROR, VALUE_ERROR], new Map<string, Value>([['__module__', 'io']]));
/** A file on the card. What is written stands there at once: a real one waits for close() or for 8 kilobytes. */
class Paper extends Stream {
  readonly path: string;
  readonly name: string;
  readonly mode: string;
  readonly codec: string;
  readonly newline: Value;
  constructor(cls: Class, path: string, name: string, mode: string, bytes: Uint8Array, codec: string, newline: Value) {
    super(cls, bytes, !mode.includes('b'));
    this.path = path;
    this.name = name;
    this.mode = mode;
    this.codec = codec;
    this.newline = newline;
    if (mode.startsWith('a')) this.at = bytes.length;
  }
  override look(): void {
    if (!this.open) raise(VALUE_ERROR, 'I/O operation on closed file.');
  }
  override give(bytes: Uint8Array): Value {
    if (!this.texts) return new Bytes(bytes);
    const words = decoded(bytes, this.codec, 'strict') as string;
    // Python 3 reads every end of a line as \n. csv writes \r\n, and only newline="" shows it.
    return this.newline === null ? words.replace(/\r\n?/g, '\n') : words;
  }
  override read(count: number): Uint8Array {
    this.look();
    if (!/r|\+/.test(this.mode)) hinted(UNSUPPORTED, `Dosya yazmak için açıldı ("${this.mode}"). Okumak için "r" ile aç.`, `The file was opened for writing ("${this.mode}"). Open it with "r" to read.`, 'not readable');
    return super.read(count);
  }
  override line(): Uint8Array {
    if (!/r|\+/.test(this.mode)) this.read(0);
    return super.line();
  }
  override write(more: Uint8Array): void {
    this.look();
    if (/^r[bt]*$/.test(this.mode)) hinted(UNSUPPORTED, 'Dosya okumak için açıldı ("r"). Yazmak için "w", sonuna eklemek için "a" ile aç.', 'The file was opened for reading ("r"). Open it with "w" to write or with "a" to add at its end.', 'not writable');
    if (this.mode.startsWith('a')) this.at = this.bytes.data.length;
    super.write(more);
  }
  save(m: Runner): void {
    if (!m.disk.write(this.path, this.bytes.data, m.clock + m.time / 1e6)) systemError('ENOSPC', this.name);
  }
}
class Lines extends Iter {
  private readonly from: Stream;
  constructor(from: Stream) {
    super();
    this.from = from;
  }
  next(m: Runner): Value {
    m.took(5);
    const line = this.from.line();
    return line.length ? this.from.give(line) : DONE;
  }
}
const FILE: Table = {
  ...STREAM,
  'write(data, /)': (m: Runner, self: Paper, v: Value) => {
    v = V.bare(v);
    if (self.texts && typeof v !== 'string') raise(TYPE_ERROR, `write() argument must be str, not ${typeOf(v).name}`);
    if (!self.texts && typeof v === 'string') raise(TYPE_ERROR, "a bytes-like object is required, not 'str'");
    self.write(typeof v === 'string' ? encode(v, self.codec, 'strict').data : (v as Bytes).data);
    m.took(20);
    self.save(m);
    return typeof v === 'string' ? Array.from(v).length : (v as Bytes).data.length;
  },
  *'writelines(lines, /)'(m: Runner, self: Paper, lines: Value): Steps {
    for (const line of (yield* call(V.LIST, lines)) as Value[]) yield* call(m.attr(self, 'write'), line);
    return null;
  },
  'truncate(size=None, /)': (m: Runner, self: Paper, size: Value) => {
    self.bytes = new Bytes(self.bytes.data.slice(0, size === null ? self.at : int(size)), false);
    self.save(m);
    return self.bytes.data.length;
  },
  'readable()': (_: Runner, self: Paper) => /r|\+/.test(self.mode),
  'writable()': (_: Runner, self: Paper) => /[wax+]/.test(self.mode),
  'seekable()': () => true,
  'isatty()': () => false,
  'fileno()': () => 3,
  '__iter__()': (_: Runner, self: Paper) => (self.look(), new Lines(self)),
  name: new V.Field((_, self: Paper) => self.name),
  mode: new V.Field((_, self: Paper) => self.mode),
  closed: new V.Field((_, self: Paper) => !self.open),
  encoding: new V.Field((_, self: Paper) => self.codec),
};
const TEXT_FILE = kind('TextIOWrapper', undefined, { __module__: '_io', ...FILE, '__repr__()': (_: Runner, self: Paper) => `<_io.TextIOWrapper name=${repr(self.name)} mode=${repr(self.mode)} encoding=${repr(self.codec)}>` });
const BYTE_FILE = kind('BufferedReader', undefined, { __module__: '_io', ...FILE });

const open = (m: Runner, file: Value, mode: Value, _buffer: Value, coding: Value, _errors: Value, newline: Value): Value => {
  const name = nameOf(m, file);
  const path = place(m, file);
  const how = text(mode);
  if (!/^(?=[^rwax]*[rwax][^rwax]*$)[rwaxbt+]+$/.test(how) || /b.*t|t.*b/.test(how)) raise(VALUE_ERROR, `invalid mode: '${how}'`);
  if (how.includes('b') && coding !== null) raise(VALUE_ERROR, "binary mode doesn't take an encoding argument");
  m.took(100);
  const made = (words: string): Value => new Paper(how.includes('b') ? BYTE_FILE : TEXT_FILE, path, name, how, new TextEncoder().encode(words), 'utf-8', newline);
  const own = madeUp(m, path, true);
  if (typeof own === 'string') {
    if (!/^r[bt]*$/.test(how)) systemError('EACCES', name);
    for (const s of SLOW) {
      const steps = s(m, path);
      if (steps) return new Later((function* () {
        return made(yield* steps);
      })());
    }
    return made(madeUp(m, path) as string);
  }
  if (m.disk.isFolder(path) || own) systemError('EISDIR', name);
  const there = m.disk.read(path);
  if (how.includes('x') && there) systemError('EEXIST', name);
  if (!there && how.includes('r')) hinted(OS_ERROR, `"${name}" adında bir dosya yok. Önce "w" ile açıp yazmak gerekir ya da ad yanlış yazılmış olabilir.`, `There is no file called "${name}". It has to be written with "w" first, or its name may be misspelled.`, 2, strerror(2), name);
  if (!m.disk.isFolder(upTo(path))) systemError(mayWrite(path) ? 'ENOENT' : 'EACCES', name);
  if (!/^r[bt]*$/.test(how) && !mayWrite(path)) hinted(OS_ERROR, `Buraya yazma izni yok. Program yalnız kendi klasörüne (/home/pi) ve /tmp içine yazar. Baştaki / işaretini sil: open("${name.split('/').at(-1)!}", "${how}")`, `Writing is not allowed there. The program may write into its own folder (/home/pi) and into /tmp. Take the / away: open("${name.split('/').at(-1)!}", "${how}")`, 13, strerror(13), name);
  const paper = new Paper(how.includes('b') ? BYTE_FILE : TEXT_FILE, path, name, how, how.includes('w') || !there ? new Uint8Array() : there.slice(), coding === null || coding === 'locale' ? 'utf-8' : text(coding).toLowerCase(), newline);
  if (how.includes('w') || !there) paper.save(m);
  return paper;
};
const OPEN = func("open(file, mode='r', buffering=-1, encoding=None, errors=None, newline=None, closefd=True, opener=None)", open);
BUILTINS_3.set('open', OPEN);

const memory = (name: string, texts: boolean) => kind(`${name}(initial=None, newline=None)`, (_: Runner, cls: Class, first: Value) => {
  const bytes = first === null ? new Uint8Array() : typeof first === 'string' && texts ? new TextEncoder().encode(first) : first instanceof Bytes && !texts ? first.data.slice() : raise(TYPE_ERROR, texts ? `initial_value must be str or None, not ${typeOf(first).name}` : `a bytes-like object is required, not '${typeOf(first).name}'`);
  return new Stream(cls, bytes, texts);
}, {
  __module__: '_io', ...STREAM,
  '__iter__()': (_: Runner, self: Stream) => new Lines(self),
  'getvalue()': (_: Runner, self: Stream) => self.give(self.bytes.data.slice()),
  'isatty()': () => false,
  closed: new V.Field((_, self: Stream) => !self.open),
});
computer('io', { StringIO: memory('StringIO', true), BytesIO: memory('BytesIO', false), TextIOWrapper: TEXT_FILE, UnsupportedOperation: UNSUPPORTED, open: OPEN, DEFAULT_BUFFER_SIZE: 8192 });

// ---- the terminal

export class Terminal extends Instance {
  readonly name: string;
  constructor(name: string) {
    super(TERMINAL);
    this.name = name;
  }
}
function* typed(m: Runner, line: boolean): Steps {
  // Like a terminal: a line comes when the person presses the key, and Ctrl+D ends it all.
  let out = '';
  for (;;) {
    try {
      out += `${(yield* (m.readLine('') as { steps: Steps }).steps) as string}\n`;
      if (line) return out;
    } catch (e) {
      if (e instanceof V.Raised && e.exc.cls === V.EOF_ERROR) return out;
      throw e;
    }
  }
}
const TERMINAL = kind('TextIOWrapper', undefined, {
  __module__: '_io', encoding: 'utf-8', errors: 'strict', closed: false,
  name: new V.Field((_, self: Terminal) => self.name),
  'write(text, /)': (m: Runner, self: Terminal, v: Value) => {
    if (self.name === '<stdin>') raise(UNSUPPORTED, 'not writable');
    if (typeof v !== 'string') raise(TYPE_ERROR, `write() argument must be str, not ${typeOf(v).name}`);
    m.print(v as string);
    return Array.from(v as string).length;
  },
  'writelines(lines, /)': (m: Runner, _: Terminal, v: Value) => m.all(v, (list) => (m.print(list.map(text).join('')), null)),
  *'readline(size=-1, /)'(m: Runner): Steps {
    return yield* typed(m, true);
  },
  *'read(size=-1, /)'(m: Runner): Steps {
    return yield* typed(m, false);
  },
  *'readlines(hint=-1, /)'(m: Runner): Steps {
    return ((yield* typed(m, false)) as string).match(/.*\n/g) ?? [];
  },
  '__iter__()': (_: Runner, self: Terminal) => self,
  *'__next__()'(m: Runner): Steps {
    return (yield* typed(m, true)) || raise(V.STOP_ITERATION);
  },
  'flush()': () => null,
  'isatty()': () => true,
  'fileno()': (_: Runner, self: Terminal) => ({ '<stdin>': 0, '<stdout>': 1 })[self.name] ?? 2,
  'reconfigure(**named)': () => null,
  '__enter__()': (_: Runner, self: Terminal) => self,
  '__exit__(*args)': () => null,
});

// ---- sys

const VERSION = tuples('sys.version_info', ['major', 'minor', 'micro', 'releaselevel', 'serial']);
/** Raspberry Pi OS Trixie comes with this Python. */
export const PYTHON = [3, 13, 5] as const;
const simple = (name: string, values: Record<string, Value>): Instance => {
  const o = new Instance(new Class(name, [V.OBJECT]));
  for (const [k, v] of Object.entries(values)) o.attrs.set(k, v);
  return o;
};
computer('sys', (m) => {
  const [stdin, stdout, stderr] = ['<stdin>', '<stdout>', '<stderr>'].map((n) => new Terminal(n)) as [Terminal, Terminal, Terminal];
  const info = new Tuple([...PYTHON, 'final', 0], VERSION);
  return {
    version: `${PYTHON.join('.')} (main, Jun 25 2025, 18:55:22) [GCC 14.2.0]`,
    version_info: info,
    hexversion: 0x030d05f0,
    implementation: simple('types.SimpleNamespace', { name: 'cpython', cache_tag: 'cpython-313', version: info }),
    platform: 'linux', byteorder: 'little', maxsize: 9223372036854775807n, maxunicode: 0x10ffff, executable: '/usr/bin/python3', prefix: '/usr',
    path: ['/home/pi', '/usr/lib/python313.zip', '/usr/lib/python3.13', '/usr/lib/python3/dist-packages'],
    argv: ['main.py'],
    modules: m ? new Dict([...m.modules]) : new Dict(),
    stdin, stdout, stderr, __stdin__: stdin, __stdout__: stdout, __stderr__: stderr,
    'exit(status=None, /)': (_: Runner, v: Value) => (v === null ? raise(SYSTEM_EXIT) : raise(SYSTEM_EXIT, v)),
    'exc_info()': (m: Runner) => ((e) => (e ? new Tuple([e.cls, e, new Trace(TRACE, e)]) : new Tuple([null, null, null])))(m.handled),
    'getrecursionlimit()': () => 1000,
    'setrecursionlimit(limit, /)': (m: Runner) => m.world.note('recursion', 'Coff\'ta fonksiyonlar en çok 1000 kat iç içe çağrılabilir. sys.setrecursionlimit bunu değiştirmez.', 'In Coff functions can call each other up to 1000 levels deep. sys.setrecursionlimit does not change that.'),
    'getsizeof(object, default=0)': (_: Runner, v: Value) => (typeof v === 'string' ? 49 + v.length : typeof v === 'number' ? 28 : v instanceof Float ? 24 : Array.isArray(v) ? 56 + 8 * v.length : 48),
    'getdefaultencoding()': () => 'utf-8',
    'intern(string, /)': (_: Runner, v: Value) => v,
    'gettrace()': () => null,
  };
});

// ---- os

const UNAME = tuples('posix.uname_result', ['sysname', 'nodename', 'release', 'version', 'machine']);
const STAT = tuples('os.stat_result', ['st_mode', 'st_ino', 'st_dev', 'st_nlink', 'st_uid', 'st_gid', 'st_size', 'st_atime', 'st_mtime', 'st_ctime']);
const uname = (m: Runner): Tuple => new Tuple(['Linux', 'raspberrypi', KERNEL(m), '#1 SMP PREEMPT Debian 1:6.12.34-1+rpt1 (2025-06-26)', boardOf(m).arch], UNAME);
/** Kind and size of something on the disk. */
export const what = (m: Runner, path: string): { folder: boolean; size: number; time: number } | undefined => {
  const own = madeUp(m, path, true);
  if (own !== undefined) return { folder: typeof own !== 'string', size: 4096, time: m.clock };
  if (m.disk.isFolder(path)) return { folder: true, size: 4096, time: m.clock };
  const data = m.disk.read(path);
  return data && { folder: false, size: data.length, time: m.disk.time(path) || m.clock };
};
export const listed = (m: Runner, path: string, name: string): string[] => {
  const own = madeUp(m, path);
  if (Array.isArray(own)) return [...own];
  if (!m.disk.isFolder(path)) systemError(what(m, path) ? 'ENOTDIR' : 'ENOENT', name);
  return m.disk.inside(path);
};
const noPrograms = (command: Value): never => {
  const words = repr(Array.isArray(command) ? command.map(V.bare).join(' ') : command);
  const heat = /measure_temp/.test(words);
  return hinted(PERMISSION_ERROR, `Coff'ta yalnız Python programın çalışır, Linux'un başka programları (${words}) çalışmaz.${heat ? ' İşlemci sıcaklığı için: from gpiozero import CPUTemperature' : ''}`, `In Coff only your Python program runs, not other programs of Linux (${words}).${heat ? ' For the temperature of the processor: from gpiozero import CPUTemperature' : ''}`, 1, `Coff runs no other programs: ${words}`);
};
const change = (m: Runner, v: Value): string => {
  const path = place(m, v);
  if (!mayWrite(path)) systemError('EACCES', nameOf(m, v));
  return path;
};
const remove = (m: Runner, v: Value): void => {
  const path = change(m, v);
  const there = what(m, path) ?? systemError('ENOENT', nameOf(m, v));
  if (there.folder) systemError('EISDIR', nameOf(m, v));
  m.disk.remove(path);
};
const rename = (m: Runner, a: Value, b: Value): void => {
  const [from, to] = [change(m, a), change(m, b)];
  if (!what(m, from)) systemError('ENOENT', nameOf(m, a));
  m.disk.rename(from, to);
};
const mkdir = (m: Runner, v: Value, _mode?: Value): void => {
  const path = change(m, v);
  if (what(m, path)) systemError('EEXIST', nameOf(m, v));
  if (!m.disk.isFolder(upTo(path))) systemError('ENOENT', nameOf(m, v));
  m.disk.addFolder(path);
};
const environ = (m: Runner): Dict => m.keep('environ', () => new Dict(Object.entries({ HOME: '/home/pi', USER: 'pi', LOGNAME: 'pi', SHELL: '/bin/bash', LANG: 'en_GB.UTF-8', PWD: '/home/pi', TERM: 'xterm-256color', PATH: '/usr/local/bin:/usr/bin:/bin:/usr/games' })));
const root = (m: Runner): number => (m.keep('root', () => ({ yes: false })).yes ? 0 : 1000);

computer('os', (m) => ({
  name: 'posix', sep: '/', linesep: '\n', pathsep: ':', curdir: '.', pardir: '..', devnull: '/dev/null', altsep: null, F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1, error: OS_ERROR,
  path: new V.Module('posixpath', Object.fromEntries(COMPUTER.get('os.path')!.open())),
  environ: m ? environ(m) : new Dict(),
  'getenv(key, default=None)': (m: Runner, k: Value, other: Value) => environ(m).get(k) ?? other,
  'putenv(key, value, /)': (m: Runner, k: Value, v: Value) => environ(m).set(k, v),
  'getcwd()': (m: Runner) => `/${folder(m).path}`,
  'chdir(path)': (m: Runner, v: Value) => {
    if (!what(m, place(m, v))?.folder) systemError('ENOENT', nameOf(m, v));
    folder(m).path = place(m, v);
  },
  "listdir(path='.')": (m: Runner, v: Value) => listed(m, place(m, v ?? '.'), nameOf(m, v ?? '.')),
  'remove(path)': remove,
  'unlink(path)': remove,
  'rename(src, dst)': rename,
  'replace(src, dst)': rename,
  'mkdir(path, mode=511)': mkdir,
  'makedirs(name, mode=511, exist_ok=False)': (m: Runner, v: Value, _: Value, there: Value) => {
    const parts = change(m, v).split('/');
    if (what(m, parts.join('/')) && !m.truth(there)) systemError('EEXIST', nameOf(m, v));
    parts.forEach((_x, i) => {
      const path = parts.slice(0, i + 1).join('/');
      if (!m.disk.isFolder(path)) m.disk.addFolder(path);
    });
  },
  'rmdir(path)': (m: Runner, v: Value) => {
    const path = change(m, v);
    if (!m.disk.isFolder(path)) systemError(what(m, path) ? 'ENOTDIR' : 'ENOENT', nameOf(m, v));
    if (m.disk.inside(path).length) raise(OS_ERROR, 39, strerror(39), nameOf(m, v));
    m.disk.removeFolder(path);
  },
  'stat(path)': (m: Runner, v: Value) => {
    const s = what(m, place(m, v)) ?? systemError('ENOENT', nameOf(m, v));
    const time = new Float(s.time);
    return new Tuple([s.folder ? 0o40755 : 0o100644, 1, 45826, 1, 1000, 1000, s.size, time, time, time], STAT);
  },
  'access(path, mode)': (m: Runner, v: Value, mode: Value) => !!what(m, place(m, v)) && (int(mode) !== 2 || mayWrite(place(m, v))),
  "walk(top, topdown=True)": (m: Runner, top: Value) => {
    const out: Value[] = [];
    const go = (name: string): void => {
      const path = Disk.path(name, folder(m).path);
      const all = what(m, path)?.folder ? listed(m, path, name) : [];
      const folders = all.filter((n) => what(m, path ? `${path}/${n}` : n)?.folder);
      out.push(new Tuple([name, folders, all.filter((n) => !folders.includes(n))]));
      for (const f of folders) go(`${name.replace(/\/$/, '')}/${f}`);
    };
    go(nameOf(m, top));
    return new V.ListIter(out);
  },
  'getpid()': () => 1234,
  'getppid()': () => 1200,
  'getuid()': root,
  'geteuid()': root,
  'getlogin()': () => 'pi',
  'cpu_count()': (m: Runner) => boardOf(m).cores,
  'uname()': uname,
  'getloadavg()': () => new Tuple([0.1, 0.05, 0.01].map((v) => new Float(v))),
  'urandom(n, /)': (m: Runner, n: Value) => new Bytes(Uint8Array.from({ length: int(n) }, () => Math.floor(m.world.chance() * 256))),
  'sync()': () => null,
  'fspath(path)': (m: Runner, v: Value) => nameOf(m, v),
  'system(command)': (m: Runner, command: Value) => {
    const words = text(command).trim().replace(/^sudo\s+/, '');
    // 1-Wire is always on here, so what old programs for the DS18B20 load is there already.
    if (/^modprobe\s+w1[-_](gpio|therm)$/.test(words)) return 0;
    if (words === 'cls') {
      m.print('sh: 1: cls: not found\n');
      return 32512;
    }
    if (words !== 'clear') noPrograms(command);
// The same as the button that empties the window.
    (m.world as { clear?(): void }).clear?.();
    return 0;
  },
  "popen(cmd, mode='r', buffering=-1)": (_: Runner, command: Value) => noPrograms(command),
  'execv(path, args, /)': (_: Runner, command: Value) => noPrograms(command),
  'fork()': () => noPrograms('fork'),
  'kill(pid, sig, /)': () => noPrograms('kill'),
  '_exit(status)': () => raise(SYSTEM_EXIT),
}));
const join = (parts: readonly string[]): string => parts.reduce((a, b) => (b.startsWith('/') ? b : !a || a.endsWith('/') ? a + b : `${a}/${b}`));
const norm = (p: string): string => (p.startsWith('/') ? `/${Disk.path(p)}` : ((out) => out || '.')(p.split('/').reduce<string[]>((o, x) => (x === '..' && o.length && o.at(-1) !== '..' ? o.slice(0, -1) : x && x !== '.' ? [...o, x] : o), []).join('/')));
const split = (p: string): [string, string] => {
  const i = p.lastIndexOf('/') + 1;
  return [p.slice(0, i).replace(/(.)\/+$/, '$1'), p.slice(i)];
};
const ending = (p: string): [string, string] => ((x) => (x ? [p.slice(0, -x.length), x] : [p, '']))(/[^/.][^/]*?(\.[^./]*)$/.exec(p)?.[1] ?? '');
computer('os.path posixpath', {
  sep: '/',
  'join(a, *paths)': (m: Runner, a: Value, more: Value[]) => join([a, ...more].map((v) => nameOf(m, v))),
  'exists(path)': (m: Runner, v: Value) => what(m, place(m, v)) !== undefined,
  'isfile(path)': (m: Runner, v: Value) => what(m, place(m, v))?.folder === false,
  'isdir(path)': (m: Runner, v: Value) => what(m, place(m, v))?.folder === true,
  'getsize(path)': (m: Runner, v: Value) => (what(m, place(m, v)) ?? systemError('ENOENT', nameOf(m, v))).size,
  'getmtime(path)': (m: Runner, v: Value) => new Float((what(m, place(m, v)) ?? systemError('ENOENT', nameOf(m, v))).time),
  'basename(path)': (m: Runner, v: Value) => split(nameOf(m, v))[1],
  'dirname(path)': (m: Runner, v: Value) => split(nameOf(m, v))[0],
  'split(path)': (m: Runner, v: Value) => new Tuple(split(nameOf(m, v))),
  'splitext(path)': (m: Runner, v: Value) => new Tuple(ending(nameOf(m, v))),
  'abspath(path)': (m: Runner, v: Value) => `/${place(m, v)}`,
  'realpath(path)': (m: Runner, v: Value) => `/${place(m, v)}`,
  'normpath(path)': (m: Runner, v: Value) => norm(nameOf(m, v)),
  'isabs(path)': (m: Runner, v: Value) => nameOf(m, v).startsWith('/'),
  'islink(path)': () => false,
  'expanduser(path)': (m: Runner, v: Value) => nameOf(m, v).replace(/^~(?=\/|$)/, '/home/pi'),
  'expandvars(path)': (m: Runner, v: Value) => nameOf(m, v).replace(/\$(\w+)|\$\{(\w+)\}/g, (all, a?: string, b?: string) => (environ(m).get(a ?? b) as string | undefined) ?? all),
});
computer('errno', { ...errnos('linux'), ENXIO: 6, EBUSY: 16, EPIPE: 32, EREMOTEIO: 121, errorcode: new Dict(Object.entries({ ...errnos('linux'), EREMOTEIO: 121 }).map(([k, v]) => [v, k] as const)) });
computer('platform', {
  'system()': () => 'Linux',
  'node()': () => 'raspberrypi',
  'machine()': (m: Runner) => boardOf(m).arch,
  'processor()': () => '',
  'release()': KERNEL,
  'version()': (m: Runner) => uname(m).items[3],
  'platform(aliased=False, terse=False)': (m: Runner) => `Linux-${KERNEL(m)}-${boardOf(m).arch}-with-glibc2.41`,
  'python_version()': () => PYTHON.join('.'),
  'python_implementation()': () => 'CPython',
  'python_version_tuple()': () => new Tuple(PYTHON.map(String)),
  'architecture()': (m: Runner) => new Tuple([boardOf(m).arch === 'aarch64' ? '64bit' : '32bit', 'ELF']),
  'uname()': uname,
});
computer('subprocess', {
  PIPE: -1, STDOUT: -2, DEVNULL: -3,
  CalledProcessError: new Class('CalledProcessError', [V.EXCEPTION]),
  ...Object.fromEntries(['run', 'call', 'check_call', 'check_output', 'Popen', 'getoutput', 'getstatusoutput'].map((n) => [`${n}(args, *more, **named)`, (_: Runner, args: Value) => noPrograms(args)])),
});
computer('shutil', {
  'disk_usage(path)': (m: Runner) => new Tuple([m.disk.room, m.disk.used, m.disk.room - m.disk.used], USAGE),
  'copy(src, dst)': (m: Runner, a: Value, b: Value) => {
    const data = m.disk.read(place(m, a)) ?? systemError('ENOENT', nameOf(m, a));
    const to = change(m, b);
    m.disk.write(m.disk.isFolder(to) ? `${to}/${split(nameOf(m, a))[1]}` : to, data.slice(), m.clock + m.time / 1e6);
    return b;
  },
  'move(src, dst)': (m: Runner, a: Value, b: Value) => (rename(m, a, b), b),
  'rmtree(path)': (m: Runner, v: Value) => {
    const path = change(m, v);
    for (const { name } of m.disk.list()) if (name.startsWith(`${path}/`)) m.disk.remove(name);
    m.disk.removeFolder(path);
  },
  'which(cmd)': () => null,
});
const USAGE = tuples('usage', ['total', 'used', 'free']);

/** `*.csv` */
export const fits = (pattern: string): RegExp => new RegExp(`^${pattern.replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*\*\/?/g, '\u0001').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0001/g, '(?:.*/)?')}$`);
const glob = (m: Runner, v: Value): string[] => {
  const pattern = nameOf(m, v);
  const parts = pattern.split('/');
  let found = [pattern.startsWith('/') ? '/' : ''];
  const steps = (pattern.startsWith('/') ? parts.slice(1) : parts).filter(Boolean);
  for (const [i, part] of steps.entries()) {
    found = found.flatMap((from) => {
      const path = Disk.path(from || '.', folder(m).path);
      if (!/[*?[]/.test(part)) return i < steps.length - 1 || what(m, Disk.path(`${from}${part}`, folder(m).path)) ? [`${from}${part}/`] : [];
      if (!what(m, path)?.folder) return [];
      return listed(m, path, from).filter((n) => fits(part).test(n) && !n.startsWith('.')).map((n) => `${from}${n}/`);
    });
  }
  return found.map((p) => (p.length > 1 && !pattern.endsWith('/') ? p.replace(/\/$/, '') : p)).filter(Boolean).sort();
};
computer('glob', { 'glob(pathname, *, recursive=False)': glob, 'iglob(pathname, *, recursive=False)': (m: Runner, v: Value) => m.iterate(glob(m, v)) });
computer('fnmatch', { 'fnmatch(name, pat)': (_: Runner, name: Value, p: Value) => fits(text(p)).test(text(name)), 'filter(names, pat)': (m: Runner, names: Value, p: Value) => m.items(names)!.filter((n) => fits(text(p)).test(text(n))) });

// ---- signal

interface Signals {
  handlers: Map<number, Value>;
  count: number;
}
const signals = (m: Runner): Signals => m.keep('signals', () => ({ handlers: new Map<number, Value>(), count: 0 }));
const DEFAULT = func('default_int_handler(signum, frame)', () => raise(V.KEYBOARD_INTERRUPT));
/** Waits until somebody presses Ctrl+C. This is also the `pause` of gpiozero. */
export function* pause(m: Runner): Steps {
  const s = signals(m);
  const { count } = s;
  yield* wait(Infinity, () => (s.count > count ? true : undefined));
  return null;
}
const SIGNALS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGUSR1: 10, SIGUSR2: 12, SIGALRM: 14, SIGTERM: 15 };
const SAID: Record<number, string> = { 1: 'Hangup', 2: 'Interrupt', 3: 'Quit', 9: 'Killed', 10: 'User defined signal 1', 12: 'User defined signal 2', 14: 'Alarm clock', 15: 'Terminated' };
const SIGNAL = kind('Signals', undefined, { __module__: 'signal', '__repr__()': (_: Runner, n: Value) => `<Signals.${Object.keys(SIGNALS).find((k) => SIGNALS[k] === n)}: ${Number(n)}>` });
computer('signal', {
  ...SIGNALS, SIG_DFL: 0, SIG_IGN: 1, default_int_handler: DEFAULT,
  'signal(signalnum, handler, /)': (m: Runner, n: Value, fn: Value) => {
    const s = signals(m);
    const before = s.handlers.get(int(n)) ?? (int(n) === 2 ? DEFAULT : 0);
    s.handlers.set(int(n), fn);
    if (int(n) === 2) {
      m.onBreak = fn === DEFAULT || fn === 0 ? null : func('handle(signum, frame)', function* (_: Runner, signum: Value, frame: Value): Steps {
        s.count++;
        return fn === 1 ? null : yield* call(fn, signum, frame);
      });
    }
    return before;
  },
  'Signals(value, /)': (_: Runner, n: Value) => {
    const name = Object.keys(SIGNALS).find((k) => SIGNALS[k] === n) ?? raise(VALUE_ERROR, `${repr(n)} is not a valid Signals`);
    const s = new Instance(SIGNAL);
    s.attrs.set('name', name);
    s.attrs.set('value', n);
    return Object.assign(s, { native: n });
  },
  'strsignal(signalnum, /)': (_: Runner, n: Value) => SAID[int(n)] ?? null,
  'getsignal(signalnum, /)': (m: Runner, n: Value) => signals(m).handlers.get(int(n)) ?? (int(n) === 2 ? DEFAULT : 0),
  'pause()': pause,
  'alarm(seconds, /)': (m: Runner, seconds: Value) => {
    m.at(m.time + float(seconds) * 1e6, (m) => {
      const s = signals(m);
      const fn = s.handlers.get(14);
      s.count++;
      if (fn && fn !== 1) m.interrupt(fn, 14, null);
    });
    return 0;
  },
});
computer('gc', { 'collect(generation=2)': () => 0, 'enable()': () => null, 'disable()': () => null, 'isenabled()': () => true, 'get_objects()': () => [] });
computer('getpass', { "getpass(prompt='Password: ', stream=None)": (m: Runner, p: Value) => m.readLine(text(p)), 'getuser()': () => 'pi' });
