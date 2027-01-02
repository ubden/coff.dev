import { evenly } from '../decimals.ts';
import { Bound, Bytes, Class, Dict, DictView, digits, ELLIPSIS, era, Exc, Float, Fn, idOf, INDEX_ERROR, Instance, isInt, Iter, KEY_ERROR, MemoryView, Module, Native, NOT_IMPLEMENTED, NOT_IMPLEMENTED_ERROR, NumberList, OS_ERROR, PySet, raise, Range, RUNTIME_ERROR, Slice, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Named, type Value } from './value.ts';

/** Calls a function of the program from inside of another job. Without an answer the object is shown in the plain way. Not there while nothing runs: then `machine` is the one whose values are looked at. */
export const caller: { call?: ((fn: Value, args: Value[]) => Value) | undefined; family?: string | undefined; machine?: unknown } = {};

/** Names of the errors of the system, as `OSError` shows them. */
export const ERRNO: Record<string, number> = {
  EPERM: 1, ENOENT: 2, EIO: 5, EBADF: 9, EAGAIN: 11, ENOMEM: 12, EACCES: 13, EEXIST: 17, ENODEV: 19, ENOTDIR: 20, EISDIR: 21, EINVAL: 22, ENOSPC: 28, EOPNOTSUPP: 95, EADDRINUSE: 98, ECONNABORTED: 103, ECONNRESET: 104, ENOBUFS: 105, ENOTCONN: 107, ETIMEDOUT: 110, ECONNREFUSED: 111, EHOSTUNREACH: 113, EALREADY: 114, EINPROGRESS: 115,
};
/** The ESP32 has other numbers for some of them. */
const ESP32_ERRNO = { ...ERRNO, EADDRINUSE: 112, ECONNABORTED: 113, ETIMEDOUT: 116, EHOSTUNREACH: 118, EINPROGRESS: 119, EALREADY: 120, ENOTCONN: 128 };
export const errnos = (family: string | undefined): Record<string, number> => (family === 'esp32' ? ESP32_ERRNO : ERRNO);
export const errorName = (n: Value, family = caller.family): string | undefined => Object.entries(errnos(family)).find(([, v]) => v === n)?.[0];

// ---- numbers

/** A number as `%.{digits}g` of C writes it. */
export function general(v: number, digits: number, keep = false): string {
  const p = Math.max(1, digits);
  if (v === 0) return `${Object.is(v, -0) ? '-' : ''}0${keep && p > 1 ? `.${'0'.repeat(p - 1)}` : ''}`;
  const power = Number(/e([+-]\d+)$/.exec(v.toExponential(Math.min(100, p - 1)))![1]);
  const trim = (s: string) => (keep || !s.includes('.') ? s : s.replace(/\.?0+$/, ''));
  if (power < -4 || power >= p) return exponent(trim(v.toExponential(Math.min(100, p - 1)).replace(/e.*/, '')), power);
  return trim(v.toFixed(Math.min(100, p - 1 - power)));
}
const exponent = (digits: string, power: number): string => `${digits}e${power < 0 ? '-' : '+'}${String(Math.abs(power)).padStart(2, '0')}`;

const strange = (v: number): string | undefined => (Number.isNaN(v) ? 'nan' : v === Infinity ? 'inf' : v === -Infinity ? '-inf' : undefined);

/** A float as `print` shows it: seven digits are all that 32 bits hold. */
export function floatText(v: number): string {
  const odd = strange(v);
  if (odd) return odd;
  const t = general(v, 7);
  return /[.e]/.test(t) ? t : `${t}.0`;
}

// ---- texts

/** A text in quotes, the way a program would write it. */
export function quoted(s: string): string {
  const q = s.includes("'") && !s.includes('"') ? '"' : "'";
  const out = q + s.replace(/[\\'"\x00-\x1f\x7f-\x9f]/g, (c) => (c === '\\' ? '\\\\' : c === "'" || c === '"' ? (c === q ? `\\${c}` : c) : c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : `\\x${c.charCodeAt(0).toString(16).padStart(2, '0')}`)) + q;
  // Python 3 also writes out what nobody can see, such as a space without width.
  return era.three ? out.replace(/[\p{C}\p{Z}]/gu, (c) => (c === ' ' ? c : ((n) => (n < 256 ? `\\x${n.toString(16)}` : n < 65536 ? `\\u${n.toString(16).padStart(4, '0')}` : `\\U${n.toString(16).padStart(8, '0')}`))(c.codePointAt(0)!))) : out;
}

function bytesText(data: Uint8Array): string {
  let s = '';
  const q = data.includes(39) && !data.includes(34) ? '"' : "'";
  for (const b of data) {
    const c = String.fromCharCode(b);
    s += c === '\\' || c === q ? `\\${c}` : b >= 32 && b < 127 ? c : c === '\n' ? '\\n' : c === '\r' ? '\\r' : c === '\t' ? '\\t' : `\\x${b.toString(16).padStart(2, '0')}`;
  }
  return `b${q}${s}${q}`;
}

let deep = 0;
/** Goes into a list inside of a list, but not without end. */
function inside(work: () => string): string {
  if (++deep > 60) {
    deep = 0;
    if (caller.call) raise(RUNTIME_ERROR, 'maximum recursion depth exceeded');
    return '...';
  }
  const s = work();
  deep = Math.max(0, deep - 1);
  return s;
}
const list = (items: Iterable<Value>): string => inside(() => Array.from(items, repr).join(', '));

/** What is being shown right now. */
const begun: Value[] = [];
/** Python 3 writes `[...]` where a list comes up inside of itself. MicroPython goes round and round until it gives up. */
function once(v: Value, dots: string, work: () => string): string {
  if (!era.three) return work();
  if (begun.includes(v)) return dots;
  begun.push(v);
  try {
    return work();
  } finally {
    begun.pop();
  }
}

/** The words of an exception, without its name. */
export function excText(e: Exc): string {
  if (era.three) return era.words(e);
  if (e.args.length === 0) return '';
  if (e.cls.is(OS_ERROR) && e.args.length < 3) {
    const name = errorName(e.args[0]);
    if (name) return `[Errno ${String(e.args[0])}] ${name}${e.args.length > 1 ? `: ${str(e.args[1])}` : ''}`;
  }
  return e.args.length === 1 ? str(e.args[0]) : repr(new Tuple(e.args));
}

const text = (v: Value): string => (typeof v === 'string' ? v : raise(TYPE_ERROR, `can't convert '${typeOf(v).name}' object to str implicitly`));

/** An object as its own `__str__` or `__repr__` shows it. */
function shown(v: Instance, names: string[]): string | undefined {
  for (const name of names) {
    const f = v.cls.find(name);
    if (f === undefined) continue;
    if (caller.call) {
      const words = caller.call(f, [v]);
      if (words === undefined) continue;
      return text(words);
    }
    if (f instanceof Native) return text(f.run(caller.machine as never, v as never));
  }
  return undefined;
}

/** What `str(v)` and `print(v)` show. */
export function str(v: Value): string {
  if (typeof v === 'string') return v;
  if (v instanceof Instance) {
    const own = shown(v, ['__str__', '__repr__']);
    if (own !== undefined) return own;
    if (v instanceof Exc) return excText(v);
    if (v.native !== undefined && !(era.three && v.native instanceof PySet)) return str(v.native);
  }
  return repr(v);
}

/** What `repr(v)` shows: the way a program would write it. */
export function repr(v: Value): string {
  switch (typeof v) {
    case 'string': return quoted(v);
    case 'number': case 'bigint': return String(v);
    case 'boolean': return v ? 'True' : 'False';
    case 'undefined': return '';
  }
  if (v === null) return 'None';
  if (era.three) {
    const own = v instanceof Instance ? shown(v, ['__repr__']) : undefined;
    const text = own ?? era.repr(v);
    if (text !== undefined) return text;
  }
  if (v instanceof Float) return floatText(v.v);
  if (Array.isArray(v)) return once(v, '[...]', () => `[${list(v)}]`);
  if (v instanceof Tuple) {
    const { fields, name } = v.cls ?? {};
    if (fields) return inside(() => `${name}(${v.items.map((x, i) => `${fields[i]}=${repr(x)}`).join(', ')})`);
    return `(${list(v.items)}${v.items.length === 1 ? ',' : ''})`;
  }
  if (v instanceof Dict) {
    const pairs = once(v, '...', () => inside(() => Array.from(v.map.values(), ([k, x]) => `${repr(k)}: ${repr(x)}`).join(', ')));
    return v.ordered ? `OrderedDict({${pairs}})` : `{${pairs}}`;
  }
  if (v instanceof PySet) {
    const items = v.map.size ? `{${list(v.map.values())}}` : '';
    return v.frozen ? `frozenset(${items})` : items || 'set()';
  }
  if (v instanceof Instance) {
    const own = shown(v, ['__repr__']);
    if (own !== undefined) return own;
    if (v instanceof Exc) return `${v.cls.name}(${list(v.args)}${v.args.length === 1 ? ',' : ''})`;
    if (v.native !== undefined && !(v.native instanceof Instance)) return repr(v.native);
    // What is on a micro:bit itself has no address: `<MicroBitDisplay>`.
    if (era.school && v.cls.name.startsWith('MicroBit')) return `<${v.cls.name}>`;
    return `<${v.cls.name} object at ${idOf(v).toString(16)}>`;
  }
  if (v instanceof Bytes) return v.fixed ? bytesText(v.data) : `bytearray(${bytesText(v.data)})`;
  if (v instanceof NumberList) return `array('${v.code}'${v.data.length ? `, [${Array.from(v.data as ArrayLike<number | bigint>, (n) => (v.code === 'f' || v.code === 'd' ? floatText(Number(n)) : String(n))).join(', ')}]` : ''})`;
  if (v instanceof Class) return `<class '${v.name}'>`;
  if (v instanceof Fn) return `<function ${v.code.name} at 0x${idOf(v).toString(16)}>`;
  if (v instanceof Native) return '<function>';
  if (v instanceof Bound) return '<bound_method>';
  if (v instanceof Module) return `<module '${v.name}'>`;
  if (v instanceof Range) return `range(${v.start}, ${v.stop}${v.step === 1 ? '' : `, ${v.step}`})`;
  if (v instanceof DictView) return `dict_${v.kind}([${list(v.list())}])`;
  if (v instanceof Slice) return `slice(${repr(v.start)}, ${repr(v.stop)}, ${repr(v.step)})`;
  if (v instanceof MemoryView) return '<memoryview>';
  if (v instanceof Iter) return '<iterator>';
  if (v === ELLIPSIS) return 'Ellipsis';
  if (v === NOT_IMPLEMENTED) return 'NotImplemented';
  const own = (v as { show?: () => string }).show?.();
  return own ?? `<${typeOf(v).name}>`;
}

/** Microseconds it takes to write these values, about: a chip without a unit for floats has to work long for each digit. */
export function writing(values: readonly Value[]): number {
  let us = 0;
  // Each decimal digit of a large number means one division of all of it.
  for (const v of values) us += v instanceof Float ? 50 : typeof v === 'string' ? 3 : typeof v === 'object' && v !== null ? 30 : typeof v === 'bigint' ? 10 + digits(v) ** 2 * 0.5 : 8;
  return us;
}

// ---- format(), str.format() and f-strings

const SPEC = /^(?:([\s\S])?([<>=^]))?([+\- ])?(#)?(0)?(\d+)?([,_])?(?:\.(\d+))?([\s\S])?$/u;

const pad = (s: string, sign: number, width: number, align: string, fill: string): string => {
  const room = width - Array.from(s).length;
  if (room <= 0) return s;
  if (align === '=') return s.slice(0, sign) + fill.repeat(room) + s.slice(sign);
  const left = align === '>' ? room : align === '^' ? room >> 1 : 0;
  return fill.repeat(left) + s + fill.repeat(room - left);
};

/** A number with a point in one of the ways of C: e, f, g, %. */
function floatForm(v: number, type: string, digits: number, sharp: boolean): string {
  const odd = strange(v);
  const big = type !== '%' && type === type.toUpperCase();
  let s: string;
  if (odd) s = odd;
  else if (type === '%') s = `${(v * 100).toFixed(digits)}%`;
  else if (/f/i.test(type)) s = Math.abs(v) < 1e21 ? (caller.family === 'linux' && digits <= 20 ? evenly(v, digits) : v.toFixed(digits)) : `${BigInt(Math.round(v))}${digits ? `.${'0'.repeat(digits)}` : ''}`;
  else if (/e/i.test(type)) s = exponent(...((m) => [m[1]!, Number(m[2])] as const)(/^(.*)e(.*)$/.exec(v.toExponential(digits))!));
  else s = general(v, digits, sharp);
  return big ? s.toUpperCase() : s;
}

/** Puts a value into a text in the wished form: `:>8`, `.2f`, `04d`. */
export function format(v: Value, spec: string): string {
  if (era.three) return era.format(v, spec);
  if (!spec) return str(v);
  const m = SPEC.exec(spec) ?? raise(VALUE_ERROR, 'invalid format specifier');
  const zero = m[5] !== undefined;
  const align = m[2] ?? (zero ? '=' : undefined);
  const fill = m[1] ?? (zero && m[2] === undefined ? '0' : zero ? '0' : ' ');
  const width = Number(m[6] ?? 0);
  const digits = m[8] === undefined ? undefined : Number(m[8]);
  const type = m[9] ?? '';
  const wrong = (): never => raise(VALUE_ERROR, `unknown format code '${type}' for object of type '${typeOf(v).name}'`);
  if (v instanceof Instance && v.native !== undefined) v = v.native;
  if (isInt(v) || v instanceof Float) {
    const float = v instanceof Float;
    if (type === 's' || (float && type && 'bcdnoxX'.includes(type) && type !== 'n') || (type && !'bcdnoxXeEfFgG%'.includes(type))) wrong();
    let body: string;
    let front = '';
    if (float || (type && 'eEfFgG%'.includes(type))) {
      const n = v instanceof Float ? v.v : Math.fround(Number(v));
      if (n < 0 || Object.is(n, -0)) front = '-';
      // Without a letter a float comes out as print shows it, but with six digits.
      body = floatForm(Math.abs(n), type === 'n' ? 'g' : type || 'g', digits ?? 6, m[4] !== undefined);
      if (!type && digits === undefined && /^\d+$/.test(body)) body += '.0';
    } else {
      const n = BigInt(v as number);
      if (type === 'c') return pad(String.fromCodePoint(Number(n)), 0, width, align ?? '<', fill);
      if (n < 0n) front = '-';
      const base = type === 'b' ? 2 : type === 'o' ? 8 : /x/i.test(type) ? 16 : 10;
      body = (n < 0n ? -n : n).toString(base);
      if (m[7]) body = body.replace(base === 10 || m[7] === ',' ? /\B(?=(\d{3})+$)/g : /\B(?=([\da-f]{4})+$)/g, m[7]);
      if (type === 'X') body = body.toUpperCase();
      if (m[4] && base !== 10) front += type === 'b' ? '0b' : type === 'o' ? '0o' : type === 'X' ? '0X' : '0x';
    }
    if (!front.startsWith('-') && (m[3] === '+' || m[3] === ' ')) front = m[3] + front;
    return pad(front + body, front.length, width, align ?? '>', fill);
  }
  if (typeof v !== 'string') raise(TYPE_ERROR, `can't convert '${typeOf(v).name}' object to str implicitly`);
  if (type && type !== 's') wrong();
  if (align === '=' && m[2]) raise(VALUE_ERROR, "'=' alignment not allowed in string format specifier");
  const s = digits === undefined ? v : Array.from(v).slice(0, digits).join('');
  return pad(s, 0, width, align === '=' || !align ? '<' : align, fill);
}

/** `'...{}...'.format(...)`. */
export function formatAll(pattern: string, values: readonly Value[], named: Named | undefined): string {
  let next = 0;
  let counted: 'by itself' | 'by number' | undefined;
  const count = (how: 'by itself' | 'by number') => {
    if (counted && counted !== how) raise(VALUE_ERROR, how === 'by itself' ? "can't switch from manual field specification to automatic field numbering" : "can't switch from automatic field numbering to manual field specification");
    counted = how;
  };
  const field = (name: string): Value => {
    const dot = name.search(/[.[]/);
    if (dot >= 0) return era.three ? era.part(field(name.slice(0, dot)), name.slice(dot)) : raise(NOT_IMPLEMENTED_ERROR, 'attributes not supported');
    if (name && !/^\d+$/.test(name)) return named?.has(name) ? named.get(name) : raise(KEY_ERROR, name);
    count(name ? 'by number' : 'by itself');
    const i = name ? Number(name) : next++;
    return i < values.length ? values[i] : raise(INDEX_ERROR, era.three ? `Replacement index ${i} out of range for positional args tuple` : 'tuple index out of range');
  };
  const work = (s: string): string => {
    let out = '';
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (c === '}') {
        if (s[i + 1] !== '}') raise(VALUE_ERROR, "single '}' encountered in format string");
        out += '}';
        i++;
      } else if (c !== '{') out += c;
      else if (s[i + 1] === '{') {
        out += '{';
        i++;
      } else {
        let depth = 1;
        const from = ++i;
        for (; i < s.length && depth; i++) depth += s[i] === '{' ? 1 : s[i] === '}' ? -1 : 0;
        if (depth) raise(VALUE_ERROR, "unmatched '{' in format");
        const m = /^([^!:]*)(?:!(.))?(?::([\s\S]*))?$/.exec(s.slice(from, --i)) ?? raise(VALUE_ERROR, 'bad conversion specifier');
        const v = field(m[1]!);
        if (m[2] && m[2] !== 'r' && m[2] !== 's' && !(m[2] === 'a' && era.three)) raise(VALUE_ERROR, 'unknown conversion specifier');
        const spec = m[3]?.includes('{') ? work(m[3]) : (m[3] ?? '');
        out += format(m[2] === 'r' || m[2] === 'a' ? repr(v) : m[2] === 's' ? str(v) : v, spec);
      }
    }
    return out;
  };
  return work(pattern);
}

/** `'%d %s' % (1, 'a')`. */
export function percent(pattern: string, right: Value, bytes = false): string {
  const values = right instanceof Tuple ? right.items : [right];
  const dict = right instanceof Dict ? right : undefined;
  let next = 0;
  let byName = false;
  const take = (): Value => (next < values.length ? values[next++] : raise(TYPE_ERROR, 'format string needs more arguments'));
  const out = pattern.replace(/%(?:\(([^)]*)\))?([-+ #0]*)(\*|\d+)?(?:\.(\*|\d+))?([\s\S]?)/g, (_, name?: string, flags = '', width?: string, digits?: string, type = '') => {
    if (type === '%') return '%';
    if (!type) raise(VALUE_ERROR, 'incomplete format');
    const wide = width === '*' ? Number(take()) : Number(width ?? 0);
    const after = digits === '*' ? Number(take()) : digits === undefined ? undefined : Number(digits);
    let v: Value;
    if (name !== undefined) {
      if (!dict) raise(TYPE_ERROR, 'format needs a dict');
      byName = true;
      v = dict!.has(name) ? dict!.get(name) : raise(KEY_ERROR, name);
    } else v = take();
    const align = flags.includes('-') ? '<' : flags.includes('0') ? '=' : '>';
    const fill = align === '=' ? '0' : ' ';
    const sign = flags.includes('+') ? '+' : flags.includes(' ') ? ' ' : '';
    if (type === 's' || type === 'r') {
      let s = type === 'r' ? repr(v) : bytes && v instanceof Bytes ? String.fromCharCode(...v.data) : str(v);
      if (after !== undefined) s = Array.from(s).slice(0, after).join('');
      return pad(s, 0, wide, flags.includes('-') ? '<' : '>', ' ');
    }
    if (type === 'c') return pad(typeof v === 'string' ? v : String.fromCodePoint(Number(v)), 0, wide, flags.includes('-') ? '<' : '>', ' ');
    if (era.three && v instanceof Instance && v.native !== undefined) v = v.native;
    if (!isInt(v) && !(v instanceof Float)) raise(TYPE_ERROR, era.three ? (/[xXo]/.test(type) ? `%${type} format: an integer is required, not ${typeOf(v).name}` : /[diu]/.test(type) ? `%${type} format: a real number is required, not ${typeOf(v).name}` : `must be real number, not ${typeOf(v).name}`) : `can't convert ${typeOf(v).name} to ${/[diouxX]/.test(type) ? 'int' : 'float'}`);
    if (/[diouxX]/.test(type)) {
      const n = v instanceof Float ? BigInt(Math.trunc(v.v)) : BigInt(v as number);
      const base = type === 'o' ? 8 : /x/i.test(type) ? 16 : 10;
      let body = (n < 0n ? -n : n).toString(base);
      if (after !== undefined) body = body.padStart(after, '0');
      if (type === 'X') body = body.toUpperCase();
      const front = (n < 0n ? '-' : sign) + (flags.includes('#') && base !== 10 ? (type === 'o' ? '0o' : `0${type}`) : '');
      return pad(front + body, front.length, wide, align, fill);
    }
    if (!/[eEfFgG]/.test(type)) raise(VALUE_ERROR, `unsupported format character '${type}' (0x${type.charCodeAt(0).toString(16)}) at index ${pattern.indexOf(`%${type}`) + 1}`);
    const n = v instanceof Float ? v.v : Number(v);
    const front = n < 0 || Object.is(n, -0) ? '-' : sign;
    const body = era.three && /f/i.test(type) ? era.format(new Float(Math.abs(n)), `.${after ?? 6}${type}`) : floatForm(Math.abs(n), type, after ?? 6, flags.includes('#'));
    return pad(front + body, front.length, wide, align, fill);
  });
  if (!byName && next < values.length && !dict) raise(TYPE_ERROR, 'format string didn\'t convert all arguments');
  return out;
}
