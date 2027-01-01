import { fail, type Spot } from '../problem.ts';
import { Op, type Code, type Try } from './code.ts';
import type { Arg, Expr, ExprOf, FPart, FunctionNode, Loop, Params, Stat, StatOf } from './tree.ts';
import { era, Float, type Value } from './value.ts';

type Instruction = keyof typeof Op;

const BINARY: Record<string, Instruction> = { '+': 'ADD', '-': 'SUB', '*': 'MUL', '/': 'DIV', '//': 'FLOOR', '%': 'MOD', '**': 'POW', '@': 'MATMUL', '&': 'AND', '|': 'OR', '^': 'XOR', '<<': 'SHL', '>>': 'SHR' };
const COMPARE: Record<string, [Instruction, number]> = { '<': ['LT', 0], '>': ['GT', 0], '<=': ['LE', 0], '>=': ['GE', 0], '==': ['EQ', 0], '!=': ['NE', 0], in: ['IN', 0], 'not in': ['IN', 1], is: ['IS', 0], 'is not': ['IS', 1] };

/** The text at the beginning of a function, a class or a file. */
const docOf = (body: readonly Stat[]): string | undefined => {
  const [first] = body;
  return era.three && first?.k === 'expr' && first.value.k === 'const' && typeof first.value.value === 'string' ? first.value.value : undefined;
};
/** What stands behind the colons of a function, with the names it belongs to. */
const hintsOf = (f: FunctionNode): { name: string; value: Expr }[] => (era.three ? [...(f.params.hints ?? []), ...(f.gives ? [{ name: 'return', value: f.gives }] : [])] : []);

/** The names of a function, a class, a file or a comprehension. */
class Scope {
  readonly kind: 'module' | 'function' | 'class' | 'comp';
  readonly parent: Scope | undefined;
  /** The one whose code it is part of: a comprehension runs inside of its function. */
  readonly owner: Scope;
  readonly bound = new Set<string>();
  readonly global = new Set<string>();
  readonly outer = new Map<string, Spot>();
  /** Names that functions inside use as well. */
  readonly shared = new Set<string>();
  /** Names of functions outside that this one uses. */
  readonly free = new Set<string>();
  yields = false;
  constructor(kind: Scope['kind'], parent?: Scope) {
    this.kind = kind;
    this.parent = parent;
    this.owner = kind === 'comp' ? parent!.owner : this;
  }
  bind(name: string): void {
    if (!this.global.has(name) && !this.outer.has(name)) this.bound.add(name);
  }
}

/** Finds out which name belongs to which function, before any code is made. */
class Names {
  /** `from __future__ import annotations`: nobody works out what stands behind the colons. */
  readonly loose: boolean;
  readonly scopes = new Map<object, Scope>();
  private readonly uses: { name: string; scope: Scope }[] = [];

  constructor(body: readonly Stat[] | Expr) {
    const scope = new Scope('module');
    this.loose = Array.isArray(body) && (body as Stat[]).some((s) => s.k === 'from' && s.path === '__future__' && s.names !== '*' && s.names.some((n) => n.name === 'annotations'));
    this.scopes.set(this, scope);
    if (Array.isArray(body)) this.stats(body as Stat[], scope);
    else this.expr(body as Expr, scope);
    for (const { name, scope } of this.uses) {
      this.find(name, scope);
      if (scope.owner.kind === 'class' && scope.owner.bound.has(name)) this.find(name, scope.owner.parent!, scope.owner);
    }
    for (const s of this.scopes.values()) {
      for (const [name, at] of s.outer) if (!this.find(name, s.parent!, s)) fail(at, `Dıştaki fonksiyonda "${name}" adında bir değişken yok. Programın genel değişkeni için "global" yaz.`, `The function around it has no variable called "${name}". For a variable of the whole program write "global".`);
    }
  }

  /** The scope a name belongs to. Undefined: it is a global name. */
  find(name: string, from: Scope, home = from.owner): Scope | undefined {
    for (let s: Scope | undefined = from; s; s = s.parent) {
      if (s.global.has(name)) return undefined;
      if (!s.bound.has(name) || (s.kind === 'class' && s !== home)) continue;
      if (s.kind === 'module') return undefined;
      if (s.owner !== home) {
        s.shared.add(name);
        for (let u = home; u !== s.owner; u = u.parent!.owner) u.free.add(name);
      }
      return s;
    }
    return undefined;
  }

  private use(name: string, scope: Scope): void {
    this.uses.push({ name, scope });
  }

  private stats(list: readonly Stat[], scope: Scope): void {
    // Declarations count for the whole function, wherever they stand.
    for (const s of list) this.stat(s, scope);
  }

  private stat(s: Stat, scope: Scope): void {
    const expr = (e: Expr | undefined) => e && this.expr(e, scope);
    switch (s.k) {
      case 'expr': return expr(s.value);
      case 'assign': return (expr(s.value), s.targets.forEach((t) => this.target(t, scope)), s.hint && this.hint(s.hint, scope));
      case 'change': return (expr(s.value), expr(s.target), this.target(s.target, scope));
      case 'hint': return (s.target.k === 'name' && scope.bind(s.target.name), this.hint(s.hint, scope));
      case 'if': return (expr(s.test), this.stats(s.yes, scope), this.stats(s.no, scope));
      case 'while': return (expr(s.test), this.stats(s.body, scope), this.stats(s.otherwise, scope));
      case 'for': return (expr(s.from), this.target(s.target, scope), this.stats(s.body, scope), this.stats(s.otherwise, scope));
      case 'try':
        this.stats(s.body, scope);
        for (const c of s.catches) {
          expr(c.type);
          if (c.name) (scope.bind(c.name), this.use(c.name, scope));
          this.stats(c.body, scope);
        }
        this.stats(s.otherwise, scope);
        return this.stats(s.last, scope);
      case 'with':
        for (const i of s.items) (expr(i.value), i.target && this.target(i.target, scope));
        return this.stats(s.body, scope);
      case 'def': {
        s.marks.forEach(expr);
        if (!this.loose) hintsOf(s).forEach((h) => expr(h.value));
        scope.bind(s.name);
        this.use(s.name, scope);
        const inner = this.function(s, s.params, scope);
        return this.stats(s.body, inner);
      }
      case 'class': {
        s.marks.forEach(expr);
        s.bases.forEach((b) => expr(b.value));
        scope.bind(s.name);
        this.use(s.name, scope);
        const inner = new Scope('class', scope);
        this.scopes.set(s, inner);
        return this.stats(s.body, inner);
      }
      case 'return': return expr(s.value);
      case 'raise': return (expr(s.value), expr(s.from));
      case 'assert': return (expr(s.test), expr(s.words));
      case 'global':
        for (const n of s.names) {
          if (scope.kind !== 'module') (scope.global.add(n.name), scope.bound.delete(n.name));
        }
        return;
      case 'nonlocal':
        for (const n of s.names) {
          if (scope.kind !== 'function') fail(n.at, '"nonlocal" yalnızca bir fonksiyonun içindeki fonksiyonda durur.', '"nonlocal" can only stand in a function inside of a function.');
          scope.outer.set(n.name, n.at);
          scope.bound.delete(n.name);
          this.use(n.name, scope);
        }
        return;
      case 'del': return s.targets.forEach((t) => (expr(t), this.target(t, scope)));
      case 'import': return s.names.forEach((n) => this.name(n.as ?? n.path.split('.')[0]!, scope));
      case 'from': return s.names === '*' ? undefined : s.names.forEach((n) => this.name(n.as ?? n.name, scope));
    }
  }

  /** What is said about a variable is only worked out outside of functions. */
  private hint(e: Expr, scope: Scope): void {
    if (!era.three || scope.kind === 'function') return;
    if (!this.loose) this.expr(e, scope);
    this.name('__annotations__', scope);
  }

  private name(name: string, scope: Scope): void {
    scope.bind(name);
    this.use(name, scope);
  }

  private function(node: object, params: Params, scope: Scope): Scope {
    for (const p of params.names) if (p.init) this.expr(p.init, scope);
    const inner = new Scope('function', scope);
    this.scopes.set(node, inner);
    for (const n of [...params.names.map((p) => p.name), params.star, params.stars]) if (n) inner.bound.add(n);
    return inner;
  }

  private target(e: Expr, scope: Scope): void {
    if (e.k === 'name') this.name(e.name, scope);
    else if (e.k === 'tuple' || e.k === 'list') e.items.forEach((i) => this.target(i, scope));
    else if (e.k === 'star') this.target(e.value, scope);
    else this.expr(e, scope);
  }

  private expr(e: Expr, scope: Scope): void {
    const go = (x: Expr | undefined) => x && this.expr(x, scope);
    switch (e.k) {
      case 'const': return;
      case 'name': return this.use(e.name, scope);
      case 'fstring': return this.parts(e.parts, scope);
      case 'list': case 'tuple': case 'set': case 'and': case 'or': return e.items.forEach(go);
      case 'dict': return e.pairs.forEach((p) => (go(p.key), go(p.value)));
      case 'unary': case 'star': case 'await': return go(e.value);
      case 'yield': case 'yieldfrom':
        scope.owner.yields = true;
        return go(e.value);
      case 'binary': return (go(e.a), go(e.b));
      case 'compare': return (go(e.first), e.rest.forEach((r) => go(r.value)));
      case 'if': return (go(e.test), go(e.yes), go(e.no));
      case 'call': return (go(e.fn), e.args.forEach((a) => go(a.value)));
      case 'attr': return go(e.of);
      case 'index': return (go(e.of), go(e.key));
      case 'slice': return (go(e.start), go(e.stop), go(e.step));
      case 'lambda': return this.expr(e.body, this.function(e, e.params, scope));
      case 'named': {
        let s = scope;
        while (s.kind === 'comp') s = s.parent!;
        go(e.value);
        s.bind(e.name);
        return this.use(e.name, scope);
      }
      case 'comp': {
        // The first list is worked out before the names of the loop exist.
        go(e.loops[0]!.from);
        const inner = new Scope(e.kind === 'generator' ? 'function' : 'comp', scope);
        if (e.kind === 'generator') (inner.bound.add('.0'), (inner.yields = true));
        this.scopes.set(e, inner);
        for (const l of e.loops) this.target(l.target, inner);
        e.loops.forEach((l, i) => {
          if (i) this.expr(l.from, inner);
          l.tests.forEach((t) => this.expr(t, inner));
        });
        if (e.key) this.expr(e.key, inner);
        return this.expr(e.value, inner);
      }
    }
  }

  private parts(parts: FPart[], scope: Scope): void {
    for (const p of parts) if (typeof p !== 'string') (this.expr(p.value, scope), p.form && this.parts(p.form, scope));
  }
}

/** Something around the current line that has to be tidied up when the program jumps out of it. */
interface Block {
  k: 'loop' | 'watch' | 'finally' | 'with';
  /** loop: where `continue` goes, and jumps that wait for the end. */
  start?: number;
  breaks?: number[];
  /** loop: an iterator lies on the stack. */
  iterator?: boolean;
  last?: Stat[];
  async?: boolean;
  /** Where the watched stretch began. Undefined while it is not watched. */
  open?: number | undefined;
  spans: { from: number; to: number }[];
}

/** Makes the code of one function, class or file. */
class Unit {
  private readonly names: Names;
  private readonly file: string;
  private readonly lines: Set<number>;
  private scope: Scope;
  private readonly ops: number[] = [];
  private readonly spots: Spot[] = [];
  private readonly consts: Value[] = [];
  private readonly known = new Map<string, number>();
  private readonly attrs: string[] = [];
  private readonly globals: string[] = [];
  private readonly locals: string[] = [];
  private readonly places = new Map<Scope, Map<string, number>>();
  private readonly frees = new Map<string, number>();
  private readonly tries: Try[] = [];
  private readonly handlers: Code['handlers'] = [];
  private blocks: Block[] = [];
  /** Values that lie on the stack between two statements: iterators of loops and `__exit__` of with. */
  private level = 0;
  /** Place of the exception that is being handled. */
  private handling: number | undefined;
  private at: Spot = { line: 1, col: 1, length: 1 };
  private readonly show: boolean;
  /** What a yield gives goes to an `async for`. Only Python 3 has that. */
  private hands = false;

  constructor(names: Names, scope: Scope, file: string, lines: Set<number>, show = false) {
    this.names = names;
    this.scope = scope;
    this.file = file;
    this.lines = lines;
    this.show = show;
  }

  // ---- making code

  private emit(op: Instruction, arg = 0): number {
    this.ops.push(Op[op], arg);
    this.spots.push(this.at);
    return this.ops.length - 1;
  }
  private get here(): number {
    return this.ops.length;
  }
  /** Lets jumps end here. */
  private land(...jumps: number[]): void {
    for (const j of jumps) this.ops[j] = this.here;
  }
  private constant(v: Value): number {
    const key = typeof v === 'string' ? `s${v}` : typeof v === 'number' || typeof v === 'bigint' ? `n${v}` : typeof v === 'boolean' || v === null ? String(v) : v instanceof Float ? `f${Object.is(v.v, -0) ? '-0' : v.v}` : undefined;
    const there = key === undefined ? undefined : this.known.get(key);
    if (there !== undefined) return there;
    const i = this.consts.push(v) - 1;
    if (key !== undefined) this.known.set(key, i);
    return i;
  }
  private word(name: string): number {
    const i = this.attrs.indexOf(name);
    return i >= 0 ? i : this.attrs.push(name) - 1;
  }
  private globalAt(name: string): number {
    const i = this.globals.indexOf(name);
    return i >= 0 ? i : this.globals.push(name) - 1;
  }
  private slot(name: string): number {
    return this.locals.push(name) - 1;
  }
  private slotOf(scope: Scope, name: string): number {
    let map = this.places.get(scope);
    if (!map) this.places.set(scope, (map = new Map()));
    let i = map.get(name);
    if (i === undefined) map.set(name, (i = this.slot(name)));
    return i;
  }

  private load(name: string): void {
    const { owner } = this.scope;
    const s = this.names.find(name, this.scope);
    if (s?.kind === 'class') {
      this.emit('NLOAD', this.word(name));
      this.outer(name, this.names.find(name, owner.parent!, owner));
    } else this.outer(name, s);
  }
  private outer(name: string, s: Scope | undefined): void {
    if (!s) this.emit('GLOAD', this.globalAt(name));
    else if (s.owner !== this.scope.owner) this.emit('CLOAD', this.frees.get(name)!);
    else this.emit(s.shared.has(name) ? 'CLOAD' : 'LOAD', this.slotOf(s, name));
  }
  private put(name: string, what: 'STORE' | 'DEL'): void {
    const s = this.names.find(name, this.scope);
    if (!s) this.emit(`G${what}`, this.globalAt(name));
    else if (s.kind === 'class') this.emit(`N${what}`, this.word(name));
    else if (s.owner !== this.scope.owner) this.emit(`C${what}`, this.frees.get(name)!);
    else this.emit(s.shared.has(name) ? `C${what}` : what, this.slotOf(s, name));
  }

  /** Puts everything together. */
  private done(name: string, kind: Code['kind'], params: Params = { names: [], positional: 0 }, doc?: string): Code {
    const { scope } = this;
    const own = this.places.get(scope) ?? new Map<string, number>();
    const place = (n: string | undefined) => (n === undefined ? -1 : own.get(n)!);
    return {
      name,
      file: this.file,
      kind,
      ops: Int32Array.from(this.ops),
      spots: this.spots,
      consts: this.consts,
      names: this.attrs,
      globals: this.globals,
      params: params.names.map((p) => p.name),
      positional: params.positional,
      defaults: params.names.slice(0, params.positional).filter((p) => p.init).length,
      named: params.names.slice(params.positional).filter((p) => p.init).map((p) => p.name),
      star: place(params.star),
      stars: place(params.stars),
      slots: this.locals.length,
      locals: this.locals,
      boxed: scope.kind === 'function' ? [...scope.shared].map((n) => own.get(n)!) : [],
      free: Math.min(...this.frees.values(), this.locals.length),
      closure: [],
      tries: this.tries,
      handlers: this.handlers,
      ...(doc !== undefined && { doc }),
      lines: this.lines,
    };
  }

  /** Places for parameters, variables and what comes from outside. */
  private begin(params?: Params): void {
    const { scope } = this;
    for (const p of params?.names ?? []) this.slotOf(scope, p.name);
    if (params?.star) this.slotOf(scope, params.star);
    if (params?.stars) this.slotOf(scope, params.stars);
    if (scope.kind === 'function') for (const n of scope.bound) this.slotOf(scope, n);
    for (const n of scope.free) this.frees.set(n, this.slot(n));
  }

  main(body: readonly Stat[], name: string): Code {
    this.begin();
    this.hints();
    this.stats(body);
    this.emit('CONST', this.constant(null));
    this.emit('RET');
    return this.done(name, 'module', undefined, docOf(body));
  }
  /** A place for what is said about variables. */
  private hints(): void {
    if (!this.scope.bound.has('__annotations__')) return;
    this.emit('DICT');
    this.put('__annotations__', 'STORE');
  }
  private hint(e: Expr, target: Expr): void {
    if (!era.three || this.scope.kind === 'function' || target.k !== 'name') return;
    if (this.names.loose) this.emit('CONST', this.constant(e.k === 'name' ? e.name : 'object'));
    else this.expr(e);
    this.load('__annotations__');
    this.emit('CONST', this.constant(target.name));
    this.emit('SETINDEX');
  }
  value(e: Expr, name: string): Code {
    this.begin();
    this.expr(e);
    this.emit('RET');
    return this.done(name, 'module');
  }

  /** Code of a function inside, and the instructions that make the function. */
  private function(node: object, name: string, params: Params, async: boolean, body: (u: Unit) => void, doc?: string): void {
    const scope = this.names.scopes.get(node)!;
    const unit = new Unit(this.names, scope, this.file, this.lines);
    unit.at = this.at;
    unit.begin(params);
    unit.hands = async && era.three;
    body(unit);
    const code = unit.done(name, async ? 'coroutine' : scope.yields ? 'generator' : 'function', params, doc);
    for (const p of params.names) if (p.init) this.expr(p.init);
    this.emit('MAKE', this.consts.push(this.closed(code, scope)) - 1);
  }
  /** Says where the variables from outside stand in this function. */
  private closed(code: Code, inner: Scope): Code {
    return { ...code, closure: [...inner.free].map((n) => {
      const s = this.names.find(n, inner.parent!, inner)!;
      return s.owner === this.scope.owner ? this.slotOf(s, n) : this.frees.get(n)!;
    }) };
  }

  // ---- statements

  private stats(list: readonly Stat[]): void {
    for (const s of list) this.stat(s);
  }

  private stat(s: Stat): void {
    this.at = s.at;
    // A text on its own is a note, and a number on its own does nothing.
    if ((s.k === 'expr' && s.value.k === 'const' && !this.show) || s.k === 'global' || s.k === 'nonlocal' || (s.k === 'hint' && (!era.three || this.scope.kind === 'function'))) return;
    if (s.k !== 'while') this.line(s.at.line);
    switch (s.k) {
      case 'expr':
        this.expr(s.value);
        this.emit(this.show ? 'SHOW' : 'POP', era.three && s.value.k === 'call' ? 1 : 0);
        return;
      case 'assign':
        this.expr(s.value);
        s.targets.forEach((t, i) => {
          if (i < s.targets.length - 1) this.emit('DUP');
          this.store(t);
        });
        if (s.hint) this.hint(s.hint, s.targets[0]!);
        return;
      case 'hint': return this.hint(s.hint, s.target);
      case 'change': return this.change(s);
      case 'if': {
        const no = this.unless(s.test);
        this.stats(s.yes);
        if (!s.no.length) return this.land(...no);
        const end = this.emit('JMP');
        this.land(...no);
        this.stats(s.no);
        return this.land(end);
      }
      case 'while': return this.while(s);
      case 'for': return this.for(s);
      case 'try': return this.try(s);
      case 'with': return this.with(s, 0);
      case 'def': {
        s.marks.forEach((m) => this.expr(m));
        const hints = this.names.loose ? [] : hintsOf(s);
        for (const h of hints) (this.emit('CONST', this.constant(h.name)), this.expr(h.value));
        if (hints.length) this.emit('DICT', hints.length);
        this.function(s, s.name, s.params, s.async, (u) => {
          u.stats(s.body);
          u.emit('CONST', u.constant(null));
          u.emit('RET');
        }, docOf(s.body));
        if (hints.length) {
          this.emit('DUP');
          this.emit('ROT3');
          this.emit('SETATTR', this.word('__annotations__'));
        }
        s.marks.forEach(() => this.emit('CALL', 1));
        return this.put(s.name, 'STORE');
      }
      case 'class': return this.class(s);
      case 'return': return this.return(s.value);
      case 'raise':
        if (!s.value && this.handling !== undefined) {
          this.emit('LOAD', this.handling);
          this.emit('RERAISE');
          return;
        }
        if (s.value) this.expr(s.value);
        if (s.from) this.expr(s.from);
        this.at = s.at;
        this.emit('RAISE', s.from ? 2 : s.value ? 1 : 0);
        return;
      case 'assert': {
        const yes = this.when(s.test);
        this.emit('GLOAD', this.globalAt('AssertionError'));
        if (s.words) {
          this.expr(s.words);
          this.emit('CALL', 1);
        }
        this.emit('RAISE', 1);
        return this.land(...yes);
      }
      case 'del':
        for (const t of s.targets) this.remove(t);
        return;
      case 'break': case 'continue': return this.jump(s.k);
      case 'import':
        for (const n of s.names) {
          this.at = n.at;
          this.emit('IMPORT', this.word(n.path));
          const [first, ...rest] = n.path.split('.');
          // `import a.b` gives a, `import a.b as c` gives b.
          if (n.as) for (const r of rest) this.emit('ATTR', this.word(r));
          this.put(n.as ?? first!, 'STORE');
        }
        return;
      case 'from': {
        this.emit('IMPORT', this.word(`${s.path}|`));
        if (s.names === '*') return void this.emit('STAR');
        for (const n of s.names) {
          this.at = n.at;
          this.emit('FROM', this.word(n.name));
          this.put(n.as ?? n.name, 'STORE');
        }
        this.emit('POP');
      }
    }
  }

  private line(n: number): void {
    this.lines.add(n);
    this.emit('LINE', n);
  }

  private store(t: Expr): void {
    const { at } = this;
    this.at = t.at;
    switch (t.k) {
      case 'name':
        this.put(t.name, 'STORE');
        break;
      case 'attr':
        this.expr(t.of);
        this.at = t.at;
        this.emit('SETATTR', this.word(t.name));
        break;
      case 'index':
        this.expr(t.of);
        this.expr(t.key);
        this.at = t.at;
        this.emit('SETINDEX');
        break;
      case 'tuple': case 'list': {
        const star = t.items.findIndex((i) => i.k === 'star');
        if (star < 0) this.emit('UNPACK', t.items.length);
        else this.emit('UNPACKX', star * 256 + t.items.length - 1 - star);
        for (const i of t.items) this.store(i.k === 'star' ? i.value : i);
      }
    }
    this.at = at;
  }

  private change(s: StatOf<'change'>): void {
    const t = s.target;
    const work = () => {
      this.expr(s.value);
      this.at = s.at;
      this.emit(BINARY[s.op]!, 1);
    };
    if (t.k === 'name') {
      this.load(t.name);
      work();
      this.put(t.name, 'STORE');
    } else if (t.k === 'attr') {
      this.expr(t.of);
      this.emit('DUP');
      this.at = t.at;
      this.emit('ATTR', this.word(t.name));
      work();
      this.emit('SWAP');
      this.at = t.at;
      this.emit('SETATTR', this.word(t.name));
    } else if (t.k === 'index') {
      this.expr(t.of);
      this.expr(t.key);
      this.emit('DUP2');
      this.at = t.at;
      this.emit('INDEX');
      work();
      this.emit('ROT3');
      this.at = t.at;
      this.emit('SETINDEX');
    }
  }

  private remove(t: Expr): void {
    this.at = t.at;
    if (t.k === 'name') this.put(t.name, 'DEL');
    else if (t.k === 'attr') {
      this.expr(t.of);
      this.at = t.at;
      this.emit('DELATTR', this.word(t.name));
    } else if (t.k === 'index') {
      this.expr(t.of);
      this.expr(t.key);
      this.at = t.at;
      this.emit('DELINDEX');
    } else if (t.k === 'tuple' || t.k === 'list') t.items.forEach((i) => this.remove(i));
  }

  private while(s: StatOf<'while'>): void {
    const start = this.here;
    this.line(s.at.line);
    const no = this.unless(s.test);
    const block: Block = { k: 'loop', start, breaks: [], spans: [] };
    this.blocks.push(block);
    this.stats(s.body);
    this.blocks.pop();
    this.at = s.at;
    this.emit('JMP', start);
    this.land(...no);
    this.stats(s.otherwise);
    this.land(...block.breaks!);
  }

  private for(s: StatOf<'for'>): void {
    this.expr(s.from);
    this.at = s.from.at;
    this.emit(s.async ? 'AWAIT' : 'ITER', 1);
    this.level++;
    // The first time the line was already shown before the list was worked out.
    this.at = s.at;
    const first = this.emit('JMP');
    const start = this.here;
    this.line(s.at.line);
    this.land(first);
    this.at = s.from.at;
    const ends = this.next(s.async);
    const block: Block = { k: 'loop', start, breaks: [], iterator: true, spans: [] };
    this.blocks.push(block);
    this.store(s.target);
    this.stats(s.body);
    this.blocks.pop();
    this.at = s.at;
    this.emit('JMP', start);
    this.land(...ends);
    this.level--;
    this.stats(s.otherwise);
    this.land(...block.breaks!);
  }

  /** Takes the next value from the iterator on the stack. Gives the jumps for when there is none. */
  private next(async: boolean): number[] {
    if (!async) return [this.emit('NEXT'), this.emit('ENDFOR')];
    const from = this.here;
    this.emit('DUP');
    this.emit('AWAIT', 2);
    this.wait();
    const to = this.here;
    const over = this.emit('JMP');
    this.tries.push({ from, to, catch: this.here, depth: this.level });
    const end = this.emit('ANNEXT');
    this.land(over);
    return [end];
  }

  private jump(k: 'break' | 'continue'): void {
    const i = this.blocks.findLastIndex((b) => b.k === 'loop');
    const loop = this.blocks[i]!;
    this.leave(i + 1, () => {
      if (k === 'continue') this.emit('JMP', loop.start!);
      else {
        if (loop.iterator) this.emit('POP');
        loop.breaks!.push(this.emit('JMP'));
      }
    });
  }

  private return(value: Expr | undefined): void {
    if (value) this.expr(value);
    else this.emit('CONST', this.constant(null));
    if (!this.blocks.some((b) => b.k === 'finally' || b.k === 'with')) return void this.emit('RET');
    const kept = this.slot('');
    this.emit('STORE', kept);
    this.leave(0, () => {
      this.emit('LOAD', kept);
      this.emit('RET');
    });
  }

  /** Tidies up the blocks from the innermost one down to number `to`, then goes away. */
  private leave(to: number, go: () => void): void {
    const { blocks, level } = this;
    const paused: Block[] = [];
    for (let i = blocks.length - 1; i >= to; i--) {
      const b = blocks[i]!;
      if (b.open !== undefined) {
        this.pause(b);
        paused.push(b);
      }
      this.blocks = blocks.slice(0, i);
      if (b.k === 'loop' && b.iterator) {
        this.emit('POP');
        this.level--;
      } else if (b.k === 'finally') this.stats(b.last!);
      else if (b.k === 'with') this.exit(b.async!);
    }
    go();
    this.blocks = blocks;
    this.level = level;
    for (const b of paused) b.open = this.here;
  }

  private pause(b: Block): void {
    if (b.open !== undefined && this.here > b.open) b.spans.push({ from: b.open, to: this.here });
    b.open = undefined;
  }
  /** The exceptions of a block arrive here. */
  private catch(b: Block): void {
    for (const s of b.spans) this.tries.push({ ...s, catch: this.here, depth: this.level });
  }

  private try(s: StatOf<'try'>): void {
    const last: Block | undefined = s.last.length ? { k: 'finally', last: s.last, open: this.here, spans: [] } : undefined;
    if (last) this.blocks.push(last);
    if (s.catches.length) this.catches(s);
    else this.stats(s.body);
    if (!last) return;
    this.blocks.pop();
    this.pause(last);
    this.stats(s.last);
    const over = this.emit('JMP');
    this.catch(last);
    const exc = this.slot('');
    this.emit('STORE', exc);
    const from = this.here;
    this.stats(s.last);
    this.handlers.push({ from, to: this.here, slot: exc });
    this.at = s.at;
    this.emit('LOAD', exc);
    this.emit('RERAISE');
    this.land(over);
  }

  private catches(s: StatOf<'try'>): void {
    const watch: Block = { k: 'watch', open: this.here, spans: [] };
    this.blocks.push(watch);
    this.stats(s.body);
    this.blocks.pop();
    this.pause(watch);
    this.stats(s.otherwise);
    const ends = [this.emit('JMP')];
    this.catch(watch);
    const exc = this.slot('');
    const { handling } = this;
    this.emit('STORE', exc);
    let open = true;
    const from = this.here;
    for (const c of s.catches) {
      this.at = c.at;
      let no: number | undefined;
      if (c.type) {
        this.line(c.at.line);
        this.emit('LOAD', exc);
        this.expr(c.type);
        this.emit('MATCH');
        no = this.emit('JZ');
      } else open = false;
      if (c.name) {
        this.emit('LOAD', exc);
        this.put(c.name, 'STORE');
      }
      this.handling = exc;
      this.stats(c.body);
      this.handling = handling;
      if (c.name) {
        this.emit('CONST', this.constant(null));
        this.put(c.name, 'STORE');
        this.put(c.name, 'DEL');
      }
      ends.push(this.emit('JMP'));
      if (no !== undefined) this.land(no);
    }
    this.handlers.push({ from, to: this.here, slot: exc });
    if (open) {
      this.emit('LOAD', exc);
      this.emit('RERAISE');
    }
    this.land(...ends);
  }

  private with(s: StatOf<'with'>, i: number): void {
    const item = s.items[i];
    if (!item) return this.stats(s.body);
    this.expr(item.value);
    this.at = item.value.at;
    this.emit('WITH', s.async ? 1 : 0);
    if (s.async) this.wait();
    this.level++;
    const block: Block = { k: 'with', async: s.async, open: this.here, spans: [] };
    this.blocks.push(block);
    if (item.target) this.store(item.target);
    else this.emit('POP');
    this.with(s, i + 1);
    this.blocks.pop();
    this.pause(block);
    this.at = s.at;
    this.exit(s.async);
    this.level++;
    const over = this.emit('JMP');
    this.catch(block);
    const exc = this.slot('');
    this.emit('STORE', exc);
    this.emit('LOAD', exc);
    this.emit('TYPEOF');
    this.emit('LOAD', exc);
    this.emit('CONST', this.constant(null));
    this.emit('CALL', 3);
    if (s.async) this.wait(true);
    const quiet = this.emit('JNZ');
    this.emit('LOAD', exc);
    this.emit('RERAISE');
    this.level--;
    this.land(over, quiet);
  }

  /** Calls `__exit__`, which lies on the stack, when all went well. */
  private exit(async: boolean): void {
    for (let n = 0; n < 3; n++) this.emit('CONST', this.constant(null));
    this.emit('CALL', 3);
    if (async) this.wait(true);
    this.emit('POP');
    this.level--;
  }

  /** Waits for what lies on the stack, which then is the result. */
  private wait(raw = false): void {
    if (raw) this.emit('AWAIT', 0);
    this.emit('CONST', this.constant(null));
    const back = this.here;
    this.emit('SEND');
    this.emit('ENDSEND', back);
  }

  private class(s: StatOf<'class'>): void {
    s.marks.forEach((m) => this.expr(m));
    const scope = this.names.scopes.get(s)!;
    const unit = new Unit(this.names, scope, this.file, this.lines);
    unit.at = s.at;
    unit.begin();
    unit.hints();
    unit.stats(s.body);
    unit.emit('CONST', unit.constant(null));
    unit.emit('RET');
    this.emit('MAKE', this.consts.push(this.closed(unit.done(s.name, 'class', undefined, docOf(s.body)), scope)) - 1);
    const named = s.bases.filter((b) => b.name && era.three);
    for (const b of s.bases) {
      if (named.includes(b)) continue;
      if (b.name || b.star) fail(b.value.at, era.three ? 'Coff burada yıldız (*) bilmez, sınıfların adlarını yaz.' : 'MicroPython burada yalnızca sınıf adları kabul eder.', era.three ? 'Coff knows no star (*) here. Write the names of the classes.' : 'MicroPython takes only names of classes here.');
      this.expr(b.value);
    }
    for (const b of named) (this.emit('CONST', this.constant(b.name!)), this.expr(b.value));
    if (named.length) this.emit('DICT', named.length);
    this.at = s.at;
    // More than that number: a dict with `metaclass=...` and others lies on top.
    this.emit('CLASS', s.bases.length - named.length + (named.length ? 65536 : 0));
    s.marks.forEach(() => this.emit('CALL', 1));
    this.put(s.name, 'STORE');
  }

  // ---- conditions

  /** Jumps that are taken when the condition is false. */
  private unless(e: Expr): number[] {
    if (e.k === 'const' && (e.value === true || e.value === 1)) return [];
    if (e.k === 'unary' && e.op === 'not') return this.when(e.value);
    if (e.k === 'and') return e.items.flatMap((i) => this.unless(i));
    if (e.k === 'or') {
      const yes = e.items.slice(0, -1).flatMap((i) => this.when(i));
      const no = this.unless(e.items.at(-1)!);
      this.land(...yes);
      return no;
    }
    this.expr(e);
    return [this.emit('JZ')];
  }
  /** Jumps that are taken when it is true. */
  private when(e: Expr): number[] {
    if (e.k === 'unary' && e.op === 'not') return this.unless(e.value);
    if (e.k === 'or') return e.items.flatMap((i) => this.when(i));
    if (e.k === 'and') {
      const no = e.items.slice(0, -1).flatMap((i) => this.unless(i));
      const yes = this.when(e.items.at(-1)!);
      this.land(...no);
      return yes;
    }
    this.expr(e);
    return [this.emit('JNZ')];
  }

  // ---- values

  private expr(e: Expr): void {
    const { at } = this;
    this.at = e.at;
    this.work(e);
    this.at = at;
  }

  private work(e: Expr): void {
    switch (e.k) {
      case 'const': return void this.emit('CONST', this.constant(e.value));
      case 'name': return this.load(e.name);
      case 'fstring': return this.fstring(e.parts);
      case 'list': case 'set': case 'tuple': {
        if (!e.items.some((i) => i.k === 'star')) {
          e.items.forEach((i) => this.expr(i));
          return void this.emit(e.k === 'list' ? 'LIST' : e.k === 'set' ? 'SET' : 'TUPLE', e.items.length);
        }
        this.emit(e.k === 'set' ? 'SET' : 'LIST');
        for (const i of e.items) {
          this.expr(i.k === 'star' ? i.value : i);
          this.at = i.at;
          this.emit(i.k === 'star' ? 'EXTEND' : e.k === 'set' ? 'ADDSET' : 'ADDITEM');
        }
        if (e.k === 'tuple') this.emit('ASTUPLE');
        return;
      }
      case 'dict':
        if (e.pairs.every((p) => p.key)) {
          for (const p of e.pairs) (this.expr(p.key!), this.expr(p.value));
          return void this.emit('DICT', e.pairs.length);
        }
        this.emit('DICT');
        for (const p of e.pairs) {
          if (p.key) this.expr(p.key);
          this.expr(p.value);
          this.emit(p.key ? 'ADDPAIR' : 'MERGE');
        }
        return;
      case 'unary': {
        const v = e.value;
        if (e.op === '-' && v.k === 'const' && (typeof v.value === 'number' || typeof v.value === 'bigint' || v.value instanceof Float)) {
          return void this.emit('CONST', this.constant(v.value instanceof Float ? new Float(-v.value.v) : typeof v.value === 'bigint' ? -v.value : 0 - v.value));
        }
        this.expr(v);
        return void this.emit(e.op === '-' ? 'NEG' : e.op === '+' ? 'POS' : e.op === '~' ? 'INV' : 'NOT');
      }
      case 'binary':
        this.expr(e.a);
        this.expr(e.b);
        return void this.emit(BINARY[e.op]!);
      case 'compare': return this.compare(e);
      case 'and': case 'or': {
        const ends = e.items.slice(0, -1).map((i) => {
          this.expr(i);
          return this.emit(e.k === 'and' ? 'JZK' : 'JNZK');
        });
        this.expr(e.items.at(-1)!);
        return this.land(...ends);
      }
      case 'if': {
        const no = this.unless(e.test);
        this.expr(e.yes);
        const end = this.emit('JMP');
        this.land(...no);
        this.expr(e.no);
        return this.land(end);
      }
      case 'call': return this.call(e);
      case 'attr':
        this.expr(e.of);
        return void this.emit('ATTR', this.word(e.name));
      case 'index':
        this.expr(e.of);
        this.expr(e.key);
        return void this.emit('INDEX');
      case 'slice':
        for (const x of [e.start, e.stop, e.step]) {
          if (x) this.expr(x);
          else this.emit('CONST', this.constant(null));
        }
        return void this.emit('SLICE');
      case 'lambda':
        return this.function(e, '<lambda>', e.params, false, (u) => {
          u.expr(e.body);
          u.emit('RET');
        });
      case 'comp': return this.comp(e);
      case 'star': return fail(e.at, 'Yıldız (*) burada duramaz.', 'The star (*) cannot stand here.');
      case 'yield':
        if (e.value) this.expr(e.value);
        else this.emit('CONST', this.constant(null));
        return void this.emit('YIELD', this.hands ? 1 : 0);
      case 'yieldfrom':
        this.expr(e.value);
        this.emit('ITER');
        return this.wait();
      case 'await':
        this.expr(e.value);
        return this.wait(true);
      case 'named':
        this.expr(e.value);
        this.emit('DUP');
        return this.put(e.name, 'STORE');
    }
  }

  private fstring(parts: FPart[]): void {
    for (const p of parts) {
      if (typeof p === 'string') this.emit('CONST', this.constant(p));
      else {
        this.expr(p.value);
        if (p.form?.some((f) => typeof f !== 'string')) this.fstring(p.form);
        else this.emit('CONST', this.constant(p.form?.join('') ?? ''));
        this.at = p.value.at;
        this.emit('FORMAT', p.show);
      }
    }
    this.emit('JOIN', parts.length);
  }

  private compare(e: ExprOf<'compare'>): void {
    this.expr(e.first);
    const outs: number[] = [];
    e.rest.forEach((r, i) => {
      this.expr(r.value);
      const more = i < e.rest.length - 1;
      if (more) {
        // The value in the middle is worked out once and used twice.
        this.emit('DUP');
        this.emit('ROT3');
      }
      this.at = r.at;
      this.emit(...COMPARE[r.op]!);
      if (more) outs.push(this.emit('JZK'));
    });
    if (!outs.length) return;
    const end = this.emit('JMP');
    this.land(...outs);
    this.emit('SWAP');
    this.emit('POP');
    this.land(end);
  }

  private call(e: ExprOf<'call'>): void {
    if (e.fn.k === 'name' && e.fn.name === 'super' && !e.args.length && this.scope.owner.kind === 'function') {
      const s = this.scope.owner;
      const [first] = this.places.get(s)?.keys() ?? [];
      if (first !== undefined) return void this.emit('SUPER', this.slotOf(s, first) + (s.shared.has(first) ? 65536 : 0));
    }
    this.expr(e.fn);
    const { at } = this;
    if (e.args.some((a) => a.star)) this.starCall(e.args);
    else {
      const names = e.args.flatMap((a) => (a.name ? [a.name] : []));
      e.args.forEach((a) => this.expr(a.value));
      this.at = at;
      if (names.length) this.emit('CALLK', this.consts.push({ count: e.args.length, names }) - 1);
      else this.emit('CALL', e.args.length);
    }
  }

  private starCall(args: Arg[]): void {
    const { at } = this;
    this.emit('LIST');
    for (const a of args) {
      if (a.name || a.star === '**') continue;
      this.expr(a.value);
      this.at = a.value.at;
      this.emit(a.star ? 'EXTEND' : 'ADDITEM');
      this.at = at;
    }
    const named = args.filter((a) => a.name || a.star === '**');
    if (named.length) this.emit('DICT');
    for (const a of named) {
      if (a.name) this.emit('CONST', this.constant(a.name));
      this.expr(a.value);
      if (a.name) this.emit('ADDPAIR');
      else this.emit('MERGE', 1);
    }
    this.emit('CALLX', named.length ? 1 : 0);
  }

  private comp(e: ExprOf<'comp'>): void {
    const inner = this.names.scopes.get(e)!;
    if (e.loops.some((l) => l.async)) fail(e.at, `${era.three ? 'Coff' : 'MicroPython'} parantez içinde "async for" bilmez.`, `${era.three ? 'Coff' : 'MicroPython'} does not know "async for" inside of brackets.`);
    if (e.kind === 'generator') {
      const params: Params = { names: [{ name: '.0', at: e.at }], positional: 1 };
      this.function(e, '<genexpr>', params, false, (u) => {
        u.emit('LOAD', 0);
        u.loops(e.loops, 0, 0, () => {
          u.expr(e.value);
          u.emit('YIELD');
          u.emit('POP');
        });
        u.emit('CONST', u.constant(null));
        u.emit('RET');
      });
      this.expr(e.loops[0]!.from);
      this.at = e.loops[0]!.from.at;
      this.emit('ITER');
      this.emit('CALL', 1);
      return;
    }
    this.emit(e.kind === 'list' ? 'LIST' : e.kind === 'set' ? 'SET' : 'DICT');
    this.expr(e.loops[0]!.from);
    this.at = e.loops[0]!.from.at;
    this.emit('ITER');
    const { scope } = this;
    this.scope = inner;
    for (const n of inner.shared) this.emit('BOX', this.slotOf(inner, n));
    this.loops(e.loops, 0, 0, (depth) => {
      if (e.key) this.expr(e.key);
      this.expr(e.value);
      this.emit(e.kind === 'list' ? 'ADDITEM' : e.kind === 'set' ? 'ADDSET' : 'ADDPAIR', depth);
    });
    this.scope = scope;
  }

  /** The iterator of the first loop is on the stack already. */
  private loops(loops: Loop[], i: number, depth: number, item: (depth: number) => void): void {
    const l = loops[i]!;
    if (i) {
      this.expr(l.from);
      this.emit('ITER');
    }
    const start = this.here;
    const ends = this.next(false);
    this.store(l.target);
    const skips = l.tests.flatMap((t) => this.unless(t));
    if (i + 1 < loops.length) this.loops(loops, i + 1, depth + 1, item);
    else item(depth + 1);
    for (const s of skips) this.ops[s] = start;
    this.emit('JMP', start);
    this.land(...ends);
  }
}

/** Turns a program into instructions. `show`: values on their own are printed, as at the prompt. */
export function compileProgram(body: readonly Stat[], file: string, show = false): Code {
  const names = new Names(body);
  return new Unit(names, names.scopes.get(names)!, file, new Set(), show).main(body, '<module>');
}

/** The same for a single value. */
export function compileValue(e: Expr, file: string): Code {
  const names = new Names(e);
  return new Unit(names, names.scopes.get(names)!, file, new Set()).value(e, '<module>');
}
