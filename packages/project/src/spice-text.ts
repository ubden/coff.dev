import type { Text } from '@coff/catalog';
import type { Mistake } from './own-json.ts';

// The text of a model as the makers of parts publish it: lines, words, numbers and formulas. What they mean is found out in
// spice-read.ts. The language is described in the manual of SPICE3 and in those of the programs that came after it.

/** Limits for what may come from anywhere. */
export const SPICE_ROOM = { file: 5_000_000, devices: 400, nodes: 600, deep: 10, legs: 64, found: 100_000, inside: 60, work: 60_000 } as const;

/** The letters of a file with models. Many of them are older than UTF-8, and some programs save two bytes for each letter. Undefined: it is no text. */
export function spiceLetters(bytes: Uint8Array): string | undefined {
  const [a, b, c, d] = bytes;
  const wide = (a === 0xff && b === 0xfe) || (a !== 0 && b === 0 && c !== 0 && d === 0) ? 'utf-16le' : a === 0xfe && b === 0xff ? 'utf-16be' : undefined;
  let text: string;
  try {
    text = new TextDecoder(wide ?? 'utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder(wide ?? 'windows-1252').decode(bytes);
  }
  return text.includes('\0') ? undefined : text.replace(/^\uFEFF/, '');
}

/** One line of the language. In the file it can go over several lines, each of which then begins with a plus. */
export interface Row {
  text: string;
  /** Where each of its pieces begins: in `text`, and in the file. */
  from: { at: number; line: number; col: number }[];
  /** The last line of the file that belongs to it. */
  last: number;
}

/** Something in a model that is wrong or not known, and where it stands. */
export class SpiceError extends Error {
  readonly row: Row;
  readonly at: number;
  readonly length: number;
  readonly words: Text;
  constructor(row: Row, at: number, length: number, tr: string, en: string) {
    super(en);
    [this.row, this.at, this.length, this.words] = [row, at, length, { tr, en }];
  }
}

export function spotOf(row: Row, at: number, length: number): Pick<Mistake, 'line' | 'col' | 'length'> {
  const piece = row.from.findLast((p) => p.at <= at) ?? row.from[0]!;
  return { line: piece.line, col: piece.col + at - piece.at, length: Math.max(1, length) };
}

/** The lines of a file, whichever computer wrote it. */
export const linesOf = (text: string): string[] => text.split(/\r\n|\r|\n/);

/** Takes the remarks out and puts together what belongs together. */
export function rowsOf(text: string): Row[] {
  const rows: Row[] = [];
  linesOf(text).forEach((line, i) => {
    if (/^\s*(\*|\$|$)/.test(line)) return;
    const said = line.replace(/;.*$/, '').replace(/\s\$(\s.*)?$/, '').trimEnd();
    const start = said.length - said.trimStart().length;
    if (said.trim() === '') return;
    const before = rows.at(-1);
    if (said[start] === '+' && before) {
      before.from.push({ at: before.text.length + 1, line: i + 1, col: start + 2 });
      before.text += ` ${said.slice(start + 1)}`;
      before.last = i + 1;
    } else rows.push({ text: said.slice(start), from: [{ at: 0, line: i + 1, col: start + 1 }], last: i + 1 });
  });
  return rows;
}

export interface Word {
  /** `formula`: what stands in curly brackets or quotes. */
  kind: 'word' | 'formula' | '(' | ')' | '=';
  text: string;
  at: number;
}

/** Commas are only spaces here. Inside of formulas they stay. */
export function wordsIn(row: Row, from = 0): Word[] {
  const { text } = row;
  const words: Word[] = [];
  for (let i = from; i < text.length; ) {
    const c = text[i]!;
    if (/[\s,]/.test(c)) i++;
    else if (c === '(' || c === ')' || c === '=') words.push({ kind: c, text: c, at: i++ });
    else if (c === '{' || c === "'" || c === '"') {
      const end = c === '{' ? closing(text, i) : text.indexOf(c, i + 1);
      if (end < 0) throw new SpiceError(row, i, 1, c === '{' ? 'Bu parantez kapanmıyor.' : 'Bu tırnak kapanmıyor.', c === '{' ? 'This bracket is never closed.' : 'This quote is never closed.');
      words.push({ kind: 'formula', text: text.slice(i + 1, end), at: i + 1 });
      i = end + 1;
    } else {
      const word = /^[^\s,(){}='"]+/.exec(text.slice(i))![0];
      words.push({ kind: 'word', text: word, at: i });
      i += word.length;
    }
  }
  return words;
}

function closing(text: string, at: number): number {
  let deep = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === '{') deep++;
    else if (text[i] === '}' && !--deep) return i;
  }
  return -1;
}

const SCALES: Readonly<Record<string, number>> = { t: 1e12, g: 1e9, meg: 1e6, k: 1e3, mil: 25.4e-6, m: 1e-3, u: 1e-6, µ: 1e-6, μ: 1e-6, n: 1e-9, p: 1e-12, f: 1e-15 };
const NUMBER = /^([-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?)([a-zA-ZµμΩ%]*)$/;

/** `4.7k`, `10uF`, `1MEG`. An M is always a thousandth, and letters behind the scale are only a unit. */
export function spiceNumber(word: string): number | undefined {
  const [, digits, letters] = NUMBER.exec(word) ?? [];
  if (digits === undefined) return undefined;
  const unit = letters!.toLowerCase();
  const scale = /^(meg|mil)/.exec(unit)?.[0] ?? unit[0] ?? '';
  return Number(digits) * (SCALES[scale] ?? 1);
}

/** A formula that is ready to be worked out. `at`: volts and amperes of what it looks at. */
export type Formula = (at: readonly number[]) => number;

/** What the names in a formula stand for. */
export interface Names {
  /** `nested`: how deep the formula that asks for it is inside of others already. */
  value(name: string, nested: number): number | undefined;
  func(name: string): { args: string[]; body: string } | undefined;
  /** Place of a voltage between two nodes among what the formula looks at. Undefined where only numbers belong. */
  volts?(a: string, b: string | undefined): readonly [number, number | undefined];
  /** The same for the current through a source. */
  amps?(source: string): number | undefined;
  /** Counts the work, so that a few lines cannot keep the computer busy for ever. */
  work(): boolean;
}

interface Piece {
  f: Formula;
  /** It is the same at any moment. */
  fixed: boolean;
  /** How many steps it takes each time. What a function gets is worked out wherever it uses it, so this can grow quickly. */
  cost: number;
}

const COSTLY = 5000;
const step = (v: number): number => (v > 0 ? 1 : 0);
const FUNCTIONS: Readonly<Record<string, readonly [least: number, most: number, f: (...v: number[]) => number]>> = {
  abs: [1, 1, Math.abs], sqrt: [1, 1, (v) => Math.sqrt(Math.max(0, v))], exp: [1, 1, (v) => Math.exp(Math.min(v, 100)) * (1 + Math.max(0, v - 100))],
  // In all of these programs LOG is the natural logarithm.
  ln: [1, 1, (v) => Math.log(Math.max(v, 1e-300))], log: [1, 1, (v) => Math.log(Math.max(v, 1e-300))], log10: [1, 1, (v) => Math.log10(Math.max(v, 1e-300))],
  sin: [1, 1, Math.sin], cos: [1, 1, Math.cos], tan: [1, 1, Math.tan], asin: [1, 1, (v) => Math.asin(Math.max(-1, Math.min(1, v)))], acos: [1, 1, (v) => Math.acos(Math.max(-1, Math.min(1, v)))], atan: [1, 1, Math.atan], arctan: [1, 1, Math.atan],
  atan2: [2, 2, Math.atan2], sinh: [1, 1, Math.sinh], cosh: [1, 1, Math.cosh], tanh: [1, 1, Math.tanh],
  min: [2, 2, Math.min], max: [2, 2, Math.max], limit: [3, 3, (v, a, b) => Math.min(Math.max(v!, Math.min(a!, b!)), Math.max(a!, b!))],
  pow: [2, 2, (a, b) => power(a!, b!)], pwr: [2, 2, (a, b) => Math.abs(a!) ** b!], pwrs: [2, 2, (a, b) => Math.sign(a!) * Math.abs(a!) ** b!],
  sgn: [1, 1, Math.sign], sign: [1, 1, Math.sign], u: [1, 1, step], stp: [1, 1, step], uramp: [1, 1, (v) => Math.max(0, v)], int: [1, 1, Math.trunc], floor: [1, 1, Math.floor], ceil: [1, 1, Math.ceil],
  buf: [1, 1, (v) => (v > 0.5 ? 1 : 0)], inv: [1, 1, (v) => (v > 0.5 ? 0 : 1)], if: [3, 3, (c, a, b) => (c! > 0.5 ? a! : b!)],
  table: [3, 4001, (v, ...points) => table(v!, points)],
};
/** These look at what was before, which a formula here cannot. */
const TIMES = new Set(['ddt', 'idt', 'sdt', 'idtmod', 'delay', 'absdelay', 'time', 'rand', 'random', 'white', 'gauss', 'agauss', 'hertz', 'freq']);

/** A root of something below zero would be no number, and no circuit could go on from there. */
function power(a: number, b: number): number {
  const v = Number.isInteger(b) ? a ** b : Math.abs(a) ** b;
  return Number.isFinite(v) ? v : Math.sign(v) * 1e30 || 0;
}

/** Straight lines between points, and flat outside of them. */
export function table(x: number, points: readonly number[]): number {
  const last = points.length - (points.length % 2) - 2;
  if (x <= points[0]!) return points[1]!;
  for (let i = 2; i <= last; i += 2) {
    const [x0, y0, x1, y1] = [points[i - 2]!, points[i - 1]!, points[i]!, points[i + 1]!];
    if (x <= x1) return x1 > x0 ? y0 + ((y1 - y0) * (x - x0)) / (x1 - x0) : y1;
  }
  return points[last + 1]!;
}

const LOOKS: Piece = { f: () => 0, fixed: false, cost: 1 };

const MARKS = /^(\*\*|<=|>=|==|!=|<>|&&|\|\||[-+*/^()<>=!~&|?:,])/;
/** How tightly the signs between two values hold. */
const TIES: readonly Readonly<Record<string, (a: number, b: number) => number>>[] = [
  { '|': (a, b) => Number(a > 0.5 || b > 0.5), '||': (a, b) => Number(a > 0.5 || b > 0.5) },
  { '&': (a, b) => Number(a > 0.5 && b > 0.5), '&&': (a, b) => Number(a > 0.5 && b > 0.5) },
  { '<': (a, b) => Number(a < b), '>': (a, b) => Number(a > b), '<=': (a, b) => Number(a <= b), '>=': (a, b) => Number(a >= b), '==': (a, b) => Number(a === b), '!=': (a, b) => Number(a !== b), '<>': (a, b) => Number(a !== b) },
  { '+': (a, b) => a + b, '-': (a, b) => a - b },
  { '*': (a, b) => a * b, '/': (a, b) => a / (Math.abs(b) < 1e-30 ? (b < 0 ? -1e-30 : 1e-30) : b) },
];

/** Reads a formula. Nothing in it is run as a program: every word is looked up among those that are known. */
export function formulaOf(text: string, names: Names, row: Row, at: number, nested = 0): Piece {
  return new Parser(text, names, row, at, new Map(), 0, nested).all();
}

class Parser {
  private i = 0;
  private readonly text: string;
  private readonly names: Names;
  private readonly row: Row;
  private readonly from: number;
  private readonly own: ReadonlyMap<string, Piece>;
  private readonly deep: number;
  private nested: number;
  constructor(text: string, names: Names, row: Row, from: number, own: ReadonlyMap<string, Piece>, deep: number, nested = 0) {
    [this.text, this.names, this.row, this.from, this.own, this.deep, this.nested] = [text, names, row, from, own, deep, nested];
  }
  private wrong(tr: string, en: string, length = 1, at = this.i): never {
    // A formula inside of a .func stands somewhere else. Then the line that uses it is shown.
    throw new SpiceError(this.row, this.deep ? this.from : this.from + at, this.deep ? 1 : length, tr, en);
  }
  private space(): void {
    while (this.i < this.text.length && /\s/.test(this.text[this.i]!)) this.i++;
  }
  private mark(): string | undefined {
    this.space();
    return MARKS.exec(this.text.slice(this.i, this.i + 2))?.[1];
  }
  private eat(mark: string): boolean {
    if (this.mark() !== mark) return false;
    this.i += mark.length;
    return true;
  }
  private need(mark: string): void {
    if (!this.eat(mark)) this.wrong(`Formülde burada ${mark} bekleniyor.`, `The formula needs a ${mark} here.`);
  }
  all(): Piece {
    if (!this.text.trim()) this.wrong('Burada bir formül ya da sayı eksik.', 'A formula or a number is missing here.');
    const v = this.whole();
    this.space();
    if (this.i < this.text.length) this.wrong('Formülün burası anlaşılmıyor.', 'This place of the formula cannot be understood.');
    return v;
  }
  private made(parts: readonly Piece[], f: Formula): Piece {
    const cost = parts.reduce((sum, p) => sum + p.cost, 1);
    if (!this.names.work() || cost > COSTLY) this.wrong('Bu formül çok uzun.', 'This formula is too long.');
    if (!parts.every((p) => p.fixed)) return { f, fixed: false, cost };
    const v = f([]);
    return { f: () => v, fixed: true, cost: 1 };
  }
  private into(): void {
    if (++this.nested > SPICE_ROOM.inside) this.wrong('Burada çok fazla parantez ya da değer iç içe.', 'Too many brackets or values are inside of each other here.');
  }
  private whole(): Piece {
    this.into();
    const c = this.tied(0);
    let out = c;
    if (this.eat('?')) {
      const a = this.whole();
      this.need(':');
      const b = this.whole();
      out = this.made([c, a, b], (at) => (c.f(at) > 0.5 ? a.f(at) : b.f(at)));
    }
    this.nested--;
    return out;
  }
  private tied(level: number): Piece {
    const signs = TIES[level];
    if (!signs) return this.signed();
    let a = this.tied(level + 1);
    for (let m = this.mark(); m !== undefined && Object.hasOwn(signs, m); m = this.mark()) {
      this.i += m.length;
      const [left, right, does] = [a, this.tied(level + 1), signs[m]!];
      a = this.made([left, right], (at) => does(left.f(at), right.f(at)));
    }
    return a;
  }
  private signed(): Piece {
    const m = this.mark();
    if (m === '-' || m === '+' || m === '!' || m === '~') {
      this.i++;
      this.into();
      const v = this.signed();
      this.nested--;
      return m === '+' ? v : this.made([v], m === '-' ? (at) => -v.f(at) : (at) => Number(!(v.f(at) > 0.5)));
    }
    const a = this.value();
    if (!this.eat('**') && !this.eat('^')) return a;
    this.into();
    const b = this.signed();
    this.nested--;
    return this.made([a, b], (at) => power(a.f(at), b.f(at)));
  }
  private value(): Piece {
    this.space();
    const start = this.i;
    if (this.eat('(')) {
      const v = this.whole();
      this.need(')');
      return v;
    }
    const rest = this.text.slice(start);
    // Some put the names of parameters into curly brackets once more.
    if (rest[0] === '{') {
      const end = closing(this.text, start);
      if (end < 0) this.wrong('Bu parantez kapanmıyor.', 'This bracket is never closed.');
      this.i = end + 1;
      return new Parser(this.text.slice(start + 1, end), this.names, this.row, this.from + start + 1, this.own, this.deep, this.nested).all();
    }
    const digits = /^(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?[a-zA-Zµμ%]*/.exec(rest)?.[0];
    if (digits) {
      const v = spiceNumber(digits);
      const all = /^[\w.]+/.exec(rest)?.[0] ?? digits;
      if (v === undefined || all.length > digits.length) this.wrong(`"${all}" sayısı anlaşılmıyor.`, `The number "${all}" cannot be understood.`, all.length);
      this.i += digits.length;
      return this.made([], () => v!);
    }
    const word = /^[A-Za-z_][\w.$#]*/.exec(rest)?.[0];
    if (!word) this.wrong(start >= this.text.length ? 'Formül burada yarım kalıyor.' : 'Formülün burası anlaşılmıyor.', start >= this.text.length ? 'The formula ends too early here.' : 'This place of the formula cannot be understood.');
    this.i += word!.length;
    return this.named(word!, word!.toLowerCase(), start);
  }
  private named(word: string, name: string, start: number): Piece {
    if (this.mark() === '(') {
      if (name === 'v' || name === 'i') return this.looks(name, start);
      if (TIMES.has(name)) this.wrong(`${word} zamana bağlıdır. Formüller burada yalnız o anki gerilim ve akımlara bakabilir.`, `${word} depends on the time. Formulas here can only look at the voltages and currents of the moment.`, word.length, start);
      this.i++;
      const args: Piece[] = [];
      if (!this.eat(')')) {
        do args.push(this.whole());
        while (this.eat(','));
        this.need(')');
      }
      const own = this.names.func(name);
      if (own) {
        if (own.args.length !== args.length) this.wrong(`${word} için ${own.args.length} değer gerekir.`, `${word} needs ${own.args.length} values.`, word.length, start);
        if (this.deep > 15) this.wrong(`${word} kendi kendini çağırıyor.`, `${word} calls itself.`, word.length, start);
        return new Parser(own.body, this.names, this.row, this.deep ? this.from : this.from + start, new Map(own.args.map((a, i) => [a, args[i]!])), this.deep + 1, this.nested).all();
      }
      const known = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
      if (!known) this.wrong(`${word} işlevi burada yok.`, `There is no function ${word} here.`, word.length, start);
      const [least, most, f] = known!;
      if (args.length < least || args.length > most) this.wrong(`${word} için ${least} değer gerekir.`, `${word} needs ${least} values.`, word.length, start);
      if (args.length === 1) {
        const [a] = args as [Piece];
        return this.made(args, (at) => f(a.f(at)));
      }
      return this.made(args, (at) => f(...args.map((a) => a.f(at))));
    }
    const own = this.own.get(name);
    if (own) return own;
    const value = this.names.value(name, this.nested);
    if (value !== undefined) return this.made([], () => value);
    if (TIMES.has(name)) this.wrong(`${word} zamana bağlıdır. Formüller burada yalnız o anki gerilim ve akımlara bakabilir.`, `${word} depends on the time. Formulas here can only look at the voltages and currents of the moment.`, word.length, start);
    return this.wrong(`${word} diye bir değer verilmemiş.`, `There is no value with the name ${word}.`, word.length, start);
  }
  /** v(a), v(a,b) and i(source). */
  private looks(name: string, start: number): Piece {
    const m = /^\s*\(\s*([^\s(),]+)\s*(?:,\s*([^\s(),]+)\s*)?\)/.exec(this.text.slice(this.i));
    if (!m) this.wrong(`${name.toUpperCase()} şöyle yazılır: ${name === 'v' ? 'V(a) ya da V(a,b)' : 'I(V1)'}`, `${name.toUpperCase()} is written like this: ${name === 'v' ? 'V(a) or V(a,b)' : 'I(V1)'}`, 1, start);
    this.i += m![0].length;
    if (!this.names.volts || !this.names.amps) this.wrong('Burada yalnız sabit bir sayı olabilir, gerilim ya da akım değil.', 'Only a fixed number can stand here, no voltage and no current.', m![0].length + 1, start);
    if (name === 'i') {
      const k = m![2] === undefined ? this.names.amps!(m![1]!.toLowerCase()) : undefined;
      if (k === undefined) this.wrong(`I(${m![1]}) bilinmiyor. Burada yalnız V ile başlayan bir kaynağın akımı ölçülebilir. Akımın yoluna 0 V'luk bir kaynak koy.`, `I(${m![1]}) is not known. Only the current of a source that begins with V can be measured here. Put a source of 0 V into the way of the current.`, m![0].length + 1, start);
      return this.made([LOOKS], (at) => at[k!]!);
    }
    const [a, b] = this.names.volts!(m![1]!.toLowerCase(), m![2]?.toLowerCase());
    return this.made([LOOKS], b === undefined ? (at) => at[a]! : (at) => at[a]! - at[b]!);
  }
}
