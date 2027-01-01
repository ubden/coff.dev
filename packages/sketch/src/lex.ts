import { fail, type Spot } from './problem.ts';

export type TokenKind = 'name' | 'number' | 'text' | 'char' | 'op' | 'end';

export interface Token extends Spot {
  kind: TokenKind;
  text: string;
  /** Number or character code. */
  value?: number;
  /** Written with a point or an exponent. */
  float?: boolean;
  /** Letters behind a number: u, l, ul, f. */
  suffix?: string;
  /** Contents of a text, one character for each byte. */
  bytes?: string;
  /** Where the token before this one ends, on its own line. A missing semicolon belongs there. */
  after?: Spot;
  /** A struct below `#pragma pack(1)`. */
  tight?: boolean;
}

interface Macro {
  params?: string[];
  body: Token[];
}

export interface Lexed {
  tokens: Token[];
  /** Headers in the order they are included. */
  includes: { name: string; at: Spot }[];
  /** Names that `#define` gave a meaning. */
  macros: ReadonlySet<string>;
}

const OPS = ['<<=', '>>=', '...', '->', '++', '--', '<<', '>>', '<=', '>=', '==', '!=', '&&', '||', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '::', '+', '-', '*', '/', '%', '=', '<', '>', '!', '~', '&', '|', '^', '?', ':', ';', ',', '.', '(', ')', '[', ']', '{', '}', '#'];
/** C++ has words for these signs too: `if (dark and late)`. */
const SPOKEN = new Map([['and', '&&'], ['or', '||'], ['not', '!']]);
const BRACKETS: Record<string, string> = { ')': '(', ']': '[', '}': '{' };
const ESCAPES: Record<string, number> = { n: 10, t: 9, r: 13, '0': 0, '\\': 92, "'": 39, '"': 34, a: 7, b: 8, f: 12, v: 11, '?': 63, e: 27 };

/** One character for each byte of the UTF-8 text. */
export const toBytes = (text: string): string => (/^[\x00-\x7f]*$/.test(text) ? text : Array.from(new TextEncoder().encode(text), (b) => String.fromCharCode(b)).join(''));

export const fromBytes = (bytes: string): string => (/^[\x00-\x7f]*$/.test(bytes) ? bytes : new TextDecoder().decode(Uint8Array.from(bytes, (c) => c.charCodeAt(0))));

/** The same for a sentence of ours that has words of a program in it. Its own letters stay as they are. */
export const readable = (words: string): string => words.replace(/(?:[\xc2-\xdf][\x80-\xbf]|[\xe0-\xef][\x80-\xbf]{2}|[\xf0-\xf4][\x80-\xbf]{3})+/g, fromBytes);

/** Splits one line of code, or a whole program without directives. `line` counts on from the given number. */
function scan(code: string, line: number, out: Token[], col0 = 1): void {
  let i = 0;
  let start = 0;
  const spot = (from: number, length: number): Spot => ({ line, col: from - start + (start ? 1 : col0), length: Math.max(1, length) });
  const newLine = (at: number) => {
    line++;
    start = at + 1;
  };
  while (i < code.length) {
    const c = code[i]!;
    if (c === '\n') {
      newLine(i++);
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\r' || c === '\uFEFF' || c === '\u00a0') {
      i++;
      continue;
    }
    if (c === '\\' && /^\\\r?\n/.test(code.slice(i, i + 3))) {
      i++;
      continue;
    }
    if (c === '/' && code[i + 1] === '/') {
      while (i < code.length && code[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && code[i + 1] === '*') {
      const at = spot(i, 2);
      const end = code.indexOf('*/', i + 2);
      if (end < 0) fail(at, 'Bu açıklama kapanmıyor. Sonuna */ yaz.', 'This comment never ends. Write */ after it.');
      for (; i < end + 2; i++) if (code[i] === '\n') newLine(i);
      continue;
    }
    if (/[A-Za-z_$]/.test(c)) {
      const word = /^[\w$]+/.exec(code.slice(i, i + 200))![0];
      // Raw texts carry whole web pages in ESP32 programs.
      if (word === 'R' && code[i + 1] === '"') {
        const open = /^R"([^()\\ ]{0,16})\(/.exec(code.slice(i, i + 24));
        const end = open ? code.indexOf(`)${open[1]}"`, i) : -1;
        if (!open || end < 0) fail(spot(i, 2), 'Bu metin kapanmıyor.', 'This text never ends.');
        const text = code.slice(i + open[0].length, end);
        out.push({ kind: 'text', text: '"', bytes: toBytes(text), ...spot(i, 2) });
        const stop = end + open[1]!.length + 2;
        for (; i < stop; i++) if (code[i] === '\n') newLine(i);
        continue;
      }
      const sign = SPOKEN.get(word);
      out.push(sign ? { kind: 'op', text: sign, ...spot(i, word.length) } : { kind: 'name', text: word, ...spot(i, word.length) });
      i += word.length;
      continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(code[i + 1] ?? ''))) {
      const m = /^(0[xX][\da-fA-F']+|0[bB][01']+|(?:\d[\d']*)?\.?\d*(?:[eE][+-]?\d+)?)([uUlLfF]*)/.exec(code.slice(i, i + 80))!;
      const digits = m[1]!.replace(/'/g, '');
      const at = spot(i, m[0].length);
      const next = code[i + m[0].length] ?? '';
      if (/[\w]/.test(next)) {
        const all = /^[\w.]+/.exec(code.slice(i, i + 80))![0];
        fail(spot(i, all.length), `"${all}" bir sayı değil. Adlar rakamla başlayamaz.`, `"${all}" is no number. A name cannot start with a digit.`);
      }
      const hex = /^0[xXbB]/.test(digits);
      const float = !hex && /[.eE]/.test(digits);
      const octal = !hex && !float && /^0[0-7]+$/.test(digits);
      out.push({ kind: 'number', text: m[0], value: octal ? parseInt(digits, 8) : Number(digits), float, suffix: m[2]!.toLowerCase(), ...at });
      i += m[0].length;
      continue;
    }
    if (c === '"' || c === "'") {
      const from = i++;
      let bytes = '';
      for (;;) {
        const d = code[i];
        if (d === undefined || d === '\n') fail(spot(from, i - from), c === '"' ? 'Metnin sonundaki " işareti eksik.' : "Harfin sonundaki ' işareti eksik.", c === '"' ? 'The text has no " at its end.' : "The character has no ' at its end.");
        if (d === c) break;
        if (d === '\\') {
          const e = code[i + 1] ?? '';
          const hex = /^x([\da-fA-F]{1,2})/.exec(code.slice(i + 1, i + 4));
          const octal = /^[0-7]{1,3}/.exec(code.slice(i + 1, i + 4));
          const uni = /^u([\da-fA-F]{4})/.exec(code.slice(i + 1, i + 6));
          if (e === '\n' || e === '\r') {
            i += e === '\r' ? 3 : 2;
            newLine(i - 1);
          } else if (hex) {
            bytes += String.fromCharCode(parseInt(hex[1]!, 16));
            i += 1 + hex[0].length;
          } else if (uni) {
            bytes += toBytes(String.fromCharCode(parseInt(uni[1]!, 16)));
            i += 6;
          } else if (octal) {
            bytes += String.fromCharCode(parseInt(octal[0], 8) & 255);
            i += 1 + octal[0].length;
          } else {
            bytes += e in ESCAPES ? String.fromCharCode(ESCAPES[e]!) : toBytes(e);
            i += 2;
          }
          continue;
        }
        const whole = String.fromCodePoint(code.codePointAt(i)!);
        bytes += toBytes(whole);
        i += whole.length;
      }
      i++;
      const at = spot(from, i - from);
      if (c === '"') out.push({ kind: 'text', text: '"', bytes, ...at });
      else {
        if (!bytes) fail(at, 'Tek tırnakların arasında bir harf olmalı.', 'There has to be a character between the single quotes.');
        if (bytes.length > 1) fail(at, "Tek tırnağın içine tek harf yazılır. Metinler için \" kullan. (ç, ğ, ı, ö, ş, ü iki bayttır.)", 'Single quotes hold one character. Use " for texts.');
        out.push({ kind: 'char', text: "'", value: bytes.charCodeAt(0), ...at });
      }
      continue;
    }
    const op = OPS.find((o) => code.startsWith(o, i));
    if (!op) {
      const curly = '“”„‘’'.includes(c);
      fail(spot(i, 1), curly ? `Bu tırnak (${c}) programda olmaz. Düz " yaz.` : `"${c}" işareti programda bir anlama gelmez.`, curly ? `This quote (${c}) does not work in a program. Write a straight ".` : `The sign "${c}" means nothing in a program.`);
    }
    out.push({ kind: 'op', text: op, ...spot(i, op.length) });
    i += op.length;
  }
}

/** Splits a program into words, numbers and signs. Follows #define and #if on the way. */
export function lex(code: string, known: Record<string, string> = {}): Lexed {
  const tokens: Token[] = [];
  const macros = new Map<string, Macro>();
  const own = new Set<string>();
  const includes: Lexed['includes'] = [];
  const lines = code.replace(/\r\n?/g, '\n').split('\n');
  for (const [name, value] of Object.entries(known)) {
    const body: Token[] = [];
    scan(value, 0, body);
    // `bitSet(v, n)` takes values, `ESP32` does not.
    const [word, params] = name.split('(');
    macros.set(word!, params ? { params: params.slice(0, -1).split(/, */), body } : { body });
  }

  const expand = (list: Token[], busy: ReadonlySet<string>): Token[] => {
    const out: Token[] = [];
    for (let i = 0; i < list.length; i++) {
      const t = list[i]!;
      const macro = t.kind === 'name' && !busy.has(t.text) ? macros.get(t.text) : undefined;
      if (!macro) {
        out.push(t);
        continue;
      }
      let body = macro.body;
      if (macro.params) {
        if (list[i + 1]?.text !== '(') {
          out.push(t);
          continue;
        }
        const args: Token[][] = [[]];
        let depth = 0;
        let j = i + 1;
        for (; j < list.length; j++) {
          const a = list[j]!;
          if (a.kind === 'op' && '([{'.includes(a.text)) if (depth++ === 0) continue;
          if (a.kind === 'op' && ')]}'.includes(a.text)) if (--depth === 0) break;
          if (a.text === ',' && depth === 1) args.push([]);
          else args.at(-1)!.push(a);
        }
        if (depth) fail(t, `"${t.text}(" için kapatan parantez yok.`, `"${t.text}(" has no closing bracket.`);
        const given = args.map((a) => expand(a, busy));
        body = body.flatMap((b) => {
          const n = b.kind === 'name' ? macro.params!.indexOf(b.text) : -1;
          return n < 0 ? [b] : (given[n] ?? []);
        });
        i = j;
      }
      // The words of a macro stand where it is used: that is the line people know.
      const here = body.map((b) => ({ ...b, line: t.line, col: t.col, length: t.length }));
      out.push(...expand(here, new Set([...busy, t.text])));
    }
    return out;
  };

  /** For each open #if: does its present part count, did any part count yet? */
  const ifs: { on: boolean; done: boolean; at: Spot }[] = [];
  const on = () => ifs.every((f) => f.on);
  const test = (list: Token[], at: Spot): boolean => {
    const plain: Token[] = [];
    for (let i = 0; i < list.length; i++) {
      if (list[i]!.text !== 'defined') {
        plain.push(list[i]!);
        continue;
      }
      const name = list[list[i + 1]?.text === '(' ? i + 2 : i + 1];
      plain.push({ ...list[i]!, kind: 'number', text: '', value: name && macros.has(name.text) ? 1 : 0 });
      i += list[i + 1]?.text === '(' ? 3 : 1;
    }
    return !!constant(expand(plain, new Set()), at);
  };

  let held: Token[] = [];
  let tight = false;
  for (let n = 0; n < lines.length; n++) {
    const m = /^\s*#\s*(\w*)\s*(.*)$/.exec(lines[n]!);
    if (!m) {
      if (!on()) continue;
      // A run of plain lines is scanned as one, so that comments may span lines.
      const from = n;
      while (n + 1 < lines.length && !(/^\s*#/.test(lines[n + 1]!) && !openComment(lines.slice(from, n + 1).join('\n')))) n++;
      const first = held.length;
      scan(lines.slice(from, n + 1).join('\n'), from + 1, held);
      if (tight) for (const t of held.slice(first)) if (t.text === 'struct') t.tight = true;
      continue;
    }
    const at: Spot = { line: n + 1, col: lines[n]!.indexOf('#') + 1, length: lines[n]!.trim().length };
    let rest = m[2]!;
    while (rest.endsWith('\\') && n + 1 < lines.length) rest = `${rest.slice(0, -1)} ${lines[++n]!}`;
    const words: Token[] = [];
    const word = m[1]!;
    if (word === 'include') {
      if (!on()) continue;
      const name = /^[<"]([^>"]+)[>"]/.exec(rest)?.[1];
      if (!name) fail(at, 'Kütüphane böyle eklenir: #include <Servo.h>', 'A library is added like this: #include <Servo.h>');
      includes.push({ name, at });
      continue;
    }
    // #pragma pack(push, 1) … #pragma pack(pop): structs without gaps.
    const pack = word === 'pragma' && on() ? /^pack\s*\(([^)]*)\)/.exec(rest)?.[1]!.replace(/\s/g, '') : undefined;
    if (pack !== undefined && pack !== 'push') tight = /^(push,)?1$/.test(pack);
    if (word === 'pragma' || word === 'error' || word === 'warning' || word === 'line' || word === '') continue;
    scan(rest, at.line, words, lines[at.line - 1]!.indexOf(rest) + 1);
    if (word === 'ifdef' || word === 'ifndef') {
      const yes = on() && macros.has(words[0]?.text ?? '') === (word === 'ifdef');
      ifs.push({ on: yes, done: yes || !on(), at });
    } else if (word === 'if') {
      const yes = on() && test(words, at);
      ifs.push({ on: yes, done: yes || !on(), at });
    } else if (word === 'elif' || word === 'else' || word === 'endif') {
      const last = ifs.pop();
      if (!last) fail(at, `Bu #${word} için bir #if yok.`, `This #${word} has no #if.`);
      if (word === 'endif') continue;
      const yes = !last.done && on() && (word === 'else' || test(words, at));
      ifs.push({ on: yes, done: last.done || yes, at });
    } else if (!on()) continue;
    else if (word === 'define') {
      const name = words[0];
      if (name?.kind !== 'name') fail(at, '#define böyle yazılır: #define LED_PIN 8', '#define is written like this: #define LED_PIN 8');
      // The bracket belongs to the macro only when no space stands before it.
      const params = rest[name.text.length] === '(' ? [] as string[] : undefined;
      let body = words.slice(1);
      if (params) {
        const end = body.findIndex((t) => t.text === ')');
        for (const t of body.slice(1, end)) if (t.kind === 'name') params.push(t.text);
        body = body.slice(end + 1);
      }
      if (body[0]?.text === '=' || body.at(-1)?.text === ';') {
        const sign = body[0]?.text === '=' ? '=' : ';';
        fail(sign === '=' ? body[0]! : body.at(-1)!, `#define satırında "${sign}" olmaz. Doğrusu: #define ${name.text} ${body.filter((t) => t.text !== '=' && t.text !== ';').map((t) => t.text).join(' ')}`, `A #define line has no "${sign}". Write: #define ${name.text} ${body.filter((t) => t.text !== '=' && t.text !== ';').map((t) => t.text).join(' ')}`);
      }
      tokens.push(...expand(held, new Set()));
      held = [];
      macros.set(name.text, params ? { params, body } : { body });
      own.add(name.text);
    } else if (word === 'undef') {
      tokens.push(...expand(held, new Set()));
      held = [];
      macros.delete(words[0]?.text ?? '');
    } else fail(at, `"#${word}" bilinmiyor.`, `"#${word}" is unknown.`);
  }
  if (ifs.length) fail(ifs.at(-1)!.at, 'Bu #if için bir #endif yok.', 'This #if has no #endif.');
  tokens.push(...expand(held, new Set()));
  brackets(tokens);
  for (let i = 1; i < tokens.length; i++) {
    const last = tokens[i - 1]!;
    tokens[i]!.after = { line: last.line, col: last.col + last.length, length: 1 };
  }
  const last = tokens.at(-1);
  const end: Spot = last ? { line: last.line, col: last.col + last.length, length: 1 } : { line: 1, col: 1, length: 1 };
  tokens.push({ kind: 'end', text: '', ...end, after: end });
  return { tokens, includes, macros: own };
}

/** True when a comment is still open at the end of these lines. */
function openComment(code: string): boolean {
  const rest = code.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '');
  return rest.includes('/*') || (/R"[^()\\ ]{0,16}\(/.test(rest) && !/\)[^()\\ ]{0,16}"/.test(rest));
}

/** Finds a bracket without its partner. The indentation often shows where it is missing. */
function brackets(tokens: Token[]): void {
  const open: Token[] = [];
  /** `= {`: values and no block. A semicolon ends them, whatever the brackets below look like. */
  const values = new Set<Token>();
  const never = (t: Token): never => {
    const missing = Object.keys(BRACKETS).find((k) => BRACKETS[k] === t.text)!;
    return fail(t, `Bu "${t.text}" kapanmıyor: "${missing}" eksik.`, `This "${t.text}" is never closed: a "${missing}" is missing.`);
  };
  for (const [i, t] of tokens.entries()) {
    if (t.kind !== 'op') continue;
    if (t.text === ';' && values.has(open.at(-1)!)) never(open.at(-1)!);
    if (t.text === '{' && tokens[i - 1]?.text === '=') values.add(t);
    if ('([{'.includes(t.text)) open.push(t);
    else if (t.text in BRACKETS) {
      const last = open.pop();
      if (last?.text === BRACKETS[t.text]) continue;
      // `delay(5));` has one too many. It does not mean that the block around it is never closed.
      if (!last || (t.text !== '}' && !open.some((o) => o.text === BRACKETS[t.text]))) fail(t, `Fazladan bir "${t.text}" var. Bunun açılan bir eşi yok.`, `There is one "${t.text}" too many. Nothing opens it.`);
      never(last);
    }
  }
  const last = open.at(-1);
  if (last) never(last);
}

/** Works out the condition of an #if. */
function constant(list: Token[], at: Spot): number {
  let i = 0;
  const order: Record<string, number> = { '||': 1, '&&': 2, '|': 3, '^': 4, '&': 5, '==': 6, '!=': 6, '<': 7, '>': 7, '<=': 7, '>=': 7, '<<': 8, '>>': 8, '+': 9, '-': 9, '*': 10, '/': 10, '%': 10 };
  const one = (): number => {
    const t = list[i++];
    if (!t) return fail(at, 'Bu #if satırı eksik.', 'This #if line is not complete.');
    if (t.text === '!') return one() ? 0 : 1;
    if (t.text === '-') return -one();
    if (t.text === '~') return ~one();
    if (t.text === '(') {
      const v = all(0);
      i++;
      return v;
    }
    if (t.kind === 'number' || t.kind === 'char') return t.value!;
    // A name without a meaning counts as 0. Its arguments are skipped.
    if (list[i]?.text === '(') {
      for (let depth = 0; i < list.length; i++) {
        if (list[i]!.text === '(') depth++;
        if (list[i]!.text === ')' && --depth === 0) break;
      }
      i++;
    }
    return 0;
  };
  const all = (least: number): number => {
    let a = one();
    for (;;) {
      const op = list[i]?.text ?? '';
      const rank = order[op];
      if (!rank || rank <= least) return a;
      i++;
      const b = all(rank);
      a = Number(
        { '||': a || b, '&&': a && b, '|': a | b, '^': a ^ b, '&': a & b, '==': a === b, '!=': a !== b, '<': a < b, '>': a > b, '<=': a <= b, '>=': a >= b, '<<': a << b, '>>': a >> b, '+': a + b, '-': a - b, '*': a * b, '/': b ? Math.trunc(a / b) : 0, '%': b ? a % b : 0 }[op],
      );
    }
  };
  return all(0);
}
