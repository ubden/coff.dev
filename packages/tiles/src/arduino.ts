import { brings, LIBRARIES, tokensIn, type TokenAt } from '@coff/sketch';
import { arduinoNames } from './arduino-names.ts';
import type { Body, Grammar, Node, Reading } from './syntax.ts';
import type { Shape, Span, Typed } from './types.ts';

/** Reads programs for an Arduino. It wants to know where everything stands, and it does not mind a program that is half written. Whether the program is right is for others to say. */

/** Thrown where a piece cannot be read. The command around it becomes a raw node. */
class Lost extends Error {}

const PARTNER: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
/** Words that are no name. */
const KEPT = new Set('if else for while do switch case default break continue return goto const static volatile constexpr extern inline virtual register mutable explicit friend struct class enum union namespace using typedef template typename operator new delete this sizeof public private protected try catch throw void bool boolean char byte word short int long float double unsigned signed auto true false nullptr NULL and or not static_cast dynamic_cast reinterpret_cast const_cast asm'.split(' '));
const MARKS = new Set('const static volatile constexpr inline extern virtual register mutable explicit friend PROGMEM'.split(' '));
/** Marks that make another block of a declaration. The others only tell the compiler something. */
const TOLD = new Set(['const', 'static', 'constexpr']);
/** Basic types that are made of several words. */
const SIZED = new Set('unsigned signed long short int char double'.split(' '));
const BASIC = new Set('void bool boolean char byte word short int long float double unsigned signed auto String size_t'.split(' '));
const CASTS = new Set(['static_cast', 'dynamic_cast', 'reinterpret_cast', 'const_cast']);
const NO_VALUE = new Set('if else for while do switch case default break continue return goto const static volatile constexpr extern inline virtual register mutable explicit friend struct class enum union namespace using typedef template typename operator public private protected try catch throw void unsigned signed auto asm'.split(' '));
const SETS = new Set(['=', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<=', '>>=']);
const ORDER: Record<string, number> = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
/** Short names for types that a program may use for something of its own. */
const FREE = new Set(['word', 'byte', 'boolean']);
const isAttribute = (word: string): boolean => /_ATTR$/.test(word) || word === 'override' || word === 'final' || word === 'noexcept';
const isBasic = (word: string): boolean => BASIC.has(word) || /^u?int\d+_t$/.test(word);

type Level = 'top' | 'class' | 'body';

class Reader {
  readonly code: string;
  readonly words: readonly TokenAt[];
  /** For each bracket the place of its partner. */
  private readonly partner = new Map<number, number>();
  trouble: Span | undefined;
  private i = 0;
  /** So many brackets are open around the place that is read, and so much was read again. Files come from anywhere, and none may hang the window. */
  private deep = 0;
  private work = 0;

  constructor(code: string, words: readonly TokenAt[]) {
    this.code = code;
    this.words = words;
    const open: number[] = [];
    for (const [i, w] of words.entries()) {
      if (w.kind === 'lost') this.worry(w);
      if (w.kind !== 'op') continue;
      if (w.text in PARTNER) open.push(i);
      else if (w.text === ')' || w.text === ']' || w.text === '}') {
        // A } also closes a ( that somebody forgot, so that the rest of the program is read as always.
        while (w.text === '}' && open.length > 1 && words[open.at(-1)!]!.text !== '{' && open.some((o) => words[o]!.text === '{')) this.worry(words[open.pop()!]!);
        const last = open.at(-1);
        if (last !== undefined && PARTNER[words[last]!.text] === w.text) {
          open.pop();
          this.partner.set(last, i).set(i, last);
        } else this.worry(w);
      }
    }
    for (const o of open) this.worry(words[o]!);
  }

  private worry(at: Span): void {
    if (!this.trouble || at.from < this.trouble.from) this.trouble = { from: at.from, to: at.to };
  }

  get done(): boolean {
    return this.i >= this.words.length;
  }

  // ---- Words

  private peek(n = 0): TokenAt | undefined {
    return this.words[this.i + n];
  }
  private is(text: string, n = 0): boolean {
    const w = this.peek(n);
    return w?.kind === 'op' && w.text === text;
  }
  private says(word: string, n = 0): boolean {
    const w = this.peek(n);
    return w?.kind === 'name' && w.text === word;
  }
  private next(): TokenAt {
    const w = this.words[this.i++];
    if (!w) throw new Lost();
    return w;
  }
  private take(text: string): TokenAt {
    if (!this.is(text)) throw new Lost();
    return this.next();
  }
  private get end(): number {
    return this.words[this.i - 1]?.to ?? 0;
  }
  private get here(): number {
    return this.peek()?.from ?? this.code.length;
  }
  private node(k: string, from: number, kids: readonly Node[] = [], more: Partial<Node> = {}): Node {
    return { k, from, to: Math.max(from, this.end), kids, ...more };
  }
  private none(): Node {
    return { k: 'none', from: this.end, to: this.end, kids: [] };
  }
  private name(): Node {
    const w = this.next();
    if (w.kind !== 'name' || (KEPT.has(w.text) && !FREE.has(w.text))) throw new Lost();
    return { k: 'name', from: w.from, to: w.to, word: w.text, kids: [] };
  }
  /** Does this word begin its line? */
  private newLine(w: TokenAt): boolean {
    return this.code.slice(this.end, w.from).includes('\n');
  }

  // ---- Commands

  program(): Body {
    return { style: 'top', from: 0, to: this.code.length, head: 0, nodes: this.commands('top') };
  }

  private commands(level: Level): Node[] {
    const out: Node[] = [];
    for (let w = this.peek(); w; w = this.peek()) {
      if (this.is('}')) {
        if (level !== 'top') break;
        // One bracket too many.
        this.i++;
        out.push(this.node('raw', w.from));
        continue;
      }
      if (level === 'body' && (this.says('case') || (this.says('default') && this.is(':', 1)))) break;
      // Functions do not stand in each other, so here a } is missing.
      if (level === 'body' && this.newFunction()) break;
      out.push(this.command(level));
    }
    return out;
  }

  command(level: Level): Node {
    const start = this.i;
    try {
      const node = this.within(() => this.plain(level));
      if (this.i > start) return node;
    } catch (e) {
      if (!(e instanceof Lost)) throw e;
    }
    this.i = start;
    return this.raw();
  }

  /** Goes to the end of a command that nobody understands. */
  private raw(): Node {
    const start = this.i;
    const from = this.here;
    const whole = /^(?:struct|class|union|enum|typedef)$/.test(this.peek()?.text ?? '');
    for (let w = this.peek(); w; w = this.peek()) {
      const before = this.words[this.i - 1];
      if (this.i > start) {
        if (this.is('}') || w.kind === 'line') break;
        // Somebody forgot a semicolon.
        if (w.kind === 'name' && this.newLine(w) && before && (before.kind !== 'op' || before.text === ')' || before.text === ']' || before.text === '++' || before.text === '--')) break;
      }
      const partner = w.kind === 'op' && w.text in PARTNER ? this.partner.get(this.i) : undefined;
      if (partner !== undefined) {
        this.i = partner + 1;
        const after = this.peek();
        if (w.text === '{' && !whole && !(after?.kind === 'op' && after.text !== '{' && after.text !== '}' && after.text !== '++' && after.text !== '--')) break;
        continue;
      }
      this.i++;
      if (w.kind === 'lost' || w.kind === 'line' || (w.kind === 'op' && w.text === ';')) break;
    }
    return this.node('raw', from);
  }

  private plain(level: Level): Node {
    const w = this.peek()!;
    const from = w.from;
    if (w.kind === 'line') {
      this.i++;
      return this.hash(w);
    }
    if (w.kind === 'lost') throw new Lost();
    if (this.is('{')) return this.node('block', from, [], { body: this.body() });
    if (this.is('...')) {
      this.i++;
      return this.node('mouth', from);
    }
    if (this.is(';')) {
      this.i++;
      return this.node('empty', from);
    }
    if (w.kind === 'name') {
      switch (w.text) {
        case 'if': {
          this.i++;
          const test = this.test();
          const body = this.body();
          const arms: Node[] = [];
          while (this.says('else') && arms.at(-1)?.k !== 'else') arms.push(this.otherwise());
          return this.node('if', from, [test], { body, ...(arms.length && { arms }) });
        }
        case 'while': {
          this.i++;
          const test = this.test();
          return this.node('while', from, [test], { body: this.body() });
        }
        case 'do': {
          this.i++;
          const body = this.body();
          if (!this.says('while')) throw new Lost();
          this.i++;
          const test = this.test();
          this.take(';');
          return this.node('do-while', from, [test], { body });
        }
        case 'for': {
          this.i++;
          const head = this.head();
          const body = this.body();
          return { ...this.node('for', from, [], { body }), ...head };
        }
        case 'switch': {
          this.i++;
          const of = this.test();
          const close = this.partner.get(this.i);
          this.take('{');
          const arms: Node[] = [];
          while (!this.is('}')) {
            if (!this.peek()) throw new Lost();
            arms.push(this.choice());
          }
          if (this.i !== close) throw new Lost();
          this.i++;
          return this.node('switch', from, [of], { arms });
        }
        case 'return': {
          this.i++;
          const kids = this.is(';') ? [] : [this.expression()];
          this.take(';');
          return this.node('return', from, kids);
        }
        case 'break':
        case 'continue':
          this.i++;
          this.take(';');
          return this.node(w.text, from);
        case 'struct':
        case 'class':
        case 'union':
          if (!(this.peek(1)?.kind === 'name' && (this.is('{', 2) || this.is(':', 2) || this.says('final', 2)))) break;
          return this.classes(from);
        case 'enum':
          return this.list(from);
        case 'namespace':
          this.i++;
          return this.node('space', from, [this.name()], { body: this.body('top') });
        case 'extern':
          if (this.peek(1)?.kind !== 'text' || !this.is('{', 2)) break;
          this.i += 2;
          return this.node('space', from, [], { body: this.body('top') });
        case 'public':
        case 'private':
        case 'protected':
          this.i++;
          this.take(':');
          return this.node('label', from, [], { word: w.text });
      }
    }
    if (level !== 'body') {
      const made = this.maker(from);
      if (made) return made;
    }
    const declared = this.declaration(level);
    if (declared) return declared;
    const value = this.expression();
    this.take(';');
    return this.node('do', from, [value]);
  }

  private within<T>(read: () => T): T {
    if (this.deep > 120 || this.work++ > 1000 + 20 * this.words.length) throw new Lost();
    this.deep++;
    try {
      return read();
    } finally {
      this.deep--;
    }
  }

  /** `(test)`. What stands in it may be anything, as long as its brackets fit. */
  private test(): Node {
    const close = this.partner.get(this.i);
    this.take('(');
    if (close === undefined) throw new Lost();
    return this.until(close, () => this.expression());
  }

  /** Reads what ends in front of this bracket. What cannot be read is raw, and only that. */
  private until(close: number, read: () => Node): Node {
    const start = this.i;
    const from = this.here;
    try {
      const node = read();
      if (this.i === close) {
        this.i++;
        return node;
      }
    } catch (e) {
      if (!(e instanceof Lost)) throw e;
    }
    this.i = close + 1;
    return { k: 'raw', from: start === close ? this.words[close]!.from : from, to: start === close ? this.words[close]!.from : this.words[close - 1]!.to, kids: [] };
  }

  /** What stands between the brackets of a for. */
  private head(): Pick<Node, 'k' | 'kids'> {
    const close = this.partner.get(this.i);
    this.take('(');
    if (close === undefined) throw new Lost();
    const start = this.i;
    const from = this.here;
    try {
      const type = this.type();
      if (type && this.peek()?.kind === 'name' && this.is(':', 1)) {
        const item = this.name();
        this.i++;
        const list = this.expression();
        if (this.i !== close) throw new Lost();
        this.i++;
        return { k: 'each', kids: [type, item, list] };
      }
      this.i = start;
      const first = this.is(';') ? this.none() : (this.declaration('body', true) ?? this.expression());
      this.take(';');
      const test = this.is(';') ? this.none() : this.expression();
      this.take(';');
      const step = this.i === close ? this.none() : this.expression();
      if (this.i !== close) throw new Lost();
      this.i++;
      return { k: 'for', kids: [first, test, step] };
    } catch (e) {
      if (!(e instanceof Lost)) throw e;
      this.i = close + 1;
      return { k: 'for', kids: [{ k: 'raw', from, to: this.words[close - 1]!.to, kids: [] }] };
    }
  }

  /** The lines behind the head of a command. */
  private body(level: Level = 'body'): Body {
    const head = this.end;
    if (!this.is('{')) {
      const w = this.peek();
      if (!w || this.is('}')) throw new Lost();
      const node = this.command('body');
      return { style: 'bare', head, from: node.from, to: node.to, nodes: node.k === 'empty' ? [] : [node] };
    }
    const close = this.partner.get(this.i);
    const from = this.next().to;
    const nodes = this.commands(level);
    while (close !== undefined && this.i < close) {
      // A case that stands in no switch.
      const at = this.peek()!.from;
      this.i++;
      nodes.push(this.node('raw', at), ...this.commands(level));
    }
    // Without its } the body ends with its last word, so a comment below stays with what comes next.
    const last = this.is('}') ? this.next() : undefined;
    if (!last) this.worry({ from: from - 1, to: from });
    return { style: 'braces', head, from, to: last ? last.from : this.end, nodes };
  }

  private otherwise(): Node {
    const from = this.next().from;
    if (!this.says('if')) return this.node('else', from, [], { body: this.body() });
    this.i++;
    const test = this.test();
    return this.node('else-if', from, [test], { body: this.body() });
  }

  private choice(): Node {
    const w = this.next();
    if (w.kind !== 'name' || (w.text !== 'case' && w.text !== 'default')) throw new Lost();
    const kids = w.text === 'case' ? [this.ternary()] : [];
    const head = this.take(':').to;
    const nodes = this.commands('body');
    return this.node(w.text, w.from, kids, { body: { style: 'row', head, from: head, to: this.end, nodes } });
  }

  private classes(from: number): Node {
    const word = this.next().text;
    const name = this.name();
    while (!this.is('{')) if (this.is(';') || !this.peek()) throw new Lost();
    else this.i++;
    const body = this.body('class');
    this.take(';');
    return this.node('class', from, [name], { word, body: { ...body, head: body.head } });
  }

  private list(from: number): Node {
    this.i++;
    if (this.says('class') || this.says('struct')) this.i++;
    const name = this.peek()?.kind === 'name' ? this.name() : this.none();
    while (!this.is('{')) if (this.is(';') || !this.peek()) throw new Lost();
    else this.i++;
    this.i++;
    const kids: Node[] = [name];
    while (!this.is('}')) {
      const at = this.here;
      const one = this.name();
      const value = this.is('=') ? (this.i++, [this.ternary()]) : [];
      kids.push(this.node('entry', at, [one, ...value]));
      if (this.is(',')) this.i++;
      else if (!this.is('}')) throw new Lost();
    }
    this.i++;
    this.take(';');
    return this.node('enum', from, kids);
  }

  /** `Lamp(int pin) : pin(pin) { }` and `~Lamp() { }`, which have no type. */
  private maker(from: number): Node | undefined {
    const start = this.i;
    if (this.is('~')) this.i++;
    if (this.peek()?.kind !== 'name' || KEPT.has(this.peek()!.text)) return void (this.i = start);
    const name = this.name();
    while (this.is('::')) {
      this.i++;
      if (this.is('~')) this.i++;
      if (this.peek()?.kind !== 'name') break;
      name.word = this.next().text;
    }
    const close = this.is('(') ? this.partner.get(this.i) : undefined;
    if (close === undefined || !this.functionFrom(close)) return void (this.i = start);
    const takes = this.params();
    this.toBody();
    return this.node('maker', from, [name, ...takes], { body: this.body() });
  }

  /** Is this bracket that of a function, with its lines behind it? */
  private functionFrom(close: number): boolean {
    let i = close + 1;
    for (; this.words[i]?.kind === 'name' && (isAttribute(this.words[i]!.text) || this.words[i]!.text === 'const'); i++);
    const w = this.words[i];
    return w?.kind === 'op' && (w.text === '{' || w.text === ':' || w.text === '->');
  }

  private toBody(): void {
    while (!this.is('{')) {
      const partner = this.peek()?.text === '(' ? this.partner.get(this.i) : undefined;
      this.i = (partner ?? this.i) + 1;
      if (!this.peek()) throw new Lost();
    }
  }

  private newFunction(): boolean {
    const w = this.peek()!;
    if (w.kind !== 'name' || (w.text !== 'void' && !isBasic(w.text)) || !/(?:^|\n)$/.test(this.code.slice(0, w.from))) return false;
    const start = this.i;
    const type = this.type();
    const close = type && this.peek()?.kind === 'name' && this.is('(', 1) ? this.partner.get(this.i + 1) : undefined;
    const is = close !== undefined && this.words[close + 1]?.text === '{';
    this.i = start;
    return is;
  }

  private params(): Node[] {
    const close = this.partner.get(this.i)!;
    this.take('(');
    const out: Node[] = [];
    if (this.says('void') && this.i + 1 === close) this.i++;
    while (this.i < close) {
      const start = this.i;
      const from = this.here;
      try {
        const type = this.type();
        if (!type) throw new Lost();
        const name = this.peek()?.kind === 'name' ? this.name() : this.none();
        while (this.is('[')) this.i = this.partner.get(this.i)! + 1;
        const value = this.is('=') ? (this.i++, [this.ternary()]) : [];
        if (this.i !== close && !this.is(',')) throw new Lost();
        out.push(this.node('param', from, [type, name, ...value]));
      } catch (e) {
        if (!(e instanceof Lost)) throw e;
        this.i = start;
        // `$$takes` in the description of a block, or something like a function that is handed over.
        const w = this.peek()!;
        this.toComma(close);
        out.push(this.node('param', from, [], w.kind === 'name' ? { word: w.text } : {}));
      }
      if (this.i < close) this.i++;
    }
    this.i = close + 1;
    return out;
  }

  /** Goes to the next comma that belongs to these brackets, or to their end. */
  private toComma(close: number): void {
    while (this.i < close && !this.is(',')) this.i = ((this.peek()!.text in PARTNER ? this.partner.get(this.i) : undefined) ?? this.i) + 1;
  }

  /** `unsigned long`, `Servo`, `std::vector<int>`, `const char*`. Undefined when there is none, and nothing is read. */
  private type(): (Node & { marks: string }) | undefined {
    const start = this.i;
    const marks: string[] = [];
    const mark = (): void => {
      for (let w = this.peek(); w?.kind === 'name' && (MARKS.has(w.text) || isAttribute(w.text)); w = this.peek()) {
        if (TOLD.has(w.text)) marks.push(w.text);
        this.i++;
      }
    };
    mark();
    const from = this.here;
    let word = '';
    const w = this.peek();
    if (w?.kind === 'name' && SIZED.has(w.text)) {
      const words: string[] = [];
      for (let n = this.peek(); n?.kind === 'name' && SIZED.has(n.text); n = this.peek()) words.push(this.next().text);
      word = words.join(' ');
    } else {
      if (this.says('struct') || this.says('enum') || this.says('class') || this.says('typename')) this.i++;
      const n = this.peek();
      if (n?.kind !== 'name' || (KEPT.has(n.text) && !isBasic(n.text))) return void (this.i = start);
      word = this.next().text;
      while (this.is('::') && this.peek(1)?.kind === 'name') {
        this.i++;
        word += `::${this.next().text}`;
      }
      if (this.is('<')) {
        const at = this.i;
        let deep = 0;
        do {
          if (this.is('<')) deep++;
          else if (this.is('>')) deep--;
          else if (this.is('>>')) deep -= 2;
          else if (!(this.peek()?.kind === 'name' || this.peek()?.kind === 'number' || ['::', ',', '*', '&', '(', ')', '/', '+', '-'].some((t) => this.is(t)))) return void (this.i = start);
          this.i++;
        } while (deep > 0);
        word += this.code.slice(this.words[at]!.from, this.end).replace(/\s+/g, '');
      }
    }
    let to = this.end;
    mark();
    while (this.is('*') || this.is('&') || this.is('&&')) {
      word += this.next().text;
      to = this.end;
      mark();
    }
    return { k: 'type', from, to, word, kids: [], marks: [...new Set(marks)].sort().join(' ') };
  }

  /** A variable, an object, a list or a function. Undefined when it is none of them. */
  private declaration(level: Level, inHead = false): Node | undefined {
    const start = this.i;
    const from = this.here;
    const type = this.type();
    const named = type && this.peek()?.kind === 'name' && (!KEPT.has(this.peek()!.text) || FREE.has(this.peek()!.text));
    if (!named || this.peek(1)?.kind !== 'op' || !['=', ';', '(', '[', '{', ',', '::'].includes(this.peek(1)!.text)) return void (this.i = start);
    const told = type.marks ? { word: type.marks } : {};
    if (this.is('::', 1) || this.is('(', 1)) {
      const at = this.i;
      const name = this.name();
      while (this.is('::')) {
        this.i++;
        name.word = this.next().text;
        name.from = this.words[this.i - 1]!.from;
        name.to = this.end;
      }
      const close = this.is('(') ? this.partner.get(this.i) : undefined;
      if (close === undefined) throw new Lost();
      if (level !== 'body' && this.functionFrom(close)) {
        const takes = this.params();
        this.toBody();
        return this.node('function', from, [type, name, ...takes], { body: this.body() });
      }
      if (this.announces(close)) {
        const takes = this.params();
        while (!this.is(';')) this.next();
        this.i++;
        return this.node('announce', from, [type, name, ...takes]);
      }
      this.i = at;
    }
    const one = this.declared(type);
    if (this.is(',') || one.kids[1]!.word!.startsWith('$$')) {
      const all = [{ ...one, k: 'one', kids: one.kids.slice(1), from: one.kids[1]!.from }];
      while (this.is(',')) {
        this.i++;
        const more = this.declared(type);
        all.push({ ...more, k: 'one', kids: more.kids.slice(1), from: more.kids[1]!.from });
      }
      if (!inHead) this.take(';');
      return this.node('many', from, [type, ...all], told);
    }
    if (!inHead) this.take(';');
    return { ...one, from, to: this.end, ...told };
  }

  /** `int read(int pin);`: what stands between the brackets are types and no values. */
  private announces(close: number): boolean {
    const after = this.words[close + 1]?.text;
    if (after !== ';' && after !== 'const' && after !== 'override' && after !== '=') return false;
    const first = this.peek(1)!;
    if (this.i + 1 === close) return true;
    if (first.kind !== 'name') return false;
    const second = this.peek(2)!;
    return isBasic(first.text) ? second.text !== '(' : first.text === 'const' || (second.kind === 'name' && !KEPT.has(second.text)) || ((second.text === '*' || second.text === '&') && [')', ','].includes(this.peek(4)?.text ?? '') && this.peek(3)?.kind === 'name' && /^[A-Z]/.test(first.text) && !/^[A-Z\d_]+$/.test(first.text));
  }

  /** One name with what it starts with. */
  private declared(type: Node): Node {
    while (this.is('*') || this.is('&')) this.i++;
    const name = this.name();
    const sizes: Node[] = [];
    while (this.is('[')) {
      const close = this.partner.get(this.i);
      if (close === undefined) throw new Lost();
      this.i++;
      sizes.push(this.i === close ? this.none() : this.expression());
      this.take(']');
    }
    while (this.peek()?.kind === 'name' && (MARKS.has(this.peek()!.text) || isAttribute(this.peek()!.text))) this.i++;
    const k = `make${'[]'.repeat(sizes.length)}`;
    const from = type.from;
    if (this.is('=')) {
      this.i++;
      return this.node(`${k}=`, from, [type, name, ...sizes, this.is('{') ? this.items() : this.ternary()]);
    }
    if (sizes.length || !(this.is('(') || this.is('{'))) return this.node(k, from, [type, name, ...sizes]);
    return this.node(`${k}()`, from, [type, name, ...this.values()]);
  }

  // ---- Lines with #

  private hash(w: TokenAt): Node {
    const line = w.text;
    const from = w.from;
    const rest = (code: string): Node | undefined => {
      const at = from + line.length - code.length;
      const inner = new Reader(this.code, tokensIn(code).filter((t) => t.kind !== 'note').map((t) => ({ ...t, from: t.from + at, to: t.to + at })));
      try {
        const node = inner.expression();
        return inner.done ? node : undefined;
      } catch {
        return undefined;
      }
    };
    const include = /^#\s*include\s*([<"])([^>"]+)[>"]$/.exec(line);
    if (include) {
      const to = w.to - 1;
      return this.node('include', from, [{ k: 'lib', from: to - include[2]!.length, to, word: include[2]!, kids: [] }]);
    }
    const define = /^#\s*define\s+([\w$]+)(?:\s+([\s\S]+))?$/.exec(line);
    if (define) {
      const at = from + line.indexOf(define[1]!, line.indexOf('define') + 6);
      const name: Node = { k: 'name', from: at, to: at + define[1]!.length, word: define[1]!, kids: [] };
      const value = define[2] === undefined ? undefined : rest(define[2]) ?? { k: 'raw', from: w.to - define[2].length, to: w.to, kids: [] };
      return this.node('define', from, [name, ...(value ? [value] : [])]);
    }
    return this.node('hash', from, [], { word: /^#\s*(\w*)/.exec(line)![1]! });
  }

  // ---- Values

  expression(): Node {
    const a = this.ternary();
    const w = this.peek();
    if (w?.kind !== 'op' || !SETS.has(w.text)) return a;
    this.i++;
    const b = this.is('{') ? this.items() : this.within(() => this.expression());
    return this.node('set', a.from, [a, b], { word: w.text, at: { from: w.from, to: w.to } });
  }

  private ternary(): Node {
    const test = this.binary(0);
    if (!this.is('?')) return test;
    this.i++;
    const yes = this.within(() => this.ternary());
    this.take(':');
    return this.node('choose', test.from, [test, yes, this.within(() => this.ternary())]);
  }

  private binary(least: number): Node {
    let a = this.within(() => this.unary());
    for (let n = 0; ; n++) {
      if (n > 200) throw new Lost();
      const w = this.peek();
      // `$a $op $b` in the description of a block.
      const blank = w?.kind === 'name' && w.text[0] === '$';
      const order = blank ? 0.5 : w?.kind === 'op' ? ORDER[w.text] : undefined;
      if (!w || !order || order <= least) return a;
      this.i++;
      const b = this.binary(order);
      a = this.node('binary', a.from, [a, b], { word: w.text, at: { from: w.from, to: w.to } });
    }
  }

  private unary(): Node {
    const w = this.peek();
    if (!w) throw new Lost();
    if (w.kind === 'op' && ['!', '-', '+', '~', '&', '*', '++', '--'].includes(w.text)) {
      this.i++;
      const after = this.peek();
      if (w.text === '-' && after?.kind === 'number' && after.from === w.to) {
        this.i++;
        return this.node('number', w.from, [], { word: `-${after.text}` });
      }
      const of = this.within(() => this.unary());
      return this.node('before', w.from, [of], { word: w.text, at: { from: w.from, to: w.to } });
    }
    if (this.is('(')) {
      const cast = this.cast();
      if (cast) return cast;
    }
    return this.behind(this.primary());
  }

  /** `(float)sum` */
  private cast(): Node | undefined {
    const start = this.i;
    const close = this.partner.get(this.i);
    const first = this.peek(1);
    this.i++;
    const type = this.type();
    const after = close === undefined ? undefined : this.words[close + 1];
    if (!type || this.i !== close || !first || !(isBasic(first.text) || first.text === 'const' || first.text === '$type' || /\*$/.test(type.word!)) || !after || (after.kind === 'op' && !['(', '-', '!', '~', '&', '*'].includes(after.text))) return void (this.i = start);
    this.i++;
    const of = this.within(() => this.unary());
    return this.node('cast', this.words[start]!.from, [type, of]);
  }

  private behind(first: Node): Node {
    let a = first;
    for (let n = 0; ; n++) {
      if (n > 200) throw new Lost();
      const w = this.peek();
      if (w?.kind !== 'op') return a;
      if (w.text === '(') a = this.node('call', a.from, [a, ...this.values()]);
      else if (w.text === '[') {
        const close = this.partner.get(this.i);
        if (close === undefined) throw new Lost();
        this.i++;
        a = this.node('item', a.from, [a, this.until(close, () => this.expression())]);
      } else if (w.text === '.' || w.text === '->' || w.text === '::') {
        this.i++;
        const name = this.next();
        if (name.kind !== 'name') throw new Lost();
        a = this.node('member', a.from, [a], { word: name.text, at: { from: name.from, to: name.to } });
      } else if (w.text === '++' || w.text === '--') {
        this.i++;
        a = this.node('after', a.from, [a], { word: w.text, at: { from: w.from, to: w.to } });
      } else return a;
      a.to = this.end;
    }
  }

  /** What stands between ( and ), or { and }, with commas in between. Every one of them is read on its own. */
  private values(): Node[] {
    const close = this.partner.get(this.i);
    if (close === undefined) throw new Lost();
    this.i++;
    const out: Node[] = [];
    while (this.i < close) {
      const start = this.i;
      const from = this.here;
      try {
        const node = this.is('{') ? this.items() : this.expression();
        if (this.i !== close && !this.is(',')) throw new Lost();
        out.push(node);
      } catch (e) {
        if (!(e instanceof Lost)) throw e;
        this.i = start;
        this.toComma(close);
        out.push(this.node('raw', from));
      }
      if (this.i < close) this.i++;
    }
    this.i = close + 1;
    return out;
  }

  /** `{1, 2, 3}` */
  items(): Node {
    const from = this.here;
    const kids = this.within(() => this.values());
    return this.node('items', from, kids);
  }

  private primary(): Node {
    const w = this.next();
    const more = { word: w.text };
    if (w.kind === 'number') return this.node('number', w.from, [], more);
    if (w.kind === 'char') return this.node('letter', w.from, [], more);
    if (w.kind === 'text') {
      let several = false;
      for (; this.peek()?.kind === 'text'; this.i++) several = true;
      return this.node(several || w.text[0] === 'R' ? 'texts' : 'text', w.from, [], { word: this.code.slice(w.from, this.end) });
    }
    if (w.kind === 'name') {
      if (CASTS.has(w.text) && this.is('<')) {
        this.i++;
        const type = this.type();
        if (!type) throw new Lost();
        this.take('>');
        this.take('(');
        const of = this.expression();
        this.take(')');
        return this.node('recast', w.from, [type, of], more);
      }
      if (w.text === 'new') {
        const type = this.type();
        if (!type) throw new Lost();
        const kids = this.is('(') || this.is('{') ? this.values() : [];
        if (this.is('[')) kids.push(...this.values());
        return this.node('new', w.from, [type, ...kids]);
      }
      if (NO_VALUE.has(w.text)) throw new Lost();
      return this.node('name', w.from, [], more);
    }
    if (w.kind === 'op' && w.text === '(') {
      const inner = this.expression();
      this.take(')');
      return this.node('paren', w.from, [inner]);
    }
    if (w.kind === 'op' && w.text === '[') {
      // A function without a name: `[]() { ... }`
      const close = this.partner.get(this.i - 1);
      if (close === undefined) throw new Lost();
      this.i = close + 1;
      const takes = this.is('(') && this.partner.has(this.i) ? this.params() : [];
      this.toBody();
      return this.node('lambda', w.from, takes, { body: this.body() });
    }
    throw new Lost();
  }
}

const words = (code: string): TokenAt[] => tokensIn(code).filter((t) => t.kind !== 'note');

function read(text: string): Reading {
  const all = tokensIn(text);
  const plain = all.filter((t) => t.kind !== 'note');
  const reader = new Reader(text, plain);
  const top = reader.program();
  const { names, uses } = arduinoNames(text, top, plain);
  return {
    top,
    notes: all.filter((t) => t.kind === 'note').map(({ from, to }) => ({ from, to })),
    names,
    uses,
    solid: plain.filter((t) => t.kind === 'text' && t.text.includes('\n')).map(({ from, to }) => ({ from, to })),
    ...(reader.trouble && { trouble: reader.trouble }),
  };
}

function value(code: string): Node | undefined {
  const reader = new Reader(code, words(code));
  try {
    const node = /^\s*\{/.test(code) ? reader.items() : reader.expression();
    return reader.done && !reader.trouble ? node : undefined;
  } catch {
    return undefined;
  }
}

function around(code: string, shape: Shape): readonly [string, string] {
  if (shape === 'value') return ['x = ', ';'];
  if (shape !== 'arm') return ['', ''];
  return code.startsWith('else') ? ['if (true) {\n} ', ''] : ['switch (0) {\n', '\n}'];
}

function pattern(code: string, shape: Shape): readonly Node[] {
  if (shape === 'value') {
    const node = value(code);
    if (!node) throw new Error(`No value: ${code}`);
    return [node];
  }
  const whole = around(code, shape).join(code);
  const { nodes } = new Reader(whole, words(whole)).program();
  return shape === 'arm' ? (nodes[0]?.arms ?? []) : nodes;
}

/** `delay(10)` needs a semicolon, `if (x) { }` does not. */
function mend(code: string): string {
  const isRaw = (c: string): boolean => pattern(c, 'line').some((n) => n.k === 'raw');
  const done = code.trimEnd();
  return !/[;}]$/.test(done) && isRaw(done) && !isRaw(`${done};`) ? `${done};` : done;
}

/** As it is written in the program, so that `\n` can be seen and nothing is lost. Only quotes need no backslash. */
function shown(as: Typed, code: string): string | undefined {
  if (as === 'text') return /^"[\s\S]*"$/.test(code) ? code.slice(1, -1).replace(/\\"/g, '"') : undefined;
  if (as === 'letter') return /^'[\s\S]*'$/.test(code) ? code.slice(1, -1).replace(/^\\'$/, "'") : undefined;
  if (as === 'note')
    return code.startsWith('/*')
      ? code.slice(2, code.endsWith('*/') ? -2 : undefined).replace(/^[ \t]*\*?[ \t]?/gm, '').trim()
      : code.split('\n').map((l) => l.replace(/^\s*\/\/+ ?/, '')).join('\n').trimEnd();
  return code;
}

function spelled(as: Typed, typed: string): string | undefined {
  if (as === 'number') {
    // A comma is what a number has in Turkish.
    const code = typed.trim().replace(/^([+-]?\d+),(\d+)$/, '$1.$2').replace(/^\+/, '');
    return value(code)?.k === 'number' ? code : undefined;
  }
  if (as === 'text') return `"${typed.replace(/\\[\s\S]|["\\\n]/g, (m) => (m === '"' ? '\\"' : m === '\\' ? '\\\\' : m === '\n' ? '\\n' : m))}"`;
  if (as === 'letter') {
    const code = `'${typed === "'" ? "\\'" : typed === '\\' ? '\\\\' : typed}'`;
    return value(code)?.k === 'letter' ? code : undefined;
  }
  // Behind // a backslash at the end would take the next line of the program into the comment.
  if (as === 'note') return typed.trimEnd().split('\n').map((l) => (!/\\\s*$/.test(l) ? `// ${l}`.trimEnd() : l.includes('*/') ? `// ${l.trimEnd()} .` : `/* ${l.trimEnd()} */`)).join('\n');
  return typed;
}

/** Libraries bring others along. */
function along(lib: string, name: string, seen = new Set<string>()): boolean | undefined {
  const known = Object.hasOwn(LIBRARIES, lib) && !seen.has(lib) ? LIBRARIES[lib]! : undefined;
  if (!known) return undefined;
  seen.add(lib);
  return brings(known, name) || new RegExp(`\\b(?:struct|class|using|typedef[^;]*) ${name}\\b`).test(known.code ?? '') || (known.needs ?? []).some((n) => along(n, name, seen));
}

const TOP = /^(?:make|many|function|announce|maker|include|define|class|enum|space|hash|raw|label|empty)/;

export const ARDUINO: Grammar = {
  read,
  pattern,
  value,
  shown,
  spelled,
  aside: (words) => `/* ${words.trim().replace(/\*\//g, '* /')} */`,
  atTop: (n) => TOP.test(n.k),
  inside: (n) => !/^(?:function|maker|include|space|label)$/.test(n.k),
  isName: (word) => /^[A-Za-z_]\w*$/.test(word) && !KEPT.has(word),
  around,
  mend,
  once: ['setup', 'loop'],
  calledEarly: true,
  brings: (lib, name) => along(lib, name),
  idle: '',
  step: '  ',
};
