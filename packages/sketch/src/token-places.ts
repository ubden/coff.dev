import { scan, stillOpen, type Token, type TokenKind } from './lex.ts';

/** A word, a number or a sign of a program where it stands, counted in letters. */
export interface TokenAt {
  /** `note`: a comment. `line`: a whole line that begins with #. `lost`: letters that mean nothing, such as a text that never ends. */
  kind: Exclude<TokenKind, 'end'> | 'note' | 'line' | 'lost';
  from: number;
  to: number;
  /** As the program means it: `and` is `&&`. */
  text: string;
}

const GAP = /(?:[ \t\r\n\uFEFF\u00a0]|\\\r?\n)*/y;
const NOTE = /\/\/(?:\\[ \t]*\r?\n|[^\n])*|\/\*[\s\S]*?\*\//y;
const RAW = /R"([^()\\ ]{0,16})\(/y;
const QUOTED = /(["'])(?:\\[\s\S]|(?!\1)[^\\])*\1/y;
/** A line with #, and those that it goes on in behind a backslash. */
const HASH = /#(?:\\\r?\n|[^\n])*/y;
/** Where a comment begins in it. */
const BEHIND = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(\/\/|\/\*)/g;

const sticky = (re: RegExp, code: string, at: number): RegExpExecArray | null => {
  re.lastIndex = at;
  return re.exec(code);
};

/** Every word of an Arduino program with its exact place, comments and lines with # as well. Nothing is filled in and nothing left out, and a half written program is read as far as it goes. */
export function tokensIn(code: string): TokenAt[] {
  const out: TokenAt[] = [];
  let at = 0;
  const add = (kind: TokenAt['kind'], to: number, text = code.slice(at, to)): void => {
    out.push({ kind, from: at, to, text });
    at = to;
  };
  /** Goes on to the next word and keeps the comments in between. */
  const skip = (): void => {
    for (;;) {
      at += sticky(GAP, code, at)![0].length;
      const note = sticky(NOTE, code, at)?.[0].trimEnd();
      if (note === undefined) return;
      add('note', at + note.length);
    }
  };
  const endOfLine = (from: number): number => {
    const end = code.indexOf('\n', from);
    return end < 0 ? code.length : end;
  };
  while (at < code.length) {
    at += /^[ \t\r\n\uFEFF]*/.exec(code.slice(at))![0].length;
    if (code[at] === '#') {
      const words = sticky(HASH, code, at)![0];
      const note = [...words.matchAll(BEHIND)].find((m) => m[1])?.index;
      add('line', at + words.slice(0, note).trimEnd().length);
      if (note !== undefined) skip();
      continue;
    }
    // Plain lines up to the next one with #, which may also be a part of a comment or of a raw text.
    let end = endOfLine(at);
    for (let open = stillOpen(code.slice(at, end)); end < code.length && (open || !/^[ \t]*#/.test(code.slice(end + 1, end + 80))); ) {
      const next = endOfLine(end + 1);
      open = stillOpen(code.slice(end + 1, next), open);
      end = next;
    }
    while (at < end) {
      const some: Token[] = [];
      let whole = true;
      try {
        scan(code.slice(at, end), 1, some);
      } catch {
        whole = false;
      }
      for (const t of some) {
        skip();
        const length = t.kind === 'text' || t.kind === 'char' ? textFrom(code, at) : code.startsWith(t.text, at) ? t.text.length : t.length;
        add(t.kind as TokenAt['kind'], at + length, t.kind === 'text' || t.kind === 'char' ? undefined : t.text);
      }
      skip();
      if (whole) break;
      // This word is the one that could not be read. An open comment takes all that is left.
      add('lost', code.startsWith('/*', at) ? end : Math.max(at + 1, at + code.slice(at, endOfLine(at)).trimEnd().length));
    }
  }
  return out;
}

/** How long the text or the letter is that begins here. */
function textFrom(code: string, at: number): number {
  const raw = sticky(RAW, code, at);
  if (raw) return code.indexOf(`)${raw[1]}"`, at) + raw[1]!.length + 2 - at;
  return sticky(QUOTED, code, at)![0].length;
}
