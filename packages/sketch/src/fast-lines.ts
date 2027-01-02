import { jobOf, limitOf } from '@coff/catalog';
import { buildNets, PIN_OHMS, type Bench, type End, type Overlay } from '@coff/project';
import { bitOf, busyIn, drawn, endOf, overAt, shaped, type Drawn, type Drive, type Mark, type Steps } from './edges.ts';
import type { Message } from './tap.ts';

/** What carries a message: volts go up through a resistor only, or through the pin itself. */
const OPEN: Readonly<Record<string, true>> = { SDA: true, SCL: true, DQ: true, DATA: true };
/** Messages with less than this many bytes are drawn once and kept. */
const SMALL = 64;
/** Milliseconds after which the circuit is asked again how it holds a line. */
const FRESH = 400;

/** Who knows the circuit and its boards. */
export interface Desk {
  readonly bench: Bench;
  /** Volts of a 1 of a board at work. */
  high(uid: string): number | undefined;
}

/** What a lead finds on a pin that fast messages pass. */
export interface FastLook {
  over: Overlay[];
  /** What the bits mean, when this pin carries them. */
  marks: Mark[];
  bus: Message['bus'] | undefined;
  /** What the pin carries, for example SDA. */
  line: string | undefined;
  /** Seconds in which the line climbs from 30 to 70 % of its height, for lines that a resistor pulls up. */
  climbs?: number;
  /** The first message whose bits are finer than the screen. The line is a band there, and no bits can be told from it. */
  coarse?: Message;
}

/** A piece of time in which a line has the levels of one message, or rests before and after it. */
export interface FastPiece {
  from: number;
  to: number;
  steps: Steps;
  bus: Message['bus'];
  line: string;
  message?: Message;
}

interface Seen {
  message: Message;
  line: string;
  next: Message | undefined;
  before: Message | undefined;
}

/** Draws the fast lines of a desk for whoever holds a lead to them. Nothing here runs while nobody does. */
export class FastLines {
  private readonly desk: () => Desk;
  private readonly pictures = new WeakMap<Message, { count: number; slots: number; before: Message | undefined; drawn: Drawn }>();
  private readonly ways = new Map<string, boolean>();
  private readonly drives = new Map<string, { at: number; drive: Drive; climbs?: number }>();
  private version = -1;
  constructor(desk: () => Desk) {
    this.desk = desk;
  }

  /** Whether a signal of one pin comes to another. */
  private passes(from: End, to: End): boolean {
    const { bench } = this.desk();
    if (bench.version !== this.version) {
      this.ways.clear();
      this.drives.clear();
      this.version = bench.version;
    }
    const key = `${from.join(' ')} ${to.join(' ')}`;
    let way = this.ways.get(key);
    if (way === undefined) this.ways.set(key, (way = (from[0] === to[0] && from[1] === to[1]) || bench.reach(...from).some(([uid, pin]) => uid === to[0] && pin === to[1])));
    return way;
  }

  /** The last message that passes a pin and began before this moment. */
  last(messages: readonly Message[], end: End, before: number): Message | undefined {
    return messages.findLast((m) => m.at <= before && Object.entries(m.pins).some(([line, pin]) => line !== 'CS' && this.passes([m.from, pin], end)));
  }

  /** What a pin carries, by the last message that passes it. */
  role(messages: readonly Message[], end: End): string | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i]!;
      const line = Object.entries(m.pins).find(([, pin]) => this.passes([m.from, pin], end))?.[0];
      if (line) return line;
    }
    return undefined;
  }

  /** The messages that pass a pin between two moments. */
  private *at(messages: readonly Message[], end: End, from: number, to: number): Generator<Seen> {
    for (let i = 0; i < messages.length; i++) {
      const message = messages[i]!;
      if (message.at > to) continue;
      const same = (step: 1 | -1): Message | undefined => {
        for (let k = i + step; k >= 0 && k < messages.length && Math.abs(k - i) < 50; k += step) {
          const m = messages[k]!;
          if (m.bus === message.bus && m.from === message.from && Object.values(m.pins)[0] === Object.values(message.pins)[0]) return m;
        }
        return undefined;
      };
      const next = message.stays ? same(1) : undefined;
      if (endOf(message, next) < from) continue;
      const line = Object.entries(message.pins).find(([, pin]) => this.passes([message.from, pin], end))?.[0];
      if (!line || line === 'CS') continue;
      yield { message, line, next, before: message.bus === 'i2c' || message.bus === 'i2s' ? same(-1) : undefined };
    }
  }

  private picture({ message: m, next, before }: Seen, from: number, to: number): Drawn {
    if (m.count > SMALL) return drawn(m, from, to, next, before);
    const known = this.pictures.get(m);
    if (known && known.count === m.count && known.slots === (m.slots?.length ?? 0) && known.before === before) return { ...known.drawn, to: endOf(m, next) };
    const made = drawn(m, -Infinity, Infinity, next, before);
    this.pictures.set(m, { count: m.count, slots: m.slots?.length ?? 0, before, drawn: made });
    return made;
  }

  /** How the circuit moves this line at the pin with the lead. `idle`: its volts before the message. */
  private drive({ from, to, pins, bus, asks }: Message, line: string, end: End, idle: number | undefined): { drive: Drive; climbs?: number } {
    const key = `${from} ${line} ${end.join(' ')} ${bus}`;
    const known = this.drives.get(key);
    const now = performance.now();
    const rests = bus === 'i2c' || bus === 'onewire' || bus === 'dht' || bus === 'uart';
    if (known && now - known.at < FRESH) return rests && idle !== undefined && idle > 1 && known.drive.high !== idle ? { ...known, drive: { ...known.drive, high: idle } } : known;
    const { bench, high: of } = this.desk();
    const pull = bench.pull(...end);
    const farads = pull?.farads ?? 0;
    const speaker = line === 'MISO' || (line === 'SD' && asks) ? to[0] : from;
    const own = (uid: string | undefined) => {
      const placed = uid === undefined ? undefined : bench.project.items.find((p) => p.uid === uid);
      const item = placed && bench.items.get(placed.item);
      return item && limitOf(item, 'logicVolts', placed)?.value;
    };
    const volts = (speaker !== undefined && (of(speaker) ?? own(speaker))) || of(from) || own(from) || 5;
    const high = rests && idle !== undefined && idle > 1 ? idle : this.beyond([speaker === from ? from : end[0], speaker === from ? pins[line]! : end[1]], end, volts);
    let made: { drive: Drive; climbs?: number };
    if (OPEN[line]) {
      const ohms = pull?.ohms ?? 1e4;
      // The pin that pulls it down has to win against the resistor.
      made = { drive: { high, low: (high * PIN_OHMS) / (ohms + PIN_OHMS), up: ohms * farads, down: PIN_OHMS * farads }, climbs: Math.log(0.7 / 0.3) * ohms * farads };
    } else made = { drive: { high, low: 0, up: PIN_OHMS * farads, down: PIN_OHMS * farads } };
    this.drives.set(key, { at: now, ...made });
    return made;
  }

  /** Volts of a 1 behind what lies between the two pins: two resistors that share it, or a part that shifts it. */
  private beyond(from: End, end: End, volts: number): number {
    const { bench } = this.desk();
    const nets = buildNets(bench.project, bench.items);
    const [here, there] = [nets.of(...from), nets.of(...end)];
    if (!there || here === there) return volts;
    for (const { placed, item, pin } of there.contacts) {
      if (item.works?.as !== 'level-shifter') continue;
      const supply = jobOf(item.works, jobOf(item.works, 'high').includes(pin.id) ? 'above' : 'below')[0];
      const ground = item.pins.find((p) => p.kind === 'ground')?.id;
      const seen = supply !== undefined && ground !== undefined ? bench.probe(placed.uid, supply, ground) : undefined;
      if (seen !== undefined) return seen;
    }
    const sweep = bench.sweep(from, [end], null, [1]);
    const curve = typeof sweep === 'object' ? sweep.curves[0] : undefined;
    return curve && curve.times[0]! > 0.01 ? volts * Math.min(1, curve.times[0]!) : volts;
  }

  /**
   * The volts that fast messages make at a pin, to lay over what the circuit recorded there. `fine`: seconds that fall
   * together on the screen, `idle`: what was recorded at a moment.
   */
  look(messages: readonly Message[], end: End, from: number, to: number, fine: number, idle: (time: number) => number | undefined): FastLook {
    const look: FastLook = { over: [], marks: [], bus: undefined, line: undefined };
    for (const seen of this.at(messages, end, from, to)) {
      const { message: m, line } = seen;
      const { drive, climbs } = this.drive(m, line, end, idle(m.at));
      [look.bus, look.line] = [m.bus, line];
      if (climbs !== undefined) look.climbs = climbs;
      const speaks = line !== 'SCL' && line !== 'SCK' && line !== 'BCLK';
      // The line that tells left from right moves only once for a whole number.
      if (bitOf(m) * (line === 'WS' ? (m.wide ?? 1) : 1) < fine) {
        // The bits are finer than the screen: it shows a band, as a real one does.
        look.coarse ??= m;
        for (const [a, b] of busyIn(m)) {
          if (b < from || a > to) continue;
          const [first, last] = [Math.max(a, from), Math.min(b, to)];
          const points = Math.min(20_000, Math.max(2, Math.ceil((last - first) / fine) * 2));
          const times = Array.from({ length: points }, (_, i) => first + ((last - first) * i) / (points - 1));
          look.over.push({ from: first, to: last, times, volts: times.map((_, i) => (i % 2 ? drive.high : drive.low)) });
        }
        if (speaks) look.marks.push({ from: m.at, to: overAt(m), kind: 'whole', label: wordsOf(m) });
        continue;
      }
      const picture = this.picture(seen, from, to);
      const steps = picture.lines[line];
      if (!steps?.length) continue;
      const until = Math.min(to, picture.to);
      if (until <= steps[0]![0]) continue;
      look.over.push({ from: steps[0]![0], to: until, ...shaped(steps, drive, until) });
      if (speaks) for (const mark of picture.marks) if (mark.to >= from && mark.from <= to && (mark.on ?? line) === line) look.marks.push(mark);
    }
    look.over.sort((a, b) => a.from - b.from);
    // Two messages that touch each other: the later one decides.
    for (let i = 1; i < look.over.length; i++) if (look.over[i - 1]!.to > look.over[i]!.from) look.over[i - 1] = { ...look.over[i - 1]!, to: look.over[i]!.from };
    const rest = this.rest(messages, end, idle(from) ?? 0);
    if (rest !== undefined) look.over = between(look.over, from, to, (a, b) => ({ from: a, to: b, times: [a, b], volts: [rest, rest] }));
    return look;
  }

  /** The board holds a serial line at 1 from Serial.begin on, and the circuit only knows it when a wire is on the pin. Volts of it in that case. */
  private rest(messages: readonly Message[], end: End, idle: number): number | undefined {
    if (idle > 1) return undefined;
    const last = messages.findLast((m) => m.bus === 'uart' && this.passes([m.from, m.pins['TX']!], end));
    return last && this.drive(last, 'TX', end, undefined).drive.high;
  }

  /** The levels that fast messages give a pin, for a logic analyzer: each piece of time with its steps. */
  levels(messages: readonly Message[], end: End, from: number, to: number, idle = 5): FastPiece[] {
    const all: FastPiece[] = [];
    for (const seen of this.at(messages, end, from, to)) {
      const picture = this.picture(seen, from, to);
      const steps = picture.lines[seen.line];
      if (steps?.length) all.push({ from: steps[0]![0], to: Math.min(to, picture.to), steps, bus: seen.message.bus, line: seen.line, message: seen.message });
    }
    all.sort((a, b) => a.from - b.from);
    return this.rest(messages, end, idle) === undefined ? all : between(all, from, to, (a, b) => ({ from: a, to: b, steps: [[a, 1]], bus: 'uart', line: 'TX' }));
  }
}

/** Fills the gaps between pieces of a line. */
function between<T extends { from: number; to: number }>(pieces: readonly T[], from: number, to: number, fill: (from: number, to: number) => T): T[] {
  const all: T[] = [];
  let at = from;
  for (const p of pieces) {
    if (p.from > at) all.push(fill(at, p.from));
    all.push(p);
    at = Math.max(at, p.to);
  }
  if (at < to) all.push(fill(at, to));
  return all;
}

/** A message in one word, where there is no room for its bytes. */
function wordsOf(m: Message): string {
  if (m.bus === 'i2c') return `0x${(m.address ?? 0).toString(16).toUpperCase().padStart(2, '0')}`;
  if (m.bus === 'i2s') return `${Math.round((m.hertz ?? 0) / (m.wide ?? 16) / 2 / 10) / 100} kHz`;
  const letters = m.bus === 'uart' ? String.fromCharCode(...m.sent.slice(0, 24)).trim() : '';
  return /^[\x20-\x7e]{2,}$/.test(letters) ? letters : `${m.count} B`;
}
