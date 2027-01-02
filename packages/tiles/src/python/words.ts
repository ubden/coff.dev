import type { Span } from '../types.ts';

/** Cuts a Python program into words and lines. It knows where each of them stands, and it does not mind a program that is half written. */

export interface Word extends Span {
  /** `lost`: a letter that means nothing, or a quote without its partner. */
  kind: 'name' | 'number' | 'text' | 'op' | 'lost';
  text: string;
  /** Pieces of program in the curly brackets of an f"text". */
  inner?: readonly Span[];
}

/** One line as Python counts them: it goes on in brackets, in long texts and behind a backslash. */
export interface Line {
  /** The words in it, from this one up to the one in front of `end`. */
  start: number;
  end: number;
  /** How far it is pushed in. A tab goes to the next place that can be divided by 8. */
  deep: number;
}

export interface Words {
  words: Word[];
  notes: Span[];
  lines: Line[];
  /** For each bracket the number of its partner. */
  partner: Map<number, number>;
  /** The first bracket or quote without its partner. */
  trouble?: Span;
}

const BLANK = /(?:[ \t\f\r\u00a0\ufeff]|\\\r?\n)+/y;
const NOTE = /#[^\r\n]*/y;
const NAME = /[\p{L}_][\p{L}\p{N}_]*/uy;
/** With the signs for a blank, as they stand in the description of a block. */
const BLANKS = /\$?\$?[\p{L}_][\p{L}\p{N}_]*/uy;
const NUMBER = /(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d[\d_]*)?[jJ]?)/y;
const TEXT = /(?:[rRbBuUfF]|[rR][bBfF]|[bBfF][rR])?(?:"|')/y;
const SIGN = /\*\*=|\/\/=|>>=|<<=|\.\.\.|->|:=|==|!=|<=|>=|\*\*|\/\/|<<|>>|[-+*/%&|^@]=|[-+*/%&|^~@<>=()[\]{},:;.]/y;

const PARTNER: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
/** A line that begins with one of these begins anew, so a bracket in front of it was forgotten. `if`, `for` and `else` also stand in the middle of a value. */
const BEGINS = new Set('def class while import return break continue pass with try global nonlocal raise elif except finally del assert'.split(' '));

/** Where a text ends. Undefined: its last quote is missing. `inner`: takes the pieces of program in it. */
function textEnd(code: string, from: number, open: number, inner: Span[]): number | undefined {
  const quote = code[open]!;
  const isLong = code.startsWith(quote.repeat(3), open);
  const close = isLong ? quote.repeat(3) : quote;
  let isFilled = /f/i.test(code.slice(from, open));
  for (let i = open + close.length; i < code.length; i++) {
    if (code.startsWith(close, i)) return i + close.length;
    const c = code[i]!;
    if (c === '\n' && !isLong) return undefined;
    if (c === '\\') i++;
    else if (c === '{' && isFilled) {
      if (code[i + 1] === '{') i++;
      else {
        const end = pieceEnd(code, i + 1, close, inner);
        // A bracket without its partner: the rest is read as plain letters.
        if (end === undefined) isFilled = false;
        else i = end;
      }
    }
  }
  return undefined;
}

/** `{value:>5}` in an f"text": notes the value and gives the place of the last bracket. Undefined when there is none. */
function pieceEnd(code: string, from: number, close: string, inner: Span[], level = 0): number | undefined {
  let open = 0;
  let to: number | undefined;
  for (let i = from; i < code.length; i++) {
    const c = code[i]!;
    // Python 3.12 lets the same quotes stand in the brackets, the others do not.
    if (code.startsWith(close, i) && !(open && /^[^\n}]*["']/.test(code.slice(i + close.length, i + 200)))) return undefined;
    if (c === '\n' && close.length === 1) return undefined;
    if (to === undefined) {
      if (c === '"' || c === "'") {
        const end = textEnd(code, i, i, []);
        if (end === undefined) return undefined;
        i = end - 1;
      } else if ('([{'.includes(c)) open++;
      else if (')]'.includes(c) || (c === '}' && open)) open--;
      else if (!open && (c === '}' || c === ':' || (c === '!' && code[i + 1] !== '=') || (c === '=' && /^=\s*[}:!]/.test(code.slice(i, i + 9))))) to = i;
      if (to === undefined) continue;
      inner.push({ from, to });
    }
    if (c === '}') return i;
    if (c === '{') {
      const end = level < 2 ? pieceEnd(code, i + 1, close, inner, level + 1) : undefined;
      if (end === undefined) return undefined;
      i = end;
    }
  }
  return undefined;
}

/** `blanks`: this is the description of a block, with signs such as `$ms`. */
export function wordsOf(code: string, blanks = false): Words {
  const words: Word[] = [];
  const notes: Span[] = [];
  /** The number of the first word behind each line end, with the place where that line begins. */
  const ends: { word: number; at: number }[] = [{ word: 0, at: 0 }];
  let trouble: Span | undefined;
  const worry = (at: Span): void => {
    if (!trouble || at.from < trouble.from) trouble = { from: at.from, to: at.to };
  };
  let i = 0;
  const take = (re: RegExp): string | undefined => {
    re.lastIndex = i;
    return re.exec(code)?.[0];
  };
  while (i < code.length) {
    const blank = take(BLANK);
    if (blank) i += blank.length;
    if (i >= code.length) break;
    const from = i;
    if (code[i] === '\n') {
      ends.push({ word: words.length, at: ++i });
      continue;
    }
    const note = take(NOTE);
    if (note) {
      i += note.length;
      notes.push({ from, to: from + note.trimEnd().length });
      continue;
    }
    const text = take(TEXT);
    if (text) {
      const inner: Span[] = [];
      const end = textEnd(code, from, from + text.length - 1, inner);
      // Without its last quote it goes to the end of the line, and the next line is read as always.
      i = end ?? from + code.slice(from).search(/\r?\n|$/);
      const word: Word = { kind: end === undefined ? 'lost' : 'text', text: code.slice(from, i), from, to: i, ...(inner.length && { inner }) };
      if (end === undefined) worry({ from, to: from + text.length });
      words.push(word);
      continue;
    }
    const [kind, found] = (
      [
        ['name', take(blanks ? BLANKS : NAME)],
        ['number', take(NUMBER)],
        ['op', take(SIGN)],
      ] as const
    ).find(([, t]) => t) ?? ['lost', String.fromCodePoint(code.codePointAt(i)!)];
    i += found!.length;
    words.push({ kind, text: found!, from, to: i });
  }

  // Brackets, and the lines that end in none of them.
  const partner = new Map<number, number>();
  const open: number[] = [];
  /** So many of each are open. */
  const count: Record<string, number> = { ')': 0, ']': 0, '}': 0 };
  const shut = (): number => {
    const o = open.pop()!;
    count[PARTNER[words[o]!.text]!]!--;
    return o;
  };
  const starts: { word: number; at: number }[] = [];
  let next = 0;
  for (let n = 0; n <= words.length; n++) {
    for (; ends[next] && ends[next]!.word <= n; next++) {
      const isLast = ends[next + 1]?.word !== n;
      if (isLast && n < words.length && words[n]!.kind === 'name' && BEGINS.has(words[n]!.text)) while (open.length) worry(words[shut()]!);
      if (isLast) starts.push({ ...ends[next]!, word: n });
    }
    const w = words[n];
    if (w?.kind !== 'op') continue;
    if (w.text in PARTNER) {
      open.push(n);
      count[PARTNER[w.text]!]!++;
    } else if (w.text in count) {
      if (!count[w.text]) {
        worry(w);
        continue;
      }
      while (PARTNER[words[open.at(-1)!]!.text] !== w.text) worry(words[shut()]!);
      const o = shut();
      partner.set(o, n).set(n, o);
    }
  }
  for (const o of open) worry(words[o]!);

  const lines: Line[] = [];
  let past = -1;
  for (const [k, s] of starts.entries()) {
    const end = starts[k + 1]?.word ?? words.length;
    // This line goes on in the bracket of the one above.
    if (s.word <= past && lines.length) {
      lines.at(-1)!.end = end;
    } else if (s.word < end) lines.push({ start: s.word, end, deep: column(code, s.at, words[s.word]!.from) });
    for (let n = s.word; n < end; n++) past = Math.max(past, partner.get(n) ?? -1);
  }
  return { words, notes, lines, partner, ...(trouble && { trouble }) };
}

/** How far the letter at `to` stands from the start of its line. */
export function column(code: string, from: number, to: number): number {
  let n = 0;
  for (let i = from; i < to; i++) n = code[i] === '\t' ? (n | 7) + 1 : code[i] === '\f' || code[i] === '\ufeff' ? n : n + 1;
  return n;
}
