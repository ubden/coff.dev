import { propOf, titleOf, type Item } from '@coff/catalog';
import { needsOf } from './kit.ts';
import { pluggedHoles, type End, type Items, type Placed, type Project, type WireColor } from './project.ts';
import { nameOf } from './rules.ts';

type Lang = 'tr' | 'en';

/** The breadboard an item stands in, with the hole under each of its legs. */
export function standsIn(p: Placed, project: Project, items: Items): { board: Placed; holes: [pin: string, hole: string][] } | undefined {
  const item = items.get(p.item);
  if (!item || item.category === 'breadboard') return undefined;
  for (const board of project.items) {
    const boardItem = items.get(board.item);
    if (boardItem?.category !== 'breadboard') continue;
    const holes = pluggedHoles(p, item, board, boardItem);
    if (holes.length) return { board, holes };
  }
  return undefined;
}

const figure = (n: number, lang: Lang) => (Math.round(n * 1000) / 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');

/** "220 Ω", "4,7 kΩ", "1 MΩ". */
export const ohmText = (ohms: number, lang: Lang): string => (ohms < 1000 ? `${figure(ohms, lang)} Ω` : ohms < 1e6 ? `${figure(ohms / 1000, lang)} kΩ` : `${figure(ohms / 1e6, lang)} MΩ`);

/** Value of a part as it is written on a bag: "10 kΩ", "red". */
export function settingsOf(item: Item, props: Placed['props'], lang: Lang): string[] {
  // Where the sliders of an own chip start says nothing about which chip it is.
  if (item.own) return [];
  // What has a name of its own is known by it. The rest would be a row of yes and no, and a password is nobody's business.
  if (item.props?.name?.type === 'text') return [propOf(item, props, 'name')].filter(Boolean).map(String);
  return Object.entries(item.props ?? {}).flatMap(([name, p]) => {
    const value = propOf(item, props, name);
    // Bridges for the address matter only where somebody changed them, and there the number says it all.
    if (name === 'address' && p.type === 'choice') return value === p.default ? [] : `${lang === 'tr' ? 'adres' : 'address'} ${value}`;
    // In the middle of a line a word begins small. Names and units stay as they are: 500 mA, A0.
    if (p.type === 'choice') return p.options.find((o) => o.value === value)?.label[lang].replace(/^\p{Lu}(?=\p{Ll})/u, (c) => c.toLocaleLowerCase(lang)) ?? [];
    if (p.type === 'text') return [];
    return p.unit === 'Ω' ? ohmText(Number(value), lang) : `${figure(Number(value), lang)} ${p.unit}`;
  });
}

/** One name for each item on the desk. Things of the same kind are numbered in the order they were placed. */
export function namesOf(project: Project, items: Items, lang: Lang): Map<string, string> {
  const plain = project.items.map((p): [string, string] => {
    const item = items.get(p.item);
    if (!item) return [p.uid, p.item];
    const own = nameOf(p, item)[lang];
    return [p.uid, p.name === undefined ? [own, ...settingsOf(item, p.props, lang)].join(', ') : own];
  });
  const total = new Map<string, number>();
  for (const [, name] of plain) total.set(name, (total.get(name) ?? 0) + 1);
  const seen = new Map<string, number>();
  return new Map(
    plain.map(([uid, name]) => {
      if (total.get(name) === 1) return [uid, name];
      const n = (seen.get(name) ?? 0) + 1;
      seen.set(name, n);
      return [uid, `${name} (${n})`];
    }),
  );
}

export interface PartLine {
  count: number;
  name: string;
  brand: string;
  model: string;
  /** Value or colour. */
  value: string;
  /** Maker's document. */
  link: string;
}

/** Everything on the desk, counted, with the wires as the last line. */
export function partsList(project: Project, items: Items, lang: Lang): PartLine[] {
  const lines = needsOf(project, items).map((n): PartLine => {
    const item = items.get(n.item);
    if (!item) return { count: n.count, name: n.item, brand: '', model: '', value: '', link: '' };
    return { count: n.count, name: titleOf(item)[lang], brand: item.brand === 'Generic' ? '' : item.brand, model: item.name, value: settingsOf(item, n.props, lang).join(', '), link: item.sources[0]?.url ?? '' };
  });
  if (project.wires.length) lines.push({ count: project.wires.length, name: lang === 'tr' ? 'Jumper kablo' : 'Jumper wire', brand: '', model: '', value: '', link: '' });
  return lines;
}

export interface WireLine {
  from: string;
  to: string;
  color: WireColor;
}

/** Every wire in words: "Arduino Uno R3 D13". */
export function wireList(project: Project, items: Items, lang: Lang): WireLine[] {
  const names = namesOf(project, items, lang);
  const word = ([uid, pinId]: End): string => {
    const placed = project.items.find((p) => p.uid === uid);
    const pin = placed && items.get(placed.item)?.pins.find((p) => p.id === pinId);
    return `${names.get(uid) ?? uid} ${pin?.label ?? pinId}`;
  };
  return project.wires.map((w) => ({ from: word(w.from), to: word(w.to), color: w.color }));
}

export interface SeatLine {
  name: string;
  board: string;
  /** "A a9, K a10". Of a part with many legs only the first and the last one, which is enough to place it. */
  holes: string;
}

/** Where the parts go that stand in a breadboard. */
export function seatList(project: Project, items: Items, lang: Lang): SeatLine[] {
  const names = namesOf(project, items, lang);
  return project.items.flatMap((p) => {
    const seat = standsIn(p, project, items);
    if (!seat) return [];
    const label = (id: string) => items.get(p.item)?.pins.find((x) => x.id === id)?.label ?? id;
    const told = seat.holes.length > 4 ? [seat.holes[0]!, seat.holes.at(-1)!] : seat.holes;
    return [{ name: names.get(p.uid)!, board: names.get(seat.board.uid)!, holes: told.map(([pin, hole]) => `${label(pin)} → ${hole}`).join(', ') }];
  });
}

/** Excel opens a file with semicolons in columns where the comma is the decimal sign. The mark at the front tells it that the text is UTF-8. */
export function toCsv(rows: (string | number)[][], lang: Lang): string {
  const cut = lang === 'tr' ? ';' : ',';
  const cell = (v: string | number): string => {
    // A cell that starts like a formula must stay text.
    const s = typeof v === 'number' ? (lang === 'tr' ? String(v).replace('.', ',') : String(v)) : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
    return /["\n\r;,]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
  };
  return `\ufeff${rows.map((r) => r.map(cell).join(cut)).join('\r\n')}\r\n`;
}
