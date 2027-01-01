import { getItem } from '../operate.ts';
import { caller, general, repr, str } from '../show.ts';
import { Later } from '../later.ts';
import type { Runner } from '../runner.ts';
import { Bound, Class, Dict, era, Exc, Float, Fn, idOf, Instance, isInt, Iter, KEY_ERROR, MemoryView, METHOD, Module, Native, NONE, NumberList, PySet, OBJECT, OS_ERROR, raise, Tuple, TYPE, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { EXCEPTION_GROUP, fileOf, groupOf, say } from './errors.ts';

/** How Python 3 shows values, and how it puts them into a text. */

/** The shortest text that means the same number, as `repr(0.1)` gives it. */
export function floatText(v: number): string {
  if (Number.isNaN(v)) return 'nan';
  if (!Number.isFinite(v)) return v > 0 ? 'inf' : '-inf';
  if (v === 0) return Object.is(v, -0) ? '-0.0' : '0.0';
  // JavaScript finds the same digits, but goes over to the short form elsewhere.
  const [, sign, digits, power] = /^(-?)(.*)e(.*)$/.exec(v.toExponential())! as unknown as [string, string, string, string];
  const n = Number(power);
  if (n < -4 || n >= 16) return `${sign}${digits}e${n < 0 ? '-' : '+'}${String(Math.abs(n)).padStart(2, '0')}`;
  const plain = digits.replace('.', '');
  if (n < 0) return `${sign}0.${'0'.repeat(-n - 1)}${plain}`;
  return `${sign}${plain.slice(0, n + 1).padEnd(n + 1, '0')}.${plain.slice(n + 1) || '0'}`;
}

/** An address as a computer with 64 bits has them. */
const at = (v: object): string => `0x${(0x7f9c_0000_0000 + idOf(v)).toString(16)}`;

/** `__main__.Lamp`, or only `int` for what belongs to the language. */
export const fullName = (c: Class): string => {
  const from = c.attrs.get('__module__');
  return typeof from === 'string' && from !== 'builtins' ? `${from}.${c.name}` : c.name;
};
const NAMES: Record<string, string> = { bound_method: 'method', function: 'function', iterator: 'iterator', dict_view: 'dict_keys' };
/** What `type(v).__name__` gives. */
export const className = (v: Value): string => (v instanceof Native ? 'builtin_function_or_method' : NAMES[typeOf(v).name] ?? typeOf(v).name);

const nameOf = (fn: Value): string => (fn instanceof Fn ? `${fn.home?.cls ? `${fn.home.cls.name}.` : ''}${fn.code.name}` : fn instanceof Native ? fn.way.name : str(fn));

function shown(v: Value): string | undefined {
  if (v instanceof Float) return floatText(v.v);
  if (v instanceof Exc) return `${v.cls.name}(${v.args.map(repr).join(', ')})`;
  if (v instanceof Instance && v.native instanceof PySet) return `${v.cls.name}(${v.native.map.size ? `{${[...v.native.map.values()].map(repr).join(', ')}}` : ''})`;
  if (v instanceof Instance) return v.native !== undefined && !(v.native instanceof Instance) ? undefined : `<${fullName(v.cls)} object at ${at(v)}>`;
  if (v instanceof Dict && v.ordered) return `OrderedDict(${v.size ? `[${v.pairs().map(repr).join(', ')}]` : ''})`;
  if (v instanceof Class) return v.meta?.attrs.has('__iter__') ? `<enum '${v.name}'>` : `<class '${v === METHOD ? 'method' : fullName(v)}'>`;
  if (v instanceof Fn) return `<function ${nameOf(v)} at ${at(v)}>`;
  if (v instanceof Native) return `<built-in function ${v.way.name}>`;
  if (v instanceof Bound) return v.fn instanceof Native ? `<built-in method ${v.fn.way.name} of ${className(v.self)} object at ${at(v)}>` : `<bound method ${nameOf(v.fn)} of ${repr(v.self)}>`;
  if (v instanceof Module) return `<module '${v.name}'${((file) => (file ? ` from '${file}'` : v.get('__file__') === null ? ' (namespace)' : ' (built-in)'))(fileOf(v))}>`;
  if (v instanceof MemoryView) return `<memory at ${at(v)}>`;
  if (v instanceof NumberList && (v.code === 'f' || v.code === 'd')) return `array('${v.code}'${v.data.length ? `, [${Array.from(v.data as Float64Array, floatText).join(', ')}]` : ''})`;
  if (v instanceof Iter) return `<iterator object at ${at(v)}>`;
  return undefined;
}

/** The words of an exception, without its name. */
function words(e: Exc): string {
  const { args } = e;
  if (!args.length) return '';
  if (e.cls.is(KEY_ERROR) && args.length === 1) return repr(args[0]);
  if (e.cls.is(OS_ERROR) && (args.length === 2 || args.length === 3)) return `[Errno ${str(args[0])}] ${str(args[1])}${args.length > 2 && args[2] !== null ? `: ${repr(args[2])}` : ''}`;
  if (e.cls.name === 'UnicodeDecodeError' && args.length === 5) return `'${str(args[0])}' codec can't decode byte 0x${Number((args[1] as { data: Uint8Array }).data[Number(args[2])]).toString(16)} in position ${str(args[2])}: ${str(args[4])}`;
  if (e.cls.is(EXCEPTION_GROUP)) return `${str(args[0])} (${groupOf(e).length} sub-exception${groupOf(e).length === 1 ? '' : 's'})`;
  return args.length === 1 ? str(args[0]) : repr(new Tuple(args));
}

// ---- format(), f-strings and str.format

const SPEC = /^(?:([\s\S])?([<>=^]))?([+\- ])?(z)?(#)?(0)?(\d+)?([,_])?(?:\.(\d+))?([\s\S])?$/u;

/** A dot or a dash between every three digits, or four with a base of two. */
const grouped = (s: string, sign: string, each: number): string => s.replace(each === 3 ? /\B(?=(\d{3})+$)/g : /\B(?=([\da-fA-F]{4})+$)/g, sign);

function format(v: Value, spec: string): string {
  if (v instanceof Instance) {
    const own = v.cls.find('__format__');
    if (own !== undefined && own !== OBJECT.more?.get('__format__') && caller.call) return str(caller.call(own, [v, spec]));
  }
  if (!spec) return str(v);
  if (v instanceof Instance && v.native !== undefined) v = v.native;
  const type = typeOf(v).name;
  if (!isInt(v) && !(v instanceof Float) && typeof v !== 'string') return raise(TYPE_ERROR, `unsupported format string passed to ${v === null ? NONE.name : type}.__format__`);
  const m = SPEC.exec(spec) ?? raise(VALUE_ERROR, spec.length > 1 ? 'Invalid format specifier' : `Unknown format code '${spec}' for object of type '${type}'`);
  const [, ownFill, ownAlign, sign, , sharp, zero, wide, group, places, code = ''] = m;
  const width = Number(wide ?? 0);
  const align = ownAlign ?? (zero !== undefined ? (typeof v === 'string' ? '<' : '=') : typeof v === 'string' ? '<' : '>');
  const fill = ownFill ?? (zero !== undefined ? '0' : ' ');
  const digits = places === undefined ? undefined : Number(places);
  const wrong = (): never => raise(VALUE_ERROR, `Unknown format code '${code}' for object of type '${type}'`);
  const put = (front: string, body: string): string => {
    const room = width - Array.from(front + body).length;
    if (room <= 0) return front + body;
    if (align === '=') return front + fill.repeat(room) + body;
    const left = align === '>' ? room : align === '^' ? room >> 1 : 0;
    return fill.repeat(left) + front + body + fill.repeat(room - left);
  };
  if (typeof v === 'string') {
    if (code && code !== 's') wrong();
    if (sign) raise(VALUE_ERROR, 'Sign not allowed in string format specifier');
    if (ownAlign === '=') raise(VALUE_ERROR, "'=' alignment not allowed in string format specifier");
    if (group) raise(VALUE_ERROR, `Cannot specify '${group}' with 's'.`);
    return put('', digits === undefined ? v : Array.from(v).slice(0, digits).join(''));
  }
  const front = (negative: boolean): string => (negative ? '-' : sign === '+' || sign === ' ' ? sign : '');
  if (v instanceof Float || (code && 'eEfFgG%'.includes(code))) {
    if (code && !'eEfFgGn%'.includes(code)) wrong();
    const n = v instanceof Float ? v.v : Number(v);
    const abs = Math.abs(n);
    let body: string;
    if (!Number.isFinite(n)) body = Number.isNaN(n) ? 'nan' : 'inf';
    else if (!code && digits === undefined) body = floatText(abs);
    // Without a letter it is like g, but a whole number keeps its .0
    else if (!code) body = ((g) => (/[.e]/.test(g) || g.length > digits! ? g : `${g}.0`))(general(abs, digits!));
    else if (code === '%') body = `${exact(abs * 100, digits ?? 6)}%`;
    else if (/f/i.test(code)) body = exact(abs, digits ?? 6);
    else if (/e/i.test(code)) body = abs.toExponential(digits ?? 6).replace(/e([+-])(\d)$/, 'e$10$2');
    else body = general(abs, digits ?? 6, sharp !== undefined);
    if (code === '%' && !Number.isFinite(n)) body += '%';
    if (group) body = body.replace(/^\d+/, (x) => grouped(x, group, 3));
    if (code && code === code.toUpperCase()) body = body.toUpperCase();
    return put(front(n < 0 || Object.is(n, -0)), body);
  }
  if (code && !'bcdnoxX'.includes(code)) wrong();
  if (digits !== undefined) raise(VALUE_ERROR, 'Precision not allowed in integer format specifier');
  const n = BigInt(v as number);
  if (code === 'c') return ownAlign ? put('', String.fromCodePoint(Number(n))) : String.fromCodePoint(Number(n)).padEnd(width);
  const base = code === 'b' ? 2 : code === 'o' ? 8 : /x/i.test(code) ? 16 : 10;
  let body = (n < 0n ? -n : n).toString(base);
  if (group) body = grouped(body, group, base === 10 ? 3 : 4);
  if (code === 'X') body = body.toUpperCase();
  return put(front(n < 0n) + (sharp && base !== 10 ? `0${code}` : ''), body);
}

/** A positive number with so many places. It counts what the number really is, and an exact half goes to the even neighbour. */
export function exact(v: number, digits: number): string {
  if (v >= 1e21) return `${BigInt(v)}${digits ? `.${'0'.repeat(digits)}` : ''}`;
  const most = Math.min(100, digits);
  const long = v.toFixed(Math.min(100, most + 50));
  const cut = long.length - (Math.min(100, most + 50) - most);
  const down = long.slice(0, cut).replace(/\.$/, '');
  return /^\.?50*$/.test(long.slice(cut)) && Number(down.at(-1)) % 2 === 0 ? down : v.toFixed(most);
}

/** The way from a value to one of its parts: `.name[2]`. */
function part(v: Value, path: string): Value {
  const m = (caller as { machine?: Runner }).machine;
  for (const [, name, key] of path.matchAll(/\.([^.[]+)|\[([^\]]+)\]/g)) {
    if (!m) return v;
    const next: Value = name === undefined ? getItem(m, v, /^\d+$/.test(key!) ? Number(key) : key) : m.attr(v, name);
    // Something with code of its own behind it: its result is needed at once.
    v = next instanceof Later ? m.soon(next) : next;
  }
  return v;
}

/** What `type(v)` and `v.__class__` are called when somebody asks for `__name__`. */
export const nameOfClass = (c: Class): string => (c === TYPE ? 'type' : NAMES[c.name] ?? c.name);

Object.assign(era, { say, repr: shown, words, format, part });
