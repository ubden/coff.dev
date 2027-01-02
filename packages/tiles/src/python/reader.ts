import type { Body, Node } from '../syntax.ts';
import type { Span } from '../types.ts';
import { column, type Line, type Word, type Words } from './words.ts';

/** Reads Python as it runs on small boards, on a micro:bit and on a Raspberry Pi. It wants to know where everything stands, and it does not mind a program that is half written. Whether the program is right is for others to say. */

/** Thrown where a piece cannot be read. The command around it becomes a raw node. */
class Lost extends Error {}

/** Words that are no name. */
export const KEPT: ReadonlySet<string> = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));
/** Words of the language that are a value. */
const VALUES = new Set(['True', 'False', 'None']);
const SETS = new Set(['=', '+=', '-=', '*=', '/=', '//=', '%=', '**=', '&=', '|=', '^=', '<<=', '>>=', '@=']);
const ORDER: Record<string, number> = { or: 1, and: 2, in: 4, 'not in': 4, is: 4, 'is not': 4, '==': 4, '!=': 4, '<': 4, '>': 4, '<=': 4, '>=': 4, '|': 5, '^': 6, '&': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '//': 10, '%': 10, '@': 10 };
const COMPARE = 4;
/** So deep lines may stand in each other, and so much may hang on one value. Files come from anywhere, and none may hang the window. */
const MOST_BLOCKS = 100;
const MOST_LINKS = 200;

export class Reader {
  private readonly code: string;
  private readonly words: readonly Word[];
  private readonly lines: readonly Line[];
  private readonly notes: readonly Span[];
  private readonly partner: ReadonlyMap<number, number>;
  /** It is the description of a block: `$ms` is a blank and `...` are its lines. */
  private readonly blanks: boolean;
  /** The next word, the end of the line it stands in, and the next line. */
  private i = 0;
  private stop: number;
  private l = 0;
  private note = 0;
  /** So many blocks and brackets are open around the place that is read, and so much was read already. */
  private blocks = 0;
  private deep = 0;
  private work = 0;

  constructor(code: string, { words, lines, notes, partner }: Words, blanks = false) {
    this.code = code;
    this.words = words;
    this.lines = lines;
    this.notes = notes;
    this.partner = partner;
    this.blanks = blanks;
    this.stop = words.length;
  }

  // ---- Words

  private peek(n = 0): Word | undefined {
    return this.i + n < this.stop ? this.words[this.i + n] : undefined;
  }
  private is(text: string, n = 0): boolean {
    const w = this.peek(n);
    return w?.kind === 'op' && w.text === text;
  }
  private says(word: string, n = 0): boolean {
    const w = this.peek(n);
    return w?.kind === 'name' && w.text === word;
  }
  private next(): Word {
    const w = this.peek();
    if (!w) throw new Lost();
    this.i++;
    return w;
  }
  private take(text: string): Word {
    if (!this.is(text)) throw new Lost();
    return this.next();
  }
  private expect(word: string): void {
    if (!this.says(word)) throw new Lost();
    this.i++;
  }
  private get end(): number {
    return this.words[this.i - 1]?.to ?? 0;
  }
  private get here(): number {
    return this.peek()?.from ?? this.end;
  }
  private node(k: string, from: number, kids: readonly Node[] = [], more: Partial<Node> = {}): Node {
    return { k, from, to: Math.max(from, this.end), kids, ...more };
  }
  private none(): Node {
    return { k: 'none', from: this.end, to: this.end, kids: [] };
  }
  private name(): Node {
    const w = this.next();
    if (w.kind !== 'name' || KEPT.has(w.text)) throw new Lost();
    return { k: 'name', from: w.from, to: w.to, word: w.text, kids: [] };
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

  // ---- Lines

  program(): Body {
    return { style: 'top', from: 0, to: this.code.length, head: 0, nodes: this.rows(-1) };
  }

  /** All lines that are pushed in further than this. */
  private rows(deep: number): Node[] {
    const out: Node[] = [];
    this.blocks++;
    while (this.l < this.lines.length && this.lines[this.l]!.deep > deep) {
      const line = this.lines[this.l]!;
      this.enter(this.l + 1, line.start, line.end);
      let node: Node | undefined;
      // Several commands may stand in one line. One with lines of its own is the last of them.
      while (!node?.body && this.i < this.stop) out.push((node = this.command(line.deep)));
    }
    this.blocks--;
    return out;
  }
  private enter(l: number, i: number, stop: number): void {
    [this.l, this.i, this.stop] = [l, i, stop];
  }

  /** `deep`: how far its line is pushed in. `small`: it stands behind a colon, where nothing with a colon of its own may stand. */
  private command(deep: number, small = false): Node {
    const { l, i, stop } = this;
    try {
      return this.within(() => this.plain(deep, small));
    } catch (e) {
      if (!(e instanceof Lost)) throw e;
    }
    this.enter(l, i, stop);
    return this.raw(deep, small);
  }

  /** Goes to the end of a command that nobody understands. The lines below it that are pushed in belong to it. */
  private raw(deep: number, small: boolean): Node {
    const from = this.here;
    while (this.i < this.stop) {
      const w = this.next();
      if (w.kind === 'op' && w.text === ';') return this.node('raw', from);
      if (w.kind === 'op') this.i = Math.max(this.i, Math.min(this.stop, (this.partner.get(this.i - 1) ?? 0) + 1));
    }
    const below = this.lines[this.l];
    if (small || !below || below.deep <= deep || this.blocks > MOST_BLOCKS) return this.node('raw', from);
    return this.closed({ k: 'raw', from, to: this.end, kids: [], body: this.pushed(this.end, deep) });
  }

  /** The lines behind a colon. */
  private body(deep: number): Body {
    return this.pushed(this.take(':').to, deep);
  }
  private pushed(head: number, deep: number): Body {
    if (this.blocks > MOST_BLOCKS) throw new Lost();
    let nodes: Node[] = [];
    if (this.i < this.stop) while (this.i < this.stop) nodes.push(this.command(deep, true));
    else nodes = this.rows(deep);
    return { style: 'pushed', head, from: head, to: this.past(nodes.at(-1)?.to ?? head, deep), nodes };
  }
  /** Comments behind the last line that are pushed in like it belong to the block as well. */
  private past(last: number, deep: number): number {
    const until = this.words[this.lines[this.l]?.start ?? this.words.length]?.from ?? this.code.length;
    while (this.notes[this.note] && this.notes[this.note]!.from < last) this.note++;
    let to = last;
    for (let n = this.notes[this.note]; n && n.from < until; n = this.notes[++this.note]) {
      const start = this.code.lastIndexOf('\n', n.from) + 1;
      if (start > to && column(this.code, start, n.from) <= deep) break;
      to = n.to;
    }
    return to;
  }
  /** A block ends where its last lines end. */
  private closed(node: Node): Node {
    const last = node.arms?.at(-1) ?? node.body;
    return last ? { ...node, to: last.to } : node;
  }

  /** `elif`, `else` and the like: lines that go on with the block above them. */
  private arms(deep: number, read: (word: string) => Node | undefined): readonly Node[] {
    const out: Node[] = [];
    for (let line = this.lines[this.l]; line?.deep === deep; line = this.lines[this.l]) {
      const was = [this.l, this.i, this.stop] as const;
      const w = this.words[line.start]!;
      this.enter(this.l + 1, line.start, line.end);
      try {
        this.i++;
        const arm = w.kind === 'name' ? read(w.text) : undefined;
        if (arm) {
          out.push(this.closed({ ...arm, from: w.from }));
          continue;
        }
      } catch (e) {
        if (!(e instanceof Lost)) throw e;
        this.enter(was[0] + 1, line.start, line.end);
        out.push(this.raw(deep, false));
        continue;
      }
      this.enter(...was);
      break;
    }
    return out;
  }
  private withArms(node: Node, arms: readonly Node[]): Node {
    return this.closed(arms.length ? { ...node, arms } : node);
  }

  // ---- Commands

  private plain(deep: number, small: boolean): Node {
    const w = this.peek()!;
    const { from } = w;
    if (w.kind === 'lost') throw new Lost();
    if (this.is('@') || (w.kind === 'name' && /^(?:if|while|for|try|with|def|class|async)$/.test(w.text))) {
      if (small) throw new Lost();
      return this.large(deep, from);
    }
    const node = this.simple(from);
    if (this.is(';')) this.i++;
    else if (this.i < this.stop) throw new Lost();
    return { ...node, to: this.end };
  }

  private simple(from: number): Node {
    const w = this.peek()!;
    if (this.is('...')) {
      this.i++;
      return this.node(this.blanks ? 'mouth' : 'idle', from);
    }
    if (w.kind !== 'name') return this.setting(from);
    switch (w.text) {
      case 'pass':
        this.i++;
        return this.node('idle', from);
      case 'break':
      case 'continue':
        this.i++;
        return this.node(w.text, from);
      case 'return':
        this.i++;
        return this.node('return', from, this.atEnd ? [] : [this.several()]);
      case 'raise': {
        this.i++;
        const kids = this.atEnd ? [] : [this.expression()];
        if (this.says('from')) {
          this.i++;
          kids.push(this.expression());
        }
        return this.node('raise', from, kids);
      }
      case 'assert': {
        this.i++;
        const kids = [this.expression()];
        if (this.is(',')) {
          this.i++;
          kids.push(this.expression());
        }
        return this.node('assert', from, kids);
      }
      case 'del':
        this.i++;
        return this.node('del', from, this.each(() => this.expression()));
      case 'global':
      case 'nonlocal':
        this.i++;
        return this.node(w.text, from, this.each(() => this.node('one', this.here, [this.name()])));
      case 'import': {
        this.i++;
        const all = this.each(() => {
          const lib = this.lib();
          return this.node('one', lib.from, [lib, ...this.as()]);
        });
        // `import $$libs` in the description of a block stands for several.
        return all.length === 1 && !all[0]!.kids[0]!.word?.startsWith('$$') ? this.node('import', from, all[0]!.kids) : this.node('imports', from, all);
      }
      case 'from':
        return this.from(from);
    }
    return this.setting(from);
  }
  private get atEnd(): boolean {
    return this.i >= this.stop || this.is(';');
  }
  private each(read: () => Node): Node[] {
    const out = [read()];
    while (this.is(',')) {
      this.i++;
      out.push(read());
    }
    return out;
  }
  private as(): Node[] {
    if (!this.says('as')) return [];
    this.i++;
    return [this.name()];
  }

  /** The name of a module: `machine`, `umqtt.simple`, `.lamp`. */
  private lib(): Node {
    const from = this.here;
    while (this.is('.') || this.is('...')) this.i++;
    if (!this.says('import')) {
      this.name();
      while (this.is('.')) {
        this.i++;
        this.name();
      }
    }
    return this.node('lib', from, [], { word: this.code.slice(from, this.end) });
  }
  private from(from: number): Node {
    this.i++;
    const lib = this.lib();
    this.expect('import');
    if (this.is('*')) {
      this.i++;
      return this.node('include', from, [lib]);
    }
    const close = this.is('(') ? this.partner.get(this.i++) : undefined;
    const names: Node[] = [];
    do {
      if (names.length) this.i++;
      if (close !== undefined && this.i === close) break;
      const name = this.name();
      names.push(this.node('one', name.from, [name, ...this.as()]));
    } while (this.is(','));
    if (close !== undefined) {
      if (this.i !== close) throw new Lost();
      this.i++;
    }
    return this.node('from', from, [lib, ...names]);
  }

  /** `x = 3`, `x += 3`, `a, b = b, a`, `x: int = 3`, or a value that stands as a command. */
  private setting(from: number): Node {
    const first = this.several(true);
    if (this.is(':')) {
      this.i++;
      const type = this.typeNode();
      if (!this.is('=')) return this.node('told', from, [first, type]);
      this.i++;
      return this.node('told', from, [first, type, this.several()]);
    }
    const sign = this.peek();
    if (sign?.kind !== 'op' || !SETS.has(sign.text)) return this.node('do', from, [first]);
    this.i++;
    const kids = [first, this.several()];
    if (sign.text === '=' && this.is('=')) {
      while (this.is('=')) {
        this.i++;
        kids.push(this.several());
      }
      return this.node('sets', from, kids);
    }
    return this.node('set', from, kids, { word: sign.text, at: { from: sign.from, to: sign.to } });
  }
  private typeNode(): Node {
    const from = this.here;
    this.expression();
    return this.node('type', from, [], { word: this.code.slice(from, this.end) });
  }

  // ---- Commands with lines of their own

  private large(deep: number, from: number): Node {
    const marks: Node[] = [];
    while (this.is('@')) {
      const at = this.next().from;
      const what = this.expression();
      if (this.i < this.stop) throw new Lost();
      marks.push(this.node('mark', at, [what]));
      const below = this.lines[this.l];
      if (below?.deep !== deep) throw new Lost();
      this.enter(this.l + 1, below.start, below.end);
    }
    const isAsync = this.says('async');
    if (isAsync) this.i++;
    const more = isAsync ? { word: 'async' } : {};
    const word = this.next().text;
    if (marks.length && word !== 'def' && word !== 'class') throw new Lost();
    switch (word) {
      case 'if': {
        const test = this.expression();
        const node = this.node('if', from, [test], { body: this.body(deep) });
        let isLast = false;
        return this.withArms(node, this.arms(deep, (w) => {
          if (isLast || (w !== 'elif' && w !== 'else')) return undefined;
          isLast = w === 'else';
          const kids = isLast ? [] : [this.expression()];
          return this.node(isLast ? 'else' : 'else-if', from, kids, { body: this.body(deep) });
        }));
      }
      case 'while':
        return this.loop(deep, this.node('while', from, [this.expression()], { body: this.body(deep) }));
      case 'for': {
        const target = this.target();
        this.expect('in');
        const list = this.several();
        return this.loop(deep, this.node('each', from, [target, list], { ...more, body: this.body(deep) }));
      }
      case 'try': {
        const node = this.node('try', from, [], { body: this.body(deep) });
        let rank = 0;
        return this.withArms(node, this.arms(deep, (w) => {
          const now = { except: 1, else: 2, finally: 3 }[w] ?? 0;
          if (now < rank || (now === rank && now > 1) || !now) return undefined;
          rank = now;
          const kids = now === 1 && !this.is(':') ? [this.expression(), ...this.as()] : [];
          return this.node(now === 2 ? 'rest' : w, from, kids, { body: this.body(deep) });
        }));
      }
      case 'with': {
        const all = this.each(() => this.node('one', this.here, [this.expression(), ...this.as()]));
        return this.closed(this.node(all.length === 1 ? 'with' : 'withs', from, all.length === 1 ? all[0]!.kids : all, { ...more, body: this.body(deep) }));
      }
      case 'def': {
        const name = this.name();
        const takes = this.params();
        const gives = this.is('->') ? (this.i++, [this.typeNode()]) : [];
        return this.closed(this.node('function', from, [...marks, ...gives, name, ...takes], { ...more, body: this.body(deep) }));
      }
      case 'class': {
        const name = this.name();
        const above = this.is('(') ? this.values(true) : [];
        return this.closed(this.node('class', from, [...marks, name, ...above], { body: this.body(deep) }));
      }
    }
    throw new Lost();
  }

  /** The `else` of a loop means something else than that of an if, so it has another name. */
  private loop(deep: number, node: Node): Node {
    let isLast = false;
    return this.withArms(node, this.arms(deep, (w) => {
      if (isLast || w !== 'else') return undefined;
      isLast = true;
      return this.node('rest', node.from, [], { body: this.body(deep) });
    }));
  }

  /** What stands between for and in. */
  private target(): Node {
    const from = this.here;
    const kids = [this.hanging()];
    while (this.is(',')) {
      this.i++;
      if (this.says('in')) break;
      kids.push(this.hanging());
    }
    return kids.length > 1 || kids[0]!.word?.startsWith('$$') ? this.node('tuple', from, kids) : kids[0]!;
  }

  private params(): Node[] {
    const close = this.partner.get(this.i);
    this.take('(');
    if (close === undefined) throw new Lost();
    const out = this.taken(() => this.i === close);
    if (this.i !== close) throw new Lost();
    this.i++;
    return out;
  }
  /** `a, b=1, *more`: what a function takes. */
  private taken(isEnd: () => boolean): Node[] {
    const out: Node[] = [];
    while (!isEnd()) {
      const from = this.here;
      const star = this.is('*') || this.is('**') || this.is('/') ? { word: this.next().text } : {};
      const kids = star.word && (isEnd() || this.is(',')) ? [this.none()] : [this.name()];
      if (this.is(':') && !isEnd()) {
        this.i++;
        kids.push(this.typeNode());
      }
      if (this.is('=')) {
        this.i++;
        kids.push(this.expression());
      }
      out.push(this.node('param', from, kids, star));
      if (!this.is(',')) break;
      this.i++;
    }
    return out;
  }

  // ---- Values

  /** One value and nothing else. */
  whole(): Node {
    const from = this.here;
    const node = this.blanks && this.peek()?.text.startsWith('$$') ? { ...this.node('tuple', from), kids: [this.name()] } : this.expression();
    if (this.i < this.words.length) throw new Lost();
    return { ...node, to: this.end };
  }

  /** One value, or several with commas in between, which Python takes as one. */
  private several(isTarget = false): Node {
    const from = this.here;
    const one = (): Node => (this.is('*') ? this.star() : this.says('yield') ? this.yielded() : this.expression());
    const kids = [one()];
    let isMany = !!kids[0]!.word?.startsWith('$$') && kids[0]!.k === 'name';
    while (this.is(',')) {
      this.i++;
      isMany = true;
      if (this.atEnd || this.is('=') || (this.is(':') && !isTarget)) break;
      kids.push(one());
    }
    return isMany ? this.node('tuple', from, kids) : kids[0]!;
  }
  private star(): Node {
    const w = this.next();
    return this.node('star', w.from, [this.expression()], { word: w.text });
  }
  private yielded(): Node {
    const { from } = this.next();
    if (this.says('from')) {
      this.i++;
      return this.node('yield', from, [this.expression()], { word: 'from' });
    }
    return this.node('yield', from, this.atEnd || this.is(')') || this.is(',') || this.is('=') ? [] : [this.within(() => this.several())]);
  }

  expression(): Node {
    return this.within(() => {
      const from = this.here;
      if (this.says('lambda')) {
        this.i++;
        const takes = this.taken(() => this.is(':'));
        this.take(':');
        return this.node('lambda', from, [this.expression(), ...takes]);
      }
      const a = this.binary(0);
      if (this.is(':=') && a.k === 'name') {
        this.i++;
        return this.node('walrus', from, [a, this.expression()]);
      }
      if (!this.says('if')) return a;
      this.i++;
      const test = this.binary(0);
      // `[x for x in list if x]` has an if without an else, and that one is not ours.
      this.expect('else');
      return this.node('choose', from, [test, a, this.expression()]);
    });
  }

  /** The sign between two values that stands here. */
  private sign(): { word: string; count: number; order: number } | undefined {
    const w = this.peek();
    if (!w || w.kind === 'lost' || w.kind === 'text' || w.kind === 'number') return undefined;
    // `$a $op $b` in the description of a block.
    if (this.blanks && w.text[0] === '$') return { word: w.text, count: 1, order: 0.5 };
    const two = `${w.text} ${this.peek(1)?.text}`;
    if (w.kind === 'name' && (two === 'not in' || two === 'is not')) return { word: two, count: 2, order: COMPARE };
    const order = Object.hasOwn(ORDER, w.text) ? ORDER[w.text] : undefined;
    return order === undefined ? undefined : { word: w.text, count: 1, order };
  }

  private binary(least: number): Node {
    const from = this.here;
    let a = this.within(() => (this.says('not') ? this.negated() : this.unary()));
    for (let n = 0; ; n++) {
      if (n > MOST_LINKS) throw new Lost();
      const s = this.sign();
      if (!s || s.order <= least) return a;
      const { from: at, to } = this.signed(s);
      const b = this.binary(s.order);
      let next = this.sign();
      if (s.order === COMPARE && next?.order === COMPARE) {
        // `18 <= t < 24` is one question.
        const kids = [a, { k: 'sign', from: at, to, word: s.word, kids: [] }, b];
        for (; next?.order === COMPARE && kids.length < MOST_LINKS; next = this.sign()) kids.push(this.signed(next), this.binary(COMPARE));
        a = this.node('chain', from, kids);
      } else a = this.node('binary', from, [a, b], { word: s.word, at: { from: at, to } });
    }
  }
  private signed({ word, count }: { word: string; count: number }): Node {
    const from = this.here;
    this.i += count;
    return this.node('sign', from, [], { word });
  }
  private negated(): Node {
    const w = this.next();
    return this.node('before', w.from, [this.within(() => (this.says('not') ? this.negated() : this.binary(COMPARE - 1)))], { word: 'not', at: { from: w.from, to: w.to } });
  }

  private unary(): Node {
    const w = this.peek();
    if (!w) throw new Lost();
    if (w.kind === 'op' && (w.text === '-' || w.text === '+' || w.text === '~')) {
      this.i++;
      const after = this.peek();
      // `-2 ** 2` is `-(2 ** 2)`.
      if (w.text === '-' && after?.kind === 'number' && after.from === w.to && !this.is('**', 1) && !this.is('.', 1)) {
        this.i++;
        return this.node('number', w.from, [], { word: `-${after.text}` });
      }
      return this.node('before', w.from, [this.within(() => this.unary())], { word: w.text, at: { from: w.from, to: w.to } });
    }
    if (this.says('await')) {
      this.i++;
      return this.node('await', w.from, [this.within(() => this.unary())]);
    }
    const a = this.hanging();
    if (!this.is('**')) return a;
    const sign = this.next();
    return this.node('binary', a.from, [a, this.within(() => this.unary())], { word: '**', at: { from: sign.from, to: sign.to } });
  }

  /** A value with what hangs on it: `.name`, `(...)`, `[...]`. */
  private hanging(): Node {
    const from = this.here;
    let a = this.primary();
    for (let n = 0; ; n++) {
      if (n > MOST_LINKS) throw new Lost();
      if (this.is('(')) a = this.node(isClass(a) ? 'new' : 'call', from, [a, ...this.values(true)]);
      else if (this.is('[')) {
        const close = this.partner.get(this.i);
        if (close === undefined) throw new Lost();
        this.i++;
        const at = this.index(close);
        if (this.i !== close) throw new Lost();
        this.i++;
        a = this.node('item', from, [a, at]);
      } else if (this.is('.')) {
        this.i++;
        const name = this.next();
        if (name.kind !== 'name') throw new Lost();
        a = this.node('member', from, [a], { word: name.text, at: { from: name.from, to: name.to } });
      } else return a;
      a = { ...a, to: this.end };
    }
  }

  /** What stands in the square brackets behind a list: `3`, `2:5`, or several of them. */
  private index(close: number): Node {
    const from = this.here;
    const one = (): Node => {
      const at = this.here;
      const part = (): Node => (this.i === close || this.is(':') || this.is(',') ? this.none() : this.expression());
      const kids = [part()];
      if (!this.is(':')) return kids[0]!;
      while (this.is(':') && kids.length < 3) {
        this.i++;
        kids.push(part());
      }
      return this.node('slice', at, kids);
    };
    const kids = [one()];
    while (this.is(',')) {
      this.i++;
      if (this.i === close) break;
      kids.push(one());
    }
    if (kids.length === 1 && kids[0]!.k === 'none') throw new Lost();
    return kids.length > 1 ? this.node('tuple', from, kids) : kids[0]!;
  }

  /** What stands between ( and ), with commas in between. Every one of them is read on its own. */
  private values(isCall = false): Node[] {
    const close = this.partner.get(this.i);
    if (close === undefined) throw new Lost();
    this.i++;
    const out: Node[] = [];
    while (this.i < close) {
      const start = this.i;
      const from = this.here;
      try {
        let node = this.within(() => this.one(isCall));
        if (this.says('for') || this.says('async')) node = this.gathered(node, from, close);
        if (this.i !== close && !this.is(',')) throw new Lost();
        out.push(node);
      } catch (e) {
        if (!(e instanceof Lost)) throw e;
        this.i = start;
        while (this.i < close && !this.is(',')) this.i = (this.peek()!.kind === 'op' ? Math.max(this.partner.get(this.i) ?? 0, this.i) : this.i) + 1;
        out.push(this.node('raw', from));
      }
      if (this.i < close) this.i++;
    }
    this.i = close + 1;
    return out;
  }
  /** One of several values: `3`, `freq=50`, `*more`. */
  private one(isCall: boolean): Node {
    if (this.is('*') || this.is('**')) return this.star();
    if (this.says('yield')) return this.yielded();
    const w = this.peek();
    if (isCall && w?.kind === 'name' && this.is('=', 1)) {
      this.i += 2;
      return this.node('named', w.from, [this.expression()], { word: w.text, at: { from: w.from, to: w.to } });
    }
    return this.expression();
  }

  /** `x * 2 for x in list if x > 3`, from behind its first value on. Which brackets are around it is for others to say. */
  private gathered(value: Node, from: number, close: number): Node {
    const kids = [value];
    while (this.i < close) {
      const at = this.here;
      if (this.says('async')) this.i++;
      if (this.says('for')) {
        this.i++;
        const target = this.target();
        this.expect('in');
        kids.push(this.node('over', at, [target, this.binary(0)]));
      } else if (this.says('if')) {
        this.i++;
        kids.push(this.node('when', at, [this.binary(0)]));
      } else throw new Lost();
    }
    return this.node('gather', from, kids, { word: '' });
  }

  private primary(): Node {
    const w = this.next();
    const more = { word: w.text };
    if (w.kind === 'number') return this.node('number', w.from, [], more);
    if (w.kind === 'text') return this.text(w);
    if (w.kind === 'name') {
      if (KEPT.has(w.text) && !VALUES.has(w.text)) throw new Lost();
      const next = this.peek();
      // `f$text` in the description of a block.
      if (this.blanks && /^[fb]$/.test(w.text) && next?.from === w.to && next.text[0] === '$') return this.node(w.text === 'f' ? 'filled' : 'bytes', w.from, [this.name()]);
      return this.node('name', w.from, [], more);
    }
    if (w.kind !== 'op') throw new Lost();
    if (w.text === '...') return this.node('dots', w.from);
    if (w.text !== '(' && w.text !== '[' && w.text !== '{') throw new Lost();
    const close = this.partner.get(this.i - 1);
    if (close === undefined) throw new Lost();
    return this.within(() => (w.text === '{' ? this.braces(w, close) : this.listed(w, close)));
  }

  private listed(w: Word, close: number): Node {
    this.i--;
    const kids = this.values();
    // A single `$$items` in the description of a block stands for all of them.
    const only = kids.length === 1 && !kids[0]!.word?.startsWith('$$') ? kids[0]! : undefined;
    if (only?.k === 'gather' && !only.word) return { ...only, word: w.text, from: w.from, to: this.end };
    if (only && w.text === '(' && only.k !== 'star' && this.words[close - 1]!.text !== ',') return this.node('paren', w.from, [only]);
    return this.node('items', w.from, kids, { word: w.text });
  }

  /** `{"a": 1}` is a list by names, `{1, 2}` one without order. */
  private braces(w: Word, close: number): Node {
    let i = this.i;
    while (i < close && this.words[i]!.text !== ',' && this.words[i]!.text !== ':') i = Math.max(this.partner.get(i) ?? 0, i) + 1;
    if (i > this.i && this.words[i]!.text !== ':' && !this.is('**') && !this.peek()!.text.startsWith('$$')) return this.listed(w, close);
    const pairs: Node[] = [];
    while (this.i < close) {
      const from = this.here;
      if (this.is('**')) pairs.push(this.star());
      else {
        const kids = [this.expression()];
        // A single `$$pairs` in the description of a block stands for all of them.
        if (!kids[0]!.word?.startsWith('$$')) {
          this.take(':');
          kids.push(this.expression());
        }
        const pair = this.node(kids.length > 1 ? 'pair' : 'one', from, kids);
        if (this.says('for') || this.says('async')) {
          const all = this.gathered(pair, from, close);
          this.i = close + 1;
          return { ...all, word: '{:', from: w.from, to: this.end };
        }
        pairs.push(pair);
      }
      if (this.is(',')) this.i++;
      else if (this.i !== close) throw new Lost();
    }
    this.i = close + 1;
    return this.node('dict', w.from, pairs);
  }

  private text(w: Word): Node {
    let several = false;
    for (; this.peek()?.kind === 'text'; this.i++) several = true;
    const whole = this.node('texts', w.from, [], { word: this.code.slice(w.from, this.end) });
    const [, sign, quote] = /^(\w*)("""|'''|"|')/.exec(w.text)!;
    if (several || sign!.length > 1 || /[ru]/i.test(sign!)) return whole;
    const at = { from: w.from + sign!.length, to: w.to };
    if (quote!.length === 3) {
      if (sign) return whole;
      const inner = { from: at.from + 3, to: Math.max(at.from + 3, at.to - 3) };
      return this.node('long', w.from, [], { word: this.code.slice(inner.from, inner.to), at: inner });
    }
    const text: Node = { k: 'text', ...at, kids: [], word: `"${w.text.slice(sign!.length + 1, -1).replace(/\\[\s\S]|"/g, (m) => (m === "\\'" ? "'" : m === '"' ? '\\"' : m))}"` };
    return sign ? this.node(/f/i.test(sign) ? 'filled' : 'bytes', w.from, [text]) : text;
  }
}

/** `Pin(…)` and `machine.Pin(…)` make something. What makes things begins with a capital letter. */
function isClass(node: Node): boolean {
  if (node.k !== 'name' && node.k !== 'member') return false;
  return /^(?:\p{Lu}|\$type$)/u.test(node.word!);
}

/** A piece that somebody cannot read is nothing that went wrong. */
export function readOrNot<T>(read: () => T): T | undefined {
  try {
    return read();
  } catch (e) {
    if (e instanceof Lost) return undefined;
    throw e;
  }
}
