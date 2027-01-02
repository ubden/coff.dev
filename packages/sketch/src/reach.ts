import { blank, closing, outline, parts } from './outline.ts';

/** What stands in front of a dot: `lamps[2].`, `room.first().`, `this->`, `(*it).`. Finds its class, so that the editor can say what it can do. */

/** A class as it is written: in the program, or in a library. */
export interface Made {
  /** Names of its template: `K` and `V` of a map. */
  params: string[];
  from?: string;
  /** The type of each field, and what each function gives back. */
  fields: Map<string, string>;
  gives: Map<string, string>;
  /** Second names that stand in it: `iterator`. */
  types: Map<string, string>;
  /** What only the class itself may use. */
  closed: Set<string>;
}

/** What a text in C++ names. */
export interface Named {
  classes: Map<string, Made>;
  gives: Map<string, string>;
  things: Map<string, string>;
  types: Map<string, string>;
  /** What an `auto` of the whole program is set to. */
  values: Map<string, string>;
}

const ALIAS = /\busing\s+(\w+)\s*=\s*([^;{}]+);|\btypedef\s+(?!struct\b|enum\b|union\b)([^;{}()]+?)\b(\w+)\s*;/g;

/** What a function gives back, from how it is written: `Lamp &` of `Lamp & first()`. */
const givenBy = (way: string, name: string): string => {
  const at = way.search(new RegExp(`(?<![\\w~])${name.replace(/[^\w]/g, '\\$&')}\\s*\\(`));
  return at > 0 ? way.slice(0, at).trim() : '';
};

/** Reads the classes, functions and objects of a text. */
export function namedIn(source: string): Named {
  const all: Named = { classes: new Map(), gives: new Map(), things: new Map(), types: new Map(), values: new Map() };
  const bare = blank(source, false);
  const found = outline(source);
  for (const { name, kind, from, at } of found) {
    if (kind !== 'class') continue;
    const head = bare.slice(Math.max(0, at - 200), at);
    const template = /template\s*<([^>]*(?:<[^>]*>[^>]*)*)>\s*(?:class|struct)\s+$/.exec(head);
    const params = template ? parts(template[1]!).map((p) => /(\w+)\s*(?:=[^]*)?$/.exec(p.trim())?.[1] ?? '') : [];
    const open = bare.indexOf('{', at);
    const body = open < 0 ? '' : bare.slice(open, closing(bare, open) < 0 ? undefined : closing(bare, open));
    const types = new Map([...body.matchAll(ALIAS)].map((m): [string, string] => [m[1] ?? m[4]!, (m[2] ?? m[3]!).trim()]));
    // Operators that say what lies behind a place, an arrow or a star. The outline does not name them.
    const gives = new Map<string, string>();
    for (const [, type, sign, none] of body.matchAll(/([\w:]+(?:<[^;{}()]*>)?\s*[&*]*)\s*\boperator\s*(\[\]|->|\*)\s*\((\s*\))?/g)) if ((none !== undefined || sign === '[]') && !gives.has(sign!)) gives.set(sign!, type!.trim());
    const made: Made = { params, fields: new Map(), gives, types, closed: new Set(), ...(from && { from }) };
    if (!all.classes.has(name)) all.classes.set(name, made);
  }
  for (const { name, way, kind, of, closed } of found) {
    const made = of === undefined ? undefined : all.classes.get(of);
    if (of !== undefined && !made) continue;
    if (kind === 'function' && name !== of) {
      const type = givenBy(way, name);
      const list = made?.gives ?? all.gives;
      if (type && !list.has(name)) list.set(name, type);
    } else if (kind === 'variable') (made?.fields ?? all.things).set(name, way.slice(0, way.lastIndexOf(name)).trim());
    else continue;
    if (closed) made?.closed.add(name);
  }
  // What stands on the top level, and not in a class.
  let top = bare;
  for (const { name, kind, at } of found) {
    if (kind !== 'class') continue;
    const open = bare.indexOf('{', at + name.length);
    const end = open < 0 ? -1 : closing(bare, open);
    if (end > 0) top = top.slice(0, open) + ' '.repeat(end - open) + top.slice(end);
  }
  for (const m of top.matchAll(/\bfunction\s*<([^;{}]*)>\s*(\w+)\s*[;=({]/g)) all.things.set(m[2]!, `function<${m[1]}>`);
  for (const m of top.matchAll(ALIAS)) all.types.set(m[1] ?? m[4]!, (m[2] ?? m[3]!).trim());
  for (const m of top.matchAll(/\bauto\s*[&*]*\s*(\w+)\s*=\s*([^;]+);/g)) if (/^auto\b/.test(all.things.get(m[1]!) ?? '')) all.values.set(m[1]!, m[2]!);
  return all;
}

/** Words in front of a type that say nothing about what it is. */
const SIDE = /\b(?:const|constexpr|volatile|static|extern|inline|mutable|struct|class|typename|register|thread_local|IRAM_ATTR|DRAM_ATTR|RTC_DATA_ATTR|PROGMEM)\b/g;
const tidy = (type: string): string => type.replace(SIDE, ' ').replace(/&/g, ' ').replace(/\s+/g, ' ').replace(/\s*([<>,:*])\s*/g, '$1').trim();

/** Words that can stand in front of a name and are no type. */
const NO_TYPE = new Set(['return', 'else', 'delete', 'new', 'case', 'goto', 'throw', 'co_return', 'not', 'and', 'or', 'public', 'private', 'protected', 'using', 'namespace', 'typedef', 'operator', 'sizeof', 'class', 'struct']);

/** A type in front of a name, and the stars behind it. */
const TYPE = /^\s*(?:(?:const|constexpr|volatile|static|extern|inline|mutable|struct|class|typename|register|thread_local|unsigned|signed|long|short|IRAM_ATTR|DRAM_ATTR|RTC_DATA_ATTR)\s+)*((?:\w+\s*::\s*)*[A-Za-z_]\w*(?:\s*<.*>)?(?:\s*::\s*\w+)?)(?:\s+const\b)?([\s&*]*)$/s;
/** Types that can do nothing behind a dot. */
const PLAIN = /^(?:void|bool|boolean|char|byte|word|short|int|long|unsigned|signed|float|double|size_t|\w+_t)$/;

/** What the editor knows about the program around a place. */
export interface Around {
  named: readonly Named[];
  /** What a function of a library gives back. */
  calls: (name: string) => string | undefined;
  /** The same for a function of a class that is not written in C++. */
  asks: (cls: string, name: string) => string | undefined;
  /** The class of an object that a library brings along. */
  object: (name: string) => string | undefined;
  /** Whether something is a class. */
  isClass: (name: string) => boolean;
}

/** The class in front of the dot, and whether the place stands in the class itself. */
export interface Found {
  /** Nothing: it is a number. */
  cls: string | undefined;
  inside: boolean;
}

/** `before`: the program up to the dot, the arrow or the two colons, with them. */
export function reached(before: string, around: Around): Found | undefined {
  if (!/(?:\.|->|::)\s*$/.test(before)) return undefined;
  const bare = blank(before, false);
  const sign = /(?:\.|->|::)\s*$/.exec(bare);
  if (!sign) return undefined;
  const text = bare.slice(0, sign.index);
  const from = startOf(text);
  const words = text.slice(from).trim();
  if (!words || /^\d/.test(words)) return undefined;
  const place = new Place(text.slice(0, from), around);
  const type = place.typeOf(words);
  if (!type) return undefined;
  // `->` of a clever pointer is that of what it holds.
  const at = sign[0].startsWith('->') ? place.behindArrow(type) : type;
  const cls = place.classOf(at);
  if (cls === undefined) return PLAIN.test(tidy(at)) ? { cls, inside: false } : undefined;
  return { cls, inside: cls === place.cls };
}

/** Where the piece that ends here begins: back over names, brackets and the signs between them. */
function startOf(text: string): number {
  let i = text.length;
  const space = () => {
    while (i > 0 && /\s/.test(text[i - 1]!)) i--;
  };
  const back = (close: string, open: string): boolean => {
    let deep = 0;
    for (let k = i - 1; k >= 0; k--) {
      if (close.includes(text[k]!)) deep++;
      else if (open.includes(text[k]!) && --deep === 0) {
        i = k;
        return true;
      } else if (';{}'.includes(text[k]!) && !close.includes('}') && deep === 0) return false;
    }
    return false;
  };
  let best = i;
  for (;;) {
    space();
    let group = false;
    while (/[)\]}]/.test(text[i - 1] ?? '')) {
      if (!back(')]}', '([{')) return best;
      best = i;
      group = true;
      space();
    }
    if (group && text[i - 1] === '>') {
      if (!back('>', '<')) return best;
      space();
    }
    const name = /[A-Za-z_]\w*$/.exec(text.slice(0, i))?.[0];
    if (!name) return best;
    if (NO_TYPE.has(name) || /^(?:if|while|for|switch|do)$/.test(name)) return best;
    i -= name.length;
    best = i;
    space();
    if (text.slice(0, i).endsWith('::')) i -= 2;
    else if (text.slice(0, i).endsWith('->')) i -= 2;
    else if (text[i - 1] === '.') i -= 1;
    else return best;
  }
}

/** A place in the program, with the names that count there. */
class Place {
  /** The class around it. */
  readonly cls: string | undefined;
  /** From the beginning of the function around it up to the place. */
  private readonly near: string;
  private readonly around: Around;
  private deep = 0;

  constructor(text: string, around: Around) {
    this.around = around;
    // What is open here: a class, a function of it, blocks in it.
    const open: number[] = [];
    for (let i = 0; i < text.length; i++) {
      if (text[i] === '{') open.push(i);
      else if (text[i] === '}') open.pop();
    }
    let cls: string | undefined;
    let near: number | undefined;
    for (const at of open) {
      const begin = Math.max(text.lastIndexOf(';', at - 1), text.lastIndexOf('}', at - 1), text.lastIndexOf('{', at - 1)) + 1;
      const head = text.slice(begin, at);
      const made = /^\s*(?:public:|private:|protected:)?\s*(?:template\s*<[^>]*>\s*)?(?:class|struct)\s+(\w+)/.exec(head);
      if (made) cls = made[1];
      else if (!/^\s*(?:inline\s+)?(?:namespace|extern)\b/.test(head) && near === undefined) {
        near = begin;
        cls = /(\w+)\s*(?:<[^<>()]*>)?\s*::\s*~?\w+\s*\(/.exec(head.slice(0, head.indexOf('(') + 1))?.[1] ?? cls;
      }
    }
    this.cls = cls;
    this.near = near === undefined ? '' : text.slice(near);
  }

  /** The type of a piece of the program, or nothing when it is not clear. */
  typeOf(words: string): string | undefined {
    if (this.deep > 12) return undefined;
    this.deep++;
    try {
      return this.read(words.trim());
    } finally {
      this.deep--;
    }
  }

  private read(words: string): string | undefined {
    // `ready ? left : right` is one of the two.
    const choice = upTo(words, '?');
    if (choice.length < words.length && words[choice.length] === '?') return this.typeOf(upTo(words.slice(choice.length + 1), ':'));
    if (words.startsWith('&')) return this.add(this.typeOf(words.slice(1)));
    if (words.startsWith('*')) return this.without(this.typeOf(words.slice(1)));
    const fresh = /^new\s+([\w:]+(?:<[^;{}()]*>)?)/.exec(words);
    if (fresh) return `${tidy(fresh[1]!)}*`;
    let type: string | undefined;
    let i = 0;
    if (words[0] === '(') {
      const end = closing(words, 0);
      if (end < 0) return undefined;
      const inner = words.slice(1, end);
      // `(Lamp *)p`: what stands in the brackets is a type.
      if (/^\s*[\w(&*]/.test(words.slice(end + 1)) && this.names(inner)) return tidy(inner);
      type = this.typeOf(inner);
      i = end + 1;
    } else {
      const head = /^(?:\w+\s*::\s*)*[A-Za-z_]\w*/.exec(words);
      if (!head) return undefined;
      i = head[0].length;
      const full = head[0].replace(/\s/g, '');
      const name = full.split('::').at(-1)!;
      const owner = full.split('::').at(-2);
      let inner: string | undefined;
      const rest = words.slice(i);
      if (/^\s*</.test(rest)) {
        const close = angle(words, words.indexOf('<', i));
        if (close > 0 && /^\s*[({:]/.test(words.slice(close + 1))) [inner, i] = [words.slice(words.indexOf('<', i) + 1, close), close + 1];
      }
      const called = /^\s*[({]/.exec(words.slice(i));
      const open = called ? i + called[0].length - 1 : -1;
      const end = called ? closing(words, open) : -1;
      if (called && end < 0) return undefined;
      const values = called ? parts(words.slice(open + 1, end)) : [];
      if (called) i = end + 1;
      if (name === 'this') type = this.cls && `${this.cls}*`;
      else if (inner !== undefined && /^(?:static|reinterpret|const|dynamic)_cast$/.test(name)) type = tidy(inner);
      else if (inner !== undefined && /^make_(?:unique|shared)$/.test(name)) type = `${name.slice(5)}_ptr<${tidy(inner)}>`;
      else if (called && /^(?:move|ref|cref|forward)$/.test(name) && values[0]) type = this.typeOf(values[0]);
      else if (this.around.isClass(name) && (called || inner !== undefined || /^\s*$/.test(words.slice(i)) || /^\s*::/.test(words.slice(i)))) type = this.variable(name) ?? `${name}${inner === undefined ? '' : `<${tidy(inner)}>`}`;
      else if (called) type = (owner && this.member(owner, name)) || (this.cls && this.member(this.cls, name)) || this.given(name) || this.result(this.variable(name));
      else type = (owner && this.member(owner, name)) || this.variable(name);
    }
    for (;;) {
      if (!type) return undefined;
      const rest = words.slice(i);
      const next = /^\s*(?:(\.|->|::)\s*(~?\w+)|(\[)|(\())/.exec(rest);
      if (!next) {
        const more = /^\s*(\S)/.exec(rest)?.[1];
        // Anything that counts or compares is a number.
        return more === undefined || (more === '+' && type === 'String') ? type : undefined;
      }
      if (next[2]) {
        i += next[0].length;
        const from = next[1] === '->' ? this.behindArrow(type) : type;
        const call = /^\s*\(/.exec(words.slice(i));
        type = this.member(from, next[2]);
        if (call) {
          const end = closing(words, i + call[0].length - 1);
          if (end < 0) return undefined;
          i = end + 1;
        }
      } else {
        const at = i + next[0].length - 1;
        const end = closing(words, at);
        if (end < 0) return undefined;
        type = next[3] ? this.within(type) : this.result(type);
        i = end + 1;
      }
    }
  }

  /** Whether a piece in brackets is a type and not something to count with. */
  private names(words: string): boolean {
    const type = tidy(words);
    return /\*$/.test(type) ? /^[\w:]+(?:<.*>)?\*+$/.test(type) : this.around.isClass(type);
  }

  /** A name that stands for a thing: in this function, in the class around it, then in the whole program. */
  private variable(name: string): string | undefined {
    const here = this.local(name);
    if (here) return here;
    const mine = this.cls && this.field(this.cls, name);
    if (mine) return mine;
    for (const n of this.around.named) {
      const type = n.things.get(name);
      if (type) return this.clear(type, name, undefined);
    }
    return this.around.object(name);
  }

  /** The last one with this name in front of the place, in the same function. */
  private local(name: string): string | undefined {
    let last: string | undefined;
    for (const m of this.near.matchAll(new RegExp(`(?<![\\w.]|::|->)${name}\\b(?=\\s*([;({=,[\\):]|$))`, 'g'))) {
      if (m[1] === ':' && /^\s*::/.test(this.near.slice(m.index + name.length))) continue;
      const begin = this.opens(m.index);
      let words = this.near.slice(begin, m.index);
      // `Lamp left, right;`
      if (this.near[begin - 1] === ',' && /^[\s&*]*$/.test(words)) words = `${/^\s*[\w:\s]+?(?:<.*>)?(?=[\s&*]+\w+\s*[=,({[])/.exec(this.near.slice(this.opens(begin - 1, true), begin))?.[0] ?? ''} ${words}`;
      const shape = TYPE.exec(words);
      if (!shape || NO_TYPE.has(shape[1]!) || !/[\s&*>]$/.test(words)) continue;
      last = this.clear(`${shape[1]}${shape[2]!.replace(/\s/g, '')}`, name, this.near.slice(m.index + name.length).trimStart()) ?? last;
    }
    if (last) return last;
    // `for (auto &[name, lamp] : lamps)`
    for (const m of this.near.matchAll(/\bauto\s*&{0,2}\s*\[([^\]]*)\]\s*([:=])/g)) {
      const no = m[1]!.split(',').findIndex((n) => n.trim() === name);
      if (no < 0) continue;
      const rest = this.near.slice(m.index + m[0].length);
      const whole = m[2] === ':' ? this.each(this.typeOf(upTo(rest, ')'))) : this.typeOf(upTo(rest, ';'));
      const made = whole && this.made(whole);
      const field = made && [...made.cls.fields.keys()][no];
      last = field ? this.field(whole, field) : last;
    }
    return last;
  }

  /** Where the piece begins in which a name stands: behind a sign that ends the one before. `whole`: the commas count as part of it. */
  private opens(at: number, whole = false): number {
    let deep = 0;
    for (let i = at - 1; i >= 0; i--) {
      const c = this.near[i]!;
      if (')]'.includes(c) || (c === '>' && this.near[i - 1] !== '-')) deep++;
      else if (deep && '([<'.includes(c)) deep--;
      else if (';{}([<'.includes(c) || (c === ',' && !deep && !whole)) return i + 1;
    }
    return 0;
  }

  /** The type of a name, where the program leaves it open: `auto lamp = …`. `rest`: what stands behind the name. */
  private clear(type: string, name: string, rest: string | undefined): string | undefined {
    const clean = tidy(type);
    if (!/^auto\b/.test(clean)) return clean || undefined;
    let value: string | undefined;
    if (rest === undefined) {
      // A name of the whole program: its value stands in the text of the program.
      for (const n of this.around.named) value ??= n.values.get(name);
      return value && this.typeOf(value);
    }
    if (rest[0] === ':') return this.each(this.typeOf(upTo(rest.slice(1), ')')));
    if (rest[0] === '=') value = upTo(rest.slice(1), ';');
    else if (rest[0] === '{' || rest[0] === '(') value = rest.slice(1, Math.max(1, closing(rest, 0)));
    return value ? this.typeOf(value) : undefined;
  }

  /** What a loop over it gives each time. */
  private each(type: string | undefined): string | undefined {
    if (!type) return undefined;
    const first = this.member(type, 'begin');
    return first ? this.without(first) : this.within(type);
  }

  /** What stands at a place of it: `lamps[2]`. */
  private within(type: string): string | undefined {
    if (type.endsWith('*')) return type.slice(0, -1);
    const made = this.made(type);
    const item = made?.cls.gives.get('[]');
    if (item) return this.fill(item, made!);
    // The outline leaves the [3] of `Lamp lamps[3]` out.
    return type;
  }

  private add = (type: string | undefined): string | undefined => type && `${type}*`;
  /** What a star gives: `*it`. */
  private without(type: string | undefined): string | undefined {
    if (!type) return undefined;
    if (type.endsWith('*')) return type.slice(0, -1);
    const made = this.made(type);
    const held = made?.cls.gives.get('*');
    return held ? this.fill(held, made!) : undefined;
  }
  behindArrow(type: string): string {
    if (type.endsWith('*')) return type.slice(0, -1);
    const made = this.made(type);
    const held = made?.cls.gives.get('->');
    return (held && this.fill(held, made!)?.replace(/\*$/, '')) || type;
  }
  /** What comes out when a thing is called: `std::function<Lamp(int)>`. */
  private result(type: string | undefined): string | undefined {
    return /^(?:std::)?function<(.*)\(/.exec(type ?? '')?.[1];
  }

  private given(name: string): string | undefined {
    for (const n of this.around.named) {
      const type = n.gives.get(name);
      if (type && !/^auto\b/.test(type)) return tidy(type);
    }
    const type = this.around.calls(name);
    return type && tidy(type);
  }

  /** What a field of a class is, or what one of its functions gives back. */
  private member(type: string, name: string): string | undefined {
    return this.field(type, name) ?? this.gives(type, name);
  }
  private field(type: string, name: string): string | undefined {
    for (let made = this.made(type), n = 0; made && n < 6; made = made.cls.from === undefined ? undefined : this.made(made.cls.from), n++) {
      const found = made.cls.fields.get(name);
      if (found) return this.fill(found, made);
    }
    return undefined;
  }
  private gives(type: string, name: string): string | undefined {
    let base = this.follow(type);
    for (let n = 0; n < 6; n++) {
      const made = this.made(base);
      const found = made?.cls.gives.get(name) ?? made?.cls.types.get(name);
      if (found) return this.fill(found, made!);
      const asked = this.around.asks(baseOf(base), name);
      if (asked) return tidy(asked);
      if (!made?.cls.from) return undefined;
      base = made.cls.from;
    }
    return undefined;
  }

  /** The class of a type, with what its template is made of. */
  private made(type: string): { cls: Made; values: string[] } | undefined {
    const full = this.follow(type);
    const cls = this.look(baseOf(full));
    const open = full.indexOf('<');
    return cls && { cls, values: open < 0 ? [] : parts(full.slice(open + 1, full.lastIndexOf('>'))).map((v) => v.trim()) };
  }
  private look(name: string): Made | undefined {
    for (const n of this.around.named) {
      const cls = n.classes.get(name);
      if (cls) return cls;
    }
    return undefined;
  }
  /** Puts what a template is made of in the place of its names. */
  private fill(type: string, made: { cls: Made; values: string[] }): string | undefined {
    let out = type;
    for (let n = 0; n < 4; n++) {
      const before = out;
      out = out.replace(/(?<![\w:])[A-Za-z_]\w*/g, (word) => {
        const at = made.cls.params.indexOf(word);
        return at >= 0 && made.values[at] !== undefined ? made.values[at]! : (made.cls.types.get(word) ?? word);
      });
      if (out === before || made.cls.params.length) break;
    }
    return tidy(out) || undefined;
  }

  /** Second names, and types that stand in a class: `std::vector<Lamp>::iterator`. */
  private follow(type: string): string {
    let now = tidy(type).replace(/\*+$/, '');
    for (let n = 0; n < 6; n++) {
      const inner = /^(.*>|\w+)::(\w+)$/.exec(now.replace(/^std::/, ''));
      const owner = inner ? this.made(inner[1]!) : undefined;
      const held = owner?.cls.types.get(inner?.[2] ?? '');
      let next = held && this.fill(held, owner!);
      if (!next) for (const a of this.around.named) next ??= /^[\w:]+$/.test(now) ? a.types.get(baseOf(now)) : undefined;
      if (!next || tidy(next) === now) return now;
      now = tidy(next).replace(/\*+$/, '');
    }
    return now;
  }

  /** The name of the class that a type has. Nothing for numbers, and for pointers to pointers. */
  classOf(type: string): string | undefined {
    const at = type.match(/\*+$/)?.[0].length ?? 0;
    if (at > 1) return undefined;
    const name = baseOf(this.follow(type));
    return this.look(name) || this.around.isClass(name) ? name : undefined;
  }
}

/** `vector` of `std::vector<Lamp>`. */
const baseOf = (type: string): string => (type.includes('<') ? type.slice(0, type.indexOf('<')) : type).split('::').at(-1)!.trim();

/** A piece of the program up to a sign that does not stand in brackets. */
function upTo(text: string, sign: string): string {
  let deep = 0;
  for (let i = 0; i < text.length; i++) {
    if ('([{'.includes(text[i]!)) deep++;
    else if (!deep && (text[i] === sign || text[i] === ';')) return text.slice(0, i);
    else if (')]}'.includes(text[i]!) && --deep < 0) return text.slice(0, i);
  }
  return text;
}

/** Where a `<` closes, or -1. */
function angle(text: string, at: number): number {
  let deep = 0;
  for (let i = at; i < text.length; i++) {
    if (text[i] === '<') deep++;
    else if (text[i] === '>' && text[i - 1] !== '-' && --deep === 0) return i;
    else if (';{}'.includes(text[i]!)) return -1;
  }
  return -1;
}
