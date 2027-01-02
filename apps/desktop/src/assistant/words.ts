/** A piece of a line. `to`: where a link leads. */
export interface Span {
  words: string;
  bold?: true;
  soft?: true;
  code?: true;
  to?: string;
}

export type Block =
  | { kind: 'text'; spans: Span[] }
  | { kind: 'head'; spans: Span[] }
  | { kind: 'list'; first?: number; items: Block[][] }
  /** `open`: its end has not come yet. */
  | { kind: 'code'; lang: string; text: string; open: boolean }
  | { kind: 'table'; head: Span[][]; rows: Span[][][] };

// An answer is read anew with every few letters, and some models repeat a sign without an end. So everything here takes a time
// that grows with the length of the text and not with its square.
const FENCE = /^ {0,3}(`{3,}|~{3,})(.*)$/;
const ITEM = /^(\s*)(?:[-*+•]|(\d{1,3})[.)])\s+(?=\S)/;
const HEAD = /^ {0,3}#{1,6}\s+(\S.*)?$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const DIVIDER = /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?$/;
/** Lists in lists, bold in soft in bold, and the signs around a piece of code. What goes beyond that is shown as it was written. */
const DEEP = 8;
/** Letters at the end of an unfinished text in which half a link is looked for. */
const TAIL = 400;

/** The signs at which something can begin. */
const SIGN = /[\\`*_]|!?\[|https:\/\//g;
const ESCAPED = /[\\`*_{}[\]()#+.!|<>~-]/;
const LINK = /!?\[([^\]\n]{0,400})\]\(\s{0,9}<?((?:[^\s()<>]|\([^\s()<>]{0,400}\)){0,2000})>?(?:\s{1,9}"[^"\n]{0,400}")?\s{0,9}\)/y;
const BARE = /https:\/\/[^\s<>"')\]]*[^\s<>"')\].,;:!?]/y;
const SOFT = /\*(?=[^\s*])([^*\n]*?[^\s*])\*/y;
const LETTER = /[\p{L}\p{N}_]/u;

/** Only secure pages can be opened from an answer. Everything else is shown as words. */
const safe = (address: string): string | undefined => {
  try {
    const url = new URL(address);
    return url.protocol === 'https:' && !url.username ? url.href : undefined;
  } catch {
    return undefined;
  }
};

/** The host that a link leads to, unless its words name exactly that one. A link that says example.org must not lead to e.org without a word. */
export function hiddenHost({ words, to }: Span): string | undefined {
  if (to === undefined) return undefined;
  const { host } = new URL(to);
  for (let at = words.indexOf(host); at >= 0; at = words.indexOf(host, at + 1)) if (!/[\w.@-]$/.test(words.slice(0, at)) && !/^(?:[\w-]|\.\w)/.test(words.slice(at + host.length))) return undefined;
  return host;
}

/** Bold, code and links inside of a line. Pictures become links, so that nothing is loaded from anywhere. */
export function spansOf(line: string, style: Pick<Span, 'bold' | 'soft'> = {}, depth = 0): Span[] {
  const out: Span[] = [];
  const add = (words: string) => {
    if (!words) return;
    const last = out.at(-1);
    if (last && !last.code && !last.to && last.bold === style.bold && last.soft === style.soft) last.words += words;
    else out.push({ words, ...style });
  };
  /** Up to where the end of something was looked for and is not there. Whatever begins before that has none either. */
  const without = new Map<string, number>();
  /** Where the sign ends that begins at `from`. `fits` looks at one place where it stands again. */
  const end = (sign: string, from: number, fits: (at: number) => boolean, stop = line.length): number | undefined => {
    if (from < (without.get(sign) ?? 0)) return undefined;
    for (let at = line.indexOf(sign, from); at >= 0 && at < stop; at = line.indexOf(sign, at + 1)) if (fits(at)) return at;
    without.set(sign, stop);
    return undefined;
  };
  const open = (at: number) => /\S/.test(line[at] ?? ' ');
  const letter = (at: number) => LETTER.test(line[at] ?? ' ');
  let done = 0;
  let at = 0;
  /** What stood before a sign is plain, and what comes after `next` is still to be read. */
  const take = (next: number) => {
    add(line.slice(done, at));
    done = at = next;
  };
  while (at < line.length) {
    SIGN.lastIndex = at;
    const sign = SIGN.exec(line);
    if (!sign) break;
    at = sign.index;
    const here = at;
    const what = sign[0];
    if (what === '\\') {
      const next = line[here + 1] ?? '';
      if (ESCAPED.test(next)) {
        take(here + 2);
        add(next);
      } else at++;
    } else if (what === '`') {
      let long = 1;
      while (line[here + long] === '`') long++;
      const mark = '`'.repeat(long);
      const close = long > DEEP ? undefined : end(mark, here + long, (p) => line[p - 1] !== '`' && line[p + long] !== '`');
      if (close === undefined) at += long;
      else {
        take(close + long);
        out.push({ words: line.slice(here + long, close).replace(/\s+/g, ' ').trim(), ...style, code: true });
      }
    } else if (what.endsWith('[')) {
      LINK.lastIndex = here;
      const link = LINK.exec(line);
      if (!link) at += what.length;
      else {
        take(here + link[0].length);
        const to = safe(link[2]!);
        if (to) out.push({ words: link[1] || to, ...style, to });
        else add(link[1]!);
      }
    } else if (what === 'https://') {
      BARE.lastIndex = here;
      const words = BARE.exec(line)?.[0];
      if (!words) at += what.length;
      else {
        take(here + words.length);
        const to = safe(words);
        out.push({ words, ...style, ...(to && { to }) });
      }
    } else {
      const two = line[here + 1] === what && open(here + 2) && depth < DEEP;
      const strong = two ? end(what + what, here + 3, (p) => open(p - 1) && (what === '*' ? line[p + 2] !== '*' : !letter(p + 2))) : undefined;
      if (strong !== undefined) {
        take(strong + 2);
        out.push(...spansOf(line.slice(here + 2, strong), { ...style, bold: true }, depth + 1));
        continue;
      }
      let soft: number | undefined;
      if (depth < DEEP && what === '*') {
        SOFT.lastIndex = here;
        const found = SOFT.exec(line);
        soft = found ? here + found[0].length - 1 : undefined;
      } else if (depth < DEEP && !letter(here - 1) && open(here + 1) && line[here + 1] !== '_') {
        const stop = line.indexOf('\n', here);
        soft = end('_', here + 2, (p) => open(p - 1) && line[p - 1] !== '_' && !letter(p + 1), stop < 0 ? line.length : stop);
      }
      if (soft === undefined) at++;
      else {
        take(soft + 1);
        out.push(...spansOf(line.slice(here + 1, soft), { ...style, soft: true }, depth + 1));
      }
    }
  }
  add(line.slice(done));
  return out;
}

/** What begins at the end of an unfinished text is closed, so that no star comes and goes while somebody reads. */
function closed(text: string): string {
  const line = text.slice(text.lastIndexOf('\n') + 1);
  // Half a link shows its words only.
  const link = /!?\[([^\]]*)(?:\](?:\([^)]*)?)?$/.exec(line.slice(-TAIL));
  const plain = link ? text.slice(0, text.length - link[0].length) + link[1]! : text;
  const last = plain.slice(plain.lastIndexOf('\n') + 1);
  // The first two signs of a program.
  if (/^\s*`{1,2}$/.test(last)) return plain.slice(0, plain.length - last.length);
  const bare = last.replace(/`[^`]*`/g, '');
  if (bare.includes('`')) return /`\s*$/.test(plain) ? plain.replace(/`\s*$/, '') : `${plain}\``;
  if (/(?:^|\s)\*{1,2}$/.test(last)) return plain.replace(/\*{1,2}$/, '');
  const strong = (bare.match(/\*\*/g) ?? []).length % 2;
  if (!strong) return plain;
  return /\*\*\s*$/.test(plain) ? plain.replace(/\*\*\s*$/, '') : `${plain.trimEnd().replace(/\*$/, '')}**`;
}

const cells = (line: string): Span[][] =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, '')
    .split(/(?<!\\)\|/)
    .map((c) => spansOf(c.trim()));

/** Reads what a model writes: paragraphs, lists, code and small tables. Tags are words like all others. `live`: more of it will come. */
export function blocksOf(text: string, live = false): Block[] {
  return read((live && !openFence(text) ? closed(text) : text).replace(/\r\n?/g, '\n').split('\n'), live, 0);
}

/** Whether a text ends in the middle of a program. */
function openFence(text: string): boolean {
  let fence = '';
  for (const line of text.split('\n')) {
    const mark = /^\s*(`{3,}|~{3,})/.exec(line)?.[1];
    if (!mark) continue;
    if (!fence) fence = mark;
    else if (mark.startsWith(fence)) fence = '';
  }
  return !!fence;
}

/** A line that begins a program. */
function fenceOf(line: string): { mark: string; lang: string } | undefined {
  const [, mark, rest] = FENCE.exec(line) ?? [];
  return mark === undefined || rest!.includes('`') ? undefined : { mark, lang: /^\s*([\w+#.-]*)/.exec(rest!)![1]!.toLowerCase() };
}

function read(lines: readonly string[], live: boolean, depth: number): Block[] {
  const out: Block[] = [];
  let words: string[] = [];
  const rest = () => {
    const text = words.join('\n').replace(/<br\s*\/?>/gi, '\n').trim();
    if (text) out.push({ kind: 'text', spans: spansOf(text) });
    words = [];
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const fence = fenceOf(line);
    if (fence) {
      rest();
      const code: string[] = [];
      const inset = new RegExp(`^ {0,${/^ */.exec(line)![0].length}}`);
      let end = false;
      for (i++; i < lines.length; i++) {
        if (/^\s*(`{3,}|~{3,})\s*$/.exec(lines[i]!)?.[1]?.startsWith(fence.mark)) {
          end = true;
          break;
        }
        code.push(lines[i]!.replace(inset, ''));
      }
      while (code.at(-1) === '') code.pop();
      out.push({ kind: 'code', lang: fence.lang, text: code.join('\n'), open: !end && live });
      continue;
    }
    const item = depth < DEEP ? ITEM.exec(line) : null;
    if (item && !RULE.test(line)) {
      rest();
      const items: string[][] = [];
      const numbered = item[2] !== undefined;
      const deep = item[1]!.length;
      let inset = 0;
      let blank = false;
      let code = false;
      for (; i < lines.length; i++) {
        const next = lines[i]!;
        const own = code ? null : ITEM.exec(next);
        const far = /^\s*/.exec(next)![0].length;
        if (!next.trim()) {
          blank = true;
          if (code) items.at(-1)!.push('');
          continue;
        }
        if (own && far <= deep + 1 && !RULE.test(next)) {
          // A list with numbers and one with dots are two lists.
          if ((own[2] !== undefined) !== numbered) break;
          items.push([next.slice(own[0].length)]);
          inset = own[0].length;
        } else if (far > deep || (code && far >= deep)) {
          if (blank && !code) items.at(-1)!.push('');
          items.at(-1)!.push(next.slice(Math.min(far, inset)));
          if (/^\s*(`{3,}|~{3,})/.test(next)) code = !code;
        } else if (!blank && !fenceOf(next) && !HEAD.test(next)) items.at(-1)!.push(next);
        else break;
        blank = false;
      }
      i--;
      out.push({ kind: 'list', ...(numbered && { first: Number(item[2]) }), items: items.map((l) => read(l, live, depth + 1)) });
      continue;
    }
    if (line.includes('|') && lines[i + 1]?.includes('|') && DIVIDER.test(lines[i + 1]!.trim())) {
      rest();
      const head = cells(line);
      const rows: Span[][][] = [];
      for (i += 2; i < lines.length && lines[i]!.includes('|'); i++) rows.push(cells(lines[i]!).slice(0, head.length));
      i--;
      out.push({ kind: 'table', head, rows });
      continue;
    }
    const head = HEAD.exec(line);
    if (head || RULE.test(line)) {
      rest();
      // Some write the signs behind the words too.
      const title = head?.[1]?.replace(/(?:^|\s)#+\s*$/, '').trimEnd();
      if (title) out.push({ kind: 'head', spans: spansOf(title) });
    } else if (!line.trim()) rest();
    else words.push(line.replace(/^ {0,3}> ?/, '').trimStart());
  }
  rest();
  return out;
}

/** The language of a program that can stand on a board as it is. Undefined: this is a piece of one, or something else. */
export function wholeProgram(lang: string, text: string): 'arduino' | 'python' | undefined {
  if (/^(python|py|micropython|upy)$/.test(lang)) return /^[ \t]*(?:from|import)\s+\w/m.test(text) && /^(?:while|for|def|async|[\w.]+\s*(?:=|\())/m.test(text) ? 'python' : undefined;
  if (lang && !/^(c|cpp|c\+\+|cc|h|ino|arduino)$/.test(lang)) return undefined;
  return (/\bvoid\s+setup\s*\(/.test(text) && /\bvoid\s+loop\s*\(/.test(text)) || /\bvoid\s+app_main\s*\(/.test(text) ? 'arduino' : undefined;
}
