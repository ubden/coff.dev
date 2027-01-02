import { fold, titleOf, type Item, type Text } from '@coff/catalog';
import type { Placed } from '@coff/project';
import type { PinsRead } from '@coff/sketch';
import { LIST } from '../texts-links-code.ts';
import { able, costOf, endsOf, forMemory, pinName, risksOf, spotText, type Desk, type Hang, type Spot } from './links-desk.ts';
import type { Here, Socket } from './links-here.ts';
import { fits } from './links-read.ts';
import type { Edit, Offer } from './types.ts';

/** The list of pins behind # and in every place that takes a pin. */

const words = (s: string): string[] => fold(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const known = new WeakMap<Item, string[]>();
/** Every name that a part goes by, in both languages. */
export function namesOf(item: Item, placed?: Placed): string[] {
  let list = known.get(item);
  if (!list) {
    const { aliases, works, id, category, brand } = item;
    const title = titleOf(item);
    list = [...new Set([...words(title.tr), ...words(title.en), ...(aliases ?? []).flatMap(words), ...words(works?.as ?? ''), ...words(id.split('/')[1]!), ...words(category), ...words(brand)])];
    known.set(item, list);
  }
  return placed?.name === undefined ? list : [...list, ...words(placed.name)];
}

const SIGNALS: Record<string, string> = { sda: 'sda', scl: 'scl', sck: 'sck', mosi: 'mosi', miso: 'miso', select: 'cs', tx: 'tx', rx: 'rx', servo: 'servo', light: 'led isik light', button: 'dugme buton button', analog: 'analog', sound: 'ses sound buzzer', pixels: 'neopixel led', gate: 'transistor' };

/** What a pin is found by, the closest first: its number, the parts on it, what it is able to do. */
export function matches(desk: Desk, pins: PinsRead, spot: Spot, query: string): number {
  const q = fold(query);
  if (!q) return 1;
  const own = [spot.word, String(spot.n), ...spot.ids, ...spot.ids.map((id) => id.replace(/\D+/, ''))].map(fold);
  if (own.includes(q)) return 6;
  if (own.some((w) => w.startsWith(q))) return 5;
  if (pins.names.some((x) => x.pin === spot.n && (fold(x.name).startsWith(q) || words(x.name.replace(/([a-z\d])([A-Z])/g, '$1 $2')).some((w) => w.startsWith(q))))) return 4;
  // One or two digits are the number of a pin and not a part of a name.
  if (/^\d{1,2}$/.test(q)) return 0;
  const compact = q.replace(/[-_]/g, '');
  const near = spot.hangs.some((h) => {
    const name = desk.names.get((h.load ?? h).placed.uid);
    const pin = pinName(h);
    const all = [...namesOf((h.load ?? h).item, (h.load ?? h).placed), ...words(h.pin.id), ...words(h.pin.label ?? ''), ...(pin ? [...words(pin.tr), ...words(pin.en)] : []), ...words(h.job.replace(/.*\./, '')), ...h.does.flatMap((d) => (SIGNALS[d] ?? '').split(' '))];
    return all.some((w) => w && w.startsWith(q)) || (name && [name.tr, name.en].some((s) => fold(s).replace(/[^\p{L}\p{N}]/gu, '').startsWith(compact)));
  });
  if (near) return 4;
  if ((spot.light && ['isik', 'led', 'light', 'karttaki'].some((w) => w.startsWith(q))) || (spot.button && ['dugme', 'buton', 'button', 'boot'].some((w) => w.startsWith(q)))) return 4;
  const { lines } = desk.board.chip;
  if (['sda', 'scl', 'sck', 'mosi', 'miso'].some((l) => l.startsWith(q) && q.length > 1 && lines[l as 'sda'] === spot.n)) return 3;
  return spot.pin.functions?.some((f) => fold(f).split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q) && (q.length > 1 || q === 'a'))) || (q.length > 1 && (['pwm', 'analog'] as const).some((c) => c.startsWith(q) && able(desk, spot, c))) ? 2 : 0;
}

const both = (a: Text, b: Text, by = ' · '): Text => ({ tr: a.tr + by + b.tr, en: a.en + by + b.en });
const list = (all: readonly Text[], by = ', '): Text => ({ tr: all.map((x) => x.tr).join(by), en: all.map((x) => x.en).join(by) });

/** What a chip can do on this pin, in the words of the list. */
function gifts(desk: Desk, spot: Spot): Text[] {
  const all = (['pwm', 'analog', 'touch', 'dac'] as const).filter((c) => able(desk, spot, c)).map((c) => LIST.can[c]!);
  const { lines } = desk.board.chip;
  if (spot.n === lines.sda) all.push(LIST.can['sda']!);
  if (spot.n === lines.scl) all.push(LIST.can['scl']!);
  return spot.pin.kind === 'input' ? [LIST.onlyIn, ...all] : all;
}

/** Names like SERVO_PIN tell what is meant, before anything else does. */
const meant = (name: string | undefined): string[] => (name ? words(name.replace(/([a-z\d])([A-Z])/g, '$1 $2')).filter((w) => w.length > 2 && w !== 'pin') : []);

export function pinOffers(desk: Desk, read: PinsRead, here: Here, socket: Socket | undefined): Offer[] {
  // The constant that is being written has no value yet.
  const pins = { ...read, names: read.names.filter((n) => n.name !== socket?.defines && n.at < here.from) };
  const wants = socket?.wants ?? [];
  const query = here.query;
  const hopes = meant(socket?.defines);
  const analog = wants.some((w) => w.can === 'analog');
  // The usual pins of the bus come first where one of them is asked for.
  const cost = (s: Spot) => (wants.some((w) => desk.board.chip.lines[w.can as 'sda'] === s.n) ? -1 : costOf(desk, s, analog));
  const rows = [...desk.spots.values()].flatMap((spot) => {
    const near = matches(desk, pins, spot, query);
    if (!near || (spot.hidden && !spot.light && !spot.button) || (socket?.writes && !socket.writes(spot.n))) return [];
    const memory = forMemory(spot);
    const lacks = wants.map((w) => w.can).find((can) => can !== 'digital' && !able(desk, spot, can));
    const useful = (h: Hang) => wants.length === 0 || wants.every((w) => fits(w, h) || (!w.does.length && !w.job));
    const own = !spot.hangs.length && (spot.light || spot.button);
    const ownFits = !wants.length || (spot.light && wants.some((w) => w.does.includes('light'))) || (spot.button && wants.some((w) => w.does.includes('button')));
    const hoped = hopes.some((h) => matches(desk, { ...pins, names: [] }, spot, h) === 4);
    const group = memory || lacks ? 4 : spot.hangs.length ? (spot.hangs.some(useful) ? 0 : 4) : own ? (ownFits ? 2 : 4) : 3;
    // The right part on a pin that cannot do it: this is what somebody looks for here, so it stands in front of the others.
    const missed = group === 4 && !memory && !!lacks && wants.some((w) => w.does.length > 0) && (spot.hangs.some(useful) || (own && ownFits));
    return [{ spot, near, lacks, memory, group, hoped, missed: Boolean(missed) }];
  });
  // With letters typed, the pins that have this name count, not those that are able to do something similar.
  const best = Math.max(0, ...rows.map((r) => r.near));
  const shown = query ? rows.filter((r) => (best >= 4 ? r.near >= 4 : r.near === best || best < 3)) : rows;
  const exact = (r: { spot: Spot }) => Number(fold(r.spot.word) === fold(query));
  shown.sort((a, b) => (query ? Number(b.near === 6) - Number(a.near === 6) : 0) || a.group - b.group || exact(b) - exact(a) || Number(b.missed) - Number(a.missed) || Number(b.hoped) - Number(a.hoped) || (a.group === 3 ? cost(a.spot) - cost(b.spot) : 0) || a.spot.n - b.spot.n);
  return shown.map(({ spot, lacks, memory, group }) => {
    const name = pins.names.find((x) => x.pin === spot.n)?.name;
    const text = spotText(desk, spot);
    const risks = risksOf(spot, analog);
    const what = text ?? (memory ? LIST.memory : gifts(desk, spot).length ? list(gifts(desk, spot)) : group === 3 ? LIST.plain : LIST.empty);
    const why = memory && text ? LIST.memory : lacks ? LIST.cannot(lacks)! : group === 4 && !memory ? undefined : risks.length ? LIST.careful : undefined;
    const notes = [...(name ? [LIST.named(name)] : []), ...(spot.pin.notes ?? []).filter((n) => risks.includes(n) || n.level === 'info').map((n) => n.text)];
    const word = name ?? socket?.writes?.(spot.n) ?? spot.word;
    const insert = socket?.wrap ? `${socket.wrap}(${word})` : word;
    const detail = why ? both(what, why) : what;
    return {
      label: spot.word,
      detail: name ? both(detail, { tr: name, en: name }) : detail,
      ...(notes.length && { info: list(notes, ' ') }),
      shows: endsOf(desk, spot),
      group: group === 0 ? (wants.length ? LIST.fitting : LIST.wired) : group === 2 ? LIST.own : group === 3 ? LIST.free : LIST.others,
      apply: (_, from, to): Edit => ({ changes: [{ from, to, insert }], cursor: from + insert.length }),
    };
  });
}
