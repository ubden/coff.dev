import type { Change, Mouth, Span, Tile, Tree } from './types.ts';

/** Lines, spaces and brackets. Every function gives the changes that are needed, all counted in the text before. */

const isBlank = (line: string): boolean => !line.trim();
// In front of the first letter nothing is looked for: lastIndexOf takes -1 for 0, and would find an empty first line there.
export const lineStart = (text: string, at: number): number => (at > 0 ? text.lastIndexOf('\n', at - 1) + 1 : 0);
export function lineEnd(text: string, at: number): number {
  const end = text.indexOf('\n', at);
  return end < 0 ? text.length : end > at && text[end - 1] === '\r' ? end - 1 : end;
}
/** Where the line above ends. `at`: the first letter of a line. */
export const endAbove = (text: string, at: number): number => lineEnd(text, lineStart(text, at - 1));
/** Where the line below begins. */
const nextLine = (text: string, at: number): number => (text.indexOf('\n', at) + 1 || text.length + 1);
/** The spaces at the start of the line. */
export const indentAt = (text: string, at: number): string => /^[ \t]*/.exec(text.slice(lineStart(text, at)))![0];
export const lineOf = (text: string, at: number): number => text.slice(0, at).split('\n').length;

/** How far this program pushes lines in. Taken from the first block that shows it. */
export function stepOf(tree: Tree, usual: string): string {
  const { text } = tree;
  const look = (tiles: readonly Tile[]): string | undefined => {
    for (const t of tiles) {
      for (const one of [t, ...(t.arms ?? [])]) {
        const first = one.mouth?.tiles.find((x) => !text.slice(lineStart(text, x.outer.from), x.outer.from).trim());
        if (first) {
          const [outer, inner] = [indentAt(text, one.from), indentAt(text, first.outer.from)];
          if (inner.length > outer.length && inner.startsWith(outer)) return inner.slice(outer.length);
        }
        const below = one.mouth && look(one.mouth.tiles);
        if (below) return below;
      }
    }
    return undefined;
  };
  return look(tree.top.tiles) ?? usual;
}

/** Lines with other spaces in front of them. Lines that begin inside a long text stay as they are. `from`: the spaces they have now, when the first line does not show it. */
export function rebase(text: string, span: Span, to: string, solid: readonly Span[], from = indentAt(text, span.from)): string {
  let at = span.from;
  return text
    .slice(span.from, span.to)
    .split('\n')
    .map((line, i) => {
      const start = at;
      at += line.length + 1;
      if (!i || isBlank(line) || solid.some((s) => start > s.from && start < s.to)) return line;
      let same = 0;
      while (same < from.length && line[same] === from[same]) same++;
      return to + line.slice(same);
    })
    .join('\n');
}

/** New lines from the description of a block. They are pushed in by two spaces there. */
export function fitted(code: string, indent: string, step: string): string {
  return code
    .split('\n')
    .map((line, i) => {
      const own = /^ */.exec(line)![0].length;
      const inner = step.repeat(own >> 1) + line.slice((own >> 1) * 2);
      return i && line.trim() ? indent + inner : inner;
    })
    .join('\n');
}

/** Do only these blocks stand on their lines? */
function ownLines(text: string, { from, to }: Span): boolean {
  return isBlank(text.slice(lineStart(text, from), from)) && isBlank(text.slice(to, lineEnd(text, to)));
}

export const outerOf = (tiles: readonly Tile[]): Span => ({ from: tiles[0]!.outer.from, to: tiles.at(-1)!.outer.to });

/** The bracket that a body without brackets gets. A comment between the head and the only command, `if (a)  // why`, moves behind it. */
export function bracketFor(text: string, { head, from, tiles }: Mouth): string {
  const note = text.slice(head, tiles[0]?.outer.from ?? from).trim();
  return note ? ` { ${note}\n` : ' {\n';
}

/** Takes blocks out of their mouth, with their lines. `idle`: what has to stand in an empty mouth. */
export function cut(text: string, mouth: Mouth, span: Span, last: boolean, head: string, idle: string): Change {
  if (mouth.style === 'bare') return { from: mouth.head, to: mouth.to, insert: `${bracketFor(text, mouth)}${head}}` };
  if (last && idle) return { ...span, insert: idle };
  if (!ownLines(text, span)) {
    const behind = lineEnd(text, span.to);
    const next = span.to + /^[ \t]*/.exec(text.slice(span.to, behind))![0].length;
    if (next < behind) return { from: span.from, to: next, insert: '' };
    return { from: span.from - /[ \t]*$/.exec(text.slice(0, span.from))![0].length, to: next, insert: '' };
  }
  let from = lineStart(text, span.from);
  let to = nextLine(text, span.to);
  // Of the empty lines above and below only one is left, and none next to a bracket.
  const above = from <= mouth.from || from === 0 ? 'edge' : isBlank(text.slice(lineStart(text, from - 1), from - 1)) ? 'empty' : 'full';
  const isEdge = above === 'edge' || lineStart(text, mouth.from) === lineStart(text, from - 1);
  if (isEdge || above === 'empty') {
    while (to < mouth.to && isBlank(text.slice(to, lineEnd(text, to)))) {
      to = nextLine(text, to);
      if (!isEdge) break;
    }
  }
  const atEnd = to >= mouth.to || (mouth.style === 'braces' && lineStart(text, mouth.to) <= to);
  if (above === 'empty' && atEnd && !isEdge) while (from > mouth.from && from > 0 && isBlank(text.slice(lineStart(text, from - 1), from - 1))) from = lineStart(text, from - 1);
  if (to > text.length) {
    to = text.length;
    if (from > 0) from = endAbove(text, from);
  }
  return { from, to, insert: '' };
}

/** What has to be known about a mouth to put lines into it. */
export interface Hole {
  mouth: Mouth;
  /** The spaces in front of the block that the mouth belongs to. */
  head: string;
  step: string;
  solid: readonly Span[];
  /** The comment behind its first bracket ends here. */
  start: number;
}

/** The spaces in front of a new line in this mouth. */
export function innerIndent(text: string, { mouth, head, step }: Hole): string {
  const own = mouth.tiles.filter((t) => isBlank(text.slice(lineStart(text, t.outer.from), t.outer.from)));
  // A comment may stand anywhere, so the other lines show it better.
  const one = own.find((t) => t.kind !== 'note') ?? own[0];
  if (mouth.style !== 'bare' && one) return indentAt(text, one.from);
  return mouth.style === 'top' ? '' : head + step;
}

/** Puts lines into a mouth, in front of block number `at`. `lines` already has the right spaces, but for its first line. `isRoomy`: it wants an empty line around it. The change that holds the lines comes first. */
export function paste(text: string, hole: Hole, at: number, lines: string, isRoomy: boolean): Change[] {
  const { mouth, head, start } = hole;
  const { tiles } = mouth;
  const indent = innerIndent(text, hole);
  const [prev, next] = [tiles[at - 1], tiles[at]];
  if (mouth.style === 'top') return [pasteTop(text, tiles, at, lines, isRoomy)];

  if (mouth.style === 'bare') {
    const only = tiles[0] ? rebase(text, tiles[0].outer, indent, hole.solid) : undefined;
    const all = only === undefined ? [lines] : at > 0 ? [only, lines] : [lines, only];
    return [{ from: mouth.head, to: mouth.to, insert: `${bracketFor(text, mouth)}${all.map((l) => `${indent}${l}\n`).join('')}${head}}` }];
  }

  const gap = (from: number, to: number, insert: string): Change => ({ from, to, insert });
  const isRow = mouth.style !== 'braces';
  if (!prev && !next) return [isRow ? gap(start, start, `\n${indent}${lines}`) : gap(start, mouth.to, `\n${indent}${lines}\n${head}`)];
  const isOneLine = !text.slice(isRow ? mouth.head : mouth.from, mouth.to).includes('\n');
  const a = prev?.outer.to ?? start;
  const b = next?.outer.from ?? (isRow ? a + /^\s*/.exec(text.slice(a))![0].length : mouth.to);
  const isBroken = text.slice(a, b).includes('\n') || b >= text.length;
  const own = isBroken
    ? next && !prev
      ? gap(lineStart(text, b), lineStart(text, b), `${indent}${lines}\n`)
      : gap(lineEnd(text, a), lineEnd(text, a), `\n${indent}${lines}`)
    : gap(a, b, `\n${indent}${lines}\n${next ? indent : head}`);
  if (!isOneLine) return [own];
  // `{ a(); b(); }` is given a line for each of its blocks.
  const more: Change[] = [];
  if (at > 0) more.push(gap(start, tiles[0]!.outer.from, `\n${indent}`));
  for (let i = 1; i < tiles.length; i++) if (i !== at) more.push(gap(tiles[i - 1]!.outer.to, tiles[i]!.outer.from, `\n${indent}`));
  if (next && !isRow) more.push(gap(tiles.at(-1)!.outer.to, mouth.to, `\n${head}`));
  return [own, ...more];
}

/** Functions and classes, which stand between empty lines. */
export const isRoomy = (tile: Tile): boolean => tile.shape === 'event' || tile.kind === 'raw-mouth';

function pasteTop(text: string, tiles: readonly Tile[], at: number, lines: string, roomy: boolean): Change {
  const [prev, next] = [tiles[at - 1], tiles[at]];
  const a = prev?.outer.to ?? 0;
  const b = next?.outer.from ?? text.length;
  const gap = text.slice(a, b);
  const breaks = gap.split('\n').length - 1;
  if (!prev && !next) return { from: 0, to: text.length, insert: `${lines}\n` };
  if (prev && next && !breaks) return { from: a, to: b, insert: `\n${lines}\n` };
  if (prev && (!next || (!roomy && !isRoomy(prev)))) {
    const at = lineEnd(text, a);
    const over = roomy || isRoomy(prev) ? '\n\n' : '\n';
    return { from: at, to: at, insert: `${over}${lines}${next && isRoomy(next) && breaks < 2 ? '\n' : ''}` };
  }
  if (next && !roomy && !isRoomy(next)) {
    const at = lineStart(text, b);
    return { from: at, to: at, insert: `${prev && breaks < 2 ? '\n' : ''}${lines}\n` };
  }
  const line = lineStart(text, b);
  return { from: line, to: line, insert: `${prev && breaks < 2 ? '\n' : ''}${lines}\n\n` };
}

/** All changes at once. `at`: where something new begins, counted in its own change. Gives its place in the new text as well. */
export function applied(text: string, changes: readonly Change[], focus?: { change: Change; at: number }): { text: string; changes: Change[]; focus?: number } {
  const order = [...changes].sort((a, b) => a.from - b.from || a.to - b.to);
  let out = '';
  let past = 0;
  let place: number | undefined;
  const small: Change[] = [];
  // New lines end as the lines of the file do.
  const ends = text.includes('\r\n') ? (code: string): string => code.replace(/\r?\n/g, '\r\n') : (code: string): string => code;
  for (const c of order) {
    if (c.from < past) throw new Error('Two changes on top of each other');
    out += text.slice(past, c.from);
    if (focus?.change === c) place = out.length + ends(c.insert.slice(0, focus.at)).length;
    const insert = ends(c.insert);
    out += insert;
    past = c.to;
    // Only what really differs is changed, so that the cursor of the editor stays where it is.
    const old = text.slice(c.from, c.to);
    let [head, tail] = [0, 0];
    while (head < old.length && head < insert.length && old[head] === insert[head]) head++;
    while (tail < old.length - head && tail < insert.length - head && old.at(-1 - tail) === insert.at(-1 - tail)) tail++;
    if (insert[head - 1] === '\r') head--;
    if (tail && insert.at(-tail) === '\n' && insert.at(-1 - tail) === '\r') tail--;
    if (old !== insert) small.push({ from: c.from + head, to: c.to - tail, insert: insert.slice(head, insert.length - tail) });
  }
  return { text: out + text.slice(past), changes: small, ...(place !== undefined && { focus: place }) };
}

/** The same changes with a few lines more, which are counted in the text that the changes lead to. */
export function joined(first: readonly Change[], more: readonly Change[]): Change[] {
  const out = [...first];
  for (const m of [...more].sort((a, b) => b.from - a.from)) {
    let moved = 0;
    let i = 0;
    for (; i < out.length; i++) {
      const c = out[i]!;
      const at = m.from - c.from - moved;
      if (at < 0) break;
      if (at <= c.insert.length) {
        out[i] = { ...c, insert: c.insert.slice(0, at) + m.insert + c.insert.slice(at) };
        break;
      }
      moved += c.insert.length - (c.to - c.from);
    }
    const c = out[i];
    if (!c || m.from < c.from + moved) out.splice(i, 0, { from: m.from - moved, to: m.from - moved, insert: m.insert });
  }
  return out;
}

/** Where a letter of the new text stood before. */
export function before(changes: readonly Change[], at: number): number {
  let moved = 0;
  for (const c of changes) {
    const start = c.from + moved;
    if (at < start) break;
    if (at < start + c.insert.length) return c.from;
    moved += c.insert.length - (c.to - c.from);
  }
  return at - moved;
}
