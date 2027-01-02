import { bare, type Body, type Node, type Use } from '../syntax.ts';
import type { Name, Sort, Span } from '../types.ts';
import { KEPT } from './reader.ts';
import { wordsOf, type Word, type Words } from './words.ts';

/** One place where a name gets something. In Python the first of them makes the name. */
interface Made extends Span {
  /** The program knows it from here on. */
  at: number;
  sort: Sort;
  type: string;
  /** It is made in a loop or in a decision, or it counts a loop. */
  loose?: true;
  lib?: true;
  takes?: readonly string[];
}

/** Where names live: the whole program, a function, or a class. */
interface Scope extends Span {
  kind: 'program' | 'function' | 'class';
  names: Map<string, Made[]>;
  /** Those that `global` takes from the program. */
  taken: Set<string>;
}

const COUNTS = new Set(['len', 'int', 'round', 'abs', 'ord', 'ticks_ms', 'ticks_us', 'ticks_diff', 'running_time', 'randint', 'randrange', 'read_u16', 'read_analog']);
const LISTS = new Set(['dict', 'set', 'bytes', 'bytearray', 'split']);

/** What a list holds: `Pin[]` is a list of pins. */
const inside = (type: string): string | undefined => (type.endsWith('[]') ? type.slice(0, -2) : type === 'str' ? 'str' : undefined);
const alike = (types: readonly string[]): string => {
  const [first, ...rest] = types;
  if (first === undefined || rest.every((t) => t === first)) return first ?? '';
  return types.every((t) => /^(?:int|float)$/.test(t)) ? 'float' : '';
};
const sortOf = (type: string): Sort => (type.endsWith('[]') ? 'list' : type === 'file' || /^\p{Lu}/u.test(type) ? 'object' : 'variable');

/** What a value is, as far as it can be seen: `int`, `float`, `str`, `bool`, the class of an object, or one of them with `[]` behind it. `known`: what a name holds. */
function typeOf(node: Node, known: (name: string) => string): string {
  const n = bare(node);
  const of = (k: Node): string => typeOf(k, known);
  switch (n.k) {
    case 'number':
      return /^-?0[xbo]/i.test(n.word!) ? 'int' : /[.e]/i.test(n.word!) ? 'float' : 'int';
    case 'text':
    case 'texts':
    case 'filled':
    case 'long':
      return 'str';
    case 'name':
      return n.word === 'True' || n.word === 'False' ? 'bool' : known(n.word!);
    case 'chain':
      return 'bool';
    case 'before':
      return n.word === 'not' ? 'bool' : of(n.kids[0]!);
    case 'binary': {
      if (/^(?:==|!=|<|>|<=|>=|in|not in|is|is not)$/.test(n.word!)) return 'bool';
      const [a, b] = n.kids.map(of) as [string, string];
      if (n.word === '%' && a === 'str') return 'str';
      if (n.word === '*' && a.endsWith('[]')) return a;
      return n.word === '/' && a && b ? 'float' : alike([a, b]);
    }
    case 'choose':
      return alike([of(n.kids[1]!), of(n.kids[2]!)]);
    case 'tuple':
    case 'items':
      return `${alike(n.kids.map(of))}[]`;
    case 'dict':
      return `${alike(n.kids.map((k) => (k.k === 'pair' ? of(k.kids[1]!) : '')))}[]`;
    case 'gather':
      return `${n.word === '{:' ? '' : of(n.kids[0]!)}[]`;
    case 'bytes':
      return '[]';
    case 'item':
      return n.kids[1]?.k === 'slice' ? of(n.kids[0]!) : (inside(of(n.kids[0]!)) ?? '');
    case 'new':
      return n.kids[0]!.word!;
    case 'call': {
      const word = n.kids[0]!.word ?? '';
      if (/^(?:str|input|format|upper|lower|strip|join|replace|readline|read_text)$/.test(word)) return 'str';
      if (word === 'open') return 'file';
      if (/^(?:sorted|list|tuple|reversed)$/.test(word)) return `${(n.kids[1] && inside(of(n.kids[1]))) ?? ''}[]`;
      return COUNTS.has(word) ? 'int' : word === 'range' ? 'int[]' : word === 'float' ? 'float' : word === 'bool' ? 'bool' : LISTS.has(word) ? '[]' : '';
    }
  }
  return '';
}

/** What a Python program gives a name, where it knows it, and every place where a name stands. */
export function pythonNames(text: string, top: Body, { words }: Words): { names: Name[]; uses: Use[] } {
  const program: Scope = { kind: 'program', from: 0, to: text.length, names: new Map(), taken: new Set() };
  const scopes: Scope[] = [program];
  /** Functions that something else calls: a pin, or a button. */
  const called = new Set<string>();
  /** Those of them that are given the pin. */
  const heard = new Set<string>();
  /** What the functions of the program are given where they are called. */
  const calls = new Map<string, Node[][]>();
  const given: { scope: Scope; name: string; takes: readonly Made[] }[] = [];
  /** Names that stand here belong to a class or to a module, and nobody can use them alone. */
  const own: Span[] = [];

  const make = (scope: Scope, node: Node, made: Omit<Made, 'from' | 'to'>): void => {
    if (node.k !== 'name' || KEPT.has(node.word!)) return;
    if (scope.kind === 'class') return void own.push(node);
    const to = scope.taken.has(node.word!) ? program : scope;
    const list = to.names.get(node.word!);
    const one = { ...made, from: node.from, to: node.to };
    if (list) list.push(one);
    else to.names.set(node.word!, [one]);
  };
  const held = (scope: Scope) => (name: string): string => {
    const made = (scope.names.get(name) ?? program.names.get(name))?.[0];
    return made?.sort === 'list' ? `${made.type}[]` : made?.sort === 'variable' || made?.sort === 'object' ? made.type : '';
  };
  /** `type`: what is known about it when there is no value to look at. */
  const aim = (scope: Scope, target: Node, value: Node | undefined, at: number, loose: boolean, given = ''): void => {
    const t = bare(target);
    if (t.k === 'tuple' || t.k === 'items') {
      const several = value && bare(value);
      t.kids.forEach((kid, i) => aim(scope, kid, several?.k === 'tuple' && several.kids.length === t.kids.length ? several.kids[i] : undefined, at, loose));
    } else if (t.k === 'star') aim(scope, t.kids[0]!, undefined, at, loose);
    else if (t.k === 'name') {
      const type = value ? typeOf(value, held(scope)) : given;
      const sort = value && bare(value).k === 'new' ? 'object' : sortOf(type);
      make(scope, t, { at, sort, type: sort === 'list' ? type.slice(0, -2) : type, ...(loose && { loose }) });
    } else walk(t, scope, loose);
  };
  /** The names that go through a list: `for i, led in enumerate(leds)`. */
  const through = (scope: Scope, target: Node, list: Node, at: number): void => {
    const l = bare(list);
    const word = l.k === 'call' ? l.kids[0]!.word : undefined;
    const of = (k: Node | undefined): string => (k && inside(typeOf(k, held(scope)))) ?? '';
    const types = word === 'enumerate' ? ['int', of(l.kids[1])] : word === 'zip' ? l.kids.slice(1).map(of) : undefined;
    const t = bare(target);
    if (types && t.k === 'tuple' && t.kids.length === types.length) t.kids.forEach((kid, i) => aim(scope, kid, undefined, at, true, types[i]));
    else aim(scope, t, undefined, at, true, types ? '' : of(l));
  };
  const lines = (body: Body | undefined, scope: Scope, loose: boolean): void => body?.nodes.forEach((n) => walk(n, scope, loose));
  const enter = (node: Node, takes: readonly Node[], name?: string): Scope => {
    const scope: Scope = { kind: 'function', from: node.from, to: node.to, names: new Map(), taken: new Set() };
    scopes.push(scope);
    for (const p of takes) {
      const type = p.kids.find((k) => k.k === 'type');
      make(scope, p.kids[0]!, { at: p.kids[0]!.from, sort: sortOf(type?.word ?? ''), type: type?.word ?? '' });
    }
    if (name) given.push({ scope, name, takes: takes.flatMap((p) => scope.names.get(p.kids[0]!.word!) ?? []) });
    return scope;
  };

  const walk = (node: Node, scope: Scope, loose: boolean): void => {
    const { kids } = node;
    const each = (list: readonly Node[], to = scope): void => list.forEach((k) => walk(k, to, loose));
    switch (node.k) {
      case 'set':
        each(kids.slice(1));
        if (node.word !== '=') return walk(kids[0]!, scope, loose);
        if (kids[0]!.k === 'member' && /^when_|^on_/.test(kids[0]!.word!) && kids[1]!.k === 'name') called.add(kids[1]!.word!);
        return aim(scope, kids[0]!, kids[1], node.to, loose);
      case 'sets':
        walk(kids.at(-1)!, scope, loose);
        return kids.slice(0, -1).forEach((t) => aim(scope, t, kids.at(-1), node.to, loose));
      case 'told':
        if (kids[2]) walk(kids[2], scope, loose);
        if (kids[0]!.k !== 'name') return walk(kids[0]!, scope, loose);
        return make(scope, kids[0]!, { at: node.to, sort: kids[2] ? sortOf(typeOf(kids[2], held(scope))) : sortOf(kids[1]!.word!), type: kids[1]!.word!, ...(loose && { loose }) });
      case 'walrus':
        walk(kids[1]!, scope, loose);
        return make(scope, kids[0]!, { at: node.to, sort: 'variable', type: typeOf(kids[1]!, held(scope)), loose: true });
      case 'each':
        walk(kids[1]!, scope, loose);
        through(scope, kids[0]!, kids[1]!, kids[1]!.to);
        break;
      case 'call':
        if (kids[0]!.k === 'name') calls.set(kids[0]!.word!, [...(calls.get(kids[0]!.word!) ?? []), kids.slice(1)]);
        each(kids);
        break;
      case 'with':
      case 'except':
        if (kids[0]) walk(kids[0], scope, loose);
        if (kids[1]) aim(scope, kids[1], node.k === 'with' ? kids[0] : undefined, kids[1].to, true);
        break;
      case 'withs':
        for (const { kids: one } of kids) {
          walk(one[0]!, scope, loose);
          if (one[1]) aim(scope, one[1], one[0], one[1].to, true);
        }
        break;
      case 'global':
        if (scope.kind === 'function') for (const { kids: one } of kids) scope.taken.add(one[0]!.word!);
        return;
      case 'nonlocal':
        return;
      case 'import':
      case 'imports':
        own.push(node);
        for (const one of node.k === 'import' ? [node] : kids) {
          const [lib, as] = one.kids as [Node, Node?];
          const [first] = /^\w*/.exec(lib.word!)!;
          const name = as ?? { k: 'name', from: lib.from, to: lib.from + first.length, word: first, kids: [] };
          if (name.word) make(scope, name, { at: node.to, sort: 'object', type: lib.word!, ...(!as && { lib: true }) });
        }
        return;
      case 'from':
        own.push(node);
        for (const { kids: one } of kids.slice(1)) {
          const [name, as] = one as [Node, Node?];
          const sort: Sort = /^[A-Z][A-Z\d_]*$/.test(name.word!) && !/^(?:ADC|PWM|I2C|SPI|UART|RTC|WDT|DAC|LED|DHT\d*|PWMLED|RGBLED|MCP\d+|WLAN|SSD\d+\w*)$/.test(name.word!) ? 'constant' : /^\p{Lu}/u.test(name.word!) ? 'type' : 'function';
          // Nobody here knows what it takes.
          make(scope, as ?? name, { at: node.to, sort, type: '', ...(sort === 'function' && { takes: ['?'] }), ...(!as && { lib: true }) });
        }
        return;
      case 'include':
        own.push(node);
        return;
      case 'function': {
        const name = kids.find((k) => k.k === 'name')!;
        const takes = kids.slice(kids.indexOf(name) + 1);
        for (const k of kids) if (k.k === 'mark' || k.k === 'param') each(k.k === 'mark' ? k.kids : k.kids.slice(1));
        const must = takes.filter((p) => !p.word && !p.kids.slice(1).some((k) => k.k !== 'type'));
        make(scope, name, { at: name.to, sort: 'function', type: kids.find((k) => k.k === 'type')?.word ?? '', takes: must.map((p) => p.kids.find((k) => k.k === 'type')?.word ?? ''), ...(loose && { loose }) });
        return lines(node.body, enter(node, takes, name.word), false);
      }
      case 'lambda': {
        for (const p of kids.slice(1)) each(p.kids.slice(1));
        return walk(kids[0]!, enter(node, kids.slice(1)), loose);
      }
      case 'gather': {
        const own = enter(node, []);
        for (const k of kids) if (k.k === 'over') through(own, k.kids[0]!, k.kids[1]!, node.from);
        for (const k of kids) each(k.k === 'over' ? k.kids.slice(1) : k.k === 'when' || k.k === 'pair' ? k.kids : [k], own);
        return;
      }
      case 'class': {
        const name = kids.find((k) => k.k === 'name')!;
        each(kids.filter((k) => k !== name));
        make(scope, name, { at: name.to, sort: 'type', type: 'class', ...(loose && { loose }) });
        return lines(node.body, { kind: 'class', from: node.from, to: node.to, names: new Map(), taken: new Set() }, false);
      }
      case 'named':
        if (/^(?:handler|callback)$/.test(node.word!) && kids[0]!.k === 'name') {
          called.add(kids[0]!.word!);
          if (node.word === 'handler') heard.add(kids[0]!.word!);
        }
        each(kids);
        break;
      default:
        each(kids);
    }
    lines(node.body, scope, true);
    for (const arm of node.arms ?? []) walk(arm, scope, true);
  };
  lines(top, program, false);
  // What a function is given says what its names hold, when it is the same everywhere.
  for (const { scope, name, takes } of given) {
    for (const [i, made] of takes.entries()) {
      if (made.type || scope.names.get(text.slice(made.from, made.to))!.length > 1) continue;
      const type = heard.has(name) ? (i ? '' : 'Pin') : alike((calls.get(name) ?? []).map((all) => (all[i] && !/^(?:named|star)$/.test(all[i].k) ? typeOf(all[i], held(program)) : '')));
      made.sort = sortOf(type);
      made.type = made.sort === 'list' ? type.slice(0, -2) : type;
    }
  }

  const names: Name[] = [];
  const functions = scopes.slice(1);
  for (const scope of scopes) {
    for (const [name, all] of scope.names) {
      const first = all.reduce((a, b) => (b.from < a.from ? b : a));
      const { from, to, at, loose, lib } = first;
      // A type only counts when it is always the same.
      const [same, whole] = [all.every((m) => m.sort === first.sort), all.every((m) => m.type === first.type)];
      const isFixed = all.length === 1 && scope.kind === 'program' && first.sort === 'variable' && /^[A-Z][A-Z\d_]*$/.test(name);
      const sort: Sort = isFixed ? 'constant' : first.sort === 'function' && called.has(name) ? 'interrupt' : same ? first.sort : 'variable';
      // A function may stand above what it uses, as long as it is called later.
      const early = functions.filter((f) => f !== scope && f.from < at && f.from >= scope.from && f.to <= scope.to).map((f) => ({ from: f.from, to: Math.min(f.to, at) }));
      const { takes } = first;
      names.push({ name, from, to, sort, type: whole ? first.type : '', reach: { from: at, to: scope.to }, ...(takes && same && { takes }), ...(loose && { loose }), ...(lib && { lib }), ...(early.length && { early }) });
    }
  }
  names.sort((a, b) => a.from - b.from);

  const uses: Use[] = [];
  const spots = new Set(names.map((n) => n.from));
  const hidden = own.sort((a, b) => a.from - b.from);
  let next = 0;
  look(words, 0, (use) => {
    while (next < hidden.length && hidden[next]!.to <= use.from) next++;
    if (spots.has(use.from) || !(hidden[next] && hidden[next]!.from <= use.from)) uses.push(use);
  });
  return { names, uses };

  /** Every name that stands for itself: not one behind a dot, and not the `freq` of `freq=50`. */
  function look(words: readonly Word[], start: number, tell: (use: Use) => void): void {
    /** For each open bracket: does a value with a name of its own stand in it? */
    const open: boolean[] = [];
    for (const [i, w] of words.entries()) {
      const before = words[i - 1];
      if (w.kind === 'op') {
        if (w.text === '(') open.push(words[i - 2]?.text !== 'def');
        else if (w.text === '[' || w.text === '{') open.push(false);
        else if (w.text === ')' || w.text === ']' || w.text === '}') open.pop();
      } else if (w.kind === 'text') {
        for (const { from, to } of w.inner ?? []) if (from < to) look(wordsOf(text.slice(start + from, start + to)).words, start + from, tell);
      } else if (w.kind === 'name' && !KEPT.has(w.text) && before?.text !== '.' && !(open.at(-1) && words[i + 1]?.text === '=' && (before?.text === '(' || before?.text === ','))) tell({ name: w.text, from: start + w.from, to: start + w.to });
    }
  }
}
