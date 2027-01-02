import type { Text } from '@coff/catalog';
import { hangs, holdsArms, isSecond, isTry, placeFor } from './arms.ts';
import { LOOSE } from './beside.ts';
import { broughtTo, givesOf, harm, same } from './check.ts';
import { bracketed, compose, fill, needsWith, suits, type Setting } from './compose.ts';
import { begins, codeOf, fieldOf, sites, type Site } from './find.ts';
import { forSpeech, grammarOf } from './grammars.ts';
import { applied, bracketFor, cut, endAbove, fitted, indentAt, innerIndent, isRoomy, joined, lineEnd, lineOf, lineStart, outerOf, paste, rebase, stepOf, type Hole } from './layout.ts';
import { classOf, waysOf, written } from './match.ts';
import { fresh, meant, named, namesAt } from './names.ts';
import { missing } from './outside.ts';
import { MORE, NODES, OUTER, read, READINGS } from './read.ts';
import { meaning, type Body, type Grammar, type Node } from './syntax.ts';
import type { Blank, Change, Done, Kind, Name, Needs, Place, Refused, Row, Socket, Span, Step, Tile, Tree, Way } from './types.ts';
import { WHY } from './why.ts';
import { worthOf } from './worth.ts';

/** Changes a program by one step. Only the letters that the step is about are written anew. A step that would break the program changes nothing and says why. `lang`: for names and texts that a new block brings along. */
export function change(tree: Tree, step: Step, lang: 'tr' | 'en'): Done | Refused {
  const grammar = grammarOf(tree.speech);
  if (!grammar) return { why: WHY.language };
  try {
    return new Changer(tree, grammar, lang).do(step);
  } catch (e) {
    if (e instanceof No) return { why: e.why, ...(e.at !== undefined && { at: e.at }) };
    throw e;
  }
}

/** Ends a step. */
class No extends Error {
  readonly why: Text;
  readonly at: number | undefined;
  constructor({ at, ...why }: Text & { at?: number }) {
    super(why.en);
    this.why = why;
    this.at = at;
  }
}

/** Where the block begins that a step is about: so many letters into this change. `rest`: the way from there to a value in it. */
interface Focus {
  change: Change;
  at: number;
  rest?: string;
}
interface Plan {
  changes: Change[];
  focus?: Focus;
  needs?: Needs;
}

const isSocket = (at: Place): at is Socket => 'tile' in at;

class Changer {
  private readonly tree: Tree;
  private readonly text: string;
  private readonly grammar: Grammar;
  private readonly lang: 'tr' | 'en';
  private readonly sites: ReadonlyMap<string, Site>;
  private readonly step: string;
  private readonly used: ReadonlySet<string>;
  private readonly isBrought: (name: string) => boolean;

  constructor(tree: Tree, grammar: Grammar, lang: 'tr' | 'en') {
    this.tree = tree;
    this.text = tree.text;
    this.grammar = grammar;
    this.lang = lang;
    this.sites = sites(tree);
    this.step = stepOf(tree, grammar.step);
    this.isBrought = broughtTo(tree, grammar);
    this.used = new Set(READINGS.get(tree)!.uses.map((u) => u.name));
  }

  do(step: Step): Done {
    const plan = this.plan(step);
    let { text, changes, focus } = applied(this.text, plan.changes, plan.focus);
    let tree = changes.length ? this.again(text) : this.tree;
    // What a person writes as text stays as it was written.
    const more = this.grammar.sets && changes.length && !['rename', 'write', 'remove', 'note'].includes(step.do) ? missing(this.tree, tree, changes) : [];
    if (more.length) {
      for (const m of more) if (focus !== undefined && m.from <= focus) focus += m.insert.length;
      ({ text, changes } = applied(this.text, joined(changes, more)));
      tree = this.again(text);
    }
    if (LOOSE.has(this.tree)) LOOSE.add(tree);
    const why = changes.length ? (harm(this.tree, tree, changes, this.grammar, plan.needs) ?? (step.do === 'write' ? undefined : this.wrong(text))) : undefined;
    if (why) throw new No(why);
    const line = focus !== undefined ? begins(tree, focus) : !changes.length && 'tile' in step ? step.tile : undefined;
    const within = line + (plan.focus?.rest ?? '');
    const tile = sites(tree).has(within) ? within : line;
    return { text, changes, tree, ...(tile && { tile }), ...(plan.needs && { needs: plan.needs }) };
  }

  /** What only the simulator sees: a value with a name in a place that wants a plain one. */
  private wrong(text: string): Text | undefined {
    const now = this.grammar.wrong?.(text, this.tree.speech);
    return now && !this.grammar.wrong!(this.text, this.tree.speech) ? WHY.wrong(now) : undefined;
  }

  /** Reads the program after a step, with all that was known about the old one. */
  private again(text: string): Tree {
    return read(text, this.tree.speech, MORE.get(this.tree)!, OUTER.get(this.tree));
  }

  private plan(step: Step): Plan {
    switch (step.do) {
      case 'insert':
        return this.insert(this.kind(step.kind), step.fields ?? {}, step.at);
      case 'move':
        return this.move(this.site(step.tile), step.count ?? 1, step.at);
      case 'remove':
        return this.remove(this.site(step.tile), step.count ?? 1);
      case 'copy':
        return this.copy(this.site(step.tile), step.count ?? 1, step.at);
      case 'paste':
        return this.bring(step.text, step.at);
      case 'set':
        return this.set(this.site(step.tile).tile, step.field, step.to);
      case 'write':
        return this.write(this.site(step.tile), step.text);
      case 'note':
        return this.note(this.site(step.tile).tile, step.where, step.text);
      case 'rename':
        return this.rename(step.from, step.to, step.near);
    }
  }

  // ---- Looking things up

  private kind(id: string): Kind {
    const kind = this.tree.kinds.get(id);
    if (!kind) throw new No(WHY.gone);
    return kind;
  }
  private site(id: string): Site {
    const site = this.sites.get(id);
    if (!site) throw new No(WHY.gone);
    return site;
  }
  private get solid(): readonly Span[] {
    return READINGS.get(this.tree)!.solid;
  }
  private setting(at: number): Setting {
    return { speech: this.tree.speech, lang: this.lang, grammar: this.grammar, names: namesAt(this.tree, at), isTaken: (name) => this.used.has(name), isBrought: this.isBrought };
  }
  private hole(into: string): Hole {
    const owner = into ? this.site(into).tile : undefined;
    const mouth = owner ? owner.mouth : this.tree.top;
    if (!mouth) throw new No(WHY.noMouth);
    // A comment on the line where the mouth begins stays there.
    const comment = owner?.notes?.find((n) => n.where === 'behind' && n.from >= (mouth.style === 'braces' ? mouth.from : mouth.head) && n.from <= (mouth.tiles[0]?.outer.from ?? mouth.to));
    return { mouth, head: owner ? indentAt(this.text, owner.from) : '', step: this.step, solid: this.solid, start: comment?.to ?? (mouth.style === 'row' || mouth.style === 'pushed' ? mouth.head : mouth.from) };
  }
  /** A letter of the program where lines at this place will stand. */
  private letter({ into, at }: Row): number {
    const { mouth, start } = this.hole(into);
    return mouth.tiles[at]?.outer.from ?? mouth.tiles.at(-1)?.outer.to ?? (into ? start : this.text.length);
  }

  /** May these commands stand here? */
  private fits(nodes: readonly Node[], into: string): void {
    const owner = into ? NODES.get(this.site(into).tile) : undefined;
    if (owner?.k === 'class') throw new No(WHY.inClass);
    const isTop = !owner || owner.k === 'space';
    for (const node of nodes) {
      if (node.k === 'note') continue;
      if (isTop && !LOOSE.has(this.tree) && !this.grammar.atTop(node)) throw new No(this.grammar.sets ? WHY.outside(node.k) : WHY.inside);
      if (!isTop && !this.grammar.inside(node)) throw new No(WHY.top);
    }
  }

  /** Remembers a block that stays where it is, to find it in the new program. */
  private staying(tile: Tile, field?: string): Focus {
    const [, line, rest] = /^([^:]*)(.*)$/.exec(tile.id)!;
    const { from } = this.site(line!).tile;
    return { change: { from, to: from, insert: '' }, at: 0, rest: rest! + (field === undefined ? '' : `:${field}`) };
  }

  // ---- New blocks

  private insert(kind: Kind, fields: Readonly<Record<string, string>>, at: Place): Plan {
    if (isSocket(at)) {
      if (kind.shape !== 'value') throw new No(WHY.noValue);
      const { tile } = this.site(at.tile);
      const made = compose(kind, { ...this.keep(kind, tile, at.field), ...fields }, this.setting(tile.from));
      if ('why' in made) throw new No(made.why);
      const plan = this.put(tile, at.field, made.code, kind.gives);
      return { ...this.add(made.makes, this.topOf(tile.id), plan), ...(made.needs && { needs: made.needs }) };
    }
    if (kind.shape === 'value') throw new No(WHY.value);
    if (kind.shape === 'arm') {
      const owner = at.into ? this.site(at.into).tile : undefined;
      // Another case gets a number that none of them has yet.
      const made = compose(kind, { ...(kind.id === 'case' && owner && { value: this.free(owner, 1) }), ...fields }, this.setting(owner?.from ?? 0));
      if ('why' in made) throw new No(made.why);
      return this.hang(owner, this.grammar.pattern(made.code, 'arm')[0]!, made.code, at.at);
    }
    const made = compose(kind, fields, this.setting(this.letter(at)));
    if ('why' in made) throw new No(made.why);
    if (kind.id !== 'note') this.fits(this.grammar.pattern(made.code, 'line'), at.into);
    const hole = this.hole(at.into);
    const plan = this.pasted(hole, at.at, fitted(made.code, innerIndent(this.text, hole), this.step), kind.shape === 'event');
    return { ...this.add(made.makes, at.into ? this.topOf(at.into) : at.at, plan), ...(made.needs && { needs: made.needs }) };
  }

  /** The value that stood there goes into the first blank of the new block, if somebody has made it. */
  private keep(kind: Kind, tile: Tile, field: string): Record<string, string> {
    const old = fieldOf(tile, field)?.tile;
    if (!old || this.isFirst(tile, field, old)) return {};
    if (NODES.get(old)!.k === 'items' && this.text[old.from] === '{') throw new No(WHY.list);
    const gives = givesOf(this.tree, old);
    const isOdd = gives === undefined && ['name', 'raw-value'].includes(old.kind);
    const first = Object.entries(kind.blanks ?? {}).find(([, b]) => b.is === 'value' && !b.pin && suits(b, gives) && !(isOdd && b.of !== 'any') && !(b.of === 'text' && gives && gives !== 'text'));
    return first ? { [first[0]]: this.text.slice(old.from, old.to) } : {};
  }
  /** Is this what a new block brings along, or a plain number or text? Then nothing is lost with it. */
  private isFirst(tile: Tile, field: string, old: Tile): boolean {
    const blank = this.tree.kinds.get(tile.kind)?.blanks?.[field.split('.')[0]!];
    return ['number', 'text', 'letter', 'truth', 'level'].includes(old.kind) || (blank?.is === 'value' && written(blank.first, this.tree.speech, this.lang) === this.text.slice(old.from, old.to));
  }

  private pasted(hole: Hole, at: number, lines: string, roomy: boolean): Plan {
    // A line that only says that nothing happens here makes room for the first one that does something.
    const { mouth } = hole;
    const [only, more] = mouth.tiles.filter((t) => t.kind !== 'note');
    if (this.grammar.idle && only && !more && NODES.get(only)!.k === 'idle' && mouth.style !== 'top' && this.grammar.read(lines).top.nodes.length) {
      const isOwn = !this.text.slice(lineStart(this.text, only.from), only.from).trim();
      const change = { from: isOwn ? only.from : mouth.head, to: only.to, insert: isOwn ? lines : `\n${innerIndent(this.text, hole)}${lines}` };
      return { changes: [change], focus: { change, at: change.insert.length - lines.length } };
    }
    const changes = paste(this.text, hole, Math.max(0, Math.min(at, hole.mouth.tiles.length)), lines, roomy);
    return { changes, focus: { change: changes[0]!, at: changes[0]!.insert.indexOf(lines) } };
  }

  /** Which block of the program itself holds this one? */
  private topOf(id: string): number {
    return Number(/^\d+/.exec(id)![0]);
  }

  /** Writes what a block needs to the top of the program: in front of the first function, behind what is made there already. */
  private add(makes: readonly string[], user: number, plan: Plan): Plan {
    if (!makes.length) return plan;
    const { tiles } = this.tree.top;
    const changes = [...plan.changes];
    const put = (code: string, at: number, roomy: boolean): void => {
      const isBehind = roomy && this.grammar.calledEarly;
      const lines = fitted(code, '', this.step);
      const [own] = paste(this.text, this.hole(''), at, lines, roomy);
      // Two things that go to the same place are one change.
      const there = changes.find((c) => c.from === own!.from && c.to === own!.to);
      if (!there) return void changes.push(own!);
      const both = { ...there, insert: isBehind ? there.insert + own!.insert : own!.insert + there.insert };
      if (plan.focus?.change === there) plan = { ...plan, focus: { ...plan.focus, change: both, at: plan.focus.at + (isBehind ? 0 : own!.insert.length) } };
      changes[changes.indexOf(there)] = both;
    };
    const isFunctionOf = (code: string): boolean => this.grammar.pattern(code, 'line').some((n) => n.k === 'function');
    // Several variables stand together, in the order in which the block names them.
    const plain = makes.filter((m) => !isFunctionOf(m)).join('\n');
    for (const code of [...(plain ? [plain] : []), ...makes.filter(isFunctionOf)]) {
      const isFunction = code !== plain;
      if (isFunction && this.grammar.calledEarly) {
        put(code, tiles.length, true);
        continue;
      }
      let at = Math.min(tiles.findIndex(isRoomy) < 0 ? tiles.length : tiles.findIndex(isRoomy), user);
      let back = at;
      while (back > 0 && tiles[back - 1]!.kind === 'note') back--;
      if (back > 0) at = back;
      put(code, at, isFunction);
    }
    return { ...plan, changes };
  }

  // ---- else and case

  /** Hangs an else or a case below a block. Its lines have no spaces in front of them yet. */
  private hang(owner: Tile | undefined, node: Node, code: string, at: number, gone?: Tile): Plan {
    const of = owner && NODES.get(owner);
    if (!owner || !of || !holdsArms(of)) throw new No(isTry(node) ? WHY.armTry : WHY.arm);
    const isRow = of.k === 'switch';
    if (!hangs(of.k, node)) throw new No(isTry(node) ? WHY.armTry : WHY.otherArm);
    const arms = (owner.arms ?? []).filter((a) => a !== gone);
    const there = arms.map((a) => NODES.get(a)!);
    if (isSecond(node, there)) throw new No(isRow ? WHY.oneDefault : node.k === 'else' ? WHY.oneElse : WHY.oneArm);
    const head = indentAt(this.text, owner.from);
    const index = isRow ? Math.max(0, Math.min(at, arms.length)) : placeFor(of, node, there, at);
    if (isRow) {
      const own = arms.find((a) => lineStart(this.text, a.from) === a.from - indentAt(this.text, a.from).length);
      const indent = own ? indentAt(this.text, own.from) : head + this.step;
      const lines = fitted(code, indent, this.step);
      const next = arms[index];
      if (next) {
        const from = lineStart(this.text, next.outer.from);
        // The whole switch may stand in one line.
        const front = this.text.slice(from, next.outer.from).trimEnd().length;
        const isOwn = !front;
        const change = isOwn ? { from, to: from, insert: `${indent}${lines}\n` } : { from: from + front, to: next.outer.from, insert: `\n${indent}${lines}\n${indent}` };
        return { changes: [change], focus: { change, at: indent.length + (isOwn ? 0 : 1) } };
      }
      const end = owner.to - 1;
      const open = arms.at(-1)?.outer.to ?? this.text.indexOf('{', of.kids[0]!.to) + 1;
      const from = open + this.text.slice(open, end).trimEnd().length;
      const change = this.text.slice(from, end).includes('\n') ? { from, to: from, insert: `\n${indent}${lines}` } : { from, to: end, insert: `\n${indent}${lines}\n${head}` };
      return { changes: [change], focus: { change, at: 1 + indent.length } };
    }
    const over = index > 0 ? arms[index - 1]! : owner;
    const mouth = over.mouth!;
    const isPushed = mouth.style === 'pushed';
    const lines = fitted(code, head, this.step);
    const glue = isPushed ? `\n${head}` : ' ';
    if (mouth.style === 'bare') {
      // `if (a) if (b) c();`: without brackets the else would belong to the inner one.
      const only = mouth.tiles[0] ? `${head}${this.step}${rebase(this.text, mouth.tiles[0].outer, head + this.step, this.solid)}\n` : '';
      const change = { from: mouth.head, to: mouth.to, insert: `${bracketFor(this.text, mouth)}${only}${head}}${glue}${lines}` };
      return { changes: [change], focus: { change, at: change.insert.length - lines.length } };
    }
    const from = mouth.style === 'braces' ? mouth.to + 1 : lineEnd(this.text, mouth.tiles.at(-1)?.outer.to ?? mouth.to);
    const change = { from, to: from, insert: glue + lines };
    return { changes: [change], focus: { change, at: glue.length } };
  }

  // ---- Out of its place, and somewhere else

  /** The blocks from this one on that stand in the same mouth. */
  private run(site: Site, count: number): readonly Tile[] {
    const all = site.mouth?.tiles ?? [];
    return all.slice(site.index, site.index + Math.max(1, count));
  }

  /** `isBack`: the blocks go back into the same mouth. */
  private out(site: Site, count: number, isBack = false): Change {
    const { tile, parent, mouth } = site;
    if (tile.shape === 'arm') return this.armOut(site);
    // Whoever makes one of these counts on all its parts.
    if (parent && NODES.get(parent)!.k === 'class') throw new No(WHY.inClass);
    const run = this.run(site, count);
    const body = mouth!.style === 'top' ? { ...mouth!, from: 0, to: this.text.length } : mouth!;
    const real = (tiles: readonly Tile[]): number => tiles.filter((t) => t.kind !== 'note').length;
    const isLast = !isBack && real(run) > 0 && real(run) === real(body.tiles);
    return cut(this.text, body, outerOf(run), isLast, parent ? indentAt(this.text, parent.from) : '', mouth!.style === 'top' ? '' : this.grammar.idle);
  }
  private armOut({ tile, parent, index }: Site): Change {
    const over = index ? parent!.arms![index - 1]! : parent!;
    const style = tile.mouth?.style;
    if (style === 'row' || style === 'pushed') {
      const from = lineStart(this.text, tile.outer.from);
      const isOwn = !this.text.slice(from, tile.outer.from).trim();
      return { from: isOwn ? endAbove(this.text, from) : tile.outer.from, to: tile.outer.to, insert: '' };
    }
    const end = over.mouth!.to + (over.mouth!.style === 'braces' ? 1 : 0);
    // `} // why`: that comment belongs to the block in front, and nothing may come behind it in its line.
    const kept = this.text.slice(end, tile.outer.from).trimEnd();
    const rest = this.text.slice(tile.to, lineEnd(this.text, tile.to));
    if (!rest.trim() || !/\/\//.test(kept.replace(/\/\*[\s\S]*?\*\//g, ''))) return { from: end + kept.length, to: tile.to, insert: '' };
    return { from: end + kept.length, to: tile.to + rest.search(/\S/), insert: `\n${indentAt(this.text, parent!.from)}` };
  }

  private remove(site: Site, count: number): Plan {
    const { parent, field } = site;
    if (field !== undefined) return field.includes('.') ? this.set(parent!, field, '') : this.set(parent!, field, this.first(parent!, field));
    return { changes: [this.out(site, count)] };
  }
  private first(tile: Tile, field: string): string {
    const blank = this.tree.kinds.get(tile.kind)?.blanks?.[field];
    return blank?.is === 'value' ? written(blank.first, this.tree.speech, this.lang) : '0';
  }

  private move(site: Site, count: number, at: Place): Plan {
    const { tile, parent, index } = site;
    if (isSocket(at)) return this.moveValue(site, at);
    if (tile.shape === 'value') throw new No(WHY.value);
    if (at.into === tile.id || (at.into.startsWith(tile.id) && /[./]/.test(at.into[tile.id.length] ?? ''))) throw new No(WHY.itself);
    if (tile.shape === 'arm') {
      const owner = at.into ? this.site(at.into).tile : undefined;
      if (owner === parent && (at.at === index || at.at === index + 1)) return { changes: [] };
      const away = this.out(site, 1);
      const from = tile.outer.from;
      const code = rebase(this.text, { from, to: tile.to }, owner ? this.armIndent(owner) : '', this.solid);
      const isHere = owner === parent;
      const to = isHere && at.at > index ? at.at - 1 : at.at;
      const plan = this.hangAs(owner, tile, code, to, isHere ? tile : undefined);
      if (!plan.changes.some((c) => c.from < away.to && away.from < c.to)) return { ...plan, changes: [away, ...plan.changes] };
      // It leaves a block that gets brackets itself.
      return this.after([away], (inner) => inner.hangAs(inner.site(shifted(at.into, site, 1)).tile, tile, code, to));
    }
    const run = this.run(site, count);
    const hole = this.hole(at.into);
    if (hole.mouth === site.mouth && at.at >= index && at.at <= index + run.length) return { changes: [] };
    for (const t of run) if (at.into === t.id || (at.into.startsWith(t.id) && /^[./]/.test(at.into.slice(t.id.length)))) throw new No(WHY.itself);
    this.fits(run.map((t) => NODES.get(t)!), at.into);
    const away = this.out(site, count, hole.mouth === site.mouth);
    const plan = this.pasted(hole, at.at, this.carried(run, hole), run.some(isRoomy));
    const clash = plan.changes.find((c) => c.from < away.to && away.from < c.to);
    if (!clash) return { ...plan, changes: [away, ...plan.changes] };
    // Both touch the same line: then the whole mouth is written anew.
    return this.inTwo(site, count, at, run);
  }

  /** First out, then in, as one change. Only for the rare cases where both happen on one line. */
  private inTwo(site: Site, count: number, at: Row, run: readonly Tile[]): Plan {
    const same = site.mouth === this.hole(at.into).mouth;
    return this.after([this.out(site, count, same)], (inner) => {
      const hole = inner.hole(shifted(at.into, site, run.length));
      return inner.pasted(hole, same && at.at > site.index ? at.at - run.length : at.at, this.carried(run, hole, inner.text), run.some(isRoomy));
    });
  }
  private after(first: Change[], then: (inner: Changer) => Plan): Plan {
    const one = applied(this.text, first);
    const plan = then(new Changer(this.again(one.text), this.grammar, this.lang));
    const two = applied(one.text, plan.changes, plan.focus);
    const whole: Change = { from: 0, to: this.text.length, insert: two.text };
    return { changes: [whole], focus: { change: whole, at: two.focus! } };
  }

  /** The letters of blocks with their comments, with the spaces of another place. */
  private carried(run: readonly Tile[], hole: Hole, text = this.text): string {
    return rebase(this.text, outerOf(run), innerIndent(text, hole), this.solid, this.pushedIn(run));
  }
  /** How far these blocks are pushed in. A comment above them may stand anywhere. */
  private pushedIn(run: readonly Tile[]): string {
    return indentAt(this.text, (run.find((t) => t.kind !== 'note') ?? run[0]!).from);
  }
  private armIndent(owner: Tile): string {
    const head = indentAt(this.text, owner.from);
    return NODES.get(owner)?.k === 'switch' ? (owner.arms?.[0] ? indentAt(this.text, owner.arms[0].from) : head + this.step) : head;
  }
  private hangAs(owner: Tile | undefined, tile: Tile, code: string, at: number, gone?: Tile): Plan {
    // `fitted` would read the spaces as those of a new block, so the lines are put in afterwards.
    const mark = '\u0000';
    const plan = this.hang(owner, NODES.get(tile)!, mark, at, gone);
    const put = (c: Change): Change => ({ ...c, insert: c.insert.replace(mark, () => code) });
    const changes = plan.changes.map(put);
    return { changes, focus: { change: changes[plan.changes.indexOf(plan.focus!.change)]!, at: plan.focus!.at } };
  }

  // ---- Values

  private moveValue({ tile, parent, field }: Site, at: Socket): Plan {
    if (tile.shape !== 'value' || field === undefined) throw new No(WHY.noValue);
    const target = this.site(at.tile).tile;
    if (at.tile === tile.id || at.tile.startsWith(`${tile.id}:`)) throw new No(WHY.itself);
    if (at.tile === parent!.id && at.field === field) return { changes: [] };
    const code = this.text.slice(tile.from, tile.to);
    const gives = givesOf(this.tree, tile);
    const old = fieldOf(target, at.field)?.tile;
    // Out of a block and into its place: `a + b` becomes `a`.
    if (old && tile.id.startsWith(`${old.id}:`)) return this.put(target, at.field, code, gives);
    const back = old && !this.isFirst(target, at.field, old) ? this.text.slice(old.from, old.to) : this.first(parent!, field);
    const [one, two] = [this.put(target, at.field, code, gives), this.put(parent!, field, back, undefined)];
    return { changes: [...one.changes, ...two.changes], ...(one.focus && { focus: one.focus }) };
  }

  /** Puts a value into a blank, with brackets where it would mean something else without them. */
  private put(tile: Tile, name: string, code: string, gives: Kind['gives']): Plan {
    const blank = this.tree.kinds.get(tile.kind)?.blanks?.[name.split('.')[0]!];
    if (!blank || (blank.is !== 'value' && blank.is !== 'values')) throw new No(WHY.noField);
    if (!suits(blank, gives)) throw new No(WHY.text);
    if (blank.is === 'value' && blank.of === 'text' && (gives === 'number' || gives === 'truth')) code = this.grammar.asText?.(code) ?? code;
    if (name.includes('.')) return this.among(tile, name, code);
    const field = tile.fields[name];
    if (!field) throw new No(WHY.noField);
    if (field.silent) return this.anew(tile, name, code);
    const value = bracketed(this.grammar, code, (v) => this.text.slice(0, field.from) + v + this.text.slice(field.to), (t) => this.mean(t));
    const change = { from: field.from, to: field.to, insert: value };
    const more = (field.also ?? []).map((s) => ({ ...s, insert: value }));
    return this.about(tile, name, [change, ...more]);
  }
  /** Changes inside a block. The step is about it, or about what stands in one of its blanks. */
  private about(tile: Tile, field: string | undefined, changes: Change[]): Plan {
    const focus = this.staying(tile, field);
    return { changes: [...changes, focus.change], focus };
  }
  private mean(text: string): string {
    return this.grammar.read(text).top.nodes.map(meaning).join('\n');
  }

  /** One of many values: another one, a further one, or none. */
  private among(tile: Tile, name: string, code: string): Plan {
    const [, base, number] = /^(.*)\.(\d+)$/.exec(name)!;
    const field = tile.fields[base!];
    const list = field?.list;
    const i = Number(number);
    if (!list || i > list.length) throw new No(WHY.noField);
    const at = list[i];
    if (!code.trim()) {
      if (!at) return { changes: [] };
      const [prev, next] = [list[i - 1], list[i + 1]];
      return { changes: [next ? { from: at.from, to: next.from, insert: '' } : { from: prev?.to ?? at.from, to: at.to, insert: '' }] };
    }
    const change = at ? { from: at.from, to: at.to, insert: code } : list.length ? { from: list.at(-1)!.to, to: list.at(-1)!.to, insert: `, ${code}` } : { from: field.from, to: field.from, insert: code };
    return this.about(tile, name, [change]);
  }

  /** `x++` has no place for a 2. So the block is written in the way that has one. */
  private anew(tile: Tile, name: string, code: string): Plan {
    if (tile.fields[name]!.text === code.trim()) return { changes: [] };
    const kind = this.tree.kinds.get(tile.kind)!;
    const ways = waysOf(kind, this.tree.speech);
    const isRest = (w: Exclude<Way, string>): boolean => Object.entries(w.with ?? {}).every(([n, word]) => n === name || tile.fields[n]?.text === word);
    const way = ways.find((w) => w.with?.[name] === code.trim() && isRest(w)) ?? ways.find((w) => w.with?.[name] === undefined);
    if (!way) throw new No(WHY.noField);
    const values = Object.fromEntries(Object.entries(tile.fields).map(([n, f]) => [n, n === name ? code : f.list ? f.text : f.silent ? f.text : this.text.slice(f.from, f.to)]));
    const whole = fill(this.grammar, way.code, kind.shape, values, kind.blanks);
    const change = tile.mouth ? { from: tile.from, to: tile.mouth.head, insert: whole.slice(0, whole.indexOf('...')).replace(/\s*\{?\s*$/, '') } : { from: tile.from, to: tile.to, insert: whole };
    return this.about(tile, undefined, [change]);
  }

  // ---- Filling in

  private set(tile: Tile, name: string, to: string): Plan {
    const kind = this.tree.kinds.get(tile.kind);
    const [base] = name.split('.');
    const blank = kind?.blanks?.[base!];
    const field = tile.fields[base!];
    if (!blank || !field) throw new No(WHY.noField);
    // What stands there already may be written in a way that no blank would take.
    if (fieldOf(tile, name)?.text === to) return { changes: [] };
    const code = to.trim();
    const swap = (insert: string): Plan => this.about(tile, undefined, [field, ...(field.also ?? [])].map(({ from, to }) => ({ from, to, insert })));
    switch (blank.is) {
      case 'value': {
        const node = this.grammar.value(code);
        if (!node) return this.open(tile, name, code, blank);
        return this.put(tile, name, code, node.k === 'text' || node.k === 'texts' ? 'text' : undefined);
      }
      case 'values':
        return name.includes('.') ? this.among(tile, name, code) : swap(code);
      case 'choice': {
        const known = blank.of.some((c) => written(c.code, this.tree.speech, this.lang) === code);
        if (!code || (!known && !blank.open)) throw new No(WHY.choice);
        if (field.silent) return this.anew(tile, name, code);
        return tile.shape === 'value' ? this.sign(tile, name, code) : swap(code);
      }
      case 'name': {
        if (blank.types) {
          // `arms[2]` is one out of a list of them.
          const [, all] = /^(\w+)\s*\[[^[\]]+\]$/.exec(code) ?? [];
          const it = meant(this.tree.names, { name: all ?? code, from: field.from, to: field.from });
          if (it ? !blank.types.includes(classOf(it.type)) || (it.sort === 'list') !== !!all : !blank.ready?.includes(code)) throw new No(WHY.otherObject(code, blank.types[0]!));
          return swap(code);
        }
        const at = meant(this.tree.names, { name: code, from: field.from, to: field.from });
        // `word` is a type of Arduino, and still somebody has a variable with this name.
        if (!at && !this.grammar.isName(code)) throw new No(WHY.name(code, !!this.grammar.sets));
        // A name that a class keeps for itself is in no list.
        const { parent } = this.site(tile.id);
        if (!at && parent && NODES.get(parent)!.k === 'class') throw new No(WHY.member);
        if (blank.changes && (at?.fixed || at?.sort === 'constant')) throw new No(WHY.fixed(code));
        if (at && !blank.of.includes(at.sort)) throw new No(WHY.taken(code, lineOf(this.text, at.from)));
        const make = forSpeech(blank.make, this.tree.speech);
        const isNew = !at && !this.used.has(code) && make;
        return isNew ? this.add([make.replace(/\$name/g, code)], this.topOf(tile.id), swap(code)) : swap(code);
      }
      case 'new':
        return this.about(tile, undefined, this.rename(field.text, code, field.from).changes);
      case 'typed': {
        if (blank.as === 'note') return code ? this.about(tile, undefined, [this.comment(field, to)]) : this.remove(this.site(tile.id), 1);
        if (blank.as === 'code') {
          if (!tile.mouth && tile.fields.code === field) return this.write(this.site(tile.id), to);
          if (!code) throw new No(WHY.noCode);
        }
        const spelled = this.grammar.spelled(blank.as, to, this.text.slice(field.from, field.to));
        if (spelled === undefined) throw new No(blank.as === 'letter' ? WHY.letter : WHY.number);
        return swap(spelled);
      }
    }
  }

  /** `return a, b` and `sum(x for x in list)` hold something that is a value only between brackets. */
  private open(tile: Tile, name: string, code: string, blank: Blank & { is: 'value' }): Plan {
    const field = fieldOf(tile, name);
    if (!this.grammar.sets || !field || !this.grammar.value(`(${code})`)) throw new No(blank.of === 'number' ? WHY.number : this.grammar.read(code).trouble ? WHY.brackets : WHY.noSense);
    // Where such a thing stood without them, the new one needs none either.
    const isBare = !this.grammar.value(this.text.slice(field.from, field.to));
    return isBare ? this.about(tile, undefined, [{ from: field.from, to: field.to, insert: code }]) : this.put(tile, name, `(${code})`, undefined);
  }

  /** Another sign between two values. With a × for its +, `a + b * c` needs brackets. They are written only where they change something. */
  private sign(tile: Tile, name: string, code: string): Plan {
    const { from, to } = tile.fields[name]!;
    const sides = Object.entries(tile.fields).flatMap(([n, f]) => (n !== name && f.tile && this.grammar.value(this.text.slice(f.from, f.to)) ? [f] : []));
    /** The whole program with brackets around these, the inner ones first. */
    const held = (list: readonly Span[]): string => {
      const put = [{ at: from, end: to, insert: code, order: 0 }, ...list.flatMap((s, i) => [{ at: s.from, end: s.from, insert: '(', order: 1 + i }, { at: s.to, end: s.to, insert: ')', order: 1000 - i }])];
      // From the back, so that the places in front stay right. What goes last to the same place stands in front there.
      return put.sort((a, b) => b.at - a.at || a.order - b.order).reduce((text, p) => text.slice(0, p.at) + p.insert + text.slice(p.end), this.text);
    };
    const tries = [[], [tile], ...sides.map((s) => [s]), sides, [...sides, tile]].map(held);
    const wanted = this.mean(tries.at(-1)!);
    const best = tries.find((t) => this.mean(t) === wanted)!;
    return this.about(tile, undefined, [{ from: tile.from, to: tile.to, insert: best.slice(tile.from, best.length - (this.text.length - tile.to)) }]);
  }

  // ---- Letters

  /** The letters of a block as `codeOf` gives them: the lines below the first one are pushed in as far as they are in the block. */
  private write(site: Site, text: string): Plan {
    const { tile, parent, field } = site;
    const code = text.replace(/\r\n?/g, '\n').trim();
    if (!code) return this.remove(site, 1);
    if (code === codeOf(this.tree, tile.id)?.replace(/\r\n?/g, '\n').trim()) return { changes: [] };
    if (field !== undefined) return this.set(parent!, field, code);
    const mended = tile.shape === 'arm' || tile.kind === 'note' ? code : this.grammar.mend(code, this.text.slice(tile.from, tile.to));
    const change = { from: tile.from, to: tile.to, insert: rebase(mended, { from: 0, to: mended.length }, indentAt(this.text, tile.from), this.grammar.read(mended).solid) };
    return { changes: [change], focus: { change, at: 0 } };
  }

  private comment(span: Span, words: string): Change {
    return { from: span.from, to: span.to, insert: this.spelled(this.text.slice(span.from, span.to), words, span.from) };
  }
  private spelled(old: string, words: string, at: number): string {
    // A comment in the middle of a line keeps its brackets, or it would swallow the rest.
    if (old.startsWith('/*') && this.grammar.aside && !words.includes('\n')) return this.grammar.aside(words);
    return (this.grammar.spelled('note', words.trim()) ?? '').replace(/\n/g, `\n${indentAt(this.text, at)}`);
  }

  private note(tile: Tile, where: 'above' | 'behind', text: string): Plan {
    const words = where === 'behind' ? text.trim().replace(/\s*\n\s*/g, ' ') : text.trim();
    const old = tile.notes?.find((n) => n.where === where);
    if (old) {
      if (words) return this.about(tile, undefined, [this.comment(old, words)]);
      const spaces = /[ \t]*$/.exec(this.text.slice(0, old.from))![0].length;
      return this.about(tile, undefined, [where === 'above' ? { from: old.from, to: tile.from, insert: '' } : { from: old.from - spaces, to: old.to, insert: '' }]);
    }
    if (!words || tile.shape === 'value') return { changes: [] };
    const { mouth } = tile;
    const at = mouth ? (mouth.style === 'braces' ? mouth.from : mouth.head) : tile.to;
    const isLast = !this.text.slice(at, lineEnd(this.text, at)).trim();
    const isOwn = !this.text.slice(lineStart(this.text, tile.from), tile.from).trim();
    const fitsBehind = isLast || !!this.grammar.aside;
    if (!isOwn && !fitsBehind) throw new No(WHY.noteHere);
    // A block in the middle of a line cannot have a line above it.
    if (where === 'above' ? isOwn : !fitsBehind) {
      const indent = indentAt(this.text, tile.from);
      const change = { from: tile.from, to: tile.from, insert: `${this.spelled('', words, tile.from)}\n${indent}` };
      return { changes: [change], focus: { change, at: change.insert.length } };
    }
    const line = words.replace(/\s*\n\s*/g, ' ');
    return this.about(tile, undefined, [{ from: at, to: at, insert: isLast ? `  ${this.spelled('', line, at)}` : ` ${this.spelled('/*', line, at)}` }]);
  }

  // ---- Names

  private rename(from: string, to: string, near?: number): Plan {
    const { names } = this.tree;
    const { uses, top } = READINGS.get(this.tree)!;
    const one = near === undefined ? named(names, from).at(-1) : (meant(names, { name: from, from: near, to: near }) ?? named(names, from).find((n) => n.from === near));
    // What lies beside a program uses names that the program makes.
    if (!one || (one.from < 0 && !LOOSE.has(this.tree))) throw new No(!one && near !== undefined && isPart(top, near) ? WHY.member : WHY.unknown(from));
    if (from === to) return { changes: [] };
    if (!this.grammar.isName(to)) throw new No(WHY.name(to, !!this.grammar.sets));
    if (this.grammar.once.includes(from)) throw new No(WHY.once(from));
    if (inClass(top, one)) throw new No(WHY.member);
    if (one.lib) throw new No(WHY.brought(from));
    const all = new Set<Name | undefined>(same(names, one));
    const mine = uses.filter((u) => u.name === from && all.has(meant(names, u)));
    // The new name must not stand for something else anywhere the old one is known.
    const other = named(names, to).find((n) => n.reach.from <= one.reach.to && n.reach.to >= one.reach.from);
    if (other) throw new No(WHY.taken(to, lineOf(this.text, other.from)));
    if (uses.some((u) => u.name === to && [one.reach, ...(one.early ?? [])].some((s) => u.from >= s.from && u.to <= s.to))) throw new No(WHY.known(to));
    const spots = new Map<number, Span>([...all].flatMap((n) => (n && n.from >= 0 ? [[n.from, n] as const] : [])));
    for (const u of mine) spots.set(u.from, u);
    return { changes: [...spots.values()].map((s) => ({ from: s.from, to: s.to, insert: to })) };
  }

  // ---- A second one

  private copy(site: Site, count: number, at?: Place): Plan {
    const { tile, parent, field, index } = site;
    if (field !== undefined || (at && isSocket(at))) {
      if (!at || !isSocket(at) || tile.shape !== 'value') throw new No(WHY.noValue);
      return this.put(this.site(at.tile).tile, at.field, this.text.slice(tile.from, tile.to), givesOf(this.tree, tile));
    }
    if (tile.shape === 'arm') {
      const owner = at?.into ? this.site(at.into).tile : parent!;
      const code = rebase(this.text, { from: tile.outer.from, to: tile.to }, this.armIndent(owner), this.solid);
      return this.hangAs(owner, tile, this.nextCase(tile, owner, code), at?.at ?? index + 1);
    }
    const run = this.run(site, count);
    const row = at ?? { into: parent?.id ?? '', at: index + run.length };
    this.fits(run.map((t) => NODES.get(t)!), row.into);
    const hole = this.hole(row.into);
    const span = outerOf(run);
    // What the blocks make gets a name of its own, in the copy only.
    const given = new Map<Name, string>();
    const taken = new Set<string>();
    for (const n of this.tree.names) {
      if (n.from < span.from || n.to > span.to || (n.reach.from >= span.from && n.reach.to <= span.to) || !this.isOwn(n)) continue;
      if (this.grammar.once.includes(n.name)) throw new No(WHY.once(n.name));
      const name = [...given].find(([x]) => x.name === n.name)?.[1] ?? fresh((x) => taken.has(x) || this.used.has(x), n.name);
      taken.add(name);
      given.set(n, name);
    }
    const spots = READINGS.get(this.tree)!.uses.flatMap((u) => {
      const name = u.from >= span.from && u.to <= span.to && u.from >= 0 ? given.get(meant(this.tree.names, u)!) : undefined;
      return name ? [{ from: u.from, to: u.to, insert: name }] : [];
    });
    const named = applied(this.text, spots).text;
    const end = span.to + named.length - this.text.length;
    const moved = spots.length ? this.grammar.read(named).solid : this.solid;
    return this.pasted(hole, row.at, rebase(named, { from: span.from, to: end }, innerIndent(this.text, hole), moved, this.pushedIn(run)), run.some(isRoomy));
  }

  // ---- Letters from elsewhere

  private bring(text: string, at: Place): Plan {
    const code = text.replace(/\r\n?/g, '\n').trim();
    if (!code) throw new No(WHY.noCode);
    const { speech } = this.tree;
    if (isSocket(at)) {
      if (!this.grammar.value(code)) throw new No(WHY.noValue);
      const [before, after] = this.grammar.around(code, 'value');
      const own = read(before + code + after, speech, MORE.get(this.tree)!);
      const made = [...sites(own).values()].find(({ tile }) => tile.from === before.length && tile.to === before.length + code.length && tile.shape === 'value')?.tile;
      const needs = this.needs(own);
      return { ...this.put(this.site(at.tile).tile, at.field, code, made && givesOf(own, made)), ...(needs && { needs }) };
    }
    const own = read(code, speech, MORE.get(this.tree)!);
    if (own.top.tiles.every((t) => t.kind === 'raw' || t.kind === 'raw-mouth') && this.isArm(code)) throw new No(WHY.arm);
    const taken = new Set<string>();
    const given = new Map<Name, string>();
    for (const n of own.names) {
      // Only what the program would know too.
      if (n.reach.to < code.length || !named(this.tree.names, n.name).length || !this.isOwn(n)) continue;
      if (this.grammar.once.includes(n.name)) throw new No(WHY.once(n.name));
      const name = [...given].find(([x]) => x.name === n.name)?.[1] ?? fresh((x) => taken.has(x) || this.used.has(x) || named(own.names, x).length > 0, n.name);
      taken.add(name);
      given.set(n, name);
    }
    const spots = READINGS.get(own)!.uses.flatMap((u) => {
      const name = given.get(meant(own.names, u)!);
      return name ? [{ from: u.from, to: u.to, insert: name }] : [];
    });
    const renamed = applied(code, spots).text;
    const nodes = this.grammar.pattern(renamed, 'line');
    this.fits(nodes, at.into);
    const hole = this.hole(at.into);
    const needs = this.needs(own);
    const plan = this.pasted(hole, at.at, rebase(renamed, { from: 0, to: renamed.length }, innerIndent(this.text, hole), this.grammar.read(renamed).solid), own.top.tiles.some(isRoomy));
    return { ...plan, ...(needs && { needs }) };
  }
  private isArm(code: string): boolean {
    try {
      return this.grammar.pattern(code, 'arm').some((n) => ['else-if', 'else', 'case', 'default', 'except', 'finally'].includes(n.k));
    } catch {
      return false;
    }
  }
  /** What all the blocks of a piece need elsewhere, each thing once. */
  private needs(own: Tree): Needs | undefined {
    const all = [...sites(own).values()].flatMap(({ tile }) => {
      const kind = own.kinds.get(tile.kind);
      const needs = kind && needsWith(kind, own.speech, Object.fromEntries(Object.entries(tile.fields).map(([n, f]) => [n, f.text])));
      return needs ? [needs] : [];
    });
    if (!all.length) return undefined;
    const lines = (of: 'top' | 'setup' | 'below'): string => [...new Set(all.flatMap((n) => n[of] ?? []))].join('\n');
    const include = [...new Set(all.flatMap((n) => n.include ?? []))];
    const [top, setup, below] = [lines('top'), lines('setup'), lines('below')];
    return { ...(include.length && { include }), ...(top && { top }), ...(setup && { setup }), ...(below && { below }) };
  }

  /** Does a second one of it need another name? Where a variable is made by giving it a value, doing that once more is fine. */
  private isOwn(n: Name): boolean {
    return !this.grammar.sets || (!n.loose && !n.lib && /^(?:function|interrupt|type|object)$/.test(n.sort));
  }

  /** Two cases with the same number would not build, so a copy gets the next one. */
  private nextCase(tile: Tile, owner: Tile, code: string): string {
    const value = tile.fields.value?.tile;
    const worth = value && worthOf(this.tree, NODES.get(value)!);
    if (worth === undefined) return code;
    const at = value!.from - tile.outer.from;
    return code.slice(0, at) + this.free(owner, worth) + code.slice(at + value!.to - value!.from);
  }
  /** The first number from this one on that no case has. */
  private free(owner: Tile, from: number): string {
    const taken = new Set((NODES.get(owner)?.arms ?? []).flatMap((a) => a.kids.map((k) => worthOf(this.tree, k))));
    let n = from;
    while (taken.has(n)) n++;
    return String(n);
  }
}

/** The place of a block when some in front of it have gone. */
function shifted(into: string, { tile, index }: Site, count: number): string {
  const base = tile.id.slice(0, tile.id.length - String(index).length);
  const rest = into.slice(base.length);
  const own = /^\d+/.exec(rest);
  return into.startsWith(base) && own && Number(own[0]) > index ? base + (Number(own[0]) - count) + rest.slice(own[0].length) : into;
}

/** Does a class stand around this letter? */
const isPart = (body: Body, at: number): boolean => body.nodes.some((n) => n.body && at >= n.body.from && at < n.body.to && (n.k === 'class' || isPart(n.body, at)));

function inClass(body: Body, name: Name): boolean {
  return body.nodes.some((n) => n.body && name.from >= n.body.from && name.from < n.body.to && (n.k === 'class' ? name.reach.from >= n.from && n.body.nodes.some((m) => name.from >= m.from && name.from < m.to && !(m.body && name.from >= m.body.from) && !m.kids.some((k) => k.k === 'param' && name.from >= k.from && name.to <= k.to)) : inClass(n.body, name)));
}
