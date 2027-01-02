import type { Text } from '@coff/catalog';
import { isApp, LIBRARIES } from '@coff/sketch';
import type { Change, Pieces } from './types.ts';

/** Puts the pieces of a block into a program: each where it belongs, nothing twice, no name taken by two things. */

/** What the pieces have to know about the board and the person. */
export interface Way {
  python: boolean;
  /** Names of slots with the pin as a program writes it. */
  pins: ReadonlyMap<string, string>;
  /** Numbers behind the names of a board: A0, SDA. */
  names: Readonly<Record<string, number>>;
  /** Other names that nothing new may have. */
  taken?: readonly string[];
  /** Is the value of this constant a pin? The place is that of its value in the program. */
  isPin(name: string, at: number): boolean;
  /** Constants that a person fills in. When they are there already, they stay as they are. */
  own: readonly string[];
  /** The lines of the loop go to its start. */
  first: boolean;
}

/** Lines of the block as they stand in the program afterwards. */
export interface Put {
  where: keyof Pieces;
  text: string;
}

export interface Woven {
  code: string;
  changes: Change[];
  cursor: number;
  puts: Put[];
  /** Milliseconds that the loop of the program stands still in each round. */
  waits: number;
}

const C_WORDS = /(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))|(R"([^()\\ ]*)\([\s\S]*?\)\3"|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)/g;
const PY_WORDS = /(#[^\n]*)|([rbuf]{0,2}"""[\s\S]*?(?:"""|$)|[rbuf]{0,2}'''[\s\S]*?(?:'''|$)|"(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?)/g;

/** The same letters with empty places where comments and texts stand, so that brackets and names can be counted. */
export function mask(code: string, python: boolean): string {
  const bare = code.replace(python ? PY_WORDS : C_WORDS, (all, note: string | undefined) => (note === undefined ? all[0]! + all.slice(1, -1).replace(/[\s\S]/g, ' ') + (all.length > 1 ? all.at(-1)! : '') : all.replace(/[^\n]/g, ' ')));
  return python ? bare : bare.replace(/^[^\S\n]*#(?:[^\n]*\\\r?\n)*[^\n]*/gm, (line) => line.replace(/[^\n]/g, ' '));
}

/** Without comments and needless spaces: two lines that do the same look the same. */
function plain(code: string, python: boolean): string {
  const text = code.replace(python ? PY_WORDS : C_WORDS, (all, note: string | undefined) => (note === undefined ? all : ' '));
  const parts = python ? text.split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/) : text.split(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')/);
  return parts.map((p, i) => (i % 2 ? p : p.replace(python ? /[^\S\n]+/g : /\s+/g, ' ').replace(/ ?([^\w\s]) ?/g, '$1'))).join('').trim();
}

/** Every name in the code that is not part of an object: `arm` in `arm.write(5)`, but not `write`. */
function eachName(code: string, python: boolean, take: (name: string, at: number) => void): void {
  const bare = mask(code, python);
  const deep = python ? depths(bare) : undefined;
  for (const m of bare.matchAll(/(?<![\w$])[A-Za-z_]\w*/g)) {
    const before = bare.slice(0, m.index).trimEnd();
    if (/(?:\.|->)$/.test(before) && !/\.\.\.$/.test(before)) continue;
    // `freq=50` between brackets names a value of the function that is called.
    if (deep?.[m.index] && /[(,]$/.test(before) && /^\s*=(?!=)/.test(bare.slice(m.index + m[0].length))) continue;
    take(m[0], m.index);
  }
}

/** How many brackets are open at each letter. */
function depths(bare: string): number[] {
  let deep = 0;
  return [...bare].map((c) => ('([{'.includes(c) ? deep++ : ')]}'.includes(c) ? --deep : deep));
}

function rename(code: string, python: boolean, names: ReadonlyMap<string, string>): string {
  if (!names.size) return code;
  let [out, done] = ['', 0];
  eachName(code, python, (name, at) => {
    const now = names.get(name);
    if (now === undefined) return;
    out += code.slice(done, at) + now;
    done = at + name.length;
  });
  return out + code.slice(done);
}

/** Comments behind the lines stay in their column when the names in front of them have grown. */
function inLine(text: string, before: string): string {
  if (text === before) return text;
  const old = before.split('\n');
  return text
    .split('\n')
    .map((l, i) => l.replace(/(\S)( {3,})(\/\/|#)/, (_, a: string, gap: string, b: string) => a + ' '.repeat(Math.max(2, gap.length - (l.length - old[i]!.length))) + b))
    .join('\n');
}

const namesIn = (code: string, python: boolean): Set<string> => {
  const out = new Set<string>();
  eachName(code, python, (n) => out.add(n));
  return out;
};

/** A command with its comments. */
interface Line {
  text: string;
  /** Where the command itself begins, and where it ends with the comment behind it. */
  from: number;
  to: number;
  /** Names that it brings into the program. */
  makes: string[];
  /** A value that never changes, or one that nobody changes. */
  fixed?: { name: string; value: string; at: number };
  /** An object of a library with what it was made from. */
  thing?: { name: string; of: string; with: string };
  fn?: string;
}

// ---- C++

const NO_TYPE = /^(?:return|if|else|for|while|do|switch|case|break|continue|goto|delete|throw|new|using|typedef)$/;
const VALUE = /^((?:(?:static|const|constexpr|volatile|unsigned|signed)\s+)*)([A-Za-z_][\w:]*(?:<[^;=]*?>)?)(?:\s+(?:long|int|char|short)\b)*(?:\s*[*&]+\s*|\s+)([A-Za-z_]\w*)\s*(?=[=;,([{]|$)/;

let classes: Set<string> | undefined;
/** A text, a time, a color: objects that only hold a value. Each block keeps its own. */
const HOLDS = /^(?:String|StreamString|DateTime|TimeSpan|IPAddress|File|Dir|Json\w+|JSONVar|GFXcanvas\d+)$/;
/** Names of the classes that stand for a part or a connection, from all libraries. */
const isClass = (name: string): boolean => (classes ??= new Set(Object.values(LIBRARIES).flatMap((l) => Object.keys(l.classes ?? {})).filter((c) => !HOLDS.test(c)))).has(name);

/** What stands between the bracket at this place and its partner. */
function inside(bare: string, open: number): number {
  let deep = 0;
  for (let i = open; i < bare.length; i++) {
    if ('([{'.includes(bare[i]!)) deep++;
    else if (')]}'.includes(bare[i]!) && --deep === 0) return i;
  }
  return -1;
}

/** Commands that stand side by side, one after the other. `shift`: where the text begins in the program. */
function readLines(code: string, shift = 0): Line[] {
  const noNotes = code.replace(C_WORDS, (all, note: string | undefined) => (note === undefined ? all : all.replace(/[^\n]/g, ' ')));
  const bare = mask(code, false);
  const out: Line[] = [];
  let [start, deep] = [0, 0];
  const end = (at: number): void => {
    // The comment on the same line belongs to it.
    const rest = /^[^\S\n]*(?:\/\/[^\n]*|\/\*[^\n]*?\*\/[^\S\n]*(?=\n|$))?/.exec(code.slice(at))![0];
    const to = at + (/^[^\S\n]*(?:$|\n)/.test(bare.slice(at + rest.length)) ? rest.length : 0);
    const gap = /^(?:[^\S\n]*\n)*/.exec(code.slice(start))![0].length;
    const from = start + bare.slice(start, at).search(/\S/);
    out.push(told({ text: code.slice(start + gap, to).trimEnd(), from: shift + from, to: shift + to, makes: [] }, noNotes.slice(start, at).trim(), bare.slice(start, at).trim(), shift + from));
    start = to;
  };
  for (let i = 0; i < bare.length; i++) {
    const c = bare[i]!;
    if (!deep && /#/.test(noNotes[i]!) && /(?:^|\n)[^\S\n]*$/.test(noNotes.slice(0, i))) {
      let stop = i;
      do stop = code.indexOf('\n', stop + 1);
      while (stop > 0 && /\\\r?$/.test(code.slice(i, stop)));
      if (stop < 0) stop = code.length;
      const gap = /^(?:[^\S\n]*\n)*/.exec(code.slice(start))![0].length;
      const words = noNotes.slice(i, stop).trim();
      const m = /^#\s*define\s+([A-Za-z_]\w*)\s+(.+)$/.exec(words);
      const at = shift + i + (m ? words.length - m[2]!.length : 0);
      out.push({ text: code.slice(start + gap, stop).trimEnd(), from: shift + i, to: shift + stop, makes: m ? [m[1]!] : [], ...(m && { fixed: { name: m[1]!, value: m[2]!.trim(), at } }) });
      start = i = stop;
      continue;
    }
    if ('([{'.includes(c)) deep++;
    else if (c === ')' || c === ']') deep--;
    else if (c === '}' && --deep === 0) {
      const next = /^\s*(\w+|[^\s\w])?/.exec(bare.slice(i + 1))![1] ?? '';
      const first = /^\s*(\w*)/.exec(bare.slice(start))![1]!;
      if (/^(?:[;,).]|else|catch)$/.test(next) || (first === 'do' && next === 'while')) continue;
      end(i + 1);
    } else if (c === ';' && deep === 0) end(i + 1);
  }
  // A comment at the end stays with the last command.
  const rest = code.slice(start).trimEnd();
  if (rest.trim()) {
    const last = out.at(-1);
    if (last && !mask(rest, false).trim()) {
      last.text += rest;
      last.to = shift + start + rest.length;
    } else if (last || mask(rest, false).trim()) end(code.trimEnd().length);
  }
  return out;
}

/** Finds out what a command brings. */
function told(line: Line, all: string, bare: string, at: number): Line {
  // `void IRAM_ATTR onPress()`, `RTC_DATA_ATTR int starts`: this word is neither the type nor the name. All places stay as they are.
  const words = all.replace(/^\w+_ATTR\b/, (w) => 'static'.padEnd(w.length)).replace(/(?<=^[\w\s*&]+\s)\w+_ATTR\b/, (w) => ' '.repeat(w.length));
  const list = /^enum(?:\s+class)?\s*(\w*)[^{]*\{([^}]*)\}/.exec(words);
  if (list) return { ...line, makes: [...(list[1] ? [list[1]] : []), ...list[2]!.split(',').map((n) => n.split('=')[0]!.trim()).filter(Boolean)] };
  const kind = /^(?:struct|class|union)\s+(\w+)/.exec(words);
  if (kind) return { ...line, makes: [kind[1]!] };
  const m = VALUE.exec(words);
  if (!m || NO_TYPE.test(m[2]!)) return line;
  const [head, , type, name] = m as unknown as [string, string, string, string];
  const rest = words.slice(head.length);
  const made: Line = { ...line, makes: [name] };
  if (rest[0] === '(' && /\}$/.test(bare)) return { ...made, fn: name };
  const set = /^=\s*([\s\S]*?);?$/.exec(rest);
  if (set && !/^\s*\{/.test(set[1]!)) made.fixed = { name, value: set[1]!.trim(), at: at + head.length + rest.indexOf(set[1]!) };
  if (isClass(type)) {
    const from = /^(?:=\s*\w+\s*)?[({]/.exec(rest);
    const open = from ? head.length + from[0].length - 1 : -1;
    made.thing = { name, of: type, with: open < 0 ? '' : words.slice(open + 1, inside(bare, open)).trim() };
  }
  return made;
}

/** Calls of a method of an object, with what stands in the brackets. */
function calls(code: string, name: string, method: string, python: boolean): string[] {
  const bare = mask(code, python);
  return [...bare.matchAll(new RegExp(`(?<![\\w.])${name}\\s*\\.\\s*(?:${method})\\s*\\(`, 'g'))].map((m) => {
    const open = m.index + m[0].length - 1;
    return code.slice(open + 1, inside(bare, open));
  });
}

interface Body {
  /** Behind the bracket that opens it, and the bracket that closes it. */
  from: number;
  to: number;
}

/** What a sketch is made of, as far as it matters here. */
function readSketch(code: string) {
  const lines = readLines(code);
  const bodyOf = (name: string): Body | undefined => {
    const line = lines.find((l) => l.fn === name);
    if (!line) return undefined;
    const bare = mask(code, false);
    const open = bare.indexOf('{', bare.indexOf(')', line.from));
    return { from: open + 1, to: inside(bare, open) };
  };
  return { lines, setup: bodyOf('setup'), loop: bodyOf('loop') };
}

/** With one step of the program's own width in place of two or four spaces. */
function indented(text: string, step: string, width: number, base: string): string {
  return text
    .split('\n')
    .map((l) => {
      if (!l.trim()) return '';
      const spaces = /^ */.exec(l)![0].length;
      return base + step.repeat(Math.floor(spaces / width)) + ' '.repeat(spaces % width) + l.trimStart();
    })
    .join('\n');
}

/** The first line of a body that is pushed in tells how far. A single space stands in front of `public:`. */
export const stepOf = (code: string, python: boolean): string => /\n(\t| {2,8})\S/.exec(mask(code, python))?.[1] ?? (python ? '    ' : '  ');

const has = (text: string | undefined): text is string => !!text?.trim();

/** Commands that a program needs only once, whichever block brings them. */
const ONCE = /^(?:Serial|Wire|SPI|SPIFFS|LittleFS|server)\.begin\(/;

interface Piece extends Change {
  /** Letters of the insertion in front of the place where the cursor should stand. */
  mark?: number;
  /** A paragraph: how many line ends it wants above and below. */
  room?: [above: number, under: number];
}

const endsAbove = (text: string): number => (/(?:\n[^\S\n]*)*$/.exec(text)![0].match(/\n/g)?.length ?? 0);
const endsUnder = (text: string): number => (/^(?:[^\S\n]*\n)*/.exec(text)![0].match(/\n/g)?.length ?? 0);

/** Collects changes and tells them in the order of the text. */
class Changes {
  private readonly list: Piece[] = [];
  private readonly code: string;
  constructor(code: string) {
    this.code = code;
  }
  add(from: number, insert: string, to = from, mark?: number): void {
    if (insert || to > from) this.list.push({ from, to, insert, ...(mark !== undefined && { mark }) });
  }
  /** Lines of their own at the top level, with room above and below unless it is there already. */
  put(at: number, insert: string, room: [number, number], mark?: number): void {
    this.list.push({ from: at, to: at, insert, room, ...(mark !== undefined && { mark }) });
  }
  done(): { code: string; changes: Change[]; cursor: number } {
    const { code } = this;
    const out: Piece[] = [];
    let under = 0;
    const close = () => {
      const last = out.at(-1);
      if (last && under && code.slice(last.to).trim()) last.insert += '\n'.repeat(Math.max(0, under - endsUnder(code.slice(last.to))));
      under = 0;
    };
    for (const c of [...this.list].sort((a, b) => a.from - b.from)) {
      const last = out.at(-1);
      const joined = last && last.from === c.from && last.to === c.from;
      if (!joined) close();
      const above = c.room ? (joined ? Math.max(under, c.room[0]) : code.slice(0, c.from).trim() ? Math.max(0, c.room[0] - endsAbove(code.slice(0, c.from))) : 0) : 0;
      const insert = '\n'.repeat(above) + c.insert;
      const mark = c.mark === undefined ? undefined : c.mark + above;
      if (joined) {
        if (mark !== undefined) last.mark = last.insert.length + mark;
        last.insert += insert;
        last.to = c.to;
      } else out.push({ from: c.from, to: c.to, insert, ...(mark !== undefined && { mark }) });
      under = c.room?.[1] ?? 0;
    }
    close();
    let [now, done, cursor] = ['', 0, 0];
    for (const c of out) {
      now += code.slice(done, c.from);
      if (c.mark !== undefined) cursor = now.length + c.mark;
      now += c.insert;
      done = c.to;
    }
    now += code.slice(done);
    const changes = out.map(({ from, to, insert }) => ({ from, to, insert }));
    // A program ends with a line end.
    if (!now.endsWith('\n')) {
      const last = changes.at(-1);
      if (last && last.to === code.length) last.insert += '\n';
      else changes.push({ from: code.length, to: code.length, insert: '\n' });
      now += '\n';
    }
    return { code: now, changes, cursor };
  }
}

/** Finds the values behind names: `SERVO_PIN` → `9`. */
class Values {
  private readonly known = new Map<string, string>();
  private readonly python: boolean;
  private readonly names: Way['names'];
  constructor(lines: readonly Line[], code: string, python: boolean, names: Way['names']) {
    this.python = python;
    this.names = names;
    const bare = mask(code, python);
    for (const { fixed } of lines) {
      if (!fixed) continue;
      // Something that is set again somewhere is no constant.
      const sets = [...bare.matchAll(new RegExp(`(?<![\\w.])${fixed.name}\\s*(?:=(?!=)|\\+\\+|--|[-+*/%&|^]=|<<=|>>=)|(?:\\+\\+|--)\\s*${fixed.name}\\b`, 'g'))].length;
      if (sets <= 1) this.known.set(fixed.name, fixed.value);
    }
  }
  /** A text in which two commands that do the same are the same. */
  of(text: string): string {
    let now = text;
    for (let i = 0; i < 4; i++) {
      const next = rename(now, this.python, this.known);
      if (next === now) break;
      now = next;
    }
    return rename(plain(now, this.python), this.python, new Map(Object.entries(this.names).map(([k, v]) => [k, String(v)])));
  }
  isFixed = (name: string): boolean => this.known.has(name);
}

/** The first of these is a beginning of the other: what is missing has its usual value. */
function agree(a: string, b: string): boolean {
  if (!a || !b) return a === b;
  const [x, y] = [a.split(','), b.split(',')];
  return x.slice(0, y.length).every((v, i) => v === y[i]);
}

/** A name that is free: arm2, LED1_2. */
const numbered = (name: string, n: number): string => (/\d$/.test(name) ? `${name}_${n}` : `${name}${n}`);

/** Names for what is new. All names of a block that are taken get the same number. */
function freshNames(fresh: ReadonlySet<string>, taken: ReadonlySet<string>): Map<string, string> {
  const clash = [...fresh].filter((n) => taken.has(n));
  for (let n = 2; clash.length; n++) if (clash.every((c) => !taken.has(numbered(c, n)) && !fresh.has(numbered(c, n)))) return new Map(clash.map((c) => [c, numbered(c, n)]));
  return new Map();
}

interface Parts {
  top: Line[];
  setup: Line[];
  loop: Line[];
  below: Line[];
}

/** Takes over what the program has already, and gives new names to the rest. */
function join(code: string, mine: Line[], start: readonly Line[], parts: Parts, way: Way): { parts: Parts; kept: Set<string> } {
  const { python } = way;
  const values = new Values(mine, code, python, way.names);
  let { top, setup, loop, below } = parts;
  const before = [...top, ...setup, ...loop, ...below];
  const theirs = new Values(top, before.map((l) => l.text).join('\n'), python, {});
  const names = new Map<string, string>();
  const now = (text: string) => inLine(rename(text, python, names), text);
  /** A command of the block with the values of its own names, to hold against the program. */
  const same = (text: string) => values.of(theirs.of(text));
  const drop = (line: Line) => void (top = top.filter((l) => l !== line));
  const kept = new Set<string>();

  // Pins: a constant for the same pin does the work.
  for (const [slot, pin] of way.pins) {
    const line = top.find((l) => l.fixed?.name === slot);
    const there = line && mine.find((l) => l.fixed && l.makes.length === 1 && !kept.has(l.fixed.name) && values.isFixed(l.fixed.name) && values.of(l.fixed.value) === values.of(pin) && way.isPin(l.fixed.name, l.fixed.at));
    if (!there) continue;
    names.set(slot, there.fixed!.name);
    kept.add(there.fixed!.name);
    drop(line);
  }

  // Objects of a library that speak to the same part.
  const all = plain(code, python);
  const twin = (name: string): Line | undefined => mine.find((l) => l.makes.includes(name) && values.of(l.text) === same(top.find((x) => x.makes.includes(name))!.text));
  const about = new Set<string>();
  for (const line of [...top]) {
    const made = line.thing;
    if (!made) continue;
    // Lists such as the rows and columns of a keypad: only their names stand in the brackets.
    const lists = [...namesIn(made.with, python)].filter((n) => top.some((l) => l.makes.includes(n) && !theirs.isFixed(n)));
    const there = mine.find((l) => {
      if (l.thing?.of !== made.of || !agree(same(made.with), values.of(l.thing.with)) || !lists.every(twin)) return false;
      if (made.with) return true;
      // Nothing in its brackets says which part it is: then its first command does.
      const [how] = setup.flatMap((s) => calls(s.text, made.name, 'begin|attach|init|setup', python));
      return !how?.trim() || calls(code, l.thing.name, 'begin|attach|init|setup', python).some((c) => agree(same(how), values.of(c)));
    });
    if (!there) continue;
    names.set(made.name, there.thing!.name);
    kept.add(there.thing!.name);
    for (const n of namesIn(made.with, python)) about.add(n);
    drop(line);
  }

  // What a person has filled in, types, and what belongs to an object that is there. Other values are set for each block.
  for (const line of [...top]) {
    const [name] = line.makes;
    if (!name || line.thing) continue;
    const type = !python && /^(?:enum|struct|class|union)\b/.test(plain(line.text, false));
    const there = mine.find((l) => l.makes.includes(name));
    if (!there || !(way.own.includes(name) || ((type || about.has(name)) && twin(name)))) continue;
    kept.add(name);
    drop(line);
  }

  // A second network, a second start of the serial line: once is enough.
  const connected = python ? /\bnetwork\.WLAN\(/.test(all) : /\bWiFi\.(?:softAP|begin|mode)\(/.test(all);
  if (connected) {
    const radio = top.concat(setup).find((l) => /\bnetwork\.WLAN\(/.test(plain(l.text, python)))?.makes[0];
    const about = (l: Line) => (python ? radio !== undefined && namesIn(l.text, true).has(radio) : /\bWiFi\.(?!localIP|softAPIP)/.test(plain(l.text, false)) || /\bWiFi\.(?:localIP|softAPIP)/.test(plain(l.text, false)));
    top = top.filter((l) => !about(l));
    setup = setup.filter((l) => !about(l));
  }
  // arm.write(90) for a second motor looks like the line that is there, but it speaks of something new.
  const added = new Set(top.flatMap((l) => (l.makes.length === 1 && theirs.isFixed(l.makes[0]!) ? [] : l.makes)));
  const speaks = (text: string, of: ReadonlySet<string>) => [...namesIn(text, python)].some((n) => of.has(n));
  for (const l of below) if (speaks(l.text, added) || !mine.some((o) => o.makes[0] === l.makes[0] && values.of(o.text) === same(l.text))) for (const n of l.makes) added.add(n);
  const done = new Set(start.map((l) => values.of(l.text)));
  setup = setup.filter((l) => {
    const text = plain(l.text, python);
    const once = !python && ONCE.exec(plain(now(l.text), false));
    if (once && all.includes(once[0])) return false;
    return !done.has(same(l.text)) || speaks(l.text, added) || l.makes.length > 0 || /^(?:delay|time\.sleep\w*|sleep\w*)\(/.test(text);
  });
  // `server.handleClient();` for a server that is shared.
  loop = loop.filter((l) => {
    const [owner] = /^(\w+)\.\w+\(\);?$/.exec(plain(l.text, python))?.slice(1) ?? [];
    return !(owner && names.has(owner) && all.includes(plain(now(l.text), python))) && !(owner && kept.has(owner) && all.includes(plain(l.text, python)));
  });

  // What only the lines needed that are gone now.
  const used = () => namesIn([...top, ...setup, ...loop, ...below].map((l) => l.text).join('\n'), python);
  const once = (name: string) => [...top, ...setup, ...loop, ...below].filter((l) => namesIn(l.text, python).has(name)).length === 1;
  const gone = before.filter((l) => ![...top, ...setup, ...loop, ...below].includes(l));
  if (used().size) for (const line of [...top]) if (line.fixed && line.makes.length === 1 && once(line.makes[0]!) && gone.some((l) => namesIn(l.text, python).has(line.makes[0]!))) drop(line);

  // Functions that are there word by word and speak of nothing that is new.
  const newOnes = () => new Set([...top, ...setup, ...loop].flatMap((l) => l.makes));
  let shared = below.filter((l) => mine.some((o) => o.makes[0] === l.makes[0] && values.of(o.text) === same(l.text)));
  for (let i = -1; i !== shared.length; ) {
    i = shared.length;
    const fresh = new Set([...newOnes(), ...below.filter((l) => !shared.includes(l)).flatMap((l) => l.makes)]);
    shared = shared.filter((l) => ![...namesIn(l.text, python)].some((n) => fresh.has(n)));
  }
  below = below.filter((l) => !shared.includes(l));

  const fresh = new Set([...newOnes(), ...below.flatMap((l) => l.makes)]);
  // The names of #define do not stand in the masked program.
  const defined = python ? [] : [...code.matchAll(/^[^\S\n]*#\s*define\s+(\w+)/gm)].map((m) => m[1]!);
  for (const [a, b] of freshNames(fresh, new Set([...namesIn(code, python), ...defined, ...(way.taken ?? [])]))) names.set(a, b);
  const changed = (lines: Line[]) => lines.map((l) => ({ ...l, text: now(l.text), makes: l.makes.map((m) => names.get(m) ?? m) }));
  return { parts: { top: changed(top), setup: changed(setup), loop: changed(loop), below: changed(below) }, kept };
}

const textOf = (lines: readonly Line[], gap = '\n'): string => lines.map((l) => l.text).join(gap);
/** The blank lines of the block between its commands are kept. */
const lay = (lines: readonly Line[], original: string, gap: string): string => {
  let out = '';
  for (const [i, l] of lines.entries()) out += (i ? (original.includes(`\n\n${firstRow(l.text)}`) ? '\n\n' : gap) : '') + l.text;
  return out;
};
const firstRow = (text: string): string => text.split('\n')[0]!;

function weaveSketch(code: string, pieces: Pieces, way: Way): Woven {
  const { lines, setup, loop } = readSketch(code);
  const inSetup = setup ? readLines(code.slice(setup.from, setup.to), setup.from) : [];
  const firstFn = lines.find((l) => l.fn);
  // What is declared behind the first function comes too late for the lines at the top.
  const early = lines.filter((l) => !firstFn || l.from < firstFn.from || l.fn);
  const { parts } = join(code, early, inSetup, { top: readLines(pieces.top ?? ''), setup: readLines(pieces.setup ?? ''), loop: readLines(pieces.loop ?? ''), below: readLines(pieces.below ?? '') }, way);
  const step = stepOf(code, false);
  const changes = new Changes(code);
  const puts: Put[] = [];

  // #include
  const there = [...code.matchAll(/^[^\S\n]*#\s*include\s*[<"]([^>"\n]+)[>"][^\n]*/gm)];
  const missing = (pieces.include ?? []).filter((h) => !there.some((m) => m[1] === h));
  const head = /^(?:\s*(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)[^\S\n]*\n)+(?=[^\S\n]*(?:\n|void\b))/.exec(code)?.[0].length ?? 0;
  if (missing.length) {
    const text = missing.map((h) => `#include <${h}>`).join('\n');
    puts.push({ where: 'include', text });
    // An #include between #if and #endif is not for everybody.
    const last = there.filter((m) => !openIf(code.slice(0, m.index))).at(-1);
    if (last) changes.put(last.index + last[0].length, text, [1, 1]);
    else changes.put(head, text, [2, 2]);
  }

  // Constants and objects
  const top = lay(parts.top, pieces.top ?? '', '\n');
  if (has(top)) {
    puts.push({ where: 'top', text: top });
    let at = code.trimEnd().length;
    if (firstFn) {
      // The comments right above the function belong to it, unless they are the title of the whole program.
      const above = /(?:^|\n)((?:[^\S\n]*(?:\/\/[^\n]*|\/\*(?:(?!\*\/)[\s\S])*\*\/)[^\S\n]*\n)+)[^\S\n]*$/.exec(code.slice(0, firstFn.from));
      at = above && firstFn.from - above[1]!.length > 0 ? firstFn.from - above[1]!.length - (/[^\S\n]*$/.exec(code.slice(0, firstFn.from))![0].length) : code.lastIndexOf('\n', firstFn.from) + 1;
    }
    changes.put(at, top, [2, 2], 0);
  }

  // setup() and loop()
  let waits = 0;
  const body = (name: 'setup' | 'loop', where: Body | undefined, first: Line[], rest: Line[], original: string): void => {
    const all = [...first, ...rest];
    const words = lay(all, original, '\n');
    if (has(words)) puts.push({ where: name, text: words });
    const text = has(words) ? indented(words, step, 2, step) : '';
    if (!where) {
      const opening = `void ${name}() {\n`;
      changes.put(code.trimEnd().length, `${opening}${text}${text ? '\n' : ''}}`, [2, 2], text ? opening.length + step.length : undefined);
      return;
    }
    if (!text) return;
    const inner = code.slice(where.from, where.to);
    const commands = readLines(inner, where.from);
    const close = /[^\S\n]*$/.exec(code.slice(0, code.lastIndexOf('\n', where.to) + 1 + /^[^\S\n]*/.exec(code.slice(code.lastIndexOf('\n', where.to) + 1))![0].length))![0];
    const idle = name === 'loop' && commands.length > 0 && commands.every((c) => /^delay\([^()]*\);$/.test(plain(c.text, false)));
    if (name === 'loop' && !idle) waits = commands.reduce((s, c) => s + [...plain(c.text, false).matchAll(/\bdelay\((\d+)\)/g)].reduce((a, m) => a + Number(m[1]), 0), 0);
    if (idle || !commands.length) {
      // An empty body, or one that only waits: the comments stay.
      const behind = idle ? 0 : /^[^\S\n]*\/\/[^\n]*(?=\n)/.exec(inner)?.[0].length ?? 0;
      const notes = idle ? commands.map((c) => c.text.split('\n').filter((l) => /^\s*\/\//.test(l)).join('\n')).filter(Boolean).join('\n') : inner.slice(behind).replace(/^[^\S\n]*\n/, '').trimEnd();
      changes.add(where.from + behind, `\n${notes ? `${notes}\n` : ''}${text}\n${inner.includes('\n') ? close : ''}`, where.to, 1 + (notes ? notes.length + 1 : 0) + step.length);
      return;
    }
    // Behind a `return` nothing is reached.
    const early = name === 'loop' && (way.first || /\breturn\s*;/.test(mask(inner, false)));
    const end = where.from + inner.trimEnd().length;
    // A body on one line gets lines of its own now.
    const closing = inner.slice(inner.trimEnd().length).includes('\n') ? '' : '\n';
    const stop = closing ? where.to : end;
    if (name === 'setup') {
      const [a, b] = [first, rest].map((l) => (l.length ? indented(textOf(l), step, 2, step) : ''));
      if (a) changes.add(where.from, `\n${a}`, where.from, step.length + 1);
      if (b) changes.add(end, `\n${b}${closing}`, stop, step.length + 1);
    } else if (early) changes.add(where.from, `\n${text}\n`, where.from, step.length + 1);
    else changes.add(end, `\n\n${text}${closing}`, stop, 2 + step.length);
  };
  const isSerial = (l: Line) => /^Serial\.begin\(/.test(plain(l.text, false));
  body('setup', setup, parts.setup.filter(isSerial), parts.setup.filter((l) => !isSerial(l)), pieces.setup ?? '');
  body('loop', loop, [], parts.loop, pieces.loop ?? '');

  const below = textOf(parts.below, '\n\n');
  if (has(below)) {
    puts.push({ where: 'below', text: below });
    changes.put(code.trimEnd().length, indented(below, step, 2, ''), [2, 2]);
  }
  return { ...changes.done(), puts, waits };
}

/** Is an #if still open at the end of this text? */
const openIf = (code: string): boolean => (code.match(/^[^\S\n]*#\s*if/gm)?.length ?? 0) > (code.match(/^[^\S\n]*#\s*endif/gm)?.length ?? 0);

// ---- MicroPython

/** Commands of a Python program that are not pushed in, with everything that belongs to them. */
function readPython(code: string): Line[] {
  const bare = mask(code, true);
  const deep = depths(bare);
  const out: Line[] = [];
  let at = 0;
  let notes = -1;
  let open = false;
  for (const row of bare.split('\n')) {
    const end = at + row.length;
    const source = code.slice(at, end);
    const begins = /^[^\s)\]}]/.test(row) && !deep[at] && !open;
    const last = out.at(-1);
    if (begins && !/^(?:else|elif|except|finally)\b/.test(row) && !(last && /^@/.test(last.text) && !/\n(?:def|class)\b/.test(`\n${last.text}`))) {
      out.push({ text: code.slice(notes >= 0 ? notes : at, end), from: at, to: end, makes: [] });
      notes = -1;
    } else if (row.trim() && last) last.to = end;
    else if (/^#/.test(source) && notes < 0) notes = at;
    else if (!source.trim()) notes = -1;
    // A comment that is pushed in belongs to the block above it.
    else if (/^\s+#/.test(source) && last) last.to = end;
    open = /\\$/.test(row);
    at = end + 1;
  }
  for (const line of out) {
    // Its comment stands in front of it.
    const start = line.from - Math.max(0, line.text.search(/^(?!#|\s*$)/m));
    line.text = code.slice(start, line.to).trimEnd();
    const words = plain(code.slice(line.from, line.to), true);
    const own = mask(code.slice(line.from, line.to), true);
    const fn = /^(?:@.*\n)*(?:async )?def (\w+)|^(?:@.*\n)*class (\w+)/.exec(words);
    if (fn) {
      line.fn = fn[1] ?? fn[2]!;
      line.makes = [line.fn];
      continue;
    }
    const inner = depths(own);
    for (const m of own.matchAll(/(?:^|\n)[ \t]*((?:[A-Za-z_]\w*\s*,\s*)*[A-Za-z_]\w*)\s*(?:=(?!=)|[-+*/%&|^]=|:[ \t]*\w+[ \t]*=)/g)) if (!inner[m.index]) line.makes.push(...m[1]!.split(',').map((n) => n.trim()));
    for (const m of own.matchAll(/(?:^|\n)[ \t]*for\s+([\w\s,()]+?)\s+in\b/g)) line.makes.push(...m[1]!.replace(/[()]/g, '').split(',').map((n) => n.trim()));
    for (const m of own.matchAll(/\bas\s+(\w+)\s*:/g)) line.makes.push(m[1]!);
    line.makes = [...new Set(line.makes)];
    const set = /^([A-Za-z_]\w*)\s*=\s*(?!=)/.exec(own);
    if (!set) continue;
    const value = code.slice(line.from, line.to).slice(set[0].length);
    line.fixed = { name: set[1]!, value: plain(value, true), at: line.from + set[0].length };
    const call = /^([A-Za-z_][\w.]*)\(([\s\S]*)\)$/.exec(plain(value, true));
    // Only what is made of a class stands for a part. The name of a class begins with a large letter.
    if (call && /^[A-Z]/.test(call[1]!.split('.').at(-1)!)) line.thing = { name: set[1]!, of: call[1]!.split('.').at(-1)!, with: call[2]! };
  }
  return out;
}

/** The loop that a program in MicroPython never leaves. */
const ENDLESS = /^([ \t]*)while(?:\s+|\()(?:True|1)\)?\s*:/;

/** The rows from this one on that are pushed in further than it, without the empty ones at the end. */
function belongs(rows: readonly string[], at: number): number {
  const deep = /^\s*/.exec(rows[at]!)![0].length;
  let end = at;
  for (let i = at + 1; i < rows.length; i++) if (rows[i]!.trim()) {
    if (/^\s*/.exec(rows[i]!)![0].length <= deep) break;
    end = i;
  }
  return end;
}

/** The endless loop that does the work: a command of its own, or inside of try. `holder` is the command that it stands in, `base` how far it is pushed in. */
function mainLoop(code: string, lines: readonly Line[]): { main?: Body & { base: string; step: string }; holder?: Line } {
  for (const holder of lines) {
    const bare = mask(code.slice(holder.from, holder.to), true);
    if (!ENDLESS.test(bare) && !/^(?:try|with\b[^\n]*):/.test(bare)) continue;
    const rows = bare.split('\n');
    const i = rows.findIndex((row) => ENDLESS.test(row));
    if (i < 0) continue;
    const from = holder.from + rows.slice(0, i).join('\n').length + (i ? 1 : 0);
    const to = i ? holder.from + rows.slice(0, belongs(rows, i) + 1).join('\n').length : holder.to;
    const base = ENDLESS.exec(rows[i]!)![1]!;
    const inner = /\n([ \t]+)\S/.exec(mask(code.slice(from, to), true))?.[1];
    return { holder, main: { from, to, base, step: inner?.slice(base.length) ?? '    ' } };
  }
  return {};
}

/** `machine.Pin` → from machine import Pin, `time` → import time. */
function imports(code: string, lines: readonly Line[], wanted: readonly string[], changes: Changes): { text: string; at: number } {
  const there = lines.map((line) => ({ line, words: plain(line.text, true) })).filter(({ words }) => /^(?:from|import)\b/.test(words));
  const named = (words: string, module: string) => new RegExp(`^from ${module.replaceAll('.', '\\.')} import ?\\(?(.*?)\\)?$`, 's').exec(words)?.[1]?.split(/[,\s]+/);
  const [fresh, froms, extended]: [string[], string[], string[]] = [[], [], []];
  const wants = new Map<string, string[]>();
  for (const name of wanted) {
    const dot = name.lastIndexOf('.');
    if (dot > 0) wants.set(name.slice(0, dot), [...(wants.get(name.slice(0, dot)) ?? []), name.slice(dot + 1)]);
    else if (!there.some(({ words }) => words.startsWith('import ') && words.slice(7).split(',').includes(name))) fresh.push(`import ${name}`);
  }
  for (const [module, names] of wants) {
    const known = there.flatMap(({ words }) => named(words, module) ?? []);
    const missing = known.includes('*') ? [] : names.filter((n) => !known.includes(n));
    if (!missing.length) continue;
    // A line that brings something from the same module takes the new names in.
    const open = there.find(({ line, words }) => named(words, module) && !/[(\\]/.test(line.text) && !/\bas\b/.test(words));
    if (open) changes.add(open.line.from + mask(code.slice(open.line.from, open.line.to), true).trimEnd().length, `, ${missing.join(', ')}`);
    (open ? extended : froms).push(`from ${module} import ${missing.join(', ')}`);
  }
  const rows = [...froms, ...fresh];
  const head = /^(?:#[^\n]*\n)+(?=\n)/.exec(code)?.[0].length ?? 0;
  const last = there.at(-1)?.line;
  const at = last ? last.to : head;
  if (rows.length) changes.put(at, rows.join('\n'), last ? [1, 1] : [2, 2]);
  return { text: [...extended, ...rows].join('\n'), at };
}

function weavePython(code: string, pieces: Pieces, way: Way): Woven {
  const lines = readPython(code);
  const { main, holder } = mainLoop(code, lines);
  const before = lines.filter((l) => !holder || l.from < holder.from);
  const isImport = (l: Line) => /^(?:from|import)\b/.test(plain(l.text, true));
  const { parts, kept } = join(code, before, before, { top: readPython(pieces.top ?? ''), setup: readPython(pieces.setup ?? ''), loop: readPython(pieces.loop ?? ''), below: readPython(pieces.below ?? '') }, way);
  const step = main?.step ?? stepOf(code, true);
  const changes = new Changes(code);
  const puts: Put[] = [];

  const brought = imports(code, lines, pieces.include ?? [], changes);
  if (brought.text) puts.push({ where: 'include', text: brought.text });

  // Lines at the top: behind the last plain value in front of the functions, and behind everything they speak of.
  const firstFn = before.find((l) => l.fn);
  const plainOnes = before.filter((l) => (l.fixed || isImport(l)) && (!firstFn || l.from < firstFn.from));
  let topAt = Math.max(brought.at, plainOnes.at(-1)?.to ?? 0);
  for (const l of before) if (l.makes.some((m) => kept.has(m)) && !l.fn) topAt = Math.max(topAt, l.to);
  const top = lay(parts.top, pieces.top ?? '', '\n');
  const last = before.at(-1)?.to ?? brought.at;
  if (has(top)) {
    puts.push({ where: 'top', text: top });
    changes.put(topAt, indented(top, step, 4, ''), [2, 2], 0);
  }

  const below = parts.below.map((l) => l.text).join('\n\n\n');
  const setup = lay(parts.setup, pieces.setup ?? '', '\n');
  if (has(below)) {
    puts.push({ where: 'below', text: below });
    const fnAt = Math.max(topAt, before.filter((l) => l.fn).at(-1)?.to ?? 0);
    changes.put(fnAt, indented(below, step, 4, ''), [3, 3]);
  }
  // A remark that stands alone in front of the loop: "these commands run once".
  const remark = holder ? code.slice(last, holder.from - Math.max(0, holder.text.search(/^(?!#|\s*$)/m))).trimEnd() : '';
  const runAt = Math.max(last + remark.length, topAt);
  if (has(setup)) {
    puts.push({ where: 'setup', text: setup });
    changes.put(runAt, indented(setup, step, 4, ''), [remark.trim() ? 1 : before.at(-1)?.fn ? 3 : 2, 2], 0);
  }

  let waits = 0;
  const words = lay(parts.loop, pieces.loop ?? '', '\n');
  if (has(words)) {
    puts.push({ where: 'loop', text: words });
    const base = (main?.base ?? '') + step;
    const text = indented(words, step, 4, base);
    if (!main) {
      const end = Math.max(code.trimEnd().length, runAt);
      changes.put(end, `while True:\n${text}`, [before.at(-1)?.fn ? 3 : 2, 1], 12 + step.length);
    } else {
      const start = main.from + code.slice(main.from).indexOf('\n') + 1;
      const inner = code.slice(start, main.to);
      const rows = mask(inner, true).split('\n').filter((l) => l.trim());
      const idle = rows.length > 0 && rows.every((l) => /^\s*(?:pass|(?:time\.)?sleep(?:_ms|_us)?\s*\([^()]*\))\s*$/.test(l));
      if (!idle) waits = [...mask(inner, true).matchAll(/\bsleep(_ms)?\s*\(\s*([\d.]+)\s*\)/g)].reduce((s, m) => s + Number(m[2]) * (m[1] ? 1 : 1000), 0);
      if (idle) {
        const notes = inner.split('\n').filter((l) => /^\s*#/.test(l)).join('\n');
        changes.add(start, `${notes ? `${notes}\n` : ''}${text}`, main.to, (notes ? notes.length + 1 : 0) + base.length);
      } else if (way.first || skips(inner)) changes.add(start, `${text}\n\n`, start, base.length);
      else changes.add(main.to, `\n\n${text}`, main.to, 2 + base.length);
    }
  }
  return { ...changes.done(), puts, waits };
}

/** Does this body begin again before its end? A `continue` of a loop inside does not count. */
function skips(inner: string): boolean {
  let loop = -1;
  for (const row of mask(inner, true).split('\n')) {
    if (!row.trim()) continue;
    const deep = /^\s*/.exec(row)![0].length;
    if (loop >= 0 && deep <= loop) loop = -1;
    if (/^\s*(?:for|while)\b/.test(row) && loop < 0) loop = deep;
    if (/\bcontinue\b/.test(row) && loop < 0) return true;
  }
  return false;
}

/** Does this command of a sketch keep the program for ever? */
const endless = (text: string): boolean => /^(?:while\((?:true|1)\)|for\(;;\))/.test(plain(text, false)) && !/\b(?:break|return|goto)\b/.test(mask(text, false));

/** Why the lines of these pieces would never run in this program, wherever they are put. `lost`: a bracket is missing, so nobody knows where they belong. */
export function unreachable(code: string, pieces: Pieces, python: boolean): Text | 'lost' | undefined {
  const runs = [has(pieces.setup) || has(pieces.loop), has(pieces.loop)];
  const bare = mask(code, python);
  if (python) {
    if (!runs[0] || mainLoop(code, readPython(code)).main) return undefined;
    const rows = bare.split('\n');
    const inside = rows.some((row, i) => ENDLESS.test(row) && !/\b(?:break|return)\b/.test(rows.slice(i, belongs(rows, i) + 1).join('\n')));
    return inside || /\basyncio\b/.test(bare) ? { tr: 'Programının sonsuz döngüsü bir fonksiyonun içinde. Bu satırları oraya elle eklemen gerekir.', en: 'The endless loop of your program is inside a function. Add these lines there by hand.' } : undefined;
  }
  if (isApp(code)) return { tr: 'Bu program app_main() ile başlıyor, yani ESP-IDF ile yazılmış. Hazır bloklar Arduino dilindedir ve setup() ile loop() ister.', en: 'This program begins with app_main(), so it is written for ESP-IDF. Ready blocks are in the Arduino language and need setup() and loop().' };
  const { setup, loop } = readSketch(code);
  for (const [i, body] of [setup, loop].entries()) {
    if (!body && new RegExp(`\\bvoid\\s+${i ? 'loop' : 'setup'}\\s*\\([^()]*\\)\\s*\\{`).test(bare)) return 'lost';
    const end = body && runs[i] ? readLines(code.slice(body.from, body.to), body.from).find((l) => endless(l.text)) : undefined;
    if (!end) continue;
    const line = code.slice(0, end.from).split('\n').length;
    return { tr: `Programının ${line}. satırındaki döngü hiç bitmiyor, altına eklenen satırlara sıra gelmez. Döngüyü kaldır ya da bu satırları elle içine yaz.`, en: `The loop in line ${line} of your program never ends, so lines behind it never have their turn. Take the loop out, or write these lines into it by hand.` };
  }
  return undefined;
}

export const weave = (code: string, pieces: Pieces, way: Way): Woven => (way.python ? weavePython : weaveSketch)(code, pieces, way);

/** Is this name the pin of something? Asked only for constants that the program does not use yet. */
export const soundsLikePin = (name: string): boolean => /pin\d*$/i.test(name);
