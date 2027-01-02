import { fitsText, type Item, type Lang, type PropValues } from '@coff/catalog';
import { Called, deskBox, FILE_ROOM, GRID, mainOf, round, toDesk, WIRE_COLORS, withFiles, withoutItems, wrongName, type End, type Placed, type Project, type Turn, type WireColor } from '@coff/project';
import { boardOf, languageOf, runsLinux, runsSketches, speaksChip, speaksPython, withChips } from '@coff/sketch';
import { Wrong } from './wrong.ts';

/** What a change needs from the catalogue. The items it names have to be there already. */
export interface Stock {
  get(id: string): Item | undefined;
  /** The items with these ids, as far as they exist. */
  take(ids: Iterable<string>): Map<string, Item>;
  /** Ids that look like one that does not exist. */
  near(id: string, lang: Lang): string[];
}

export interface PartWish {
  /** Id in the catalogue. Only for a new part. */
  part?: string;
  name?: string;
  props?: PropValues;
  program?: string;
  /** Further files of the program by their names. Null takes one away. */
  files?: Record<string, string | null>;
  language?: 'arduino' | 'python' | 'assembly';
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
/** Millimetres from the middle of the desk. Nobody finds a part that is farther away. */
const FAR = 100_000;
/** Models write ten thousand parts as easily as ten, and the page would stand still over them. */
const MOST = { parts: 200, wires: 1000, together: 1000 };

/** A place on which nothing stands yet: from the top left to the right, as high as the desk is already. */
function free(placed: Placed, item: Item, project: Project, items: ReadonlyMap<string, Item>): Placed['at'] {
  // In a file somebody can write any place. At 1e300 a step to the right leads nowhere.
  const others = project.items.filter((p) => p.uid !== placed.uid && items.has(p.item) && p.at.every((n) => Math.abs(n) <= FAR)).map((p) => deskBox(p, items.get(p.item)!));
  if (!others.length) return [0, 0];
  const [, , w, h] = deskBox({ ...placed, at: [0, 0] }, item);
  const [left, top] = [Math.min(...others.map((b) => b[0])), Math.min(...others.map((b) => b[1]))];
  const high = Math.max(90, ...others.map((b) => b[1] + b[3] - top), h);
  /** Steps of the grid that lead past an edge. */
  const past = (from: number, edge: number) => Math.max(1, Math.ceil((edge - from) / GRID - 1e-9)) * GRID;
  for (let x = left; ; ) {
    let next = Infinity;
    for (let y = top; y + h <= top + high + 1e-6; ) {
      const wall = others.find((b) => x < b[0] + b[2] + GAP && x + w + GAP > b[0] && y < b[1] + b[3] + GAP && y + h + GAP > b[1]);
      if (!wall) {
        const [bx, by] = deskBox({ ...placed, at: [x, y] }, item);
        return [round(2 * x - bx), round(2 * y - by)];
      }
      y += past(y, wall[1] + wall[3] + GAP);
      next = Math.min(next, wall[0] + wall[2] + GAP);
    }
    // Everything that stood in the way in this column does so until the first of them ends.
    x += past(x, next);
  }
}

/** Carries out a change. Nothing is done unless all of it can be done. */
export function change(before: Project, wish: Change, stock: Stock, lang: Lang): Project {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const wrong: string[] = [];
  const given = { parts: Object.keys(wish.parts ?? {}).length, wires: (wish.wires ?? []).length + (wish.cut ?? []).length };
  if (given.parts > MOST.parts || given.wires > MOST.wires) throw new Wrong(t(`bir seferde en çok ${MOST.parts} parça ve ${MOST.wires} kablo olur`, `one change can hold ${MOST.parts} parts and ${MOST.wires} wires at most`));
  let project: Project = { ...before, items: [...before.items], wires: [...before.wires], ...(wish.name !== undefined && { name: wish.name }) };
  const itemsOf = () => withChips(stock.take(project.items.map((p) => p.item)), project);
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

  // The words of a change mean what stood on the desk before it. A copy, because the project grows with every part.
  called = new Called({ ...project }, itemsOf(), lang);
  /** With the breadboards that came with this change. */
  let seats: Called | undefined;
  for (const [word, given] of Object.entries(wish.parts ?? {})) {
    const { part, name, props, program, files, language, at, rot, seat }: PartWish = typeof given === 'string' ? { part: given } : given;
    const uid = called.part(word);
    const old = project.items.find((p) => p.uid === uid);
    const item = stock.get(part ?? old?.item ?? '') ?? itemsOf().get(part ?? old?.item ?? '');
    const bad = (what: string) => wrong.push(`${word}: ${what}`);
    if (!item) {
      // A few are enough to see what an id looks like, and each one is a search.
      const near = part === undefined || wrong.length > 9 ? [] : stock.near(part, lang);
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
      const known = item.props && Object.hasOwn(item.props, key) ? item.props[key] : undefined;
      const says = known?.type === 'choice' ? known.options.map((o) => o.value).join(', ') : known?.type === 'text' ? (known.hint?.[lang] ?? t(`en çok ${known.most} harf`, `up to ${known.most} letters`)) : known && `${known.min}–${known.max} ${known.unit}`;
      if (!known) bad(t(`"${key}" diye bir ayarı yok${item.props ? `. Ayarları: ${Object.keys(item.props).join(', ')}` : ''}`, `there is no setting "${key}"${item.props ? `. Its settings: ${Object.keys(item.props).join(', ')}` : ''}`));
      else if (known.type === 'text') {
        if (!fitsText(known, value)) bad(t(`"${key}" bu metni almaz. ${says}`, `"${key}" does not take this text. ${says}`));
      } else if (known.type === 'choice' ? !known.options.some((o) => o.value === value) : typeof value !== 'number' || !(value >= known.min && value <= known.max)) bad(t(`"${key}" şunlardan olmalı: ${says}`, `"${key}" has to be one of ${says}`));
    }
    if (program !== undefined && !runsSketches(item)) bad(t(`${item.name} program çalıştırmaz`, `${item.name} runs no program`));
    if (files !== undefined && !runsSketches(item)) bad(t(`${item.name} program çalıştırmaz`, `${item.name} runs no program`));
    const main = mainOf(languageOf(item, language ?? old?.language));
    const low = Object.keys(files ?? {}).map((n) => n.toLowerCase());
    const more = [...(old?.files ?? []).filter((f) => !low.includes(f.name.toLowerCase())), ...Object.entries(files ?? {}).flatMap(([name, text]) => (typeof text === 'string' ? [{ name, text }] : []))];
    for (const [file, text] of Object.entries(files ?? {})) {
      const there = old?.files?.some((f) => f.name.toLowerCase() === file.toLowerCase());
      const no =
        file.toLowerCase() === main ? { tr: 'Bu, programın kendisidir. Onu "program" alanına yaz.', en: 'This is the program itself. Write it into "program".' }
        : text === null ? (there ? undefined : { tr: `Böyle bir dosya yok. Olanlar: ${old?.files?.map((f) => f.name).join(', ') || 'yok'}`, en: `There is no such file. There is: ${old?.files?.map((f) => f.name).join(', ') || 'none'}` })
        : typeof text !== 'string' ? { tr: 'Bir metin ya da null olmalı.', en: 'It has to be a text or null.' }
        : text.length > FILE_ROOM.file ? { tr: 'Çok büyük.', en: 'It is too big.' }
        : wrongName(file, languageOf(item, language ?? old?.language), more.map((f) => f.name).filter((n) => n !== file));
      if (no) bad(`${file}: ${no[lang]}`);
    }
    // More than that and the circuit could not be opened again.
    if (files && more.length > FILE_ROOM.files) bad(t(`bir programın en çok ${FILE_ROOM.files} dosyası olur`, `a program has ${FILE_ROOM.files} files at most`));
    if (files && more.reduce((sum, f) => sum + f.text.length, 0) > FILE_ROOM.all) bad(t('dosyaların toplamı çok büyük', 'the files are too big together'));
    if (language === 'python' && !speaksPython(item)) bad(t(`${item.name} MicroPython çalıştırmaz`, `${item.name} does not run MicroPython`));
    if (language === 'assembly' && !speaksChip(boardOf(item))) bad(t(`${item.name} assembly programı çalıştırmaz, yalnız AVR çipli kartlar çalıştırır`, `${item.name} runs no programs in assembly, only boards with an AVR chip do`));
    if (language === 'arduino' && runsLinux(item)) bad(t(`${item.name} Arduino programı çalıştırmaz, Python 3 ile programlanır`, `${item.name} runs no Arduino programs, it is programmed in Python 3`));
    if (rot !== undefined && ![0, 90, 180, 270].includes(rot)) bad(t('"rot" 0, 90, 180 ya da 270 olmalı', '"rot" has to be 0, 90, 180 or 270'));
    if (at !== undefined && !(Array.isArray(at) && at.length === 2 && at.every((n) => Number.isFinite(n) && Math.abs(n) <= FAR))) bad(t(`"at" en çok ${FAR} olan iki sayı olmalı`, `"at" has to be two numbers of ${FAR} at most`));

    const { language: _, ...rest } = old ?? { uid: word, item: item.id, at: [0, 0] as [number, number], rot: 0 as Turn };
    // Nobody writes a compiled program by hand, so what takes its place is a sketch.
    const spoke = program !== undefined && old?.language === 'compiled' ? undefined : old?.language;
    const speaks = (program ?? old?.code) === undefined ? (language ?? spoke) : languageOf(item, language ?? spoke);
    let placed: Placed = { ...rest, ...(name !== undefined && { name }), ...(props && { props: { ...old?.props, ...props } }), ...(program !== undefined && { code: program }), ...(speaks && speaks !== 'arduino' && { language: speaks }), ...(rot !== undefined && { rot }) };
    if (files) placed = withFiles(placed, more);
    if (at) placed = { ...placed, at };
    else if (seat !== undefined) {
      seats ??= new Called({ ...project }, itemsOf(), lang);
      const hole = seats.end(seat);
      const board = hole && project.items.find((p) => p.uid === hole[0])!;
      const boardItem = board && itemsOf().get(board.item)!;
      if (!hole || boardItem!.category !== 'breadboard') bad(t(`"${seat}" bir breadboard deliği değil`, `"${seat}" is no hole of a breadboard`));
      else {
        const goal = toDesk(board!, boardItem!, boardItem!.pins.find((p) => p.id === hole[1])!.at);
        const here = toDesk({ ...placed, at: [0, 0] }, item, item.pins[0]!.at);
        placed = { ...placed, at: [round(goal[0] - here[0]), round(goal[1] - here[1])] };
      }
    } else if (!old) placed = { ...placed, at: free(placed, item, project, itemsOf()) };
    project.items = old ? project.items.map((p) => (p === old ? placed : p)) : [...project.items, placed];
    if (item.category === 'breadboard') seats = undefined;
  }
  if (project.items.length > Math.max(MOST.together, before.items.length)) wrong.push(t(`bir masada en çok ${MOST.together} parça olur`, `a desk holds ${MOST.together} parts at most`));

  const items = itemsOf();
  called = new Called(project, items, lang);
  const used = new Set([...project.items.map((p) => p.uid), ...project.wires.map((w) => w.id)]);
  let number = 1;
  for (const [a, b, color] of wish.wires ?? []) {
    const [from, to] = [end(a), end(b)];
    if (color !== undefined && !WIRE_COLORS.includes(color as WireColor)) wrong.push(t(`"${color}" diye bir kablo rengi yok. Renkler: ${WIRE_COLORS.join(', ')}`, `there is no wire color "${color}". Colors: ${WIRE_COLORS.join(', ')}`));
    if (!from || !to) continue;
    if (same(from, to)) wrong.push(t(`${a} ile ${b} aynı pin`, `${a} and ${b} are the same pin`));
    if (project.wires.some(joins(from, to))) continue;
    const kinds = [from, to].map(([uid, pin]) => called.itemOf(uid)?.pins.find((p) => p.id === pin)?.kind);
    const usual: WireColor = kinds.includes('ground') ? 'black' : kinds.includes('rail') || kinds.includes('supply') ? 'red' : (['green', 'yellow', 'blue', 'orange', 'purple', 'white'] as const)[project.wires.length % 6]!;
    while (used.has(`w${number}`)) number++;
    project.wires.push({ id: `w${number++}`, from, to, color: (color as WireColor | undefined) ?? usual });
  }
  if (wrong.length) throw new Wrong(wrong.join('\n'));
  return project;
}
