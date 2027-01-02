import type { Problem, Spot } from '../problem.ts';
import { Op, type Code } from './code.ts';
import { meant, unknown } from './explain.ts';
import { missing } from './known.ts';
import { libraries } from './native.ts';
import type { Expr, Stat } from './tree.ts';
import { builtins } from './value.ts';

/**
 * Looks for things that are surely wrong but that Python only notices when it gets there, perhaps after an hour.
 * The program starts all the same. `own`: whether a module of the person is there, undefined when it is none of theirs.
 * `beside`: another file that shares its variables, as boot.py and main.py do.
 */
export function check(body: readonly Stat[], code: Code, family: string, own: (path: string) => boolean | undefined = () => undefined, beside: readonly Stat[] = [], besideCode?: Code): Problem[] {
  const out: Problem[] = [];
  const warn = (at: Spot, tr: string, en: string) => out.push({ line: at.line, col: at.col, length: at.length, text: { tr, en } });

  const later = new Set<string>();
  /** Functions for the small processors for pins of the Pico. They have words of their own: `set`, `nop`, `wrap`. */
  const small = new Set<string>();
  /** Functions that give something back, perhaps another function. */
  const giving = new Set<string>();
  /** Names that an import with a star brings. */
  const given = new Set<string>();
  let hidden = false;
  every(beside, (n) => {
    if ((n.k === 'from' && n.names === '*') || (n.k === 'name' && n.name === 'exec')) hidden = true;
  });
  every(body, (n) => {
    if (n.k === 'def') every(n.body, (s) => s.k === 'return' && s.value && giving.add(n.name));
    if (n.k === 'def' && n.async) later.add(n.name);
    if (n.k === 'def' && n.marks.some((e) => e.k === 'call' && (e.fn.k === 'attr' || e.fn.k === 'name') && e.fn.name === 'asm_pio')) small.add(n.name);
    // `from microbit import *` begins nearly every program of a micro:bit, and what it brings is known.
    const brought = n.k === 'from' && n.names === '*' && family === 'microbit' && own(n.path) === undefined ? libraries(family).get(n.path) : undefined;
    if (brought) for (const name of brought.open().keys()) given.add(name);
    // Names may come from somewhere we cannot see.
    else if ((n.k === 'from' && n.names === '*') || (n.k === 'name' && ['exec', 'globals', 'execfile', 'locals'].includes(n.name))) hidden = true;
  });

  every(body, (n) => {
    if (n.k === 'expr') alone(n.value, later, warn);
    // `button.when_pressed = led.on()` and `pin.irq(handler=pressed())`: the name of the function is wanted.
    const now = (v: Expr, way: (what: string) => string): void => {
      const what = v.k === 'call' ? called(v) : undefined;
      if (what && !giving.has(what)) warn(v.at, `Parantezle yazınca ${what} hemen, bir kez çalışır. Parantezsiz yaz: ${way(what)}`, `With brackets ${what} runs right now and only once. Write it without them: ${way(what)}`);
    };
    if (n.k === 'assign') for (const to of n.targets) if (to.k === 'attr' && to.name.startsWith('when_')) now(n.value, (what) => `${to.name} = ${what}`);
    if (n.k === 'call') {
      const irq = n.fn.k === 'attr' && n.fn.name === 'irq';
      n.args.forEach((arg, i) => {
        if (arg.name === 'handler' || arg.name === 'callback') now(arg.value, (what) => `${arg.name}=${what}`);
        else if (irq && i === 0 && !arg.name && !arg.star) now(arg.value, (what) => `irq(${what}, ...)`);
      });
    }
    const paths = n.k === 'import' ? n.names : n.k === 'from' ? [{ path: n.path, at: n.at }] : [];
    for (const { path, at } of paths) {
      const mine = own(path);
      if (mine) continue;
      if (path.startsWith('.') && mine === undefined) {
        const names = n.k === 'from' && n.names !== '*' ? n.names.map((x) => x.name).join(', ') : '*';
        const flat = path.replace(/^\.+/, '');
        const line = flat ? `from ${flat} import ${names}` : `import ${names}`;
        warn(at, `Başı nokta olan import yalnız bir paketin, yani içinde __init__.py olan bir klasörün dosyalarında çalışır. Burada noktasız yaz: ${line}`, `An import that starts with a point only works in the files of a package, which is a folder with an __init__.py. Write it without the point here: ${line}`);
        continue;
      }
      if (mine === false) {
        warn(at, `${path} modülü bu dosyaların arasında yok.`, `The module ${path} is not among these files.`);
        continue;
      }
      if (libraries(family).has(path) && !missing(path, family)) continue;
      const [name] = path.split('.') as [string];
      const why = missing(name, family);
      if (why) warn(at, why.tr, why.en);
      else if (!libraries(family).has(name)) {
        const near = meant(name, libraries(family).keys());
        warn(at, `${name} adında bir modül bilinmiyor.${near.tr} Kendi modülünse ${name}.py adında bir dosya ekle.`, `No module called ${name} is known.${near.en} If it is a module of your own, add a file called ${name}.py.`);
      }
    }
  });

  if (family === 'microbit') unasked(body, warn);

  if (!hidden) {
    const all = [...codes(code)];
    const known = new Set([...builtins(), ...given, '__name__', '__file__', '__doc__', '__annotations__', '__package__', '__path__']);
    for (const c of [...all, ...(besideCode ? codes(besideCode) : [])]) for (let i = 0; i < c.ops.length; i += 2) if (c.ops[i] === Op.GSTORE) known.add(c.globals[c.ops[i + 1]!]!);
    const told = new Set<string>();
    for (const c of all) {
      if (small.has(c.name)) continue;
      const own = new Set<string>();
      for (let i = 0; i < c.ops.length; i += 2) {
        const arg = c.ops[i + 1]!;
        if (c.ops[i] === Op.NSTORE) own.add(c.names[arg]!);
        if (c.ops[i] !== Op.GLOAD) continue;
        const name = c.globals[arg]!;
        if (known.has(name) || own.has(name) || told.has(name)) continue;
        told.add(name);
        const { tr, en } = unknown(name, [...c.locals, ...known]);
        warn(c.spots[i / 2]!, tr, en);
      }
    }
  }
  return out.sort((a, b) => a.line - b.line || a.col - b.col);
}

/** What a call without values calls: `led.on` for `led.on()`. */
function called(v: Extract<Expr, { k: 'call' }>): string | undefined {
  const { fn } = v;
  if (v.args.length) return undefined;
  return fn.k === 'name' ? fn.name : fn.k === 'attr' && fn.of.k === 'name' ? `${fn.of.name}.${fn.name}` : undefined;
}

/** `if button_a.is_pressed:` is true for ever. On a micro:bit all of these words are functions; elsewhere, as in gpiozero, some are values. */
function unasked(body: readonly Stat[], warn: (at: Spot, tr: string, en: string) => void): void {
  /** Called, or handed on under another name. */
  const fine = new Set<Expr>();
  every(body, (n) => {
    if (n.k === 'call') for (const e of [n.fn, ...n.args.map((a) => a.value)]) fine.add(e);
    if (n.k === 'assign' || n.k === 'expr') fine.add(n.value);
    if (n.k !== 'attr' || fine.has(n) || n.of.k !== 'name' || !/^(?:is|was)_(?:pressed|touched|gesture|event|calibrated|playing|on)$/.test(n.name)) return;
    const name = `${n.of.name}.${n.name}`;
    warn(n.at, `${name} parantezsiz yazılınca soru sorulmaz ve koşul hep doğru sayılır. Çağırmak için sonuna parantez gerekir: ${name}()`, `Without brackets ${name} asks nothing, and the condition is always true. It needs brackets to be called: ${name}()`);
  });
}

/** A value that stands on a line of its own and does nothing. */
function alone(v: Expr, later: ReadonlySet<string>, warn: (at: Spot, tr: string, en: string) => void): void {
  if (v.k === 'compare' && v.rest.length === 1 && v.rest[0]!.op === '==' && (v.first.k === 'name' || v.first.k === 'attr' || v.first.k === 'index')) {
    warn(v.rest[0]!.at, '== iki değeri karşılaştırır ve burada hiçbir şey yapmaz. Değer vermek için tek = yazılır.', '== compares two values and does nothing here. A single = gives a value.');
  } else if (v.k === 'attr') {
    const name = v.of.k === 'name' ? `${v.of.name}.${v.name}` : v.name;
    warn(v.at, `${name} tek başına hiçbir şey yapmaz. Çağırmak için sonuna parantez gerekir: ${name}()`, `${name} does nothing on its own. It needs brackets to be called: ${name}()`);
  } else if (v.k === 'call') {
    const { fn } = v;
    const own = fn.k === 'name' && later.has(fn.name) ? fn.name : fn.k === 'attr' && fn.of.k === 'name' && /^u?asyncio$/.test(fn.of.name) && /^(sleep|sleep_ms|gather|wait_for|wait_for_ms)$/.test(fn.name) ? `${fn.of.name}.${fn.name}` : undefined;
    if (own) warn(v.at, `${own}(...) tek başına çalışmaz. Önüne await yaz: await ${own}(...)`, `${own}(...) does not run on its own. Write await in front of it: await ${own}(...)`);
  }
}

/** The names that a program gives values to outside of its functions, in their order. */
export function variables(body: readonly Stat[]): string[] {
  const out = new Set<string>();
  const target = (e: Expr): void => {
    if (e.k === 'name') out.add(e.name);
    else if (e.k === 'tuple' || e.k === 'list') e.items.forEach(target);
    else if (e.k === 'star') target(e.value);
  };
  const go = (list: readonly Stat[]): void => {
    for (const s of list) {
      if (s.k === 'assign') s.targets.forEach(target);
      else if (s.k === 'change') target(s.target);
      else if (s.k === 'for') target(s.target);
      else if (s.k === 'with') s.items.forEach((i) => i.target && target(i.target));
      if (s.k === 'if') go([...s.yes, ...s.no]);
      else if (s.k === 'while' || s.k === 'for') go([...s.body, ...s.otherwise]);
      else if (s.k === 'with') go(s.body);
      else if (s.k === 'try') go([...s.body, ...s.catches.flatMap((c) => c.body), ...s.otherwise, ...s.last]);
    }
  };
  go(body);
  return [...out];
}

/** Everything in a program, from the outside in. */
export function every(node: unknown, see: (n: Stat | Expr) => void): void {
  if (Array.isArray(node)) {
    for (const n of node) every(n, see);
    return;
  }
  if (typeof node !== 'object' || node === null) return;
  if ('k' in node) {
    see(node as Stat | Expr);
    if (node.k === 'const') return;
  }
  for (const v of Object.values(node)) if (typeof v === 'object') every(v, see);
}

function* codes(code: Code): Iterable<Code> {
  yield code;
  for (const c of code.consts) if (typeof c === 'object' && c !== null && 'ops' in c) yield* codes(c as Code);
}
