/** Something that a program gives a name. */
export interface Named {
  name: string;
  kind: 'function' | 'class' | 'macro' | 'variable' | 'type';
  /** How it is written there: `int level(int raw)`. */
  way: string;
  /** The class it belongs to. */
  of?: string;
  /** What a class is made of: `Print` in `class Panel : public Print`. */
  from?: string;
  /** Where the name stands. */
  at: number;
  /** Written out here, and not only announced. */
  whole: boolean;
  /** Only its own class may use it. */
  closed?: true;
}

/** The same letters, but comments and texts are empty: whatever stands in them is no code. */
export const blank = (source: string, python: boolean): string =>
  source.replace(python ? /("""|''')[\s\S]*?(?:\1|$)|#[^\n]*|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?/g : /\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'/g, (t) => t.replace(/[^\n]/g, ' '));

const NO_TYPE = /^(?:return|else|delete|new|case|goto|using|typedef|throw|if|for|while|switch|do)\b/;
/** Kinds of numbers, so that `int raw` is told from the 13 of an object that is made on the spot. */
const TYPED = /^(?:const\s+)?(?:(?:unsigned|signed|long|short|int|char|bool|boolean|byte|word|float|double|String|size_t|u?int\d+_t|void|auto)\b|[\w:]+(?:<.*>)?\s*[&*]+\s*\w*$|[\w:]+(?:<.*>)?\s+\w+)/;
const tidy = (words: string): string => words.replace(/\s+/g, ' ').trim();

/** What an Arduino program names outside of its functions, in the order in which it stands there. It may be half written. */
export function outline(source: string): Named[] {
  const out: Named[] = [];
  const bare = blank(source, false).replace(/^[ \t]*#(?:[^\n\\]|\\\n|\\)*/gm, (line, at: number) => {
    const m = /^([ \t]*#[ \t]*define[ \t]+)(\w+)(\([^)]*\))?/.exec(line);
    if (m) out.push({ name: m[2]!, kind: 'macro', way: `${m[2]}${m[3] ?? ''}`, at: at + m[1]!.length, whole: true });
    return line.replace(/[^\n]/g, ' ');
  });
  /** What the brackets that are open belong to. A class has a name, a function none. */
  const open: ({ cls: string; closed: boolean } | 'body' | 'plain')[] = [];
  let start = 0;
  const here = () => open.at(-1) ?? 'plain';
  const put = (n: Omit<Named, 'of'>): void => {
    const o = here();
    out.push({ ...n, ...(typeof o === 'object' && { of: o.cls, ...(o.closed && { closed: true as const }) }) });
  };
  /** Reads what stands between two signs. True when a block follows that names more. */
  const read = (end: number, block: boolean): (typeof open)[number] => {
    const o = here();
    if (o === 'body') return 'body';
    let from = start;
    for (let m; (m = /^\s*(public|private|protected)\s*:(?!:)/.exec(bare.slice(from, end))); from += m[0].length) if (typeof o === 'object') o.closed = m[1] !== 'public';
    const words = bare.slice(from, end);
    const lead = /^\s*(?:template\s*<(?:[^<>]|<[^<>]*>)*>\s*)?/.exec(words)![0].length;
    const said = words.slice(lead);
    const at = from + lead;
    const cls = /^(class|struct|union)\s+(\w+)\s*(?:final\s*)?(?::\s*(?:public|private|protected)?\s*([\w:]+)[^]*)?$/.exec(said);
    if (cls) {
      if (block) put({ name: cls[2]!, kind: 'class', way: cls[2]!, at: at + said.indexOf(cls[2]!, cls[1]!.length), whole: true, ...(cls[3] && { from: cls[3] }) });
      return block ? { cls: cls[2]!, closed: cls[1] === 'class' } : 'plain';
    }
    const enumed = /^enum\s+(?:(?:class|struct)\s+)?(\w+)/.exec(said);
    if (enumed) {
      put({ name: enumed[1]!, kind: 'type', way: `enum ${enumed[1]}`, at: at + enumed[0].length - enumed[1]!.length, whole: true });
      return 'body';
    }
    if (/^enum\b/.test(said)) return 'body';
    if (block && (/^(?:inline\s+)?namespace\b/.test(said) || /^extern\s*$/.test(said))) return 'plain';
    const second = /^(?:typedef\b[^]*?(\w+)\s*(?:\[[^\]]*\]\s*)?|using\s+(\w+)\s*=[^]*)$/.exec(said);
    if (second) {
      const name = (second[1] ?? second[2])!;
      put({ name, kind: 'type', way: name, at: at + (second[1] ? said.lastIndexOf(name) : said.indexOf(name, 5)), whole: true });
      return 'body';
    }
    // `Motor::Motor(int pin) : _pin(pin)`, `static int level(int raw)`, `bool operator<(const Point& o) const`
    const call = /(?:(\w+)\s*(?:<[^<>()]*>)?\s*::\s*)?(~?\w+|operator\s*[^\s\w(]+|operator\s*\(\s*\))\s*\(/.exec(said);
    const set = /(?<![=!<>+\-*/%&|^])=(?!=)/.exec(said)?.index ?? Infinity;
    if (call && call.index < set && !NO_TYPE.test(said) && !(typeof o === 'object' && /\(\s*\*/.test(said))) {
      const name = call[2]!.replace(/\s+/g, '');
      const first = call.index + call[0].length;
      const close = closing(said, first - 1);
      const list = said.slice(first, close < 0 ? undefined : close);
      const before = said.slice(0, call.index).trim();
      const owner = call[1] ?? (typeof o === 'object' ? o.cls : undefined);
      const maker = name === owner || name === `~${owner}`;
      if ((before && /[\w>&*]$/.test(before)) || maker) {
        // `Motor left(5, 6);` makes an object.
        const thing = !block && !maker && typeof o !== 'object' && list.trim() !== '' && !parts(list).every((p) => TYPED.test(p.trim()) || p.trim() === '...');
        const place = at + call.index + call[0].lastIndexOf(call[2]!);
        const way = tidy(`${maker ? '' : `${before.replace(/\b(?:static|inline|virtual|explicit|extern|IRAM_ATTR|ICACHE_RAM_ATTR)\b\s*/g, '')} `}${name}(${list})`);
        const n: Named = { name, kind: thing ? 'variable' : 'function', way: thing ? tidy(`${before} ${name}`) : way, at: place, whole: block || thing };
        if (call[1]) out.push({ ...n, of: call[1] });
        else put(n);
      }
      return 'body';
    }
    // `const int LEDS[] = {1, 2}`, `int a = 1, b`
    const left = said.slice(0, Math.min(set, said.length)).replace(/\{[^]*$/, '');
    const v = /^((?:[\w:]+(?:\s*<[^;]*>)?[\s&*]+)+)(\w+)\s*(?:\[[^\]]*\]\s*)*(?::\s*\d+\s*)?(?:,[^]*)?$/.exec(left);
    if (v && !NO_TYPE.test(said)) put({ name: v[2]!, kind: 'variable', way: tidy(`${v[1]}${v[2]}`), at: at + v[1]!.length, whole: !/^extern\b/.test(said) });
    return 'body';
  };
  let round = 0;
  for (let i = 0; i < bare.length; i++) {
    const c = bare[i];
    if (c === '(') round++;
    else if (c === ')') round = Math.max(0, round - 1);
    else if (c === '{') {
      if (round) {
        // A list as a value of a call.
        const end = closing(bare, i);
        if (end < 0) break;
        i = end;
        continue;
      }
      open.push(read(i, true));
      start = i + 1;
    } else if (c === '}') {
      open.pop();
      start = i + 1;
      round = 0;
    } else if (c === ';') {
      if (!round) read(i, false);
      round = 0;
      start = i + 1;
    }
  }
  return out;
}

/** Where the bracket at a place closes, or -1. */
export function closing(text: string, at: number): number {
  let deep = 0;
  for (let i = at; i < text.length; i++) {
    if ('([{'.includes(text[i]!)) deep++;
    else if (')]}'.includes(text[i]!) && --deep === 0) return i;
  }
  return -1;
}

/** The parts between commas, without looking into brackets. */
export function parts(list: string): string[] {
  const out = [''];
  let deep = 0;
  for (const c of list) {
    if ('([{<'.includes(c)) deep++;
    else if (')]}>'.includes(c)) deep--;
    if (c === ',' && !deep) out.push('');
    else out[out.length - 1] += c;
  }
  return out;
}

/** The same for a program in MicroPython: its functions, classes with what is in them, and the names of the file itself. */
export function outlineOfPython(source: string): Named[] {
  const out: Named[] = [];
  let at = 0;
  let inside: { name: string; indent: number; body?: number } | undefined;
  for (const line of blank(source, true).split('\n')) {
    const indent = line.length - line.trimStart().length;
    if (line.trim()) {
      if (inside && indent <= inside.indent) inside = undefined;
      if (inside) inside.body ??= indent;
      const direct = indent === 0 || indent === inside?.body;
      const m = /^\s*(?:(class)|(?:async\s+)?(def))\s+([\p{L}_][\p{L}\p{N}_]*)([^\n]*)/u.exec(line);
      const v = direct ? /^\s*([\p{L}_][\p{L}\p{N}_]*)\s*(?::[^=]+)?=(?!=)/u.exec(line) : null;
      const of = inside && direct && indent > 0 ? { of: inside.name } : {};
      if (m && direct) {
        const name = m[3]!;
        const from = m[1] && /^\s*\(\s*([\p{L}\p{N}_.]+)/u.exec(m[4]!)?.[1];
        out.push({ name, kind: m[1] ? 'class' : 'function', way: name + m[4]!.replace(/\s*(?:->.*)?:\s*$/, ''), at: at + line.indexOf(name, indent + (m[1] ? 5 : 3)), whole: true, ...of, ...(from && { from }) });
        if (m[1]) inside = { name, indent };
      } else if (v) out.push({ name: v[1]!, kind: 'variable', way: v[1]!, at: at + indent, whole: true, ...of });
    }
    at += line.length + 1;
  }
  return out;
}
