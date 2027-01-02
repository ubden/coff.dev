import { fail, type Spot } from '../problem.ts';
import { KEYWORDS, tokens, type FToken, type Token } from './lex.ts';
import { FITS, HAS_KEYS, IS_A, OTHERS, PLACE, REST } from './linux/match.ts';
import type { Arg, BinaryOp, CompareOp, Expr, FPart, Loop, Params, Stat } from './tree.ts';
import { Bytes, ELLIPSIS, era, Tuple, type Native, type Value } from './value.ts';

/** How strongly the operators bind, from weak to strong. */
const BINDS: Record<string, number> = { '|': 1, '^': 2, '&': 3, '<<': 4, '>>': 4, '+': 5, '-': 5, '*': 6, '/': 6, '//': 6, '%': 6, '@': 6 };
const COMPARE = new Set(['<', '>', '<=', '>=', '==', '!=']);
const CHANGE = new Set(['+=', '-=', '*=', '/=', '//=', '%=', '**=', '&=', '|=', '^=', '<<=', '>>=', '@=']);
/** Words of other languages that beginners write. */
const FOREIGN: Record<string, [tr: string, en: string]> = {
  switch: ['Python\'da switch yoktur; if, elif ve else kullan.', 'Python has no switch; use if, elif and else.'],
  match: ['MicroPython match bilmez; if, elif ve else kullan.', 'MicroPython does not know match; use if, elif and else.'],
  void: ['Bu bir Arduino (C++) programı. Python\'da fonksiyon şöyle başlar: def ad():', 'This is an Arduino (C++) program. A function in Python starts like this: def name():'],
  function: ['Python\'da fonksiyon def ile yazılır: def ad():', 'Python writes functions with def: def name():'],
};
for (const type of ['int', 'float', 'bool', 'long', 'const', 'byte', 'char', 'String', 'var', 'let', 'unsigned']) FOREIGN[type] = [`Python'da değişkenin türü yazılmaz. "${type}" sözünü sil: ad = değer`, `Python does not write the kind of a variable. Take "${type}" away: name = value`];

/** Reads a whole program. */
export function parse(source: string, line = 1): Stat[] {
  const parser = new Parser(tokens(source, line));
  return parser.shallow(() => parser.program());
}

/** Reads one value, for `eval`. */
export function parseValue(source: string): Expr {
  const parser = new Parser(tokens(source.trim()));
  return parser.shallow(() => parser.alone());
}

class Parser {
  private readonly list: Token[];
  private at = 0;
  /** What the lines we read stand in, for words that are only allowed there. */
  private inFunction = 0;
  private inLoop = 0;
  /** How many `match` there were. Each keeps its value under a name of its own. */
  private matches = 0;

  constructor(list: Token[]) {
    this.list = list;
  }

  /** Thousands of brackets inside each other are too much for a board as well. */
  shallow<T>(read: () => T): T {
    try {
      return read();
    } catch (e) {
      if (!(e instanceof RangeError)) throw e;
      return fail(this.now, 'Bu satırda iç içe çok fazla parantez ya da işlem var. Onu birkaç satıra böl.', 'This line has too many brackets or operations inside each other. Split it into several lines.');
    }
  }

  // ---- small helpers

  private get now(): Token {
    return this.list[this.at]!;
  }
  private get before(): Token {
    return this.list[Math.max(0, this.at - 1)]!;
  }
  private on(kind: Token['kind']): boolean {
    return this.now.kind === kind;
  }
  private is(text: string): boolean {
    const t = this.now;
    return t.text === text && (t.kind === 'sign' || t.kind === 'word');
  }
  private take(text: string): Token | undefined {
    return this.is(text) ? this.list[this.at++] : undefined;
  }
  /** The place right behind the last token. Something that is missing belongs there. */
  private get gap(): Spot {
    const t = this.before;
    return { line: t.line, col: t.col + t.length, length: 1 };
  }
  private need(text: string, tr: string, en: string): Token {
    const t = this.take(text);
    if (t) return t;
    if (!this.on('line') && !this.on('end')) this.odd();
    return fail(this.gap, tr, en);
  }
  private name(tr: string, en: string): Token {
    const t = this.now;
    if (t.kind === 'name') return this.list[this.at++]!;
    if (t.kind === 'word') fail(t, `"${t.text}" Python'ın kendi sözcüğü, ad olarak kullanılamaz. Başka bir ad seç.`, `"${t.text}" is a word of Python itself and cannot be a name. Choose another one.`);
    return fail(t.kind === 'line' || t.kind === 'end' ? this.gap : t, tr, en);
  }

  /** Something stands here that does not fit. Says what most likely happened. */
  private odd(): never {
    const t = this.now;
    const last = this.before;
    if (t.kind === 'line' || t.kind === 'end') fail(this.gap, 'Bu satır yarım kalmış.', 'This line is not finished.');
    if (t.kind === 'in') fail(t, 'Bu satır fazla içeride başlıyor. Satır başındaki boşluğu üstteki satırla aynı yap.', 'This line starts too far in. Give it the same space at its start as the line above.');
    if (t.text === '=' && t.kind === 'sign') fail(t, 'Tek = değer verir. Karşılaştırmak için iki tane yaz: ==', 'A single = gives a value. To compare, write two: ==');
    if ((t.text === '+' && last.text === '+') || (t.text === '-' && last.text === '-')) fail(last, `Python'da ${t.text}${t.text} yoktur. Şöyle yaz: ad ${t.text}= 1`, `Python has no ${t.text}${t.text}. Write it like this: name ${t.text}= 1`);
    if (t.text === '{') fail(t, 'Python\'da bloklar { } ile değil, iki nokta (:) ve içeriden başlayan satırlarla yazılır.', 'Python writes blocks not with { } but with a colon (:) and lines that start further in.');
    // `While True:`, `Import time`, `Else:`
    if (last.kind === 'name' && KEYWORDS.has(last.text.toLowerCase())) this.small(last);
    if (t.kind === 'name' && ['AND', 'OR', 'NOT', 'IN', 'IS', 'And', 'Or', 'Not', 'In', 'Is'].includes(t.text)) this.small(t);
    const value = (k: Token) => ['name', 'number', 'text', 'fstring'].includes(k.kind) || [')', ']', '}', 'True', 'False', 'None'].includes(k.text);
    if (value(last) && (value(t) || t.text === '(' || t.text === '[')) {
      if (FOREIGN[last.text] && !(last.text === 'match' && era.three)) fail(last, ...FOREIGN[last.text]!);
      if (last.text === 'print' || last.text === 'input') fail(t, `${last.text} parantez ister: ${last.text}(...)`, `${last.text} needs brackets: ${last.text}(...)`);
      fail(t, `"${last.text}" ile "${short(t)}" arasında bir şey eksik: virgül ya da bir işlem işareti.`, `Something is missing between "${last.text}" and "${short(t)}": a comma or an operator.`);
    }
    if (t.kind === 'word') fail(t, `"${t.text}" burada duramaz.`, `"${t.text}" cannot stand here.`);
    fail(t, `"${short(t)}" buraya uymuyor.`, `"${short(t)}" does not fit here.`);
  }

  private small(t: Token): never {
    const word = t.text.toLowerCase();
    return fail(t, `Python'ın sözcükleri küçük harfle yazılır: "${t.text}" değil "${word}".`, `The words of Python are written with small letters: not "${t.text}" but "${word}".`);
  }

  // ---- statements

  program(): Stat[] {
    const out: Stat[] = [];
    while (!this.on('end')) {
      if (this.on('in')) this.odd();
      if (this.on('line')) this.at++;
      else this.statement(out);
    }
    return out;
  }

  alone(): Expr {
    const e = this.values();
    if (this.on('line')) this.at++;
    if (!this.on('end')) this.odd();
    return e;
  }

  private statement(out: Stat[]): void {
    const t = this.now;
    if (t.text === '@' && t.kind === 'sign') return void out.push(this.marked());
    if (t.kind === 'word') {
      switch (t.text) {
        case 'if': return void out.push(this.if());
        case 'while': return void out.push(this.while());
        case 'for': return void out.push(this.for());
        case 'try': return void out.push(this.try());
        case 'with': return void out.push(this.with());
        case 'def': return void out.push(this.def([]));
        case 'class': return void out.push(this.class([]));
        case 'async': return void out.push(this.async([]));
        case 'elif': case 'else': case 'except': case 'finally': {
          const owner = t.text === 'elif' || t.text === 'else' ? 'if' : 'try';
          fail(t, `Bu "${t.text}" hiçbir "${owner}" bloğuna ait değil. "${owner}" ile aynı hizada durmalı ve ikisinin arasına aynı hizada başka satır girmemeli.`, `This "${t.text}" belongs to no "${owner}". It has to stand below its "${owner}" at the same place, with no other line at that place between them.`);
        }
      }
    }
    if (era.three && t.kind === 'name' && t.text === 'type' && this.list[this.at + 1]!.kind === 'name') fail(t, `Coff "type" ile başlayan satırı bilmez. Yalnız şöyle yaz: ${this.list[this.at + 1]!.text} = int`, `Coff does not know lines that begin with "type". Write only: ${this.list[this.at + 1]!.text} = int`);
    if (era.three && t.kind === 'name' && t.text === 'match' && this.isMatch()) return this.match(out);
    this.simple(out);
    while (this.take(';')) if (!this.on('line')) this.simple(out);
    this.lineEnd();
  }

  // ---- match and case, which only Python 3 has

  /** `match` is a name like any other, unless the line ends with a colon and `case` follows. */
  private isMatch(): boolean {
    let i = this.at + 1;
    if (this.list[i]!.kind === 'sign' && ['=', '.', ',', ')', ':'].includes(this.list[i]!.text)) return false;
    while (!['line', 'end'].includes(this.list[i]!.kind)) i++;
    return this.list[i - 1]!.text === ':' && this.list[i + 1]?.kind === 'in' && this.list[i + 2]?.text === 'case';
  }
  /** Becomes a variable with the value, and an if for every `case`. */
  private match(out: Stat[]): void {
    const at = this.list[this.at++]!;
    const name = `__match${++this.matches}__`;
    out.push({ k: 'assign', at, targets: [{ k: 'name', at, name }], value: this.values() });
    // The colon, the end of the line and the step in.
    this.at += 3;
    const cases: { at: Spot; test: Expr; body: Stat[] }[] = [];
    while (!this.on('out') && !this.on('end')) {
      const here = this.now;
      if (here.text !== 'case') fail(here, 'match altında yalnızca case satırları durur.', 'Below match there can only be lines with case.');
      this.at++;
      const v: Expr = { k: 'name', at, name };
      let test = this.pattern(v, true);
      if (this.take('if')) test = { k: 'and', at: here, items: [test, this.named()] };
      cases.push({ at: here, test, body: this.block() });
    }
    if (this.on('out')) this.at++;
    out.push(...cases.reduceRight<Stat[]>((no, { at: here, test, body }) => [{ k: 'if', at: here, test, yes: body, no }], []));
  }
  /** Turns a pattern into a condition about `v`. */
  private pattern(v: Expr, open = false): Expr {
    const at = this.now;
    if (open && this.commaBefore(':')) return this.sequence(v, at, ':');
    const items = [this.onePattern(v)];
    while (this.take('|')) items.push(this.onePattern(v));
    const test: Expr = items.length > 1 ? { k: 'or', at, items } : items[0]!;
    return this.take('as') ? { k: 'and', at, items: [test, this.keep(this.name('"as" sözcüğünden sonra bir ad gelir.', 'After "as" comes a name.').text, v, at)] } : test;
  }
  /** Whether a comma comes before this sign, not counting those in brackets. */
  private commaBefore(end: string): boolean {
    for (let i = this.at, deep = 0; ; i++) {
      const t = this.list[i]!;
      if (t.kind === 'line' || t.kind === 'end') return false;
      if (t.kind !== 'sign') {
        if (t.text === 'if' && t.kind === 'word' && !deep) return false;
      } else if ('([{'.includes(t.text)) deep++;
      else if (deep === 0 && t.text === end) return false;
      else if (')]}'.includes(t.text)) deep--;
      else if (deep === 0 && t.text === ',') return true;
    }
  }
  private ask(fn: Native, at: Spot, ...values: (Expr | Value)[]): Expr {
    return { k: 'call', at, fn: { k: 'const', at, value: fn }, args: values.map((v) => ({ value: typeof v === 'object' && v !== null && 'k' in v ? (v as Expr) : { k: 'const', at, value: v } })) };
  }
  /** Gives the value a name. That always works. */
  private keep(name: string, v: Expr, at: Spot): Expr {
    return name === '_' ? { k: 'const', at, value: true } : { k: 'or', at, items: [{ k: 'named', at, name, value: v }, { k: 'const', at, value: true }] };
  }
  private onePattern(v: Expr): Expr {
    const at = this.now;
    if (at.kind === 'name' && !['.', '('].includes(this.list[this.at + 1]!.text)) return (this.at++, this.keep(at.text, v, at));
    if (this.is('(')) {
      this.at++;
      if (this.commaBefore(')') || this.is(')')) return this.sequence(v, at, ')');
      const inner = this.pattern(v);
      if (!this.take(')')) this.odd();
      return inner;
    }
    if (this.take('[')) return this.sequence(v, at, ']');
    if (this.take('{')) return this.mapping(v, at);
    if (at.kind !== 'name') {
      const value = this.unary();
      return { k: 'compare', at, first: v, rest: [{ op: value.k === 'const' && (value.value === null || typeof value.value === 'boolean') ? 'is' : '==', value, at }] };
    }
    this.at++;
    let e: Expr = { k: 'name', at, name: at.text };
    while (this.take('.')) e = { k: 'attr', at: this.now, of: e, name: this.name('Noktadan sonra bir ad gelir.', 'After the dot comes a name.').text };
    if (!this.take('(')) return { k: 'compare', at, first: v, rest: [{ op: '==', value: e, at }] };
    const items: Expr[] = [];
    const names: string[] = [];
    let i = 0;
    while (!this.is(')')) {
      const t = this.now;
      if (t.kind === 'name' && this.list[this.at + 1]!.text === '=') {
        this.at += 2;
        names.push(t.text);
        items.push(this.pattern({ k: 'attr', at: t, of: v, name: t.text }));
      } else items.push(this.pattern(this.ask(PLACE, t, v, e, i++)));
      if (!this.take(',')) break;
    }
    if (!this.take(')')) this.odd();
    return { k: 'and', at, items: [this.ask(IS_A, at, v, e, new Tuple(names)), ...items] };
  }
  private sequence(v: Expr, at: Spot, end: string): Expr {
    // How far a value is from the end is only known when all have been read, so each one is read again then.
    const from = this.at;
    let [count, star] = [0, -1];
    const read = (place: (i: number) => Expr): Expr[] => {
      const tests: Expr[] = [];
      this.at = from;
      count = 0;
      while (!this.is(end) && !this.is('if')) {
        const t = this.now;
        if (this.take('*')) {
          if (star >= 0 && star !== count) fail(t, 'Burada yalnızca bir yıldız (*) olabilir.', 'There can only be one star (*) here.');
          star = count;
          tests.push(this.keep(this.name('* işaretinden sonra bir ad gelir.', 'After * comes a name.').text, place(count), t));
        } else tests.push(this.pattern(place(count)));
        count++;
        if (!this.take(',')) break;
      }
      return tests;
    };
    read(() => v);
    const all = count;
    const tests = read((i) => i === star ? this.ask(REST, at, v, star, all - star - 1) : { k: 'index', at, of: v, key: { k: 'const', at, value: star >= 0 && i > star ? i - all : i } });
    if (end !== ':' && !this.take(end)) this.odd();
    return { k: 'and', at, items: [this.ask(FITS, at, v, star < 0 ? all : all - 1, star >= 0), ...tests] };
  }
  private mapping(v: Expr, at: Spot): Expr {
    const keys: Expr[] = [];
    const tests: Expr[] = [];
    const list = (): Expr => ({ k: 'tuple', at, items: keys });
    while (!this.is('}')) {
      if (this.take('**')) tests.push(this.keep(this.name('** işaretinden sonra bir ad gelir.', 'After ** comes a name.').text, this.ask(OTHERS, at, v, list()), at));
      else {
        const key = this.unary();
        keys.push(key);
        this.need(':', 'Burada iki nokta (:) eksik: {"ad": değer}', 'A colon (:) is missing here: {"name": value}');
        tests.push(this.pattern({ k: 'index', at, of: v, key }));
      }
      if (!this.take(',')) break;
    }
    if (!this.take('}')) this.odd();
    return { k: 'and', at, items: [this.ask(HAS_KEYS, at, v, list()), ...tests] };
  }

  private lineEnd(): void {
    if (this.on('line')) this.at++;
    else if (!this.on('end')) {
      if (this.is(':')) {
        // `While(True):`
        let i = this.at;
        while (i > 0 && !['line', 'in', 'out'].includes(this.list[i - 1]!.kind)) i--;
        const first = this.list[i]!;
        if (first.kind === 'name' && KEYWORDS.has(first.text.toLowerCase())) this.small(first);
      }
      if (this.is(':')) fail(this.now, 'Buradaki iki nokta (:) fazla ya da satırın başındaki if, for, while gibi sözcük eksik.', 'This colon (:) is too much, or the word at the start of the line is missing, such as if, for or while.');
      this.odd();
    }
  }

  /** The lines that belong to an if, a for or a def. */
  private block(): Stat[] {
    const head = this.before;
    if (!this.take(':')) {
      if (this.is('=')) this.odd();
      if (this.on('line') || this.on('end')) fail(this.gap, 'Satırın sonunda iki nokta (:) eksik.', 'The colon (:) at the end of the line is missing.');
      this.odd();
    }
    const out: Stat[] = [];
    if (!this.on('line')) {
      this.simple(out);
      while (this.take(';')) if (!this.on('line')) this.simple(out);
      this.lineEnd();
      return out;
    }
    this.at++;
    if (!this.on('in')) {
      const here = this.on('end') || this.on('out') ? { line: head.line, col: head.col, length: head.length } : this.now;
      fail(here, `${head.line}. satır iki nokta ile bitiyor: altındaki satırlar içeriden başlamalı (4 boşluk).`, `Line ${head.line} ends with a colon: the lines below it have to start further in (4 spaces).`);
    }
    this.at++;
    while (!this.on('out') && !this.on('end')) {
      if (this.on('in')) this.odd();
      if (this.on('line')) this.at++;
      else this.statement(out);
    }
    if (this.on('out')) this.at++;
    return out;
  }

  private loopBlock(): Stat[] {
    this.inLoop++;
    const body = this.block();
    this.inLoop--;
    return body;
  }

  private if(): Stat {
    const at = this.list[this.at++]!;
    const test = this.condition();
    const yes = this.block();
    let no: Stat[] = [];
    if (this.is('elif')) no = [this.if()];
    else if (this.is('else')) {
      const word = this.list[this.at++]!;
      if (this.is('if')) fail({ ...word, length: 7 }, 'Python\'da "else if" yerine "elif" yazılır.', 'Python writes "elif" instead of "else if".');
      no = this.block();
    }
    return { k: 'if', at, test, yes, no };
  }

  private condition(): Expr {
    if (this.is(':') || this.on('line')) fail(this.gap, 'Burada bir koşul eksik.', 'A condition is missing here.');
    return this.named();
  }

  private while(): Stat {
    const at = this.list[this.at++]!;
    const test = this.condition();
    const body = this.loopBlock();
    return { k: 'while', at, test, body, otherwise: this.take('else') ? this.block() : [] };
  }

  private for(async = false): Stat {
    const at = this.list[this.at++]!;
    const target = this.targets();
    if (!this.take('in')) {
      if (this.is('=') || this.is('(')) fail(this.now, 'Python\'da for şöyle yazılır: for i in range(10):', 'Python writes for like this: for i in range(10):');
      fail(this.on('line') || this.is(':') ? this.gap : this.now, 'Burada "in" eksik: for i in range(10):', 'The word "in" is missing here: for i in range(10):');
    }
    const from = this.values();
    const body = this.loopBlock();
    return { k: 'for', at, target, from, body, otherwise: this.take('else') ? this.block() : [], async };
  }

  private try(): Stat {
    const at = this.list[this.at++]!;
    const body = this.block();
    const catches: { type?: Expr; name?: string; body: Stat[]; at: Spot }[] = [];
    while (this.is('except')) {
      const here = this.list[this.at++]!;
      if (era.three && this.is('*')) fail(this.now, 'Coff "except*" bilmez. Hataları ayrı ayrı "except" ile yakala.', 'Coff does not know "except*". Catch the errors one by one with "except".');
      const type = this.is(':') || this.on('line') ? undefined : this.value();
      if (this.is(',')) fail(this.now, 'Birden çok hata türü parantez içinde yazılır: except (OSError, ValueError):', 'Several kinds of errors stand in brackets: except (OSError, ValueError):');
      const name = this.take('as') ? this.name('"as" sözcüğünden sonra bir ad gelir.', 'After "as" comes a name.').text : undefined;
      catches.push({ ...(type && { type }), ...(name && { name }), body: this.block(), at: here });
    }
    const otherwise = catches.length && this.take('else') ? this.block() : [];
    const last = this.take('finally') ? this.block() : undefined;
    if (!catches.length && !last) fail(at, '"try" tek başına durmaz: altına aynı hizada "except" ya da "finally" gelmeli.', '"try" cannot stand alone: "except" or "finally" has to follow below it at the same place.');
    return { k: 'try', at, body, catches, otherwise, last: last ?? [] };
  }

  private with(async = false): Stat {
    const at = this.list[this.at++]!;
    const items: { value: Expr; target?: Expr }[] = [];
    // `with (open(a) as f, open(b) as g):`
    const around = era.three && this.is('(') && this.asInside() && this.take('(');
    do {
      if (around && this.is(')')) break;
      const value = this.value();
      items.push({ value, ...(this.take('as') && { target: this.target(this.unary()) }) });
    } while (this.take(','));
    if (around && !this.take(')')) this.odd();
    return { k: 'with', at, items, body: this.block(), async };
  }

  /** Whether `as` stands directly in the bracket that opens here. */
  private asInside(): boolean {
    for (let i = this.at, deep = 0; ; i++) {
      const t = this.list[i]!;
      if (t.kind === 'line' || t.kind === 'end') return false;
      if (t.kind === 'sign' && '([{'.includes(t.text)) deep++;
      else if (t.kind === 'sign' && ')]}'.includes(t.text)) {
        if (--deep === 0) return false;
      } else if (deep === 1 && t.text === 'as') return true;
    }
  }

  private async(marks: Expr[]): Stat {
    const at = this.list[this.at++]!;
    if (this.is('def')) return this.def(marks, true);
    if (this.is('for')) return this.for(true);
    if (this.is('with')) return this.with(true);
    return fail(at, '"async" sözcüğünden sonra def, for ya da with gelir.', 'After "async" comes def, for or with.');
  }

  private marked(): Stat {
    const marks: Expr[] = [];
    while (this.take('@')) {
      marks.push(this.value());
      this.lineEnd();
    }
    if (this.is('def')) return this.def(marks);
    if (this.is('class')) return this.class(marks);
    if (this.is('async')) return this.async(marks);
    return fail(this.now, '@ ile başlayan satırın altına bir def ya da class gelmeli.', 'Below a line with @ there has to be a def or a class.');
  }

  private def(marks: Expr[], async = false): Stat {
    this.at++;
    const at = this.name('"def" sözcüğünden sonra fonksiyonun adı gelir.', 'After "def" comes the name of the function.');
    if (!this.take('(')) fail(this.gap, `Fonksiyonun adından sonra parantez gelir: def ${at.text}():`, `After the name of a function come brackets: def ${at.text}():`);
    const params = this.params(')');
    this.need(')', 'Kapanan parantez ) eksik.', 'The closing bracket ) is missing.');
    const gives = this.take('->') && this.value();
    const loops = this.inLoop;
    this.inLoop = 0;
    this.inFunction++;
    const body = this.block();
    this.inFunction--;
    this.inLoop = loops;
    return { k: 'def', at, name: at.text, params, body, marks, async, ...(gives && { gives }) };
  }

  private params(end: string): Params {
    const out: Params = { names: [], positional: 0 };
    const seen = new Set<string>();
    const add = (t: Token): string => {
      if (seen.has(t.text)) fail(t, `"${t.text}" adı iki kez yazılmış.`, `The name "${t.text}" is written twice.`);
      seen.add(t.text);
      return t.text;
    };
    let late = false;
    const hint = (name: string): void => {
      if (end === ')' && this.take(':')) (out.hints ??= []).push({ name, value: this.value() });
    };
    while (!this.is(end)) {
      if (era.three && out.names.length && !late && this.take('/')) {
        if (!this.take(',')) break;
        continue;
      }
      if (this.is('/')) fail(this.now, 'MicroPython parametreler arasında / kullanmaz.', 'MicroPython does not use / between parameters.');
      if (this.take('**')) {
        out.stars = add(this.name('** işaretinden sonra bir ad gelir.', 'After ** comes a name.'));
        hint(out.stars);
      } else if (this.take('*')) {
        late = true;
        if (!this.is(',')) hint((out.star = add(this.name('* işaretinden sonra bir ad gelir.', 'After * comes a name.'))));
      } else {
        const t = this.name('Burada bir parametre adı olmalı.', 'There has to be the name of a parameter here.');
        add(t);
        hint(t.text);
        const init = this.take('=') ? this.value() : undefined;
        if (!late) {
          if (!init && out.names.at(-1)?.init) fail(t, `"${t.text}" için de bir başlangıç değeri gerekir ya da onu öne al: değeri olanlar sonda durur.`, `"${t.text}" needs a value too, or has to move forward: parameters with a value stand at the end.`);
          out.positional++;
        }
        out.names.push({ name: t.text, at: t, ...(init && { init }) });
      }
      if (!this.take(',')) break;
    }
    if (!this.is(end)) {
      if (this.on('number') || this.on('text')) fail(this.now, 'Fonksiyon yazılırken parantezin içine değer değil ad gelir.', 'When a function is written, its brackets hold names, not values.');
      if (this.on('name')) fail(this.gap, 'Parametrelerin arasına virgül konur.', 'Parameters are separated by a comma.');
    }
    return out;
  }

  private class(marks: Expr[]): Stat {
    this.at++;
    const at = this.name('"class" sözcüğünden sonra sınıfın adı gelir.', 'After "class" comes the name of the class.');
    let bases: Arg[] = [];
    if (this.take('(')) bases = this.args();
    const [loops, functions] = [this.inLoop, this.inFunction];
    this.inLoop = this.inFunction = 0;
    const body = this.block();
    [this.inLoop, this.inFunction] = [loops, functions];
    return { k: 'class', at, name: at.text, bases, body, marks };
  }

  private simple(out: Stat[]): void {
    const at = this.now;
    if (at.kind === 'word') {
      switch (at.text) {
        case 'pass': return void (this.at++, out.push({ k: 'pass', at }));
        case 'break': case 'continue':
          if (!this.inLoop) fail(at, `"${at.text}" yalnızca bir döngünün (for ya da while) içinde durur.`, `"${at.text}" can only stand inside a loop (for or while).`);
          return void (this.at++, out.push({ k: at.text, at }));
        case 'return': {
          if (!this.inFunction) fail(at, '"return" yalnızca bir fonksiyonun (def) içinde durur.', '"return" can only stand inside a function (def).');
          this.at++;
          const value = this.ends() ? undefined : this.values();
          return void out.push({ k: 'return', at, ...(value && { value }) });
        }
        case 'raise': {
          this.at++;
          const value = this.ends() ? undefined : this.value();
          const from = value && this.take('from') ? this.value() : undefined;
          return void out.push({ k: 'raise', at, ...(value && { value }), ...(from && { from }) });
        }
        case 'assert': {
          this.at++;
          const test = this.value();
          const words = this.take(',') ? this.value() : undefined;
          return void out.push({ k: 'assert', at, test, ...(words && { words }) });
        }
        case 'global': case 'nonlocal': {
          this.at++;
          const names: { name: string; at: Spot }[] = [];
          do {
            const t = this.name(`"${at.text}" sözcüğünden sonra bir ad gelir.`, `After "${at.text}" comes a name.`);
            names.push({ name: t.text, at: t });
          } while (this.take(','));
          if (this.is('=')) fail(this.now, `"${at.text}" satırında değer verilmez; onu alttaki satıra yaz.`, `The line with "${at.text}" cannot give a value; write that in the next line.`);
          return void out.push({ k: at.text, at, names });
        }
        case 'del': {
          this.at++;
          const list = this.values();
          return void out.push({ k: 'del', at, targets: (list.k === 'tuple' ? list.items : [list]).map((e) => this.target(e)) });
        }
        case 'import': return void out.push(this.import());
        case 'from': return void out.push(this.from());
      }
    }
    const first = this.values(true);
    if (this.is('=')) {
      const targets: Expr[] = [];
      let value = first;
      while (this.take('=')) {
        targets.push(this.target(value));
        if (this.ends()) fail(this.gap, '= işaretinden sonra bir değer gelir.', 'After = comes a value.');
        value = this.is('yield') ? this.yield() : this.values(true);
      }
      // MicroPython knows `SPEED = const(9600)` by itself, also when nobody has imported const.
      if (!era.three && targets.length === 1 && first.k === 'name' && value.k === 'call' && value.fn.k === 'name' && value.fn.name === 'const' && value.args.length === 1) value = value.args[0]!.value;
      return void out.push({ k: 'assign', at: first.at, targets, value });
    }
    const sign = this.now;
    if (sign.kind === 'sign' && CHANGE.has(sign.text)) {
      this.at++;
      if (!['name', 'attr', 'index'].includes(first.k)) this.badTarget(first);
      if (this.ends()) fail(this.gap, `${sign.text} işaretinden sonra bir değer gelir.`, `After ${sign.text} comes a value.`);
      const value = this.is('yield') ? this.yield() : this.values();
      return void out.push({ k: 'change', at: first.at, op: sign.text.slice(0, -1) as BinaryOp, target: first, value });
    }
    if (this.is(':') && ['name', 'attr', 'index'].includes(first.k)) {
      const colon = this.list[this.at++]!;
      if (this.ends() && first.k === 'name' && KEYWORDS.has(first.name.toLowerCase())) this.small(this.list[this.at - 2]!);
      if (this.ends()) fail(colon, 'Buradaki iki nokta (:) fazla.', 'This colon (:) is too much.');
      if (first.k === 'name' && first.name === 'else') fail(first.at, '"else" yanlış yerde.', '"else" is in the wrong place.');
      const hint = this.value();
      if (this.take('=')) return void out.push({ k: 'assign', at: first.at, targets: [this.target(first)], value: this.is('yield') ? this.yield() : this.values(), hint });
      return void out.push({ k: 'hint', at: first.at, target: first, hint });
    }
    out.push({ k: 'expr', at: first.at, value: first });
  }

  private ends(): boolean {
    return this.on('line') || this.on('end') || this.is(';');
  }

  private path(): Token {
    const t = { ...this.name('Burada bir kütüphane adı olmalı.', 'There has to be the name of a library here.') };
    while (this.take('.')) t.text += `.${this.name('Noktadan sonra bir ad gelir.', 'After the dot comes a name.').text}`;
    return t;
  }

  private import(): Stat {
    const at = this.list[this.at++]!;
    const names: { path: string; as?: string; at: Spot }[] = [];
    if (this.is('<') || this.on('text')) fail(this.now, 'Kütüphanenin adı işaretsiz yazılır: import time', 'The name of a library is written without signs: import time');
    do {
      const t = this.path();
      names.push({ path: t.text, at: t, ...(this.take('as') && { as: this.name('"as" sözcüğünden sonra bir ad gelir.', 'After "as" comes a name.').text }) });
    } while (this.take(','));
    if (this.is('from')) fail(this.now, 'Sıra tersi: önce from gelir. from machine import Pin', 'It is the other way round: from comes first. from machine import Pin');
    return { k: 'import', at, names };
  }

  private from(): Stat {
    const at = this.list[this.at++]!;
    // Each point leads one folder up, starting at that of the module itself.
    let path = '';
    for (; this.is('.') || this.is('...'); this.at++) path += this.now.text;
    if (!path || !this.is('import')) path += this.path().text;
    this.need('import', 'Burada "import" eksik: from machine import Pin', 'The word "import" is missing here: from machine import Pin');
    if (this.take('*')) return { k: 'from', at, path, names: '*' };
    const brackets = this.take('(');
    const names: { name: string; as?: string; at: Spot }[] = [];
    do {
      if (brackets && this.is(')')) break;
      const t = this.name('Burada kütüphaneden alınacak ad olmalı.', 'There has to be the name to take from the library here.');
      names.push({ name: t.text, at: t, ...(this.take('as') && { as: this.name('"as" sözcüğünden sonra bir ad gelir.', 'After "as" comes a name.').text }) });
    } while (this.take(','));
    if (brackets) this.need(')', 'Kapanan parantez ) eksik.', 'The closing bracket ) is missing.');
    return { k: 'from', at, path, names };
  }

  // ---- places that take a value

  private badTarget(e: Expr): never {
    if (e.k === 'const') fail(e.at, 'Solda bir değişken adı olmalı, değer değil. Belki iki taraf yer değiştirmeli: ad = değer', 'The left side has to be the name of a variable, not a value. Perhaps both sides have to change places: name = value');
    if (e.k === 'compare') fail(e.at, 'Karşılaştırmaya değer verilemez.', 'A comparison cannot be given a value.');
    if (e.k === 'call') fail(e.at, 'Bir çağrıya değer verilemez. Karşılaştırmak için == yaz.', 'A call cannot be given a value. To compare, write ==');
    return fail(e.at, 'Eşittirin (=) solunda yalnızca bir ad, bir liste yeri ya da bir özellik durabilir.', 'On the left of = there can only be a name, a place in a list or an attribute.');
  }

  private target(e: Expr): Expr {
    if (e.k === 'tuple' || e.k === 'list') {
      const items = e.items.map((i) => (i.k === 'star' ? { ...i, value: this.target(i.value) } : this.target(i)));
      const stars = items.filter((i) => i.k === 'star');
      if (stars.length > 1) fail(stars[1]!.at, 'Burada yalnızca bir yıldız (*) olabilir.', 'There can only be one star (*) here.');
      return { ...e, items };
    }
    if (e.k !== 'name' && e.k !== 'attr' && e.k !== 'index') this.badTarget(e);
    return e;
  }

  /** The names after `for`. */
  private targets(): Expr {
    const first = this.targetItem();
    if (!this.is(',')) return this.target(first);
    const items = [first];
    while (this.take(',')) {
      if (this.is('in') || this.is('=')) break;
      items.push(this.targetItem());
    }
    return this.target({ k: 'tuple', at: first.at, items });
  }
  private targetItem(): Expr {
    const star = this.take('*');
    if (this.on('word') || this.on('number') || this.on('line')) this.name('"for" sözcüğünden sonra bir değişken adı gelir.', 'After "for" comes the name of a variable.');
    const e = this.postfix();
    return star ? { k: 'star', at: star, value: e } : e;
  }

  // ---- values

  /** Values with commas between them, which make a tuple. */
  private values(stars = true): Expr {
    if (this.is('yield')) return this.yield();
    const first = this.item(stars);
    if (!this.is(',')) return first;
    const items = [first];
    while (this.take(',')) {
      if (this.ends() || this.is('=') || this.is(')') || this.is(':')) break;
      items.push(this.item(stars));
    }
    return { k: 'tuple', at: first.at, items };
  }

  private item(stars: boolean): Expr {
    const star = stars && this.take('*');
    return star ? { k: 'star', at: star, value: this.binary(1) } : this.named();
  }

  private yield(): Expr {
    const at = this.list[this.at++]!;
    if (!this.inFunction) fail(at, '"yield" yalnızca bir fonksiyonun (def) içinde durur.', '"yield" can only stand inside a function (def).');
    if (this.take('from')) return { k: 'yieldfrom', at, value: this.value() };
    if (this.ends() || this.is(')') || this.is(']')) return { k: 'yield', at };
    return { k: 'yield', at, value: this.values() };
  }

  private named(): Expr {
    const e = this.value();
    if (e.k === 'name' && this.take(':=')) return { k: 'named', at: e.at, name: e.name, value: this.value() };
    return e;
  }

  private value(): Expr {
    if (this.is('lambda')) {
      const at = this.list[this.at++]!;
      const params = this.params(':');
      this.need(':', 'lambda yazımında iki nokta (:) eksik: lambda x: x + 1', 'The colon (:) of the lambda is missing: lambda x: x + 1');
      this.inFunction++;
      const body = this.value();
      this.inFunction--;
      return { k: 'lambda', at, params, body };
    }
    const yes = this.or();
    if (!this.is('if')) return yes;
    this.at++;
    const test = this.or();
    this.need('else', 'Bu if için else eksik: a if koşul else b', 'The else of this if is missing: a if condition else b');
    return { k: 'if', at: yes.at, test, yes, no: this.value() };
  }

  private or(): Expr {
    const first = this.and();
    if (!this.is('or')) return first;
    const items = [first];
    while (this.take('or')) items.push(this.and());
    return { k: 'or', at: first.at, items };
  }

  private and(): Expr {
    const first = this.not();
    if (!this.is('and')) return first;
    const items = [first];
    while (this.take('and')) items.push(this.not());
    return { k: 'and', at: first.at, items };
  }

  private not(): Expr {
    const at = this.take('not');
    return at ? { k: 'unary', at, op: 'not', value: this.not() } : this.compare();
  }

  private compare(): Expr {
    const first = this.binary(1);
    const rest: { op: CompareOp; value: Expr; at: Spot }[] = [];
    for (;;) {
      const t = this.now;
      let op: CompareOp;
      if (t.kind === 'sign' && COMPARE.has(t.text)) op = t.text as CompareOp;
      else if (this.is('in')) op = 'in';
      else if (this.is('is')) op = this.list[this.at + 1]!.text === 'not' ? 'is not' : 'is';
      else if (this.is('not') && this.list[this.at + 1]!.text === 'in') op = 'not in';
      else break;
      this.at += op === 'is not' || op === 'not in' ? 2 : 1;
      if (this.is('=')) fail({ ...t, length: t.length + 1 }, t.text === '==' ? 'Karşılaştırma iki eşittirle yazılır: ==' : `"${t.text} =" yerine bitişik yaz: ${t.text}=`, t.text === '==' ? 'A comparison has two equal signs: ==' : `Write "${t.text} =" without a space: ${t.text}=`);
      rest.push({ op, value: this.binary(1), at: t });
    }
    return rest.length ? { k: 'compare', at: first.at, first, rest } : first;
  }

  private binary(least: number): Expr {
    let a = this.unary();
    for (;;) {
      const t = this.now;
      const binds = t.kind === 'sign' ? BINDS[t.text] : undefined;
      if (!binds || binds < least) return a;
      this.at++;
      const next = this.now;
      if (next.kind === 'line' || next.kind === 'end' || [')', ']', '}', ',', ':'].includes(next.text)) {
        const twice = this.list[this.at - 2];
        if ((t.text === '+' || t.text === '-') && twice?.text === t.text) this.odd();
        fail(t, `${t.text} işaretinden sonra bir değer eksik.`, `A value is missing after ${t.text}`);
      }
      a = { k: 'binary', at: t, op: t.text as BinaryOp, a, b: this.binary(binds + 1) };
    }
  }

  private unary(): Expr {
    const t = this.now;
    if (t.kind === 'sign' && (t.text === '-' || t.text === '+' || t.text === '~')) {
      this.at++;
      if (this.ends()) {
        // i++ and i--
        const twice = this.list[this.at - 2];
        if (twice?.text === t.text && t.text !== '~') fail(twice, `Python'da ${t.text}${t.text} yoktur. Şöyle yaz: ad ${t.text}= 1`, `Python has no ${t.text}${t.text}. Write it like this: name ${t.text}= 1`);
      }
      const value = this.unary();
      return { k: 'unary', at: t, op: t.text, value };
    }
    return this.power();
  }

  private power(): Expr {
    const at = this.take('await');
    if (at && !this.inFunction) fail(at, '"await" yalnızca "async def" ile yazılan bir fonksiyonun içinde durur.', '"await" can only stand inside a function written with "async def".');
    const e = this.postfix();
    const base: Expr = at ? { k: 'await', at, value: e } : e;
    const t = this.take('**');
    return t ? { k: 'binary', at: t, op: '**', a: base, b: this.unary() } : base;
  }

  private postfix(): Expr {
    let e = this.atom();
    for (;;) {
      const t = this.now;
      if (t.kind !== 'sign') return e;
      if (t.text === '(') {
        this.at++;
        e = { k: 'call', at: e.at, fn: e, args: this.args() };
      } else if (t.text === '[') {
        this.at++;
        e = { k: 'index', at: e.at, of: e, key: this.key() };
      } else if (t.text === '.') {
        this.at++;
        const name = this.name('Noktadan sonra bir ad gelir.', 'After the dot comes a name.');
        e = { k: 'attr', at: name, of: e, name: name.text };
      } else return e;
    }
  }

  /** What stands in the brackets of a call. The opening one is already read. */
  private args(): Arg[] {
    const out: Arg[] = [];
    const names = new Set<string>();
    while (!this.is(')')) {
      const star = this.take('**') ?? this.take('*');
      if (star) {
        out.push({ star: star.text as '*' | '**', value: this.value() });
      } else {
        const t = this.now;
        if ((t.kind === 'name' || t.kind === 'word') && this.list[this.at + 1]!.text === '=' && this.list[this.at + 1]!.kind === 'sign') {
          if (t.kind === 'word') this.name('', '');
          this.at += 2;
          if (names.has(t.text)) fail(t, `"${t.text}" iki kez verilmiş.`, `"${t.text}" is given twice.`);
          names.add(t.text);
          if (this.is(',') || this.is(')')) fail(this.gap, '= işaretinden sonra bir değer gelir.', 'After = comes a value.');
          out.push({ name: t.text, value: this.value() });
        } else {
          const value = this.named();
          if (this.is('for') || this.is('async')) {
            out.push({ value: this.loops(value.at, 'generator', value) });
          } else {
            if (names.size) fail(value.at, 'Adı yazılan değerler (ad=...) sonda durur; bu değer onlardan önce gelmeli.', 'Values with a name (name=...) stand at the end; this value has to come before them.');
            out.push({ value });
          }
        }
      }
      if (!this.take(',')) break;
    }
    if (!this.take(')')) this.odd();
    return out;
  }

  private key(): Expr {
    const one = (): Expr => {
      const at = this.now;
      if (at.text === ']' && at.kind === 'sign') fail(at, 'Köşeli parantezin içi boş: hangi sıradaki öğe?', 'The square brackets are empty: which item?');
      const start = this.is(':') ? undefined : this.named();
      if (!this.take(':')) return start!;
      const more = () => (this.is(':') || this.is(']') || this.is(',') ? undefined : this.value());
      const stop = more();
      const step = this.take(':') ? more() : undefined;
      return { k: 'slice', at: start?.at ?? at, ...(start && { start }), ...(stop && { stop }), ...(step && { step }) };
    };
    const first = one();
    let key = first;
    if (this.is(',')) {
      const items = [first];
      while (this.take(',')) if (!this.is(']')) items.push(one());
      key = { k: 'tuple', at: first.at, items };
    }
    if (!this.take(']')) this.odd();
    return key;
  }

  private atom(): Expr {
    const t = this.now;
    switch (t.kind) {
      case 'number':
        this.at++;
        return { k: 'const', at: t, value: t.value };
      case 'text': case 'fstring':
        return this.text();
      case 'name':
        this.at++;
        return { k: 'name', at: t, name: t.text };
      case 'word':
        if (t.text === 'None' || t.text === 'True' || t.text === 'False') {
          this.at++;
          return { k: 'const', at: t, value: t.text === 'None' ? null : t.text === 'True' };
        }
        if (t.text === 'lambda') return this.value();
        if (t.text === 'yield') return this.yield();
        if (this.before.text === '=' || this.before.text === '(' || this.before.text === ',') fail(t, `"${t.text}" Python'ın kendi sözcüğü, burada bir değer olmalı.`, `"${t.text}" is a word of Python itself; there has to be a value here.`);
        return this.odd();
      case 'sign':
        break;
      default:
        return this.odd();
    }
    if (t.text === '...') {
      this.at++;
      return { k: 'const', at: t, value: ELLIPSIS };
    }
    if (t.text === '(') {
      this.at++;
      if (this.take(')')) return { k: 'tuple', at: t, items: [] };
      if (this.is('yield')) {
        const e = this.yield();
        if (!this.take(')')) this.odd();
        return e;
      }
      const first = this.item(true);
      if (this.is('for') || this.is('async')) {
        const e = this.loops(t, 'generator', first);
        if (!this.take(')')) this.odd();
        return e;
      }
      if (!this.is(',')) {
        if (!this.take(')')) this.odd();
        if (first.k === 'star') fail(first.at, 'Yıldız (*) burada tek başına duramaz.', 'The star (*) cannot stand alone here.');
        return first;
      }
      const items = [first];
      while (this.take(',')) if (!this.is(')')) items.push(this.item(true));
      if (!this.take(')')) this.odd();
      return { k: 'tuple', at: t, items };
    }
    if (t.text === '[') {
      this.at++;
      const items: Expr[] = [];
      while (!this.is(']')) {
        items.push(this.item(true));
        if (items.length === 1 && (this.is('for') || this.is('async'))) {
          const e = this.loops(t, 'list', items[0]!);
          if (!this.take(']')) this.odd();
          return e;
        }
        if (!this.take(',')) break;
      }
      if (!this.take(']')) this.odd();
      return { k: 'list', at: t, items };
    }
    if (t.text === '{') return this.braces();
    if (t.text === '=' || t.text === ':' || t.text === ',' || t.text === ')') {
      if (t.text === '=' && this.before.text === '=') fail({ ...this.before, length: 2 }, 'Karşılaştırma iki eşittirle ve arada boşluk olmadan yazılır: ==', 'A comparison is written with two equal signs and no space between them: ==');
      fail(this.before.line === t.line ? t : this.gap, `"${t.text}" işaretinden önce bir değer eksik.`, `A value is missing before "${t.text}".`);
    }
    if (BINDS[t.text] || COMPARE.has(t.text) || CHANGE.has(t.text)) fail(t, `${t.text} işaretinden önce bir değer eksik.`, `A value is missing before ${t.text}`);
    return this.odd();
  }

  private braces(): Expr {
    const at = this.list[this.at++]!;
    if (this.take('}')) return { k: 'dict', at, pairs: [] };
    const pairs: { key?: Expr; value: Expr }[] = [];
    const items: Expr[] = [];
    while (!this.is('}')) {
      if (this.take('**')) pairs.push({ value: this.binary(1) });
      else {
        const key = this.item(true);
        if (!items.length && this.take(':')) {
          if (this.is(',') || this.is('}')) fail(this.gap, 'İki noktadan (:) sonra bir değer gelir.', 'After the colon (:) comes a value.');
          pairs.push({ key, value: this.value() });
        } else {
          if (pairs.length) fail(this.gap, 'Sözlükte her anahtarın bir değeri vardır: {"ad": 5}', 'In a dict every key has a value: {"name": 5}');
          items.push(key);
        }
      }
      if (pairs.length + items.length === 1 && (this.is('for') || this.is('async'))) {
        const { key, value } = pairs[0] ?? { value: items[0]! };
        const e = this.loops(at, pairs.length ? 'dict' : 'set', value, key);
        if (!this.take('}')) this.odd();
        return e;
      }
      if (!this.take(',')) break;
    }
    if (!this.take('}')) this.odd();
    return pairs.length ? { k: 'dict', at, pairs } : { k: 'set', at, items };
  }

  /** `for a in b if c` inside of brackets. */
  private loops(at: Spot, kind: 'list' | 'set' | 'dict' | 'generator', value: Expr, key?: Expr): Expr {
    const loops: Loop[] = [];
    while (this.is('for') || this.is('async')) {
      const async = !!this.take('async');
      this.at++;
      const target = this.targets();
      this.need('in', 'Burada "in" eksik: for x in liste', 'The word "in" is missing here: for x in list');
      const from = this.or();
      const tests: Expr[] = [];
      while (this.take('if')) {
        const test = this.or();
        if (this.is('else')) fail(this.now, 'else kullanmak için if\'i öne al: [a if koşul else b for x in liste]', 'To use else, move the if to the front: [a if condition else b for x in list]');
        tests.push(test);
      }
      loops.push({ target, from, tests, async });
    }
    return { k: 'comp', at, kind, value, loops, ...(key && { key }) };
  }

  /** One or more texts that stand side by side. */
  private text(): Expr {
    const at = this.now;
    const parts: FPart[] = [];
    let bytes: number[] | undefined;
    let formed = false;
    while (this.on('text') || this.on('fstring')) {
      const t = this.list[this.at++]!;
      if (t.value instanceof Bytes) {
        if (parts.length) fail(t, 'Metin ile bayt metni (b"...") yan yana birleşmez.', 'A text and a bytes text (b"...") do not join.');
        (bytes ??= []).push(...t.value.data);
        continue;
      }
      if (bytes) fail(t, 'Metin ile bayt metni (b"...") yan yana birleşmez.', 'A text and a bytes text (b"...") do not join.');
      if (t.kind === 'fstring') {
        formed = true;
        parts.push(...t.parts!.map((p) => this.fpart(p)));
      } else parts.push(t.value as string);
    }
    if (bytes) return { k: 'const', at, value: new Bytes(Uint8Array.from(bytes)) };
    return formed ? { k: 'fstring', at, parts } : { k: 'const', at, value: parts.join('') };
  }

  private fpart(p: FToken): FPart {
    if (typeof p === 'string') return p;
    const inner = new Parser(tokens(p.code, p.at.line, p.at.col));
    inner.inFunction = this.inFunction;
    return { value: inner.alone(), show: p.show, ...(p.form && { form: p.form.map((f) => this.fpart(f)) }) };
  }
}

const short = (t: Token): string => (t.kind === 'text' || t.kind === 'fstring' ? '"..."' : t.text);
