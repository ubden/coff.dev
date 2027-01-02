import type { Text } from '@coff/catalog';
import type { End } from '@coff/project';
import { isApp } from '@coff/sketch';
import { deskOf, endsOf, hangText, onBus, spotText, type Hang, type Spot } from './links-desk.ts';
import { hereAt, socketAt } from './links-here.ts';
import { partOffers } from './links-parts.ts';
import { pinOffers } from './links-pins.ts';
import { readOf, speaksTo, withNames, type Read, type Use } from './links-read.ts';
import type { Block, Offer, Place } from './types.ts';

/** What ties a program to the circuit on the desk. */

export { mismatches } from './links-check.ts';

/** What can stand behind @ and #, and where a pin number belongs. With `blocks` the ready ones for a part are offered too. */
export function offersAt(source: string, at: number, place: Place, lang: 'tr' | 'en', blocks: readonly Block[] = []): { from: number; to: number; offers: Offer[] } | null {
  const here = hereAt(source, at, place.language === 'python');
  const desk = here && deskOf(place);
  if (!desk) return null;
  const { sign, from, to, query } = here;
  const socket = socketAt(source, here, place);
  if (!sign && !socket) return null;
  if (sign === '@' && !socket) {
    // What a part can do is written into setup() and loop() or into app_main(), and those stand in the program itself.
    if (place.file !== undefined) return null;
    const read = readOf(here.blank, place);
    const offers = read ? partOffers(desk, read, here, lang, !read.python && isApp(source) ? [] : blocks) : [];
    return offers.length ? { from, to, offers } : null;
  }
  const pins = socket ? withNames(desk, socket.pins) : readOf(here.blank, place)?.pins;
  // The name is complete, there is nothing left to offer.
  if (!pins || (!sign && pins.names.some((n) => n.name === query))) return null;
  const offers = pinOffers(desk, pins, here, socket);
  return offers.length ? { from, to, offers } : null;
}

const unique = (ends: readonly End[]): End[] => [...new Map(ends.map((e) => [e.join(' '), e])).values()];

/** What the cursor stands on, as pins to light up in the drawing. */
export function pinAt(source: string, at: number, place: Place): End[] {
  const read = readOf(source, place);
  if (!read) return [];
  const { desk, uses, pins } = read;
  const all = (list: readonly Use[]) => unique(list.flatMap((u) => (u.spot ? endsOf(desk, u.spot) : [])));
  const inside = (u: Use) => at >= u.written.at && at <= u.written.at + u.written.length;
  // A pin itself, before the head of a loop that counts through several.
  const on = uses.filter((u) => inside(u) && !u.written.loop);
  if (on.length) return all(on);
  const [a, b] = wordAround(source, at);
  const word = source.slice(a, b);
  if (word) {
    const constant = pins.names.find((n) => n.name === word);
    const spot = constant && desk.spots.get(constant.pin);
    if (spot) return endsOf(desk, spot);
    if (pins.objects.some((o) => o.name === word) || (read.python && pins.asks.some((x) => x.object?.replace('[]', '') === word))) {
      const mine = uses.filter((u) => u.asks.some((x) => x.object !== undefined && x.object.replace(/\[.*/, '') === word));
      return unique([...all(mine), ...busOf(read, word)]);
    }
  }
  const loop = uses.filter((u) => inside(u) && u.written.loop);
  if (loop.length) return all(loop);
  // Somewhere else in a call that takes a pin.
  const calls = pins.asks.filter((x) => x.at <= at && closing(source, x.at) >= at);
  const near = Math.max(...calls.map((x) => x.at));
  return all(uses.filter((u) => u.asks.some((x) => x.at === near && calls.includes(x))));
}

const wordAround = (source: string, at: number): [number, number] => [at - /[\w]*$/.exec(source.slice(Math.max(0, at - 60), at))![0].length, at + /^[\w]*/.exec(source.slice(at, at + 60))![0].length];

/** Where the brackets of a call close. */
function closing(source: string, at: number): number {
  let deep = 0;
  for (let i = source.indexOf('(', at); i >= 0 && i < source.length; i++) {
    if (source[i] === '(') deep++;
    else if (source[i] === ')' && --deep === 0) return i;
    else if (source[i] === '\n' && source[i + 1] === '\n') return i;
  }
  return -1;
}

/** SDA and SCL of the part that an object speaks to. */
function busOf(read: Read, object: string): End[] {
  const { desk, pins } = read;
  const of = pins.objects.find((o) => o.name === object)?.of;
  const parts = onBus(desk).filter((p) => (of === 'TwoWire' ? true : pins.called.some((c) => c.object === object && c.address === p.address) || (of !== undefined && speaksTo(of, p.item))));
  const board = desk.place.board.uid;
  return parts.flatMap((p) => [...endsOf(desk, p.sda), ...endsOf(desk, p.scl)].filter(([uid]) => uid === board || uid === p.placed.uid));
}

/** Small words behind the pins in a program: what hangs on each of them. Each pin is told once, where it comes first. */
export function labels(source: string, place: Place): { at: number; text: Text; shows: End[] }[] {
  const read = source.trim() ? readOf(source, place) : undefined;
  if (!read) return [];
  const { desk } = read;
  const told = new Set<number>();
  const rows = new Map<number, { spots: Spot[]; at: number }>();
  const out: { at: number; text: Text; shows: End[] }[] = [];
  for (const { written, spot } of read.uses) {
    if (!spot || told.has(spot.n)) continue;
    told.add(spot.n);
    if (written.loop) continue;
    // Several pins between the same brackets share one label behind them.
    const row = rowAround(source, written.at, written.at + written.length);
    if (row) {
      const there = rows.get(row[0]);
      if (there) there.spots.push(spot);
      else rows.set(row[0], { spots: [spot], at: row[1] });
      continue;
    }
    const text = spotText(desk, spot);
    if (text) out.push({ at: written.at + written.length, text, shows: endsOf(desk, spot) });
  }
  for (const { spots, at } of rows.values()) {
    const text = rowText(read, spots);
    if (text) out.push({ at, text, shows: unique(spots.flatMap((s) => endsOf(desk, s))) });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The brackets around a pin that stands in a row with others: `{5, 6, 7}`, `Stepper(2048, 8, 10, 9, 11)`. */
function rowAround(source: string, from: number, to: number): [open: number, behind: number] | undefined {
  const [before, after] = [source.slice(Math.max(0, from - 160), from), source.slice(to, to + 160)];
  const open = Math.max(before.lastIndexOf('('), before.lastIndexOf('{'), before.lastIndexOf('['));
  const close = after.search(/[)}\]]/);
  if (open < 0 || close < 0) return undefined;
  const inside = before.slice(open + 1) + source.slice(from, to) + after.slice(0, close);
  if ((inside.match(/(?:^|,)\s*(?:\w*\d|\w*PIN\w*|[A-Z_\d]+)\s*(?=,|$)/g)?.length ?? 0) < 2 || /;/.test(inside)) return undefined;
  return [from - before.length + open, to + close + 1];
}

/** "Motor sürücü, IN1 IN2 IN3 IN4", or the names of all the parts. */
function rowText(read: Read, spots: readonly Spot[]): Text | undefined {
  const { desk } = read;
  const all = spots.flatMap((s) => s.hangs.slice(0, 1).map((h): [Hang, Text] => [h, hangText(desk, h)]));
  if (!all.length) return undefined;
  const [first] = all as [[Hang, Text]];
  if (all.length === 1) return first[1];
  if (all.every(([h]) => h.placed.uid === first[0].placed.uid)) {
    const name = desk.names.get(first[0].placed.uid)!;
    const pins = all.map(([h]) => h.pin.label ?? h.pin.id).join(' ');
    return { tr: `${name.tr}, ${pins}`, en: `${name.en}, ${pins}` };
  }
  // Four servos in a row are "Servo motor 1, 2, 3, 4".
  const pin = new Set(all.map(([h]) => h.pin.label ?? h.pin.id));
  const list = (lang: 'tr' | 'en') => {
    const names = [...new Set(all.map(([h, x]) => desk.names.get(h.placed.uid)?.[lang] ?? x[lang]))];
    const base = names[0]!.replace(/ \d+$/, '');
    const same = names.length > 1 && names.every((n) => n.replace(/ \d+$/, '') === base && n !== base);
    const words = same ? `${base} ${names.map((n) => n.slice(base.length + 1)).join(', ')}` : names.slice(0, 3).join(', ') + (names.length > 3 ? ' …' : '');
    return pin.size === 1 && !/^(?:1|2|A|Signal|sinyal)$/i.test([...pin][0]!) && first[0].job ? `${words}: ${[...pin][0]}` : words;
  };
  return { tr: list('tr'), en: list('en') };
}
