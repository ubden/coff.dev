import { Disk } from '../disk.ts';
import { call, type Steps } from '../later.ts';
import { int, kind, LIBRARY, school, text, type Table } from '../native.ts';
import { pulseOf } from '../modules/machine.ts';
import { tuples } from '../modules/collections.ts';
import type { Runner } from '../runner.ts';
import { ERRNO } from '../show.ts';
import { Bytes, Dict, Exc, hinted, Instance, OS_ERROR, raise, SYSTEM_EXIT, Tuple, type Value } from '../value.ts';
import { LEFT } from './core.ts';
import { pinOf } from './pins.ts';

/** What the MicroPython of the micro:bit knows about itself. It has fewer of these things than the other boards. */

const RELEASE = '2.1.1';
const VERSION = [1, 22, 0] as const;
const NAME = `micro:bit v${RELEASE}`;
const CHIP = 'nRF52833';

const NAMED = tuples('', ['name', 'version', '_machine', '_mpy']);
const UNAME = tuples('', ['sysname', 'nodename', 'release', 'version', 'machine']);

/** The files have no folders. */
const fileAt = (m: Runner, v: Value): { name: string; bytes: Uint8Array } => {
  const name = Disk.path(text(v));
  return { name, bytes: m.disk.read(name) ?? hinted(OS_ERROR, `Kartta "${text(v)}" adında bir dosya yok. os.listdir() dosyaları sayar.`, `There is no file called "${text(v)}" on the board. os.listdir() names the files.`, ERRNO['ENOENT']) };
};

school('os', {
  'listdir()': (m: Runner) => m.disk.list().map((f) => f.name),
  'ilistdir()': (m: Runner) => m.iterate(m.disk.list().map((f) => new Tuple([f.name, 0x8000, 0, f.size]))),
  'remove(filename, /)': (m: Runner, v: Value) => {
    const { name } = fileAt(m, v);
    m.sleep(5000);
    m.disk.remove(name);
  },
  'size(filename, /)': (m: Runner, v: Value) => fileAt(m, v).bytes.length,
  'stat(filename, /)': (m: Runner, v: Value) => new Tuple([0x8000, 0, 0, 0, 0, 0, fileAt(m, v).bytes.length, 0, 0, 0]),
  'uname()': () => new Tuple(['microbit', 'microbit', RELEASE, `${NAME}; MicroPython v${VERSION.join('.')}`, `micro:bit with ${CHIP}`], UNAME),
});

school('sys', (m) => ({
  version: `3.4.0; MicroPython v${VERSION.join('.')}`,
  version_info: new Tuple([3, 4, 0]),
  implementation: new Tuple(['micropython', new Tuple([...VERSION, '']), `${NAME} with ${CHIP}`, 0], NAMED),
  platform: 'microbit',
  byteorder: 'little',
  maxsize: 2147483647,
  modules: m?.listed ?? new Dict(),
  'exit(status=None, /)': (_: Runner, v: Value) => (v === null ? raise(SYSTEM_EXIT) : raise(SYSTEM_EXIT, v)),
  *'print_exception(exc, file=None, /)'(r: Runner, exc: Value, file: Value): Steps {
    if (!(exc instanceof Exc)) return null;
    if (file === null) r.print(r.traceback(exc));
    else yield* call(r.attr(file, 'write'), r.traceback(exc));
    return null;
  },
}));

// ---- time

const TIME = LIBRARY.get('time')!.open();
/** The board has no clock that knows the hour and the date. */
school('time utime', Object.fromEntries(['sleep', 'sleep_ms', 'sleep_us', 'ticks_ms', 'ticks_us', 'ticks_cpu', 'ticks_add', 'ticks_diff'].map((name) => [name, TIME.get(name)])));

// ---- machine

/** Six numbers of its own for each board on the desk. */
function idOf(m: Runner): Bytes {
  let n = 7;
  return new Bytes(Uint8Array.from({ length: 8 }, (_, i) => {
    for (const c of m.world.uid) n = (n * 31 + c.charCodeAt(0) + i) & 0xffffff;
    return n & 255;
  }));
}
class Memory extends Instance {}
/** Bytes in the chip. Nobody can change them here, and a program that tries hears it. */
const MEMORY = kind('mem', undefined, {
  '__getitem__(address)': (m: Runner) => {
    registers(m);
    return 0;
  },
  '__setitem__(address, value)': (m: Runner) => registers(m),
});
const registers = (m: Runner): void => m.world.note('microbit mem', 'machine.mem32 ve benzerleri çipin içindeki sayılara doğrudan ulaşır. Simülatörde bu sayılar yoktur: okununca 0 gelir, yazmak bir şey değiştirmez. Pinler için pin0.write_digital(1) gibi satırlar yaz.', 'machine.mem32 and the like reach into the numbers of the chip itself. The simulator does not have them: reading gives 0 and writing changes nothing. Write lines such as pin0.write_digital(1) for the pins.');

const MACHINE: Table = {
  'unique_id()': (m: Runner) => idOf(m),
  'reset()': (m: Runner) => {
    m.world.restart();
    m.rest();
  },
  'freq()': () => 64_000_000,
  'disable_irq()': (m: Runner) => {
    const before = m.masked;
    m.masked = true;
    return before;
  },
  'enable_irq(state, /)': (m: Runner, state: Value) => void (m.masked = m.truth(state)),
  *'time_pulse_us(pin, pulse_level, timeout_us=1000000, /)'(m: Runner, pin: Value, level: Value, timeout: Value): Steps {
    return yield* pulseOf(m, pinOf(pin).n, int(level) ? 1 : 0, int(timeout));
  },
  ...Object.fromEntries(['mem8', 'mem16', 'mem32'].map((name) => [name, new Memory(MEMORY)])),
};
school('machine', MACHINE);

// ---- what is the same everywhere

/** Modules of the other boards that the micro:bit has as well. */
for (const name of ['math', 'array', 'collections', 'ucollections', 'struct', 'ustruct', 'errno', 'gc']) {
  const there = LIBRARY.get(name)!;
  const left = LEFT[name.replace(/^u/, '')];
  school(name, (m) => Object.fromEntries([...there.open(m)].filter(([k]) => !left?.has(k))));
}
const only = (name: string, names: readonly string[]) => (m: Runner | undefined) => {
  const all = LIBRARY.get(name)!.open(m);
  return Object.fromEntries(names.map((n) => [n, all.get(n)]));
};
school('random', only('random', ['seed', 'getrandbits', 'random', 'uniform', 'randint', 'randrange', 'choice']));
school('micropython', (m) => ({
  ...only('micropython', ['const', 'opt_level', 'heap_lock', 'heap_unlock', 'kbd_intr', 'mem_info', 'stack_use', 'schedule'])(m),
  'qstr_info(verbose=None, /)': (r: Runner) => r.print('qstr pool: n_pool=1, n_qstr=12, n_str_data_bytes=96, n_total_bytes=1120\n'),
}));
