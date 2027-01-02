import { limitOf, type Item } from '@coff/catalog';
import type { AllHands, Bench } from './bench.ts';
import { feedersOf, stopsAt } from './feed.ts';
import type { Items, Project } from './project.ts';
import type { Solved } from './solved.ts';

// How long a battery lasts: what is in it, what the circuit takes out of it, and the voltage at which a board gives up.

/** What a data sheet tells about the cells of a battery. Everything but `cells` and `capacity` is for one cell. */
export interface CellKind {
  cells: number;
  /** Milliampere-hours that come out at a steady current, by milliamperes. The harder it is pulled, the less comes out. */
  capacity: readonly (readonly [milliamps: number, milliampHours: number])[];
  /** Volts with nothing on it, from full to empty in ten equal steps. */
  volts: readonly number[];
  /** Ohms inside of it, new and empty. */
  ohms: readonly [fresh: number, empty: number];
}

// Alkaline AA cells: Varta Industrial PRO 4006 (2970 mAh at a very small current, 2.61 Ah at 50 mA down to 1.0 V, 2.34 Ah
// at 250 mA down to 0.9 V). The curve gives the mean voltages that follow from its watt-hours, 1.27 V and 1.20 V. The
// alkaline handbook of Energizer: 0.15 to 0.3 ohms when new, and 1.1 V at 10 ohms with a fifth left.
const AA: Omit<CellKind, 'cells'> = {
  capacity: [[5, 2970], [50, 2610], [250, 2340]],
  volts: [1.6, 1.44, 1.385, 1.35, 1.32, 1.295, 1.265, 1.235, 1.19, 1.13, 1.03],
  ohms: [0.2, 0.6],
};
// The six small cells of a 9 V block: Energizer 522, the chart of its capacities and its curves at 620 and 270 ohms.
const BLOCK: CellKind = {
  cells: 6,
  capacity: [[10, 600], [25, 565], [50, 440]],
  volts: [1.6, 1.435, 1.385, 1.35, 1.315, 1.285, 1.255, 1.215, 1.155, 1.06, 0.83],
  ohms: [0.35, 2],
};
// Lithium cells of the size 18650: Samsung ICR18650-26F (4.2 V full, 3.7 V in the mean, empty at 2.75 V, at most 0.1 ohms
// when new, 95, 90 and 80 percent of its 2600 mAh at 1.3, 2.6 and 5.2 A).
const LITHIUM: Omit<CellKind, 'cells'> = {
  capacity: [[520, 2600], [1300, 2470], [2600, 2340], [5200, 2080]],
  volts: [4.18, 4.06, 3.97, 3.88, 3.8, 3.74, 3.69, 3.65, 3.59, 3.46, 2.85],
  ohms: [0.1, 0.16],
};
// Smaller and larger cells of the same kind: at the same share of their capacity in an hour they behave alike.
const sized = ({ capacity, ...cell }: Omit<CellKind, 'cells'>, times: number, ohms: readonly [number, number]): Omit<CellKind, 'cells'> => ({ ...cell, ohms, capacity: capacity.map(([milliamps, mAh]) => [milliamps * times, mAh * times]) });
// Alkaline AAA cells: 1142 mAh at 50 mA down to 0.9 V (Varta Industrial PRO 4003), and the upper end of the ohms that Energizer names for a new cell.
const AAA = sized(AA, 0.462, [0.3, 0.9]);
// Flat lithium cells with a guard of their own inside, which adds some ohms: PKCELL 503035 and 803860, 500 and 2000 mAh at a fifth of that in an hour.
const FLAT = (mAh: number) => sized(LITHIUM, mAh / 2600, [0.15, 0.24]);

// A coin cell: Ansmann CR2032, its curve at 15 kilo-ohms, 1200 hours there, 155 hours at 2 kilo-ohms, 12.5 hours in pulses
// of 10 mA, all down to 2.0 V, and less than 15 ohms when new. The ohms at the end follow from those pulses.
const COIN: CellKind = {
  cells: 1,
  capacity: [[0.19, 240], [1.4, 213], [10, 125]],
  volts: [3.25, 2.99, 2.98, 2.97, 2.96, 2.935, 2.89, 2.82, 2.715, 2.56, 2],
  ohms: [15, 50],
};
// Closed lead batteries: the chart of the NP series of Yuasa, for 7 Ah at the rate of 20 hours. The curve is the one at that
// rate; the ohms are what the curves at one to three times the capacity lie below it, at their beginning and at their end.
const LEAD: Omit<CellKind, 'cells'> = {
  capacity: [[350, 7000], [700, 6650], [1400, 5460], [2800, 4940], [4200, 4200], [7000, 3730], [14000, 2820], [21000, 2260]],
  volts: [2.122, 2.085, 2.067, 2.05, 2.033, 2.012, 1.983, 1.95, 1.917, 1.88, 1.77],
  ohms: [0.0113, 0.031],
};

const KINDS: Readonly<Record<string, CellKind>> = {
  'generic/battery-9v': BLOCK,
  'generic/battery-aa-1': { ...AA, cells: 1 },
  'generic/battery-aa-2': { ...AA, cells: 2 },
  'generic/battery-aa-3': { ...AA, cells: 3 },
  'generic/battery-aa-4': { ...AA, cells: 4 },
  'generic/battery-cr2032': COIN,
  'generic/battery-aaa-3': { ...AAA, cells: 3 },
  'generic/battery-aaa-4': { ...AAA, cells: 4 },
  'adafruit/1578-lipo-500mah': { ...FLAT(500), cells: 1 },
  'adafruit/2011-lipo-2000mah': { ...FLAT(2000), cells: 1 },
  'sparkfun/lipo-7v4-1000mah': { ...FLAT(1000), cells: 2 },
  'generic/battery-holder-18650': { ...LITHIUM, cells: 1 },
  'generic/battery-holder-18650-2s': { ...LITHIUM, cells: 2 },
  'yuasa/np7-12': { ...LEAD, cells: 6 },
  'yuasa/np4-6': { ...sized(LEAD, 4 / 7, [0.0198, 0.054]), cells: 3 },
};

export const cellKind = (item: string): CellKind | undefined => (Object.hasOwn(KINDS, item) ? KINDS[item] : undefined);

/** Coulombs that come out at this steady current. */
export function chargeOf({ capacity }: CellKind, amps: number): number {
  const milliamps = Math.max(1e-6, amps * 1000);
  const i = capacity.findIndex(([at]) => milliamps <= at);
  const mAh = (() => {
    if (i === 0) return capacity[0]![1];
    const [a, b] = i < 0 ? [capacity.at(-2)!, capacity.at(-1)!] : [capacity[i - 1]!, capacity[i]!];
    return Math.max(b[1] / 4, a[1] + ((b[1] - a[1]) * Math.log(milliamps / a[0])) / Math.log(b[0] / a[0]));
  })();
  return mAh * 3.6;
}

/** What a battery gives when this share of it is used up: volts with nothing on it, and the ohms inside. */
export function cellAt({ cells, volts, ohms }: CellKind, used: number): { volts: number; ohms: number } {
  const last = volts.length - 1;
  const at = Math.max(0, Math.min(1, used)) * last;
  const i = Math.min(last - 1, Math.floor(at));
  const one = volts[i]! + (volts[i + 1]! - volts[i]!) * (at - i);
  // An empty cell still has some volts, and loses them soon.
  const left = used > 1 ? Math.max(0, 1 - (used - 1) * 10) : 1;
  return { volts: one * left * cells, ohms: (ohms[0] + (ohms[1] - ohms[0]) * Math.min(1, used) ** 2) * cells };
}

/** Somebody who gives up when the battery gives less than these volts. */
export interface GivesUp {
  uid: string;
  volts: number;
}

/**
 * The boards that run on this battery, straight or over something else, with the volts of the battery at which they
 * give up. `solved`: what the circuit does now, for a diode or a wire in between that takes some volts away.
 */
export function giveUps(project: Project, items: Items, battery: string, solved?: Solved): GivesUp[] {
  const itemOf = (uid: string): Item | undefined => items.get(project.items.find((p) => p.uid === uid)?.item ?? '');
  const volts = (uid: string, pin: string): number | undefined => (solved?.settled && !solved.short ? solved.volts(uid, pin) : undefined);
  /** Volts that the battery needs so that `least` arrive at a pin of this part. */
  const behind = (uid: string, least: (pin: string) => number, asked: readonly string[]): number | undefined => {
    const all = feedersOf(project, items, uid).flatMap(({ uid: from, pin }): number[] => {
      if (asked.includes(from)) return [];
      const need = least(pin);
      if (from === battery) {
        const plus = itemOf(battery)!.pins.find((p) => p.kind === 'rail')!.id;
        const [gives, arrives] = [volts(battery, plus), volts(uid, pin)];
        return [need + (gives !== undefined && arrives !== undefined ? Math.max(0, gives - arrives) : 0)];
      }
      const between = itemOf(from);
      // A regulator keeps some volts for itself. One that lifts gives up below a share of its own least voltage, as in the circuit.
      const own = (between && limitOf(between, 'supplyVoltsMin')?.value) ?? 1;
      const lost = (between && limitOf(between, 'dropoutVolts')?.value) ?? 0;
      const up = between?.pins.find((p) => p.converts === 'up');
      const through = behind(from, () => (up ? own * (0.6 + 0.2 * Math.min(1, need / (up.volts ?? need))) : need + lost), [...asked, uid]);
      return through === undefined ? [] : [through];
    });
    return all.length ? Math.min(...all) : undefined;
  };
  return project.items.flatMap(({ uid }) => {
    const item = itemOf(uid);
    if (item?.kind !== 'board') return [];
    const need = behind(uid, (pin) => stopsAt(item, pin), [uid]);
    return need === undefined ? [] : [{ uid, volts: need }];
  });
}

/** Seconds that are left at this mean current, and why it ends: a board gives up, or the battery is empty. */
export function lasts(kind: CellKind, used: number, amps: number, needs: readonly GivesUp[] = []): { seconds: number; stops?: GivesUp } {
  if (!(amps > 1e-9)) return { seconds: Infinity };
  const all = chargeOf(kind, amps) / amps;
  const first = [...needs].sort((a, b) => b.volts - a.volts)[0];
  for (let at = used; at < 1; at += 0.002) {
    const { volts, ohms } = cellAt(kind, at);
    if (first && volts - amps * ohms < first.volts) return { seconds: Math.max(0, at - used) * all, stops: first };
  }
  return { seconds: Math.max(0, 1 - used) * all };
}

/** A battery on the desk. */
export interface Battery {
  uid: string;
  item: string;
  plus: string;
  kind: CellKind;
}

export const batteriesIn = (project: Project, items: Items): Battery[] =>
  project.items.flatMap(({ uid, item }) => {
    const kind = cellKind(item);
    const plus = items.get(item)?.pins.find((p) => p.kind === 'rail')?.id;
    return kind && plus !== undefined ? [{ uid, item, plus, kind }] : [];
  });

/** Seconds over which the current is averaged at least, and at most. */
const [LEAST, MOST] = [10, 600];
/** Places in the memory for that. */
const PLACES = 240;

/** The mean of a current that jumps: a program that sleeps takes little for a long time and much for a short one. */
class Mean {
  private marks: [time: number, coulombs: number][] = [];
  private total = 0;
  private before = 0;
  private since = 0;

  /** `drawn`: counts up, and begins at zero with every new bench. `seconds`: since the last time. */
  add(time: number, drawn: number, seconds: number): void {
    // Somebody begins to look: from the start of the circuit, or from now on.
    const late = !this.marks.length && time > seconds + 1e-3;
    if (!this.marks.length) this.marks.push([late ? time : Math.max(0, time - seconds), 0]);
    if (!late) this.total += drawn >= this.before ? drawn - this.before : drawn;
    this.before = drawn;
    const last = this.marks.at(-1);
    if (last && time < last[0]) this.marks = [];
    const wide = MOST / PLACES;
    // Between two marks the newest one moves along.
    if (this.marks.length > 2 && time - this.marks.at(-2)![0] < Math.min(wide, Math.max(0.05, (time - this.marks[0]![0]) / PLACES))) this.marks.pop();
    this.marks.push([time, this.total]);
    while (this.marks.length > 2 && (time - this.marks[1]![0] >= MOST || this.marks.length > 2 * PLACES)) this.marks.shift();
  }
  /** Somebody changed something: what was before does not count any more, as soon as there is enough of the new. */
  restart(time: number): void {
    this.since = time;
  }
  get amps(): number {
    const now = this.marks.at(-1);
    if (!now) return 0;
    const from = Math.min(this.since, now[0] - LEAST);
    // What began long ago counts only while there is nothing newer.
    const begin = this.marks.find(([t]) => t >= from && t < now[0]) ?? this.marks[0]!;
    return now[0] > begin[0] ? (now[1] - begin[1]) / (now[0] - begin[0]) : 0;
  }
  get seconds(): number {
    return this.marks.length ? this.marks.at(-1)![0] - Math.max(this.marks[0]![0], Math.min(this.since, this.marks.at(-1)![0] - LEAST)) : 0;
  }
}

/** The batteries of a circuit that runs: what flows out of them, and how empty they are. */
export class Batteries {
  readonly all: readonly Battery[];
  /** Share of each that is used up. */
  private readonly usedUp = new Map<string, number>();
  private readonly means = new Map<string, Mean>();
  /** Seconds that have gone by for them since they were new. */
  age = 0;
  /** Seconds for the batteries in each second of the circuit. 0: they stay as new as they are. */
  faster = 0;

  constructor(project: Project, items: Items, earlier?: Batteries) {
    this.all = batteriesIn(project, items);
    for (const { uid, item } of this.all) {
      const same = earlier?.all.some((b) => b.uid === uid && b.item === item);
      this.usedUp.set(uid, same ? earlier!.usedUp.get(uid)! : 0);
      this.means.set(uid, (same && earlier!.means.get(uid)) || new Mean());
    }
    if (earlier) [this.age, this.faster] = [earlier.age, earlier.faster];
  }

  used(uid: string): number {
    return this.usedUp.get(uid) ?? 0;
  }
  /** The mean current out of it. */
  amps(uid: string): number {
    return this.means.get(uid)?.amps ?? 0;
  }
  /** Seconds that this mean is made of. */
  measured(uid: string): number {
    return this.means.get(uid)?.seconds ?? 0;
  }

  /** New cells in all of them. */
  fresh(): void {
    for (const uid of this.usedUp.keys()) this.usedUp.set(uid, 0);
    this.age = 0;
  }
  /** The person changed the circuit or does something else to it. */
  changed(time: number): void {
    for (const m of this.means.values()) m.restart(time);
  }

  /** Takes out what flowed while the circuit went on for these seconds. True when a battery gives something else now. */
  follow(bench: Bench, seconds: number): boolean {
    const before = this.faster ? JSON.stringify(this.all.map(({ uid }) => this.gives(uid))) : '';
    for (const { uid, plus, kind } of this.all) {
      const mean = this.means.get(uid)!;
      mean.add(bench.time, bench.drawn(uid, plus), seconds);
      const amps = mean.amps;
      if (this.faster && amps > 0) this.usedUp.set(uid, Math.min(1.1, this.used(uid) + (amps * seconds * this.faster) / chargeOf(kind, amps)));
    }
    if (this.faster) this.age += seconds * this.faster;
    return !!this.faster && before !== JSON.stringify(this.all.map(({ uid }) => this.gives(uid)));
  }

  /** What it gives now. Steps of a hundredth of a volt, so that a circuit at rest stays at rest for a while. */
  gives(uid: string): { volts: number; ohms: number } | undefined {
    const battery = this.all.find((b) => b.uid === uid);
    if (!battery) return undefined;
    const { volts, ohms } = cellAt(battery.kind, this.used(uid));
    return { volts: Math.round(volts * 100) / 100, ohms: Math.round(ohms * 100) / 100 };
  }

  /** The hands of the person, and batteries that are not new any more. Left alone as long as nobody lets them get empty. */
  hands(hands: AllHands): AllHands {
    if (!this.all.length || (!this.faster && !this.age)) return hands;
    const all = new Map(hands);
    for (const { uid } of this.all) if (!all.get(uid)?.cell) all.set(uid, { ...all.get(uid), cell: this.gives(uid)! });
    return all;
  }
}
