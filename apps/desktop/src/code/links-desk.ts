import { colorLight, itemLights, titleOf, type Item, type Pin, type Text } from '@coff/catalog';
import { buttonsOf, Circuit, legsOf, type Contact, type End, type Placed, type Project } from '@coff/project';
import { boardOf, isApp, writtenPin, type Board } from '@coff/sketch';
import type { Place } from './types.ts';

/** What the wires bring to the pins of a board: the parts behind resistors, transistors and level converters, and what a program does with each. */

type Known = NonNullable<ReturnType<Circuit['at']>>;

export type Does =
  | 'servo' | 'light' | 'sound' | 'motor' | 'gate' | 'drive' | 'trigger' | 'pixels'
  | 'button' | 'scan' | 'sense' | 'analog' | 'echo' | 'dht' | 'onewire' | 'ir'
  | 'sda' | 'scl' | 'sck' | 'mosi' | 'miso' | 'select' | 'tx' | 'rx' | 'other';

/** The program gives these a signal, */
export const DRIVEN: readonly Does[] = ['servo', 'light', 'sound', 'motor', 'gate', 'drive', 'trigger', 'pixels', 'rx', 'sck', 'mosi', 'select'];
/** and it listens to these. */
export const HEARD: readonly Does[] = ['button', 'sense', 'analog', 'echo', 'ir', 'tx', 'miso'];

/** A pin of a part that hangs on a pin of the board. */
export interface Hang {
  placed: Placed;
  item: Item;
  pin: Pin;
  /** Its job in the catalogue: `servo.signal`, `tm1637.clock`. */
  job: string;
  /** The most important one first. */
  does: readonly Does[];
  /** It shines, sounds, switches or counts as pressed while the pin is low. */
  low: boolean;
  /** What a transistor on this pin switches. */
  load?: { placed: Placed; item: Item };
}

/** A pin of the board, by the number that the program uses. */
export interface Spot {
  n: number;
  /** The holes for it. The one with a wire comes first. */
  ids: string[];
  /** As a program writes it: 9, A0, D1. */
  word: string;
  pin: Pin;
  hangs: Hang[];
  /** A resistor holds the wire at plus or at ground while nothing else does. */
  up: boolean;
  down: boolean;
  /** The chip has it, but no hole leads there. A button or a light of the board can hang on it. */
  hidden: boolean;
  /** Something that is part of the board itself. */
  light?: { low: boolean; color: boolean };
  /** `stays`: a switch with a lever, which keeps its side when nobody holds it. */
  button?: { pulled: boolean; high: boolean; stays?: true };
}

export interface Desk {
  place: Place;
  board: Board;
  circuit: Circuit;
  spots: Map<number, Spot>;
  /** Everything else on the desk, without breadboards, resistors and the like. */
  parts: { placed: Placed; item: Item }[];
  /** Short names, numbered where there are two of a kind. */
  names: Map<string, Text>;
}

const t = (tr: string, en: string): Text => ({ tr, en });
const same = (a: Placed, b: Placed): boolean => a === b || (a.uid === b.uid && a.item === b.item && a.at === b.at && a.rot === b.rot && a.props === b.props && a.name === b.name);

/** Whose numbers the pins have. A program for ESP-IDF counts them as the chip does, and so does MicroPython. */
const countsOf = ({ board, language }: Place): Place['language'] => (language !== 'python' && isApp(board.code ?? '') ? 'python' : language);

let kept: { project: Project; desk: Desk | undefined }[] = [];

/** The desk around a board. A new letter in the program changes the project, but not this. */
export function deskOf(place: Place): Desk | undefined {
  const { project, items, board, language } = place;
  const old = kept.find(({ project: p, desk }) => desk && desk.place.items === items && desk.place.board.uid === board.uid && desk.place.item === place.item && countsOf(desk.place) === countsOf(place) && desk.place.language === language && p.wires === project.wires && p.items.length === project.items.length && p.items.every((x, i) => same(x, project.items[i]!)));
  if (old) return old.desk;
  const desk = look(place);
  kept = [{ project, desk }, ...kept].slice(0, 4);
  return desk;
}

function look(place: Place): Desk | undefined {
  const { project, items, item } = place;
  const board = boardOf(item, countsOf(place));
  if (!board) return undefined;
  const circuit = new Circuit(project, items);
  const parts = circuit.all.filter((x) => x.placed.uid !== place.board.uid);
  const desk: Desk = { place, board, circuit, spots: new Map(), parts: parts.filter((x) => !isPlain(x.item)), names: namesFor(parts) };
  const lights = new Map<string, { low: boolean; color: boolean }>();
  for (const l of itemLights(item)) {
    const m = /^pin(-low)?:(.+)$/.exec(l.signal ?? '');
    if (m) lights.set(m[2]!, { low: !!m[1], color: false });
  }
  const color = colorLight(item);
  if (color) lights.set(color.data, { low: false, color: true });
  const buttons = new Map(buttonsOf(item).map((b) => [b.pin, b]));
  const wired = (id: string) => (circuit.at(place.board, id)?.real.length ?? 0) > 1;
  for (const [n, holes] of board.ids) {
    const ids = [...holes].sort((a, b) => Number(wired(b)) - Number(wired(a)));
    const word = writtenPin(item, ids[0]!, place.language === 'python' ? 'python' : undefined);
    if (word === undefined) continue;
    const hole = item.pins.find((p) => p.id === ids[0]);
    const spot: Spot = { n, ids, word, pin: hole ?? { id: ids[0]!, at: [0, 0], kind: 'io', style: 'hole' }, hangs: [], up: false, down: false, hidden: !hole };
    const light = ids.map((id) => lights.get(id)).find(Boolean);
    const button = ids.map((id) => buttons.get(id)).find(Boolean);
    if (light) spot.light = light;
    if (button) {
      spot.button = { pulled: button.pulled, high: button.high, ...(button.stays && { stays: true }) };
      if (button.pulled) spot[button.high ? 'down' : 'up'] = true;
    }
    for (const id of ids) follow(spot, circuit.at(place.board, id), place.board.uid, circuit);
    // Where the chip cannot measure, 0 and 1 are left.
    if (!board.chip.pins.get(n)?.analog) for (const h of spot.hangs) if (h.does[0] === 'analog' && h.does[1] === 'sense') h.does = ['sense'];
    desk.spots.set(n, spot);
  }
  return desk;
}

const jobs = new WeakMap<Item, Map<string, string>>();
/** The job that the catalogue names for a pin. */
export function jobOf(item: Item, pin: string): string {
  let made = jobs.get(item);
  if (!made) {
    made = new Map(Object.entries(item.works?.pins ?? {}).flatMap(([job, ids]) => [ids].flat().map((id) => [id as string, `${item.works!.as}.${job}`] as const)).reverse());
    jobs.set(item, made);
  }
  return made.get(pin) ?? '';
}

/** Things that only stand in the way of a signal. */
const isPlain = (item: Item): boolean => (item.category === 'passive' && item.pins.length === 2 && !item.contacts) || (item.category === 'semiconductor' && !gateOf(item)) || item.category === 'power';
const isResistor = (item: Item): boolean => item.category === 'passive' && item.pins.length === 2 && !!item.props?.['ohms'];
const gateOf = (item: Item): Pin | undefined => (item.category === 'semiconductor' ? item.pins.find((p) => p.functions?.some((f) => f === 'BASE' || f === 'GATE')) : undefined);

/** Collects what hangs on a wire, also behind resistors and level converters. */
function follow(spot: Spot, first: Known | undefined, board: string, circuit: Circuit): void {
  const seen = new Set<Known>();
  let edge = first ? [first] : [];
  while (edge.length) {
    const next: Known[] = [];
    for (const k of edge) {
      if (seen.has(k)) continue;
      seen.add(k);
      if (k.rails.length || k.grounds.length) continue;
      for (const w of k.ways) if (w.kind === 'resistor') {
        if (w.to.rails.length) spot.up = true;
        else if (w.to.grounds.length) spot.down = true;
      }
      for (const c of k.real) {
        if (c.placed.uid === board) continue;
        if (isResistor(c.item)) {
          for (const p of c.item.pins) if (p.id !== c.pin.id) next.push(...[circuit.at(c.placed, p.id)].flatMap((x) => x ?? []));
          continue;
        }
        const job = jobOf(c.item, c.pin.id);
        if (job === 'level-shifter.high' || job === 'level-shifter.low') {
          const [mine, other] = [job.slice(14), job === 'level-shifter.high' ? 'low' : 'high'];
          const id = [c.item.works?.pins?.[other] ?? []].flat()[[c.item.works?.pins?.[mine] ?? []].flat().indexOf(c.pin.id)];
          const over = id === undefined ? undefined : circuit.at(c.placed, id);
          if (over) next.push(over);
          continue;
        }
        const hang = hangs(c, k, job, circuit);
        // Two legs of a button that are one, or the same signal on two rows of a module.
        if (hang && !spot.hangs.some((h) => h.placed.uid === c.placed.uid && (legsJoined(c.item, c.pin.id).includes(h.pin.id) || pinName(h)?.en === pinName(hang)?.en))) spot.hangs.push(hang);
      }
    }
    edge = next;
  }
}

/** Where the other side of a switch goes. */
const reaches = (k: Known, what: 'rails' | 'grounds', depth = 0): boolean => k[what].length > 0 || (depth < 3 && k.ways.some((w) => w.kind === 'resistor' && reaches(w.to, what, depth + 1)));

/** What some pins are for, whatever hangs around them. */
export function plainly(item: Item, pin: Pin): Does[] {
  const job = jobOf(item, pin.id);
  const has = (f: string) => pin.functions?.includes(f) ?? false;
  if (job === 'servo.signal' || (item.category === 'motor' && pin.kind === 'input' && has('PWM'))) return ['servo'];
  if (job === 'ranger.trigger') return ['trigger', 'drive'];
  if (job === 'ranger.echo') return ['echo', 'sense'];
  if (job === 'dht.data') return ['dht'];
  if (job === 'ds18b20.data') return ['onewire'];
  if (job === 'ir-receiver.out') return ['ir', 'sense'];
  if (job === 'ws2812.data') return ['pixels', 'drive'];
  // Lights with a clock line listen to SPI as well as to a library of their own.
  if (job === 'apa102.data') return ['mosi', 'drive'];
  if (job === 'apa102.clock') return ['sck', 'drive'];
  const bus: Does[] = [];
  if (has('I2C SDA')) bus.push('sda');
  if (has('I2C SCL')) bus.push('scl');
  if (has('SPI SCK')) bus.push('sck');
  if (has('SPI MOSI')) bus.push('mosi');
  if (has('SPI MISO')) bus.push('miso');
  if (has('SPI CS')) bus.push('select', 'drive');
  if (has('UART TX')) bus.push('tx');
  if (has('UART RX')) bus.push('rx');
  return bus;
}

function hangs(c: Contact, k: Known, job: string, circuit: Circuit): Hang | undefined {
  const { placed, item, pin } = c;
  const words = pin.functions ?? [];
  const has = (f: string) => words.includes(f);
  const made = (does: Does[], low = false): Hang => ({ placed, item, pin, job, does, low });
  const as = item.works?.as;
  if (item.kind === 'board') return made(['other']);
  if (item.category === 'power') return undefined;
  const clear = plainly(item, pin);
  if (clear.length) return made(clear, clear[0] === 'ir');

  // A light of its own, or one behind the resistor of a module.
  const lights = item.leds ?? (item.category === 'led' ? [['A', 'K'] as [string, string]] : []);
  const touching = (item.contacts ?? []).some(([a, b]) => legsJoined(item, a).includes(pin.id) || legsJoined(item, b).includes(pin.id));
  // The light of a switch module only shows what the switch does.
  if (pin.kind !== 'supply' && pin.kind !== 'ground' && !(item.contacts && (item.category !== 'switch' || (touching && pin.kind === 'output'))) && !as) {
    if (lights.some(([a]) => legsOf(item, [a]).includes(pin.id))) return made(['light', 'drive']);
    if (lights.some(([, b]) => legsOf(item, [b]).includes(pin.id))) return made(['light', 'drive'], true);
  }
  if (item.category === 'led') return undefined;
  if (item.category === 'sound' && pin.kind !== 'ground' && !/minus|−|^-$/.test(`${pin.label ?? ''}${pin.id}`)) return made(['sound', 'drive']);
  if (item.category === 'sound') return k.grounds.length ? undefined : made(['sound', 'drive'], true);

  const gate = gateOf(item);
  if (gate) {
    if (gate.id !== pin.id) return undefined;
    // The part between the transistor and its supply.
    const load = item.pins.filter((p) => p.id !== gate.id).flatMap((p) => {
      const side = circuit.at(placed, p.id);
      return side && !side.rails.length && !side.grounds.length ? side.real : [];
    }).find((x) => x.placed.uid !== placed.uid && !isPlain(x.item) && x.item.kind !== 'board');
    const twin = lightNear(circuit, item, placed, gate.id);
    const found = load ?? twin;
    return { ...made(['gate', 'drive'], !item.pins.some((p) => p.functions?.includes('SINK'))), ...(found && { load: { placed: found.placed, item: found.item } }) };
  }
  if (item.category === 'semiconductor') return undefined;

  if (has('ANALOG OUT')) return made(['analog']);
  // A contact that shaking or tilting closes is a button for the program. Light on a phototransistor pulls its leg the same way, and that leg can be measured too.
  if ((as === 'felt-contact' || as === 'phototransistor') && pin.kind === 'passive') {
    const across = item.pins.find((p) => p.id !== pin.id && jobOf(item, p.id));
    const to = across && circuit.at(placed, across.id);
    const low = !to || !reaches(to, 'rails');
    return made(as === 'felt-contact' ? ['button', 'sense'] : ['analog', 'sense'], low);
  }
  if (job === 'heat-diode.cathode') return made(['analog']);
  // The two contacts of an encoder on a module have their resistors with them.
  if (as === 'encoder' && /\.[ab]$/.test(job) && item.pins.some((p) => p.kind === 'supply')) return made(['sense'], true);
  if (touching && item.props?.['ohms']) return made(['analog']);
  if (touching && (item.category === 'switch' || pin.kind === 'passive')) {
    if (item.category !== 'switch') return undefined;
    const others = k.ways.filter((w) => w.kind === 'contact' && w.uids[0] === placed.uid).map((w) => w.to);
    if (!others.length && item.contacts!.length > 2) return made(['scan']);
    if (others.some((o) => reaches(o, 'grounds'))) return made(['button', 'sense'], true);
    if (others.some((o) => reaches(o, 'rails'))) return made(['button', 'sense']);
    return made([item.contacts!.length > 2 ? 'scan' : 'button'], true);
  }
  if (item.category === 'motor' || (item.category === 'module' && as === 'motor')) return made(['motor', 'drive']);
  // Two legs whose resistance changes with light or heat.
  if (item.category === 'sensor' && pin.kind === 'passive') return item.pins.some((p) => p.kind === 'output') ? undefined : made(['analog']);
  if (item.category === 'passive') return undefined;

  const gives = item.works && 'gives' in item.works ? (item.works.gives as Record<string, { of?: string; at?: readonly (readonly [number, number])[] }>)[pin.id] : undefined;
  if (pin.kind === 'output') {
    const [a, b] = gives?.at ?? [];
    // Near is what a distance switch feels, so there the first of the two counts.
    const falls = !!a && !!b && b[1] < a[1];
    return made(['sense'], gives?.of === 'centimetres' ? !falls : falls);
  }
  const inverts = item.works && 'inverts' in item.works ? (item.works.inverts as readonly string[]) : [];
  if (pin.kind === 'io') return made(['drive', 'sense'], inverts.includes(pin.id));
  if (pin.kind === 'input' || pin.kind === 'control') return made(['drive'], inverts.includes(pin.id) || /0 = on/.test(words.join()) || /\.off$/.test(job));
  if (pin.kind === 'supply') return made(['drive']);
  return undefined;
}

/** A light between the transistor and plus, mostly behind a resistor. */
function lightNear(circuit: Circuit, item: Item, placed: Placed, gate: string): Contact | undefined {
  for (const p of item.pins) {
    if (p.id === gate) continue;
    for (const w of circuit.at(placed, p.id)?.ways ?? []) if (w.kind === 'resistor') {
      const c = w.to.real.find((x) => x.item.category === 'led');
      if (c) return c;
    }
  }
  return undefined;
}

const legsJoined = (item: Item, pin: string): readonly string[] => item.joined?.find((g) => g.includes(pin)) ?? [pin];

/** "Mesafe sensörü", "DHT22", "Kırmızı LED 2". */
function namesFor(parts: readonly { placed: Placed; item: Item }[]): Map<string, Text> {
  const plain = parts.map(({ placed, item }) => [placed.uid, shortName(item, placed)] as const);
  const total = new Map<string, number>();
  for (const [, { en }] of plain) total.set(en, (total.get(en) ?? 0) + 1);
  const seen = new Map<string, number>();
  return new Map(plain.map(([uid, name]) => {
    const i = (seen.get(name.en) ?? 0) + 1;
    seen.set(name.en, i);
    return [uid, total.get(name.en) === 1 ? name : t(`${name.tr} ${i}`, `${name.en} ${i}`)];
  }));
}

/** The name of a part without its model. Where that is long, the model alone, which stands on the part. */
export function shortName(item: Item, placed?: Placed): Text {
  if (placed?.name !== undefined) return t(placed.name, placed.name);
  if (item.category === 'led' && item.props?.['color']?.type === 'choice') {
    const set = item.props['color'];
    const label = set.options.find((o) => o.value === (placed?.props?.['color'] ?? set.default))?.label;
    if (label) return t(`${label.tr} LED`, `${label.en} LED`);
  }
  const { tr, en } = titleOf(item);
  const model = /\(([^()]*)\)\s*$/.exec(tr)?.[1];
  const bare = (s: string) => s.replace(/\s*\([^()]*\)\s*$/, '').replace(/\s+[\d.,]+\s*(?:inç|inch)$/, '').replace(/,\s*\d+(?:-\d+)?\s*(?:cm|kg|mm)$/, '');
  return model && model.length <= 6 && /\d/.test(model) && bare(tr).length > 22 ? t(model, model) : t(bare(tr), bare(en));
}

/** Parts with one signal need no word for the pin. */
const signals = (item: Item): Pin[] => item.pins.filter((p) => p.kind === 'io' || p.kind === 'input' || p.kind === 'output');

/** Words for the pin of a part: "sinyal", "Trig". */
export function pinName(h: Pick<Hang, 'item' | 'pin' | 'does'>): Text | undefined {
  const { item, pin, does } = h;
  if (does[0] === 'servo') return t('sinyal', 'signal');
  if (item.category === 'led') {
    const color = COLORS[pin.functions?.[0] ?? ''];
    return item.pins.length > 2 ? (color ?? t(pin.id, pin.id)) : undefined;
  }
  if (does[0] === 'sound' || does[0] === 'gate' || does[0] === 'button' || pin.kind === 'passive' || pin.kind === 'supply') return does[0] === 'scan' ? t(pin.id, pin.id) : undefined;
  if (does[0] === 'dht' || does[0] === 'onewire') return t('veri', 'data');
  if (signals(item).length === 1) return t('sinyal', 'signal');
  const word = pin.label ?? pin.id;
  return t(word, word);
}

const COLORS: Record<string, Text> = { Red: t('kırmızı', 'red'), Green: t('yeşil', 'green'), Blue: t('mavi', 'blue'), White: t('beyaz', 'white') };

/** The part that a hang is about: for a transistor the thing it switches. */
export function hangName(desk: Desk, h: Hang): Text {
  const name = desk.names.get(h.placed.uid) ?? shortName(h.item, h.placed);
  if (!h.load) return name;
  const load = desk.names.get(h.load.placed.uid) ?? shortName(h.load.item, h.load.placed);
  return t(`${load.tr}, transistörle`, `${load.en}, over a transistor`);
}

/** "Servo motor, sinyal". */
export function hangText(desk: Desk, h: Hang): Text {
  const [name, pin] = [hangName(desk, h), h.load ? undefined : pinName(h)];
  return pin ? t(`${name.tr}, ${pin.tr}`, `${name.en}, ${pin.en}`) : name;
}

/** Everything that hangs on a pin in one line. */
export function spotText(desk: Desk, spot: Spot): Text | undefined {
  const all = spot.hangs.map((h) => hangText(desk, h));
  if (all.length) return all.length > 3 ? t(`${all[0]!.tr} ve ${all.length - 1} parça daha`, `${all[0]!.en} and ${all.length - 1} more parts`) : t(all.map((x) => x.tr).join(' + '), all.map((x) => x.en).join(' + '));
  if (spot.light) return spot.light.color ? t('karttaki renkli ışık', 'colour light on the board') : t('karttaki ışık', 'light on the board');
  if (spot.button) return spot.button.stays ? t('karttaki anahtar', 'switch on the board') : t('karttaki düğme', 'button on the board');
  return undefined;
}

/** The pin of the board and those of the parts on it, to light them up in the drawing. */
export function endsOf(desk: Desk, spot: Spot): End[] {
  const uid = desk.place.board.uid;
  const wired = spot.ids.filter((id) => (desk.circuit.at(desk.place.board, id)?.real.length ?? 0) > 1);
  return [...(wired.length ? wired : spot.ids.slice(0, 1)).map((id): End => [uid, id]), ...spot.hangs.map((h): End => [h.placed.uid, h.pin.id])];
}

/** The pin of the board that a pin of a part leads to. */
const spotFor = (desk: Desk, uid: string, pin: string): Spot | undefined => [...desk.spots.values()].find((s) => s.hangs.some((h) => h.placed.uid === uid && h.pin.id === pin));

/** What the chip can do on a pin. */
export const able = (desk: Desk, spot: Spot, can: string): boolean => {
  const does = desk.board.chip.pins.get(spot.n);
  if (!does) return false;
  if (can === 'analog') return does.analog;
  // analogWrite() on a pin with a DAC sets a true voltage.
  if (can === 'pwm') return (does.pwm || (does.dac && desk.place.language !== 'python')) && spot.pin.kind !== 'input';
  if (can === 'touch') return does.touch;
  // On an ESP32 only dacWrite() uses it, so the chip does not count it.
  if (can === 'dac') return does.dac || spot.ids.some((id) => desk.place.item.pins.find((p) => p.id === id)?.functions?.some((f) => f.startsWith('DAC')));
  if (can === 'interrupt') return desk.board.chip.family !== 'avr' || spot.ids.some((id) => desk.place.item.pins.find((p) => p.id === id)?.functions?.some((f) => /^INT\d*$/.test(f)));
  if (can === 'out') return spot.pin.kind !== 'input';
  if (can === 'sda' || can === 'scl') {
    const { family, lines } = desk.board.chip;
    if (spot.n === lines[can]) return true;
    // On this chip every even pin can be SDA and every odd one SCL.
    if (family === 'rp2040') return spot.ids.some((id) => desk.place.item.pins.find((p) => p.id === id)?.functions?.some((f) => f.startsWith(`${can.toUpperCase()} (I2C`) || (/^GPIO\d+$/.test(f) && Number(f.slice(4)) % 2 === (can === 'sda' ? 0 : 1))));
    return (family === 'esp32' || family === 'esp8266') && spot.pin.kind === 'io';
  }
  return true;
};

/** Warnings of the catalogue. That WiFi disturbs measuring only matters to those who measure. */
export const risksOf = (spot: Spot, analog: boolean) => (spot.pin.notes ?? []).filter((n) => n.level !== 'info' && (analog || !n.text.en.startsWith('Analog reading')));

/** Which free pin is the better one? Those without a second job come first. */
export function costOf(desk: Desk, spot: Spot, analog: boolean): number {
  const { lines } = desk.board.chip;
  const second = spot.ids.some((id) => desk.place.item.pins.find((p) => p.id === id)?.functions?.some((f) => /^UART/.test(f)));
  return risksOf(spot, analog).reduce((sum, n) => sum + (n.level === 'danger' ? 50 : 4), 0) + (second ? 30 : 0) + (spot.pin.kind === 'input' ? 8 : 0) + (spot.n === lines.sda || spot.n === lines.scl ? 6 : 0) + (!analog && able(desk, spot, 'analog') ? 1 : 0) + (spot.light ? 2 : 0);
}

/** Pins with nothing on them that can do the job, the plain ones first. */
export function freeFor(desk: Desk, used: ReadonlySet<number>, cans: readonly string[]): Spot[] {
  const analog = cans.includes('analog');
  return [...desk.spots.values()].filter((s) => !s.hidden && !s.hangs.length && !s.button && !forMemory(s) && !used.has(s.n) && cans.every((c) => c === 'digital' || able(desk, s, c))).sort((a, b) => costOf(desk, a, analog) - costOf(desk, b, analog) || a.n - b.n);
}

/** The pin belongs to the memory of the board. */
export const forMemory = (spot: Spot): boolean => (spot.pin.notes ?? []).some((n) => n.level === 'danger' && /memory|PSRAM/i.test(n.text.en));

export interface OnBus {
  placed: Placed;
  item: Item;
  sda: Spot;
  scl: Spot;
  address?: number;
}

/** Parts with both wires of the bus on this board. */
export function onBus(desk: Desk): OnBus[] {
  return desk.parts.flatMap(({ placed, item }) => {
    const spot = (f: string) => item.pins.filter((p) => p.functions?.includes(f)).map((p) => spotFor(desk, placed.uid, p.id)).find(Boolean);
    const [sda, scl] = [spot('I2C SDA'), spot('I2C SCL')];
    if (!sda || !scl) return [];
    const address = Number(desk.circuit.addressOf(placed, item) ?? NaN);
    return [{ placed, item, sda, scl, ...(address && { address }) }];
  });
}
