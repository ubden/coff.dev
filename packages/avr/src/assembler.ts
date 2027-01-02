import type { ChipPlan } from './chips.ts';
import { decode, OP } from './decode.ts';
import { evaluate, Fault, letters, type Scope } from './expression.ts';
import { headerOf, names, vectorOf, type Names } from './names.ts';
import { fill, fixed, INSTRUCTIONS, letterOf, type Arg, type Instruction } from './table.ts';

/**
 * An assembler for the AVR chips. It understands the notation of avr-as, which the Arduino program uses for files that
 * end in .S, and the one of AVRASM2 for files that end in .asm. Where the two contradict each other the file decides:
 * in the first one labels and .org count bytes, in the second one words.
 */

export interface Source {
  name: string;
  code: string;
}
export interface Mistake {
  file: string;
  line: number;
  /** Letters from the start of the line, from 0 on. */
  column: number;
  tr: string;
  en: string;
  /** The program still runs. */
  soft: boolean;
}
export interface Label {
  name: string;
  /** Flash and EEPROM count bytes, the RAM has its data address. */
  at: number;
  where: 'flash' | 'ram' | 'eeprom';
  file: string;
  line: number;
}
export interface Assembled {
  /** The program memory from 0 on. What nobody wrote stays 255. */
  flash: Uint8Array;
  /** Bytes that were really written. */
  size: number;
  /** What the program wants to find in the EEPROM. */
  eeprom: Uint8Array;
  /** Bytes of RAM that have a name. */
  ram: number;
  /** The line of each instruction, by its place in words. */
  lines: Map<number, { file: string; line: number }>;
  labels: Label[];
  /** Instructions are only there where a line says so. All other bytes are data. */
  code: Set<number>;
  gnu: boolean;
  /** The part before `main` was added here, as avr-gcc does it. */
  started: boolean;
  mistakes: Mistake[];
}

type Section = 'text' | 'data' | 'bss' | 'eeprom';
interface Place {
  file: string;
  line: number;
  column: number;
  /** The macro that made the line. */
  from?: string;
}
type Sign = { section: Section; offset: number; place: Place; name: string } | { value: bigint | undefined; set: boolean; place: Place; name: string };
interface Item {
  section: Section;
  offset: number;
  place: Place;
  work:
    | { do: 'code'; op: string; args: string; size: number }
    | { do: 'data'; each: number; values: readonly (string | readonly number[])[] }
    | { do: 'fill'; count: number; value: string }
    | { do: 'set'; name: string; value: string };
}
interface Macro {
  name: string;
  /** With names, as avr-as has them. Undefined: @0 to @9. */
  args: { name: string; standard: string }[] | undefined;
  lines: { text: string; place: Place }[];
}

const LIMITS = { mistakes: 60, items: 200_000, depth: 32, lines: 400_000, line: 4000 };
const KNOWN = new Map<string, Instruction[]>();
for (const i of INSTRUCTIONS) KNOWN.set(i.name, [...(KNOWN.get(i.name) ?? []), i]);
/** Directives that say nothing about the program itself. */
const QUIET = new Set(['.global', '.globl', '.extern', '.type', '.size', '.weak', '.file', '.ident', '.arch', '.title', '.list', '.nolist', '.listmac', '.overlap', '.nooverlap', '.func', '.endfunc', '.message', '.print', '.csegsize', '.local', '.hidden']);
const SECTIONS: readonly (readonly [RegExp, Section])[] = [[/^\.(text|progmem|init|fini|vectors|lowtext|jumptables|trampolines)/, 'text'], [/^\.(data|rodata)/, 'data'], [/^\.(bss|noinit)/, 'bss'], [/^\.eeprom/, 'eeprom']];
const LABEL = /^\s*([A-Za-z_.][\w.$]*|\d+)\s*:/;
const PAIRS: Readonly<Record<string, number>> = { xl: 26, xh: 27, yl: 28, yh: 29, zl: 30, zh: 31 };

/** Splits at commas that do not stand in brackets or quotes. */
function parts(text: string): { text: string; at: number }[] {
  const out: { text: string; at: number }[] = [];
  let depth = 0;
  let from = 0;
  let quote = '';
  const push = (to: number) => {
    const raw = text.slice(from, to);
    out.push({ text: raw.trim(), at: from + raw.length - raw.trimStart().length });
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'") quote = c;
    else if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === ',' && depth <= 0) {
      push(i);
      from = i + 1;
    }
  }
  if (text.trim()) push(text.length);
  return out;
}

/** What stands between the "$" of a line, each with spaces in front so that its letters keep their places. */
function pieces(text: string): string[] {
  const out: string[] = [];
  let from = 0;
  let quote = false;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '"' && text[i - 1] !== '\\') quote = !quote;
    if (text[i] !== '$' || quote || !/^\$(\s|$)/.test(text.slice(i, i + 2)) || !/^(|\s)$/.test(text[i - 1] ?? '')) continue;
    out.push(' '.repeat(from) + text.slice(from, i));
    from = i + 1;
  }
  return [...out, ' '.repeat(from) + text.slice(from)];
}

/** The lines of a file without comments, and with those joined that end in a backslash. Letters keep their places. */
function clean(code: string): { text: string; line: number }[] {
  let inside = false;
  const out: { text: string; line: number }[] = [];
  let open: { text: string; line: number } | undefined;
  for (const [n, raw] of code.split(/\r\n|\n|\r/).entries()) {
    let text = '';
    let quote = '';
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i]!;
      if (inside) {
        if (c === '*' && raw[i + 1] === '/') {
          inside = false;
          text += ' ';
          i++;
        }
        text += ' ';
      } else if (quote) {
        text += c;
        if (c === '\\' && i + 1 < raw.length) text += raw[++i];
        else if (c === quote) quote = '';
      } else if (c === ';' || (c === '/' && raw[i + 1] === '/')) break;
      else if (c === '/' && raw[i + 1] === '*') {
        inside = true;
        text += '  ';
        i++;
      } else {
        // A single quote also stands alone in front of a letter.
        if (c === '"' || (c === "'" && /^'(\\.[^']*|.)'/.test(raw.slice(i)))) quote = c;
        text += c === '\t' ? ' ' : c;
      }
    }
    if (open) open.text += ` ${text}`;
    const line = open ?? { text, line: n + 1 };
    if (/\\\s*$/.test(line.text) && line.text.length < LIMITS.line) {
      line.text = line.text.replace(/\\\s*$/, '');
      open = line;
      continue;
    }
    open = undefined;
    out.push(line);
  }
  if (open) out.push(open);
  return out;
}

/** Which of the two notations a program is written in, when its name does not say it clearly. */
export function dialect(main: Source): 'gnu' | 'avrasm' {
  const code = clean(main.code).map((l) => l.text).join('\n');
  // Only blanks may stand in front: \s also takes the ends of empty lines, and a program with many of those would take minutes.
  const old = /^ *\.(cseg|dseg|eseg|def|device|endmacro)\b|^ *[.#]include +["<][^">\n]*def\.inc[">]|^ *\.equ +\w+ *=/im.test(code);
  const gnu = /^ *# *include *<(avr|util)\/|^ *\.(section|text|global|globl|data|bss|asciz|ascii|type|extern)\b/im.test(code);
  if (old !== gnu) return old ? 'avrasm' : 'gnu';
  return /\.asm$/i.test(main.name) ? 'avrasm' : 'gnu';
}

/** How many letters have to change to get from one word to the other, up to 3. */
function apart(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1])));
    row = next;
  }
  return row[b.length]!;
}
const nearest = (word: string, list: Iterable<string>): string | undefined => {
  let best: string | undefined;
  let least = word.length > 3 ? 3 : 2;
  for (const w of list) {
    const n = Math.abs(w.length - word.length) < least ? apart(word, w) : least;
    if (n < least) [best, least] = [w, n];
  }
  return best;
};

const RANGE: Readonly<Partial<Record<Arg, readonly [string, string]>>> = {
  d: ['r0 ile r31 arasında bir yazmaç', 'a register from r0 to r31'], r: ['r0 ile r31 arasında bir yazmaç', 'a register from r0 to r31'],
  dh: ['r16 ile r31 arasında bir yazmaç', 'a register from r16 to r31'], rh: ['r16 ile r31 arasında bir yazmaç', 'a register from r16 to r31'],
  dm: ['r16 ile r23 arasında bir yazmaç', 'a register from r16 to r23'], rm: ['r16 ile r23 arasında bir yazmaç', 'a register from r16 to r23'],
  dw: ['çift numaralı bir yazmaç', 'a register with an even number'], rw: ['çift numaralı bir yazmaç', 'a register with an even number'], dp: ['r24, r26, r28 ya da r30', 'r24, r26, r28 or r30'],
  K: ['0 ile 255 arasında bir sayı', 'a number from 0 to 255'], Kc: ['0 ile 255 arasında bir sayı', 'a number from 0 to 255'], K6: ['0 ile 63 arasında bir sayı', 'a number from 0 to 63'],
  A: ['0 ile 63 arasında bir yazmaç adresi', 'the address of an I/O register from 0 to 63'], A5: ['0 ile 31 arasında bir yazmaç adresi', 'the address of an I/O register from 0 to 31'], b: ['0 ile 7 arasında bir bit numarası', 'the number of a bit from 0 to 7'], s: ['0 ile 7 arasında bir bit numarası', 'the number of a bit from 0 to 7'],
  j7: ['bir etiket', 'a label'], j12: ['bir etiket', 'a label'], ja: ['bir etiket', 'a label'], m: ['bellekte bir adres', 'an address in the memory'], 'Y+q': ['Y+sayı', 'Y+number'], 'Z+q': ['Z+sayı', 'Z+number'],
};
/** What an argument looks like, for somebody who wrote it wrong. */
const LOOK: Readonly<Partial<Record<Arg, string>>> = { d: 'r5', r: 'r6', dh: 'r16', rh: 'r17', dm: 'r16', rm: 'r17', dw: 'r24', rw: 'r30', dp: 'r24', K: '100', Kc: '100', K6: '1', A: 'PORTB', A5: 'PORTB', b: '5', s: '0', j7: 'label', j12: 'label', ja: 'label', m: '0x0100', 'Y+q': 'Y+1', 'Z+q': 'Z+1' };
const example = (i: Instruction): string => `${i.name} ${i.args.map((a) => LOOK[a] ?? a).join(', ')}`.trim();

class Assembler {
  readonly mistakes: Mistake[] = [];
  readonly items: Item[] = [];
  readonly signs = new Map<string, Sign>();
  private readonly chip: ChipPlan;
  private readonly sources: readonly Source[];
  private readonly gnu: boolean;
  private readonly aliases = new Map<string, number>();
  private readonly defines = new Map<string, { args: string[] | undefined; body: string }>();
  private readonly macros = new Map<string, Macro>();
  private readonly numbered = new Map<number, { item: number; section: Section; offset: number }[]>();
  private header: Names | undefined;
  /** What the first registers have on top of their I/O address in this program. */
  private offset = 0;
  private section: Section = 'text';
  private readonly sizes: Record<Section, number> = { text: 0, data: 0, bss: 0, eeprom: 0 };
  /** Highest place of each section. They may grow with jumps of .org. */
  readonly tops: Record<Section, number> = { text: 0, data: 0, bss: 0, eeprom: 0 };
  /** Those that are larger than the memory of the chip, which is told once. */
  private readonly over = new Set<Section>();
  private counted = 0;
  private expansions = 0;
  /** Conditions that are open: whether this part counts, and whether one of them did. */
  private readonly asks: { on: boolean; was: boolean; outer: boolean; place: Place }[] = [];
  private gather: { macro: Macro; repeat?: number; depth: number } | undefined;
  /** The second time round all names have their values. */
  private second = false;
  private now = 0;
  private done = false;

  constructor(chip: ChipPlan, sources: readonly Source[], gnu: boolean, hertz: number) {
    this.chip = chip;
    this.sources = sources;
    this.gnu = gnu;
    for (const name of [`__AVR_${chip.title}__`, `__${chip.title}__`]) this.defines.set(name, { args: undefined, body: '1' });
    if (gnu) {
      for (const [k, v] of [['__ASSEMBLER__', '1'], ['__AVR__', '1'], ['F_CPU', `${hertz}`], ['ARDUINO', '10800']] as const) this.defines.set(k, { args: undefined, body: v });
    }
  }

  // Mistakes

  complain(fault: Fault, place: Place, column = 0, soft = false): void {
    // Many warnings must not hide a mistake.
    if (this.full(soft)) return;
    const { file, line, from } = place;
    const [tr, en] = from ? [`${fault.tr} (${from} makrosunun içinde)`, `${fault.en} (inside the macro ${from})`] : [fault.tr, fault.en];
    if (this.mistakes.some((m) => m.file === file && m.line === line && m.en === en)) return;
    this.mistakes.push({ file, line, column: from ? place.column : column, tr, en, soft });
  }
  private full(soft: boolean): boolean {
    return this.mistakes.length >= LIMITS.mistakes && this.mistakes.filter((m) => m.soft === soft).length >= LIMITS.mistakes;
  }
  private attempt(place: Place, column: number, work: () => void): void {
    try {
      work();
    } catch (e) {
      if (!(e instanceof Fault)) throw e;
      this.complain(e, place, column + e.at);
    }
  }

  // Names and values

  private key(name: string): string {
    return this.gnu ? name : name.toLowerCase();
  }
  private address(section: Section, offset: number): number {
    const first = this.chip.ram[0];
    return section === 'text' ? (this.gnu ? offset : offset >> 1) : section === 'eeprom' ? offset : section === 'data' ? first + offset : first + this.tops.data + offset;
  }
  private look(name: string): bigint | number | undefined {
    const sign = this.signs.get(this.key(name));
    if (sign) return 'section' in sign ? this.address(sign.section, sign.offset) : sign.value;
    const { ram } = this.chip;
    switch (name) {
      case '__data_start': return ram[0];
      case '__data_end': case '__bss_start': return ram[0] + this.tops.data;
      case '__bss_end': return ram[0] + this.tops.data + this.tops.bss;
      case '__data_load_start': return this.tops.text;
    }
    return this.header?.values.get(name) ?? (this.gnu || !this.header ? undefined : this.header.values.get(name.toUpperCase()));
  }
  private readonly scope = (here: number): Scope => ({
    gnu: this.gnu,
    here,
    value: (name) => {
      const v = this.look(name);
      if (v !== undefined) return v;
      if (this.register(name) !== undefined) throw new Fault(`${name} bir yazmaç, burada bir sayı gerekiyor.`, `${name} is a register, but a number belongs here.`);
      if (!this.second && this.signs.has(this.key(name))) throw new Fault('', '', 0, name);
      const all = names(this.chip, this.gnu, this.offset).values;
      if (!this.header && (all.has(name) || all.has(name.toUpperCase()))) {
        const line = this.gnu ? '#include <avr/io.h>' : `.include "${this.chip.id.replace('atmega', 'm').replace('attiny', 'tn').replace('p', 'P')}def.inc"`;
        throw new Fault(`"${name}" adı bilinmiyor. Çipin yazmaç adları için programın başına ${line} yaz.`, `The name "${name}" is not known. For the register names of the chip write ${line} at the top.`);
      }
      const close = nearest(name, [...[...this.signs.values()].map((s) => s.name), ...(this.header?.values.keys() ?? [])]);
      if (/^(l?pgm|digital|analog|serial)/i.test(name)) throw new Fault(`"${name}" Arduino dilinden. Assembler'da fonksiyonların kendisi yok, yazmaçlarla çalışılır.`, `"${name}" belongs to the Arduino language. In assembly there are no such functions, one works with the registers.`);
      throw new Fault(`"${name}" diye bir ad yok.${close ? ` ${close} mi demek istedin?` : ''}`, `There is no name "${name}".${close ? ` Did you mean ${close}?` : ''}`, 0, name);
    },
    near: (n, forward) => {
      const all = this.numbered.get(n) ?? [];
      if (!this.second && forward) throw new Fault('', '', 0, `${n}f`);
      // They stand in the order of the program. Here comes the first one behind this place.
      let next = 0;
      for (let end = this.second ? all.length : 0; next < end; ) {
        const middle = (next + end) >> 1;
        if (all[middle]!.item > this.now) end = middle;
        else next = middle + 1;
      }
      const at = this.second ? all[forward ? next : next - 1] : all.at(-1);
      return at && this.address(at.section, at.offset);
    },
    defined: (name) => this.defines.has(name) || this.signs.has(this.key(name)) || this.aliases.has(this.key(name)) || !!this.header?.values.has(name),
  });
  private sum(text: string, here = this.address(this.section, this.sizes[this.section])): bigint {
    // avr-libc has these two as macros.
    const plain = this.gnu && this.header ? text.replace(/\b_SFR_IO_ADDR\s*\(([^()]*)\)/g, (_, x: string) => `((${x})-${this.offset})`).replace(/\b_SFR_(?:MEM_ADDR|BYTE|WORD)\s*\(([^()]*)\)/g, '($1)') : text;
    return evaluate(plain, this.scope(here));
  }
  private number(text: string, here?: number): number {
    return Number(this.sum(text, here));
  }
  /** A number that has to be known the first time round. */
  private early(text: string): number {
    try {
      return this.number(text);
    } catch (e) {
      if (e instanceof Fault && e.unknown) throw new Fault(e.tr || `"${e.unknown}" burada henüz bilinmiyor. Değerini bu satırdan önce ver.`, e.en || `"${e.unknown}" is not known yet. Give it its value before this line.`, e.at);
      throw e;
    }
  }
  /** The number of a register, if that is what the text says. */
  private register(text: string): number | undefined {
    const lower = text.toLowerCase();
    const n = /^r(\d\d?)$/.exec(lower);
    if (n) return Number(n[1]) < 32 ? Number(n[1]) : undefined;
    return PAIRS[lower] ?? this.aliases.get(this.key(text));
  }

  // The first time round: every line gets its place

  run(): void {
    const main = this.sources[0];
    if (main) this.file(main, 0);
    if (this.gather) this.complain(new Fault(this.gather.repeat === undefined ? `${this.gather.macro.name} makrosu bitmiyor: .endm eksik.` : '.rept bitmiyor: .endr eksik.', this.gather.repeat === undefined ? `The macro ${this.gather.macro.name} has no end: .endm is missing.` : '.rept has no end: .endr is missing.'), this.gather.macro.lines[0]?.place ?? { file: main?.name ?? '', line: 1, column: 0 });
    for (const a of this.asks) this.complain(new Fault('Bu koşul bitmiyor: .endif ya da #endif eksik.', 'This condition has no end: .endif or #endif is missing.'), a.place);
  }
  private file(source: Source, depth: number): void {
    for (const { text, line } of clean(source.code)) {
      if (this.done) return;
      this.line(text, { file: source.name, line, column: text.length - text.trimStart().length }, depth);
    }
  }
  private line(text: string, place: Place, depth: number): void {
    if (++this.counted > LIMITS.lines) {
      if (this.counted === LIMITS.lines + 1) this.complain(new Fault('Program çok uzun ya da bir makro kendini durmadan çağırıyor.', 'The program is too long, or a macro calls itself without end.'), place);
      this.done = true;
      return;
    }
    // avr-as takes a "$" between two instructions like the end of a line. Without spaces around it, it begins a number.
    const split = this.gnu && text.includes('$');
    if (split && text.length > LIMITS.line) return this.complain(new Fault('Bu satır çok uzun. Komutları ayrı satırlara yaz.', 'This line is too long. Write the instructions on lines of their own.'), place);
    for (const part of split ? pieces(text) : [text]) this.attempt(place, 0, () => this.read(part, { ...place, column: part.length - part.trimStart().length }, depth));
  }
  private read(text: string, place: Place, depth: number): void {
    const word = /^\s*([.#]\s*\w+)/.exec(text)?.[1]?.replace(/\s/g, '').toLowerCase() ?? '';
    if (this.gather) return this.collect(word, text, place, depth);
    const hash = word[0] === '#' || /^\s*#/.test(text);
    const rest = text.replace(/^\s*[.#]\s*\w+/, '');
    const at = text.length - rest.length;
    if (['.if', '.ifdef', '.ifndef', '#if', '#ifdef', '#ifndef'].includes(word)) {
      const outer = this.active;
      const on = outer && this.ask(word.slice(1), rest, at, hash);
      this.asks.push({ on, was: on, outer, place });
      return;
    }
    if (['.else', '.elif', '.elseif', '.endif', '#else', '#elif', '#endif'].includes(word)) {
      const top = this.asks.at(-1);
      if (!top) throw new Fault(`Bundan önce bir koşul yok: ${word} neye ait?`, `There is no condition before this: what does ${word} belong to?`, at - word.length);
      if (word.endsWith('endif')) this.asks.pop();
      else {
        top.on = top.outer && !top.was && (word.endsWith('else') || this.ask('if', rest, at, hash));
        top.was ||= top.on;
      }
      return;
    }
    if (!this.active) return;
    if (hash) return this.prepare(word, rest, at, place, depth);
    this.statement(this.expand(text), place, depth);
  }
  private get active(): boolean {
    return this.asks.at(-1)?.on ?? true;
  }
  private ask(how: string, rest: string, at: number, hash: boolean): boolean {
    try {
      if (how !== 'if') {
        const name = rest.trim();
        if (!/^\w+$/.test(name)) throw new Fault('Buraya tek bir ad gelir.', 'One name belongs here.');
        return this.scope(0).defined(name) === (how === 'ifdef');
      }
      const plain = rest.replace(/\bdefined\s*(\(\s*(\w+)\s*\)|(\w+))/g, (all, _b, a?: string, b?: string) => (this.scope(0).defined((a ?? b)!) ? '1' : '0').padEnd(all.length));
      // Names that nobody knows count as 0 after #if.
      if (!hash) return this.early(this.expand(plain)) !== 0;
      const scope = this.scope(0);
      return evaluate(this.expand(plain), { ...scope, value: (name) => this.look(name) ?? 0 }, true) !== 0n;
    } catch (e) {
      if (e instanceof Fault) e.at += at;
      throw e;
    }
  }

  /** Lines that begin with #. */
  private prepare(word: string, rest: string, at: number, place: Place, depth: number): void {
    switch (word) {
      case '#': case '#pragma': case '#line': case '#message': case '#warning': return;
      case '#error': throw new Fault(rest.trim() || 'Program burada bir hata bildiriyor.', rest.trim() || 'The program reports an error here.', at);
      case '#undef': return void this.defines.delete(rest.trim());
      case '#define': {
        const m = /^\s*([A-Za-z_]\w*)(\(([^)]*)\))?\s*(.*)$/.exec(rest);
        if (!m) throw new Fault('#define arkasına bir ad gelir.', 'After #define comes a name.', at);
        const value = m[4]!.trim();
        if (m[1] === '__SFR_OFFSET') this.offset = Number(this.early(value || '0'));
        this.defines.set(m[1]!, { args: m[2] ? m[3]!.split(',').map((a) => a.trim()).filter(Boolean) : undefined, body: value });
        return;
      }
      case '#include': return this.include(rest, at, place, depth);
    }
    throw new Fault(`${word} diye bir yönerge yok. Açıklama satırı için ; ya da // kullan.`, `There is no directive ${word}. For a comment use ; or //.`);
  }
  private include(rest: string, at: number, place: Place, depth: number): void {
    const name = /^\s*(?:"([^"]+)"|<([^>]+)>)/.exec(rest);
    const file = name?.[1] ?? name?.[2];
    if (!file) throw new Fault('Dosyanın adı tırnak içinde yazılır: .include "ad.inc"', 'The name of the file stands in quotes: .include "name.inc"', at);
    const own = this.sources.find((s) => s.name.toLowerCase() === file.toLowerCase());
    if (own) {
      if (depth >= LIMITS.depth) this.done = true;
      if (this.done) throw new Fault(`${file} kendini durmadan içine alıyor.`, `${file} includes itself without end.`, at);
      return this.file(own, depth + 1);
    }
    const header = headerOf(file);
    if (!header) {
      if (/^(avr|util|stdint|inttypes|Arduino)/.test(file)) throw new Fault(`${file} burada yok. Assembler için gerekli adlar <avr/io.h> içindedir.`, `${file} is not here. The names that assembly needs are in <avr/io.h>.`, at);
      throw new Fault(`"${file}" dosyası projede yok. Dosya sekmelerinden aynı adla ekle.`, `There is no file "${file}" in the project. Add it with the same name next to the tabs of the files.`, at);
    }
    const { chip } = this;
    if (header.chip && header.chip !== chip.id && !(header.chip === 'atmega328' && chip.id === 'atmega328p')) this.complain(new Fault(`${file} başka bir çip için. Bu kartta ${chip.title} var, onun adları kullanıldı.`, `${file} is for another chip. This board has the ${chip.title}, and its names are used.`), place, at, true);
    if (header.gnu !== this.gnu) this.complain(new Fault(header.gnu ? 'Bu dosya avr-as yazımı için. Bu programda etiketler ve .org sözcük (2 bayt) sayar.' : 'Bu dosya AVRASM2 yazımı için. Bu programda etiketler ve .org bayt sayar. Öteki yazım için dosyanın adı .asm ile bitsin.', header.gnu ? 'This file is for the notation of avr-as. In this program labels and .org count words of 2 bytes.' : 'This file is for the notation of AVRASM2. In this program labels and .org count bytes. For the other notation the name of your file has to end in .asm.'), place, at, true);
    if (!this.header) {
      if (this.gnu && !this.defines.has('__SFR_OFFSET')) this.offset = 32;
      if (!this.gnu) this.offset = 0;
      this.header = names(chip, this.gnu, this.offset);
    }
  }

  /** Puts in what #define says. */
  private expand(text: string, without: readonly string[] = []): string {
    if (![...this.defines.keys()].some((d) => text.includes(d))) return text;
    let out = '';
    let i = 0;
    while (i < text.length) {
      const rest = text.slice(i);
      const quoted = /^"(?:\\.|[^"\\])*"?|^'(?:\\.[^']*|.)'/.exec(rest)?.[0];
      const word = quoted ?? /^[A-Za-z_]\w*|^\d\w*/.exec(rest)?.[0] ?? rest[0]!;
      i += word.length;
      const define = quoted || without.includes(word) ? undefined : this.defines.get(word);
      if (!define || word === 'defined') {
        out += word;
        continue;
      }
      if (++this.expansions > LIMITS.lines || out.length > LIMITS.line) throw new Fault('#define ile yazılanlar açılınca çok uzuyor.', 'What #define stands for gets too long.');
      let { body } = define;
      if (define.args) {
        const open = /^\s*\(/.exec(text.slice(i));
        if (!open) {
          out += word;
          continue;
        }
        let depth = 1;
        let end = i + open[0].length;
        for (; end < text.length && depth; end++) depth += text[end] === '(' ? 1 : text[end] === ')' ? -1 : 0;
        if (depth) throw new Fault(`${word}(...) içinde bir ")" eksik.`, `A ")" is missing in ${word}(...).`);
        const given = parts(text.slice(i + open[0].length, end - 1)).map((p) => this.expand(p.text, without));
        i = end;
        for (const [n, a] of define.args.entries()) body = body.replace(new RegExp(`\\b${a}\\b`, 'g'), () => given[n] ?? '');
      }
      out += this.expand(body.replace(/\s*##\s*/g, ''), [...without, word]);
    }
    return out;
  }

  // Macros

  private collect(word: string, text: string, place: Place, depth: number): void {
    const g = this.gather!;
    if (word === '.macro' || word === '.rept') g.depth++;
    if (word === '.endm' || word === '.endmacro' || word === '.endr') {
      if (--g.depth) return void g.macro.lines.push({ text, place });
      this.gather = undefined;
      if (g.repeat === undefined) return void this.macros.set(g.macro.name.toLowerCase(), g.macro);
      if (depth >= LIMITS.depth) throw new Fault('Çok fazla iç içe.', 'Nested too deeply.');
      for (let i = 0; i < g.repeat && g.macro.lines.length && !this.done; i++) for (const l of g.macro.lines) this.line(l.text, l.place, depth + 1);
      return;
    }
    g.macro.lines.push({ text, place });
  }
  private call(macro: Macro, rest: string, place: Place, depth: number): void {
    if (depth >= LIMITS.depth) this.done = true;
    if (this.done) throw new Fault(`${macro.name} makrosu kendini durmadan çağırıyor.`, `The macro ${macro.name} calls itself without end.`);
    const given = parts(rest).map((p) => p.text);
    const { args } = macro;
    if (args && given.length > args.length) throw new Fault(`${macro.name} makrosu ${args.length} değer alır, ${given.length} verildi.`, `The macro ${macro.name} takes ${args.length} values, ${given.length} were given.`);
    const count = this.counted;
    for (const { text } of macro.lines) {
      const line = args
        ? text.replace(/\\(@|\(\)|\w+)/g, (all, name: string) => {
            if (name === '@') return String(count);
            if (name === '()') return '';
            const n = args.findIndex((a) => a.name === name);
            return n < 0 ? all : given[n] || args[n]!.standard;
          })
        : text.replace(/@(\d)/g, (_, n: string) => given[Number(n)] ?? '');
      this.line(line, { ...place, from: place.from ?? macro.name }, depth + 1);
    }
  }

  // One line

  private statement(text: string, place: Place, depth: number): void {
    let at = 0;
    const foreign = /[^\x00-\x7f]/.test(text) ? /(?![\x00-\x7f])\p{L}/u.exec(text.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])'/gu, (q) => ' '.repeat(q.length))) : null;
    if (foreign) throw new Fault(`Adlarda yalnız İngiliz alfabesinin harfleri kullanılabilir. "${foreign[0]}" yerine başka bir harf yaz.`, `Names can only have letters of the English alphabet. Write another letter instead of "${foreign[0]}".`, foreign.index);
    for (let m = LABEL.exec(text); m; m = LABEL.exec(text.slice(at))) {
      // `Y:` cannot be a label, but `r25:r24` is a pair.
      if (this.register(m[1]!) !== undefined) break;
      this.label(m[1]!, { ...place, column: at + m[0].indexOf(m[1]!) });
      at += m[0].length;
    }
    const rest = text.slice(at);
    const word = /^\s*([.\w$]+)/.exec(rest);
    if (!word) {
      const strange = rest.trim();
      if (strange) throw new Fault(`Bu satır "${strange[0]}" ile başlayamaz.`, `A line cannot begin with "${strange[0]}".`, at);
      return;
    }
    const op = word[1]!.toLowerCase();
    at += word[0].length;
    const args = text.slice(at);
    if (this.gnu && /^\s*=[^=]/.test(args)) return this.assign(word[1]!, args.replace('=', ' '), at, place, true);
    const macro = this.macros.get(op);
    try {
      if (macro) return this.call(macro, args, place, depth);
      if (op[0] === '.') return this.directive(op, args, place, depth);
      if (!KNOWN.has(op)) {
        const close = nearest(op, KNOWN.keys());
        throw new Fault(`"${word[1]}" diye bir komut yok.${close ? ` ${close} mi demek istedin?` : ''}`, `There is no instruction "${word[1]}".${close ? ` Did you mean ${close}?` : ''}`, -word[1]!.length);
      }
      if (this.section === 'bss' || this.section === 'eeprom') throw new Fault('Burada komut duramaz. Programa dönmek için .text ya da .cseg yaz.', 'Instructions cannot stand here. Write .text or .cseg to go back to the program.', -word[1]!.length);
      if (this.sizes.text & 1 && this.section === 'text') throw new Fault('Komutlar çift adreste başlar. Bundan önceki verilerin sonuna bir bayt ekle ya da .balign 2 yaz.', 'Instructions begin at even addresses. Add a byte to the data before this, or write .balign 2.', -word[1]!.length);
      this.add({ do: 'code', op, args, size: KNOWN.get(op)![0]!.long ? 4 : 2 }, { ...place, column: at });
    } catch (e) {
      if (e instanceof Fault) e.at += at;
      throw e;
    }
  }
  private label(name: string, place: Place): void {
    const here = { section: this.section, offset: this.sizes[this.section] };
    if (/^\d/.test(name)) {
      if (!this.gnu) throw new Fault('Etiketler bir harfle başlar.', 'Labels begin with a letter.', place.column);
      const n = Number(name);
      const all = this.numbered.get(n);
      const one = { item: this.items.length, ...here };
      if (all) all.push(one);
      else this.numbered.set(n, [one]);
      return;
    }
    if (this.gnu && this.header && name.endsWith('_vect')) {
      const n = vectorOf(this.chip, name);
      if (n === undefined) throw new Fault(`${this.chip.title} çipinde ${name} adında bir kesme yok.`, `The ${this.chip.title} has no interrupt called ${name}.`, place.column);
    }
    const before = this.signs.get(this.key(name));
    if (before) throw new Fault(`"${name}" adı ${before.place.line}. satırda zaten var.`, `The name "${name}" is there already, in line ${before.place.line}.`, place.column);
    this.signs.set(this.key(name), { ...here, place, name });
  }
  private assign(name: string, value: string, at: number, place: Place, again: boolean): void {
    const key = this.key(name);
    const before = this.signs.get(key);
    if (this.register(name) !== undefined) throw new Fault(`${name} bir yazmacın adı.`, `${name} is the name of a register.`, at);
    if (before && ('section' in before || (!before.set && !again))) throw new Fault(`"${name}" adı ${before.place.line}. satırda zaten var. Değişebilen sayılar için .set kullan.`, `The name "${name}" is there already, in line ${before.place.line}. For numbers that change use .set.`, at);
    const column = at + value.length - value.trimStart().length;
    let v: bigint | undefined;
    try {
      v = this.sum(value.trim());
    } catch (e) {
      if (!(e instanceof Fault)) throw e;
      e.at += column;
      // It may come later in the program.
      if (!e.unknown) throw e;
    }
    this.signs.set(key, { value: v, set: again, place, name });
    this.add({ do: 'set', name: key, value: value.trim() }, { ...place, column });
  }
  private add(work: Item['work'], place: Place, section = this.section): void {
    if (this.items.length >= LIMITS.items) {
      this.done = true;
      throw new Fault('Program çok uzun.', 'The program is too long.');
    }
    const size = work.do === 'code' ? work.size : work.do === 'fill' ? work.count : work.do === 'data' ? work.values.reduce((n, v) => n + (typeof v === 'string' ? work.each : v.length), 0) : 0;
    this.items.push({ section, offset: this.sizes[section], place, work });
    this.sizes[section] += size;
    this.tops[section] = Math.max(this.tops[section], this.sizes[section]);
    const most = section === 'text' ? this.chip.words * 2 : section === 'eeprom' ? this.chip.eeprom : this.chip.ram[1] + 1 - this.chip.ram[0];
    // With .org the place can be far behind the end at once.
    if (size && this.sizes[section] > most && !this.over.has(section)) {
      this.over.add(section);
      this.complain(new Fault(section === 'text' ? `Program çipe sığmıyor: ${this.chip.title} içinde ${most} bayt yer var.` : `Veriler sığmıyor: burada ${most} bayt yer var.`, section === 'text' ? `The program does not fit: the ${this.chip.title} has room for ${most} bytes.` : `The data does not fit: there is room for ${most} bytes.`), place);
    }
    if (this.sizes[section] > 1 << 20) this.done = true;
  }

  private directive(op: string, args: string, place: Place, depth: number): void {
    const list = parts(args);
    const first = list[0]?.text ?? '';
    const need = (n: number, tr: string, en: string) => {
      if (list.length < n) throw new Fault(tr, en);
    };
    const put = (each: number, values: readonly (string | readonly number[])[]) => this.add({ do: 'data', each, values }, place);
    const strings = (ends: readonly number[]) => {
      need(1, `${op} arkasına tırnak içinde bir yazı gelir.`, `After ${op} comes a text in quotes.`);
      return list.map((p) => {
        const m = /^"((?:\\.|[^"\\])*)"$/.exec(p.text);
        if (!m) throw new Fault('Yazı çift tırnak içinde durur.', 'The text stands in double quotes.', p.at);
        return [...letters(m[1]!), ...ends];
      });
    };
    if (QUIET.has(op)) return;
    switch (op) {
      case '.cseg': return void (this.section = 'text');
      case '.dseg': return void (this.section = 'bss');
      case '.eseg': return void (this.section = 'eeprom');
      case '.text': case '.data': case '.bss': return void (this.section = op.slice(1) as Section);
      case '.section': {
        const name = first.replace(/^"|"$/g, '');
        const to = SECTIONS.find(([r]) => r.test(name))?.[1];
        if (!to) throw new Fault(`"${name}" bölümü burada yok. .text, .data, .bss ya da .eeprom kullan.`, `There is no section "${name}" here. Use .text, .data, .bss or .eeprom.`);
        return void (this.section = to);
      }
      case '.device': {
        if (!`AT${this.chip.id.slice(2)}`.toLowerCase().startsWith(first.toLowerCase())) this.complain(new Fault(`Program ${first} için yazılmış, bu kartta ${this.chip.title} var.`, `The program is written for ${first}, and this board has the ${this.chip.title}.`), place, 0, true);
        return;
      }
      case '.include': return this.include(args, 0, place, depth);
      case '.exit': case '.end': return void (this.done = true);
      case '.error': case '.err': throw new Fault(first.replace(/^"|"$/g, '') || 'Program burada bir hata bildiriyor.', first.replace(/^"|"$/g, '') || 'The program reports an error here.');
      case '.warning': return this.complain(new Fault(first.replace(/^"|"$/g, ''), first.replace(/^"|"$/g, '')), place, 0, true);
      case '.def': {
        const m = /^\s*(\w+)\s*=\s*(\w+)\s*$/.exec(args);
        const n = m && this.register(m[2]!);
        if (!m || n === undefined || n === null) throw new Fault('Yazmaca ad vermek için: .def sayac = r16', 'To give a register a name: .def counter = r16');
        return void this.aliases.set(this.key(m[1]!), n);
      }
      case '.undef': return void this.aliases.delete(this.key(first));
      case '.equ': case '.set': {
        const m = /^\s*([A-Za-z_.][\w.]*)\s*[=,]/.exec(args);
        if (!m) throw new Fault(`Bir sayıya ad vermek için: ${op} HIZ = 100`, `To give a number a name: ${op} SPEED = 100`);
        return this.assign(m[1]!, args.slice(m[0].length), m[0].length, place, this.gnu || op === '.set');
      }
      case '.org': {
        need(1, '.org arkasına bir adres gelir.', 'After .org comes an address.');
        let to = this.early(first);
        if (this.section === 'text' && !this.gnu) to *= 2;
        if (this.section === 'bss' && !this.gnu) to -= this.chip.ram[0];
        const now = this.sizes[this.section];
        if (to < 0 || to > 1 << 20) throw new Fault('Bu adres belleğin dışında.', 'This address is outside of the memory.');
        if (this.gnu) {
          if (to < now) throw new Fault(`.org geriye gidemez: program şimdi 0x${now.toString(16)} adresinde.`, `.org cannot go back: the program is at 0x${now.toString(16)} now.`);
          return this.add({ do: 'fill', count: to - now, value: list[1]?.text ?? '0' }, place);
        }
        this.sizes[this.section] = to;
        return;
      }
      case '.db': case '.dc.b': {
        need(1, '.db arkasına sayılar ya da tırnak içinde bir yazı gelir.', 'After .db come numbers or a text in quotes.');
        if (this.section === 'bss') throw new Fault('RAM program başlarken boştur, içine buradan değer konamaz. Yer ayırmak için .byte kullan.', 'The RAM is empty when a program starts, so no values can be put there. To keep room use .byte.');
        const values = list.flatMap((p): (string | number[])[] => {
          const all = p.text[0] === '"' ? [...p.text.matchAll(/"((?:\\.|[^"\\])*)"/g)] : undefined;
          if (!all) return [p.text];
          if (!this.gnu && p.text.includes('\\')) this.complain(new Fault("Bu yazımda tırnak içindeki \\n gibi işaretler olduğu gibi yazılır. Satır sonu için ayrıca '\\n' ekle.", "In this notation signs such as \\n in a text are taken as they stand. For the end of a line add '\\n' by itself."), place, p.at, true);
          return [all.flatMap((m) => (this.gnu ? letters(m[1]!) : [...new TextEncoder().encode(m[1]!)]))];
        });
        put(1, values);
        if (this.section === 'text' && this.sizes.text & 1 && !this.gnu) {
          put(1, [[0]]);
          this.complain(new Fault('Tek sayıda bayt var. Program belleği ikişer bayt tutar, bu yüzden sona bir 0 eklendi.', 'The number of bytes is odd. The program memory holds them in twos, so a 0 was added at the end.'), place, 0, true);
        }
        return;
      }
      case '.byte':
        if (this.section === 'bss' && this.gnu) {
          // Here avr-as takes the numbers as they are, and the memory for variables begins with zeros.
          if (list.some((p) => this.early(p.text) !== 0)) throw new Fault(`.bss içindeki değişkenler hep 0 ile başlar. ${first} bayt yer ayırmak için .skip ${first} yaz; başka bir sayıyla başlasın istiyorsan .data bölümünü kullan.`, `Variables in .bss always begin with 0. To keep ${first} bytes write .skip ${first}; for another first value use the section .data.`);
          return this.room(list.length, '0', place);
        }
        if (this.section === 'bss' || (this.section === 'eeprom' && !this.gnu)) {
          need(1, '.byte arkasına kaç bayt yer ayrılacağı yazılır.', 'After .byte stands how many bytes to keep.');
          return this.room(this.early(first), '0', place);
        }
        need(1, '.byte arkasına sayılar gelir.', 'After .byte come numbers.');
        return put(1, list.map((p) => (/^"/.test(p.text) ? letters(p.text.replace(/^"|"$/g, '')) : p.text)));
      case '.dw': case '.word': case '.short': case '.hword': case '.2byte': case '.int': return put(2, list.map((p) => p.text));
      case '.dd': case '.long': case '.4byte': return put(4, list.map((p) => p.text));
      case '.dq': case '.quad': return put(8, list.map((p) => p.text));
      case '.ascii': return put(1, strings([]));
      case '.asciz': case '.string': return put(1, strings([0]));
      case '.space': case '.skip': case '.zero': return this.room(this.early(first), list[1]?.text ?? '0', place);
      case '.fill': {
        const [count, size] = [this.early(first), list[1] ? this.early(list[1].text) : 1];
        return size === 1 ? this.room(count, list[2]?.text ?? '0', place) : this.room(count * size, '0', place);
      }
      case '.align': case '.p2align': case '.balign': {
        const step = op === '.balign' ? this.early(first) : 2 ** this.early(first);
        if (!(step >= 1 && step <= 65536)) throw new Fault('Bu kadar hizalama yapılamaz.', 'It cannot be aligned to that.');
        return this.room((step - (this.sizes[this.section] % step)) % step, '0', place);
      }
      case '.comm': case '.lcomm': {
        const before = this.section;
        this.section = 'bss';
        try {
          this.label(first, place);
          this.room(this.early(list[1]?.text ?? '1'), '0', place);
        } finally {
          this.section = before;
        }
        return;
      }
      case '.macro': {
        const m = /^\s*([A-Za-z_]\w*)\s*(.*)$/.exec(args);
        if (!m) throw new Fault('.macro arkasına bir ad gelir.', 'After .macro comes a name.');
        if (KNOWN.has(m[1]!.toLowerCase())) throw new Fault(`${m[1]} bir komutun adı. Makroya başka bir ad ver.`, `${m[1]} is the name of an instruction. Give the macro another name.`);
        const names = m[2]!.split(/[\s,]+(?=\w)/).map((a) => a.trim().replace(/,$/, '')).filter(Boolean);
        this.gather = { depth: 1, macro: { name: m[1]!, lines: [], args: this.gnu || names.length ? names.map((a) => ({ name: a.split(/[:=]/)[0]!, standard: a.split('=')[1] ?? '' })) : undefined } };
        return;
      }
      case '.rept': {
        const repeat = this.early(first);
        if (repeat < 0 || repeat > 65536) throw new Fault('.rept en çok 65536 kez yineler.', '.rept repeats at most 65536 times.');
        this.gather = { depth: 1, repeat, macro: { name: '.rept', lines: [], args: undefined } };
        return;
      }
      case '.endm': case '.endmacro': case '.endr': throw new Fault(`${op} için bir başlangıç yok.`, `There is no beginning for ${op}.`, -op.length);
    }
    throw new Fault(`${op} yönergesi burada yok.`, `The directive ${op} is not here.`, -op.length);
  }
  private room(count: number, value: string, place: Place): void {
    if (count < 0 || count > 1 << 18) throw new Fault('Bu kadar yer ayrılamaz.', 'That much room cannot be kept.');
    this.add({ do: 'fill', count, value }, place);
  }

  // The second time round: everything becomes numbers

  finish(): { flash: Uint8Array; used: Uint8Array; eeprom: Uint8Array; lines: Map<number, { file: string; line: number }>; code: Set<number> } {
    this.second = true;
    const { chip, tops } = this;
    const flash = new Uint8Array(Math.min(chip.words * 2, tops.text + tops.data)).fill(255);
    const used = new Uint8Array(flash.length);
    const eeprom = new Uint8Array(Math.min(chip.eeprom, tops.eeprom)).fill(255);
    const lines = new Map<number, { file: string; line: number }>();
    const code = new Set<number>();
    for (const [i, item] of this.items.entries()) {
      if (this.full(false)) break;
      this.now = i;
      const { section, offset, place, work } = item;
      const write = (bytes: Iterable<number>) => {
        let at = offset + (section === 'data' ? tops.text : 0);
        if (section === 'bss') return;
        for (const b of bytes) {
          if (section === 'eeprom') eeprom[at++] = b;
          else {
            if (used[at] && section === 'text') throw new Fault(`0x${at.toString(16)} adresinde zaten bir şey var. İki .org birbirinin üstüne yazıyor.`, `There is something at 0x${at.toString(16)} already. Two .org write over each other.`);
            used[at] = 1;
            flash[at++] = b;
          }
        }
      };
      this.attempt(place, place.column, () => {
        const here = this.address(section, offset);
        switch (work.do) {
          case 'set': {
            const sign = this.signs.get(work.name);
            if (sign && 'value' in sign) sign.value = this.sum(work.value, here);
            return;
          }
          case 'fill': {
            const v = this.number(work.value, here) & 255;
            return write(Array.from({ length: work.count }, () => v));
          }
          case 'data':
            return write(
              work.values.flatMap((v) => {
                if (typeof v !== 'string') return v;
                const n = this.sum(v, here);
                const bits = BigInt(work.each * 8);
                if (n < -(1n << (bits - 1n)) || n >= 1n << bits) throw new Fault(`${n} sayısı ${work.each} bayta sığmaz.`, `The number ${n} does not fit into ${work.each} ${work.each > 1 ? 'bytes' : 'byte'}.`);
                return Array.from({ length: work.each }, (_, k) => Number((n >> BigInt(8 * k)) & 255n));
              }),
            );
          case 'code': {
            const words = this.encode(work.op, work.args, offset, place);
            write(words.flatMap((w) => [w & 255, w >> 8]));
            code.add(offset >> 1);
            if (place.file) lines.set(offset >> 1, { file: place.file, line: place.line });
          }
        }
      });
    }
    return { flash, used, eeprom, lines, code };
  }

  private encode(op: string, text: string, offset: number, place: Place): number[] {
    const list = parts(text);
    const forms = KNOWN.get(op)!.filter((f) => f.args.length === list.length);
    if (!forms.length) {
      const all = KNOWN.get(op)!;
      throw new Fault(`${op} böyle yazılır: ${all.slice(0, 3).map(example).join(' ya da ')}`, `${op} is written like this: ${all.slice(0, 3).map(example).join(' or ')}`);
    }
    // Those with a pointer have a form for each of its ways.
    const marks = list.map((p) => p.text.replace(/\s/g, '').toUpperCase());
    const form = forms.find((f) => f.args.every((a, i) => (/^-?[XYZ]/.test(a) ? (a.endsWith('q') ? marks[i]!.startsWith(a.slice(0, 2)) : marks[i] === a) : true)));
    if (!form) {
      if ((op === 'ld' || op === 'st') && marks.some((m) => /^[YZ]\+./.test(m))) throw new Fault(`Uzaklık vermek için ${op}d kullan: ${op === 'ld' ? 'ldd r16, Z+1' : 'std Z+1, r16'}`, `To reach further use ${op}d: ${op === 'ld' ? 'ldd r16, Z+1' : 'std Z+1, r16'}`);
      throw new Fault(`${op} böyle yazılır: ${forms.slice(0, 4).map(example).join(' ya da ')}`, `${op} is written like this: ${forms.slice(0, 4).map(example).join(' or ')}`);
    }
    let word = fixed(form.bits);
    let next = 0;
    for (const [i, arg] of form.args.entries()) {
      const { text: t, at } = list[i]!;
      try {
        const v = this.argument(arg, t, form, offset, { ...place, column: place.column + at });
        if (arg === 'm') next = v;
        else if (arg === 'ja') {
          next = v & 0xffff;
          word |= fill(form.bits, 'k', v >> 16);
        } else if (letterOf(arg)) word |= fill(form.bits, letterOf(arg), v);
      } catch (e) {
        if (e instanceof Fault) e.at += at;
        throw e;
      }
    }
    // tst, clr, lsl and rol are others with the same register twice.
    if (form.alias && form.args.length === 1 && form.bits.includes('r')) word |= fill(form.bits, 'r', this.register(list[0]!.text)!);
    if (decode(word, next, 0, this.chip).op === OP.none) throw new Fault(`${this.chip.title} ${op} komutunu bilmez.${/^f?mul/.test(op) ? ' Çarpmayı toplama ve kaydırma ile yap.' : op === 'jmp' || op === 'call' ? ` Yerine r${op} kullan.` : ''}`, `The ${this.chip.title} does not know ${op}.${/^f?mul/.test(op) ? ' Multiply with additions and shifts.' : op === 'jmp' || op === 'call' ? ` Use r${op} instead.` : ''}`);
    return form.long ? [word, next] : [word];
  }

  /** The number that goes into the instruction for one argument. */
  private argument(arg: Arg, text: string, form: Instruction, offset: number, place: Place): number {
    const { name } = form;
    const wrong = (v?: number): never => {
      const [tr, en] = RANGE[arg] ?? [arg, arg];
      const register = arg[0] === 'd' || arg[0] === 'r';
      const got = v === undefined || v === Number(text) || (register && /^r\d+$/i.test(text)) ? text : `${text} = ${register ? 'r' : ''}${v}`;
      let more: readonly [string, string] = ['', ''];
      if ((arg === 'dh' || arg === 'rh') && v !== undefined) more = [` Önce r16 gibi birine yaz, sonra mov ile taşı.`, ` Use one such as r16 first, then move it with mov.`];
      if (arg === 'K' && v !== undefined) more = [` Büyük sayıyı ikiye böl: lo8(...) ve hi8(...).`, ` Split a large number in two: lo8(...) and hi8(...).`];
      throw new Fault(`${name} için buraya ${tr} gelir, ${got} olmaz.${more[0]}`, `For ${name} this has to be ${en}, not ${got}.${more[1]}`);
    };
    const range = (v: number, low: number, high: number): number => (v < low || v > high ? wrong(v) : v);
    if (/^-?[XYZ]/.test(arg)) {
      if (!arg.endsWith('q')) return 0;
      const q = text.slice(text.indexOf('+') + 1).trim();
      return q ? range(this.number(q), 0, 63) : wrong();
    }
    if (arg[0] === 'd' || arg[0] === 'r') {
      // Some write both halves of a pair.
      const pair = /^(\w+)\s*:\s*(\w+)$/.exec(text);
      const n = this.register(pair ? pair[2]! : text);
      if (n === undefined) {
        if (/^r\d+$/i.test(text)) throw new Fault(`${text} yok: yazmaçlar r0 ile r31 arasındadır.`, `There is no ${text}: the registers go from r0 to r31.`);
        return wrong();
      }
      if (pair && this.register(pair[1]!) !== n + 1) throw new Fault('Çift, art arda gelen iki yazmaçtır ve büyüğü önce yazılır: r25:r24', 'A pair is two registers in a row with the higher one first: r25:r24');
      const kind = arg.slice(1);
      if (kind === 'h' && n < 16) wrong(n);
      if (kind === 'm' && (n < 16 || n > 23)) wrong(n);
      if (kind === 'w' && n & 1) wrong(n);
      if (kind === 'p' && (n < 24 || n & 1)) wrong(n);
      return kind === 'h' ? n - 16 : kind === 'm' ? n - 16 : kind === 'w' ? n / 2 : kind === 'p' ? (n - 24) / 2 : n;
    }
    // In avr-as the place counts behind the instruction, in AVRASM2 at it.
    const here = this.gnu ? offset + (form.long ? 4 : 2) : offset >> 1;
    const io = this.header?.registers.get(text) ?? (this.gnu ? undefined : this.header?.registers.get(text.toUpperCase()));
    if (arg === 'A' || arg === 'A5') {
      const v = this.number(text, here);
      const most = arg === 'A' ? 63 : 31;
      const real = (io?.at ?? 0) - 0x20;
      if (io && real > most) throw new Fault(`${text} yazmacı ${name} için çok uzakta. ${arg === 'A5' && real < 64 ? `in ile al, biti değiştir, out ile geri yaz.` : 'Yerine lds ve sts kullan.'}`, `The register ${text} is too far away for ${name}. ${arg === 'A5' && real < 64 ? 'Take it with in, change the bit and write it back with out.' : 'Use lds and sts instead.'}`);
      if (io && v !== real) {
        const fault = new Fault(`<avr/io.h> içinde ${text} bellek adresidir (0x${v.toString(16)}). ${name} için _SFR_IO_ADDR(${text}) yaz, ya da #include satırından önce #define __SFR_OFFSET 0 yaz.`, `In <avr/io.h> ${text} is the address in the memory (0x${v.toString(16)}). For ${name} write _SFR_IO_ADDR(${text}), or put #define __SFR_OFFSET 0 before the #include.`);
        if (v > most) throw fault;
        this.complain(fault, place, place.column, true);
      }
      return range(v, 0, most);
    }
    const v = this.number(text, here);
    switch (arg) {
      case 'K': case 'Kc': {
        // avr-as also takes numbers such as ~(1 << 7). AVRASM2 takes all of them and keeps the low byte.
        if (this.gnu) range(v, -255, 255);
        else if (v < -128 || v > 255) this.complain(new Fault(`${v === Number(text) ? text : `${text} = ${v}`} bir bayta sığmaz, yalnız alt baytı (${v & 255}) kullanıldı.`, `${v === Number(text) ? text : `${text} = ${v}`} does not fit into a byte, and only its low byte (${v & 255}) is used.`), place, place.column, true);
        return arg === 'K' ? v & 255 : 255 - (v & 255);
      }
      case 'K6': return range(v, 0, 63);
      case 'b': case 's': return range(v, 0, 7);
      case 'm':
        if (io && v !== io.at) this.complain(new Fault(`${text} burada giriş/çıkış adresi (0x${v.toString(16)}). ${name} bellek adresi ister: ${text} + 0x20 yaz, ya da ${name === 'lds' ? 'in' : 'out'} kullan.`, `${text} is an I/O address here (0x${v.toString(16)}). ${name} wants the address in the memory: write ${text} + 0x20, or use ${name === 'lds' ? 'in' : 'out'}.`), place, place.column, true);
        return range(v, 0, 65535);
      default: {
        // A jump.
        if (this.gnu && v & 1) throw new Fault('Atlanacak yer çift bir adres olmalı.', 'The place to jump to has to be an even address.');
        const to = this.gnu ? v / 2 : v;
        const { words } = this.chip;
        if (to < 0 || to >= words) throw new Fault(`${text} program belleğinin dışında.`, `${text} is outside of the program memory.`);
        if (arg === 'ja') return to;
        let k = to - ((offset >> 1) + 1);
        const reach = arg === 'j7' ? 64 : 2048;
        // On small chips a jump may go around the end of the memory.
        if (words <= 4096) k = ((((k + words / 2) % words) + words) % words) - words / 2;
        if (k < -reach || k >= reach) {
          const far = Math.abs(k);
          if (arg === 'j7') throw new Fault(`${text} çok uzakta: ${name} en çok 64 sözcük öteye atlar, burası ${far} sözcük. Tersini soran dallanma ile bir rjmp'in üstünden atla.`, `${text} is too far away: ${name} reaches 64 words, and this is ${far} words. Use the opposite branch to jump over an rjmp.`);
          throw new Fault(`${text} çok uzakta: ${name} en çok 2048 sözcük öteye gider. ${name.slice(1)} kullan.`, `${text} is too far away: ${name} reaches 2048 words. Use ${name.slice(1)}.`);
        }
        return k & (2 * reach - 1);
      }
    }
  }
}

/** What avr-gcc puts in front of `main`: the table of the interrupts, an empty r1, the stack, and the variables. */
function beginning(chip: ChipPlan, taken: ReadonlyMap<number, string>, data: number, bss: number): string {
  const jump = chip.large ? 'jmp' : 'rjmp';
  const call = chip.large ? 'call' : 'rcall';
  const table = Array.from({ length: chip.vectors }, (_, n) => `${jump} ${n ? (taken.get(n) ?? '__no_interrupt') : '__start'}`);
  const copy = ['ldi r26, lo8(__data_start)', 'ldi r27, hi8(__data_start)', 'ldi r30, lo8(__data_load_start)', 'ldi r31, hi8(__data_load_start)', ...(chip.wide ? ['ldi r16, hh8(__data_load_start)', 'out 0x3b, r16'] : []), `ldi r17, hi8(__data_end)`, 'rjmp 2f', `1: ${chip.wide ? 'elpm' : 'lpm'} r0, Z+`, 'st X+, r0', '2: cpi r26, lo8(__data_end)', 'cpc r27, r17', 'brne 1b'];
  const clear = ['ldi r26, lo8(__bss_start)', 'ldi r27, hi8(__bss_start)', 'ldi r17, hi8(__bss_end)', 'rjmp 2f', '1: st X+, r1', '2: cpi r26, lo8(__bss_end)', 'cpc r27, r17', 'brne 1b'];
  return ['.text', ...table, `__no_interrupt: ${jump} 0`, '__start: eor r1, r1', 'out 0x3f, r1', `ldi r28, ${chip.ram[1] & 255}`, `ldi r29, ${chip.ram[1] >> 8}`, 'out 0x3e, r29', 'out 0x3d, r28', ...(data ? copy : []), ...(bss ? clear : []), `${call} main`, 'cli', '1: rjmp 1b'].join('\n');
}

/** Turns a program in assembly into the numbers that the chip understands. The first source is the program, the others are what it may include. */
export function assemble(sources: readonly Source[], chip: ChipPlan, hertz = 16e6): Assembled {
  const main = sources[0] ?? { name: '', code: '' };
  const gnu = dialect(main) === 'gnu';
  let work = new Assembler(chip, sources, gnu, hertz);
  work.run();
  let started = false;
  if (gnu && work.signs.has('main')) {
    // With `main` it is a program for avr-gcc, which begins with a part of its own.
    const taken = new Map<number, string>();
    for (const [name, sign] of work.signs) {
      const n = 'section' in sign ? vectorOf(chip, name) : undefined;
      if (n !== undefined) taken.set(n, name);
    }
    const first: Source = { name: '', code: `${beginning(chip, taken, work.tops.data, work.tops.bss)}\n.include "${main.name}"` };
    work = new Assembler(chip, [first, ...sources], gnu, hertz);
    work.run();
    started = true;
  } else if (gnu) {
    for (const [name, sign] of work.signs) {
      if (!('section' in sign)) continue;
      if (vectorOf(chip, name) !== undefined) work.complain(new Fault(`${name} kesme tablosuna girmedi. Tablo, programda main: etiketi varsa kendiliğinden yapılır. Ya programın başını main: ile adlandır ya da tabloyu .org ile kendin yaz.`, `${name} is not in the table of the interrupts. The table is made for you when the program has a label main:. Call the beginning of your program main:, or write the table yourself with .org.`), sign.place, sign.place.column, true);
      if (name === 'setup' || name === 'loop') work.complain(new Fault(`Burada setup ve loop kendiliğinden çağrılmaz, program en baştan başlar. Başlangıca main: etiketini koy.`, `Nobody calls setup and loop here, the program begins at the top. Put the label main: at the beginning.`), sign.place, sign.place.column, true);
    }
    if (work.tops.data) {
      const item = work.items.find((i) => i.section === 'data');
      if (item) work.complain(new Fault('.data içindeki değerler RAM\'e kendiliğinden geçmez. Program main: etiketiyle başlarsa bu iş senin için yapılır.', 'The values in .data do not get into the RAM by themselves. When the program begins with the label main: this is done for you.'), item.place, item.place.column, true);
    }
  }
  const { flash, used, eeprom, lines, code } = work.finish();
  const labels: Label[] = [];
  for (const sign of work.signs.values()) {
    if (!('section' in sign)) continue;
    const { section, offset, place, name } = sign;
    labels.push({ name, file: place.file, line: place.line, where: section === 'text' ? 'flash' : section === 'eeprom' ? 'eeprom' : 'ram', at: section === 'text' || section === 'eeprom' ? offset : chip.ram[0] + offset + (section === 'bss' ? work.tops.data : 0) });
  }
  labels.sort((a, b) => a.at - b.at);
  const mistakes = work.mistakes.sort((a, b) => Number(a.soft) - Number(b.soft) || (a.file === b.file ? a.line - b.line : 0));
  return { flash, size: used.reduce((n, b) => n + b, 0), eeprom, ram: work.tops.data + work.tops.bss, lines, labels, code, gnu, started, mistakes };
}
