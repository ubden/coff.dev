import { lineIn } from '../../files.ts';
import { closest } from '../../problem.ts';
import { names } from '../builtins.ts';
import { isOfSelf, nearby } from '../explain.ts';
import { Call, wait, type Steps } from '../later.ts';
import { computer } from '../native.ts';
import { Gen, type Runner } from '../runner.ts';
import { repr, str } from '../show.ts';
import { ATTRIBUTE_ERROR, era, Exc, IMPORT_ERROR, Module, NAME_ERROR, Raised, SYNTAX_ERROR, SYSTEM_EXIT, type Value } from '../value.ts';
import { Trace } from './classes.ts';
import { fullName } from './dialect.ts';
import { EXCEPTION_GROUP, groupOf, libraryFile } from './errors.ts';

/** What Python 3 prints when nobody caught an exception, and how a program ends. */

/** Where the files of the libraries are on Raspberry Pi OS. */
const HOME = '/home/pi/';
const placeOf = (m: Runner, file: string): string => (file.startsWith('<') ? file : file === 'main.py' || m.disk.read(m.disk.home + file) ? `${HOME}${file}` : libraryFile(file.replace(/\.py$/, '')));
/** One line of a file. */
const lineOf = (m: Runner, file: string, line: number): string | undefined => {
  const data = file === 'main.py' ? undefined : m.disk.read(m.disk.home + file);
  const words = file === 'main.py' ? m.source : data ? new TextDecoder().decode(data) : m.libraries.get(file.replace(/\.py$/, ''))?.source;
  // What our libraries add for the person is no part of what Python shows.
  return words?.split('\n')[lineIn(line) - 1]?.trim().replace(/_hint\((\w+\((?:f?(['"]).*?\2)?\)), .*$/, '$1') || undefined;
};
/** Where these lines are in the threading.py of Python 3.13. Every mistake in a thread shows them. */
const LINES: Record<string, number> = { 'threading.py _bootstrap_inner': 1041, 'threading.py run': 992 };
const nameIn = (exc: Exc): string => ((n) => (n.startsWith('__main__.') ? n.slice(9) : n))(fullName(exc.cls));

/** `. Did you mean: 'print'?`, which Python 3 only adds here and not to the exception itself. */
function near(m: Runner, exc: Exc): string {
  const { about, of } = exc;
  if (exc.cls.is(NAME_ERROR)) {
    const name = /^name '(.*)' is not defined$/.exec(str(exc))?.[1];
    if (!name) return '';
    if (isOfSelf(name, exc.trace[0], m)) return `. Did you mean: 'self.${name}'?`;
    const known = closest(name, nearby(exc.trace[0], m));
    if (known) return `. Did you mean: '${known}'?`;
    return m.libraries.has(name) ? `. Did you forget to import '${name}'?` : '';
  }
  if ((exc.cls.is(ATTRIBUTE_ERROR) || (exc.cls.is(IMPORT_ERROR) && of instanceof Module)) && about) {
    const known = closest(about, names(m, of));
    return known ? `. Did you mean: '${known}'?` : '';
  }
  return '';
}

/** The words behind the last place, such as `ValueError: bad pin`. */
export function lastLine(m: Runner, exc: Exc): string {
  const words = str(exc);
  const notes = m.look(exc, '__notes__');
  const more = Array.isArray(notes) ? notes.map((n) => `${str(n)}\n`).join('') : '';
  return `${nameIn(exc)}${words ? `: ${words}${near(m, exc)}` : ''}\n${more}`;
}

export function trace(m: Runner, exc: Exc, seen = new Set<Exc>()): string {
  seen.add(exc);
  const { cause, context } = exc;
  const before = cause && !seen.has(cause) ? `${trace(m, cause, seen)}\nThe above exception was the direct cause of the following exception:\n\n` : cause === undefined && context && !seen.has(context) ? `${trace(m, context, seen)}\nDuring handling of the above exception, another exception occurred:\n\n` : '';
  const places = exc.trace.map((p) => {
    const line = lineOf(m, p.file, p.spot.line);
    return `  File "${placeOf(m, p.file)}", line ${LINES[`${p.file} ${p.name}`] ?? lineIn(p.spot.line)}${p.name || !exc.cls.is(SYNTAX_ERROR) ? `, in ${p.name || '<module>'}` : ''}\n${line === undefined ? '' : `    ${line}\n`}`;
  }).reverse();
  // A function that calls itself without end would fill pages.
  const all = places.length > 60 ? [...places.slice(0, 3), `  [Previous line repeated ${places.length - 6} more times]\n`, ...places.slice(-3)] : places;
  const own = `${all.length ? `Traceback (most recent call last):\n${all.join('')}` : ''}${lastLine(m, exc)}`;
  return `${before}${exc.cls.is(EXCEPTION_GROUP) ? grouped(m, exc, own, seen) : own}`;
}

/** Python shows the exceptions of a group in a box behind the one that holds them. */
function grouped(m: Runner, exc: Exc, own: string, seen: Set<Exc>): string {
  const inside = (text: string, edge: string) => text.replace(/^(?=.)/gm, edge);
  const all = groupOf(exc);
  const boxes = all.map((e, i) => `${i ? '    ' : '  +-'}+---------------- ${i + 1} ----------------\n${inside(trace(m, e, seen), '    | ')}`);
  return `  + Exception Group ${inside(own, '  | ').slice(4)}${boxes.join('')}    +------------------------------------\n`;
}

// ---- the end of the program

interface Ending {
  /** What `atexit.register` got. */
  calls: { fn: Value; args: Value[]; named: Map<string, Value> }[];
  /** Threads that end with the program, whatever they are at. */
  daemons: Set<number>;
  /** Said when the program ends while something of it still waits for work in the background. */
  waiting: (() => string | undefined)[];
}
export const ending = (m: Runner): Ending => m.keep('ending', () => ({ calls: [], daemons: new Set(), waiting: [] }));

function* end(m: Runner, exc?: Exc): Steps {
  const { calls, daemons, waiting } = ending(m);
  if (exc) told(m, exc);
  else for (const look of waiting) {
    const what = look();
    if (what) m.world.note('ended', `Program son satıra geldi ve bitti. Bu yüzden arka plandaki iş (${what}) de durdu. Programın sürmesi için en sona pause() ya da bir while True döngüsü yaz.`, `The program came to its last line and ended, so what went on in the background (${what}) stopped as well. Write pause() or a while True loop at the end to keep the program running.`);
  }
  // Other threads are waited for, unless they are daemons.
  yield* wait(Infinity, () => (m.others.every((id) => daemons.has(id)) ? true : undefined));
  m.alone();
  while (calls.length) {
    const { fn, args, named } = calls.pop()!;
    try {
      yield new Call(fn, args, named);
    } catch (e) {
      if (!(e instanceof Raised)) throw e;
      m.print(`Exception ignored in atexit callback: ${repr(fn)}\n${trace(m, e.exc)}`);
    }
  }
  return null;
}
/** Prints what ended the program. */
function told(m: Runner, exc: Exc): void {
  if (!exc.cls.is(SYSTEM_EXIT)) return m.print(trace(m, exc));
  const [code] = exc.args;
  if (code !== undefined && code !== null && typeof code !== 'number' && typeof code !== 'boolean') m.print(`${str(code)}\n`);
}

/** `main()` without `await` in front of it does nothing at all, and Python says so only in a warning. */
function lost(m: Runner, v: Value): void {
  if (!(v instanceof Gen) || !v.async || v.started) return;
  const { file, line } = m.place;
  const words = lineOf(m, file, line);
  m.print(`${placeOf(m, file)}:${lineIn(line)}: RuntimeWarning: coroutine '${v.name}' was never awaited\n${words ? `  ${words}\n` : ''}RuntimeWarning: Enable tracemalloc to get the object allocation traceback\n`);
  const own = v.frame && m.own.has(v.frame.code.file);
  m.world.note(`awaited ${v.name}`, `${v.name}(...) bir async fonksiyonu, böyle çağırınca hiç çalışmaz. Önüne await yaz.${own ? ` async def ile başlamayan bir yerde şöyle olur: asyncio.run(${v.name}(...))` : ''}`, `${v.name}(...) is an async function, and a call like this never runs it. Write await in front of it.${own ? ` Outside of an async def it is: asyncio.run(${v.name}(...))` : ''}`);
}

Object.assign(era, { trace, end, lost });

const excOf = (m: Runner, v: Value): Exc | undefined => (v instanceof Exc ? v : v instanceof Trace ? v.exc : m.handled);
computer('atexit', {
  'register(func, /, *args, **named)': (m: Runner, fn: Value, args: Value[], named: Map<string, Value>) => (ending(m).calls.push({ fn, args, named }), fn),
  'unregister(func, /)': (m: Runner, fn: Value) => {
    const e = ending(m);
    e.calls = e.calls.filter((c) => c.fn !== fn);
  },
});
const format = (m: Runner, exc: Value): string => ((e) => (e ? trace(m, e) : 'NoneType: None\n'))(excOf(m, exc));
computer('traceback', {
  'print_exc(limit=None, file=None, chain=True)': (m: Runner) => m.print(format(m, null)),
  'format_exc(limit=None, chain=True)': (m: Runner) => format(m, null),
  'print_exception(exc, value=None, tb=None, limit=None, file=None, chain=True)': (m: Runner, exc: Value, v: Value) => m.print(format(m, v ?? exc)),
  'format_exception(exc, value=None, tb=None, limit=None, chain=True)': (m: Runner, exc: Value, v: Value) => format(m, v ?? exc).match(/.*\n/g) ?? [],
  'print_tb(tb, limit=None, file=None)': (m: Runner, tb: Value) => m.print(format(m, tb).split('\n').slice(1, -2).join('\n') + '\n'),
  'print_stack()': () => null,
});
