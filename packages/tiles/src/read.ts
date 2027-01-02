import { grammarOf } from './grammars.ts';
import { kindsOf } from './kinds.ts';
import { Forms, type Found } from './match.ts';
import { bare, type Body, type Node, type Reading } from './syntax.ts';
import type { Field, Kind, Mouth, Name, Note, Shape, Span, Speech, Tile, Tree } from './types.ts';

/** What a block was made from. Only for this package: a window has no use for it. */
export const NODES = new WeakMap<Tile, Node>();
export const READINGS = new WeakMap<Tree, Reading>();
/** The kinds that came along with a tree, to read the next one with the same. */
export const MORE = new WeakMap<Tree, readonly Kind[]>();

/** Names of the program that a piece belongs to. They stand in front of its first letter. */
export const OUTER = new WeakMap<Tree, readonly Name[]>();
export const namesAround = (tree: Tree): readonly Name[] => tree.names.flatMap(({ early: _, ...n }) => (n.reach.to === tree.text.length ? [{ ...n, from: -1, to: -1 }] : []));

const KEPT = new Map<Speech, { own: Forms; with: WeakMap<readonly Kind[], Forms> }>();
const NONE: readonly Kind[] = [];

/** All kinds of a language, those of the desk in front. They are worked out once for the same list. */
function formsOf(speech: Speech, more: readonly Kind[] = NONE): Forms {
  let kept = KEPT.get(speech);
  if (!kept) KEPT.set(speech, (kept = { own: new Forms(speech, kindsOf(speech)), with: new WeakMap() }));
  if (!more.length) return kept.own;
  let forms = kept.with.get(more);
  if (!forms) kept.with.set(more, (forms = new Forms(speech, more, kept.own)));
  return forms;
}

/** A program as blocks. Nothing is changed by looking: every block only says which letters are its own. What has no block of its own is a grey one. Never fails. `more`: kinds for the parts on the desk. Hand over the same list again as long as they are the same. `outer`: names that a piece of program knows from elsewhere. */
export function read(text: string, speech: Speech, more: readonly Kind[] = NONE, outer: readonly Name[] = []): Tree {
  const grammar = grammarOf(speech);
  const all = { from: 0, to: text.length };
  const raw: Node = { k: 'raw', from: text.length - text.trimStart().length, to: text.trimEnd().length, kids: [] };
  const own: Reading = grammar?.read(text) ?? { top: { ...all, style: 'top', head: 0, nodes: text.trim() ? [raw] : [] }, notes: [], names: [], uses: [], solid: [] };
  // `count = 1` changes the count of the program and makes no new one.
  const isSame = (n: Name): boolean => !!grammar?.sets && n.reach.to === text.length && /^(?:variable|list|constant)$/.test(n.sort) && outer.some((o) => o.name === n.name);
  const reading = outer.length ? { ...own, names: [...outer.map((n) => ({ ...n, reach: all })), ...own.names.filter((n) => !isSame(n))] } : own;
  const forms = formsOf(speech, more);
  const top = new Builder(text, reading, forms).program();
  const tree: Tree = { text, speech, top, names: reading.names, kinds: forms.kinds, ...(reading.trouble && { trouble: reading.trouble }) };
  READINGS.set(tree, reading);
  MORE.set(tree, more);
  if (outer.length) OUTER.set(tree, outer);
  return tree;
}

/** Several commands that came in as one block, with what is in its blanks. Only to show what will come: in a program each of them is a block of its own. */
export function handful(tree: Tree, kind: Kind, from: number, to: number): Tile | undefined {
  const reading = READINGS.get(tree)!;
  const forms = formsOf(tree.speech, MORE.get(tree)!);
  const inside = (nodes: readonly Node[]): readonly Node[] => {
    const around = nodes.find((n) => n.body && n.from < from && n.to > to);
    return around ? inside(around.body!.nodes) : nodes.filter((n) => n.from >= from && n.to <= to);
  };
  const found = forms.handful(kind, inside(reading.top.nodes), tree.text, reading);
  return found && { id: '', kind: kind.id, shape: kind.shape, from, to, outer: { from, to }, fields: new Builder(tree.text, reading, forms).fields(kind, found, {}, '', to) };
}

class Builder {
  private readonly text: string;
  private readonly reading: Reading;
  private readonly forms: Forms;
  /** Comments that have found their block. */
  private readonly told = new Set<Span>();

  constructor(text: string, reading: Reading, forms: Forms) {
    this.text = text;
    this.reading = reading;
    this.forms = forms;
  }

  program(): Mouth {
    return this.mouth(this.reading.top, '', this.text.length).mouth;
  }

  // ---- Comments

  private notesIn(from: number, to: number): Span[] {
    const { notes } = this.reading;
    let [a, b] = [0, notes.length];
    while (a < b) {
      const mid = (a + b) >> 1;
      if (notes[mid]!.from < from) a = mid + 1;
      else b = mid;
    }
    const out: Span[] = [];
    for (; a < notes.length && notes[a]!.to <= to; a++) if (!this.told.has(notes[a]!)) out.push(notes[a]!);
    return out;
  }
  private note(span: Span, to: number, where: Note['where']): Note {
    const text = grammarOf(this.forms.speech)!.shown('note', this.text.slice(span.from, to)) ?? '';
    return { from: span.from, to, where, text };
  }
  private lines(from: number, to: number): number {
    let n = 0;
    for (let i = this.text.indexOf('\n', from); i >= 0 && i < to; i = this.text.indexOf('\n', i + 1)) n++;
    return n;
  }
  private alone(span: Span): boolean {
    return !this.text.slice(this.text.lastIndexOf('\n', span.from - 1) + 1, span.from).trim();
  }

  /** The comments right above a command, without an empty line in between. */
  private above(node: Span, from: number): Note[] {
    const out: Span[] = [];
    let at = node.from;
    for (const span of this.notesIn(from, node.from).reverse()) {
      // `/* why */ break;` over a case: only what has nothing but the end of its line below it.
      if (!this.alone(span) || this.lines(span.to, at) !== 1 || this.text.slice(span.to, at).trim()) break;
      out.unshift(span);
      at = span.from;
    }
    if (!out.length) return [];
    for (const span of out) this.told.add(span);
    return [this.note(out[0]!, out.at(-1)!.to, 'above')];
  }
  /** The comment on the line where it ends. */
  private behind(at: number, to: number, where: Note['where']): Note[] {
    const [span] = this.notesIn(at, to);
    if (!span || this.lines(at, span.from)) return [];
    this.told.add(span);
    return [this.note(span, span.to, where)];
  }

  // ---- Lines

  /** The lines of a block, and the comment behind its head. */
  private mouth(body: Body, id: string, to: number): { mouth: Mouth; head: Note[] } {
    const { nodes, ...rest } = body;
    const first = nodes[0]?.from ?? to;
    const head = body.style === 'braces' || body.style === 'row' || body.style === 'pushed' ? this.behind(body.style === 'row' ? body.head : body.from, first, 'behind') : [];
    const spots: { span: Span; node?: Node; notes: Note[] }[] = [];
    let past = body.from;
    for (const [i, node] of nodes.entries()) {
      const next = nodes[i + 1]?.from ?? to;
      const above = this.above(node, past);
      const behind = this.behind(node.to, next, node.body || node.arms ? 'end' : 'behind');
      spots.push({ span: node, node, notes: [...above, ...behind] });
      past = behind[0]?.to ?? node.to;
    }
    // What is left stands for itself. Lines that follow each other are one comment.
    const inside = (span: Span): boolean => nodes.some((n) => span.from >= n.from && span.to <= n.to);
    for (const span of this.notesIn(body.from, to)) {
      if (body.style === 'bare' || inside(span)) continue;
      this.told.add(span);
      const last = spots.at(-1);
      if (last && !last.node && !this.text.startsWith('/*', span.from) && this.lines(last.span.to, span.from) === 1 && this.alone(span) && !nodes.some((n) => n.from >= last.span.to && n.to <= span.from)) last.span = { from: last.span.from, to: span.to };
      else spots.push({ span, notes: [] });
    }
    spots.sort((a, b) => a.span.from - b.span.from);
    const tiles = spots.map(({ span, node, notes }, i) => (node ? this.line(node, `${id}${id && '.'}${i}`, notes) : this.comment(span, `${id}${id && '.'}${i}`)));
    return { mouth: { ...rest, tiles }, head };
  }

  private comment({ from, to }: Span, id: string): Tile {
    const field: Field = { from, to, text: grammarOf(this.forms.speech)!.shown('note', this.text.slice(from, to)) ?? '' };
    return this.made({ id, kind: 'note', shape: 'line', from, to, outer: { from, to }, fields: { words: field } }, { k: 'note', from, to, kids: [] });
  }

  private made(tile: Tile, node: Node): Tile {
    NODES.set(tile, node);
    return tile;
  }

  private line(node: Node, id: string, notes: Note[], arm = false): Tile {
    const { from } = node;
    const to = arm && node.body?.style === 'row' ? node.body.to : node.to;
    const match = this.forms.match(node, false, this.text, this.reading);
    const body = match ? match.body : node.body?.style === 'braces' || node.body?.style === 'pushed' ? node.body : undefined;
    const shape: Shape = match?.form.kind.shape ?? (arm ? 'arm' : body ? 'mouth' : 'line');
    // In a program with a piece missing a bracket can be all that is left of a block.
    const head = body ? Math.max(from, body.head) : to;
    const bare = !match && !!body && !arm && head === from;
    const kind = match?.form.kind.id ?? (bare ? 'bare-mouth' : body ? 'raw-mouth' : 'raw');
    const fields: Record<string, Field> = match ? this.fields(match.form.kind, match.found, match.form.way.with, id, to) : bare ? {} : { code: { from, to: head, text: this.text.slice(from, head) } };
    const all = [...notes];
    const arms: Tile[] = [];
    let mouth: Mouth | undefined;
    if (body) {
      const inner = this.mouth(body, id, body.to);
      mouth = inner.mouth;
      all.push(...inner.head);
    }
    const around = node.arms ?? [];
    // The comment above a case belongs to it, not to the lines over it.
    const over = around.map((a, i) => {
      const last = around[i - 1]?.body;
      return this.above(a, (last?.style === 'pushed' ? last.to : last?.head) ?? body?.to ?? from);
    });
    for (const [i, a] of around.entries()) {
      const name = `${id}/${i}`;
      const mine = over[i]!;
      if (a.body?.style === 'row') {
        const end = around[i + 1] ? (over[i + 1]![0]?.from ?? around[i + 1]!.from) : to - 1;
        const row = { ...a, body: { ...a.body, to: Math.max(a.body.to, this.lastLetter(a.body.head, end)) } };
        arms.push(this.line(row, name, mine, true));
      } else arms.push(this.line(a, name, mine, true));
    }
    // A comment in the middle of it is shown with the others.
    for (const span of this.notesIn(from, to)) {
      this.told.add(span);
      all.push(this.note(span, span.to, 'behind'));
    }
    const outer = { from: Math.min(from, ...all.map((n) => n.from)), to: Math.max(to, ...all.map((n) => n.to)) };
    return this.made({ id, kind, shape, from, to, outer, fields, ...(mouth && { mouth }), ...(arms.length && { arms }), ...(all.length && { notes: all }) }, node);
  }

  private lastLetter(from: number, to: number): number {
    return from + this.text.slice(from, to).trimEnd().length;
  }

  // ---- Values

  private value(node: Node, id: string): Tile {
    const { from, to } = node;
    const match = this.forms.match(node, true, this.text, this.reading);
    const fields = match ? this.fields(match.form.kind, match.found, match.form.way.with, id, to) : { code: this.field(node) };
    return this.made({ id, kind: match?.form.kind.id ?? 'raw-value', shape: 'value', from, to, outer: { from, to }, fields }, node);
  }

  private field({ from, to }: Span): Field {
    return { from, to, text: this.text.slice(from, to) };
  }

  fields(kind: Kind, found: ReadonlyMap<string, Found>, silent: Readonly<Record<string, string>>, id: string, end: number): Record<string, Field> {
    const out: Record<string, Field> = {};
    for (const [name, blank] of Object.entries(kind.blanks ?? {})) {
      const f = found.get(name);
      if (!f) {
        if (silent[name] !== undefined) out[name] = { from: end, to: end, text: silent[name], silent: true };
        continue;
      }
      const also = f.also.length ? { also: f.also } : {};
      if (f.list) out[name] = { ...this.field(f.at), list: f.list.map((n, i) => ({ ...this.field(n), ...(n.k !== 'param' && n.k !== 'one' && n.k !== 'entry' && { tile: this.value(n, `${id}:${name}.${i}`) }) })) };
      else if (blank.is === 'value') out[name] = { ...this.field(f.at), ...also, tile: this.value(f.node!, `${id}:${name}`) };
      else if (blank.is === 'typed' && f.node) {
        const at = bare(f.node);
        out[name] = { from: at.from, to: at.to, text: grammarOf(this.forms.speech)!.shown(blank.as, this.text.slice(at.from, at.to)) ?? f.word };
      } else out[name] = { ...f.at, text: f.word, ...also };
    }
    return out;
  }
}
