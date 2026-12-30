import { hinted, INDEX_ERROR, raise, RUNTIME_ERROR, VALUE_ERROR } from '../value.ts';

/**
 * Finds patterns in texts, with what MicroPython knows of them. The patterns of JavaScript are not used for this:
 * one such as `(a*)*b` may keep the computer busy for hours, and nobody could stop it.
 */

/** Steps after which a search is given up. A board needs seconds for them and would go on. */
const MOST = 1_000_000;

/** One search. */
export interface State {
  readonly text: string;
  /** Start and end of each group, or undefined. */
  readonly marks: (number | undefined)[];
  /** What the search has cost so far. */
  steps: number;
}
type Go = (at: number) => boolean;
/** Tries to fit at a place, and lets the rest of the pattern go on behind it. */
type Part = (s: State, at: number, go: Go) => boolean;
/** A part that is always one letter long. */
interface One {
  fits: (letter: string) => boolean;
}

const NAMED: Record<string, (c: string) => boolean> = {
  d: (c) => /[0-9]/.test(c), D: (c) => !/[0-9]/.test(c),
  s: (c) => /[ \t-\r]/.test(c), S: (c) => !/[ \t-\r]/.test(c),
  w: (c) => /[A-Za-z0-9_]/.test(c), W: (c) => !/[A-Za-z0-9_]/.test(c),
};

const count = (s: State): void => {
  if (++s.steps > MOST) hinted(RUNTIME_ERROR, 'Bu arama kalıbı bu metinde çok fazla yol deniyor. Gerçek kart da burada takılır. İç içe * ve + kullanma.', 'This pattern has too many ways to try on this text. A real board gets stuck here as well. Do not put * and + inside of each other.', 'maximum recursion depth exceeded');
};

const single = ({ fits }: One): Part => (s, at, go) => {
  count(s);
  return at < s.text.length && fits(s.text[at]!) && go(at + 1);
};

/** One letter several times. This needs no calls inside of calls, so that long texts are no trouble. */
const run = ({ fits }: One, least: number, most: number, lazy: boolean): Part => (s, at, go) => {
  const { text } = s;
  let end = at;
  const next = () => {
    count(s);
    return end < text.length && end - at < most && fits(text[end]!);
  };
  while (end - at < least) {
    if (!next()) return false;
    end++;
  }
  if (lazy) {
    while (!go(end)) {
      if (!next()) return false;
      end++;
    }
    return true;
  }
  while (next()) end++;
  for (; end - at >= least; end--) if (go(end)) return true;
  return false;
};

const again = (part: Part, least: number, most: number, lazy: boolean): Part => {
  const from = (s: State, at: number, n: number, go: Go): boolean => {
    count(s);
    // A round that takes no letter would go on for ever.
    const more = () => n < most && part(s, at, (to) => (to !== at || n < least) && from(s, to, n + 1, go));
    if (n < least) return more();
    return lazy ? go(at) || more() : more() || go(at);
  };
  return (s, at, go) => from(s, at, 0, go);
};

/** A pattern that is ready to be used. */
export class Finder {
  readonly source: string;
  /** Groups in brackets. */
  groups = 0;
  /** A letter behind a \ that means something in Python, but only itself here: the n of \n. */
  odd: string | undefined;
  private readonly part: Part;
  private at = 0;

  constructor(source: string) {
    this.source = source;
    this.part = this.either();
    if (this.at < source.length) this.wrong();
  }

  /** Looks for the pattern from a place on. `here`: it has to begin right there. */
  find(s: State, from: number, here: boolean): Hit | undefined {
    const { text } = s;
    for (let at = from; at <= text.length; at++) {
      s.marks.length = 0;
      if (this.part(s, at, (end) => ((s.marks[1] = end), true))) {
        s.marks[0] = at;
        return new Hit(text, this.groups, s.marks);
      }
      if (here) break;
    }
    return undefined;
  }

  // ---- reading

  private wrong(tr?: string, en?: string): never {
    return tr ? hinted(VALUE_ERROR, `MicroPython arama kalıbında ${tr} bilmez: ${this.source}`, `MicroPython does not know ${en} in a pattern: ${this.source}`, 'error in regex') : raise(VALUE_ERROR, 'error in regex');
  }

  private either(): Part {
    const ways = [this.row()];
    while (this.source[this.at] === '|') {
      this.at++;
      ways.push(this.row());
    }
    return ways.length === 1 ? ways[0]! : (s, at, go) => ways.some((w) => w(s, at, go));
  }

  private row(): Part {
    const parts: Part[] = [];
    while (this.at < this.source.length && !'|)'.includes(this.source[this.at]!)) parts.push(this.repeated());
    return parts.reduceRight<Part>((rest, p) => (s, at, go) => p(s, at, (to) => rest(s, to, go)), (_, at, go) => go(at));
  }

  private repeated(): Part {
    const part = this.atom();
    const sign = this.source[this.at];
    if (sign === undefined || !'*+?'.includes(sign)) return typeof part === 'function' ? part : single(part);
    this.at++;
    const lazy = this.source[this.at] === '?';
    if (lazy) this.at++;
    const [least, most] = [sign === '+' ? 1 : 0, sign === '?' ? 1 : Infinity];
    return typeof part === 'function' ? again(part, least, most, lazy) : run(part, least, most, lazy);
  }

  private atom(): Part | One {
    const c = this.source[this.at++]!;
    switch (c) {
      case '.': return { fits: () => true };
      case '^': return (_, at, go) => at === 0 && go(at);
      case '$': return (s, at, go) => at === s.text.length && go(at);
      case '[': return this.set();
      case '(': return this.group();
      case '*': case '+': case '?': return this.wrong();
      case '\\': return { fits: this.escaped() };
      default: return { fits: (l) => l === c };
    }
  }

  private escaped(): (letter: string) => boolean {
    const c = this.source[this.at++] ?? this.wrong();
    if (NAMED[c]) return NAMED[c];
    if (/[A-Za-z0-9]/.test(c)) this.odd = c;
    return (l) => l === c;
  }

  private group(): Part {
    let number = 0;
    if (this.source[this.at] === '?') {
      if (this.source[this.at + 1] !== ':') this.wrong('(?...) gruplarını', 'groups with (?...)');
      this.at += 2;
    } else number = ++this.groups;
    const inside = this.either();
    if (this.source[this.at++] !== ')') this.wrong();
    if (!number) return inside;
    return (s, at, go) => {
      const { marks } = s;
      const before = [marks[2 * number], marks[2 * number + 1]];
      const fits = inside(s, at, (to) => {
        const old = [marks[2 * number], marks[2 * number + 1]];
        [marks[2 * number], marks[2 * number + 1]] = [at, to];
        if (go(to)) return true;
        [marks[2 * number], marks[2 * number + 1]] = old;
        return false;
      });
      if (!fits) [marks[2 * number], marks[2 * number + 1]] = before;
      return fits;
    };
  }

  private set(): One {
    const not = this.source[this.at] === '^';
    if (not) this.at++;
    const tests: ((letter: string) => boolean)[] = [];
    // A closing bracket right at the start is an ordinary letter.
    for (let first = true; first || this.source[this.at] !== ']'; first = false) {
      const c = this.source[this.at++] ?? this.wrong();
      if (c === '\\') {
        tests.push(this.escaped());
        continue;
      }
      const last = this.source[this.at + 1];
      if (this.source[this.at] === '-' && last !== undefined && last !== ']') {
        this.at += 2;
        tests.push((l) => l >= c && l <= last);
      } else tests.push((l) => l === c);
    }
    this.at++;
    return { fits: (l) => tests.some((t) => t(l)) !== not };
  }
}

/** What a search has found. */
export class Hit {
  readonly text: string;
  readonly groups: number;
  private readonly marks: readonly (number | undefined)[];
  constructor(text: string, groups: number, marks: readonly (number | undefined)[]) {
    this.text = text;
    this.groups = groups;
    this.marks = marks;
  }
  get start(): number {
    return this.marks[0]!;
  }
  get end(): number {
    return this.marks[1]!;
  }
  span(i: number): [number, number] {
    if (i < 0 || i > this.groups) raise(INDEX_ERROR, String(i));
    const [from, to] = [this.marks[2 * i], this.marks[2 * i + 1]];
    return from === undefined || to === undefined ? [-1, -1] : [from, to];
  }
  group(i: number): string | undefined {
    const [from, to] = this.span(i);
    return from < 0 ? undefined : this.text.slice(from, to);
  }
}
