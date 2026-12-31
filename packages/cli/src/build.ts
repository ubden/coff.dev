import type { Item, Lang, PropValues } from '@coff/catalog';
import { Called, deskBox, freshId, GRID, round, toDesk, WIRE_COLORS, withoutItems, type End, type Placed, type Project, type Turn, type WireColor } from '@coff/project';
import { runsSketches, speaksPython } from '@coff/sketch';
import { Wrong } from './open.ts';
import type { Shelf } from './shelf.ts';

export interface PartWish {
  /** Id in the catalogue. Only for a new part. */
  part?: string;
  name?: string;
  props?: PropValues;
  program?: string;
  language?: 'arduino' | 'python';
  /** Millimetres on the desk. Without it a free place is found. */
  at?: [number, number];
  rot?: Turn;
  /** Hole of a breadboard for the first leg: `bb.e10`. */
  seat?: string;
}

/** Changes to a circuit in few words. Everything that is not named stays as it is. */
export interface Change {
  name?: string;
  parts?: Record<string, string | PartWish>;
  wires?: [from: string, to: string, color?: string][];
  remove?: string[];
  /** Wires to take away, each by its two ends. */
  cut?: [from: string, to: string][];
}

const UID = /^[A-Za-z][A-Za-z0-9_-]{0,39}$/;
/** Millimetres between things on the desk. */
const GAP = 12;

/** A place on which nothing stands yet: from the top left to the right, as high as the desk is already. */
function free(placed: Placed, item: Item, project: Project, items: ReadonlyMap<string, Item>): Placed['at'] {
  const others = project.items.filter((p) => p.uid !== placed.uid && items.has(p.item)).map((p) => deskBox(p, items.get(p.item)!));
  if (!others.length) return [0, 0];
  const [, , w, h] = deskBox({ ...placed, at: [0, 0] }, item);
  const [left, top] = [Math.min(...others.map((b) => b[0])), Math.min(...others.map((b) => b[1]))];
  const high = Math.max(90, ...others.map((b) => b[1] + b[3] - top), h);
  for (let x = left; ; x += GRID)
    for (let y = top; y + h <= top + high + 1e-6; y += GRID) {
      if (others.some((b) => x < b[0] + b[2] + GAP && x + w + GAP > b[0] && y < b[1] + b[3] + GAP && y + h + GAP > b[1])) continue;
      const [bx, by] = deskBox({ ...placed, at: [x, y] }, item);
      return [round(2 * x - bx), round(2 * y - by)];
    }
}

/** Carries out a change. Nothing is done unless all of it can be done. */
export function change(before: Project, wish: Change, shelf: Shelf, lang: Lang): Project {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const wrong: string[] = [];
  let project: Project = { ...before, items: [...before.items], wires: [...before.wires], ...(wish.name !== undefined && { name: wish.name }) };
  const itemsOf = () => shelf.take(project.items.map((p) => p.item));
  let called = new Called(project, itemsOf(), lang);
  const nobody = (name: string) => wrong.push(t(`devrede "${name}" yok. Olanlar: ${called.others(name)}`, `the circuit has no "${name}". There is: ${called.others(name)}`));
  const end = (name: string): End | undefined => {
    const found = called.end(name);
    if (!found) nobody(name);
    return found;
  };
  const same = (a: End, b: End) => a[0] === b[0] && a[1] === b[1];
  const joins = (from: End, to: End) => (w: Project['wires'][number]) => (same(w.from, from) && same(w.to, to)) || (same(w.from, to) && same(w.to, from));

  for (const [a, b] of wish.cut ?? []) {
    const [from, to] = [end(a), end(b)];
    if (!from || !to) continue;
    const left = project.wires.filter((w) => !joins(from, to)(w));
    if (left.length === project.wires.length) wrong.push(t(`${a} ile ${b} arasında kablo yok`, `there is no wire from ${a} to ${b}`));
    project.wires = left;
  }
  const gone = (wish.remove ?? []).flatMap((name) => called.part(name) ?? (nobody(name), []));
  if (gone.length) project = withoutItems(project, gone);

  for (const [word, given] of Object.entries(wish.parts ?? {})) {
    const { part, name, props, program, language, at, rot, seat }: PartWish = typeof given === 'string' ? { part: given } : given;
    called = new Called(project, itemsOf(), lang);
    const uid = called.part(word);
    const old = project.items.find((p) => p.uid === uid);
    const item = shelf.get(part ?? old?.item ?? '');
    const bad = (what: string) => wrong.push(`${word}: ${what}`);
    if (!item) {
      const near = part === undefined ? [] : shelf.near(part, lang);
      bad(part === undefined ? t('yeni bir parça için "part" gerekiyor', 'a new part needs "part"') : t(`katalogda "${part}" yok${near.length ? `. Benzerleri: ${near.join(', ')}` : ''}`, `the catalogue has no "${part}"${near.length ? `. Like it: ${near.join(', ')}` : ''}`));
      continue;
    }
    if (old && part !== undefined && part !== old.item) {
      bad(t(`bu ad zaten bir ${old.item}. Önce onu kaldır`, `this is a ${old.item} already. Remove it first`));
      continue;
    }
    if (!old && !UID.test(word)) {
      bad(t('ad bir harfle başlamalı; harf, rakam, "-" ve "_" olabilir', 'the name has to begin with a letter and may hold letters, digits, "-" and "_"'));
      continue;
    }
    for (const [key, value] of Object.entries(props ?? {})) {
      const known = item.props?.[key];
      const says = known?.type === 'choice' ? known.options.map((o) => o.value).join(', ') : known && `${known.min}–${known.max} ${known.unit}`;
      if (!known) bad(t(`"${key}" diye bir ayarı yok${item.props ? `. Ayarları: ${Object.keys(item.props).join(', ')}` : ''}`, `there is no setting "${key}"${item.props ? `. Its settings: ${Object.keys(item.props).join(', ')}` : ''}`));
      else if (known.type === 'choice' ? !known.options.some((o) => o.value === value) : typeof value !== 'number' || !(value >= known.min && value <= known.max)) bad(t(`"${key}" şunlardan olmalı: ${says}`, `"${key}" has to be one of ${says}`));
    }
    if (program !== undefined && !runsSketches(item)) bad(t(`${item.name} program çalıştırmaz`, `${item.name} runs no program`));
    if (language === 'python' && !speaksPython(item)) bad(t(`${item.name} MicroPython çalıştırmaz`, `${item.name} does not run MicroPython`));
    if (rot !== undefined && ![0, 90, 180, 270].includes(rot)) bad(t('"rot" 0, 90, 180 ya da 270 olmalı', '"rot" has to be 0, 90, 180 or 270'));
    if (at !== undefined && !(Array.isArray(at) && at.length === 2 && at.every(Number.isFinite))) bad(t('"at" iki sayı olmalı', '"at" has to be two numbers'));

    const { language: _, ...rest } = old ?? { uid: word, item: item.id, at: [0, 0] as [number, number], rot: 0 as Turn };
    const speaks = language ?? old?.language;
    let placed: Placed = { ...rest, ...(name !== undefined && { name }), ...(props && { props: { ...old?.props, ...props } }), ...(program !== undefined && { code: program }), ...(speaks === 'python' && { language: 'python' as const }), ...(rot !== undefined && { rot }) };
    if (at) placed = { ...placed, at };
    else if (seat !== undefined) {
      const hole = called.end(seat);
      const board = hole && project.items.find((p) => p.uid === hole[0])!;
      const boardItem = board && shelf.get(board.item)!;
      if (!hole || boardItem!.category !== 'breadboard') bad(t(`"${seat}" bir breadboard deliği değil`, `"${seat}" is no hole of a breadboard`));
      else {
        const goal = toDesk(board!, boardItem!, boardItem!.pins.find((p) => p.id === hole[1])!.at);
        const here = toDesk({ ...placed, at: [0, 0] }, item, item.pins[0]!.at);
        placed = { ...placed, at: [round(goal[0] - here[0]), round(goal[1] - here[1])] };
      }
    } else if (!old) placed = { ...placed, at: free(placed, item, project, itemsOf()) };
    project.items = old ? project.items.map((p) => (p === old ? placed : p)) : [...project.items, placed];
  }

  const items = itemsOf();
  called = new Called(project, items, lang);
  for (const [a, b, color] of wish.wires ?? []) {
    const [from, to] = [end(a), end(b)];
    if (color !== undefined && !WIRE_COLORS.includes(color as WireColor)) wrong.push(t(`"${color}" diye bir kablo rengi yok. Renkler: ${WIRE_COLORS.join(', ')}`, `there is no wire color "${color}". Colors: ${WIRE_COLORS.join(', ')}`));
    if (!from || !to) continue;
    if (same(from, to)) wrong.push(t(`${a} ile ${b} aynı pin`, `${a} and ${b} are the same pin`));
    if (project.wires.some(joins(from, to))) continue;
    const kinds = [from, to].map(([uid, pin]) => called.itemOf(uid)?.pins.find((p) => p.id === pin)?.kind);
    const usual: WireColor = kinds.includes('ground') ? 'black' : kinds.includes('rail') || kinds.includes('supply') ? 'red' : (['green', 'yellow', 'blue', 'orange', 'purple', 'white'] as const)[project.wires.length % 6]!;
    project.wires.push({ id: freshId(project, 'w'), from, to, color: (color as WireColor | undefined) ?? usual });
  }
  if (wrong.length) throw new Wrong(wrong.join('\n'));
  return project;
}
