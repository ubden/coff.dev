import { driversAboard, jobOf, limitOf, propOf, shuntsOf, slidersOf, type Item, type Led, type Pin } from '@coff/catalog';
import { buildNets, type Contact, type Net, type Nets } from './nets.ts';
import type { Items, Placed, Project } from './project.ts';

/** A pin that gives a voltage. */
export interface Rail extends Contact {
  volts: number;
}

/** A net and what the rules need to know about it. */
export interface Known {
  net: Net;
  /** Everything but the holes of breadboards. */
  real: Contact[];
  rails: Rail[];
  /** Ground of a board or a battery. */
  grounds: Contact[];
  /** Ground pins of parts. They wait for a ground, they are none. */
  minus: Contact[];
  volts: number | undefined;
  ways: Way[];
}

/** A connection between two nets that goes through a part. */
interface Way {
  /** The same in both directions. */
  id: number;
  /** Two resistors side by side are one way. */
  uids: string[];
  to: Known;
  kind: 'resistor' | 'track' | 'contact' | 'knob' | 'unknown' | 'diode' | 'shunt';
  ohms: number;
  /** Volts a diode takes for itself. */
  drop: number;
  /** For a diode: current flows from here to there. */
  forward: boolean;
  /** One of several in one part, through which the current can come back another way. */
  again?: true;
}

/** How a net is reached: by wire, only while a switch is closed, or only at the end of a knob. */
export type How = 'wire' | 'closed' | 'turned';

export interface Stop {
  k: Known;
  ohms: number;
  drop: number;
  how: How;
  used: string[];
  /** The part that touches this net on the way. */
  last: string;
}

export const isBreadboard = (c: Contact): boolean => c.item.category === 'breadboard';
export const isSignal = (c: Contact): boolean => c.pin.kind === 'io' || c.pin.kind === 'input' || c.pin.kind === 'output';
export const isDiode = (item: Item): boolean => item.category === 'semiconductor' && item.pins.length === 2 && item.pins.some((p) => p.id === 'A') && item.pins.some((p) => p.id === 'K');
/** Both legs of every diode in the item, anode first. */
export const diodesOf = (item: Item): [string, string][] => item.diodes ?? (isDiode(item) ? [['A', 'K']] : []);
/** Light in it carries a signal from one side to the other, which opens like a transistor. Its `contacts` are the collector and the emitter of each channel. */
export const isCoupler = (item: Item): boolean => !!item.leds && !!item.contacts?.every(([c]) => item.pins.find((p) => p.id === c)?.functions?.includes('SINK'));
/** Plus and minus leg of every light in the item, and its name if it has one. */
export const ledsOf = (item: Item): Led[] => item.leds ?? (item.category === 'led' ? [['A', 'K']] : []);

/** The pins that stand for a light: its own legs, or the pin in front of the resistor that it has on the item. */
export const legsOf = (item: Item, light: Led | readonly [string]): string[] =>
  light.slice(0, 2).flatMap((id) => id ?? []).flatMap((id) => (id.startsWith('.') ? (item.resistors ?? []).flatMap(([a, b]) => (a === id ? [b] : b === id ? [a] : [])) : [id])).filter((id) => !id.startsWith('.'));

/** Limit of one light: its own when the lights of the item differ, otherwise the one of the item. Of two lights that stand the other way round between the same legs, each has the limits of its plus leg. */
export function ledLimit(item: Item, name: 'forwardVolts' | 'forwardMilliampsMax' | 'pulseMilliampsMax', placed: Placed, light: Led): number | undefined {
  const pin = legsOf(item, light).flatMap((id) => item.pins.find((p) => p.id === id && p.limits?.[name]) ?? [])[0];
  return limitOf(item, name, { ...placed, ...(pin ? { pin } : {}) })?.value;
}

/** Pins of a relay or an optocoupler that touch nothing else in the part, so the two sides are two circuits. */
export function sideOf(c: Contact): string {
  const { works, pins } = c.item;
  if (works?.lights) {
    const same = [c.pin.id, ...(c.item.joined?.find((group) => group.includes(c.pin.id)) ?? [])];
    // Several lights with one way back are one circuit.
    const light = Object.entries(works.lights).find(([pin, [back]]) => pin === c.pin.id || same.includes(back));
    if (light) return `${c.placed.uid} ${light[1][0]}`;
  }
  // The light of an optocoupler only shines on the other side, and a current flows past a sensor of its field without touching it.
  if (works?.as === 'thyristor' && c.item.leds) return c.item.leds.flat().includes(c.pin.id) ? `${c.placed.uid} light` : c.placed.uid;
  if (works?.as === 'current-sensor') return [...jobOf(works, 'plus'), ...jobOf(works, 'minus')].includes(c.pin.id) ? `${c.placed.uid} wire` : c.placed.uid;
  // The contacts of a relay that sits on a board.
  if (c.item.kind === 'board') {
    const relay = c.pin.kind === 'passive' ? driversAboard(c.item).find((d) => d.works.as === 'relays') : undefined;
    const at = relay ? ['common', 'rest', 'way'].map((job) => jobOf(relay.works, job).findIndex((leg) => relay.legs[leg] === c.pin.id)).find((i) => i >= 0) : undefined;
    return at === undefined ? c.placed.uid : `${c.placed.uid} relay ${at}`;
  }
  // A chip with switches inside has one ground for all of them. A module with a relay keeps its contact apart.
  if (works?.as === 'switches' && c.item.category !== 'chip') {
    const contact = jobOf(works, 'one').findIndex((pin, i) => pin === c.pin.id || jobOf(works, 'other')[i] === c.pin.id);
    return contact < 0 ? c.placed.uid : `${c.placed.uid} ${contact}`;
  }
  const [common, rest, way] = works?.as === 'relays' ? (['common', 'rest', 'way'] as const).map((job) => jobOf(works, job)) : [];
  const own = c.item.contacts ?? common?.flatMap((pin, i) => [rest?.[i], way?.[i]].flatMap((end) => (end ? [[pin, end]] : []))) ?? [];
  const all = own.flat();
  // Each relay of a module is a circuit of its own. All its ways start at the same pin.
  const from = own.find((pair) => pair.includes(c.pin.id))?.[0];
  const apart = from !== undefined && new Set(all).size < pins.length && !pins.some((p) => all.includes(p.id) && (p.kind === 'supply' || p.kind === 'ground'));
  return apart ? `${c.placed.uid} ${from}` : c.placed.uid;
}

const isPower = (item: Item): boolean => item.category === 'power';

/** The most milliamperes that a supply gives at this pin, where a person sets them. */
export function currentLimit({ item, placed, pin }: Contact): number | undefined {
  const set = pin.adjustable;
  const most = set && 'prop' in set && set.most ? propOf(item, placed.props, set.most) : undefined;
  return typeof most === 'number' ? most : undefined;
}

/** A source is a board, a battery or a signal generator. A regulator gives a voltage too, but lives on another source. */
export const givesPower = (item: Item): boolean => item.kind === 'board' || item.works?.as === 'signal' || (item.pins.some((p) => p.kind === 'rail' && (p.volts !== undefined || p.adjustable)) && !item.pins.some((p) => p.kind === 'supply'));

const worse = (a: How, b: How): How => (a === 'turned' || b === 'turned' ? 'turned' : a === 'closed' || b === 'closed' ? 'closed' : 'wire');
export const worst = (...list: How[]): How => list.reduce(worse, 'wire');

/** Resistance of a wire. A closed switch has it too, so that the sums stay finite. */
const WIRE_OHMS = 0.01;

export class Circuit {
  readonly nets: Nets;
  readonly all: { placed: Placed; item: Item }[];
  readonly known = new Map<Net, Known>();
  private count = 0;

  constructor(project: Project, items: Items) {
    this.nets = buildNets(project, items);
    this.all = project.items.flatMap((placed) => {
      const item = items.get(placed.item);
      return item && item.category !== 'breadboard' ? [{ placed, item }] : [];
    });
    for (const net of this.nets.list) {
      const real = net.contacts.filter((c) => !isBreadboard(c));
      const rails = real.flatMap((c) => {
        const volts = c.pin.kind === 'rail' ? this.gives(c) : undefined;
        return volts === undefined ? [] : [{ ...c, volts: volts + this.below(c) }];
      });
      let grounds = real.filter((c) => c.pin.kind === 'ground' && givesPower(c.item));
      // The minus of one battery on the plus of the next: they stand in a row, nothing is shorted.
      if (rails.length && grounds.length && rails.every((r) => isPower(r.item) && !this.ring(r)) && grounds.every((g) => isPower(g.item) && !rails.some((r) => r.placed.uid === g.placed.uid))) grounds = [];
      const minus = real.filter((c) => c.pin.kind === 'ground' && !givesPower(c.item));
      this.known.set(net, { net, real, rails, grounds, minus, volts: rails.length ? Math.max(...rails.map((r) => r.volts)) : undefined, ways: [] });
    }
    for (const { placed, item } of this.all) this.link(placed, item);
  }

  at(p: Placed, pin: string): Known | undefined {
    const net = this.nets.of(p.uid, pin);
    return net && this.known.get(net);
  }

  /** Volts of a power pin: fixed, chosen with a setting, or set by two resistors. */
  private gives({ placed, item, pin }: Contact): number | undefined {
    const set = pin.adjustable;
    if (!set) return pin.volts;
    if ('prop' in set) {
      const chosen = propOf(item, placed.props, set.prop);
      // A jumper that is not put in gives nothing.
      return chosen === '0' ? undefined : chosen === undefined ? pin.volts : Number(chosen);
    }
    const [out, middle] = [this.nets.of(placed.uid, pin.id), this.nets.of(placed.uid, set.pin)];
    const isGround = (n: Net | undefined) => !!n?.contacts.some((c) => c.pin.kind === 'ground' && givesPower(c.item));
    if (isGround(middle)) return set.volts;
    let [upper, lower] = [0, 0];
    for (const { placed: p, item: i } of this.all) {
      const ohms = propOf(i, p.props, 'ohms');
      if (i.category !== 'passive' || typeof ohms !== 'number' || !middle) continue;
      const ends = i.pins.map((x) => this.nets.of(p.uid, x.id));
      if (!ends.includes(middle)) continue;
      if (ends.includes(out)) upper += 1 / ohms;
      else if (ends.some(isGround)) lower += 1 / ohms;
    }
    // Without both resistors nobody knows where it ends up.
    return upper && lower ? Math.round(set.volts * (1 + upper / lower) * 100) / 100 : undefined;
  }

  /** Address of a part on the I2C bus: chosen by its legs, by its setting, or the one it comes with. Undefined where nobody knows it. */
  addressOf(p: Placed, item: Item): string | undefined {
    const { addresses, legs, leg, setting = 'address' } = item.i2c ?? {};
    // A leg that hangs loose counts as ground; most chips pull it down.
    if (addresses && legs) return addresses[legs.reduce((sum, id, i) => sum + (this.at(p, id)?.rails.length ? 2 ** i : 0), 0)];
    const joined = leg && this.at(p, leg.pin);
    if (joined) {
      const on = (name: string) => item.pins.some((o) => o.functions?.includes(name) && this.at(p, o.id) === joined);
      const chosen = joined.rails.length ? leg.plus : joined.grounds.length ? leg.ground : on('I2C SDA') ? leg.sda : on('I2C SCL') ? leg.scl : undefined;
      if (chosen) return chosen;
    }
    // The program of a chip of one's own chooses. With another setting nobody knows what it does.
    if (item.own) return Object.entries(p.props ?? {}).some(([id, v]) => /addr/i.test(id) && Number(v) !== item.own!.controls.find((c) => c.id === id)?.start) ? undefined : addresses?.[0];
    return addresses && String(propOf(item, p.props, setting) ?? addresses[0]);
  }

  /** The battery whose plus holds the minus of this one. */
  private under(c: Contact): Contact | undefined {
    if (!isPower(c.item)) return undefined;
    const minus = c.item.pins.find((p) => p.kind === 'ground');
    const net = minus && this.nets.of(c.placed.uid, minus.id);
    return net?.contacts.find((o) => o.pin.kind === 'rail' && this.gives(o) !== undefined && isPower(o.item) && o.placed.uid !== c.placed.uid);
  }

  /** All batteries under this one, or undefined when they bite their own tail. */
  private stack(c: Contact): Contact[] | undefined {
    const list: Contact[] = [];
    const seen = new Set([c.placed.uid]);
    for (let next = this.under(c); next; next = this.under(next)) {
      if (seen.has(next.placed.uid)) return undefined;
      seen.add(next.placed.uid);
      list.push(next);
    }
    return list;
  }

  private below = (c: Contact): number => (this.stack(c) ?? []).reduce((sum, o) => sum + this.gives(o)!, 0);
  private ring = (c: Contact): boolean => this.stack(c) === undefined;

  /** Enters what a part connects: resistors, switches, knobs, diodes and lights. */
  private link(placed: Placed, item: Item): void {
    const join = (a: string, b: string, kind: Way['kind'], ohms = 0, drop = 0, again = false) => {
      const [x, y] = [this.at(placed, a), this.at(placed, b)];
      if (!x || !y || x === y) return;
      const id = this.count++;
      for (const [from, to, forward] of [[x, y, true], [y, x, false]] as const) {
        const twin = kind === 'resistor' ? from.ways.find((w) => w.to === to && w.kind === 'resistor') : undefined;
        if (twin) {
          twin.ohms = 1 / (1 / twin.ohms + 1 / ohms);
          twin.uids.push(placed.uid);
        } else from.ways.push({ id, uids: [placed.uid], to, kind, ohms, drop, forward, ...(again && { again }) });
      }
    };
    for (const light of ledsOf(item)) join(light[0], light[1], 'diode', 0, ledLimit(item, 'forwardVolts', placed, light) ?? 0);
    for (const pair of diodesOf(item)) join(...pair, 'diode', 0, limitOf(item, 'forwardVolts', placed)?.value ?? 0, !!item.diodes);
    for (const [from, to, ohms] of item.resistors ?? []) join(from, to, 'resistor', ohms);
    const ohms = propOf(item, placed.props, 'ohms');
    const [first, second] = item.pins as [Pin, Pin];
    // The current it measures goes through 0.1 Ω or less, as good as a wire.
    const shunts = shuntsOf(item.works);
    if (shunts.length) return shunts.forEach(([a, b]) => join(a, b, 'shunt'));
    // A fuse that is whole lets everything through.
    if (item.works?.as === 'fuse') return join(first.id, second.id, 'shunt');
    const sliders = slidersOf(item.works);
    for (const { high, slide, low, ohms: all } of sliders) {
      join(slide, high, 'knob', all / 2);
      join(slide, low, 'knob', all / 2);
      join(high, low, 'track', all);
    }
    if (sliders.length) return;
    // A switch that shaking or tilting closes joins its legs as one under a finger does.
    if (item.works?.as === 'felt-contact') return join(jobOf(item.works, 'one')[0]!, jobOf(item.works, 'other')[0]!, 'contact');
    if (item.contacts) {
      const knob = typeof ohms === 'number';
      for (const [a, b] of item.contacts) join(a, b, knob ? 'knob' : 'contact', knob ? ohms / 2 : 0);
      const ends = item.contacts.map(([, b]) => b);
      if (knob && ends.length === 2) join(ends[0]!, ends[1]!, this.at(placed, item.contacts[0]![0]) ? 'track' : 'resistor', ohms);
    } else if (item.pins.length !== 2) return;
    else if (item.category !== 'passive') return;
    else if (typeof ohms === 'number') join(first.id, second.id, 'resistor', ohms);
    // Light and heat change it, so it can be anything.
    else if (!item.limits.voltsMax) join(first.id, second.id, 'unknown');
  }

  /**
   * Every net the current reaches from here, the way with the least resistance first. "up" goes against
   * the current to its source, "down" follows it to ground; that decides which way a diode lets it pass.
   */
  walk(from: Known, uid: string, way: 'up' | 'down'): Stop[] {
    const done: Stop[] = [];
    const open: Stop[] = [{ k: from, ohms: 0, drop: 0, how: 'wire', used: [uid], last: uid }];
    while (open.length) {
      let i = 0;
      for (let j = 1; j < open.length; j++) if (open[j]!.ohms < open[i]!.ohms) i = j;
      const step = open.splice(i, 1)[0]!;
      if (done.some((d) => d.k === step.k)) continue;
      done.push(step);
      if (step.k.rails.length || step.k.grounds.length) continue;
      for (const w of step.k.ways) {
        if (w.kind === 'unknown' || (!w.again && w.uids.some((u) => step.used.includes(u)))) continue;
        if (w.kind === 'diode' && w.forward !== (way === 'down')) continue;
        open.push({
          k: w.to,
          ohms: step.ohms + (w.kind === 'knob' ? 0 : w.ohms),
          drop: step.drop + w.drop,
          how: worse(step.how, w.kind === 'knob' ? 'turned' : w.kind === 'contact' ? 'closed' : 'wire'),
          used: [...step.used, ...w.uids],
          last: w.uids.join('+'),
        });
      }
    }
    return done;
  }

  /** This net and those it is joined with while a switch is closed or, with "knobs", a knob is at its end. */
  near(from: Known, knobs = false): Stop[] {
    const done: Stop[] = [{ k: from, ohms: 0, drop: 0, how: 'wire', used: [], last: '' }];
    for (const step of done) {
      if (step.k !== from && (step.k.rails.length || step.k.grounds.length)) continue;
      for (const w of step.k.ways) {
        if (!(w.kind === 'contact' || w.kind === 'shunt' || (knobs && w.kind === 'knob')) || w.uids.some((u) => step.used.includes(u)) || done.some((d) => d.k === w.to)) continue;
        done.push({ k: w.to, ohms: 0, drop: 0, how: worse(step.how, w.kind === 'knob' ? 'turned' : w.kind === 'shunt' ? 'wire' : 'closed'), used: [...step.used, ...w.uids], last: w.uids.join('+') });
      }
    }
    return done;
  }

  /**
   * Highest voltage a net can have when it hangs on resistors, and the ohms it comes through. "held" says
   * which nets have a voltage of their own. Every switch, knob and light dependent resistor is tried at both of its ends.
   */
  throughResistors(from: Known, held: (k: Known) => number | undefined): { volts: number; ohms: number } | undefined {
    // Straight on ground or on a supply: no resistor can change that.
    if (from.grounds.length || from.rails.length) return undefined;
    const index = new Map<Known, number>();
    const free = [from];
    index.set(from, 0);
    const fixed = new Map<Known, number>();
    const ends = new Map<number, Way>();
    for (const k of free) {
      for (const w of k.ways) {
        if (w.kind === 'diode') continue;
        if (w.kind !== 'resistor' && w.kind !== 'track') ends.set(w.id, w);
        if (index.has(w.to) || fixed.has(w.to)) continue;
        const volts = w.to.grounds.length ? 0 : (w.to.volts ?? held(w.to));
        if (volts !== undefined) fixed.set(w.to, volts);
        else index.set(w.to, free.push(w.to) - 1);
      }
    }
    if (![...fixed.values()].some((x) => x > 0)) return undefined;

    /** Conductance of a way while one of them is pushed to its end. */
    const lets = (w: Way, end: Way | undefined): number => {
      const here = w.id === end?.id;
      switch (w.kind) {
        case 'resistor':
          return 1 / w.ohms;
        case 'track':
          return 0;
        case 'knob':
          return here ? 1 / WIRE_OHMS : 1 / (w.uids[0] === end?.uids[0] ? w.ohms * 2 : w.ohms);
        default:
          return here ? 1 / WIRE_OHMS : 0;
      }
    };

    let top = { volts: 0, ohms: Infinity };
    for (const end of [undefined, ...ends.values()]) {
      const n = free.length;
      const rows = free.map((k, r) => {
        const row = new Array<number>(n + 1).fill(0);
        row[r] = 1e-9; // a little leakage, so that a loose net is at 0 V
        for (const w of k.ways) {
          if (w.kind === 'diode') continue;
          const g = lets(w, end);
          if (!g) continue;
          row[r]! += g;
          const c = index.get(w.to);
          if (c === undefined) row[n]! += g * (fixed.get(w.to) ?? 0);
          else row[c]! -= g;
        }
        return row;
      });
      const reached = solveFirst(rows);
      if (reached.volts > top.volts) top = reached;
    }
    return top;
  }
}

/** Solves the equations for the first net. The matrix is small and its diagonal is the largest. */
function solveFirst(rows: number[][]): { volts: number; ohms: number } {
  const n = rows.length;
  for (let c = n - 1; c > 0; c--)
    for (let r = 0; r < c; r++) {
      const f = rows[r]![c]! / rows[c]![c]!;
      if (f) for (let i = 0; i <= n; i++) rows[r]![i]! -= f * rows[c]![i]!;
    }
  return { volts: rows[0]![n]! / rows[0]![0]!, ohms: 1 / rows[0]![0]! };
}
