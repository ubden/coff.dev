import { chipsBeside, fold, type Item, type Text } from '@coff/catalog';
import { fitPart, type End } from '@coff/project';
import { isApp } from '@coff/sketch';
import { LIST, MORE } from '../texts-links-code.ts';
import { addBlock, blocksFor, isHere, partsFor, slotsOf } from './blocks.ts';
import { chipsOn, keyName, lightName, wordsFor } from './links-aboard.ts';
import { kitFor } from './links-acts.ts';
import { endsOf, freeFor, jobOf, onBus, pinName, plainly, shortName, type Desk, type Does, type Hang, type Spot } from './links-desk.ts';
import { hereAt, type Here } from './links-here.ts';
import { idfCompose, idfKit } from './links-idf-parts.ts';
import { Names, type Act, type Kit, type Part } from './links-kit.ts';
import { partsAboard } from './links-microbit.ts';
import { namesOf } from './links-pins.ts';
import { readOf, type Read } from './links-read.ts';
import type { Block, Change, Edit, Offer, Pieces, Place } from './types.ts';
import { mask, soundsLikePin, stepOf, weave } from './weave.ts';

/** The list behind @: the parts on the desk, and what the program can do with each of them. */

/** Everything that hangs on this board, in the order of its pins. What a transistor switches stands for the transistor. */
export function partsOn(desk: Desk): Part[] {
  const parts = new Map<string, Part>();
  const buses = new Map(onBus(desk).map((b) => [b.placed.uid, b]));
  for (const spot of desk.spots.values())
    for (const hang of spot.hangs) {
      const { placed, item } = hang.load ?? hang;
      const bus = buses.get(placed.uid);
      const part = parts.get(placed.uid) ?? { uid: placed.uid, placed, item, name: desk.names.get(placed.uid) ?? shortName(item, placed), on: [], ...(bus && { bus }) };
      part.on.push({ spot, hang });
      parts.set(placed.uid, part);
    }
  return [...parts.values()].filter((p) => p.item.kind !== 'board').flatMap((p) => [p, ...besides(desk, p)]);
}

/** The further chips of a part, such as the memory beside a clock: each has a line and a library of its own. */
function besides(desk: Desk, part: Part): Part[] {
  if (!part.bus) return [];
  return chipsBeside(part.item).flatMap((item, i) => {
    const address = item.i2c && Number(desk.circuit.addressOf(part.placed, item) ?? NaN);
    const [tr, en] = [item.title!.tr, item.title!.en].map((text) => text.replace(/ \([^)]*\)$/, ''));
    return address ? [{ ...part, uid: `${part.uid} ${i + 2}`, item, name: { tr: tr!, en: en! }, bus: { ...part.bus!, item, address } }] : [];
  });
}

/** Lights, buttons and chips of the board itself. */
export function ownParts(desk: Desk): Part[] {
  if (desk.board.chip.family === 'microbit') return partsAboard(desk);
  const { board, item } = desk.place;
  return [...chipsOn(desk), ...[...desk.spots.values()].flatMap((spot): Part[] => {
    if (spot.hangs.length || (!spot.light && !spot.button)) return [];
    const own = spot.light ? (spot.light.color ? 'color' : 'light') : 'button';
    const hang: Hang = { placed: board, item: { ...item, category: own === 'button' ? 'switch' : 'led' } as Item, pin: spot.pin, job: '', does: own === 'light' ? ['light'] : own === 'color' ? ['pixels'] : ['button'], low: spot.light ? spot.light.low : !spot.button!.high };
    return [{ uid: `${board.uid} ${spot.n}`, placed: board, item, name: own === 'light' ? lightName(desk, spot) : own === 'color' ? LIST.boardColor : keyName(desk, spot), on: [{ spot, hang }], own }];
    // The keys stand last, A before B and not by their pins. The lights stand by their numbers.
  }).sort((a, b) => Number(a.own === 'button') - Number(b.own === 'button') || (a.own === b.own && a.own !== 'chip' ? a.name.en.localeCompare(b.name.en, 'en', { numeric: true }) : 0))];
}

/** What the pins of a part would do if they had a wire. */
function wouldDo(item: Item): { pin: string; does: Does; low: boolean }[] {
  const { category } = item;
  if (category === 'led') {
    const legs = item.leds ?? [['A', 'K']];
    return item.pins.length > 4 ? [] : [...new Set(legs.map(([a]) => a))].map((pin) => ({ pin, does: 'light' as const, low: false }));
  }
  if (category === 'switch' && (!item.works || item.works.as === 'felt-contact')) return /keypad|dip|toggle|slide/.test(item.id) ? [] : item.pins.slice(0, 1).map((p) => ({ pin: p.id, does: 'button' as const, low: true }));
  if (category === 'sound') return item.pins.filter((p) => p.kind === 'supply' || p.id === '+').slice(0, 1).map((p) => ({ pin: p.id, does: 'sound' as const, low: false }));
  if (category === 'passive') return item.props?.['ohms'] && item.contacts ? [{ pin: item.pins[1]!.id, does: 'analog', low: false }] : [];
  if (['breadboard', 'power', 'semiconductor', 'motor'].includes(category) && !item.works?.as.startsWith('servo')) return [];
  return item.pins.flatMap((p) => {
    if (p.optional) return [];
    const [does] = plainly(item, p);
    if (does) return [{ pin: p.id, does, low: does === 'ir' }];
    if (p.functions?.includes('ANALOG OUT')) return [{ pin: p.id, does: 'analog' as const, low: false }];
    return p.kind === 'output' ? [{ pin: p.id, does: 'sense' as const, low: false }] : p.kind === 'input' ? [{ pin: p.id, does: 'drive' as const, low: false }] : [];
  });
}

const NEEDS: Partial<Record<Does, string[]>> = { analog: ['analog'], light: ['out', 'pwm'], servo: ['out', 'pwm'], sound: ['out'], drive: ['out'], trigger: ['out'], pixels: ['out'], button: ['out'], select: ['out'] };

/** Parts whose signals have no wire yet, with pins that would suit them. */
export function looseParts(desk: Desk, there: ReadonlySet<string>, used: ReadonlySet<number>): (Part & { wires: [string, string][]; ends: End[] })[] {
  const out: (Part & { wires: [string, string][]; ends: End[] })[] = [];
  for (const { placed, item } of desk.parts) {
    if (there.has(placed.uid)) continue;
    const jobs = wouldDo(item);
    if (!jobs.length || jobs.some((j) => (desk.circuit.at(placed, j.pin)?.real.length ?? 0) > 1)) continue;
    const taken = new Set(used);
    const { lines } = desk.board.chip;
    const on = jobs.flatMap(({ pin, does, low }) => {
      const line = lines[does as 'sda'] ;
      const spot: Spot | undefined = (['sda', 'scl', 'sck', 'mosi', 'miso'].includes(does) ? desk.spots.get(line ?? -1) : undefined) ?? freeFor(desk, taken, NEEDS[does] ?? [])[0];
      if (!spot) return [];
      taken.add(spot.n);
      return [{ spot, hang: { placed, item, pin: item.pins.find((p) => p.id === pin)!, job: jobOf(item, pin), does: [does], low } }];
    });
    if (on.length < jobs.length) continue;
    const [sda, scl] = [on.find((x) => x.hang.does[0] === 'sda')?.spot, on.find((x) => x.hang.does[0] === 'scl')?.spot];
    const address = Number(desk.circuit.addressOf(placed, item) ?? NaN);
    // Its supply is missing too, as long as nothing leads there.
    const power = fitPart(item, desk.place.item).wiring.filter(([p]) => !on.some((x) => x.hang.pin.id === p) && (desk.circuit.at(placed, p)?.real.length ?? 0) <= 1);
    const wires: [string, string][] = [...on.map(({ spot, hang }): [string, string] => [spot.word, hang.pin.label ?? hang.pin.id]), ...power.map(([p, b]): [string, string] => [desk.place.item.pins.find((x) => x.id === b)?.label ?? b, item.pins.find((x) => x.id === p)?.label ?? p])];
    out.push({ uid: placed.uid, placed, item, name: desk.names.get(placed.uid) ?? shortName(item, placed), on, ...(sda && scl && { bus: { placed, item, sda, scl, ...(address && { address }) } }), wires, ends: on.map((x): End => [placed.uid, x.hang.pin.id]) });
  }
  return out;
}

/** The name of a part as one word: `Servo-motor`. */
const handleOf = (name: string): string => name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');

function near(part: Part, query: string): number {
  const q = fold(query);
  if (!q) return 1;
  const handles = [part.name.tr, part.name.en].map((n) => fold(handleOf(n)));
  if (handles.includes(q)) return 3;
  if (handles.some((h) => h.startsWith(q))) return 2;
  const all = part.own === 'chip' ? [...wordsFor(part), 'kart', 'board'] : part.own === 'aboard' ? [part.name.tr, part.name.en, part.key!].map(fold) : part.own ? ['led', 'isik', 'light', 'dugme', 'button', 'boot', 'kart', 'board'].filter((w) => (part.own === 'button' ? !/led|isik|light/.test(w) : !/dugme|button|boot/.test(w))) : namesOf(part.item, part.placed);
  return q.split('-').every((w) => all.some((a) => a.startsWith(w)) || handles.some((h) => h.split('-').some((x) => x.startsWith(w)))) ? 2 : 0;
}

const joinText = (a: Text, b: Text): Text => ({ tr: `${a.tr}\n${b.tr}`, en: `${a.en}\n${b.en}` });
const pinsText = (part: Part): Text => {
  if (part.about) return part.about;
  const words = [...new Set(part.on.map((x) => x.spot.word))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  return words.length === 1 ? LIST.onPin(words[0]!) : LIST.onPins(words);
};
const showsOf = (desk: Desk, part: Part): End[] => part.on.flatMap(({ spot }) => (part.own ? endsOf(desk, spot).slice(0, 1) : endsOf(desk, spot).filter(([uid]) => uid === desk.place.board.uid || uid === part.uid || part.on.some((x) => x.hang.placed.uid === uid))));

/** Offers behind @. Without a name, and with several parts on the desk, there is one row for each of them. */
export function partOffers(desk: Desk, read: Read, here: Here, lang: 'tr' | 'en', blocks: readonly Block[]): Offer[] {
  const wired = partsOn(desk);
  const loose = looseParts(desk, new Set(wired.flatMap((p) => [p.uid, ...p.on.map((x) => x.hang.placed.uid)])), read.pins.used);
  const all: (Part & { wires?: [string, string][]; ends?: End[] })[] = [...wired, ...loose, ...ownParts(desk).filter((p) => p.own !== 'chip' || !read.python || kitFor(p, read, lang))];
  const rated = all.map((part) => ({ part, near: near(part, here.query) })).filter((x) => x.near);
  const best = Math.max(0, ...rated.map((x) => x.near));
  const close = rated.filter((x) => (best === 3 ? x.near === 3 : true)).map((x) => x.part);
  if (!here.query && close.length > 2) return close.map((part) => {
    const word = `@${handleOf(part.name[lang])}`;
    return {
      label: word,
      detail: part.wires ? LIST.notWired : pinsText(part),
      ...(part.wires && { info: LIST.missingWire(part.wires) }),
      shows: part.ends ?? showsOf(desk, part),
      group: part.own ? LIST.own : LIST.desk,
      more: true,
      apply: (_, from, to): Edit => ({ changes: [{ from, to, insert: word }], cursor: from + word.length }),
    };
  });
  // Ready blocks look for their pins themselves. With several parts of this name they would stand there once for each.
  const found = close.filter((p) => !p.own || p.own === 'chip');
  const alone = here.command && found.length === 1 ? found[0] : undefined;
  const app = !read.python && isApp(read.source);
  const rows = close.flatMap((part): Offer[] => {
    const kit = app ? idfKit(part, read, lang) : kitFor(part, read, lang);
    const group: Text = part.own ? { tr: `${part.name.tr}, ${pinsText(part).tr}`, en: `${part.name.en}, ${pinsText(part).en}` } : { tr: `${part.name.tr}, ${part.wires ? LIST.notWired.tr : pinsText(part).tr}`, en: `${part.name.en}, ${part.wires ? LIST.notWired.en : pinsText(part).en}` };
    const shows = part.ends ?? showsOf(desk, part);
    const missing = kit ? (app ? kit : lacking(kit, read)) : {};
    const adds = [...(missing.include ?? []).map((h) => (read.python ? h.replace(/^(\w+)\.(\w+|\*)$/, 'from $1 import $2').replace(/^\w+$/, 'import $&') : `#include <${h}>`)), ...[missing.top, missing.setup, missing.below].flatMap((s) => s?.split('\n').filter((l) => /^\S/.test(l) && l !== '}') ?? [])].map((l) => l.replace(/\s*(?:\/\/|#(?!include)).*$/, '').replace(/ \{$/, ''));
    const info = [...(part.wires ? [LIST.missingWire(part.wires)] : []), ...(adds.length ? [LIST.adds(adds)] : [])].reduce<Text | undefined>((a, b) => (a ? joinText(a, b) : b), undefined);
    const row = (act: Act, label: string, extra?: Text): Offer => ({ label: fitting(label, act.say[lang]), detail: act.say, ...(info && { info }), shows, group: extra ?? group, apply: (source, from, to) => (app ? idfCompose(source, from, to, read.pins.bodies, missing, act) : compose(source, from, to, desk.place, missing, act)) });
    const acts = (kit?.acts ?? []).filter((a) => here.command || a.value !== undefined);
    // A value shows without its variable: the row is narrow, and what it means has to fit behind it.
    const offers = acts.map((a) => row(a, a.value ?? telling(a.code!, acts.flatMap((o) => (o !== a && o.code ? [o.code] : [])))));
    if (!here.command || !kit) offers.push(...part.on.slice(0, 8).map(({ spot, hang }): Offer => {
      const word = read.pins.names.find((n) => n.pin === spot.n)?.name ?? spot.word;
      const its = part.own && part.own !== 'chip' ? undefined : pinName(hang);
      return { label: word, detail: its ? LIST.itsPin(its) : LIST.onPin(spot.word), shows, group, apply: (_, from, to) => ({ changes: [{ from, to, insert: word }], cursor: from + word.length }) };
    }));
    if (kit && here.command && adds.length) offers.push({ ...row({ say: LIST.onlyReady, code: '' }, first([missing.top, missing.setup, missing.below].find(Boolean) ?? adds[0]!)) });
    if (part === alone && kit?.object?.there) offers.push(...others(kit.object, kit.acts, new Names(read, lang)).map((a) => row(a, a.value ?? a.code!, LIST.more)));
    return offers;
  });
  const ready = alone ? readyFor(desk, alone, blocks).map((b): Offer => ({
    label: b.title[lang],
    detail: LIST.block,
    info: b.summary,
    shows: alone.ends ?? showsOf(desk, alone),
    group: LIST.ready,
    apply: (source, start, end) => {
      const cut = emptied(source, start, end, read.python);
      const pins = Object.fromEntries(slotsOf(b, desk.place, alone.uid).flatMap((f) => (f.pin ? [[f.slot.name, f.pin]] : [])));
      const rest = source.slice(0, cut.from) + cut.insert + source.slice(cut.to);
      const close = closing(mask(rest, read.python), stepOf(rest, read.python), read.python);
      const edit = addBlock(rest + close, b, pins, desk.place, lang);
      // What was typed stays when it cannot be done, and its line counts: `say` tells why, and then it can be chosen again.
      if (!edit.changes.length) return addBlock(source.slice(0, start) + source.slice(end) + close, b, pins, desk.place, lang);
      if (!close) return behind(cut, edit);
      // A block is a whole piece: the brackets come along with it.
      const late = edit.changes.filter((c) => c.to > rest.length);
      const from = Math.min(rest.length, ...late.map((c) => c.from));
      const tail = applied((rest + close).slice(from), late.map((c) => ({ from: c.from - from, to: c.to - from, insert: c.insert })));
      return behind(cut, { ...edit, changes: [...edit.changes.filter((c) => c.to <= rest.length), { from, to: rest.length, insert: tail }] });
    },
  })) : [];
  return [...rows, ...ready];
}

/** Lines that only make room for the one that counts. */
const PREPARES = /\.(?:setCursor|move_to|clearDisplay|clearBuffer|clear|firstPage)\(|\.fill\(0\)|^\w+ [\w, ]+(?:\[\w+\])?;$/;
/** The line of an action that says what it does, without what it has in common with the others. */
const telling = (code: string, others: readonly string[]): string => {
  const rows = code.replace(/\s*\$0/g, '').split('\n').map((l) => l.trim());
  if (rows.length < 2 || !PREPARES.test(rows[0]!)) return first(code);
  const known = new Set(others.flatMap((o) => o.split('\n').map((l) => l.trim())));
  const row = rows.findLast((l) => !known.has(l) && !/^\}|\{$|\.(?:display|show|sendBuffer|writeDisplay)\(\);?$/.test(l) && !PREPARES.test(l));
  return row ? `${row} …` : first(code);
};

/** The list is 420 pixels wide, and what a line does has to stay readable behind it. */
function fitting(label: string, detail: string): string {
  const room = Math.max(28, Math.floor((375 - detail.length * 6.5) / 8.1));
  return label.length > room ? `${label.slice(0, room - 1).trimEnd()}…` : label;
}

const first = (code: string): string => {
  const rows = code.replace(/\s*\$0/g, '').split('\n');
  const row = rows[0]!.replace(/\s*(?:\/\/|#(?!include)).*$/, '');
  return rows.length > 1 ? `${row} …` : row;
};
/** A value that stands alone goes into a variable. */
const line = (a: Act, python: boolean): string => (a.code ?? (a.into ? (python ? `${a.into[1]} = ${a.value}` : `${a.into[0]} ${a.into[1]} = ${a.value};`) : `${a.value}${python ? '' : ';'}`));

/** Ready blocks for each part, without those that need more than the pin on its wire can do. They only change with the parts and wires. */
const READY = new WeakMap<Desk, { from: readonly Block[]; of: Map<string, Block[]> }>();
export function readyFor(desk: Desk, part: Part & { wires?: unknown }, blocks: readonly Block[]): Block[] {
  if (part.own || !blocks.length) return [];
  let known = READY.get(desk);
  if (known?.from !== blocks) {
    const of = new Map<string, Block[]>();
    // Only those whose other parts are here too: a list of what can be done now.
    for (const b of blocksFor([...blocks], desk.place)) if (b.parts && isHere(b, desk.place)) for (const { uid } of partsFor(b, desk.place)) of.set(uid, [...(of.get(uid) ?? []), b]);
    READY.set(desk, (known = { from: blocks, of }));
  }
  return (known.of.get(part.uid) ?? []).filter((b) => part.wires || slotsOf(b, desk.place, part.uid).every((f) => f.pin || f.end?.[0] !== part.uid)).slice(0, 5);
}

/** What else an object can do, without what stands in the list already. */
export function others(object: { name: string; of: string }, acts: readonly Act[], names: Names): Act[] {
  const used = new Set(acts.flatMap((a) => [...`${a.code ?? ''}${a.value ?? ''}`.matchAll(/\.(\w+)\(/g)].map((m) => m[1]!)));
  return (MORE[object.of] ?? []).filter(([code]) => !used.has(/\$\.(\w+)/.exec(code)![1]!)).slice(0, 8).map(([code, say, into]): Act => {
    const text = code.replaceAll('$', object.name);
    const [type, name] = into?.split(' ') ?? [];
    return type && name ? { say, value: text, into: [names.read.python ? '' : type, names.local(name)] } : { say, code: text };
  });
}

/** The program has the object and makes it ready somewhere, perhaps with a loop over a list, or in a function that it is handed to. */
function isAwake({ object, setup = '' }: Kit, bare: string): boolean {
  if (!object?.there) return false;
  const name = object.name.replace(/\[.*/, '');
  const ways = setup.split('\n').flatMap((l) => (l.startsWith(`${object.name}.`) ? /\.(\w+)\(/.exec(l)![1]! : []));
  return new RegExp(`\\b${name}(?:\\s*\\[[^\\]]*\\])?\\s*\\.\\s*(?:${ways.filter((w) => w !== 'setTextColor').join('|') || '-'})\\s*\\(|[(,]\\s*&?\\s*${name}\\s*[,)]`).test(bare);
}

/** The pieces of a kit that the program does not have. */
export function lacking(kit: Kit, read: Read): Pieces {
  const bare = mask(read.source, read.python);
  const out: Pieces = {};
  const include = (kit.include ?? []).filter((h) => (read.python ? !hasModule(bare, h) : !new RegExp(`#\\s*include\\s*[<"]${h.replace(/[.+]/g, '\\$&')}[>"]`).test(read.source)));
  if (kit.top) out.top = kit.top;
  if (kit.below) out.below = kit.below;
  // Commands that are there already, with a pin or for an object, are not written twice.
  const ready = isAwake(kit, bare);
  const setup = (kit.setup ?? '').split('\n').filter((l) => {
    // One colour has to be named on a display that knows only one: without it nothing is seen.
    if (ready && !/\.setTextColor\(\w+\);/.test(l)) return false;
    const [, callee, pin] = /^(\w+(?:\.\w+)?)\(([^,)]*)/.exec(l) ?? [];
    if (!callee) return !!l;
    if (callee === 'delay') return true;
    if (callee === 'pinMode') return !read.pins.asks.some((a) => a.by === 'pinMode' && a.pins.some((p) => p.pin === numberOf(read, pin!, kit.top)));
    if (callee === 'digitalWrite') return !read.pins.asks.some((a) => a.by === 'digitalWrite' && a.pins.some((p) => p.pin === numberOf(read, pin!, kit.top)));
    return !new RegExp(`\\b${callee.replace('.', '\\s*\\.\\s*')}\\s*\\(`).test(bare);
  }).join('\n');
  if (setup) out.setup = setup;
  if (kit.loop && !new RegExp(`\\b${/^\w+\.\w+/.exec(kit.loop)![0].replace('.', '\\s*\\.\\s*')}\\s*\\(`).test(bare)) out.loop = kit.loop;
  if (include.length && (!read.python || out.top || out.below)) out.include = include;
  return out;
}

const hasModule = (bare: string, module: string): boolean => {
  const [from, name] = module.split('.');
  return name ? new RegExp(`^\\s*from\\s+${from}\\s+import\\b[^\\n]*${name === '*' ? '\\*' : `\\b${name}\\b`}`, 'm').test(bare) : new RegExp(`^\\s*import\\b[^\\n]*\\b${from}\\b`, 'm').test(bare);
};
function numberOf(read: Read, word: string, top = ''): number | undefined {
  const made = new RegExp(`\\b${word} = (\\w+);`).exec(top)?.[1];
  return read.pins.names.find((n) => n.name === word)?.pin ?? [...read.desk.spots.values()].find((s) => s.word === (made ?? word))?.n ?? read.desk.board.names[word];
}

// ---- putting it into the program

/** The program without the words behind the sign. */
const blanked = (source: string, from: number, to: number): string => source.slice(0, from) + ' '.repeat(to - from) + source.slice(to);

/** Takes the words away, and their line when nothing else stands in it. */
function clearing(source: string, from: number, to: number): Change {
  const start = source.lastIndexOf('\n', from - 1) + 1;
  const end = source.indexOf('\n', to);
  return !source.slice(start, from).trim() && end >= 0 && !source.slice(to, end).trim() ? { from: start, to: end + 1, insert: '' } : { from, to, insert: '' };
}

/** The same where a block of Python would be left without a command. */
function emptied(source: string, from: number, to: number, python: boolean): Change {
  const cut = clearing(source, from, to);
  return python && /:[^\S\n]*\n[^\S\n]*$/.test(source.slice(0, from)) && !/^[^\S\n]*\n+[^\S\n]+\S/.test(source.slice(to)) ? { from, to, insert: 'pass' } : cut;
}

/** An edit of the program after this change, for the program before it. */
function behind(cut: Change, { changes, ...rest }: Edit): Edit {
  const end = cut.from + cut.insert.length;
  const back = (p: number) => (p <= cut.from ? p : p >= end ? p - end + cut.to : p);
  const all = changes.map((c) => ({ from: back(c.from), to: back(c.to), insert: c.insert }));
  const whole = all.some((c) => c.from <= cut.from && c.to >= cut.to);
  return { changes: [...all, ...(whole ? [] : [cut])].sort((a, b) => a.from - b.from || a.to - b.to), ...rest };
}

const applied = (source: string, changes: readonly Change[]): string => [...changes].sort((a, b) => b.from - a.from || b.to - a.to).reduce((s, c) => s.slice(0, c.from) + c.insert + s.slice(c.to), source);
/** The place behind these lines, which stand in the program from here on. */
const behindLines = (source: string, from: number, lines: string): number => lines.trim().split('\n').reduce((at, l) => (source.indexOf(l.trim(), at) < 0 ? at : source.indexOf(l.trim(), at) + l.trim().length), from);

/** Two sets of changes in one. What would stand in the middle of the first goes to its edge. */
function merge(mine: Change[], others: readonly Change[], cursor?: number): Edit {
  const out = [...mine];
  for (const c of others) {
    const own = mine.find((m) => c.from < m.to && c.to > m.from) ?? mine.find((m) => c.from === c.to && c.from > m.from && c.from < m.to);
    if (!own) out.push(c);
    // The same empty letters are rewritten by both.
    else out.push(...(c.insert.trim() ? [{ from: c.from <= own.from ? Math.min(c.from, own.from) : own.to, to: c.from <= own.from ? own.from : Math.max(own.to, c.to), insert: c.insert }] : []));
  }
  const order = new Map(out.map((c, i) => [c, mine.includes(c) ? -1 : i]));
  out.sort((a, b) => a.from - b.from || a.to - b.to || order.get(b)! - order.get(a)!);
  const at = cursor === undefined ? undefined : cursor + out.filter((c) => !mine.includes(c) && c.from <= mine[0]!.from).reduce((n, c) => n + c.insert.length - (c.to - c.from), 0);
  return { changes: out.filter((c) => c.from < c.to || c.insert), ...(at !== undefined && { cursor: at }) };
}

/** Somebody who is still writing has not closed every bracket yet. These are missing. */
function closing(bare: string, step: string, python: boolean): string {
  const open = python ? 0 : Math.max(0, [...bare].reduce((n, c) => n + Number(c === '{') - Number(c === '}'), 0));
  return Array.from({ length: open }, (_, i) => `\n${step.repeat(open - 1 - i)}}`).join('');
}

/** Writes an action at the cursor, and everything it needs where that belongs. */
function compose(source: string, from: number, to: number, place: Place, missing: Pieces, act: Act): Edit {
  const python = place.language === 'python';
  const command = hereAt(source, to, python)?.command ?? true;
  // In Python an empty line could end a block, a 0 stands for the lines that come.
  const blank = python ? `${source.slice(0, from)}${'0'.padEnd(to - from)}${source.slice(to)}` : blanked(source, from, to);
  const read = readOf(blank, place)!;
  const bare = mask(blank, python);
  const step = stepOf(blank, python);
  // What has to run in every round stands in front of a command. For a value in the middle of one it goes to the start of the loop.
  const { loop: round, ...others } = missing;
  const pieces: Pieces = { ...others, ...(!command && round && { loop: round }) };
  if (act.include && python) pieces.include = [...(pieces.include ?? []), ...act.include.filter((m) => !hasModule(bare, m))];
  const way = { python, pins: new Map<string, string>(), names: python ? {} : read.desk.board.names, isPin: (name: string) => soundsLikePin(name) || read.pins.names.some((n) => n.name === name), own: [], first: !!round };
  const close = closing(bare, step, python);
  // What belongs behind the last function closes them.
  const woven = (p: Pieces) => (Object.values(p).some((v) => v?.length) ? weave(blank + close, p, way).changes.flatMap((c) => (c.to <= blank.length ? c : c.insert.trim() ? { from: Math.min(c.from, blank.length), to: blank.length, insert: close + c.insert } : [])) : []);

  const start = source.lastIndexOf('\n', from - 1) + 1;
  const indent = /^[^\S\n]*/.exec(source.slice(start, from))![0];
  const steps = (code: string) => code.replaceAll(python ? '    ' : '  ', step).split('\n');
  const body = !command ? act.value! : act.code === '' ? (round ?? '') : `${round ? `${round}\n` : ''}${line(act, python)}`;
  const inBody = [...read.pins.bodies].find(([, [a, b]]) => from > a && from <= b)?.[0];

  // Between the functions of a sketch nothing can run: the lines go into the loop.
  if (!python && command && !inBody && body) {
    const cut = clearing(source, from, to);
    const rest = source.slice(0, cut.from) + source.slice(cut.to);
    const { changes, cursor } = weave(rest, { ...pieces, loop: body.replace(/\s*\$0/g, '') }, way);
    return behind(cut, { changes, cursor: behindLines(applied(rest, changes), cursor, body.split('$0')[0]!) });
  }

  // `void loop() { @LED }`: several commands get lines of their own there.
  const rows = steps(body);
  const spread = !python && command && rows.length > 1 && /\{[^\S\n]*$/.test(bare.slice(start, from));
  const hole = spread ? bare.slice(0, from).trimEnd().length : from;

  // What gets ready stands in front of what uses it.
  const ahead: Change[] = [];
  let changes = woven(pieces);
  if (!python && inBody === 'setup' && pieces.setup) {
    const [a, b] = read.pins.bodies.get('setup')!;
    const at = commandStart(bare, a, from);
    const line = source.lastIndexOf('\n', at - 1) + 1;
    const inset = source.slice(line, at);
    const all = steps(pieces.setup);
    ahead.push(inset.trim() ? { from: Math.min(at, hole), to: Math.min(at, hole), insert: all.map((l) => (spread && at === from ? `\n${indent}${step}${l}` : `${l} `)).join('') } : { from: line, to: line, insert: all.map((l) => `${inset}${l}\n`).join('') });
    changes = changes.filter((c) => c.from <= a || c.from > b);
  }
  if (pieces.top && !(python ? indent : inBody) && body && changes.some((c) => c.from >= to && c.insert.includes(pieces.top!.split('\n')[0]!))) {
    const { top, ...others } = pieces;
    changes = woven(others);
    ahead.push({ from: start, to: start, insert: `${top}\n` });
  }

  const rest = /^[^\n]*/.exec(source.slice(to))![0].trim();
  const edge = /^[^\S\n]*(?:case\b|default\s*:)/.test(bare.slice(start, from)) ? indent + step : indent;
  let text = command ? steps(body).join(`\n${edge}`) : body;
  if (!text) {
    // A block of Python has at least one command.
    if (!(python && /:\s*$/.test(bare.slice(0, start)) && !/^\n+[^\S\n]+\S/.test(bare.slice(to).replace(/^[^\n]*/, '')))) return merge([clearing(source, from, to)], [...ahead, ...changes]);
    text = 'pass';
  }
  if (spread) {
    const tail = /^[^\S\n]*/.exec(source.slice(to))![0].length;
    const lines = rows.map((l) => `\n${indent}${step}${l}`).join('');
    const mark = lines.indexOf('$0');
    return merge([{ from: hole, to: to + tail, insert: `${lines.replace('$0', '')}\n${indent}${rest.startsWith('}') || !rest ? '' : step}` }], [...ahead, ...changes], hole + (mark < 0 ? lines.length : mark));
  }
  // Several commands behind `if (…)` stand between brackets, and in Python in lines of their own.
  const top = rows.filter((l) => /^[^\s}]/.test(l)).length;
  if (command && (python ? rows.length > 1 && /:[^\S\n]*$/.test(bare.slice(start, from)) : top > 1)) {
    const lead = python ? { at: bare.slice(0, from).trimEnd().length, indent } : leadOf(bare, from);
    if (lead) {
      const inner = rows.map((l) => `\n${lead.indent}${step}${l}`).join('') + (python ? '' : `\n${lead.indent}}`);
      const [open, plain] = [python ? '' : ' {', !source.slice(lead.at, from).trim()];
      // A comment stays between the two.
      const mine = plain ? [{ from: lead.at, to, insert: open + inner }] : [{ from: lead.at, to: lead.at, insert: open }, { from: start - 1, to, insert: inner }];
      return merge(mine, [...ahead, ...changes], mine.at(-1)!.from + open.length + inner.length);
    }
  }
  const at = text.indexOf('$0');
  const insert = text.replace('$0', '') + (command && rest && !rest.startsWith('}') && !/^(?:\/\/|#)/.test(rest) ? `\n${indent}` : '');
  return merge([{ from, to, insert }], [...ahead, ...changes], from + (at < 0 ? text.length : at));
}

/** Behind `if (…)`, `else` and their like, where only one command may follow: the place right behind them, and how far in they stand. */
function leadOf(bare: string, from: number): { at: number; indent: string } | undefined {
  const head = bare.slice(0, from).trimEnd();
  let at = head.length;
  if (head.endsWith(')')) {
    for (let deep = 0; at > 0; ) {
      const c = head[--at];
      if (c === ')') deep++;
      else if (c === '(' && --deep === 0) break;
    }
  }
  const word = /\b(?:if|for|while|else|do)\s*$/.exec(head.slice(0, at));
  if (!word || (at === head.length) !== /^(?:else|do)/.test(word[0])) return undefined;
  const line = head.slice(head.lastIndexOf('\n', word.index) + 1, word.index);
  return { at: head.length, indent: /^[^\S\n]*/.exec(line)![0] };
}

/** The start of the command in this body that holds the place, with every `if` and every bracket around it. */
function commandStart(bare: string, open: number, at: number): number {
  let [start, deep] = [open + 1, 0];
  for (let i = open + 1; i < at; i++) {
    if ('({['.includes(bare[i]!)) deep++;
    else if (')}]'.includes(bare[i]!)) deep--;
    if (!deep && /[;}]/.test(bare[i]!) && !/^\s*(?:else\b|while\b|[;,.)])/.test(bare.slice(i + 1, at))) start = i + 1;
  }
  return start + /^\s*/.exec(bare.slice(start, at))![0].length;
}
