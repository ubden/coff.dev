import { bits } from './bits-c.ts';
import { charsText } from './compile.ts';
import { format, putChars, takes } from './core.ts';
import { bytesInto, bytesOf, copyBytes } from './libraries/radio-bytes.ts';
import type { Functions } from './library.ts';
import { Ref, type Machine } from './machine.ts';
import { memory, resized } from './memory.ts';
import { extra, giveBack } from './psram.ts';
import { isNum, type Type } from './types.ts';

/** The largest piece that fits into the memory of the chip. Boards with extra memory take larger ones from there. */
const ROOM = (m: Machine): number => (m.world.chip.kind === 'avr' ? 8_192 : 300_000);

// What the language C brings by itself: texts as lists of letters, numbers out of texts, mathematics.
// Nothing out of core.ts may be used while this file loads, because core.ts takes its functions from here.

const letter = (c: number): string => String.fromCharCode(c & 255);
/** The place of a letter inside of a text that the program holds. */
const inside = (r: Ref, i: number): Ref => new Ref(r.at, r.i + i);

/** Reads a number at the front of a text, and says where it ends: `strtol("ff00", NULL, 16)`. */
function numberIn(m: Machine, from: unknown, end: unknown, form: RegExp, value: (text: string) => number): number {
  const text = charsText(m, from);
  const found = form.exec(text)?.[0] ?? '';
  takes(m, 10 + found.length * 6, 0.3);
  if (end instanceof Ref && from instanceof Ref) end.at[end.i] = inside(from, found.length);
  return value(found);
}
const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
/** How a whole number is written in this system. Without one the text decides: 0x10 is hexadecimal, 010 is octal. */
function wholeForm(text: string, base: number): [form: RegExp, system: number] {
  const system = base || (/^\s*[-+]?0x/i.test(text) ? 16 : /^\s*[-+]?0/.test(text) ? 8 : 10);
  return [new RegExp(`^\\s*[-+]?${system === 16 ? '(0x)?' : ''}[${DIGITS.slice(0, system)}]+`, 'i'), system];
}
function wholeIn(m: Machine, from: unknown, end: unknown, base: number): number {
  const [form, system] = wholeForm(charsText(m, from), base);
  return numberIn(m, from, end, form, (text) => parseInt(text, system) || 0);
}
const REAL = /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?/i;

/** Where strtok goes on when it gets no text: every program has one such place. */
const rests = new WeakMap<Machine, unknown>();
/** Cuts the next word off. `rest`: where the last one ended. Gives the word, and where to go on. */
function cut(m: Machine, text: unknown, rest: unknown, signs: string): [word: unknown, rest: unknown] {
  const from = text instanceof Ref ? text : rest;
  if (!(from instanceof Ref)) return [0, 0];
  const words = charsText(m, from);
  takes(m, 5 + words.length, 0.2);
  let i = 0;
  while (i < words.length && signs.includes(words[i]!)) i++;
  if (i === words.length) return [0, 0];
  let end = i;
  while (end < words.length && !signs.includes(words[end]!)) end++;
  // The sign behind the word becomes its end, which changes the text of the program.
  if (end < words.length) from.at[from.i + end] = 0;
  return [inside(from, i), end < words.length ? inside(from, end + 1) : 0];
}

/** Bytes that a number of `scanf` fills, by the letters in front of its kind. */
const wideness = (m: Machine, size: string): number => (size === 'hh' ? 1 : size === 'h' ? 2 : size === 'l' ? 4 : size ? 8 : m.world.chip.kind === 'avr' ? 2 : 4);

/** Takes a text apart after a pattern: `sscanf("12:30", "%d:%d", &h, &min)`. Gives the number of values that were found. */
const scan = (m: Machine, from: unknown, pattern: string, ...places: unknown[]): number => scanned(m, charsText(m, from), pattern, places).found;
/** The same, and how many letters of the text it took. */
export function scanned(m: Machine, text: string, pattern: string, places: readonly unknown[]): { found: number; taken: number } {
  takes(m, 80 + text.length * 6, 2);
  let [at, count, next] = [0, 0, 0];
  const store = (value: number | string, size = ''): void => {
    const [to, type] = [places[next], places[next + 1] as Type | undefined];
    next += 2;
    if (!type) m.stop(`"${pattern}" içinde verilenden çok % işareti var.`, `"${pattern}" has more % signs than there are values.`);
    if (!(to instanceof Ref) || type!.k !== 'ptr') return m.stop('sscanf değerleri yazacağı yeri ister: sayıların önüne & koy, örneğin &saat.', 'sscanf wants to know where to put the values: write & in front of the numbers, for example &hours.');
    count++;
    if (typeof value === 'string') return putChars(m, to, value);
    const own = type!.to;
    if (isNum(own) && !own.float && size !== 'f' && own.size !== wideness(m, size)) {
      const right = own.size === 1 ? 'hhu' : own.size === 2 ? 'hd' : own.size === 4 ? 'ld' : 'lld';
      m.world.note(`scan ${size}${own.name}`, `sscanf içindeki işaret, değişkenin türüne uymuyor: "${own.name}" için %${right} yaz. Gerçek kartta yandaki değişkenler de bozulabilir.`, `The sign in sscanf does not fit the type of the variable: write %${right} for "${own.name}". On a real board the variables next to it may be damaged as well.`);
    }
    to.at[to.i] = isNum(own) && own.size === 1 && !own.float ? value & 255 : value;
  };
  for (const [part, skip, width, size = '', kind, set] of pattern.matchAll(/%(\*?)(\d*)(hh|h|ll|l|j|z)?(?:([diuxXofFeEgGscn%])|\[(\^?\]?[^\]]*)\])|\s+|[^%\s]|%/g)) {
    if (/^\s/.test(part)) {
      while (/\s/.test(text[at] ?? '')) at++;
      continue;
    }
    if (!kind && set === undefined) {
      if (text[at] !== part) return { found: count, taken: at };
      at++;
      continue;
    }
    if (kind === 'n') {
      store(at, size);
      count--;
      continue;
    }
    // Everything but %c and %[…] jumps over blanks first.
    if (kind && kind !== 'c') while (/\s/.test(text[at] ?? '')) at++;
    if (at >= text.length) return { found: count || -1, taken: at };
    const rest = text.slice(at, width ? at + Number(width) : undefined);
    let found: string | undefined;
    let value: number | string = '';
    if (kind === '%') {
      if (rest[0] !== '%') return { found: count, taken: at };
      at++;
      continue;
    }
    if (kind === 'c') {
      found = text.slice(at, at + Number(width || 1));
      value = found.charCodeAt(0);
    } else if (kind === 's') found = value = /^\S+/.exec(rest)?.[0] ?? '';
    else if (set !== undefined) found = value = new RegExp(`^[${set.replace(/[\\\]]/g, '\\$&')}]+`).exec(rest)?.[0] ?? '';
    else if ('fFeEgG'.includes(kind!)) {
      // The small boards leave this out to save room, as they do in sprintf.
      if (m.world.chip.family === 'avr') {
        m.world.note('%f', 'Uno gibi küçük kartlarda sscanf ondalıklı sayı okuyamaz. Metni %s ile al, sonra atof ile sayıya çevir.', 'On small boards such as the Uno sscanf cannot read numbers with a decimal point. Take the text with %s and make a number of it with atof.');
        return { found: count, taken: at };
      }
      found = REAL.exec(rest)?.[0];
      value = Number(found);
    } else {
      const [form, system] = wholeForm(rest, kind === 'i' ? 0 : 'xX'.includes(kind!) ? 16 : kind === 'o' ? 8 : 10);
      found = form.exec(rest)?.[0];
      value = parseInt(found ?? '', system);
    }
    // Nothing of this kind stands here.
    if (!found) return { found: count, taken: at };
    at += found.length;
    if (!skip) store(value, kind && 'fFeEgG'.includes(kind) ? 'f' : kind === 'c' ? 'hh' : size);
  }
  return { found: count, taken: at };
}

/** Functions that take one number. All of them exist a second time for float: `sinf`. */
const PLAIN: Record<string, [work: (v: number) => number, avr: number]> = {
  sqrt: [Math.sqrt, 25],
  cbrt: [Math.cbrt, 130],
  exp: [Math.exp, 90],
  log: [Math.log, 90],
  log2: [Math.log2, 90],
  log10: [Math.log10, 90],
  sin: [Math.sin, 110],
  cos: [Math.cos, 110],
  tan: [Math.tan, 130],
  asin: [Math.asin, 130],
  acos: [Math.acos, 130],
  atan: [Math.atan, 130],
  sinh: [Math.sinh, 130],
  cosh: [Math.cosh, 130],
  tanh: [Math.tanh, 130],
  fabs: [Math.abs, 1],
  floor: [Math.floor, 8],
  ceil: [Math.ceil, 8],
  trunc: [Math.trunc, 8],
  // Half a step goes away from zero, not always up.
  round: [(v) => Math.sign(v) * Math.round(Math.abs(v)), 8],
};
const PAIRS: Record<string, [names: [string, string], work: (a: number, b: number) => number, avr: number]> = {
  pow: [['base', 'exponent'], Math.pow, 130],
  atan2: [['y', 'x'], Math.atan2, 140],
  hypot: [['a', 'b'], Math.hypot, 60],
  fmod: [['a', 'b'], (a, b) => a % b, 30],
  fmin: [['a', 'b'], Math.min, 3],
  fmax: [['a', 'b'], Math.max, 3],
};
const mathematics: Functions = {};
for (const [name, [work, avr]] of Object.entries(PLAIN)) {
  mathematics[`double ${name}(double value)`] = (m: Machine, v: number) => (takes(m, avr, 0.2), work(v));
  mathematics[`float ${name}f(float value)`] = (m: Machine, v: number) => (takes(m, avr, 0.1), Math.fround(work(v)));
}
for (const [name, [[first, second], work, avr]] of Object.entries(PAIRS)) {
  mathematics[`double ${name}(double ${first}, double ${second})`] = (m: Machine, a: number, b: number) => (takes(m, avr, 0.3), work(a, b));
  mathematics[`float ${name}f(float ${first}, float ${second})`] = (m: Machine, a: number, b: number) => (takes(m, avr, 0.15), Math.fround(work(a, b)));
}

const seeds = new WeakMap<Machine, number>();
/** Unlike `random` it begins with the same numbers after every start, on every board. */
function dice(m: Machine): number {
  takes(m, 45, 0.3);
  const next = Number((BigInt(seeds.get(m) ?? 1) * 16807n) % 2147483647n);
  seeds.set(m, next);
  return m.world.chip.kind === 'avr' ? next % 32768 : next;
}

/** How many letters at the front are among these signs, or are none of them. */
function stretch(text: string, signs: string, among: boolean): number {
  const i = Array.from(text).findIndex((c) => signs.includes(c) !== among);
  return i < 0 ? text.length : i;
}
/** Changes every letter of a text where it lies. */
function letters(m: Machine, r: unknown, how: (text: string) => string): unknown {
  putChars(m, r, how(charsText(m, r)));
  return r;
}
const KINDS: Record<string, RegExp> = { isalnum: /[A-Za-z0-9]/, isalpha: /[A-Za-z]/, isdigit: /\d/, isxdigit: /[\dA-Fa-f]/, isupper: /[A-Z]/, islower: /[a-z]/, isspace: /[ \f\n\r\t\v]/, ispunct: /[!-/:-@[-`{-~]/, isprint: /[ -~]/, isgraph: /[!-~]/, iscntrl: /[\x00-\x1f\x7f]/ };

/** `sprintf` and its brothers. The small boards print no numbers with a decimal point. */
function print(m: Machine, to: unknown, room: number, pattern: string, values: unknown[]): number {
  const text = format(m, pattern, values);
  takes(m, 60 + text.length * 5, 1);
  putChars(m, to, text, room);
  return text.length;
}
/** The values that a list still has, each followed by its type. */
export const behind = (m: Machine, list: unknown): unknown[] =>
  list instanceof Ref && Array.isArray(list.at[0]) ? (list.at[0] as unknown[]).slice(list.at[1] as number) : m.stop('Bu va_list daha boş: önce va_start(liste, son_deger); yaz.', 'This va_list is still empty: write va_start(list, last_value); first.');
const intoText = (m: Machine, to: unknown, pattern: string, ...values: unknown[]): number => print(m, to, Infinity, pattern, values);
const intoRoom = (m: Machine, to: unknown, room: number, pattern: string, ...values: unknown[]): number => print(m, to, room, pattern, values);

export const C: Functions = {
  ...mathematics,
  ...bits,
  'long lround(double value)': (m: Machine, v: number) => (takes(m, 8, 0.1), Math.sign(v) * Math.round(Math.abs(v))),
  'long labs(long value)': (_m: Machine, v: number) => Math.abs(v),
  'int64_t llabs(int64_t value)': (_m: Machine, v: bigint | number) => (v < 0 ? -v : v),
  'bool isfinite(double value)': (_m: Machine, v: number) => Number(Number.isFinite(v)),
  'int rand()': dice,
  'void srand(unsigned int seed)': (m: Machine, seed: number) => void seeds.set(m, seed % 2147483647 || 1),
  // Nothing comes after it, on a real board as well.
  'void exit(int code)': (m: Machine) => {
    m.masked++;
    m.wait = { until: Infinity };
  },
  ...Object.fromEntries(Object.entries(KINDS).map(([name, test]) => [`int ${name}(int c)`, (_m: Machine, c: number) => Number(test.test(letter(c)))])),

  'long strtol(const char* text, char** end, int base)': wholeIn,
  'unsigned long strtoul(const char* text, char** end, int base)': (m: Machine, from: unknown, end: unknown, base: number) => wholeIn(m, from, end, base) >>> 0,
  'long long strtoll(const char* text, char** end, int base)': wholeIn,
  'unsigned long long strtoull(const char* text, char** end, int base)': wholeIn,
  'double strtod(const char* text, char** end)': (m: Machine, from: unknown, end: unknown) => numberIn(m, from, end, REAL, (text) => Number(text) || 0),
  'float strtof(const char* text, char** end)': (m: Machine, from: unknown, end: unknown) => numberIn(m, from, end, REAL, (text) => Math.fround(Number(text) || 0)),
  'int sscanf(const char* text, text pattern, ...)': scan,
  'int sscanf_P(const char* text, text pattern, ...)': scan,

  'char* strtok(char* text, const char* signs)': (m: Machine, text: unknown, signs: unknown) => {
    const [word, rest] = cut(m, text, rests.get(m), charsText(m, signs));
    rests.set(m, rest);
    return word;
  },
  'char* strtok_r(char* text, const char* signs, char** rest)': (m: Machine, text: unknown, signs: unknown, place: Ref) => {
    const [word, rest] = cut(m, text, place.at[place.i], charsText(m, signs));
    place.at[place.i] = rest;
    return word;
  },
  'char* strrchr(const char* text, int character)': (m: Machine, r: Ref, c: number) => {
    const text = charsText(m, r);
    const i = c ? text.lastIndexOf(letter(c)) : text.length;
    return i < 0 ? 0 : inside(r, i);
  },
  'char* strpbrk(const char* text, const char* signs)': (m: Machine, r: Ref, signs: unknown) => {
    const wanted = charsText(m, signs);
    const i = Array.from(charsText(m, r)).findIndex((c) => wanted.includes(c));
    return i < 0 ? 0 : inside(r, i);
  },
  'size_t strcspn(const char* text, const char* signs)': (m: Machine, r: unknown, signs: unknown) => stretch(charsText(m, r), charsText(m, signs), false),
  'size_t strspn(const char* text, const char* signs)': (m: Machine, r: unknown, signs: unknown) => stretch(charsText(m, r), charsText(m, signs), true),
  'char* strcasestr(const char* text, const char* part)': (m: Machine, r: Ref, part: unknown) => {
    const i = charsText(m, r).toLowerCase().indexOf(charsText(m, part).toLowerCase());
    return i < 0 ? 0 : inside(r, i);
  },
  'unsigned int strnlen(const char* text, size_t most)': (m: Machine, r: unknown, most: number) => Math.min(charsText(m, r).length, most),
  'int strncasecmp(const char* a, const char* b, size_t count)': (m: Machine, a: unknown, b: unknown, n: number) => {
    const [x, y] = [charsText(m, a).slice(0, n).toLowerCase(), charsText(m, b).slice(0, n).toLowerCase()];
    return x === y ? 0 : x < y ? -1 : 1;
  },
  // Unlike strncpy it always writes the zero at the end, so the text may be cut short.
  'size_t strlcpy(char* to, const char* from, size_t room)': (m: Machine, to: unknown, from: unknown, room: number) => {
    const text = charsText(m, from);
    takes(m, 2 + text.length * 0.6, 0.2);
    putChars(m, to, text, room);
    return text.length;
  },
  'size_t strlcat(char* to, const char* from, size_t room)': (m: Machine, to: unknown, from: unknown, room: number) => {
    const text = charsText(m, to) + charsText(m, from);
    putChars(m, to, text, room);
    return text.length;
  },
  'char* strupr(char* text)': (m: Machine, r: unknown) => letters(m, r, (text) => text.toUpperCase()),
  'char* strlwr(char* text)': (m: Machine, r: unknown) => letters(m, r, (text) => text.toLowerCase()),
  'char* strdup(const char* text)': (m: Machine, r: unknown) => new Ref([...Array.from(charsText(m, r), (c) => c.charCodeAt(0)), 0], 0),
  'char* strndup(const char* text, size_t most)': (m: Machine, r: unknown, most: number) => new Ref([...Array.from(charsText(m, r).slice(0, most), (c) => c.charCodeAt(0)), 0], 0),

  // The bytes become letters or numbers with the type in front of it: `(char*)malloc(20)`.
  'void* malloc(size_t bytes)': (m: Machine, n: number) => (n > ROOM(m) ? extra(m, n, true) : memory(n)),
  'void* calloc(size_t count, size_t bytes)': (m: Machine, count: number, n: number) => (count * n > ROOM(m) ? extra(m, count * n, true) : memory(count * n)),
  'void* realloc(any place, size_t bytes)': (m: Machine, place: unknown, _type: Type, n: number) => (n > (m.world.chip.kind === 'avr' ? 8_192 : 300_000) || !n ? 0 : place instanceof Ref ? resized(place, n) : memory(n)),
  // What nobody uses any more goes by itself here.
  'void free(any place)': (m: Machine, place: unknown) => giveBack(m, place),

  'int memcmp(any a, any b, size_t bytes)': (m: Machine, a: unknown, aType: Type, b: unknown, bType: Type, n: number) => {
    takes(m, n * 0.5, n * 0.01);
    const other = bytesOf(m, b, bType, n);
    return bytesOf(m, a, aType, n).map((x, i) => x - other[i]!).find((d) => d) ?? 0;
  },
  // The bytes are read before the first one is written, so the two places may overlap.
  'void* memmove(any to, any from, size_t bytes)': (m: Machine, to: unknown, toType: Type, from: unknown, fromType: Type, n: number) => {
    copyBytes(m, to, toType, from, fromType, n);
    takes(m, n * 0.5, n * 0.01);
    return to;
  },
  'void bzero(any to, size_t bytes)': (m: Machine, to: unknown, type: Type, n: number) => bytesInto(m, to, type, new Array<number>(n).fill(0)),

  // Texts in the program memory of the small boards. Here they lie where all the others do.
  'char* strcpy_P(char* to, text from)': (m: Machine, to: unknown, from: string) => (putChars(m, to, from), to),
  'char* strncpy_P(char* to, text from, size_t count)': (m: Machine, to: unknown, from: string, n: number) => (putChars(m, to, from.slice(0, n)), to),
  'size_t strlcpy_P(char* to, text from, size_t room)': (m: Machine, to: unknown, from: string, room: number) => (putChars(m, to, from, room), from.length),
  'char* strcat_P(char* to, text from)': (m: Machine, to: unknown, from: string) => (putChars(m, to, charsText(m, to) + from), to),
  'unsigned int strlen_P(text words)': (_m: Machine, words: string) => words.length,
  'int strcmp_P(const char* a, text b)': (m: Machine, a: unknown, b: string) => {
    const text = charsText(m, a);
    return text === b ? 0 : text < b ? -1 : 1;
  },
  'int strncmp_P(const char* a, text b, size_t count)': (m: Machine, a: unknown, b: string, n: number) => {
    const [x, y] = [charsText(m, a).slice(0, n), b.slice(0, n)];
    return x === y ? 0 : x < y ? -1 : 1;
  },
  // The values behind "..." of a function of the program. A list of them is a place that moves on with every value.
  'void va_start(void*& list, void* more)': (_m: Machine, to: Ref, more: Ref) => void (to.at[to.i] = new Ref([...more.at], 0)),
  'void va_copy(void*& list, void* other)': (_m: Machine, to: Ref, other: Ref) => void (to.at[to.i] = new Ref([...other.at], 0)),
  'void va_end(void*& list)': () => 0,
  'void* __va_next(void* list)': (m: Machine, list: unknown) => {
    const values = behind(m, list);
    if (!values.length) m.stop('va_arg verilenden çok değer istiyor. Fonksiyona kaç değer verdiğini say.', 'va_arg asks for more values than there are. Count how many you gave to the function.');
    (list as Ref).at[1] = ((list as Ref).at[1] as number) + 2;
    return new Ref([values[0]], 0);
  },
  'int vsprintf(char* to, text pattern, void* list)': (m: Machine, to: unknown, pattern: string, list: unknown) => print(m, to, Infinity, pattern, behind(m, list)),
  'int vsnprintf(char* to, size_t room, text pattern, void* list)': (m: Machine, to: unknown, room: number, pattern: string, list: unknown) => print(m, to, room, pattern, behind(m, list)),
  'int sprintf(char* to, text pattern, ...)': intoText,
  'int sprintf_P(char* to, text pattern, ...)': intoText,
  'int snprintf(char* to, size_t room, text pattern, ...)': intoRoom,
  'int snprintf_P(char* to, size_t room, text pattern, ...)': intoRoom,
  'void* memcpy_P(any to, any from, size_t bytes)': (m: Machine, to: unknown, toType: Type, from: unknown, fromType: Type, n: number) => {
    copyBytes(m, to, toType, from, fromType, n);
    takes(m, n * 0.6, n * 0.01);
    return to;
  },
};
