import { forSpeech, grammarOf } from './grammars.ts';
import { meant } from './names.ts';
import { bare, meaning, type Body, type Node, type Reading } from './syntax.ts';
import type { Blank, Kind, Span, Speech, Way, Written } from './types.ts';

/** Finds out which kind of block a piece of program is. The code of a kind is read by the same grammar as the program, and then the two are laid on top of each other. */

type Lang = 'tr' | 'en';

export function written(w: Written, speech: Speech, lang: Lang): string {
  if (typeof w === 'string') return w;
  return forSpeech(w, speech) ?? w[lang] ?? w.en ?? '';
}

export const waysOf = (kind: Kind, speech: Speech): readonly Exclude<Way, string>[] => {
  const ways = forSpeech(kind.code, speech);
  const list = ways === undefined ? [] : Array.isArray(ways) ? (ways as readonly Way[]) : [ways as Way];
  return list.map((w) => (typeof w === 'string' ? { code: w, with: {} } : w));
};

/** One way of a kind as the grammar reads it. */
export interface Form {
  kind: Kind;
  way: Exclude<Way, string>;
  node: Node;
  /** The first one that fits counts. */
  rank: number;
}

/** What was found in one blank. */
export interface Found {
  node?: Node;
  at: Span;
  /** The name, the sign or the choice. */
  word: string;
  list?: readonly Node[];
  also: Span[];
}

export interface Match {
  form: Form;
  found: ReadonlyMap<string, Found>;
  body?: Body;
}

const isBlank = (word: string | undefined): word is string => word?.[0] === '$' && word[1] !== '$';
/** `$$with` stands for all that is left. */
const restOf = (node: Node): string | undefined => {
  const word = node.word ?? (node.k === 'param' || node.k === 'one' || node.k === 'entry' ? node.kids[0]?.word : undefined);
  return word?.startsWith('$$') ? word.slice(2) : undefined;
};
const tight = (code: string): string => (/\s/.test(code) ? code.replace(/\s+/g, ' ').replace(/ ?([^\w\s"']) ?/g, '$1') : code);

type Choosing = Extract<Blank, { is: 'choice' }>;
/** No choice is longer. */
const MOST_CODE = 120;
const CHOICES = new WeakMap<Choosing, Map<Speech, Map<string, string>>>();
/** What a choice may be written as, and what it then is. Long lists are looked at for every command, so this is worked out once. */
function choicesOf(blank: Choosing, speech: Speech): Map<string, string> {
  let kept = CHOICES.get(blank);
  if (!kept) CHOICES.set(blank, (kept = new Map()));
  let codes = kept.get(speech);
  if (!codes) {
    kept.set(speech, (codes = new Map()));
    for (const c of blank.of) {
      if (c.other) continue;
      const code = written(c.code, speech, 'en');
      for (const one of [code, ...(c.also ?? [])]) if (!codes.has(tight(one))) codes.set(tight(one), code);
    }
  }
  return codes;
}

/** What a command does in one word, to find the kinds that may fit. */
function keyOf(node: Node): string {
  const n = bare(node);
  if (n.k === 'do') return `do ${keyOf(n.kids[0]!)}`;
  if (n.k === 'call' || n.k === 'new') return `call ${calledBy(n.kids[0]!)}`;
  return n.k === 'name' ? `name ${n.word}` : n.k;
}
function calledBy(node: Node): string {
  if (node.k === 'name') return node.word![0] === '$' ? '*' : node.word!;
  if (node.k !== 'member' || node.word![0] === '$') return '*';
  return `${calledBy(node.kids[0]!)}.${node.word}`;
}
/** Where else to look: `arm.write` may be written `$object.write`, `gps.location.age` also `$gps.location.age`, or be any call at all. */
const wider = (key: string): string[] => [...new Set([key, key.replace(/call [^.\s]+(?=\.)/, 'call *'), key.replace(/call \S*(?=\.[^.\s]+$)/, 'call *'), key.replace(/call \S+$/, 'call *'), '*'])];

const NO_FORMS: readonly Form[] = [];
/** What the grammar made of the code of a kind. Those of the desk are made anew when the program changes, mostly with the same code. */
const PATTERNS = new Map<string, readonly Node[]>();
const MOST_PATTERNS = 4000;
function patternOf(speech: Speech, code: string, shape: Kind['shape']): readonly Node[] {
  const key = `${speech} ${shape} ${code}`;
  let nodes = PATTERNS.get(key);
  if (!nodes) {
    if (PATTERNS.size >= MOST_PATTERNS) PATTERNS.clear();
    PATTERNS.set(key, (nodes = grammarOf(speech)!.pattern(code, shape)));
  }
  return nodes;
}

/** All ways of all kinds for one language, sorted so that a command meets only those that may fit. `rest`: those that count when none of these fits. */
export class Forms {
  readonly speech: Speech;
  readonly kinds: ReadonlyMap<string, Kind>;
  private readonly rest: Forms | undefined;
  private readonly byKey = new Map<string, Form[]>();
  private readonly lists = new Map<string, readonly Form[]>();

  constructor(speech: Speech, kinds: readonly Kind[], rest?: Forms) {
    this.speech = speech;
    this.rest = rest;
    const all = new Map<string, Kind>();
    let rank = 0;
    for (const kind of kinds) {
      if (!all.has(kind.id)) all.set(kind.id, kind);
      for (const way of grammarOf(speech) && !kind.melts ? waysOf(kind, speech) : []) {
        const nodes = patternOf(speech, way.code, kind.shape);
        // A kind with several commands is a handful of blocks. It is offered, and read back as what it is made of.
        if (nodes.length !== 1) continue;
        const node = nodes[0]!;
        const form = { kind, way, node, rank: rank++ };
        for (const key of this.keysOf(kind, bare(node))) {
          const list = this.byKey.get(key);
          if (list) list.push(form);
          else this.byKey.set(key, [form]);
        }
      }
    }
    if (rest) for (const [id, kind] of rest.kinds) if (!all.has(id)) all.set(id, kind);
    this.kinds = all;
  }

  /** Where a kind is looked for. One that is only a choice, such as the names of colours, is found by its words. */
  private keysOf(kind: Kind, node: Node): Iterable<string> {
    if (node.k !== 'name' || !isBlank(node.word)) return [keyOf(node)];
    const blank = kind.blanks?.[node.word.slice(1)];
    if (blank?.is !== 'choice' || blank.open) return ['*'];
    return new Set([...choicesOf(blank, this.speech).keys()].map((code) => keyOf(patternOf(this.speech, code, 'value')[0]!)));
  }

  private of(key: string): readonly Form[] {
    let list = this.lists.get(key);
    if (!list) {
      const own = wider(key).flatMap((k) => this.byKey.get(k) ?? []).sort((a, b) => a.rank - b.rank);
      this.lists.set(key, (list = [...own, ...(this.rest?.of(key) ?? NO_FORMS)]));
    }
    return list;
  }

  match(node: Node, value: boolean, text: string, reading: Reading): Match | undefined {
    for (const form of this.of(keyOf(node))) {
      if ((form.kind.shape === 'value') !== value) continue;
      const found = new Map<string, Found>();
      const body = new Fit(form, text, reading, this.speech, found).on([form.node], [node]);
      if (body) return { form, found, ...(body !== true && { body }) };
    }
    return undefined;
  }

  /** What is in the blanks of a kind with several commands, when these are its commands. */
  handful(kind: Kind, nodes: readonly Node[], text: string, reading: Reading): ReadonlyMap<string, Found> | undefined {
    for (const way of waysOf(kind, this.speech)) {
      const wanted = patternOf(this.speech, way.code, kind.shape);
      const found = new Map<string, Found>();
      if (wanted.length === nodes.length && new Fit({ kind, way, node: wanted[0]!, rank: 0 }, text, reading, this.speech, found).on(wanted, nodes)) return found;
    }
    return undefined;
  }
}

/** A class without the signs around it: `Servo` of `Servo&`, `GxEPD2_BW` of `GxEPD2_BW<…>`. */
export const classOf = (type: string): string => type.replace(/<.*$/, '').replace(/^const /, '').replace(/[\s&*]+$/, '');

const WHOLE = /^(?:(?:const|static|volatile|unsigned|signed|long|short|int|char|byte|word|size_t|u?int(?:_fast|_least)?\d+_t)\b[ &]*)+$/;
/** Of Arduino itself. */
const WHOLE_ANSWERS: ReadonlySet<string> = new Set(['analogRead', 'digitalRead', 'touchRead', 'millis', 'micros', 'random', 'map', 'pulseIn']);

class Fit {
  private readonly form: Form;
  private readonly text: string;
  private readonly reading: Reading;
  private readonly speech: Speech;
  private readonly found: Map<string, Found>;
  private body: Body | undefined;

  constructor(form: Form, text: string, reading: Reading, speech: Speech, found: Map<string, Found>) {
    this.form = form;
    this.text = text;
    this.reading = reading;
    this.speech = speech;
    this.found = found;
  }

  on(wanted: readonly Node[], nodes: readonly Node[]): Body | boolean {
    return wanted.every((w, i) => this.lay(w, nodes[i]!)) && (this.body ?? true);
  }

  private blank(name: string): Blank {
    const blank = this.form.kind.blanks?.[name];
    if (!blank) throw new Error(`${this.form.kind.id}: no blank ${name}`);
    return blank;
  }

  private lay(wanted: Node, node: Node): boolean {
    const w = bare(wanted);
    if (w.k === 'name' && isBlank(w.word)) return this.take(w.word.slice(1), node);
    const n = bare(node);
    // `-200` is one number, and `move(-$steps)` asks for what stands behind its sign.
    if (w.k === 'before' && w.word === '-' && n.k === 'number' && n.word!.startsWith('-')) return this.lay(w.kids[0]!, { ...n, from: n.from + 1, word: n.word!.slice(1) });
    if (w.k !== n.k) return false;
    // `ages["Ada"]` is asked for a word. It is no list with places that are counted.
    if (w.k === 'item' && /^(?:texts?|items|tuple)$/.test(bare(n.kids[1]!).k) && this.isCounted(w.kids[1]!)) return false;
    if (w.word !== n.word && !(isBlank(w.word) && n.word !== undefined && this.takeWord(w.word.slice(1), n.at ?? n, n.word))) return false;
    for (let i = 0; i < w.kids.length; i++) {
      const rest = restOf(w.kids[i]!);
      if (rest !== undefined) return this.takeRest(rest, n, n.kids.slice(i), i) && this.mouth(w, n);
      if (!n.kids[i] || !this.lay(w.kids[i]!, n.kids[i]!)) return false;
    }
    return w.kids.length === n.kids.length && this.mouth(w, n);
  }

  private isCounted({ word }: Node): boolean {
    const blank = isBlank(word) ? this.blank(word.slice(1)) : undefined;
    return blank?.is === 'value' && blank.of === 'number';
  }

  private mouth(w: Node, n: Node): boolean {
    if (!w.body || !n.body) return !w.body && !n.body;
    const wanted = w.body.nodes;
    if (wanted[0]?.k !== 'mouth') return wanted.length === n.body.nodes.length && wanted.every((node, i) => this.lay(node, n.body!.nodes[i]!));
    this.body = n.body;
    return true;
  }

  private again(name: string, node: Node): boolean | undefined {
    const there = this.found.get(name);
    if (!there) return undefined;
    if (!there.node || meaning(there.node) !== meaning(node)) return false;
    there.also.push({ from: node.from, to: node.to });
    return true;
  }

  private take(name: string, node: Node): boolean {
    const again = this.again(name, node);
    if (again !== undefined) return again;
    const n = bare(node);
    // `on_time=1` is a value with its name, and no value for a blank.
    if (n.k === 'none' || n.k === 'type' || n.k === 'named') return false;
    const blank = this.blank(name);
    let word = n.word ?? '';
    if (blank.is === 'choice') {
      if (!blank.open && n.to - n.from > MOST_CODE) return false;
      const code = tight(this.text.slice(n.from, n.to));
      const choice = choicesOf(blank, this.speech).get(code);
      if (choice === undefined && !blank.open) return false;
      word = choice ?? code;
    } else if (blank.is === 'name') {
      // One out of a list of servos is a servo too.
      const it = blank.types && n.k === 'item' ? bare(n.kids[0]!) : n;
      if (it.k !== 'name') return false;
      const known = meant(this.reading.names, { name: it.word!, from: it.from, to: it.to });
      if (blank.types) {
        if (known ? (known.sort === 'list') !== (it !== n) || !blank.types.includes(classOf(known.type)) : it !== n || !blank.ready?.includes(it.word!)) return false;
        this.found.set(name, { node, at: { from: node.from, to: node.to }, word: this.text.slice(n.from, n.to), also: [] });
        return true;
      }
      // What the program does not name itself comes from a library. An interrupt has to be one.
      if (known ? !blank.of.includes(known.sort) : blank.of.every((s) => s === 'interrupt')) return false;
      if (blank.like && !blank.like.test(known?.type ?? '')) return false;
    } else if (blank.is === 'new') {
      if (n.k !== 'name') return false;
      // In Python the first line that gives a name a value makes it, and the ones behind it only change it.
      if (blank.of || bare(this.form.node).k === 'set') {
        const known = meant(this.reading.names, { name: word, from: n.from, to: n.to });
        if (known?.from !== n.from || (blank.of && !blank.of.includes(known.sort))) return false;
      }
    } else if (blank.is === 'value') {
      if (blank.whole && !this.isWhole(n, 12)) return false;
    } else if (blank.is === 'typed') {
      if (blank.as !== 'code' && n.k !== blank.as) return false;
    }
    this.found.set(name, { node, at: { from: node.from, to: node.to }, word, also: [] });
    return true;
  }

  /** Does the program surely keep this as a whole number? `deep`: so many steps are looked at, as `#define A A` would never end. */
  private isWhole(node: Node, deep: number): boolean {
    const n = bare(node);
    const all = (...kids: (Node | undefined)[]): boolean => deep > 0 && kids.every((k) => !!k && this.isWhole(k, deep - 1));
    const typeOf = (k: Node): string => meant(this.reading.names, { name: k.word!, from: k.from, to: k.to })?.type ?? '';
    switch (n.k) {
      case 'number':
        return /^-?(?:0[xb][\da-f]+|\d+)[ul]*$/i.test(n.word!);
      case 'name': {
        const define = typeOf(n) ? undefined : this.reading.top.nodes.find((d) => d.k === 'define' && d.kids[0]?.word === n.word);
        return define ? all(define.kids[1]) : WHOLE.test(typeOf(n));
      }
      case 'item':
        return n.kids[0]!.k === 'name' && WHOLE.test(typeOf(n.kids[0]!));
      case 'before':
        return n.word === '-' && all(n.kids[0]);
      case 'binary':
        return /^[-+*/%]$/.test(n.word!) && all(...n.kids);
      case 'cast':
        return WHOLE.test(n.kids[0]?.word ?? '');
      case 'call':
        return n.kids[0]!.k === 'name' && (WHOLE_ANSWERS.has(n.kids[0]!.word!) || WHOLE.test(typeOf(n.kids[0]!)));
    }
    return false;
  }

  private takeWord(name: string, at: Span, word: string): boolean {
    const there = this.found.get(name);
    if (there) return there.word === word;
    const blank = this.blank(name);
    if (blank.is === 'choice' && !blank.open && choicesOf(blank, this.speech).get(word) !== word) return false;
    this.found.set(name, { at: { from: at.from, to: at.to }, word, also: [] });
    return true;
  }

  private takeRest(name: string, of: Node, list: readonly Node[], before: number): boolean {
    const blank = this.blank(name);
    if (blank.is !== 'values' || (blank.plain && list.some((n) => n.k === 'named'))) return false;
    // Nothing stands there: then it is the place behind the bracket.
    const past = before ? of.kids[before - 1]!.to : of.from;
    const open = past + Math.max(0, this.text.slice(past, of.to).search(/[({[]/)) + 1;
    this.found.set(name, { at: list.length ? { from: list[0]!.from, to: list.at(-1)!.to } : { from: open, to: open }, word: '', list, also: [] });
    return true;
  }
}
