import { lineIn } from '../files.ts';
import { fail, type Spot } from '../problem.ts';
import { toBytes } from '../lex.ts';
import { withFormat } from './microbit/core.ts';
import { Bytes, era, Float, small, type Value } from './value.ts';

/** A piece of an f-string: text, or something to work out. */
export type FToken = string | { code: string; at: Spot; show: 0 | 1 | 2; form?: FToken[] };

export interface Token extends Spot {
  /** `line` ends a statement, `in` and `out` begin and end a block. */
  kind: 'name' | 'word' | 'number' | 'text' | 'fstring' | 'sign' | 'line' | 'in' | 'out' | 'end';
  text: string;
  value?: Value;
  parts?: FToken[];
}

export const KEYWORDS = new Set('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield'.split(' '));
const SIGNS = ['**=', '//=', '>>=', '<<=', '...', '->', ':=', '==', '!=', '<=', '>=', '<<', '>>', '**', '//', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '@=', '<>', '&&', '||', '+', '-', '*', '/', '%', '@', '&', '|', '^', '~', '<', '>', '(', ')', '[', ']', '{', '}', ',', ':', '.', ';', '='];
const PARTNER: Record<string, string> = { '(': ')', '[': ']', '{': '}' };
const ESCAPES: Record<string, string> = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', a: '\x07', b: '\b', f: '\f', v: '\v' };

const START = /[\p{L}_]/u;
const NAME = /[\p{L}_][\p{L}\p{N}\p{M}_]*/uy;
const NUMBER = /0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|(?:\d[\d_]*)?\.\d[\d_]*(?:[eE][+-]?\d+)?|\d[\d_]*\.?(?:[eE][+-]?\d+)?/y;
const TEXT = /([rRbBuUfF]{0,2})('''|"""|'|")/y;

/** Cuts a program into tokens. `line` and `col` say where it starts when it is a part of something larger. */
export function tokens(source: string, line = 1, col = 1): Token[] {
  const code = source.replace(/\r\n?/g, '\n');
  const out: Token[] = [];
  /** The blank space at the start of the blocks we are in. */
  const blocks = [''];
  const open: Token[] = [];
  let i = 0;
  let start = 1 - col;
  const spot = (from: number, length: number): Spot => ({ line, col: from - start + 1, length: Math.max(1, length) });
  const add = (kind: Token['kind'], text: string, from: number, length: number, more: Partial<Token> = {}): void => void out.push({ kind, text, ...spot(from, length), ...more });
  const inside = col > 1 || lineIn(line) > 1;

  /** Reads the blank space at the start of a line. */
  const margin = (): void => {
    const from = i;
    while (code[i] === ' ' || code[i] === '\t' || code[i] === '\f') i++;
    const c = code[i];
    if (c === undefined || c === '\n' || c === '#') return;
    const space = code.slice(from, i);
    const top = blocks.at(-1)!;
    if (space === top) return;
    const at = spot(from, Math.max(1, i - from));
    if (space.startsWith(top)) {
      blocks.push(space);
      add('in', '', from, i - from);
      return;
    }
    if (!top.startsWith(space)) fail(at, 'Bu satırın başında boşluk ve sekme (Tab) karışmış. Hepsinde aynısını kullan: her basamak için 4 boşluk.', 'Spaces and tabs are mixed at the start of this line. Use the same everywhere: 4 spaces for every step.');
    while (blocks.at(-1)!.length > space.length) {
      blocks.pop();
      add('out', '', i, 1);
    }
    if (blocks.at(-1) !== space) fail(at, 'Bu satırın başındaki boşluk üstteki satırların hiçbirine uymuyor. Aynı bloktaki satırlar aynı hizada başlamalı.', 'The space at the start of this line fits none of the lines above. Lines of the same block start at the same place.');
  };

  if (!inside) margin();
  while (i < code.length) {
    const c = code[i]!;
    if (c === '\n') {
      if (!open.length && out.length && !['line', 'in', 'out'].includes(out.at(-1)!.kind)) add('line', '', i, 1);
      i++;
      line++;
      start = i;
      if (!open.length) margin();
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\f' || c === '\u00a0' || c === '\ufeff') {
      i++;
      continue;
    }
    if (c === '#') {
      while (i < code.length && code[i] !== '\n') i++;
      continue;
    }
    if (c === '\\') {
      const rest = /^[ \t]*\n/.exec(code.slice(i + 1));
      if (!rest) fail(spot(i, 1), 'Ters bölü (\\) yalnızca satırın en sonunda durabilir; satır aşağıda devam eder.', 'A backslash (\\) can only stand at the very end of a line; the line goes on below.');
      i += 1 + rest[0].length;
      line++;
      start = i;
      continue;
    }
    TEXT.lastIndex = i;
    const text = TEXT.exec(code);
    if (text && /^(|[rbuf]|rb|br|rf|fr)$/i.test(text[1]!)) {
      readText(text[1]!.toLowerCase(), text[2]!);
      continue;
    }
    if (START.test(String.fromCodePoint(code.codePointAt(i)!))) {
      NAME.lastIndex = i;
      const word = NAME.exec(code)![0];
      add(KEYWORDS.has(word) ? 'word' : 'name', word, i, word.length);
      i += word.length;
      continue;
    }
    if (/\d/.test(c) || (c === '.' && /\d/.test(code[i + 1] ?? ''))) {
      readNumber();
      continue;
    }
    readSign(c);
  }
  if (open.length) {
    const o = open.at(-1)!;
    fail(o, `Bu parantez kapanmamış: ${o.text} için bir ${PARTNER[o.text]!} eksik.`, `This bracket was never closed: a ${PARTNER[o.text]!} is missing for ${o.text}`);
  }
  if (out.length && !['line', 'out'].includes(out.at(-1)!.kind)) add('line', '', i, 1);
  for (let n = blocks.length; n > 1; n--) add('out', '', i, 1);
  add('end', '', i, 1);
  return out;

  function readNumber(): void {
    NUMBER.lastIndex = i;
    const word = NUMBER.exec(code)![0];
    const after = /^[\p{L}\p{N}_]+/u.exec(code.slice(i + word.length))?.[0];
    if (after === 'j' || after === 'J') fail(spot(i, word.length + 1), 'Karmaşık sayılar (j) burada çalışmaz.', 'Complex numbers (j) do not work here.');
    if (after) fail(spot(i, word.length + after.length), `"${word}${after}" bir sayı değil. Bir ad ise harfle başlamalı.`, `"${word}${after}" is no number. If it is a name, it has to start with a letter.`);
    const plain = word.replace(/_/g, '');
    const value = /^0[xXbBoO]/.test(plain) ? small(BigInt(plain.toLowerCase())) : /[.eE]/.test(plain) ? new Float(Number(plain)) : small(BigInt(plain));
    add('number', word, i, word.length, { value });
    i += word.length;
  }

  function readSign(c: string): void {
    if (code.startsWith('//', i) || code.startsWith('/*', i)) {
      const last = out.at(-1);
      if (!last || ['line', 'in', 'out'].includes(last.kind)) fail(spot(i, 2), "Python'da notlar # ile başlar, // ile değil.", 'In Python notes start with #, not with //.');
    }
    const at = spot(i, 1);
    if (/[“”„‟″‘’‚′]/.test(c)) fail(at, 'Bu, süslü bir tırnak. Programda düz tırnak kullan: " ya da \'.', 'This is a curly quote. Programs need straight ones: " or \'.');
    if (/[×·]/.test(c)) fail(at, 'Çarpma işareti * ile yazılır.', 'Multiplication is written with *.');
    if (/[−–—]/.test(c)) fail(at, 'Bu, uzun bir çizgi. Eksi işareti için klavyedeki - tuşunu kullan.', 'This is a long dash. Use the - key for minus.');
    const sign = SIGNS.find((s) => code.startsWith(s, i));
    if (sign === '&&' || sign === '||') fail(spot(i, 2), `Python'da ${sign} yerine "${sign === '&&' ? 'and' : 'or'}" yazılır.`, `Python writes "${sign === '&&' ? 'and' : 'or'}" instead of ${sign}.`);
    if (sign === '<>') fail(spot(i, 2), 'Eşit değil işareti != ile yazılır.', 'Not equal is written !=');
    if (!sign) {
      if (c === '!') fail(at, 'Python\'da ! yerine "not" yazılır.', 'Python writes "not" instead of !');
      fail(at, `Bu işaret Python'da kullanılmaz: ${String.fromCodePoint(code.codePointAt(i)!)}`, `Python does not use this sign: ${String.fromCodePoint(code.codePointAt(i)!)}`);
    }
    add('sign', sign, i, sign.length);
    i += sign.length;
    if (PARTNER[sign]) open.push(out.at(-1)!);
    else if (sign === ')' || sign === ']' || sign === '}') {
      const from = open.pop();
      if (!from) fail(at, `Bu parantez fazla: ${sign} hiç açılmamış.`, `This bracket is too much: ${sign} was never opened.`);
      if (PARTNER[from.text] !== sign) fail(at, `Burada ${PARTNER[from.text]!} olmalı, ${sign} değil: ${from.line}. satırdaki ${from.text} kapanmadı.`, `This has to be ${PARTNER[from.text]!}, not ${sign}: the ${from.text} in line ${from.line} is still open.`);
    }
  }

  /** The place behind the brace that closes this one. Quotes in between are texts of their own. */
  function behind(from: number): number {
    let quote = '';
    for (let j = from, deep = 0; j < code.length && code[j] !== '\n'; j++) {
      const c = code[j]!;
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '{') deep++;
      else if (c === '}' && --deep === 0) return j + 1;
    }
    return from + 1;
  }

  /** Reads a text up to its closing quote. */
  function readText(prefix: string, quote: string): void {
    const from = i;
    const first = spot(i, prefix.length + quote.length);
    const firstLine = line;
    const raw = prefix.includes('r');
    const bytes = prefix.includes('b');
    i += prefix.length + quote.length;
    const body = i;
    for (;;) {
      const c = code[i];
      if (c === undefined || (c === '\n' && quote.length === 1)) {
        const name = quote.length === 3 ? quote : quote === '"' ? '"' : "'";
        line = firstLine;
        fail(first, `Bu metin kapanmamış: sonunda ${name} eksik.`, `This text was never closed: a ${name} is missing at its end.`);
      }
      if (code.startsWith(quote, i)) break;
      // Since Python 3.12 the same quotes may stand again between the braces of an f-string.
      if (c === '{' && era.three && prefix.includes('f')) {
        if (code[i + 1] === '{') i += 2;
        else i = behind(i);
        continue;
      }
      if (c === '\\') i++;
      if (code[i] === '\n') {
        line++;
        start = i + 1;
      }
      i++;
    }
    const inner = code.slice(body, i);
    i += quote.length;
    const token: Token = { kind: 'text', text: quote, ...first, length: line === firstLine ? i - from : first.length };
    if (prefix.includes('f') && era.school) {
      const better = withFormat(quote, raw, pieces(inner, true, firstLine, first.col));
      const short = better.length < 80 && !better.includes('\n');
      line = firstLine;
      fail(token, `micro:bit'in MicroPython'u başında f olan metinleri bilmez. ${short ? `Şöyle yaz: ${better}` : 'Onun yerine format kullan, örneğin: "Derece: {}".format(t)'}`, `The MicroPython of the micro:bit has no f-strings. ${short ? `Write it like this: ${better}` : 'Use format instead, for example "Degrees: {}".format(t)'}`);
    }
    if (prefix.includes('f')) out.push({ ...token, kind: 'fstring', parts: pieces(inner, raw, firstLine, first.col + prefix.length + quote.length) });
    else if (bytes) out.push({ ...token, value: new Bytes(Uint8Array.from(raw ? toBytes(inner) : unescape(inner, true), (ch) => ch.charCodeAt(0))) });
    else out.push({ ...token, value: raw ? inner : unescape(inner, false, first) });
  }
}

/** Signs that programs call by their name in Unicode: "\\N{DEGREE SIGN}". There are far too many to know all of them. */
const NAMED: Record<string, string> = { 'DEGREE SIGN': '°', 'DEGREE CELSIUS': '℃', 'DEGREE FAHRENHEIT': '℉', 'MICRO SIGN': 'µ', 'GREEK SMALL LETTER MU': 'μ', 'GREEK SMALL LETTER PI': 'π', 'GREEK CAPITAL LETTER OMEGA': 'Ω', 'OHM SIGN': 'Ω', 'PLUS-MINUS SIGN': '±', 'SUPERSCRIPT TWO': '²', 'SUPERSCRIPT THREE': '³', 'EURO SIGN': '€', BULLET: '•', 'MIDDLE DOT': '·', 'EN DASH': '\u2013', 'EM DASH': '\u2014', 'NO-BREAK SPACE': '\u00a0', 'FULL BLOCK': '█', 'LIGHT SHADE': '░', 'BLACK CIRCLE': '●', 'WHITE CIRCLE': '○', 'BLACK HEART SUIT': '♥', 'CHECK MARK': '✓', 'HEAVY CHECK MARK': '✔', 'LEFTWARDS ARROW': '←', 'UPWARDS ARROW': '↑', 'RIGHTWARDS ARROW': '→', 'DOWNWARDS ARROW': '↓', SNOWMAN: '☃', 'BLACK SUN WITH RAYS': '☀', CLOUD: '☁' };

/** Puts the real characters in the place of \n and the like. */
function unescape(text: string, bytes: boolean, at?: Spot): string {
  if (!text.includes('\\')) return bytes ? toBytes(text) : text;
  if (era.three && !bytes) {
    text = text.replace(/((?:^|[^\\])(?:\\\\)*)\\N\{([^}]*)\}/g, (_, before: string, name: string) => {
      const sign = NAMED[name.toUpperCase()];
      return sign === undefined && at ? fail(at, `Coff "${name}" adını bilmiyor. İşaretin kendisini tırnağın içine yaz.`, `Coff does not know the name "${name}". Write the sign itself into the quotes.`) : `${before}${sign}`;
    });
  }
  const whole = text.replace(/\\(?:\n|x([\da-fA-F]{2})|u([\da-fA-F]{4})|U([\da-fA-F]{8})|([0-7]{1,3})|([\s\S]))|[^\\]+/g, (all, hex?: string, u?: string, big?: string, octal?: string, one?: string) => {
    if (all[0] !== '\\') return bytes ? toBytes(all) : all;
    if (hex) return String.fromCharCode(parseInt(hex, 16));
    if (octal) return String.fromCharCode(parseInt(octal, 8) & (bytes ? 255 : 511));
    if (bytes && (u || big)) return all;
    if (u || big) return String.fromCodePoint(Math.min(0x10ffff, parseInt((u ?? big)!, 16)));
    if (one === undefined) return '';
    return ESCAPES[one] ?? `\\${bytes ? toBytes(one) : one}`;
  });
  return whole;
}

/** Splits the inside of an f-string at its braces. */
function pieces(text: string, raw: boolean, line: number, col: number, nested = false): FToken[] {
  const out: FToken[] = [];
  let plain = '';
  let i = 0;
  const flush = (): void => {
    if (plain) out.push(raw ? plain : unescape(plain, false, { line, col, length: 1 }));
    plain = '';
  };
  /** Line and column of a place in the text. */
  const place = (at: number, length: number): Spot => {
    const before = text.slice(0, at).split('\n');
    return { line: line + before.length - 1, col: (before.length === 1 ? col : 1) + before.at(-1)!.length, length: Math.max(1, length) };
  };
  while (i < text.length) {
    const c = text[i]!;
    if ((c === '{' || c === '}') && text[i + 1] === c && !nested) {
      plain += c;
      i += 2;
      continue;
    }
    if (c === '}') fail(place(i, 1), 'f metninde } tek başına durmaz. Ekranda } görmek istiyorsan iki kez yaz: }}', 'A } cannot stand alone in an f-string. To show one, write it twice: }}');
    // The brackets of \N{DEGREE SIGN} belong to the name of the sign.
    const named = era.three && !raw && c === '{' && /(^|[^\\])(\\\\)*\\N$/.test(plain) ? text.indexOf('}', i) : -1;
    if (named > 0) {
      plain += text.slice(i, named + 1);
      i = named + 1;
      continue;
    }
    if (c !== '{') {
      plain += c;
      i++;
      continue;
    }
    flush();
    const open = i++;
    const from = i;
    let depth = 0;
    let quote = '';
    for (; i < text.length; i++) {
      const d = text[i]!;
      if (quote) {
        if (d === quote) quote = '';
      } else if (d === '"' || d === "'") quote = d;
      else if ('([{'.includes(d)) depth++;
      else if (depth && ')]}'.includes(d)) depth--;
      else if (!depth && (d === '}' || d === ':' || (d === '!' && text[i + 1] !== '='))) break;
    }
    if (i >= text.length) fail(place(open, 1), 'f metninde { açılmış ama } ile kapanmamış.', 'The f-string opens { but never closes it with }');
    let code = text.slice(from, i);
    const at = place(from, code.length);
    if (!code.trim()) fail(place(open, i - open + 1), 'f metninde { } arasına bir ad ya da hesap yazılır.', 'Between { and } of an f-string stands a name or a calculation.');
    let show: 0 | 1 | 2 = 0;
    // f"{x=}" shows the name and the value.
    if (/[^=!<>]=\s*$/.test(code)) {
      out.push(code);
      code = code.replace(/=\s*$/, '');
      if (text[i] === '}') show = 1;
    }
    if (text[i] === '!') {
      const how = text[i + 1];
      if (how !== 'r' && how !== 's' && !(how === 'a' && era.three)) fail(place(i, 2), 'Ünlemden sonra r ya da s gelir: {ad!r}', 'After the exclamation mark comes r or s: {name!r}');
      show = how === 's' ? 2 : 1;
      i += 2;
    }
    let form: FToken[] | undefined;
    if (text[i] === ':') {
      const begin = ++i;
      let deep = 0;
      for (; i < text.length && (deep || text[i] !== '}'); i++) deep += text[i] === '{' ? 1 : text[i] === '}' ? -1 : 0;
      const spec = place(begin, 1);
      form = pieces(text.slice(begin, i), raw, spec.line, spec.col, true);
    }
    if (text[i] !== '}') fail(place(open, 1), 'f metninde { açılmış ama } ile kapanmamış.', 'The f-string opens { but never closes it with }');
    i++;
    out.push({ code, at, show, ...(form && { form }) });
  }
  flush();
  return out;
}
