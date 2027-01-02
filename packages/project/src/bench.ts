import { chipsBeside, controlValue, driversAboard, isDevice, jobOf, limitOf, propOf, senseOf, shuntsOf, slidersOf, type Item, type Pin, type Text } from '@coff/catalog';
import { buildChip, type Chip, type Socket, type Turn } from './chips.ts';
import { OwnPins } from './own.ts';
import { currentLimit, diodesOf, isCoupler, ledLimit, ledsOf } from './circuit.ts';
import { earOf, type Ear, type Sound } from './ears.ts';
import type { Fed } from './feed.ts';
import { buttonsOf, resetsOf } from './grips.ts';
import { blinking } from './flasher.ts';
import { Block, Brake, Capacitor, Coil, Contact, Curve, junction, Line, Reader, Store, type Part } from './flow.ts';
import { inCompany } from './company.ts';
import { joinInfrared, type Eye } from './infrared.ts';
import { lamp, lightKeys } from './lights.ts';
import { clamp, Equations, Links } from './math.ts';
import { buildNets, pinKey, type Net } from './nets.ts';
import type { End, Items, Placed, Project } from './project.ts';
import { Scanner, scans, type Frame } from './scan.ts';
import { signalsOf, Signal, type Swing } from './signal.ts';
import { overloadsOf, wireAmps, type Solved } from './solved.ts';
import { broughtTo, pullOf, strayOf, type Pull } from './pull.ts';
import { addSpice, joinGrounds } from './spice-part.ts';
import { readSpice } from './spice-read.ts';
import { closer, fanOf, GRAINS, HEAT, sweepOf, wide, type Fan, type NoSweep, type Resting, type Sweep } from './sweep.ts';
import { trembling } from './tremble.ts';

/** A pin that switches on and off by itself: `duty` is the share of the time it is 1. */
export interface Pulse {
  duty: number;
  hertz: number;
}

/** An output that holds any voltage: a converter from numbers to volts (DAC). */
export interface Flat {
  volts: number;
}

export type PinHand = 'high' | 'low' | 'up' | 'down' | Pulse | Flat;

export const isPulse = (hand: PinHand | undefined): hand is Pulse => typeof hand === 'object' && 'hertz' in hand;
export const isFlat = (hand: PinHand | undefined): hand is Flat => typeof hand === 'object' && 'volts' in hand;
/** Pulses that are neither always 0 nor always 1. */
const switches = (hand: PinHand | undefined): hand is Pulse => isPulse(hand) && hand.duty > 0 && hand.duty < 1 && hand.hertz > 0;
/** The hand in a word, as far as it decides a voltage. */
const wordOf = (hand: PinHand | undefined): string => (switches(hand) ? 'pulse' : isPulse(hand) ? (hand.duty > 0.5 ? 'high' : 'low') : isFlat(hand) ? hand.volts.toFixed(4) : (hand ?? 'open'));

/** What a person does to the circuit while it has power. Nothing of this is part of the project. */
export interface Hands {
  /** Pins of a board: 1, 0, switching, or an input with the resistor to plus or to ground inside the chip switched on. Others are inputs. */
  pins?: Record<string, PinHand>;
  /** Places in the list of contacts that are closed. For a switch with two ways: `true` is the second one. */
  closed?: number[];
  /** Knob of a potentiometer or the light on a light sensor, 0 to 1. */
  turned?: number;
  /** What there is around a sensor, see `senses` in the catalogue. What is not here is as usual. */
  sense?: Record<string, number>;
  /** All pads or buttons of a sensor that are held at once, by their numbers. Without it that is the one in `sense`. */
  fingers?: number[];
  /** The person does not want to wait until a sensor is warm. */
  warm?: true;
  /** Where a finger presses on a display: 0 to 1 from the left and from the top of the picture. */
  finger?: readonly [x: number, y: number];
  /** Pins of a board whose button is held down, which connects them to ground. */
  pressed?: string[];
  /** Pins of a board with a finger on them or on a wire that leads to them, for programs that feel for one. */
  touched?: string[];
  /** What is left of a battery that gets empty: its volts with nothing on it and the ohms inside of it. */
  cell?: { volts: number; ohms: number };
  /** The program of this board does not run, as if its reset button were held down all the time. Its pins let go, and the circuit goes on. */
  stopped?: true;
  /** The program of this board stands still where it is, as a debugger halts it. Its pins stay as they are, and the circuit goes on. */
  paused?: true;
  /** The plug of this board is pulled out of its USB socket. */
  unplugged?: true;
}

export type AllHands = ReadonlyMap<string, Hands>;

const SOURCE_OHMS = 0.05;
/** Siemens of a supply that holds its current, or that something else lifts above its own volts. Without any it would not know where to stay with nothing connected. */
const SUPPLY_SEEPS = 1e-6;
/** What a regulated supply gives when its output is `under` volts too low. Above `most` amperes it lowers the voltage. */
const regulated = (under: number, most = Infinity): number => (under < 0 ? under * SUPPLY_SEEPS : Math.min(under / SOURCE_OHMS, most + under * SUPPLY_SEEPS));
/** Between its limit and its volts such a supply is a cliff. A step over all of it, from one side to the other and back for ever, stops half way instead. */
const overCliff = (volts: number, most: number): ((at: number[]) => boolean) => {
  let was = 0;
  return (at) => {
    const under = volts - (at[0]! - at[1]!);
    const side = under < 0 ? -1 : under > most * SOURCE_OHMS ? 1 : 0;
    const over = side * was < 0;
    was = over ? 0 : side;
    if (over) at[0] = at[1]! + volts - (most * SOURCE_OHMS) / 2;
    return over;
  };
};
/** What is left of a line that is switched off: next to nothing, but it is at 0 V. */
const OFF_OHMS = 1e6;
/** Typical for an output of a chip: at 5 V an ATmega328P loses half a volt when 20 mA go through its pin. */
export const PIN_OHMS = 25;
/** The share of the power that a converter with a coil passes on. Most reach 85 to 95 % with a usual load. */
const CONVERTS = 0.9;
/** What such a converter loses from its input to its output while it does not work: a coil and a Schottky diode. */
const THROUGH_VOLTS = 0.3;
/** Above this voltage at its enable leg a regulator works, below half of it it is off. Usual for legs that a chip with 1.8 V can switch too. */
const ENABLE_VOLTS = 1;
/** What the chip of a converter takes for itself, so little that no meter shows it. */
const EMPTIES_OHMS = 100_000;
/** The resistor to the input that holds this leg up when nothing is on it. */
const ENABLE_OHMS = 100_000;
const CONTACT_OHMS = 0.05;
/** The resistor to plus inside a chip; 20 to 50 kΩ in an ATmega328P, 45 kΩ in an ESP32, 50 to 80 kΩ in an RP2040. */
const PULL_OHMS = 45_000;
/** Usual resistor to plus next to a button on a board. */
const BUTTON_OHMS = 10_000;
/** Resistance of the crystal and the bond wires of a small LED. */
const LED_OHMS = 10;
/** What a semiconductor does when the catalogue has no number for it. Gain: how much more current a transistor passes than its base gets. */
const GAIN = 100;
const BASE_VOLTS = 0.7;
const FET_OHMS = 0.1;
/** At this share of its usual voltage a junction passes less than a thousandth of its usual current. */
const CONDUCTS = 0.7;
/** Percent of the current through the light of an optocoupler. */
const TRANSFER = 50;
const ZENER_MILLIAMPS = 5;
const ZENER_OHMS = 6;
/** Volts over which its curve bends at least if nothing is said about that. No junction bends quicker. */
const ZENER_BEND = 0.026;
const LEAK = 1e-10;
/** Volts that are left at least while a part is still on its way along a steep curve. */
const EASED = 0.1;
/** Seconds that a circuit gets on its own when nobody finds where it will rest. */
const WALK = 0.01;
/** More than this out of a supply is a short circuit, unless the supply is made for as much. */
const SHORT_AMPS = 5;
/** Seconds over which that counts. Motors take several times their usual current until they run, which is no short circuit. */
const SHORT_TIME = 0.1;
/** Time a chip needs to answer. Real ones take 5 to 200 ns; it keeps chips that drive themselves from running in place. */
const ANSWER = 2e-8;
/** How often chips answer each other in one moment. Those that still want to change after that swing faster than anybody can see. */
const ROUNDS = 100;
/** So often a motor looks at its supply again on its way to the speed that it keeps. */
const SETTLES = 40;
/** Such a chip gets to answer once in this time, which leaves room for everything else. */
const NAP = 1e-3;
/** A chip that loses its supply this soon after it started was starved by its own motor. It would try again and again, so it gets a nap too. */
const STARVED = 1e-4;
/** Chips that count do not count what happens while the power comes on. */
const AWAKE = 1e-5;
/** Seconds. Steps down to this are made shorter before a new state is looked for the slow way. */
const FLIP = 1e-5;
/** How far from its old voltage a place starts at most where the circuit has to find its way step by step. */
const TILT = 1e-3;
/** Seconds. A look that saw less than this does not know yet how hot a part gets. */
const WARMS = 0.02;
/** The turns of a small coil next to each other, where the maker does not say at which frequency it swings by itself. */
const TURNS_FARADS = 1e-11;

/** Ohms of a part that light or heat changes, between the steps the maker names. */
export function variedOhms(steps: readonly { ohms: number }[], turned: number): number {
  const at = clamp(turned) * (steps.length - 1);
  const i = Math.min(Math.floor(at), steps.length - 2);
  const [a, b] = [steps[i]!.ohms, steps[i + 1]!.ohms];
  return a * (b / a) ** (at - i);
}

/**
 * How a capacitor differs from the number printed on it, always the same way for the same one. Real ones are off by
 * 5 to 20 %. With exactly equal ones a ring of equal stages would switch in step for ever instead of one after the other.
 */
function unlike(uid: string): number {
  let sum = 0;
  for (const letter of uid) sum = (31 * sum + letter.charCodeAt(0)) % 9973;
  return 1 + 0.005 * (((sum * 0.618) % 1) - 0.5);
}

/** Two ways, of which one is always closed. */
export const isTwoWay = (item: Item): boolean => item.contacts?.length === 2 && item.contacts[0]![0] === item.contacts[1]![0];
/** The contacts that conduct while a hand does this. */
export const closedOf = (item: Item, hand: Hands | undefined): number[] => {
  const held = hand?.closed ?? [];
  if (isTwoWay(item)) return [held.length ? 1 : 0];
  const rests = item.closedAtRest;
  return rests ? item.contacts!.flatMap((_, i) => (rests.includes(i) !== held.includes(i) ? [i] : [])) : held;
};
export const isKnob = (item: Item): boolean => !!item.contacts && typeof propOf(item, undefined, 'ohms') === 'number';
/** The two ends of the coil of a bare relay. */
const coilOf = (item: Item) => (item.contacts && item.limits.coilOhms ? item.pins.filter((p) => !item.contacts!.flat().includes(p.id)) : []);
/** The contacts have nothing to do with the rest of the item. A button on a module joins one of its pins with plus or ground. */
const apart = (item: Item): boolean => item.contacts!.flat().every((id) => item.pins.find((p) => p.id === id)?.kind === 'passive');
/** A contact that the item closes itself when its input gets a signal or its coil a voltage. */
export const isRelay = (item: Item): boolean => !!item.contacts && item.category !== 'switch' && ((item.pins.some((p) => p.kind === 'input') && apart(item)) || coilOf(item).length === 2);
/** Contacts a person closes: buttons, switches, a magnet switch. */
export const hasContacts = (item: Item): boolean => !!item.contacts && !isKnob(item) && !isRelay(item) && !isCoupler(item);

/** Average of everything over a stretch of time. */
class Meter {
  time = 0;
  readonly volts: Float64Array;
  readonly amps: Float64Array;
  /** Joules turned into heat. */
  readonly heat: Float64Array;
  constructor(nodes: number, ends: number, parts: number) {
    this.volts = new Float64Array(nodes);
    this.amps = new Float64Array(ends);
    this.heat = new Float64Array(parts);
  }
  clear(): void {
    this.time = 0;
    this.volts.fill(0);
    this.heat.fill(0);
    this.amps.fill(0);
  }
}

/** What flows at one moment: the current into each end of each part, one part after the other, and the watts of each part. */
interface Flow {
  amps: Float64Array;
  watts: Float64Array;
}

/** What a circuit without capacitors and coils does in one of its states. Most circuits come back to the same few of them all the time. */
interface State extends Flow {
  v: Float64Array;
  held: Uint8Array | undefined;
  /** No chip wants to change anything here. */
  quiet: boolean;
}
/** Pulses in a second from which on a wave is worked out once and then counted. */
const RUSH = 50_000;
/** Seconds. A capacitor that a supply fills quicker than this counts as full at once. */
const AT_ONCE = 1e-4;
/** Number of states that are kept. */
const STATES = 1024;

/** How far a voltage can be off because no part is exactly what is printed on it. */
/** What an ohmmeter shows between two pins. */
export interface Ohms {
  /** Infinity: nothing lets a current through. */
  ohms: number;
  /** Volts at which the way opens, when it only conducts in this direction and only from a certain voltage on, as a diode does. */
  opens?: number;
}

/** The small source of an ohmmeter with the resistance in front of it. The second end is the ground of the circuit when it is missing. */
interface Tester {
  ends: readonly [End, End | null];
  volts: number;
  ohms: number;
}
interface Extras {
  off?: ReadonlyMap<string, number>;
  tester?: Tester;
  touched?: ReadonlySet<string>;
  broken?: ReadonlySet<string>;
  fed?: ReadonlyMap<string, Fed>;
}
const NOTHING: ReadonlySet<string> = new Set();
/** It looks with so few volts that no diode opens, and a second time with enough for every light. */
const FAINT: Omit<Tester, 'ends'> = { volts: 0.1, ohms: 1000 };
const STRONG: Omit<Tester, 'ends'> = { volts: 3, ohms: 2000 };
const LESS: Omit<Tester, 'ends'> = { volts: 2.8, ohms: 2000 };
/** From here on an ohmmeter shows nothing any more. */
const MOST_OHMS = 5e7;

export interface Spread {
  /** With parts that are exact. */
  value: number;
  low: number;
  high: number;
  /** The part that moves it the most. */
  most?: string;
}

/** Voltages of some places over time. */
export class Trace {
  readonly nodes: readonly (number | undefined)[];
  private readonly room = 1 << 17;
  private readonly times = new Float64Array(this.room);
  private readonly values: Float32Array[];
  private next = 0;
  /** Number of moments that are kept. */
  length = 0;
  constructor(nodes: readonly (number | undefined)[]) {
    this.nodes = nodes;
    this.values = nodes.map(() => new Float32Array(this.room));
  }
  add(time: number, v: Float64Array): void {
    this.times[this.next] = time;
    for (let i = 0; i < this.nodes.length; i++) this.values[i]![this.next] = this.nodes[i] === undefined ? Number.NaN : v[this.nodes[i]!]!;
    this.next = (this.next + 1) % this.room;
    this.length = Math.min(this.length + 1, this.room);
    this.count++;
  }
  /** Every moment that was ever added. */
  count = 0;
  /** The last `points` moments come again so many times, each time `span` seconds later. */
  repeat(points: number, span: number, times: number): void {
    const { room, next } = this;
    if (!points || points > room / 2) return;
    // What would be pushed out again right away is left out.
    const from = Math.max(1, times - Math.ceil(room / points) + 2);
    const first = next - points + room;
    const old = [this.times, ...this.values].map((list) => Array.from({ length: points }, (_, i) => list[(first + i) % room]!));
    for (let k = from; k <= times; k++) {
      for (let i = 0; i < points; i++) {
        const at = this.next;
        this.times[at] = old[0]![i]! + k * span;
        for (let n = 0; n < this.values.length; n++) this.values[n]![at] = old[n + 1]![i]!;
        this.next = at + 1 === room ? 0 : at + 1;
      }
    }
    this.count += points * times;
    this.length = Math.min(this.length + points * (times - from + 1), room);
  }
  private place = (i: number): number => (this.next - this.length + i + this.room) % this.room;
  time = (i: number): number => this.times[this.place(i)]!;
  volts = (place: number, i: number): number => this.values[place]![this.place(i)]!;
  /** First moment at or after this time. */
  find(time: number): number {
    let [low, high] = [0, this.length];
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.time(middle) < time) low = middle + 1;
      else high = middle;
    }
    return low;
  }
}

/** The circuit with power on. Time goes on with `run`, `look` says what flows. */
export class Bench {
  readonly project: Project;
  readonly items: Items;
  /** Seconds since the power was switched on. */
  time = 0;
  /** A supply that is shorted. Everything is off from then on. */
  short: { uid: string; pin: string } | undefined;
  /** No steady state could be found. */
  lost = false;
  /** Nothing moves any more until somebody changes something. */
  still = false;

  private readonly present: { placed: Placed; item: Item }[];
  /** What each sensor feels as long as nobody changes it. */
  private readonly usual: ReadonlyMap<string, ReadonlyMap<string, number>>;
  private readonly nets;
  private readonly loose = new Map<string, number>();
  private readonly touched: ReadonlySet<string>;
  private readonly broken: ReadonlySet<string>;
  private readonly fed: ReadonlyMap<string, Fed>;
  private count: number;
  private readonly parts: Part[] = [];
  /** Capacitors and coils. */
  private readonly stores: Store[] = [];
  /** Those that have to be followed step by step now. */
  private live: readonly Store[] = [];
  /** Capacitors right across a supply, with the line of that supply. */
  private tied: readonly (readonly [Store, Line])[] = [];
  private coils = 0;
  /** Signal generators. */
  private readonly signals: Signal[] = [];
  private readonly chips: Chip[] = [];
  /** Nodes whose number is no voltage but how hard an amplifier pulls, from -1 to 1. */
  private readonly pulls: number[] = [];
  /** Whether each transistor conducts at these voltages. Two of them can hold each other on or off, like a chip that remembers. */
  private readonly opens: ((v: Float64Array) => boolean)[] = [];
  /** What can answer on its own: a chip, or a single input of one whose inputs are `single`. */
  private readonly queue: { chip: Chip; bit: number | undefined }[];
  /** The place in the queue that answered last. */
  private served = 0;
  /** Chips that swing too fast, and when they may answer again. 0: now. */
  private readonly naps = new Map<Chip, number>();
  private readonly lights = new Map<string, Curve>();
  private readonly loads = new Map<string, { amps: number }>();
  /** How much of it a part takes that switches something on its own board: a relay, a buzzer. */
  private readonly shares = new Map<string, () => number>();
  /** `end`: place of its current in the list of all of them. */
  private readonly supplies: { part: Line; uid: string; pin: string; heavy: number; end: number; most: number; drawn: number }[] = [];
  private readonly skipped: string[] = [];
  /** Parts that make a sound, with the nodes of their two ends. */
  private readonly ears = new Map<string, { ear: Ear; plus: number; minus: number }>();
  /** Speakers on boards, which the circuit knows nothing of, by their board. */
  readonly voices = new Map<string, () => Sound | undefined>();
  private readonly relays = new Map<string, () => readonly number[]>();
  /** Coils that move something: relays and solenoids. */
  private readonly rods = new Map<string, () => boolean>();
  /** Chips that a person wrote. */
  private readonly owns = new Map<string, OwnPins>();
  private readonly scanners = new Map<string, Scanner>();
  private readonly pulses = new Map<Line, Pulse & { on: boolean; begin: number; next: number; volts: number }>();
  /** Where an island of the circuit can have its zero, the first ones first. */
  private readonly zeros: number[] = [];
  /** Nodes that models of makers call 0. */
  private readonly grounds: number[] = [];
  private zeroOf = new Map<number, number>();
  private island: Links;
  /** The island of each node, for the many times that it is asked. */
  private roots: number[] = [];
  private readonly fixed: Uint8Array;
  private readonly follow: (() => void)[] = [];
  private hands: AllHands = new Map();
  /** Nothing has power. */
  private readonly dead: boolean;
  private readonly tester: Line | undefined;
  private v: Float64Array;
  private readonly tried: Float64Array;
  private readonly moved: Float64Array;
  private readonly base: Equations;
  private readonly sum: Equations;
  /** The zeros for which the equations were taken apart. */
  private splitAt: string | undefined;
  private step = 1e-4;
  private soft = true;
  private sudden = true;
  /** The last voltages could not be found the quick way. */
  private slowly = false;
  private readonly meter: Meter;
  /** Place of the first end of each part in the list of all ends. */
  private readonly ends: Int32Array;
  private flows: Flow;
  private before: Flow;
  /** The current at each end without the shortest peaks, and the most of it since the last look. */
  private readonly slow: Float64Array;
  private readonly heavy: Float64Array;
  /** Heat of each item so far, for looks that are shorter than it takes to get warm. */
  private warm = new Map<string, number>();
  /** Nodes that were connected to something at some time since the last look. */
  private readonly held: Uint8Array;
  /** When each node was connected to something for the last time, and when somebody last looked at that. */
  private readonly heldAt: Float64Array;
  private lookedAt = -Infinity;
  private trace: Trace | undefined;
  private readonly known = new Map<string, State>();
  /** The state that is known, when the circuit is in one. */
  private state: State | undefined;
  /** Parts that conduct or not. Only they decide which islands there are. */
  private bridges: Line[] = [];
  private readonly open: Uint8Array;
  private grounded = false;
  private readonly readers: Reader[];
  /** Numbers for everything the hands did so far, the one of now, and that together with the loads and the pins. */
  private readonly told = new Map<string, number>();
  private here = 0;
  private scene = '';
  /** Pins that a program can set, and what it made of them. */
  private readonly pins = new Map<string, { part: Line; set: (hand: PinHand | undefined, volts?: number) => void; state: string }>();
  private readonly driven = new Map<string, PinHand | undefined>();
  /** Sliding contacts that a program moves, and outputs that make waves. */
  private readonly slid = new Map<string, number>();
  private readonly swings = new Map<string, Swing & { ohms: number }>();
  /** Counts how often the voltages changed, and which nodes were held at the last look of a program. */
  private moves = 0;
  private seen = -1;
  private readonly holds: Uint8Array;

  /**
   * `earlier`: a bench of the same project before a change. Charges, counters and the time stay as they were.
   * `off`: how many times its value a part really has. `tester`: all the power is off, and an ohmmeter looks into the circuit.
   * `touched`: pins that somebody measures although no wire is on them. The others of a board take no part, that is much quicker.
   * `broken`: parts that nothing flows through any more.
   * `fed`: boards without a cable, with what they get over their pins. All others run on their cable.
   */
  constructor(project: Project, items: Items, hands: AllHands = new Map(), earlier?: Bench, { off, tester, touched = NOTHING, broken = NOTHING, fed = new Map() }: Extras = {}) {
    this.project = project;
    this.touched = touched;
    this.broken = broken;
    this.fed = fed;
    this.items = items;
    this.dead = !!tester;
    this.nets = buildNets(project, items);
    this.count = this.nets.list.length;
    this.present = project.items.flatMap((placed) => {
      const item = items.get(placed.item);
      return item && item.category !== 'breadboard' ? [{ placed, item }] : [];
    });
    this.usual = new Map(this.present.map(({ placed, item }) => [placed.uid, new Map([...(item.senses ?? []).map((s) => [s.id, senseOf(s).start] as const), ...(item.own?.controls ?? []).map((c) => [c.id, controlValue(c, placed.props?.[c.id])] as const)])]));
    this.hands = hands;
    const wireEnds = new Set(project.wires.flatMap((w) => [pinKey(...w.from), pinKey(...w.to)]));
    for (const { placed, item } of this.present) if (!broken.has(placed.uid)) this.build(placed, item, wireEnds, off?.get(placed.uid) ?? 1);
    if (this.grounds.length) joinGrounds(this.grounds, this.parts, this.zeros, this.count, this.add, (n) => this.zeros.push(n));
    this.eyes = this.dead ? [] : joinInfrared({
      present: this.present.filter(({ placed }) => !broken.has(placed.uid)),
      lamp: (uid, plus) => this.lights.get(pinKey(uid, plus)),
      node: (uid, pin) => this.nodeOf(uid, pin),
      add: (part) => this.add(part),
      now: () => this.time,
      sense: (uid, id) => this.sense(uid, id),
      drive: (uid, pin, hand) => this.drive(uid, pin, hand),
      volts: (plus, minus) => this.v[plus]! - this.v[minus]!,
    });
    this.chips.push(...this.eyes);
    if (tester) {
      const [a, b] = tester.ends;
      const [from, to] = [this.nodeOf(...a), b ? this.nodeOf(...b) : this.zeros[0]];
      if (to !== undefined) {
        this.zeros.unshift(to);
        this.tester = this.add(new Line('', [undefined, undefined], [from, to], 1 / tester.ohms, tester.volts));
      }
    }

    const n = this.count;
    this.fixed = new Uint8Array(n);
    this.held = new Uint8Array(n);
    this.heldAt = new Float64Array(n).fill(-Infinity);
    this.holds = new Uint8Array(n);
    this.island = new Links(n);
    this.v = new Float64Array(n);
    this.tried = new Float64Array(n);
    this.moved = new Float64Array(n);
    this.base = new Equations(n);
    this.sum = new Equations(n);
    this.ends = new Int32Array(this.parts.length + 1);
    this.parts.forEach((p, i) => (this.ends[i + 1] = this.ends[i]! + p.nodes.length));
    const all = this.ends[this.parts.length]!;
    for (const s of this.supplies) s.end = this.ends[this.parts.indexOf(s.part)]!;
    this.bridges = this.parts.filter((p) => p instanceof Line && !(p instanceof Capacitor)) as Line[];
    this.open = new Uint8Array(this.bridges.length);
    this.readers = this.parts.filter((p) => p instanceof Reader);
    this.queue = this.chips.flatMap((chip): typeof this.queue => (chip.single ? chip.bits.map((_, bit) => ({ chip, bit })) : [{ chip, bit: undefined }]));
    this.meter = new Meter(n, all, this.parts.length);
    const flow = (): Flow => ({ amps: new Float64Array(all), watts: new Float64Array(this.parts.length) });
    [this.flows, this.before] = [flow(), flow()];
    [this.slow, this.heavy] = [new Float64Array(all), new Float64Array(all)];
    if (earlier) this.inherit(earlier);
    this.tied = this.stores.flatMap((c) => this.supplies.filter(({ part: { nodes: [a, b] } }) => c instanceof Capacitor && c.nodes.includes(a) && c.nodes.includes(b)).map(({ part }) => [c, part] as const));
    this.live = this.stores;
    for (const s of this.signals) s.go(this.time);
    this.setHands(hands);
  }

  private inherit(earlier: Bench): void {
    this.time = earlier.time;
    for (const [key, hand] of earlier.driven) this.driven.set(key, hand);
    for (const [uid, share] of earlier.slid) this.slid.set(uid, share);
    for (const [key, wave] of earlier.swings) this.swing(key.slice(0, key.indexOf(' ')), key.slice(key.indexOf(' ') + 1), wave);
    // Transistors that hold each other have no other memory than the voltages.
    for (const net of this.nets.list) {
      const old = net.contacts.map((c) => earlier.nets.of(c.placed.uid, c.pin.id)).find((n) => n);
      if (old) this.v[net.id] = earlier.v[old.id]!;
    }
    const passed = new Set<Store>();
    for (const s of this.stores) {
      // A model of a maker can have several that are alike.
      const old = earlier.stores.find((o) => o.uid === s.uid && o.size === s.size && !passed.has(o));
      if (old) (passed.add(old), (s.charge = old.charge));
    }
    for (const eye of this.eyes) {
      const old = earlier.eye(eye.uid);
      if (old) eye.follow(old);
    }
    for (const c of this.chips) {
      const old = earlier.chips.find((o) => o.uid === c.uid && o.watch.length === c.watch.length);
      if (!old || !c.watch.length) continue;
      c.bits = [...old.bits];
      c.memory.splice(0, c.memory.length, ...old.memory);
      c.since = old.since;
      c.alarm = old.alarm;
      c.react(c.bits, true);
    }
  }

  /** Counts how often that changes which a signal reaches, for those who remember what is connected. */
  get version(): number {
    if (this.links.length) {
      const now = this.links.map((c) => c.linked!()).join();
      if (now !== this.linked) [this.linked, this.turns] = [now, this.turns + 1];
    }
    return this.turns;
  }
  private turns = 0;
  /** Chips that let a signal through, such as a 74HCT125, and which of their gates are open. */
  private readonly links: Chip[] = [];
  /** Fuses with a wire that melts. */
  private readonly fuses: Chip[] = [];
  private linked = '';

  /** The second up to which nothing changes by itself. Now: something has just changed. One that is over: something always moves. */
  get quiet(): number {
    if (this.slope < Infinity || !this.stores.every((s) => s.settled)) return -Infinity;
    return this.sudden ? this.time : this.nextEdge();
  }
  /** Another number after every change of the voltages, for those who look at them all the time. */
  get changed(): number {
    return this.sudden ? NaN : this.moves;
  }

  /** What the person does now. */
  setHands(hands: AllHands): void {
    this.hands = hands;
    this.turns++;
    this.short = undefined;
    this.lost = false;
    for (const f of this.follow) f();
    const told = JSON.stringify([...hands]);
    if (this.told.size > 4 * STATES) (this.told.clear(), this.known.clear());
    this.here = this.told.get(told) ?? this.told.size;
    this.told.set(told, this.here);
    this.scene = this.sceneOf();
    this.ground();
    this.sudden = true;
    this.still = false;
  }

  /** Everything outside of the chips that decides the voltages. */
  private sceneOf(): string {
    let scene = `${this.here}`;
    for (const l of this.loads.values()) scene += `,${l.amps}`;
    for (const share of this.slid.values()) scene += `,${share}`;
    for (const p of this.pins.values()) scene += `,${p.state}`;
    for (const lines of this.switched.values()) scene += lines[0]!.on ? ',on' : ',off';
    return scene;
  }

  /** Gives each island one zero: the first ground of a supply in it. */
  private ground(): void {
    let same = this.grounded;
    for (let i = 0; i < this.bridges.length; i++) {
      const open = this.bridges[i]!.passes ? 0 : 1;
      if (this.open[i] === open) continue;
      this.open[i] = open;
      same = false;
    }
    if (same) return;
    this.grounded = true;
    this.island = new Links(this.count);
    for (const p of this.parts) {
      if (p instanceof Line && !(p instanceof Capacitor) && !p.passes) continue;
      for (const side of (p instanceof Block && p.apart?.map((places) => places.map((i) => p.nodes[i]!))) || [p.nodes]) for (const n of side) this.island.join(side[0]!, n);
    }
    this.roots = Array.from({ length: this.count }, (_, n) => this.island.root(n));
    this.zeroOf = new Map();
    this.fixed.fill(0);
    for (const z of this.zeros) {
      const root = this.island.root(z);
      if (this.zeroOf.has(root)) continue;
      this.zeroOf.set(root, z);
      this.fixed[z] = 1;
    }
    this.split();
  }

  /** What only a zero joins can be worked out alone, for example the pins of a board that lead to different parts. */
  private split(): void {
    const { fixed, count } = this;
    const zeros = [...this.zeroOf.values()].sort((a, b) => a - b);
    if (`${zeros}` === this.splitAt) return;
    this.splitAt = `${zeros}`;
    const links = new Links(count);
    const own = () => Array.from({ length: count }, (_, n) => new Set([n]));
    const [meets, places] = [own(), own()];
    for (const { nodes } of this.parts) {
      const free = nodes.filter((n) => !fixed[n]);
      for (const n of nodes) for (const o of nodes) places[n]!.add(o);
      for (const n of free) {
        links.join(free[0]!, n);
        for (const o of free) meets[n]!.add(o);
      }
    }
    const groups = new Map<number, number[]>();
    for (let n = 0; n < count; n++) {
      if (fixed[n]) continue;
      const root = links.root(n);
      const group = groups.get(root);
      if (group) group.push(n);
      else groups.set(root, [n]);
    }
    this.base.only(places);
    this.sum.only(places);
    this.sum.split(zeros, [...groups.values()], meets);
  }

  // The parts of the circuit

  private nodeOf = (uid: string, pin: string): number => {
    const net = this.nets.of(uid, pin);
    if (net) return net.id;
    const key = pinKey(uid, pin);
    let node = this.loose.get(key);
    if (node === undefined) this.loose.set(key, (node = this.count++));
    return node;
  };

  private add = <P extends Part>(part: P): P => {
    this.parts.push(part);
    return part;
  };

  private line = (uid: string, a: string, b: string, ohms: number): Line => this.add(new Line(uid, [a, b], [this.nodeOf(uid, a), this.nodeOf(uid, b)], 1 / ohms));

  private block = (uid: string, pins: string[], pass: (at: readonly number[]) => number[]): Block => this.add(new Block(uid, pins, pins.map((p) => this.nodeOf(uid, p)), pass));

  private source(uid: string, plus: string, minus: string, volts: number, ohms = SOURCE_OHMS, milliamps = 0): Line {
    const part = this.line(uid, plus, minus, ohms);
    part.volts = volts;
    this.supplies.push({ part, uid, pin: plus, heavy: 0, drawn: 0, end: 0, most: Math.max(SHORT_AMPS, (1.5 * milliamps) / 1000) });
    return part;
  }

  /** `extra`: straight resistance behind the junction. */
  private diode(uid: string, a: string, k: string, pass: (v: number) => number, extra = 0): Curve {
    const [from, to] = [this.nodeOf(uid, a), this.nodeOf(uid, k)];
    if (!extra) return this.add(new Curve(uid, [a, k], [from, to], pass));
    const inner = this.count++;
    this.add(new Line(uid, [a, undefined], [from, inner], 1 / extra));
    return this.add(new Curve(uid, [undefined, k], [inner, to], pass));
  }

  /** A pin of a board that a person sets, or an output of a part that a program reaches through messages. */
  private pin(uid: string, pin: string, ground: string, logic: number | undefined): void {
    const part = this.source(uid, pin, ground, 0);
    const set = (hand: PinHand | undefined, volts?: number) => {
      logic = volts ?? logic;
      const works = hand !== undefined && (logic !== undefined || hand === 'low' || hand === 'down' || isFlat(hand));
      part.passes = works ? 1 / (hand === 'up' || hand === 'down' ? PULL_OHMS : PIN_OHMS) : 0;
      if (works && switches(hand)) return this.pulse(part, { ...hand, volts: logic! });
      this.pulses.delete(part);
      if (!works) return;
      if (typeof hand === 'string') part.volts = hand === 'low' || hand === 'down' ? 0 : logic!;
      else part.volts = isFlat(hand) ? hand.volts : hand.duty > 0.5 ? logic! : 0;
    };
    this.pins.set(pinKey(uid, pin), { part, set, state: '' });
    this.follow.push(() => this.swings.has(pinKey(uid, pin)) || set(this.driven.has(pinKey(uid, pin)) ? this.driven.get(pinKey(uid, pin)) : this.hands.get(uid)?.pins?.[pin]));
  }

  /** Lines of boards that a program switches, by the pin that does it. */
  private readonly switched = new Map<string, { part: Line; uid: string; pin: Pin; volts: number; on: boolean }[]>();

  /** Without a program nobody can switch such a line, so it is on then. */
  private flip(line: { part: Line; pin: Pin; volts: number; on: boolean }, program: boolean, hand: PinHand | undefined): void {
    const { at, starts } = line.pin.switched!;
    const one = hand === undefined ? undefined : typeof hand === 'string' ? hand === 'high' || hand === 'up' : isFlat(hand) ? hand.volts > 1 : hand.duty > 0.5;
    line.on = !program || (one === undefined ? !!starts : one === (at === 1));
    line.part.volts = line.on ? line.volts : 0;
    line.part.passes = 1 / (line.on ? SOURCE_OHMS : OFF_OHMS);
  }

  /** The line of a board that feeds this pin and that its program has not switched on. */
  asleep(uid: string, pin: string): { uid: string; pin: Pin } | undefined {
    const net = this.nets.of(uid, pin);
    return net && [...this.switched.values()].flat().find((l) => !l.on && net.contacts.some((c) => c.placed.uid === l.uid && (c.pin.id === l.pin.id || this.nets.of(l.uid, l.pin.id) === net)));
  }

  /** A program sets a pin of its board. The rest stays as it is, so this is much quicker than new hands. `volts`: how high a 1 is. */
  drive(uid: string, pin: string, hand: PinHand | undefined, volts?: number): void {
    const key = pinKey(uid, pin);
    this.driven.set(key, hand);
    const [p, lines] = [this.pins.get(key), this.switched.get(key)];
    if (!p && !lines) return;
    for (const l of lines ?? []) this.flip(l, true, hand);
    if (p) {
      p.set(hand, volts);
      p.state = wordOf(hand) + (volts === undefined ? '' : volts.toFixed(4));
    }
    this.scene = this.sceneOf();
    this.ground();
    this.sudden = true;
    this.still = false;
  }

  /** An output of a part goes through these steps by itself, each so many seconds from now. Undefined: it stops where it is. `more`: those before it still come first. */
  play(uid: string, pin: string, steps: readonly (readonly [after: number, hand: PinHand | undefined])[] | undefined, more = false): void {
    const key = pinKey(uid, pin);
    const before = more ? this.plays.get(key) : undefined;
    if (steps?.length) this.plays.set(key, { uid, pin, steps: [...(before?.steps.slice(before.at) ?? []), ...steps.map(([after, hand]) => [this.time + after, hand] as const)], at: 0 });
    else this.plays.delete(key);
    // Whoever thought that nothing will change has to think again.
    this.sudden = true;
    this.still = false;
  }
  private readonly plays = new Map<string, { uid: string; pin: string; steps: readonly (readonly [time: number, hand: PinHand | undefined])[]; at: number }>();

  /** A part moves a sliding contact of its resistors: 0 at the end `low`, 1 at the end `high`. `which`: the place of it in a part with several. */
  slide(uid: string, share: number, which = 0): void {
    const key = which ? `${uid} ${which}` : uid;
    if (this.slid.get(key) === clamp(share)) return;
    this.slid.set(key, clamp(share));
    this.setHands(this.hands);
  }

  /** An output makes waves by itself from now on. Undefined: it stops, and the pin is in the hands of `drive` again. */
  swing(uid: string, pin: string, wave: (Swing & { ohms: number }) | undefined): void {
    const key = pinKey(uid, pin);
    const p = this.pins.get(key);
    if (wave) this.swings.set(key, wave);
    else this.swings.delete(key);
    if (!p) return;
    const old = this.signals.findIndex((s) => s.line === p.part);
    if (old >= 0) this.signals.splice(old, 1);
    if (wave) {
      this.pulses.delete(p.part);
      const signal = new Signal(p.part, wave);
      this.signals.push(signal);
      p.part.passes = 1 / wave.ohms;
      signal.go(this.time);
      p.state = JSON.stringify(wave);
    } else p.state = '';
    this.scene = this.sceneOf();
    this.ground();
    this.sudden = true;
    this.still = false;
  }

  /** A part takes more or less current than usual, for example when its lights go on. */
  load(uid: string, amps: number): void {
    const load = this.loads.get(uid);
    if (!load || Math.abs(load.amps - amps) <= Math.min(1e-5, 0.02 * Math.max(load.amps, amps))) return;
    load.amps = amps;
    this.scene = this.sceneOf();
    this.sudden = true;
    this.still = false;
  }

  /** Where a finger presses on a display. */
  finger = (uid: string): readonly [x: number, y: number] | undefined => this.hands.get(uid)?.finger;

  /** The button of this pin on the board is held down. */
  pressed = (uid: string, pin: string): boolean => !!this.hands.get(uid)?.pressed?.includes(pin);

  /** A finger lies on this pin of the board. */
  feels = (uid: string, pin: string): boolean => !!this.hands.get(uid)?.touched?.includes(pin);

  /** What the person does to a part. */
  hand = (uid: string): Hands | undefined => this.hands.get(uid);

  /** The program of a board is gone: its pins are in the hands of the person again. */
  release(uid: string): void {
    for (const key of [...this.driven.keys()]) {
      if (!key.startsWith(pinKey(uid, ''))) continue;
      this.driven.delete(key);
      const pin = this.pins.get(key);
      if (pin) pin.state = '';
    }
    this.setHands(this.hands);
  }

  /** Volts of a pin at this very moment, measured against another one. Undefined when nothing holds it. */
  probe(uid: string, pin: string, ground: string): number | undefined {
    if (this.short || this.lost) return undefined;
    if (this.sudden) this.jump();
    const [node, zero] = [this.nets.of(uid, pin)?.id, this.nets.of(uid, ground)?.id];
    if (node === undefined) return undefined;
    if (this.seen !== this.moves) {
      this.holds.fill(0);
      this.grip(this.holds);
      this.seen = this.moves;
    }
    return this.holds[node] ? this.v[node]! - (zero === undefined ? 0 : this.v[zero]!) : undefined;
  }

  /** The same as a slow instrument shows it: a pin that goes on and off by itself counts by the share of the time that it is 1. `logic`: volts of a 1 on a pin that no wire leads to. */
  mean(uid: string, pin: string, ground: string, logic: number): number | undefined {
    const key = pinKey(uid, pin);
    if (!this.nets.of(uid, pin)) {
      const hand = this.driven.has(key) ? this.driven.get(key) : this.hands.get(uid)?.pins?.[pin];
      if (hand === undefined || this.short || this.lost) return undefined;
      return typeof hand === 'string' ? (hand === 'high' || hand === 'up' ? logic : 0) : isFlat(hand) ? hand.volts : hand.duty * logic;
    }
    const pulse = this.pulses.get(this.pins.get(key)?.part as Line);
    return pulse && !this.short && !this.lost ? pulse.volts * pulse.duty : this.probe(uid, pin, ground);
  }

  /** Amperes through a light at this very moment, by the leg that `look` knows it by. Undefined for anything else. */
  glow(uid: string, pin: string): number | undefined {
    const light = this.lights.get(pinKey(uid, pin));
    if (!light || this.short || this.lost) return light && 0;
    if (this.sudden) this.jump();
    return Math.abs(this.flows.amps[this.ends[this.parts.indexOf(light)]!]!);
  }

  /** As in a real chip a new duty counts from the next pulse on. */
  private pulse(part: Line, p: Pulse & { volts: number }): void {
    const running = this.pulses.get(part);
    const goes = running?.hertz === p.hertz && running.next > this.time ? running : { on: true, begin: this.time, next: this.time + p.duty / p.hertz };
    this.pulses.set(part, { ...p, on: goes.on, begin: goes.begin, next: goes.next });
    part.volts = goes.on ? p.volts : 0;
  }

  /** How far the piece of a motor has turned that turns. Undefined for everything else. */
  turn(uid: string): Turn | undefined {
    return this.chips.find((c) => c.uid === uid && c.turn)?.turn!();
  }

  /** The pins of a chip that a person wrote. Undefined: it is broken, or its GND leads nowhere. */
  own = (uid: string): OwnPins | undefined => this.owns.get(uid);
  /** What a chip lets its lights show that hang on its legs. Gives the milliamperes it sends through one of them while that is on. */
  scan = (uid: string, frame: Frame): number | undefined => this.scanners.get(uid)?.show(frame);

  /** Coulombs that this pin of a supply has given since the circuit was put together. */
  drawn(uid: string, pin: string): number {
    return this.supplies.find((s) => s.uid === uid && s.pin === pin)?.drawn ?? 0;
  }

  /** What there is around a sensor. */
  sense(uid: string, id: string): number {
    return this.hands.get(uid)?.sense?.[id] ?? this.usual.get(uid)?.get(id) ?? 0;
  }

  /** All the buttons or pads of this sense that a person holds. */
  fingers(uid: string, id: string): readonly number[] {
    const { fingers } = this.hands.get(uid) ?? {};
    return fingers?.length ? fingers : [this.sense(uid, id)];
  }

  /** Seconds until a sensor that was just switched on is warm. 0: it is, or it needs no time. */
  cold = (uid: string): number => this.chips.find((c) => c.uid === uid && c.cold)?.cold!() ?? 0;
  /** Why a part does not answer, if it knows. */
  advice = (uid: string): Text | undefined => this.chips.find((c) => c.uid === uid && c.advice)?.advice;
  /** What the receivers for remote controls have seen of the infrared lights on the desk. */
  eye = (uid: string): Eye | undefined => this.eyes.find((e) => e.uid === uid);
  private readonly eyes: readonly Eye[];

  /**
   * Pins that a signal at this pin reaches: over wires, resistors as they stand in signal lines, closed
   * contacts, level shifters and gates that only copy. A line that carries a supply or ground passes nothing on.
   */
  reach(uid: string, pin: string): readonly End[] {
    if (this.reachedAt !== this.version) {
      this.reachedAt = this.version;
      this.reached.clear();
    }
    const key = pinKey(uid, pin);
    let known = this.reached.get(key);
    if (known) return known;
    known = [];
    this.reached.set(key, known);
    const start = this.nets.of(uid, pin);
    const seen = new Set<Net>(start && [start]);
    for (const net of seen) {
      if (net.contacts.some(({ pin: p }) => p.kind === 'ground' || p.kind === 'supply' || p.kind === 'rail')) continue;
      for (const { placed, item, pin: p } of net.contacts) {
        if (placed.uid !== uid || p.id !== pin) known.push([placed.uid, p.id]);
        for (const other of this.passes(placed, item, p.id)) {
          const next = this.nets.of(placed.uid, other);
          if (next) seen.add(next);
        }
      }
    }
    return known;
  }
  private readonly reached = new Map<string, End[]>();
  /** Whether another board can change what this pin reads. */
  shared(uid: string, pin: string): boolean {
    const key = pinKey(uid, pin);
    let known = this.company.get(key);
    if (known === undefined) this.company.set(key, (known = inCompany(this.nets, uid, pin)));
    return known;
  }
  private readonly company = new Map<string, boolean>();
  private reachedAt = -1;

  /** Pins of the same part to which a signal goes on. */
  private passes({ uid, props }: Placed, item: Item, pin: string): string[] {
    const chip = this.links.find((c) => c.uid === uid);
    if (chip) return chip.links!(pin);
    if (item.works?.as === 'level-shifter') {
      const [high, low] = [jobOf(item.works, 'high'), jobOf(item.works, 'low')];
      return [low[high.indexOf(pin)], high[low.indexOf(pin)]].filter((id) => id !== undefined);
    }
    if (hasContacts(item)) {
      return closedOf(item, this.hands.get(uid)).flatMap((i) => (item.contacts![i]?.includes(pin) ? item.contacts![i]!.filter((id) => id !== pin) : []));
    }
    const ohms = item.category === 'passive' && item.pins.length === 2 ? propOf(item, props, 'ohms') : undefined;
    return typeof ohms === 'number' && ohms <= 10_000 ? item.pins.filter((p) => p.id !== pin).map((p) => p.id) : [];
  }

  /** The pin hangs on a wire, a leg in a breadboard or something else that conducts. */
  wired = (uid: string, pin: string): boolean => !!this.nets.of(uid, pin);

  /** A chip on a board that drives motors or relays. Its legs are pins of the board, also those that end inside. */
  private drives(placed: Placed, board: Item, ground: string, dead: boolean, wired: (id: string) => boolean): void {
    const { uid } = placed;
    for (const { item, legs, works, supply } of driversAboard(board)) {
      const fed = supply?.pins?.find(wired);
      const own = fed === undefined && !dead ? supply?.own : undefined;
      const plus = fed ?? (own === undefined ? ground : `.${item.name}`);
      if (own !== undefined) this.source(uid, plus, ground, own);
      const at = (leg: string): string => (leg === 'VCC' ? plus : leg === 'GND' ? ground : (legs[leg] ?? leg));
      // The pins of the program that lead to it have their drivers also without a wire.
      if (!dead) for (const id of Object.values(legs)) if (!this.pins.has(pinKey(uid, id)) && (board.internal?.includes(id) || board.pins.some((p) => p.id === id && p.kind === 'io'))) this.pin(uid, id, ground, limitOf(board, 'logicVolts')?.value);
      const chip = buildChip(works, {
        ...this.socket(placed, item, (leg) => wired(at(leg))),
        node: (leg) => this.nodeOf(uid, at(leg)),
        add: (part) => this.add(Object.assign(part, { pins: part.pins.map((leg) => (leg === undefined ? leg : at(leg))) })),
      });
      if (chip) this.chips.push(chip);
    }
  }

  /** What the builder of a chip gets to know about its surroundings. */
  private socket({ uid, props }: Placed, item: Item, wired: (id: string) => boolean): Socket {
    return {
      uid,
      item,
      node: (pin) => this.nodeOf(uid, pin),
      prop: (name) => propOf(item, props, name),
      wired,
      meets: (a, b) => this.roots[a] === this.roots[b],
      add: this.add,
      inner: () => (this.pulls.push(this.count), this.count++),
      now: () => this.time,
      sense: (id) => this.sense(uid, id),
      held: (id) => this.fingers(uid, id),
      warm: () => !!this.hands.get(uid)?.warm,
      follow: (moved) => void this.follow.push(moved),
      at: (node) => this.v[node]!,
      holds: (node) => this.mask()[node] === 1,
      touch: () => {
        this.ground();
        this.sudden = true;
        this.still = false;
      },
      settle: () => void (this.sudden && !this.short && !this.lost && this.jump()),
    };
  }

  private build(placed: Placed, item: Item, wireEnds: ReadonlySet<string>, off: number): void {
    const { uid } = placed;
    const { line } = this;
    const hand = () => this.hands.get(uid) ?? {};
    const limit = (name: Parameters<typeof limitOf>[1]) => limitOf(item, name, placed)?.value;
    const wired = (id: string) => !!this.nets.of(uid, id) || this.touched.has(pinKey(uid, id));
    const ground = item.pins.find((p) => p.kind === 'ground' && wired(p.id)) ?? item.pins.find((p) => p.kind === 'ground');
    if (item.own?.model) return this.model(placed, item);

    if (item.kind === 'board') {
      if (!ground) return;
      this.zeros.push(this.nodeOf(uid, ground.id));
      const over = this.fed.get(uid);
      const dead = this.dead || (!!over && over.pin === undefined);
      // Two pins of the same line are one supply; the one with the wire speaks for it.
      const fed = new Set<number>();
      const last = (id: string) => Number(!wireEnds.has(pinKey(uid, id)));
      for (const p of [...item.pins].sort((a, b) => last(a.id) - last(b.id))) {
        if (!wired(p.id) || (dead && p.kind !== 'ground')) continue;
        // All the grounds of a board are one, also those without a wire.
        if (p.kind === 'ground' && !this.nets.of(uid, p.id)) this.loose.set(pinKey(uid, p.id), this.nodeOf(uid, ground.id));
        const node = this.nodeOf(uid, p.id);
        if (p.kind === 'rail' && p.volts !== undefined && !fed.has(node) && (!over || over.rails.has(p.id))) {
          const part = this.source(uid, p.id, ground.id, p.volts);
          fed.add(node);
          if (p.switched) {
            const key = pinKey(uid, p.switched.by);
            const line = { part, uid, pin: p, volts: p.volts, on: true };
            this.switched.set(key, [...(this.switched.get(key) ?? []), line]);
            this.follow.push(() => {
              const hand = this.driven.has(key) ? this.driven.get(key) : this.hands.get(uid)?.pins?.[line.pin.switched!.by];
              this.flip(line, this.driven.has(key) || hand !== undefined, hand);
            });
          }
        }
        if (p.kind === 'io') this.pin(uid, p.id, ground.id, limitOf(item, 'logicVolts', { pin: p })?.value);
      }
      for (const { pin, pulled, high } of buttonsOf(item)) {
        if (!wired(pin)) continue;
        const logic = limit('logicVolts') ?? 3.3;
        // Without power the way to the supply leads nowhere.
        if (pulled && (high || !dead)) line(uid, pin, ground.id, BUTTON_OHMS).volts = high ? 0 : logic;
        if (high && dead) continue;
        const button = line(uid, pin, ground.id, CONTACT_OHMS);
        if (high) button.volts = logic;
        this.follow.push(() => (button.passes = this.pressed(uid, pin) ? 1 / CONTACT_OHMS : 0));
      }
      // A resistor on the board holds the reset pin at 1.
      for (const pin of resetsOf(item)) if (wired(pin) && !dead) line(uid, pin, ground.id, BUTTON_OHMS).volts = limit('logicVolts') ?? 3.3;
      this.drives(placed, item, ground.id, dead, wired);
      if (over?.pin !== undefined && !dead) {
        // What the board and everything on its pins need comes in here.
        const load = { amps: over.amps };
        this.loads.set(uid, load);
        const least = (item.pins.find((p) => p.id === over.pin)?.volts ?? 5) / 2;
        this.block(uid, [over.pin, ground.id], ([p, m]) => {
          const amps = load.amps * clamp((p! - m!) / least);
          return [amps, -amps];
        });
      }
      return;
    }

    const gives = new Set<string>();
    for (const p of item.pins) {
      if (p.kind !== 'rail' || !wired(p.id)) continue;
      const set = p.adjustable;
      // A jumper that sits nowhere leaves the pin without a voltage.
      const own = set && 'prop' in set ? Number(propOf(item, placed.props, set.prop)) : set ? set.volts : p.volts;
      if (!own) continue;
      const base = set && 'pin' in set ? set.pin : ground?.id;
      if (!base) continue;
      const into = item.pins.find((o) => o.kind === 'supply');
      if (!into) {
        this.zeros.push(this.nodeOf(uid, base));
      }
      // Two pins of one line are one supply, as on a board. The one with the wire speaks for it.
      const one = `${this.nodeOf(uid, p.id)} ${own}`;
      if (this.dead || gives.has(one)) continue;
      gives.add(one);
      if (!into) {
        const most = currentLimit({ placed, item, pin: p });
        if (most !== undefined) this.block(uid, [p.id, base], ([o, b]) => ((amps) => [-amps, amps])(regulated(own - (o! - b!), most / 1000))).ease = overCliff(own, most / 1000);
        else {
          const part = this.source(uid, p.id, base, own, SOURCE_OHMS, limitOf(item, 'railMilliampsMax', { ...placed, pin: p })?.value);
          this.follow.push(() => {
            const { cell } = hand();
            [part.volts, part.passes] = [cell?.volts ?? own, 1 / (cell?.ohms ?? SOURCE_OHMS)];
          });
        }
        continue;
      }
      const less = limit('dropoutVolts') ?? 0;
      const least = limit('supplyVoltsMin') ?? 1;
      const share = (limit('efficiencyPercent') ?? CONVERTS * 100) / 100;
      const off = p.enable !== undefined && wired(p.enable) ? p.enable : undefined;
      // Its own resistor holds the leg up while nothing else pulls at it.
      if (off) line(uid, into.id, off, ENABLE_OHMS);
      // A converter that is cut off empties its input itself.
      if (p.converts) line(uid, into.id, base, EMPTIES_OHMS);
      this.block(uid, [into.id, base, p.id, ...(off ? [off] : [])], ([i, b, o, e]) => {
        const comes = i! - b!;
        const on = e === undefined ? 1 : clamp((e - b! - ENABLE_VOLTS / 2) / (ENABLE_VOLTS / 2));
        // A converter gives up when too little comes in. Of one that lifts, or that is switched off, the input then reaches the output through its coil and a diode.
        const starts = clamp((comes / least - 0.6) / 0.2);
        const makes = p.converts === 'up' ? Math.max(own * on * starts, comes - THROUGH_VOLTS) : Math.min(own * on * (p.converts ? starts : 1), Math.max(Math.min(0, comes), comes - less));
        const amps = regulated(b! + makes - o!);
        // It takes from its input what it gives. One that switches turns volts into amperes instead of heat.
        const takes = p.converts ? amps * clamp((o! - b!) / (Math.max(1, comes) * share), 0, p.converts === 'up' ? 20 : 1) : amps;
        return [takes, amps - takes, -amps, ...(off ? [0] : [])];
      });
    }

    const has = (word: string) => item.pins.find((p) => p.functions?.includes(word))?.id;
    const leg = (id: string) => item.pins.find((p) => p.id === id)?.id;
    const passes = (limit('switchMilliampsMax') ?? 500) / 500;

    for (const [from, to, ohms] of item.resistors ?? []) line(uid, from, to, ohms);
    const keys = lightKeys(item);
    const lamps = ledsOf(item).map((pair, i) => {
      const volts = ledLimit(item, 'forwardVolts', placed, pair) ?? 2;
      // Datasheets give the voltage of a small light at about 10 mA and that of a strong one at its full current.
      const full = (ledLimit(item, 'forwardMilliampsMax', placed, pair) ?? 30) / 1000;
      const amps = (limit('forwardMilliamps') ?? (full > 0.05 ? full * 1000 : 10)) / 1000;
      const ohms = (LED_OHMS * 0.01) / amps;
      const [a, k, name] = pair;
      const part = item.works?.blinks ? this.diode(uid, a, k, blinking(item.works.blinks, () => this.shares.get(uid)?.() === 1), 0) : name === undefined ? this.diode(uid, a, k, junction(volts - amps * ohms, amps, 0.05), ohms) : this.diode(uid, a, k, lamp(volts - amps * ohms, amps, 0.05, ohms));
      for (const id of keys[i]!) this.lights.set(pinKey(uid, id), part);
      return part;
    });

    const [first, second] = item.pins;
    if (isKnob(item)) {
      const [[middle, one], [, two]] = item.contacts as [[string, string], [string, string]];
      const ohms = off * (propOf(item, placed.props, 'ohms') as number);
      const [a, b] = [line(uid, one, middle, ohms), line(uid, middle, two, ohms)];
      this.follow.push(() => {
        const at = clamp(hand().turned ?? 0.5);
        a.passes = 1 / Math.max(1, ohms * at);
        b.passes = 1 / Math.max(1, ohms * (1 - at));
      });
      // A screw on a board with a chip: the chip comes further down.
      if (!item.works) return;
    }
    const coil = limit('coilOhms');
    const heard = earOf(item);
    if (heard && wired(heard.plus) && wired(heard.minus)) this.ears.set(uid, { ear: heard.ear, plus: this.nodeOf(uid, heard.plus), minus: this.nodeOf(uid, heard.minus) });
    /** Amperes through some of its lights, whose nodes stand one after the other in `at`. */
    const shines = (some: readonly Curve[]) => (at: readonly number[]) => some.reduce((sum, l, i) => sum + Math.max(0, l.pass(at[2 * i]! - at[2 * i + 1]!)), 0);
    if (isCoupler(item)) {
      const share = (limit('transferPercent') ?? TRANSFER) / 100;
      const least = CONDUCTS * (limit('forwardVolts') ?? 2);
      item.contacts!.forEach(([collector, emitter], channel) => {
        // Two lights in one channel stand back to back, for either direction.
        const own = lamps.filter((_, i) => i % item.contacts!.length === channel);
        for (const { nodes } of own) this.opens.push((v) => v[nodes[0]!]! - v[nodes[1]!]! > least);
        const [count, amps] = [2 * own.length, shines(own)];
        const dark = Array.from({ length: count }, () => 0);
        const sides = this.add(new Block(uid, [...dark.map(() => undefined), collector, emitter], [...own.flatMap((l) => [...l.nodes]), this.nodeOf(uid, collector), this.nodeOf(uid, emitter)], (at) => {
          const over = at[count]! - at[count + 1]!;
          // A little more with more voltage. Without that no current would be the right one where the light is fed through its own other side.
          const through = share * amps(at) * (Math.tanh(over / 0.1) + over / 1000);
          return [...dark, through, -through];
        }));
        sides.apart = [dark.map((_, i) => i), [count, count + 1]];
      });
      // One whose behaviour is described moves its contacts by itself.
    } else if (isRelay(item)) void (item.works?.as === 'relays' || this.relay(uid, item, coil));
    else if (item.contacts && !isKnob(item)) {
      const lines = item.contacts.map((pair) => line(uid, ...pair, CONTACT_OHMS));
      const set = (closed: readonly number[]) => lines.forEach((l, i) => (l.passes = closed.includes(i) ? 1 / CONTACT_OHMS : 0));
      const most = limit('bounceMillisMax');
      if (most && propOf(item, placed.props, 'bounce') !== 'no') {
        const { chip, follow } = trembling(uid, most / 1000, () => closedOf(item, hand()), () => this.time, set);
        this.chips.push(chip);
        this.follow.push(follow);
      } else this.follow.push(() => set(closedOf(item, hand())));
    }

    // The current that this one measures goes through a small resistor on it.
    for (const [plus, minus, ohms] of shuntsOf(item.works)) line(uid, plus, minus, ohms);
    slidersOf(item.works).forEach((slider, which) => {
      const [above, below] = [line(uid, slider.high, slider.slide, slider.ohms), line(uid, slider.slide, slider.low, slider.ohms)];
      this.follow.push(() => {
        const at = this.slid.get(which ? `${uid} ${which}` : uid) ?? 0.5;
        above.passes = 1 / Math.max(1, slider.ohms * (1 - at));
        below.passes = 1 / Math.max(1, slider.ohms * at);
      });
    });
    for (const { works } of item.also ? [item, ...chipsBeside(item)] : [item]) {
      if (!works || !isDevice(works) || !ground || this.dead) continue;
      const out = jobOf(works, 'out');
      const own = scans(works) ? [...jobOf(works, 'digits'), ...jobOf(works, 'segments')] : [];
      // Its pins are open until the chip answers on them. Those of I2C are carried as whole messages.
      if (!item.own) for (const p of item.pins) if (wired(p.id) && !this.pins.has(pinKey(uid, p.id)) && !own.includes(p.id) && (out.includes(p.id) || p.kind === 'output' || (p.kind === 'io' && !item.i2c))) this.pin(uid, p.id, ground.id, 5);
    }
    if (item.works?.as === 'signal') {
      for (const set of signalsOf(item, placed)) {
        this.zeros.push(this.nodeOf(uid, set.minus));
        if (wired(set.pin) && !this.dead) this.signals.push(new Signal(line(uid, set.pin, set.minus, item.works.ohms!), set));
      }
      return;
    }
    if (item.works && !(this.dead && item.works.as !== 'stepper' && item.works.as !== 'relays')) {
      const socket: Socket = {
        ...this.socket(placed, item, wired),
        ...(lamps.length && { lit: (v: Float64Array) => shines(lamps)(lamps.flatMap((l) => l.nodes.map((n) => v[n]!))) }),
      };
      let chip = buildChip(item.works, socket);
      if (item.own && ground) this.owns.set(uid, (chip = new OwnPins(socket, item.pins.find((p) => p.kind === 'supply' && wired(p.id))?.id, ground.id)));
      else if (ground && scans(item.works)) this.scanners.set(uid, (chip = new Scanner(socket, item.pins.find((p) => p.kind === 'supply' && wired(p.id))?.id, ground.id, limit('supplyVoltsMin') ?? 4)));
      if (chip) this.chips.push(chip);
      for (const other of chipsBeside(item)) {
        const more = buildChip(other.works!, { ...socket, item: other });
        if (more) this.chips.push(more);
        if (more?.links) this.links.push(more);
      }
      if (chip?.links) this.links.push(chip);
      if (chip?.melted) this.fuses.push(chip);
      if (chip?.share) this.shares.set(uid, () => chip.share!());
      if (chip?.pulled) {
        this.rods.set(uid, () => chip.pulled!());
        this.relays.set(uid, () => (chip.pulled!() ? [0] : []));
      }
      if (item.works.as === 'stepper' || item.works.as === 'fuse') return;
    }

    if (coil !== undefined && item.contacts) {
      const [a, b] = coilOf(item);
      if (a && b) line(uid, a.id, b.id, coil);
      return;
    }
    if (coil !== undefined && first && second) return void line(uid, first.id, second.id, coil);
    if (item.varies) {
      const steps = item.varies.steps;
      const part = line(uid, first!.id, second!.id, steps[0]!.ohms);
      return void this.follow.push(() => (part.passes = 1 / variedOhms(steps, hand().turned ?? 0.5)));
    }
    const diodes = diodesOf(item);
    if (diodes.length) {
      const forward = junction(limit('forwardVolts') ?? 0.8, (limit('forwardMilliamps') ?? limit('forwardMilliampsMax') ?? 200) / 1000, 0.052, 2);
      const zener = limit('zenerVolts');
      const amps = (limit('zenerMilliamps') ?? ZENER_MILLIAMPS) / 1000;
      const back = zener === undefined ? undefined : junction(off * zener, amps, limit('zenerOhms') === undefined ? Math.max(amps * ZENER_OHMS, ZENER_BEND) : amps * limit('zenerOhms')!);
      for (const pair of diodes) this.diode(uid, ...pair, back ? (v) => forward(v) - back(-v) : forward);
      // A board with a chip and a diode takes its current as well.
      if (!item.works || !isDevice(item.works)) return;
    }
    if (item.category === 'semiconductor') {
      const [base, gate] = [has('BASE'), has('GATE')];
      if (base && leg('C') && leg('E')) {
        // Only an NPN pulls to ground.
        const sign = has('SINK') ? 1 : -1;
        const gain = limit('currentGain') ?? GAIN;
        const volts = limit('baseVolts');
        const one = junction(BASE_VOLTS, 0.01, 0.026, passes * 2);
        // The catalogue gives the voltage at 2 % of the highest current. More than a volt means two transistors in one, whose bases lie one behind the other.
        const pass = volts === undefined ? one : junction(volts, passes * 0.01, volts > 1 ? 0.052 : 0.026, passes * 2);
        const behind = volts === undefined || volts > 1 ? one : pass;
        const [control, foot, least] = [this.nodeOf(uid, base), this.nodeOf(uid, 'E'), CONDUCTS * (volts ?? BASE_VOLTS)];
        this.opens.push((v) => sign * (v[control]! - v[foot]!) > least);
        const block = this.block(uid, [base, 'C', 'E'], ([b, c, e]) => {
          const [forward, back] = [pass(sign * (b! - e!)), behind(sign * (b! - c!))];
          const into = sign * (forward - back - back / 2);
          const control = sign * (forward / gain + back / 2);
          return [control, into, -into - control];
        });
        block.noise = ([control, into]) => [[0, 2, GRAINS * Math.abs(control!)], [1, 2, GRAINS * Math.abs(into!)]];
      } else if (gate && leg('D') && leg('S')) {
        // One that pulls to plus works the other way round.
        const sign = has('SINK') ? 1 : -1;
        const on = limit('turnOnVolts') ?? 4;
        const least = limit('thresholdVolts') ?? on / 2;
        const body = junction(0.8, 0.01, 0.03, passes * 2);
        // The square law, drawn through the resistance that the maker gives for the open MOSFET. Each end opens its own half of the way.
        const steep = 1 / ((limit('onOhms') ?? FET_OHMS) * (on - least));
        const half = (volts: number) => (steep * Math.max(0, volts - least) ** 2) / 2;
        const [control, foot] = [this.nodeOf(uid, gate), this.nodeOf(uid, 'S')];
        // One with a gate that is a diode is open by itself and closes when that gate goes the other way.
        const [most, closes] = [limit('openMilliamps'), limit('closeVolts')];
        if (most !== undefined && closes !== undefined) {
          const share = (volts: number) => (most / 1000) * (Math.max(0, volts + closes) / closes) ** 2;
          const edge = junction(0.7, 0.001, 0.026, 0.05);
          this.opens.push((v) => sign * (v[control]! - v[foot]!) > -closes);
          this.block(uid, [gate, 'D', 'S'], ([g, d, s]) => {
            const [near, far] = [sign * (g! - s!), sign * (g! - d!)];
            const [amps, down, up] = [sign * (share(Math.min(near, 0.7)) - share(Math.min(far, 0.7))), sign * edge(near), sign * edge(far)];
            return [down + up, amps - up, -amps - down];
          });
          return;
        }
        this.opens.push((v) => sign * (v[control]! - v[foot]!) > least);
        const block = this.block(uid, [gate, 'D', 'S'], ([g, d, s]) => {
          const amps = sign * (half(sign * (g! - s!)) - half(sign * (g! - d!)) - body(sign * (s! - d!)));
          return [0, amps, -amps];
        });
        // Its channel hisses as a resistor does: fully open as the one it is then, half open as two thirds of its steepness.
        block.noise = (_, rows) => [[1, 2, HEAT * Math.max(Math.abs(rows[1]![1]!), (2 / 3) * Math.abs(rows[1]![0]!))]];
      }
      return;
    }
    // What a servo takes depends on what it does.
    // The heater of a gas sensor takes the same all the time. Where its maker only gives the most, that is the number.
    const needs = item.works?.as.startsWith('servo') ? undefined : (limit('supplyMilliamps') ?? (item.works?.as === 'sensor' ? limit('supplyMilliampsPeak') : undefined));
    if (item.works?.draws || item.works?.blinks) return;
    if (item.category === 'motor' && item.pins.length === 2) {
      const top = limit('supplyVoltsMax');
      if (needs && top) line(uid, first!.id, second!.id, top / (needs / 1000));
      else this.skipped.push(uid);
      return;
    }
    if (item.category === 'passive') {
      const [ohms, nano, micro] = ['ohms', 'nanofarads', 'microfarads'].map((name) => propOf(item, placed.props, name));
      if (!first || !second) return;
      const farads = typeof nano === 'number' ? nano * 1e-9 : typeof micro === 'number' ? micro * 1e-6 : 0;
      const micros = limit('inductanceMicrohenries');
      if (typeof ohms === 'number' && micros) {
        this.coils++;
        const [henries, swings] = [micros * 1e-6, 2 * Math.PI * 1e6 * (limit('selfResonanceMegahertz') ?? 0)];
        const between = swings ? 1 / (swings ** 2 * henries) : TURNS_FARADS;
        const nodes = [this.nodeOf(uid, first.id), this.nodeOf(uid, second.id)] as const;
        this.stores.push(this.add(new Coil(uid, [first.id, second.id], nodes, Math.max(ohms, 0.01), off * henries, between)));
        this.add(new Brake(uid, [first.id, second.id], nodes, Math.sqrt(between / henries)));
      } else if (typeof ohms === 'number') line(uid, first.id, second.id, Math.max(off * ohms, 0.01));
      else if (farads > 0) this.stores.push(this.add(new Capacitor(uid, [first.id, second.id], [this.nodeOf(uid, first.id), this.nodeOf(uid, second.id)], off * farads * unlike(uid))));
      return;
    }
    // The coils of a relay board can hang on a supply of their own.
    const main = item.pins.find((p) => p.kind === 'supply' && wired(p.id));
    const coils = main && item.works?.as === 'relays' ? item.pins.find((p) => p.id === jobOf(item.works!, 'power')[0] && wired(p.id) && this.nodeOf(uid, p.id) !== this.nodeOf(uid, main.id)) : undefined;
    const supply = coils ?? main;
    if (supply && ground && !this.dead && (needs || (item.works && isDevice(item.works)))) {
      const least = limit('supplyVoltsMin') ?? 3;
      const load = { amps: (needs ?? 0) / 1000 };
      this.loads.set(uid, load);
      const share = this.shares.get(uid);
      this.block(uid, [supply.id, ground.id], ([p, m]) => {
        const amps = load.amps * (share?.() ?? 1) * clamp((p! - m!) / least);
        return [amps, -amps];
      });
    }
    if (item.works) return;
    if (item.pins.some((p) => ['io', 'input', 'output'].includes(p.kind)) ? !item.contacts && item.category !== 'sound' : item.category === 'motor' || item.category === 'sensor') this.skipped.push(uid);
  }

  /** A part that the model of a maker describes. */
  private model({ uid, props }: Placed, item: Item): void {
    const { model } = item.own!;
    const spice = readSpice(item.own!.code, model!.name, propOf(item, props, 'celsius') as number).spice;
    if (!spice) return void this.skipped.push(uid);
    const node = addSpice(spice, {
      uid,
      legs: model!.legs,
      node: (pin) => this.nodeOf(uid, pin),
      inner: () => this.count++,
      add: this.add,
      store: (s) => void (this.stores.push(s), s instanceof Coil && this.coils++),
      opens: (f) => void this.opens.push(f),
    });
    if (node !== undefined) this.grounds.push(node);
  }

  /** Contacts that close when the input gets a signal, or the coil its voltage. */
  private relay(uid: string, item: Item, coil: number | undefined): void {
    const two = isTwoWay(item);
    const lines = item.contacts!.map((pair) => this.line(uid, ...pair, CONTACT_OHMS));
    const find = (kind: string) => item.pins.find((p) => p.kind === kind);
    const [plus, minus, signal] = [find('supply'), find('ground'), find('input')].map((p) => p && this.nodeOf(uid, p.id));
    const least = 0.75 * (item.limits.supplyVoltsMin?.value ?? 0);
    const [a, b] = coilOf(item).map((p) => this.nodeOf(uid, p.id));
    const at = (v: Float64Array, node: number | undefined) => (node === undefined ? 0 : v[node]!);
    const chip: Chip = {
      uid,
      memory: [],
      single: false,
      since: 0,
      alarm: Infinity,
      bits: [false],
      watch: [
        (v, now) => {
          // A coil lets go at a much lower voltage than the one that pulls it.
          if (coil !== undefined && a !== undefined && b !== undefined) return Math.abs(v[a]! - v[b]!) - (now ? 0.2 : 1) * Math.max(least, 1);
          const fed = at(v, plus) - at(v, minus);
          if (fed < Math.max(least, 1)) return -1;
          return at(v, signal) - at(v, minus) - (limitOf(item, 'inputHighVoltsMin', { volts: fed })?.value ?? 0.6 * fed) + (now ? 0.2 : 0);
        },
      ],
      react: () => {
        lines.forEach((l, i) => (l.passes = (two ? (i === 1) === chip.bits[0] : chip.bits[0]) ? 1 / CONTACT_OHMS : 0));
        this.ground();
      },
    };
    this.follow.push(() => chip.react(chip.bits, true));
    this.chips.push(chip);
    if (coil === undefined) this.shares.set(uid, () => (chip.bits[0] ? 1 : 0));
    this.relays.set(uid, () => (chip.bits[0] ? [two ? 1 : 0] : []));
    this.rods.set(uid, () => chip.bits[0]!);
  }

  // Solving

  /** Finds the voltages at which as much current goes into every node as out of it. False when there are none, or, in a hurry, none that are easy to find. */
  private settle(start: Float64Array, hurry = false): boolean {
    const { base, count, parts, tried } = this;
    base.clear();
    const bent: Part[] = [];
    for (const p of parts) p instanceof Line && !(p instanceof Contact) ? p.enter(base) : bent.push(p);
    for (let n = 0; n < count; n++) {
      const row = base.row(n);
      row[n]! += LEAK;
      row[count]! += LEAK * start[n]!;
    }
    tried.set(start);
    const found = this.search(bent, Infinity, hurry ? 20 : 60);
    this.slowly = !found || this.sum.hill;
    if (!this.slowly) return true;
    if (hurry) return false;
    const top = Float64Array.from(tried);
    if (this.creep(bent, start)) return true;
    if (found) return (tried.set(top), true);
    // Circuits that swing never come to rest that way. Small steps from zero may still find the point in the middle.
    tried.fill(0);
    return this.search(bent, 0.5, 300);
  }

  /** Newton's method: every curve is replaced by a straight line at the present voltages. `inertia` ties the voltages to old ones. */
  private round(bent: readonly Part[], inertia = 0, old = this.tried): number {
    const { base, sum, tried, moved, count } = this;
    sum.copy(base);
    for (const p of bent) p.enter(sum, tried);
    for (let n = 0; n < count; n++) {
      const row = sum.row(n);
      if (this.fixed[n]) {
        row.fill(0);
        row[n] = 1;
      } else if (inertia) {
        row[n]! += inertia;
        row[count]! += inertia * old[n]!;
      }
    }
    if (!sum.solve(moved)) return NaN;
    let far = 0;
    for (let n = 0; n < count; n++) far = Math.max(far, Math.abs(moved[n]! - tried[n]!));
    // Found is only what every part was asked about.
    return far < EASED && bent.some((p) => p.eased) ? EASED : far;
  }

  /** Repeats that until nothing moves any more, in steps of at most `most` volts. */
  private search(bent: readonly Part[], most: number, rounds: number): boolean {
    const { tried, moved, count } = this;
    let [best, waits] = [Infinity, 0];
    for (let round = 0; round < rounds; round++) {
      const far = this.round(bent);
      if (!Number.isFinite(far)) break;
      // Steps that jump to and fro over a corner get shorter until they meet it.
      if (far < best * 0.9) [best, waits] = [far, 0];
      else if (++waits > 6 && best < 1) {
        // Where next to no current flows, rounding alone moves a voltage by some microvolts.
        if (far < 1e-4 || (far < 1e-2 && this.balanced(bent))) return true;
        [most, waits] = [Math.min(most, far) / 2, 0];
      }
      const share = far > most ? most / far : 1;
      for (let n = 0; n < count; n++) tried[n]! += (moved[n]! - tried[n]!) * share;
      if (far < 1e-7 || !bent.length) return true;
    }
    return false;
  }

  /** What flows into each node also flows out of it, but for a nanoampere: only a voltage that next to nothing holds can still move. */
  private balanced(bent: readonly Part[]): boolean {
    const { base, sum, tried, count } = this;
    sum.copy(base);
    for (const p of bent) p.enter(sum, tried);
    for (let n = 0; n < count; n++) {
      if (this.fixed[n]) continue;
      const row = sum.row(n);
      let rest = -row[count]!;
      for (let k = 0; k < count; k++) rest += row[k]! * tried[k]!;
      if (!(Math.abs(rest) < 1e-9)) return false;
    }
    return true;
  }

  /**
   * The way a real circuit gets there: no voltage can jump, each follows what pulls at it. The steps grow as long as
   * they lead somewhere, but none may jump over a hill. Two equal transistors that hold each other would balance on
   * top of one for ever. Real ones are never quite equal, so every voltage starts a little beside its place.
   */
  private creep(bent: readonly Part[], start: Float64Array): boolean {
    const { tried, moved, count } = this;
    const old = start.map((volts, n) => volts + TILT * ((n * 0.618) % 1));
    for (let [step, inertia] = [0, 1]; step < 300 && inertia < 1e9; step++) {
      tried.set(old);
      let [far, last] = [Infinity, Infinity];
      // A round that does not get closer jumps to and fro. A smaller step helps more than another round.
      for (let round = 0; round < 12 && far > 1e-6 && !(round > 3 && far > last / 2); round++) {
        [last, far] = [far, this.round(bent, inertia, old)];
        tried.set(moved);
      }
      // At the corner where a regulated supply gives nothing, some microvolts go to and fro for ever.
      if (!(far <= 1e-6 || (far < 1e-4 && far > last / 2)) || this.sum.hill) {
        inertia *= 8;
        continue;
      }
      let went = 0;
      for (let n = 0; n < count; n++) went = Math.max(went, Math.abs(tried[n]! - old[n]!));
      // That is the current in amperes that nodes still charge themselves with. Without it, everything that flows in flows out again.
      if (inertia * went < 1e-10) return true;
      old.set(tried);
      inertia /= 4;
    }
    return false;
  }

  /** Takes over the voltages that were tried. */
  private accept(): void {
    const { v, parts, ends } = this;
    const { amps, watts } = this.flows;
    v.set(this.tried);
    this.moves++;
    this.state = undefined;
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i]!;
      p.flow(v);
      const at = ends[i]!;
      let heat = 0;
      for (let j = 0; j < p.amps.length; j++) {
        const a = (amps[at + j] = p.amps[j]!);
        heat += a * v[p.nodes[j]!]!;
      }
      watts[i] = p instanceof Coil ? p.heat() : heat;
    }
  }

  /** The same for a state that has been worked out before. */
  private recall(state: State): void {
    this.v.set(state.v);
    this.moves++;
    this.state = state;
    this.flows.amps.set(state.amps);
    this.flows.watts.set(state.watts);
    for (const r of this.readers) r.flow(this.v);
  }

  private keep(key: string): State {
    if (this.known.size >= STATES) this.known.clear();
    const state = { v: Float64Array.from(this.v), amps: Float64Array.from(this.flows.amps), watts: Float64Array.from(this.flows.watts), held: undefined, quiet: false };
    this.known.set(key, state);
    return state;
  }

  /** Works out the very moment after something switched. Chips that answer switch again. */
  private jump(rest = false): void {
    if (this.tied.length) this.sort();
    const steady = !this.live.length && this.slope === Infinity;
    const seen: string[] = [];
    for (let round = 0; ; round++) {
      for (const s of this.live) rest ? s.rest() : s.hold();
      // Most jumps are over after a round or two, so circles are only looked for after that.
      const key = steady || round > 1 ? this.key() : '';
      const known = steady ? this.known.get(key) : undefined;
      if (known) this.recall(known);
      else if (!this.settle(this.v)) return void (this.lost = true);
      else {
        this.accept();
        if (steady) this.state = this.keep(key);
      }
      this.trace?.add(this.time, this.v);
      if (this.state?.quiet) break;
      if (round === ROUNDS) {
        for (const c of this.chips) if (this.differs(c)) this.naps.set(c, this.time + NAP);
        break;
      }
      // Back where it was: chips that hold each other all changed in the same moment. In a real circuit one of them is first.
      const circles = round > 1 && seen.includes(key);
      seen.push(key);
      if (!(circles ? this.answerFirst() : this.answer())) {
        if (this.state && !this.naps.size) this.state.quiet = true;
        break;
      }
      this.time += ANSWER;
      if (this.time > this.nextEdge()) this.edges();
    }
    for (const [c, until] of this.naps) if (!until) this.naps.delete(c);
    this.hold();
    for (const [c] of this.tied) if (!this.live.includes(c)) c.take(this.v);
    this.sudden = false;
    this.soft = true;
  }

  /**
   * Once it is full, a capacitor right across a supply follows it within microseconds. Nobody sees that, but a display that
   * switches thousands of times in a second would have to be worked out in a dozen steps each time. An oscilloscope still shows it.
   */
  private sort(): void {
    const rests = this.trace ? [] : this.tied.filter(([c, by]) => by.passes >= 1 && c.size < AT_ONCE * by.passes && Math.abs(Math.abs(c.charge) - Math.abs(by.volts)) <= 0.1 * Math.abs(by.volts) && !this.signals.some((s) => s.line === by));
    this.live = this.stores.filter((s) => !rests.some(([c]) => c === s) || (s.rest(), false));
  }

  /** Everything that decides the voltages of a circuit without capacitors and coils. */
  private key(): string {
    let key = this.scene;
    for (const [part, p] of this.pulses) if (p.on) key += `^${part.nodes[0]}`;
    for (const s of this.signals) key += `~${s.line.volts}`;
    for (const c of this.chips) {
      key += ';';
      let bits = 0;
      for (let i = 0; i < c.bits.length; i++) {
        // A number holds 53 bits. Some chips look at more than that.
        if (i && i % 48 === 0) [key, bits] = [`${key}${bits},`, 0];
        bits = 2 * bits + (c.bits[i] ? 1 : 0);
      }
      key += `${bits}.${c.mark ? c.mark() : c.memory.join('.')}`;
    }
    // An amplifier that drives its own plus input stays on the side where it is, and so do transistors that hold each other.
    for (const n of this.pulls) key += this.v[n]! > 0.9 ? '+' : this.v[n]! < -0.9 ? '-' : '0';
    for (const open of this.opens) key += open(this.v) ? '|' : '/';
    return key;
  }

  /** Lets the chips look at the voltages. True when one of them changed something. */
  private answer(): boolean {
    let any = false;
    for (const c of this.chips) {
      if (this.naps.get(c) || !this.differs(c)) continue;
      if (this.naps.has(c)) this.naps.set(c, this.time + NAP);
      this.change(c, c.watch.map((f, i) => f(this.v, c.bits[i]!) > 0));
      any = true;
    }
    if (any) this.ground();
    return any;
  }

  /** The same for a single one, the next in the queue. */
  private answerFirst(): boolean {
    for (let i = 0; i < this.queue.length; i++) {
      this.served = (this.served + 1) % this.queue.length;
      const { chip, bit } = this.queue[this.served]!;
      if (this.naps.get(chip) || !(bit === undefined ? this.differs(chip) : this.wants(chip, bit))) continue;
      this.change(chip, chip.bits.map((was, k) => (bit === undefined || bit === k ? chip.watch[k]!(this.v, was) > 0 : was)));
      this.ground();
      return true;
    }
    return false;
  }

  private change(c: Chip, now: boolean[]): void {
    const before = c.bits;
    c.bits = now;
    if (!before[0]) c.since = this.time;
    else if (!now[0] && this.time - c.since < STARVED) this.naps.set(c, this.time + NAP);
    c.react(before, this.time - c.since > AWAKE);
  }

  /** This input of a chip is not what it was. */
  private wants = ({ watch, bits }: Chip, i: number): boolean => watch[i]!(this.v, bits[i]!) > 0 !== bits[i];

  private differs(c: Chip): boolean {
    for (let i = 0; i < c.watch.length; i++) if (this.wants(c, i)) return true;
    return false;
  }

  private hold = (): void => this.grip(this.held);

  /**
   * Marks the nodes that something holds. Where a signal swings that lasts for one wave: a bridge of diodes lets go
   * of what it feeds whenever its input is low, but nobody would say that the smoothed voltage hangs in the air.
   */
  private grip(into: Uint8Array): void {
    const mask = this.mask();
    const since = this.time - 1.1 * this.wave;
    for (let n = 0; n < mask.length; n++) {
      if (mask[n]) this.heldAt[n] = this.time;
      else if (!(this.heldAt[n]! > since)) continue;
      into[n] = 1;
    }
    this.lookedAt = this.time;
  }

  /** Seconds of the longest wave of all signals. 0: none swings. */
  private get wave(): number {
    let long = 0;
    for (const s of this.signals) long = Math.max(long, s.wave);
    return long;
  }

  /** The nodes that something conducting holds now. The others hang in the air, whatever number came out. */
  private mask(): Uint8Array {
    if (this.state?.held) return this.state.held;
    const held = new Uint8Array(this.count);
    const links = new Links(this.count);
    for (const p of this.parts) for (const [a, b] of p.joins(this.v)) links.join(a, b);
    for (let n = 0; n < this.count; n++) {
      const zero = this.zeroOf.get(this.island.root(n));
      if (zero !== undefined && links.root(zero) === links.root(n)) held[n] = 1;
    }
    if (this.state) this.state.held = held;
    return held;
  }

  private nextEdge(): number {
    let next = Infinity;
    for (const p of this.pulses.values()) next = Math.min(next, p.next);
    for (const s of this.signals) next = Math.min(next, s.next);
    for (const c of this.chips) next = Math.min(next, c.alarm);
    for (const until of this.naps.values()) if (until) next = Math.min(next, until);
    for (const p of this.plays.values()) next = Math.min(next, p.steps[p.at]![0]);
    return next;
  }

  /** Switches the pins whose moment has come, and wakes the parts that asked for it. */
  private edges(): void {
    for (const [part, p] of this.pulses) {
      while (p.next <= this.time + 1e-12) {
        if (!p.on) p.begin = p.next;
        p.next = p.begin + (p.on ? 1 : p.duty) / p.hertz;
        p.on = !p.on;
      }
      part.volts = p.on ? p.volts : 0;
    }
    for (const s of this.signals) if (s.next <= this.time + 1e-12) s.go(this.time);
    for (const c of this.chips) {
      if (c.alarm > this.time + 1e-12) continue;
      c.alarm = Infinity;
      c.ring?.();
    }
    for (const [c, until] of this.naps) if (until <= this.time + 1e-12) this.naps.set(c, 0);
    for (const [key, p] of this.plays) {
      if (p.steps[p.at]![0] > this.time + 1e-12) continue;
      this.drive(p.uid, p.pin, p.steps[p.at]![1]);
      if (++p.at === p.steps.length) this.plays.delete(key);
    }
    this.sudden = true;
  }

  /** The longest step with which the signals still look round. Infinity: none of them moves between two edges. */
  private get slope(): number {
    let step = Infinity;
    for (const s of this.signals) step = Math.min(step, s.step);
    return step;
  }

  /** Goes on for one step, at most to `end`. */
  private advance(end: number): void {
    if (this.sudden) this.jump();
    if (this.lost) return;
    const edge = this.nextEdge();
    const most = Math.min(end, edge) - this.time;
    if (most <= 1e-13) {
      this.time = Math.max(this.time, Math.min(end, edge));
      if (edge <= this.time + 1e-12) this.edges();
      return;
    }
    const slowest = this.slope;
    if (!this.live.length && slowest === Infinity) {
      // Nothing moves between two edges.
      this.measure(most, false);
      this.hear(most);
      this.time = Math.min(end, edge);
      this.trace?.add(this.time, this.v);
      if (edge <= end) this.edges();
      return;
    }
    // Where the last state was hard to find, the next one is too, and shorter steps do not help.
    const hurry = !this.slowly;
    let h = Math.min(this.step, most, slowest);
    let far = 0;
    for (let tries = 0; ; tries++) {
      for (const s of this.live) s.step(h, this.soft);
      for (const s of this.signals) s.line.volts = s.at(this.time + h);
      // Where the circuit is about to flip over, a short step finds the moment faster than a long search.
      if (!this.settle(this.v, hurry && h > FLIP)) {
        if (h < 1e-10) return void (this.lost = true);
        h /= 8;
        continue;
      }
      if (tries > 30 || h < 1e-10) break;
      // How far the capacitors and the coils are from where they were heading.
      far = 0;
      for (const s of this.live) {
        const now = s.next(this.tried);
        far = Math.max(far, Math.min(Math.abs(now - s.charge - s.speed * h), 2 * Math.abs(now - s.charge)) / s.fine(now));
      }
      if (this.soft) far *= 4;
      if (far > 1.5) {
        h = this.step = h * Math.max(0.1, 0.9 / Math.sqrt(far));
        continue;
      }
      const share = this.crossing();
      if (share === undefined) break;
      h = Math.max(1e-10, h * share);
    }
    const next = h * Math.min(6, 0.9 / Math.sqrt(Math.max(far, 1e-4)));
    this.step = h < this.step ? Math.max(this.step, next) : next;
    [this.before, this.flows] = [this.flows, this.before];
    const old = this.moved;
    old.set(this.v);
    this.accept();
    for (const s of this.live) s.take(this.v);
    this.measure(h, true, old);
    this.hear(h);
    this.time = h === most ? Math.min(end, edge) : this.time + h;
    this.soft = false;
    if (this.signals.length && this.time - this.lookedAt > this.wave / 20) this.hold();
    this.trace?.add(this.time, this.v);
    if (this.answer()) {
      this.time += ANSWER;
      this.sudden = true;
    }
    if (edge <= this.time + 1e-12) this.edges();
  }

  /** Share of the step after which the first chip should have answered. Undefined: none, or only just. */
  private crossing(): number | undefined {
    let first: number | undefined;
    for (const c of this.chips)
      c.watch.forEach((f, i) => {
        const to = f(this.tried, c.bits[i]!);
        if (to > 0 === c.bits[i]) return;
        const from = f(this.v, c.bits[i]!);
        if (Math.abs(to) < 0.002 || from > 0 !== c.bits[i]) return;
        const share = from / (from - to) + 1e-4;
        if (share < 0.999 && (first === undefined || share < first)) first = share;
      });
    return first;
  }

  private hear(h: number): void {
    for (const [uid, { ear, plus, minus }] of this.ears) ear.hear(this.time, this.time + h, (this.v[plus]! - this.v[minus]!) * (this.shares.get(uid)?.() ?? 1));
  }

  /** What a buzzer or a speaker sounds like now. Undefined while it is silent. */
  sound(uid: string): Sound | undefined {
    return this.short || this.lost ? undefined : (this.ears.get(uid)?.ear.sound(this.time) ?? this.voices.get(uid)?.());
  }

  /** The parts that can make a sound. */
  get sounding(): string[] {
    return [...this.ears.keys(), ...this.voices.keys()];
  }

  /** Adds the step to the averages. `moved`: the currents changed from `before` to now. */
  private measure(h: number, moved: boolean, old = this.v): void {
    const { meter, v } = this;
    meter.time += h;
    for (let n = 0; n < this.count; n++) meter.volts[n]! += ((old[n]! + v[n]!) / 2) * h;
    const fades = Math.exp(-h / 1e-4);
    const { amps, watts } = this.flows;
    const { amps: was, watts: warm } = moved ? this.before : this.flows;
    const { slow, heavy } = this;
    for (let k = 0; k < amps.length; k++) {
      const now = amps[k]!;
      meter.amps[k]! += ((was[k]! + now) / 2) * h;
      const calm = slow[k]! * fades + Math.abs(now) * (1 - fades);
      slow[k] = calm;
      if (calm > heavy[k]!) heavy[k] = calm;
    }
    for (let i = 0; i < watts.length; i++) meter.heat[i]! += ((warm[i]! + watts[i]!) / 2) * h;
    for (const s of this.supplies) {
      const slow = Math.exp(-h / SHORT_TIME);
      s.heavy = s.heavy * slow + Math.abs(amps[s.end]!) * (1 - slow);
      s.drawn += Math.abs(was[s.end]! + amps[s.end]!) / 2 * h;
      if (s.heavy > s.most) this.short = { uid: s.uid, pin: s.pin };
    }
  }

  /**
   * Pins that switch millions of times in a second: one wave is worked out, and when the circuit stands as before after
   * it, all the others up to the next thing that happens are the same. False: there is nothing like that here.
   */
  private leap(end: number): boolean {
    if (!this.pulses.size || this.live.length || this.signals.length || this.ears.size) return false;
    let stop = end;
    const quick: { hertz: number; on: boolean; begin: number; next: number }[] = [];
    for (const p of this.pulses.values()) {
      if (p.hertz < RUSH) stop = Math.min(stop, p.next);
      else quick.push(p);
    }
    const [first] = quick;
    if (!first || quick.some((p) => p.hertz !== first.hertz)) return false;
    for (const c of this.chips) stop = Math.min(stop, c.alarm);
    for (const until of this.naps.values()) if (until) stop = Math.min(stop, until);
    for (const p of this.plays.values()) stop = Math.min(stop, p.steps[p.at]![0]);
    const span = 1 / first.hertz;
    if (stop - this.time < 8 * span) return false;
    const go = (to: number): void => {
      while (this.time < to - 1e-13 && !this.short && !this.lost) this.advance(to);
    };
    go(first.on ? first.begin + span : first.next);
    const { meter, flows } = this;
    const drawn = this.trace?.count ?? 0;
    const before = [this.key(), meter.time, meter.volts.slice(), meter.amps.slice(), meter.heat.slice()] as const;
    go(first.begin + span);
    const waves = Math.floor((stop - this.time) / span) - 1;
    // A chip that counts them stands elsewhere now.
    if (waves < 1 || this.short || this.lost || this.key() !== before[0]) return true;
    if (this.trace) this.trace.repeat(this.trace.count - drawn, span, waves);
    const time = meter.time - before[1];
    const amps = meter.amps.map((v, k) => v - before[3][k]!);
    [meter.volts, meter.amps, meter.heat].forEach((sum, i) => {
      const old = [before[2], before[3], before[4]][i]!;
      for (let k = 0; k < sum.length; k++) sum[k]! += (sum[k]! - old[k]!) * waves;
    });
    meter.time += time * waves;
    // What only follows slowly is where the mean of the waves brings it.
    const near = (from: number, k: number, slowness: number): number => {
      const fades = Math.exp((-time * waves) / slowness);
      return from * fades + (Math.abs(amps[k]!) / time) * (1 - fades);
    };
    for (let k = 0; k < flows.amps.length; k++) {
      this.slow[k] = near(this.slow[k]!, k, 1e-4);
      this.heavy[k] = Math.max(this.heavy[k]!, this.slow[k]!);
    }
    for (const s of this.supplies) {
      s.heavy = near(s.heavy, s.end, 0.01);
      s.drawn += Math.abs(amps[s.end]!) * waves;
      if (s.heavy > s.most) this.short = { uid: s.uid, pin: s.pin };
    }
    for (const p of quick) {
      p.begin += waves * span;
      p.next += waves * span;
    }
    this.time += waves * span;
    return true;
  }

  /** Lets time go on. Stops early after `work` milliseconds of computing. Returns the seconds that passed. */
  run(seconds: number, work = Infinity): number {
    const start = this.time;
    const end = start + seconds;
    const stop = work === Infinity ? Infinity : performance.now() + work;
    for (let i = 1; this.time < end - 1e-13 && !this.short && !this.lost; i++) {
      if (!this.leap(end)) this.advance(end);
      if (i % 16 === 0 && performance.now() > stop) break;
    }
    // Without anything that moves a short does not need time to show.
    const waits = this.pulses.size > 0 || this.plays.size > 0 || this.naps.size > 0 || this.signals.some((s) => s.shape !== 'flat') || this.chips.some((c) => c.alarm < Infinity);
    if (!this.live.length && !waits && !this.short && !this.lost) this.checkShort();
    this.still = !!this.short || this.lost || (!this.sudden && !waits && this.stores.every((s) => s.settled));
    return this.time - start;
  }

  /** Everything after it has settled, without going there step by step: capacitors are full and let nothing through, coils are only their wire. */
  rest(): Solved {
    this.jump(true);
    if (this.lost && this.stores.length) {
      // Too far to get there at once. It may be near enough after a little time.
      this.lost = false;
      this.run(WALK, 2000);
      this.jump(true);
    }
    // A motor that runs up takes less and less, which lets its supply come up again.
    // A fuse waits for that, or it would melt with the current of the first moment. Then one goes after the other.
    const calm = (): boolean => !this.chips.filter((c) => !c.melted && c.rest?.()).length && !this.fuses.some((c) => c.rest?.());
    for (let i = 0; i < SETTLES && !this.lost && !calm(); i++) this.jump(true);
    this.checkShort();
    return this.look();
  }

  /**
   * What becomes of a small signal of any frequency on its way from one pin to others, near the point where the
   * circuit rests with these hands. Measured against ground, or against the pin of the black lead. Without `hertz`
   * it shows the frequencies at which something happens.
   */
  sweep(input: End, outputs: readonly End[], black: End | null, hertz?: readonly number[]): Sweep | NoSweep {
    return this.calm()?.waves(input, outputs, black, hertz) ?? 'unsettled';
  }

  /** The same circuit after everything has settled. `off`: how many times its value a part really has. */
  private calm(off?: ReadonlyMap<string, number>): Bench | undefined {
    const calm = new Bench(this.project, this.items, this.hands, this, { touched: this.touched, broken: this.broken, fed: this.fed, ...(off && { off }) });
    // A pin that switches holds its mean, as behind a filter.
    for (const [part, p] of calm.pulses) part.volts = p.volts * p.duty;
    calm.pulses.clear();
    // A signal generator is only the voltage around which it swings.
    for (const s of calm.signals.splice(0)) s.rest();
    calm.rest();
    return calm.short || calm.lost ? undefined : calm;
  }

  /** The circuit at this very moment, for whoever moves it only a little. */
  private get near(): Resting {
    return { parts: this.parts, v: this.v, nodes: this.count, coils: this.coils, leak: LEAK, fixed: this.fixed, grounded: (n: number) => this.zeroOf.has(this.island.root(n)) };
  }

  /** How firmly the circuit holds this pin now, and the capacitors that it has to fill to move it. Undefined when nothing hangs there. */
  pull(uid: string, pin: string): Pull | undefined {
    const net = this.nets.of(uid, pin);
    const held = net && !this.short && !this.lost ? pullOf(this.near, net.id) : undefined;
    if (!held) return undefined;
    const stray = strayOf(this.project, this.items, net!, (...end) => this.nets.of(...end));
    return { ohms: 1 / (1 / held.ohms + 1 / broughtTo(net!)), farads: held.farads + stray, stray };
  }

  /** The sweep of a circuit that is at rest. */
  private waves(input: End, outputs: readonly End[], black: End | null, hertz?: readonly number[]): Sweep | NoSweep {
    const node = ([uid, pin]: End) => this.nets.of(uid, pin)?.id ?? this.loose.get(pinKey(uid, pin));
    const [from, zero] = [node(input), black ? node(black) : undefined];
    if (from === undefined || (black && zero === undefined)) return 'loose';
    const look = (at: readonly number[]) => sweepOf(this.near, from, zero, outputs.map(node), at);
    const first = look(hertz ?? wide());
    return hertz || typeof first === 'string' ? first : look(closer(first));
  }

  /**
   * What an ohmmeter shows between two pins, or between a pin and ground, with the hands as they are now and the power
   * off. What lies inside of chips is not known and does not count. Undefined: there is no second pin, or no answer.
   */
  ohms(from: End, to: End | null): Ohms | undefined {
    const look = (how: Omit<Tester, 'ends'>): { volts: number; amps: number; ohms: number } | undefined => {
      const bench = new Bench(this.project, this.items, this.hands, undefined, { broken: this.broken, fed: this.fed, tester: { ends: [from, to], ...how } });
      if (!bench.tester) return undefined;
      bench.rest();
      if (bench.lost) return undefined;
      const volts = bench.v[bench.tester.nodes[0]]! - bench.v[bench.tester.nodes[1]]!;
      const amps = (how.volts - volts) / how.ohms;
      return { volts, amps, ohms: amps > 1e-12 ? Math.max(0, volts / amps) : Infinity };
    };
    const faint = look(FAINT);
    if (!faint) return undefined;
    if (faint.ohms < MOST_OHMS / 100) return { ohms: faint.ohms };
    const strong = look(STRONG);
    // With more volts far less is in the way: a junction opened.
    if (strong && strong.ohms < faint.ohms / 20) {
      // What grows with the current is a resistor behind the junction.
      const less = look(LESS);
      const behind = less && strong.amps - less.amps > 1e-9 ? (strong.volts - less.volts) / (strong.amps - less.amps) : 0;
      return { ohms: Infinity, opens: Math.max(0, strong.volts - strong.amps * behind) };
    }
    return { ohms: faint.ohms < MOST_OHMS ? faint.ohms : Infinity };
  }

  /** Parts whose maker says how far they may be off, as shares of their value. */
  private get loosely(): [uid: string, share: number][] {
    return this.present.flatMap(({ placed, item }): [string, number][] => {
      const percent = limitOf(item, 'tolerancePercent', placed)?.value;
      return percent && item.pins.some((p) => this.wired(placed.uid, p.id)) ? [[placed.uid, percent / 100]] : [];
    });
  }

  /**
   * Between which volts these pins can rest when every part is as far off as its maker allows. First each part alone
   * says in which direction it pulls, then all of them pull in the same one.
   */
  spread(outputs: readonly End[], black: End | null): (Spread | undefined)[] {
    const volts = (off?: ReadonlyMap<string, number>): (number | undefined)[] => {
      const seen = this.calm(off)?.look();
      const zero = black ? seen?.volts(...black) : 0;
      return outputs.map((end) => {
        const v = seen?.volts(...end);
        return v === undefined || zero === undefined ? undefined : v - zero;
      });
    };
    const usual = volts();
    const parts = this.loosely;
    const alone = parts.map(([uid, share]) => volts(new Map([[uid, 1 + share]])));
    return outputs.map((_, i) => {
      const value = usual[i];
      if (value === undefined) return undefined;
      const pulls = alone.map((v) => (v[i] ?? value) - value);
      const all = (way: 1 | -1) => volts(new Map(parts.map(([uid, share], j) => [uid, 1 + way * Math.sign(pulls[j]!) * share])))[i] ?? value;
      const [low, high] = [all(-1), all(1)].sort((a, b) => a - b) as [number, number];
      const most = Math.max(...pulls.map(Math.abs));
      return { value, low: Math.min(low, value), high: Math.max(high, value), ...(most > 5e-4 ? { most: parts[pulls.findIndex((p) => Math.abs(p) === most)]![0] } : {}) };
    });
  }

  /** The same for the curves of a sweep, at its frequencies. */
  sweepSpread(input: End, outputs: readonly End[], black: End | null, sweep: Sweep): (Fan | undefined)[] {
    const parts = this.loosely;
    const alone = parts.map(([uid, share]) => this.calm(new Map([[uid, 1 + share]]))?.waves(input, outputs, black, sweep.hertz));
    return sweep.curves.map((curve, i) => {
      if (!curve) return undefined;
      const others = alone.map((s) => (typeof s === 'object' ? s.curves[i] : undefined));
      return fanOf(sweep.hertz, curve, others, parts.map(([uid]) => uid));
    });
  }

  /** Changes with everything that a sweep depends on. */
  get mark(): string {
    return `${this.version} ${this.scene}`;
  }

  private checkShort(): void {
    const shorted = this.supplies.find((s) => Math.abs(this.flows.amps[s.end]!) > s.most);
    if (shorted) this.short = { uid: shorted.uid, pin: shorted.pin };
  }

  /** False: nothing is on this pin, and nobody told that it is measured. */
  knows = (uid: string, pin: string): boolean => !!this.nets.of(uid, pin) || this.loose.has(pinKey(uid, pin));

  /** Records the voltages of these pins from now on. */
  record(ends: readonly (readonly [uid: string, pin: string])[]): Trace {
    this.trace = new Trace(ends.map(([uid, pin]) => this.nets.of(uid, pin)?.id ?? this.loose.get(pinKey(uid, pin))));
    this.trace.add(this.time, this.v);
    return this.trace;
  }

  get recording(): boolean {
    return !!this.trace;
  }

  stopRecording(): void {
    this.trace = undefined;
  }

  /** Whether the coil of a relay or a solenoid pulls. Undefined for anything else. */
  pulled(uid: string): boolean | undefined {
    return this.rods.get(uid)?.();
  }

  /** Which coils of a part pull, from 0: a module can have several relays. */
  pulledIn(uid: string): readonly number[] {
    return this.chips.find((c) => c.uid === uid && c.coils)?.coils!() ?? (this.rods.get(uid)?.() ? [0] : []);
  }

  /** What flows: the average since the last look, or this very moment when no time has passed. */
  look(): Solved {
    const { meter, parts, heavy, ends } = this;
    const skipped = this.skipped;
    const closed = (uid: string) => this.relays.get(uid)?.() ?? this.hands.get(uid)?.closed ?? [];
    const closedNow = new Map(this.present.map(({ placed }) => [placed.uid, closed(placed.uid)]));
    const nothing: Solved = { settled: !this.lost, volts: () => undefined, amps: () => 0, most: () => 0, wire: () => 0, light: () => undefined, watts: () => 0, closed: (uid) => closedNow.get(uid) ?? [], overloads: [], skipped };
    if (this.lost) return nothing;
    if (this.short) return { ...nothing, short: this.short };

    const time = meter.time;
    const volts = time ? meter.volts.map((x) => x / time) : Float64Array.from(this.v);
    const amps = time ? meter.amps.map((x) => x / time) : Float64Array.from(this.flows.amps);
    const heat = new Map<string, number>();
    parts.forEach((p, i) => {
      const watts = time ? meter.heat[i]! / time : this.flows.watts[i]!;
      if (!(p instanceof Capacitor)) heat.set(p.uid, (heat.get(p.uid) ?? 0) + watts);
    });

    // With pulses a node may hang in the air for a part of the time; its mean still counts.
    this.hold();
    const held = Uint8Array.from(this.held);
    const [into, most] = [new Map<string, number>(), new Map<string, number>()];
    parts.forEach((p, i) =>
      p.pins.forEach((pin, j) => {
        if (pin === undefined) return;
        const key = pinKey(p.uid, pin);
        into.set(key, (into.get(key) ?? 0) + amps[ends[i]! + j]!);
        most.set(key, (most.get(key) ?? 0) + (time ? heavy[ends[i]! + j]! : Math.abs(amps[ends[i]! + j]!)));
      }),
    );
    const places = new Map(parts.map((p, i) => [p, ends[i]!]));
    const top = Float64Array.from(heavy);
    const result: Solved = {
      ...nothing,
      volts: (uid, pin) => {
        const node = this.nets.of(uid, pin)?.id ?? this.loose.get(pinKey(uid, pin));
        return node !== undefined && held[node] ? volts[node] : undefined;
      },
      amps: (uid, pin) => into.get(pinKey(uid, pin)) ?? 0,
      most: (uid, pin) => {
        const light = this.lights.get(pinKey(uid, pin));
        if (light) return Math.abs((time ? top : amps)[places.get(light)!]!);
        return Math.max(most.get(pinKey(uid, pin)) ?? 0, Math.abs(into.get(pinKey(uid, pin)) ?? 0));
      },
      light: (uid, pin) => {
        const part = this.lights.get(pinKey(uid, pin));
        return part && amps[places.get(part)!]!;
      },
      watts: (uid) => heat.get(uid) ?? 0,
      wire: wireAmps(this.project, this.items, this.nets.list, (uid, pin) => into.get(pinKey(uid, pin)) ?? 0),
    };
    // A look of a thousandth of a second may see nothing but one pulse. What was before still counts then.
    const share = time ? Math.min(1, time / WARMS) : 1;
    const warm = new Map([...heat].map(([uid, watts]) => [uid, share * watts + (1 - share) * (this.warm.get(uid) ?? watts)]));
    if (time) this.warm = warm;
    result.overloads = overloadsOf(this.present, result, (uid) => warm.get(uid) ?? 0);
    for (const { uid, melted } of this.fuses) {
      const gone = melted!();
      if (gone) result.overloads.push({ kind: 'blown', uid, value: gone.amps * 1000, max: gone.rated * 1000 });
    }
    meter.clear();
    this.held.fill(0);
    heavy.set(this.slow);
    return result;
  }
}

/** The steady state of a circuit: all voltages and currents after everything has settled. */
export const solveCircuit = (project: Project, items: Items, hands: AllHands): Solved => new Bench(project, items, hands).rest();
