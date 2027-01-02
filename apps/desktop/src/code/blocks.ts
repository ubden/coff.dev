import { fold, itemLights, itemScreens, propOf, tabOf, type Item, type Pin, type Text } from '@coff/catalog';
import { buildNets, Circuit, type Contact, type End, type Net, type Placed } from '@coff/project';
import { boardOf, build, INTERRUPTS, LIBRARIES, pinsUsed, speaksPython, standIn, writtenPin, type Board, type Problem } from '@coff/sketch';
import { moreOf } from '../program.ts';
import type { Block, Edit, Kind, Pieces, Place, Slot } from './types.ts';
import { mask, soundsLikePin, unreachable, weave, type Put, type Way } from './weave.ts';
import { wholeOf } from './whole.ts';

/** Ready pieces of program: which of them fit the desk, which pins they need, and how they get into a program. */

const t = (tr: string, en: string): Text => ({ tr, en });

export const TOPICS: readonly Block['topic'][] = ['start', 'light', 'sound', 'display', 'sense', 'move', 'time', 'logic', 'radio', 'store', 'power'];

/** The pieces for the language of the program that is open. */
export const piecesOf = (block: Block, place: Place, lang: 'tr' | 'en'): Pieces | undefined => (place.language === 'python' ? block.python : block.arduino)?.[lang];

/**
 * `listens`: the pin is only read and needs no resistor inside the chip, so a pin that can be nothing but an input will do.
 * `simple`: it is only switched on and off, or only read, so a pin that can do nothing else will do.
 */
type Asked = Slot & { listens?: boolean; simple?: boolean };

/** The slots that the pieces for this language fill. The lines of I2C count always: they only stand in the program where they are not the usual ones. */
export function slotsIn(block: Block, language: Place['language']): Asked[] {
  const pieces = language === 'python' ? block.python : block.arduino;
  const text = pieces && JSON.stringify(pieces.en);
  const says = (name: string, words: string) => new RegExp(words.replaceAll('_', name)).test(text ?? '');
  return (block.slots ?? [])
    .filter((s) => !text || s.can === 'sda' || s.can === 'scl' || text.includes(`{{${s.name}}}`))
    .map((s) => {
      const listens = s.can === 'analog' || says(s.name, 'pinMode\\(_, INPUT\\)|Pin\\(_, Pin\\.IN\\)');
      return { ...s, listens, simple: listens || says(s.name, 'pinMode\\(_, OUTPUT\\)|Pin\\(_, Pin\\.OUT\\b') };
    });
}

// ---- parts

const jobsOf = (item: Item, job: string): string[] => {
  const pins = item.works?.pins?.[job];
  return typeof pins === 'string' ? [pins] : (pins ?? []);
};

/**
 * Pins of a part that a slot means. `part` names a pin ("Trig"), a job from `works` ("trigger", or "in:2" for the third
 * pin of a list) or a function ("ANALOG OUT"). Several of them stand with a line between: "SIG | 1 | 2".
 */
export function pinsOf(item: Item, part: string): Pin[] {
  for (const word of part.split(/\s*\|\s*/)) {
    const [job, nth] = word.split(':');
    const ids = item.pins.some((p) => p.id === word) ? [word] : nth === undefined ? jobsOf(item, job!) : jobsOf(item, job!).slice(Number(nth), Number(nth) + 1);
    const found = item.pins.filter((p) => ids.includes(p.id));
    if (found.length) return found;
    const doing = item.pins.filter((p) => p.functions?.includes(word));
    if (doing.length) return doing;
  }
  return [];
}

/** Every pin that one of the words means, for things with legs that do the same: a button. */
const anyOf = (item: Item, part: string): Pin[] => [...new Set(part.split(/\s*\|\s*/).flatMap((w) => pinsOf(item, w)))];

/** The kinds of parts that a block speaks to, each with its slots. */
function kindsOf(block: Block, language: Place['language']): { kind: Kind; slots: Asked[] }[] {
  const out = new Map<string, { kind: Kind; slots: Asked[] }>();
  const add = (kind: Kind | undefined, slot?: Asked) => {
    if (!kind) return;
    const key = JSON.stringify(kind);
    if (!out.has(key)) out.set(key, { kind, slots: [] });
    if (slot) out.get(key)!.slots.push(slot);
  };
  add(block.parts);
  for (const s of slotsIn(block, language)) if (s.part) add(s.on ?? block.parts, s);
  return [...out.values()];
}

const isKind = (item: Item, props: Placed['props'], { ids, category, works, props: wanted }: Kind): boolean => {
  if (item.kind === 'board') return false;
  const alike = (category ?? works) !== undefined && (!category || item.category === category) && (!works || item.works?.as === works);
  return (!!ids?.includes(item.id) || alike) && Object.entries(wanted ?? {}).every(([k, v]) => !item.props?.[k] || propOf(item, props, k) === v);
};

/** Parts of one kind on the desk. First those with a wire to a pin that the program does not use yet, then the others with a wire. */
function ofKind({ kind, slots }: { kind: Kind; slots: Asked[] }, place: Place, used: ReadonlySet<string>): Placed[] {
  const found = place.project.items.filter((p) => {
    const item = place.items.get(p.item);
    return item && isKind(item, p.props, kind) && slots.every((s) => anyOf(item, s.part!).length > 0);
  });
  const rank = new Map(found.map((p) => {
    const pins = slots.flatMap((s) => reach(place, p, s));
    return [p, !pins.length ? 2 : pins.every((id) => used.has(id)) ? 1 : 0];
  }));
  return found.sort((a, b) => rank.get(a)! - rank.get(b)!);
}

/** Pins that the program works with, also those that only stand behind a name so far: const int LED_PIN = 9. */
function spoken(place: Place): Set<string> {
  const python = place.language === 'python';
  const board = boardOf(place.item, place.language);
  const code = wholeOf(place.board.code ?? '', { ...place, file: undefined }).text;
  const out = new Set(pinsUsed(code, place.item, python ? 'python' : undefined).keys());
  for (const [, value] of mask(code, python).matchAll(/\w*pins?\d*(?:\s*\[\w*\])?\s*=(?!=)([^;\n]+)/gi))
    for (const [word] of value!.matchAll(/(?<![\w.])[A-Z]*\d+(?![\w.])/g)) for (const id of board?.ids.get(/^\d/.test(word) ? Number(word) : (board.names[word] ?? -1)) ?? []) out.add(id);
  return out;
}

/** Parts on the desk that a block is for, the one it will take first. `uid`: the one that a person chose. */
export function partsFor(block: Block, place: Place, uid?: string): Placed[] {
  const [first] = kindsOf(block, place.language);
  const all = first ? ofKind(first, place, spoken(place)) : [];
  const chosen = all.find((p) => p.uid === uid);
  return chosen ? [chosen, ...all.filter((p) => p !== chosen)] : all;
}

/** Kinds of parts that the block needs and the desk does not have. */
export const missingFor = (block: Block, place: Place): Kind[] => kindsOf(block, place.language).filter((k) => !ofKind(k, place, new Set()).length).map((k) => k.kind);

/** Is everything that the block needs on the desk? */
export const isHere = (block: Block, place: Place): boolean => kindsOf(block, place.language).length > 0 && !missingFor(block, place).length;

// ---- wires

const isSupply = (net: Net): boolean => net.contacts.some((c) => c.item.category === 'power' || (c.item.kind === 'board' && (c.pin.kind === 'ground' || c.pin.kind === 'rail')));

/** The other side of something that a signal goes through: a resistor, a transistor, a driver, a level converter. */
function behind(c: Contact): string[] {
  const { item, pin } = c;
  if (item.props?.['ohms'] && item.category === 'passive' && item.pins.length === 2) return item.pins.filter((p) => p.id !== pin.id).map((p) => p.id);
  if (item.category === 'semiconductor' && pin.functions?.includes('SINK')) return item.pins.filter((p) => p.functions?.some((f) => f === 'BASE' || f === 'GATE')).map((p) => p.id);
  const pairs: [string, string][] = item.works?.as === 'level-shifter' ? [['high', 'low'], ['low', 'high']] : item.works?.as === 'pull-downs' || item.works?.as === 'half-bridges' ? [['out', 'in']] : [];
  return pairs.flatMap(([a, b]) => {
    const i = jobsOf(item, a).indexOf(pin.id);
    return i < 0 ? [] : jobsOf(item, b).slice(i, i + 1);
  });
}

/** Pins of the board that a pin of a part leads to, the closest one first. */
export function leads(place: Place, [uid, pin]: End): string[] {
  const nets = buildNets(place.project, place.items);
  const numbers = boardOf(place.item, place.language)?.numbers;
  const out: string[] = [];
  const seen = new Set<Net>();
  let edge = [nets.of(uid, pin)];
  while (edge.length) {
    const next: (Net | undefined)[] = [];
    for (const net of edge) {
      if (!net || seen.has(net)) continue;
      seen.add(net);
      if (isSupply(net)) continue;
      for (const c of net.contacts) {
        if (c.placed.uid === place.board.uid) {
          if (numbers?.has(c.pin.id) && !out.includes(c.pin.id)) out.push(c.pin.id);
        } else if (c.placed.uid !== uid) for (const id of behind(c)) next.push(nets.of(c.placed.uid, id));
      }
    }
    edge = next;
  }
  return out;
}

const reach = (place: Place, placed: Placed, slot: Asked): string[] => {
  const item = place.items.get(placed.item);
  const board = boardOf(place.item, place.language);
  if (!item || !board || !slot.part) return [];
  const all = anyOf(item, slot.part).flatMap((p) => leads(place, [placed.uid, p.id]));
  // Servo.h makes its signal on any pin that can give one.
  const can = slot.can === 'pwm' && slot.part === 'signal' && place.language !== 'python' ? 'digital' : slot.can;
  return [...new Set(all)].filter((id) => able(board, place, id, { ...slot, can }));
};

// ---- pins

const wakes = (pin: Pin): boolean => pin.functions?.some((f) => /^INT\d*$/.test(f)) ?? false;

/** Pins that wake an ESP32 while it sleeps deeply. The smaller chips do it in another way. */
const WAKES: Record<string, (n: number) => boolean> = {
  esp32: (n) => [0, 2, 4, 12, 13, 14, 15, 25, 26, 27].includes(n) || n >= 32,
  'esp32-s2': (n) => n <= 21,
  'esp32-s3': (n) => n <= 21,
};

/** The number that the chip itself gives a pin. A few boards count their pins in another way. */
const gpioOf = (board: Board, item: Item, id: string): number => {
  const word = [id, ...(item.pins.find((p) => p.id === id)?.functions ?? [])].map((w) => /^(?:GPIO|GP)(\d+)$/.exec(w)?.[1]).find(Boolean);
  return Number(word ?? board.numbers.get(id));
};

/** An RP2040 has two I2C lines. Two pins belong to the first, the next two to the second, and so on. */
const lineOf = (gpio: number): number => (gpio >> 1) & 1;

/** Can this pin of the board do the job? */
function able(board: Board, { item, language }: Place, id: string, { can, listens, simple }: Pick<Asked, 'can' | 'listens' | 'simple'>): boolean {
  const pin = item.pins.find((p) => p.id === id);
  const n = board.numbers.get(id);
  const does = n === undefined ? undefined : board.chip.pins.get(n);
  if (n === undefined || !pin || !does || (pin.kind !== 'io' && !(pin.kind === 'input' && listens !== false))) return false;
  const { family, model, lines } = board.chip;
  // It has no resistor, no pulses and no interrupt.
  if (family === 'esp8266' && n === 16) return can === 'any' || (can === 'digital' && simple === true);
  if (can === 'analog') return does.analog;
  if (can === 'pwm') return does.pwm && pin.kind === 'io';
  if (can === 'touch') return does.touch;
  if (can === 'interrupt') return INTERRUPTS[model]?.includes(n) ?? (wakes(pin) || !item.pins.some(wakes));
  if (can === 'wake') return WAKES[model]?.(n) ?? false;
  if (can === 'sda' || can === 'scl') {
    if (n === lines[can]) return true;
    if (family !== 'rp2040') return family.startsWith('esp') && pin.kind === 'io';
    const gpio = gpioOf(board, item, id);
    if (gpio >= 48 || gpio % 2 !== (can === 'sda' ? 0 : 1)) return false;
    // `Wire` stays on its own line, only MicroPython can take the other one.
    const own = board.ids.get(lines[can] ?? -1)?.[0];
    return language === 'python' || !own || lineOf(gpio) === lineOf(gpioOf(board, item, own));
  }
  return true;
}

/** Free pins without a warning come first, then those that are better left alone. */
function price(board: Board, pin: Pin, busy: ReadonlySet<string>, can: Slot['can'], shared: boolean): number {
  const n = board.numbers.get(pin.id);
  const { lines } = board.chip;
  const job = pin.functions ?? [];
  const bus = [lines.sda, lines.scl, lines.sck, lines.miso, lines.mosi].includes(n);
  return (
    (shared ? -40 : busy.has(pin.id) ? 100 : 0) +
    (pin.notes ?? []).reduce((s, x) => s + { info: 0, caution: 4, danger: 50 }[x.level], 0) +
    (job.includes('UART TX') || job.includes('UART RX') ? 30 : 0) +
    (can === 'sda' || can === 'scl' ? (n === lines[can] ? -20 : 0) : bus ? 3 : 0) +
    (can !== 'analog' && can !== 'pwm' && board.chip.pins.get(n!)?.analog ? 2 : 0) +
    (pin.kind === 'input' ? 10 : 0) +
    // SDA is a second name for A4 on some boards.
    (n !== undefined && board.ids.get(n)?.[0] !== pin.id ? 1 : 0) +
    (pin.optional ? 20 : 0)
  );
}

/** Is this pin a line of I2C already? Any number of parts can hang on it. */
function onBus(place: Place, id: string, can: Slot['can'], used: ReadonlySet<string>): boolean {
  if (can !== 'sda' && can !== 'scl') return false;
  const net = buildNets(place.project, place.items).of(place.board.uid, id);
  const others = net?.contacts.filter((c) => c.placed.uid !== place.board.uid && c.item.category !== 'breadboard' && !c.item.props?.['ohms']) ?? [];
  if (others.length) return others.some((c) => c.pin.functions?.includes(`I2C ${can.toUpperCase()}`));
  const board = boardOf(place.item, place.language)!;
  const code = wholeOf(place.board.code ?? '', { ...place, file: undefined }).text;
  const named = new RegExp(`\\b${can}\\s*=\\s*(?:Pin\\()?\\s*(\\w+)`).exec(code)?.[1];
  if (named) return named === writtenPin(place.item, id, 'python');
  return used.has(id) && board.numbers.get(id) === board.chip.lines[can] && /\bWire\b|\bI2C\(/.test(code);
}

/** Pins of the board that have a wire, or that the program works with. */
export function busyPins(place: Place): Set<string> {
  const nets = buildNets(place.project, place.items);
  const out = new Set(place.item.pins.filter((p) => nets.of(place.board.uid, p.id)?.contacts.some((c) => c.placed.uid !== place.board.uid && c.item.category !== 'breadboard')).map((p) => p.id));
  for (const id of spoken(place)) out.add(id);
  // Two holes for the same pin.
  const board = boardOf(place.item, place.language);
  for (const id of [...out]) for (const twin of board?.ids.get(board.numbers.get(id) ?? -1) ?? []) out.add(twin);
  return out;
}

/** Pins of the board on which something gives a voltage to measure: a knob, a sensor, the middle of two resistors. */
function measured(place: Place, board: Board): { pin: string; end: End }[] {
  const nets = buildNets(place.project, place.items);
  return place.item.pins.flatMap((p) => {
    const net = able(board, place, p.id, { can: 'analog' }) ? nets.of(place.board.uid, p.id) : undefined;
    if (!net || isSupply(net)) return [];
    const others = net.contacts.filter((c) => c.placed.uid !== place.board.uid && c.item.category !== 'breadboard');
    const halves = others.filter((c) => c.item.pins.length === 2 && (c.item.category === 'sensor' || (c.item.category === 'passive' && c.item.props?.['ohms'])));
    const from = others.find((c) => c.pin.functions?.includes('ANALOG OUT')) ?? (halves.length > 1 ? (halves.find((c) => c.item.category === 'sensor') ?? halves[0]) : undefined);
    return from ? [{ pin: p.id, end: [from.placed.uid, from.pin.id] as const }] : [];
  });
}

/** What hangs on a slot, and the pins it can have. */
export interface Filled {
  slot: Slot;
  /** The pin that the wires lead to. */
  pin?: string;
  /** A pin that the wires lead to and that cannot do the job. */
  stuck?: string;
  /** Everything that can do the job, free pins first. */
  choices: string[];
  /** The pin of the part, when the part is on the desk. */
  end?: End;
}

/** A pin for each slot: what the wires say, and what can do the job. `uid`: the part that is meant when there are several. */
export function slotsOf(block: Block, place: Place, uid?: string): Filled[] {
  const board = boardOf(place.item, place.language);
  const slots = slotsIn(block, place.language);
  if (!board) return slots.map((slot) => ({ slot, choices: [] }));
  const used = spoken(place);
  const parts = new Map(kindsOf(block, place.language).map((k) => [JSON.stringify(k.kind), ofKind(k, place, used)]));
  const busy = busyPins(place);
  // By their numbers: some boards bring a pin out twice.
  const taken = new Set<number>();
  const numberOf = (id: string): number => board.numbers.get(id)!;
  const count = new Map<string, number>();
  // What the wires say counts for all slots before anything is offered.
  const wired = slots.map((slot): Pick<Filled, 'pin' | 'stuck' | 'end'> => {
    if (!slot.part && slot.can === 'analog') {
      // Any measurement will do: the one that the program does not read yet comes first.
      const all = measured(place, board).filter((m) => !taken.has(numberOf(m.pin)));
      const found = all.find((m) => !used.has(m.pin)) ?? all[0];
      if (found) taken.add(numberOf(found.pin));
      return found ?? {};
    }
    const kind = JSON.stringify(slot.on ?? block.parts);
    const all = parts.get(kind);
    if (!slot.part || !all) return {};
    // Slots for the same pin mean one part after the other: three LEDs of a running light.
    const nth = count.get(kind + slot.part) ?? 0;
    count.set(kind + slot.part, nth + 1);
    const chosen = all.find((p) => p.uid === uid);
    const part = (chosen ? [chosen, ...all.filter((p) => p !== chosen)] : all)[nth];
    if (!part) return {};
    const pin = reach(place, part, slot).find((id) => !taken.has(numberOf(id)));
    if (pin) taken.add(numberOf(pin));
    const legs = anyOf(place.items.get(part.item)!, slot.part);
    const leg = legs.find((p) => pin && leads(place, [part.uid, p.id]).includes(pin)) ?? legs[0]!;
    const stuck = pin ? undefined : legs.flatMap((p) => leads(place, [part.uid, p.id])).find((id) => !able(board, place, id, slot));
    return { ...(pin && { pin }), ...(stuck && { stuck }), end: [part.uid, leg.id] };
  });
  const alone = slots.length === 1 && block.parts?.ids?.includes('generic/led-5mm') && !partsFor(block, place).length;
  const light = board.names['LED_BUILTIN'];
  const good = slots.map((slot) => place.item.pins.filter((p) => able(board, place, p.id, slot)));
  const out: Filled[] = [];
  // Those with few pins choose first: a knob needs one that can measure, an LED takes any. I2C has its usual pins.
  const few = (i: number): number => (slots[i]!.can === 'sda' || slots[i]!.can === 'scl' ? 0 : good[i]!.length);
  for (const i of [...slots.keys()].sort((a, b) => few(a) - few(b) || a - b)) {
    const slot = slots[i]!;
    const sda = slot.can === 'scl' && board.chip.family === 'rp2040' ? out.find((f) => f?.slot.can === 'sda') : undefined;
    const mate = sda && gpioOf(board, place.item, sda.choices[0] ?? '');
    // Both wires of I2C belong to the same line, and the pin beside SDA is the usual one.
    const apart = (gpio: number): number => (mate === undefined ? 0 : lineOf(gpio) !== lineOf(mate) ? 500 : gpio === mate + 1 ? -30 : 0);
    const cost = (p: Pin) => price(board, p, busy, slot.can, onBus(place, p.id, slot.can, used)) + (taken.has(numberOf(p.id)) ? 200 : 0) - (alone && light !== undefined && board.numbers.get(p.id) === light && !busy.has(p.id) ? 500 : 0) + apart(gpioOf(board, place.item, p.id));
    const seen = new Set<number>();
    const free = good[i]!
      .map((p) => ({ p, c: cost(p) }))
      .sort((a, b) => a.c - b.c)
      // A pin that the board brings out twice is one choice.
      .filter(({ p }) => !seen.has(numberOf(p.id)) && seen.add(numberOf(p.id)))
      .map(({ p }) => p.id);
    const { pin, ...rest } = wired[i]!;
    const choices = pin ? [pin, ...free.filter((id) => numberOf(id) !== numberOf(pin))] : free;
    if (!pin && choices[0]) taken.add(numberOf(choices[0]));
    out[i] = { slot, ...(pin && { pin }), choices, ...rest };
  }
  return out;
}

/** Does the program have the lines of this block already, for these pins? Whoever adds it again gets two of them that pull at one part. */
export function isIn(block: Block, place: Place, pins: Record<string, string>): boolean {
  const python = place.language === 'python';
  const lines = (code: string) => mask(code, python).split('\n').map((l) => l.replace(/\s+/g, '')).filter((l) => /\w/.test(l));
  const pieces = piecesOf(block, place, 'en');
  const mine = lines((pieces?.loop?.trim() ? pieces.loop : pieces?.setup) ?? '').filter((l) => !l.includes('{{'));
  const there = new Set(lines(place.board.code ?? ''));
  const used = spoken(place);
  return mine.length > 0 && mine.every((l) => there.has(l)) && Object.values(pins).every((id) => used.has(id));
}

const SPI = /SPI\b|\{\{(?:SCK|MOSI|MISO)\}\}/;

/** Pins that a block uses without a choice: the lines of SPI. */
export function fixedPins(block: Block, place: Place): { name: string; pin: string }[] {
  const board = boardOf(place.item, place.language);
  const text = JSON.stringify(piecesOf(block, place, 'en') ?? {});
  if (!board || !SPI.test(text)) return [];
  const { sck, mosi, miso } = board.chip.lines;
  // A display only listens.
  return Object.entries({ SCK: sck, MOSI: mosi, ...(block.topic !== 'display' && { MISO: miso }) }).flatMap(([name, n]) => {
    const pin = n === undefined ? undefined : board.ids.get(n)?.[0];
    return pin ? [{ name, pin }] : [];
  });
}

// ---- which blocks

const CHIPS: Record<string, string> = { avr: 'ATmega', esp32: 'ESP32', esp8266: 'ESP8266', rp2040: 'RP2040' };
const tried = new WeakMap<Block, Map<string, Text | null>>();

/** Why a block does nothing on this board, or undefined when it works. */
export function whyNot(block: Block, place: Place): Text | undefined {
  const known = tried.get(block) ?? new Map<string, Text | null>();
  tried.set(block, known);
  const key = `${place.item.id} ${place.language}`;
  let why = known.get(key);
  if (why === undefined) known.set(key, (why = judge(block, place) ?? null));
  return why ?? undefined;
}

function judge(block: Block, place: Place): Text | undefined {
  const board = boardOf(place.item, place.language);
  if (!board) return t('Bu kart program çalıştırmaz.', 'This board runs no programs.');
  const { chips } = block;
  const pieces = piecesOf(block, place, 'en');
  if (pieces?.include?.some((h) => /^(network|(ESP8266)?WiFi\.h)$/.test(h)) && !place.item.features?.some((f) => f.what === 'wifi')) return t('WiFi ister. Bu kartta WiFi yok.', 'It needs WiFi. This board has none.');
  if (chips && !chips.includes(board.chip.family)) {
    if (chips.includes('microbit')) return t('Yalnız micro:bit kartının kendi Python’unda çalışır.', 'It only works in the Python of a micro:bit.');
    const names = chips.map((c) => CHIPS[c] ?? c);
    const list = (or: string) => names.join(', ').replace(/, ([^,]*)$/, ` ${or} $1`);
    return t(`${list('ya da')} çipli bir kart ister.`, `It needs a board with the chip ${list('or')}.`);
  }
  if (!pieces) return place.language === 'python' ? t('Yalnız Arduino programında var.', 'It only exists for Arduino programs.') : t('Yalnız MicroPython programında var.', 'It only exists for MicroPython programs.');
  // The Nano Every has a newer ATmega that these libraries do not know.
  if (pieces.include?.some((h) => h.startsWith('avr/') || h === 'LowPower.h') && (board.chip.family !== 'avr' || board.chip.model === 'atmega4809')) return t('Arduino programında yalnız Uno, Nano ve Mega gibi kartlarda çalışır.', 'In an Arduino program it only works on boards such as the Uno, the Nano and the Mega.');
  if (pieces.include?.includes('BluetoothSerial.h') && board.chip.model !== 'esp32') return t('Eski tür Bluetooth ister. Bu kartın çipinde o yok.', 'It needs Bluetooth of the older kind. The chip of this board has none.');
  const spi = fixedPins(block, place);
  if (spi.length ? spi.some(({ pin }) => !place.item.pins.some((p) => p.id === pin)) : SPI.test(JSON.stringify(pieces))) return t('SPI ister. Bu kartta SPI için hazır pin yok.', 'It needs SPI. This board has no pins that are set for it.');
  const analog = JSON.stringify(pieces).includes('{{ANALOG_PIN}}');
  // What the board can do, whatever hangs on it now.
  const bare = { ...place.board, code: '' };
  const first = slotsOf(block, { ...place, board: bare, project: { ...place.project, items: [bare], wires: [] } }).map((s) => board.numbers.get(s.choices[0] ?? ''));
  if (first.includes(undefined) || (analog && !place.item.pins.some((p) => able(board, place, p.id, { can: 'analog' })))) return t('Bu kartta bu iş için pin yok.', 'This board has no pin for this job.');
  if (new Set(first).size < first.length) return t('Bu kartta bu iş için yeterince pin yok.', 'This board has too few pins for this job.');
  // The chips of one family are not all alike, and not every library knows them all. The program that comes out tells.
  // The Python of a micro:bit has no pins in `machine` and no modules for parts.
  const foreign = !chips && board.chip.family === 'microbit' && pieces.include?.some((h) => !/^(?:time|math|random|os)\b/.test(h));
  if (!foreign && (!chips || planBlock('', block, {}, place, 'en').edit.changes.length)) return undefined;
  const python = place.language === 'python';
  if (foreign && !block.arduino) return t('Bu kartın Python’unda bunun modülü yok.', 'The Python of this board has no module for it.');
  if (python && block.arduino) return t('Bu kartta yalnız Arduino programında çalışır.', 'On this board it only works in Arduino programs.');
  if (!python && block.python && speaksPython(place.item)) return t('Bu kartta yalnız MicroPython programında çalışır.', 'On this board it only works in MicroPython programs.');
  return t('Bu kartın çipi bunu yapamaz.', 'The chip of this board cannot do that.');
}

/**
 * Blocks that hold every typed word: first those with it in their title, then in the summary, the parts or the libraries, and last those that
 * write it in the program. A word that only stands inside another one counts less: "led" is not "OLED".
 */
export function findBlocks(all: readonly Block[], query: string, lang: 'tr' | 'en', more: (block: Block) => string): Block[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...all];
  const begins = words.map((w) => new RegExp(`(?<![\\p{L}\\p{N}])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'u'));
  const rank = (b: Block): number => {
    const title = fold(b.title[lang]);
    if (begins.every((r) => r.test(title))) return 0;
    const libraries = [...(b.arduino?.[lang].include ?? []), ...(b.python?.[lang].include ?? [])];
    const rest = fold([title, b.summary[lang], b.id, more(b), ...libraries].join(' '));
    if (begins.every((r) => r.test(rest))) return 1;
    if (words.every((w) => rest.includes(w))) return 2;
    const lines = fold(JSON.stringify([b.arduino?.[lang], b.python?.[lang]]));
    return words.every((w) => rest.includes(w) || (w.length > 3 && lines.includes(w))) ? 3 : 4;
  };
  const ranks = new Map(all.map((b) => [b, rank(b)]));
  return all.filter((b) => ranks.get(b)! < 4).sort((a, b) => ranks.get(a)! - ranks.get(b)!);
}

/** The blocks that work on this board. Those for parts on the desk come first. */
export function blocksFor(all: Block[], place: Place): Block[] {
  const here = new Map(all.map((b) => [b, isHere(b, place)]));
  const rank = (b: Block) => (here.get(b) ? 0 : TOPICS.length) + TOPICS.indexOf(b.topic);
  return all.filter((b) => !whyNot(b, place)).sort((a, b) => rank(a) - rank(b) || (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
}

// ---- into the program

export interface Plan {
  /** Without changes when it cannot be done; `say` tells why. */
  edit: Edit;
  /** The lines as they stand in the program afterwards. */
  puts: Put[];
  /** Why it is not possible. */
  wrong?: Text;
  /** What a person should know beside it. */
  hint?: Text;
}

const PIN_CALL = 'pinMode|digitalWrite|digitalRead|analogRead|analogWrite|tone|noTone|touchRead|pulseIn|ledcAttach|digitalPinToInterrupt|Pin|attach';

/** The pins, and what else depends on the board: how far analogRead counts, the volts of a 1, the address of a part. */
function fill(text: string, block: Block, chosen: ReadonlyMap<string, string>, written: ReadonlyMap<string, string>, source: string, place: Place, uid?: string): string {
  const board = boardOf(place.item, place.language)!;
  const { chip } = board;
  const python = place.language === 'python';
  const [part] = partsFor(block, place, uid);
  const item = part && place.items.get(part.item);
  const letters = /lcd(\d\d)(\d\d)/.exec(item?.id ?? '');
  const word = (name: string, usual: string | undefined): string => {
    const line = (n: number | undefined): string => (n === undefined ? '0' : (writtenPin(place.item, board.ids.get(n)?.[0] ?? '', python ? 'python' : undefined) ?? String(n)));
    if (written.has(name)) return written.get(name)!;
    switch (name) {
      case 'ANALOG_MAX':
        return python ? '65535' : String(2 ** chip.adcBits - 1);
      case 'VOLTS':
        return chip.adcVolts.toFixed(1);
      case 'MEASURES':
        // Two places are enough: a person measures the own sensor and writes that number here.
        return String(Number(((Number(usual) / chip.adcVolts) * (python ? 65535 : 2 ** chip.adcBits - 1)).toPrecision(2)));
      case 'BAUD':
        return /^esp/.test(chip.family) ? '115200' : '9600';
      case 'ADDRESS':
        return addressFor(block, place, source, uid) ?? usual!;
      case 'LIGHTS':
        return String((item && itemLights(item, part.props).length) || usual!);
      case 'WIDTH':
      case 'HEIGHT':
        return String((item && itemScreens(item, part.props)[0]?.pixels?.[name === 'WIDTH' ? 0 : 1]) ?? usual!);
      case 'DHT':
        return item?.id.includes('dht11') ? 'DHT11' : usual!;
      case 'TAB':
        // The library wants to know which glass is on the ST7735.
        return tabOf(item) ?? usual!;
      case 'RELAY_ON': {
        const low = item?.pins.some((p) => p.functions?.some((f) => /\(0 = on\)/.test(f)));
        return low ? (python ? '0' : 'LOW') : usual!;
      }
      case 'COLUMNS':
      case 'ROWS':
        return letters ? String(Number(letters[name === 'COLUMNS' ? 1 : 2])) : usual!;
      case 'PATH':
        for (let i = 1; ; i++) {
          const path = i === 1 ? '/' : `/${i}/`;
          if (!source.includes(`"${path}"`)) return path;
        }
      case 'I2C':
        return chip.family === 'rp2040' ? String(lineOf(gpioOf(board, place.item, chosen.get('SDA_PIN') ?? ''))) : '0';
      case 'SPI':
        // On an RP2040 eight pins belong to the first line, the next eight to the second.
        return chip.family === 'rp2040' ? String((gpioOf(board, place.item, board.ids.get(chip.lines.sck ?? -1)?.[0] ?? '') >> 3) & 1) : '1';
      case 'SCK':
        return line(chip.lines.sck);
      case 'MOSI':
        return line(chip.lines.mosi);
      case 'MISO':
        return line(chip.lines.miso);
      case 'ANALOG_PIN': {
        const { choices } = slotsOf({ ...block, slots: [{ name, title: block.title, can: 'analog' }] }, place)[0]!;
        const busy = busyPins(place);
        return writtenPin(place.item, choices.find((id) => !busy.has(id)) ?? choices[0]!, python ? 'python' : undefined)!;
      }
      case 'FULL_RANGE':
        // Without it an ESP32 measures only up to 1.1 V.
        return chip.family === 'esp32' ? ', atten=ADC.ATTN_11DB' : '';
      case 'LOCKED':
        return chip.family === 'esp32' ? ', security=3' : '';
      case 'ISR':
        return chip.family.startsWith('esp') ? 'IRAM_ATTR ' : '';
      case 'FILE_APPEND':
        return chip.family.startsWith('esp32') ? 'FILE_APPEND' : 'FILE_WRITE';
      default:
        throw new Error(`the block "${block.id}" speaks of {{${name}}}, which nobody knows`);
    }
  };
  return text.replace(/\{\{(\w+)(?::([^}]*))?\}\}/g, (_, name: string, usual: string | undefined) => word(name, usual));
}

/** The address on the I2C bus of the part on the desk, the next one when the program speaks to the first already. */
function addressFor(block: Block, place: Place, source: string, uid?: string): string | undefined {
  const all = partsFor(block, place, uid).flatMap((p) => {
    const item = place.items.get(p.item)!;
    const address = item.i2c && new Circuit(place.project, place.items).addressOf(p, item);
    return address ? [address] : [];
  });
  const low = source.toLowerCase();
  if (uid) return all[0];
  return all.find((a) => !low.includes(a.toLowerCase()) && all.some((b) => b !== a && low.includes(b.toLowerCase()))) ?? all[0];
}

/** Headers have other names on other chips: Servo.h is ESP32Servo.h on an ESP32. */
export function forChip(pieces: Pieces, board: Board): { pieces: Pieces; missing?: string } {
  const swaps = new Map<string, string>();
  let missing: string | undefined;
  const include = (pieces.include ?? []).map((h) => {
    const other = LIBRARIES[h] && standIn(h, LIBRARIES[h], board.chip.family, board.macros);
    if (other === undefined) return h;
    const [mine, theirs] = [Object.keys(LIBRARIES[h]!.classes ?? {})[0], Object.keys(LIBRARIES[other]?.classes ?? {})[0]];
    if (!other) missing = h;
    // The same library under another name: WebServer and ESP8266WebServer.
    else if (mine && theirs && mine !== theirs && h === `${mine}.h` && other === `${theirs}.h`) swaps.set(mine, theirs);
    return other || h;
  });
  const change = (text: string) => [...swaps].reduce((s, [a, b]) => s.replace(new RegExp(`\\b${a}\\b`, 'g'), b), text);
  const rest = Object.fromEntries(Object.entries(pieces).map(([k, v]) => [k, typeof v === 'string' ? change(v) : v])) as Pieces;
  return { pieces: { ...rest, include }, ...(missing && { missing }) };
}

/** MicroPython on an ESP8266 measures with ADC(0), its SPI has pins of its own, and its I2C has no number. */
function forEsp8266(pieces: Pieces): Pieces {
  const change = (text: string) => text.replace(/ADC\(Pin\((\w+)\)\{\{FULL_RANGE\}\}\)/g, 'ADC($1)').replaceAll('I2C({{I2C}}, ', 'I2C(').replaceAll('SPI({{SPI}}, sck=Pin({{SCK}}), mosi=Pin({{MOSI}}), miso=Pin({{MISO}}))', 'SPI(1)');
  return Object.fromEntries(Object.entries(pieces).map(([k, v]) => [k, typeof v === 'string' ? change(v) : v]));
}

/** `Wire.begin();` with the pins, where they are not the usual ones of the board. */
function onWire(setup: string, block: Block, chosen: ReadonlyMap<string, string>, place: Place): string {
  const board = boardOf(place.item, place.language)!;
  const { family, lines } = board.chip;
  const [sda, scl] = (['sda', 'scl'] as const).map((can) => chosen.get(block.slots?.find((s) => s.can === can)?.name ?? ''));
  if (!sda || !scl || (board.numbers.get(sda) === lines.sda && board.numbers.get(scl) === lines.scl)) return setup;
  const [a, b] = [writtenPin(place.item, sda), writtenPin(place.item, scl)];
  return setup.replace(/^( *)Wire\.begin\(\);/m, family === 'rp2040' ? `$1Wire.setSDA(${a});\n$1Wire.setSCL(${b});\n$1Wire.begin();` : `$1Wire.begin(${a}, ${b});`);
}

const no = (wrong: Text): Plan => ({ edit: { changes: [], say: wrong }, puts: [], wrong });

const firstRight = ({ line, text }: Problem): Text => t(`Önce programındaki hatayı düzelt (${line}. satır): ${text.tr}`, `First put the mistake in your program right (line ${line}): ${text.en}`);

/** The pieces of a block with the pins of this board in them, and how they are put into a program. */
export function filledBlock(source: string, block: Block, pins: Record<string, string>, place: Place, lang: 'tr' | 'en', uid?: string): { pieces: Pieces; way: (code: string) => Way } | { wrong: Text } {
  const no = (wrong: Text) => ({ wrong });
  const board = boardOf(place.item, place.language);
  const raw = piecesOf(block, place, lang);
  const python = place.language === 'python';
  if (!board || !raw) return no(python ? t('Bu blok yalnız Arduino programında var.', 'This block only exists for Arduino programs.') : t('Bu blok yalnız MicroPython programında var.', 'This block only exists for MicroPython programs.'));
  if (raw.whole !== undefined) return no(t('Bu, programın tamamı; bir parçası olarak eklenemez.', 'This is a whole program; it cannot be one part of another.'));
  const small = python && board.chip.family === 'esp8266';
  const { pieces: named, missing } = python ? { pieces: small ? forEsp8266(raw) : raw } : forChip(raw, board);
  if (missing) return no(t(`Bu kartta ${missing} çalışmaz.`, `${missing} does not work on this board.`));

  const chosen = new Map<string, string>();
  for (const { slot, pin, choices } of slotsOf(block, place, uid)) {
    const id = pins[slot.name] ?? pin ?? choices[0];
    if (!id || !writtenPin(place.item, id)) return no(t(`${slot.title.tr} için pin seç.`, `Choose a pin for: ${slot.title.en}.`));
    chosen.set(slot.name, id);
  }
  const ids = [...chosen.values()];
  const twice = ids.find((id, i) => ids.slice(0, i).some((other) => board.numbers.get(other) === board.numbers.get(id)));
  const label = (id: string | undefined) => place.item.pins.find((p) => p.id === id)?.label ?? id;
  if (twice) return no(t(`${label(twice)} pinini iki iş için seçtin. Birine başka bir pin ver.`, `You chose pin ${label(twice)} for two jobs. Give one of them another pin.`));
  const two = (['sda', 'scl'] as const).map((can) => chosen.get(block.slots?.find((s) => s.can === can)?.name ?? ''));
  const [sda, scl] = two.map((id) => (id ? gpioOf(board, place.item, id) : undefined));
  if (board.chip.family === 'rp2040' && sda !== undefined && scl !== undefined && lineOf(sda) !== lineOf(scl)) return no(t(`${label(two[0])} ile ${label(two[1])} aynı I2C hattında değil. SDA ile SCL için yan yana iki pin seç.`, `${label(two[0])} and ${label(two[1])} are not on the same I2C line. Choose two pins side by side for SDA and SCL.`));
  const written = new Map([...chosen].map(([name, id]) => [name, small && board.chip.pins.get(board.numbers.get(id)!)?.analog ? '0' : writtenPin(place.item, id, python ? 'python' : undefined)!]));
  const put = (text: string) => fill(text, block, chosen, written, source, place, uid);
  const { include, ...lines } = { ...named, ...(named.setup && !python && { setup: onWire(named.setup, block, chosen, place) }) };
  const filled: Pieces = { ...(include && { include: include.map(put) }), ...Object.fromEntries(Object.entries(lines).map(([k, v]) => [k, put(v)])) };

  const way = (code: string): Way => ({
    python,
    pins: written,
    names: python ? {} : board.names,
    // Words that the core of the board has already: LED_PIN on a few boards.
    taken: python ? [] : [...Object.keys(board.names), ...Object.keys(board.macros)],
    isPin: (name) => soundsLikePin(name) || new RegExp(`\\b(?:${PIN_CALL})\\s*\\(\\s*${name}\\b`).test(code),
    own: block.own ?? [],
    first: block.first ?? false,
  });
  return { pieces: filled, way };
}

/** Everything about adding a block: the edit, and the lines with their places for a preview. `uid`: the part that a person chose. */
export function planBlock(source: string, block: Block, pins: Record<string, string>, place: Place, lang: 'tr' | 'en', uid?: string): Plan {
  const whole = boardOf(place.item, place.language) && piecesOf(block, place, lang)?.whole;
  if (typeof whole === 'string') {
    const say = t('Yeni program yazıldı. Eskisi için geri al düğmesine bas.', 'The new program is there. Undo brings the old one back.');
    return { edit: { changes: source === whole ? [] : [{ from: 0, to: source.length, insert: whole }], say }, puts: source === whole ? [] : [{ where: 'whole', text: whole }] };
  }
  const ready = filledBlock(source, block, pins, place, lang, uid);
  if ('wrong' in ready) return no(ready.wrong);
  const { pieces: filled, way } = ready;
  const python = place.language === 'python';
  const more = moreOf(place.project, place.board);
  const before = source.trim() ? build(source, place.item, place.language, more) : undefined;
  const never = unreachable(source, filled, python);
  if (never === 'lost') return no(before?.problem ? firstRight(before.problem) : t('Programında setup() ya da loop() başka bir parçanın içinde kalmış. Süslü parantezlere bak.', 'In your program setup() or loop() stands inside something else. Look at the curly brackets.'));
  // The lines are shown all the same: somebody has to put them there by hand.
  if (never) return { ...no(never), puts: weave('', filled, way('')).puts };
  const woven = weave(source, filled, way(source));
  const { problem } = build(woven.code, place.item, place.language, more);
  if (problem && !(before?.problem && before.problem.text.en === problem.text.en)) {
    if (before?.problem) return no(firstRight(before.problem));
    return no(t(`Eklenince program çalışmaz: ${problem.text.tr}`, `The program would not run with it: ${problem.text.en}`));
  }
  const wait = woven.waits >= 200 && filled.loop?.trim() ? t(`Programının döngüsü her turda ${secondsOf(woven.waits, 'tr')} bekliyor. Yeni satırlar da o kadar bekler.`, `The loop of your program waits ${secondsOf(woven.waits, 'en')} in each round. The new lines wait as long.`) : undefined;
  // The mistake was there before; the block neither made it nor went near it. The new lines push it down.
  const old = (line: number) => problem && t(`Programında bir hata var (${problem.file ? `${problem.file}, ` : ''}${line}. satır): ${problem.text.tr}`, `Your program has a mistake (${problem.file ? `${problem.file}, ` : ''}line ${line}): ${problem.text.en}`);
  const hint = (before?.problem && old(before.problem.line)) ?? wait;
  const after = (problem && old(problem.line)) ?? wait;
  const say = t(`“${block.title.tr}” eklendi.${after ? ` ${after.tr}` : ''}`, `“${block.title.en}” is in your program.${after ? ` ${after.en}` : ''}`);
  return { edit: { changes: woven.changes, cursor: woven.cursor, say }, puts: woven.puts, ...(hint && { hint }) };
}

const secondsOf = (ms: number, lang: 'tr' | 'en'): string => `${(ms / 1000).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 2 })} ${lang === 'tr' ? 'saniye' : ms === 1000 ? 'second' : 'seconds'}`;

/** The changes that put a block into a program. Without changes when that is not possible; `say` tells why. */
export const addBlock = (source: string, block: Block, pins: Record<string, string>, place: Place, lang: 'tr' | 'en'): Edit => planBlock(source, block, pins, place, lang).edit;

/** What a program looks like after an edit. */
export const applyEdit = (source: string, edit: Edit): string => {
  let [out, done] = ['', 0];
  for (const c of edit.changes) {
    out += source.slice(done, c.from) + c.insert;
    done = c.to;
  }
  return out + source.slice(done);
};
