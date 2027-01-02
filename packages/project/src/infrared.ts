import { jobOf, limitOf, suppliesOf, type Item } from '@coff/catalog';
import type { PinHand } from './bench.ts';
import type { Chip } from './chips.ts';
import { ledsOf } from './circuit.ts';
import { Block, Curve, Reader, type Part } from './flow.ts';
import type { Placed } from './project.ts';

/** What the light needs to know of the circuit and of the desk. */
export interface Desk {
  present: readonly { placed: Placed; item: Item }[];
  /** The light between these two pins. */
  lamp(uid: string, plus: string): Curve | undefined;
  node(uid: string, pin: string): number;
  add<P extends Part>(part: P): P;
  now(): number;
  sense(uid: string, id: string): number;
  drive(uid: string, pin: string, hand: PinHand): void;
  /** Volts between two nodes at this moment. */
  volts(plus: number, minus: number): number;
}

/** Two parts are never nearer than this, in centimetres. */
const NEAREST = 1;
/** Light that comes in the same rhythm at least this often counts as a carrier, and a pause longer than this many of its waves ends it. */
const [SLOWEST, FASTEST] = [20e3, 120e3];
/** Waves that a receiver needs until it is sure, and as many after the last one. */
const SURE = 8;
/** How sharp the filter of a receiver is: beside its middle by a tenth only half of the power gets through. */
const SHARP = 10;
/** The weakest light that a receiver notices at its own carrier, in milliwatts for each square metre. */
const FAINT = 0.25;
/** Light that goes on for so many seconds without a pause counts as a lamp that disturbs, and the receiver ignores it. */
const ENDLESS = 0.1;
/** Marks that a receiver remembers, for the program that wants to know what they meant. */
const KEEPS = 400;

/** Middle of a part on the desk, in centimetres. */
const middle = ({ placed: { at }, item: { size } }: { placed: Placed; item: Item }): [number, number] => [(at[0] + size[0] / 2) / 10, (at[1] + size[1] / 2) / 10];

/** What gets through the filter of a receiver, 1 at its own carrier. */
export const passes = (hertz: number, own: number): number => 1 / Math.sqrt(1 + (SHARP * (hertz / own - own / hertz)) ** 2);

/** The eye of a receiver for remote controls. It looks at every infrared light on the desk, and what comes with its carrier pulls its output to ground. */
export class Eye implements Chip {
  readonly uid: string;
  readonly watch: Chip['watch'] = [];
  bits: boolean[] = [];
  readonly single = false;
  since = 0;
  readonly memory: number[] = [];
  alarm = Infinity;
  /** When light came and went, in seconds of the bench. The last one may still be on. */
  marks: [from: number, to: number][] = [];
  /** Light with a carrier came, but it was too weak for it, and how much of it got through the filter. */
  weak: { hertz: number; share: number } | undefined;
  /** It has met light without an end. */
  endless = false;
  /** Second at which light came that does not blink quickly enough for it, as long as it has not seen any that does. */
  plain: number | undefined;
  /** Something else on the desk looks at the light too, so steady light is meant for that. */
  private readonly shared: boolean;
  private readonly desk: Desk;
  private readonly out: string;
  private readonly own: number;
  private readonly steady: boolean;
  /** Its supply, as two nodes, and the volts below which it sleeps. */
  private readonly feeds: readonly [number, number] | undefined;
  private readonly least: number;
  /** For each light: when it went on last, the time between two waves, how many there were, and its strength. */
  private readonly lights: { on: boolean; rose: number; wave: number; count: number }[] = [];
  private from = -1;

  constructor(desk: Desk, uid: string, item: Item) {
    this.desk = desk;
    this.uid = uid;
    this.shared = desk.present.some((p) => p.item.works?.sees);
    this.out = jobOf(item.works!, 'out')[0]!;
    this.own = item.works!.hertz ?? 38_000;
    this.steady = !!item.works!.steady;
    const [plus, minus] = [suppliesOf(item).needed[0], item.pins.find((p) => p.kind === 'ground')];
    this.feeds = plus && minus && [desk.node(uid, plus.id), desk.node(uid, minus.id)];
    this.least = 0.88 * (limitOf(item, 'supplyVoltsMin')?.value ?? 2.5);
  }

  react(): void {}
  mark = (): string => '';

  /** One of the lights has this strength now, in milliwatts for each square metre. */
  shine(i: number, strength: number): void {
    const light = (this.lights[i] ??= { on: false, rose: -1, wave: 0, count: 0 });
    const on = strength > FAINT / 20;
    if (on === light.on) return;
    light.on = on;
    if (!on) return;
    const now = this.desk.now();
    const wave = now - light.rose;
    light.rose = now;
    if (wave > 1 / SLOWEST || wave < 1 / FASTEST) {
      if (wave > 1 / SLOWEST && !this.shared && !this.marks.length && strength > FAINT) this.plain ??= now;
      return void ([light.count, light.wave] = [1, 0]);
    }
    light.count++;
    light.wave = light.wave ? light.wave * 0.9 + wave * 0.1 : wave;
    if (light.count < SURE) return;
    this.plain = undefined;
    if (this.from >= 0 && this.from !== i) return;
    if (this.desk.sense(this.uid, 'covered') > 0 || !this.feeds || this.desk.volts(...this.feeds) < this.least) return;
    const share = passes(1 / light.wave, this.own);
    if (strength * share < FAINT) {
      if (light.count === SURE) this.weak = { hertz: 1 / light.wave, share };
      return;
    }
    if (this.from < 0) [this.from, this.alarm] = [i, now];
  }

  ring(): void {
    const light = this.lights[this.from];
    if (!light) return;
    const now = this.desk.now();
    const last = this.marks.at(-1);
    if (last?.[1] !== Infinity) {
      if (this.endless && light.count > SURE + 2) return void (this.alarm = light.rose + 2 * SURE * light.wave + 1e-3);
      this.endless = false;
      this.weak = undefined;
      this.marks.push([now, Infinity]);
      if (this.marks.length > KEEPS) this.marks.splice(0, KEEPS / 4);
      this.desk.drive(this.uid, this.out, 'low');
    }
    const end = light.rose + (SURE - 1) * light.wave;
    const mark = this.marks.at(-1)!;
    if (now < end - 1e-9 && (this.steady || now - mark[0] < ENDLESS)) return void (this.alarm = Math.min(end, this.steady ? Infinity : mark[0] + ENDLESS));
    this.endless = now < end - 1e-9;
    mark[1] = now;
    this.desk.drive(this.uid, this.out, 'up');
    [this.from, this.alarm] = [-1, Infinity];
  }

  /** The circuit was changed, and a new eye takes over what this one has seen. */
  follow(old: Eye): void {
    this.marks = old.marks.map(([from, to]) => [from, Math.min(to, this.desk.now())]);
  }
}

/** Joins every infrared light on the desk with everything that can see it. The eyes of receivers come back, they are chips of the circuit. */
export function joinInfrared(desk: Desk): Eye[] {
  const lamps = desk.present.flatMap((p) => {
    const { infrared } = p.item;
    return infrared ? ledsOf(p.item).flatMap(([plus, minus]) => { const curve = desk.lamp(p.placed.uid, plus); return curve ? [{ uid: p.placed.uid, curve, minus, at: middle(p), each: infrared.milliwatts / (infrared.at / 1000) }] : []; }) : [];
  });
  if (!lamps.length) return [];
  const eyes: Eye[] = [];
  for (const p of desk.present) {
    const { works } = p.item;
    const { uid } = p.placed;
    const here = middle(p);
    const apart = lamps.map(({ at }) => Math.max(NEAREST, Math.hypot(at[0] - here[0], at[1] - here[1])));
    /** Square centimetres over which one steradian of this light has spread when it arrives. */
    const spread = (i: number): number => Math.max(apart[i]!, 100 * desk.sense(uid, 'away')) ** 2;
    if (works?.as === 'ir-receiver') {
      const eye = new Eye(desk, uid, p.item);
      lamps.forEach(({ uid: from, curve, each }, i) => desk.add(new Reader(from, ['', ''], curve.nodes, (v) => eye.shine(i, (each * Math.max(0, curve.pass(v[curve.nodes[0]]! - v[curve.nodes[1]]!)) * 1e4) / spread(i)))));
      eyes.push(eye);
    } else if (works?.sees) {
      const [into, out] = works.as === 'photodiode' ? ['cathode', 'anode'] : ['collector', 'emitter'];
      const ends = [jobOf(works, into!)[0]!, jobOf(works, out!)[0]!] as const;
      const count = 2 * lamps.length;
      const dark = new Array<number>(count).fill(0);
      const block = new Block(uid, [...dark.map(() => undefined), ...ends], [...lamps.flatMap((l) => [...l.curve.nodes]), desk.node(uid, ends[0]), desk.node(uid, ends[1])], (at) => {
        if (desk.sense(uid, 'covered') > 0) return [...dark, 0, 0];
        // Milliwatts for each square centimetre.
        const light = lamps.reduce((sum, { curve, each }, i) => sum + (each * Math.max(0, curve.pass(at[2 * i]! - at[2 * i + 1]!))) / spread(i), 0);
        const over = at[count]! - at[count + 1]!;
        const amps = light * works.sees! * 1e-6 * (works.as === 'photodiode' ? 1 : over > 0 ? Math.tanh(over / 0.1) + over / 100 : over / 1000);
        return [...dark, amps, -amps];
      });
      block.apart = [...lamps.map((_, i) => [2 * i, 2 * i + 1]), [count, count + 1]];
      desk.add(block);
    }
  }
  return eyes;
}
