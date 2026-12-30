import { isDevice, jobOf, type Drive, type GateName, type Item, type Works } from '@coff/catalog';
import { Block, Line, type Part } from './flow.ts';
import { above, clamp } from './math.ts';
import { buildMover } from './movers.ts';

/** What a chip needs from the circuit it sits in. */
export interface Socket {
  uid: string;
  item: Item;
  node(pin: string): number;
  wired(pin: string): boolean;
  add<P extends Part>(part: P): P;
  /** One more node, inside the chip. */
  inner(): number;
  /** Seconds since the power was switched on. */
  now(): number;
  /** What the person set around the part. */
  sense(id: string): number;
  /** Calls back when the hands of the person moved, and once at the start. */
  follow(moved: () => void): void;
}

/** A chip that switches: it watches voltages and changes its outputs when one of them crosses a line. */
export interface Chip {
  uid: string;
  /** Above zero counts as 1. `now` is what it was, for inputs that turn on later than off. The first one is the supply. */
  watch: ((v: Float64Array, now: boolean) => number)[];
  bits: boolean[];
  /** Works out the outputs. `before`: the bits until now; `awake`: the power came on a while ago. */
  react(before: readonly boolean[], awake: boolean): void;
  /** When its power came on. */
  since: number;
  /** What it remembers. Survives when the circuit around it is changed. */
  memory: number[];
  /** Second at which it wants to do something by itself. */
  alarm: number;
  ring?(): void;
  /** Everything in its memory that decides how it acts on the circuit. Without it that is all of it. */
  mark?(): string;
  /** How far the piece that turns has come, in degrees clockwise, and the number a person wants to read. */
  turn?(): Turn;
}

export interface Turn {
  turn: number;
  shows: number;
  /** Real turns in a minute of a motor that runs on, below zero when it runs the other way. */
  perMinute?: number;
  /** A step motor that cannot follow its coils: they turn too fast or in the wrong order. */
  lost?: boolean;
}

export type Level = boolean | undefined;

/** Amplification of an amplifier that nothing holds back. */
const GAIN = 1e5;

/** Amperes for the volts an output loses, along the pairs of the maker. */
function along(pairs: readonly [number, number][], volts: number): number {
  let [x, y] = [0, 0];
  let slope = 0;
  for (const [a, b] of pairs) {
    slope = (b - y) / (a - x);
    if (volts <= a) break;
    [x, y] = [a, b];
  }
  return (y + (volts - x) * slope) / 1000;
}

/** The same for any supply: between the voltages the maker names, in proportion below them. A single one holds for all. */
export function strength(drive: readonly Drive[], side: 'high' | 'low'): (lost: number, supply: number) => number {
  const known = drive.flatMap((d) => (d[side] ? [{ supply: d.supply, pairs: d[side] }] : [])).sort((a, b) => a.supply - b.supply);
  return (lost, supply) => {
    if (!known.length || supply <= 0) return 0;
    const next = known.findIndex((k) => k.supply >= supply);
    const upper = known[next < 0 ? known.length - 1 : next]!;
    if (next <= 0) return along(upper.pairs, lost) * (next < 0 || known.length < 2 ? 1 : clamp(supply / upper.supply));
    const lower = known[next - 1]!;
    const share = (supply - lower.supply) / (upper.supply - lower.supply);
    return along(lower.pairs, lost) * (1 - share) + along(upper.pairs, lost) * share;
  };
}

const gate: Record<GateName, (x: boolean[]) => boolean> = {
  not: ([a]) => !a,
  copy: ([a]) => !!a,
  and: (x) => x.every(Boolean),
  nand: (x) => !x.every(Boolean),
  or: (x) => x.some(Boolean),
  nor: (x) => !x.some(Boolean),
  xor: (x) => x.filter(Boolean).length % 2 === 1,
  xnor: (x) => x.filter(Boolean).length % 2 === 0,
};

/** Segments a to g of the digits 0 to 9, lowest bit is a. The CD4511 draws 6 and 9 without their tails. */
const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7c, 0x07, 0x7f, 0x67];

const number = (bits: boolean[]): number => bits.reduce((sum, bit, i) => sum + (bit ? 2 ** i : 0), 0);

/** What the builders of all behaviours share. */
export interface Kit {
  works: Works;
  socket: Socket;
  chip: Chip;
  list(job: string): string[];
  /** Nodes of the supply and of ground. */
  vcc: number;
  gnd: number;
  /** Their pins. */
  plus: string | undefined;
  minus: string;
  watch(f: Chip['watch'][number]): number;
  input(pin: string): number;
  inputs(job: string): number[];
  /** The bit at this place, or `missing` when the chip has no such pin. */
  bit(i: number | undefined, missing?: boolean): boolean;
}

/** Builds the chip into the circuit. Undefined for parts that never switch, such as amplifiers. */
export function buildChip(works: Works, socket: Socket): Chip | undefined {
  if (isDevice(works)) return undefined;
  const { uid, item, node, add } = socket;
  const list = (job: string) => jobOf(works, job);
  const supplies = item.pins.filter((p) => p.kind === 'supply').map((p) => p.id);
  const plus = supplies.find((id) => id !== list('power')[0]) ?? supplies[0];
  const minus = item.pins.find((p) => p.kind === 'ground')?.id ?? item.pins[0]!.id;
  const [vcc, gnd] = [node(plus ?? minus), node(minus)];
  const [high, low] = [strength(works.drive ?? [], 'high'), strength(works.drive ?? [], 'low')];
  const levels = works.levels ?? { up: 0.5, down: 0.48 };

  if (works.as === 'amplifiers') {
    list('out').forEach((out, i) => {
      const [p, m] = [list('plus')[i]!, list('minus')[i]!];
      add(
        // The last node is not a pin: how hard the output pulls, from -1 to 1. Next to nothing between the inputs moves it, but only as far as that.
        new Block(uid, [out, p, m, plus, minus, undefined], [node(out), node(p), node(m), vcc, gnd, socket.inner()], ([o, a, b, up, down, u]) => {
          const supply = up! - down!;
          const rule = u! / GAIN + 10 * (above(u! - 1, 0.02) - above(-u! - 1, 0.02)) - (a! - b!);
          if (supply < 1) return [0, 0, 0, 0, 0, u!];
          const pull = u! - above(u! - 1, 0.02) + above(-u! - 1, 0.02);
          const gives = pull > 0 ? pull * high(up! - o!, supply) : 0;
          const takes = pull < 0 ? -pull * low(o! - down!, supply) : 0;
          return [takes - gives, 0, 0, gives, -takes, rule];
        }),
      );
    });
    return undefined;
  }

  const chip: Chip = { uid, watch: [], bits: [], react: () => undefined, memory: [], since: 0, alarm: Infinity };
  const watch = (f: Chip['watch'][number]): number => (chip.bits.push(false), chip.watch.push(f) - 1);
  const least = 0.85 * (item.limits.supplyVoltsMin?.value ?? 2);
  if (plus) watch((v) => v[vcc]! - v[gnd]! - least);
  // Without a supply pin it works on its input signals alone.
  else watch(() => 1);

  /** An input. Gives the place of its bit. */
  const input = (pin: string): number => {
    if (works.open?.includes(pin) && !socket.wired(pin)) return watch(() => 1);
    const at = node(pin);
    const line = (v: Float64Array, now: boolean) => (now ? levels.down : levels.up) * (levels.of === 'volts' ? 1 : v[vcc]! - v[gnd]!);
    return watch((v, now) => v[at]! - v[gnd]! - line(v, now));
  };
  const inputs = (job: string) => list(job).map(input);
  const bit = (i: number | undefined, missing = false): boolean => (i === undefined ? missing : chip.bits[i]!);
  if (buildMover({ works, socket, chip, list, vcc, gnd, plus, minus, watch, input, inputs, bit })) return chip;

  /** An output with its strength. `power`: pin that feeds it. */
  const output = (pin: string, power = plus): ((level: Level) => void) => {
    let level: Level;
    add(
      new Block(uid, power ? [pin, power, minus] : [pin, minus], power ? [node(pin), node(power), gnd] : [node(pin), gnd], (at) => {
        const [o, up, down] = power ? at : [at[0]!, 0, at[1]!];
        const supply = power ? up! - down! : (works.drive![0]!.supply);
        const gives = level === true ? high(up! - o!, supply) : 0;
        const takes = level === false ? low(o! - down!, supply) : 0;
        return power ? [takes - gives, gives, -takes] : [takes, -takes];
      }),
    );
    return (to) => (level = chip.bits[0] ? to : undefined);
  };
  const outputs = (job: string, power?: string) => list(job).map((pin) => output(pin, power));
  const { memory } = chip;

  /** Diodes to both rails take the kick of a motor. */
  const kick = (pin: string, power: string) => {
    for (const [a, k] of [[pin, power], [minus, pin]] as const) add(new Block(uid, [a, k], [node(a), node(k)], ([x, y]) => [above(x! - y! - 0.9, 0.05), -above(x! - y! - 0.9, 0.05)]));
  };

  switch (works.as) {
    case 'gates': {
      const places = new Map<string, number>();
      const place = (pin: string) => places.get(pin) ?? (places.set(pin, input(pin)), places.get(pin)!);
      const all = Object.entries(works.gates!).map(([out, [name, ...from]]) => ({ set: output(out), from: from.map(place), work: gate[name] }));
      chip.react = () => all.forEach((g) => g.set(g.work(g.from.map((i) => bit(i)))));
      break;
    }
    case 'timer': {
      const control = node(list('control')[0]!);
      // Three equal resistors between plus and ground set the two lines.
      add(new Line(uid, [plus, list('control')[0]], [vcc, control], 1 / 5000));
      add(new Line(uid, [list('control')[0], minus], [control, gnd], 1 / 10_000));
      const [trigger, threshold, reset] = ['trigger', 'threshold', 'reset'].map((job) => node(list(job)[0]!)) as [number, number, number];
      const started = watch((v) => (v[control]! - v[gnd]!) / 2 - (v[trigger]! - v[gnd]!));
      const full = watch((v) => v[threshold]! - v[control]!);
      const stopped = watch((v, now) => (now ? 0.75 : 0.65) - (v[reset]! - v[gnd]!));
      const [out, discharge] = [output(list('out')[0]!), output(list('discharge')[0]!)];
      memory[0] = 0;
      chip.react = () => {
        if (bit(stopped)) memory[0] = 0;
        else if (bit(started)) memory[0] = 1;
        else if (bit(full)) memory[0] = 0;
        out(!!memory[0]);
        discharge(memory[0] ? undefined : false);
      };
      break;
    }
    case 'ring-counter': {
      const [clock, stop, reset] = [inputs('clock')[0]!, inputs('stop')[0], inputs('reset')[0]];
      const out = outputs('out');
      const carry = outputs('carry')[0];
      memory[0] = 0;
      chip.react = (before, awake) => {
        // It counts when "clock and not stop" rises, so a falling stop counts too while the clock is 1.
        const runs = (bits: readonly boolean[]) => bits[clock]! && !(stop !== undefined && bits[stop]);
        if (!bit(0) || bit(reset)) memory[0] = 0;
        else if (runs(chip.bits) && !runs(before) && awake) memory[0] = (memory[0]! + 1) % out.length;
        out.forEach((set, i) => set(i === memory[0]));
        carry?.(memory[0]! < out.length / 2);
      };
      break;
    }
    case 'shift-out': {
      const [data, clock, latch, clear, off] = [inputs('data')[0]!, inputs('clock')[0]!, inputs('latch')[0]!, inputs('clear')[0], inputs('off')[0]];
      const out = outputs('out');
      const next = outputs('next')[0];
      memory[0] = memory[1] = 0;
      chip.react = (before, awake) => {
        const rises = (i: number) => bit(i) && !before[i] && awake;
        // Both clocks at once: the outputs take what was there before the shift.
        if (rises(latch)) memory[1] = memory[0]!;
        if (!bit(0) || !bit(clear, true)) memory[0] = 0;
        else if (rises(clock)) memory[0] = ((memory[0]! << 1) | (before[data] ? 1 : 0)) & (2 ** out.length - 1);
        if (!bit(0)) memory[1] = 0;
        out.forEach((set, i) => set(bit(off) ? undefined : !!((memory[1]! >> i) & 1)));
        next?.(!!((memory[0]! >> (out.length - 1)) & 1));
      };
      break;
    }
    case 'shift-in': {
      const [load, clock, stop, data] = [inputs('load')[0]!, inputs('clock')[0]!, inputs('stop')[0], inputs('data')[0]];
      const from = inputs('in');
      const [out, inverse] = [outputs('out')[0]!, outputs('inverse')[0]];
      memory[0] = 0;
      chip.react = (before, awake) => {
        const runs = (bits: readonly boolean[]) => bits[clock]! || !!(stop !== undefined && bits[stop]);
        if (!bit(0)) memory[0] = 0;
        else if (!bit(load)) memory[0] = number(from.map((i) => bit(i)));
        else if (runs(chip.bits) && !runs(before) && awake) memory[0] = ((memory[0]! << 1) | (data !== undefined && before[data] ? 1 : 0)) & (2 ** from.length - 1);
        const last = !!((memory[0]! >> (from.length - 1)) & 1);
        out(last);
        inverse?.(!last);
      };
      break;
    }
    case 'decoder': {
      const [select, on, off] = [inputs('select'), inputs('on'), inputs('off')];
      const out = outputs('out');
      chip.react = () => {
        const works = on.every((i) => bit(i)) && !off.some((i) => bit(i));
        const chosen = number(select.map((i) => bit(i)));
        out.forEach((set, i) => set(!(works && i === chosen)));
      };
      break;
    }
    case 'digit-driver': {
      const [from, test, blank, hold] = [inputs('in'), inputs('test')[0], inputs('blank')[0], inputs('hold')[0]];
      const out = outputs('out');
      memory[0] = 0;
      chip.react = () => {
        if (!bit(hold)) memory[0] = number(from.map((i) => bit(i)));
        const shows = !bit(test, true) ? 0x7f : !bit(blank, true) ? 0 : (DIGITS[memory[0]!] ?? 0);
        out.forEach((set, i) => set(!!((shows >> i) & 1)));
      };
      break;
    }
    case 'flip-flops': {
      const [data, clock, set, clear] = [inputs('data'), inputs('clock'), inputs('set'), inputs('clear')];
      const [out, inverse] = [outputs('out'), outputs('inverse')];
      out.forEach((_, i) => (memory[i] = 0));
      chip.react = (before, awake) => {
        out.forEach((show, i) => {
          const [s, c] = [!bit(set[i], true), !bit(clear[i], true)];
          if (!bit(0)) memory[i] = 0;
          else if (s) memory[i] = 1;
          else if (c) memory[i] = 0;
          else if (bit(clock[i]) && !before[clock[i]!] && awake) memory[i] = before[data[i]!] ? 1 : 0;
          show(!!memory[i]);
          inverse[i]?.(!memory[i] || (s && c));
        });
      };
      break;
    }
    case 'comparators': {
      const sets = outputs('out');
      const bits = list('plus').map((p, i) => {
        const [a, b] = [node(p), node(list('minus')[i]!)];
        return watch((v, now) => v[a]! - v[b]! + (now ? 0.001 : -0.001));
      });
      chip.react = () => sets.forEach((set, i) => set(bit(bits[i]) ? undefined : false));
      break;
    }
    case 'pull-downs': {
      const from = inputs('in');
      const common = list('common')[0];
      const sets = list('out').map((pin, i) => {
        const into = list('in')[i]!;
        // 2.7 kΩ in front of two junctions.
        add(new Block(uid, [into, minus], [node(into), gnd], ([a, g]) => [above(a! - g! - 1.4, 0.05) / 2700, -above(a! - g! - 1.4, 0.05) / 2700]));
        if (common) add(new Block(uid, [pin, common], [node(pin), node(common)], ([a, k]) => [above(a! - k! - 0.9, 0.05) / 2, -above(a! - k! - 0.9, 0.05) / 2]));
        return output(pin, undefined);
      });
      chip.react = () => sets.forEach((set, i) => set(bit(from[i]) ? false : undefined));
      break;
    }
    case 'half-bridges': {
      const [from, on] = [inputs('in'), inputs('on')];
      const power = list('power')[0]!;
      const sets = list('out').map((pin) => {
        kick(pin, power);
        return output(pin, power);
      });
      chip.react = () => sets.forEach((set, i) => set(bit(on[i], true) ? bit(from[i]) : undefined));
      break;
    }
    case 'h-bridges': {
      const [from, speed, on] = [inputs('in'), inputs('speed'), inputs('on')[0]];
      const power = list('power')[0]!;
      const sets = list('out').map((pin) => (kick(pin, power), output(pin, power)));
      chip.react = () => {
        for (let i = 0; i < sets.length; i += 2) {
          const [a, b] = [bit(from[i]), bit(from[i + 1])];
          const pair: [Level, Level] = !bit(on, true) || (!a && !b) ? [undefined, undefined] : (a && b) || !bit(speed[i / 2], true) ? [false, false] : [a, b];
          sets[i]!(pair[0]);
          sets[i + 1]!(pair[1]);
        }
      };
      break;
    }
    case 'selector': {
      const [select, off] = [inputs('select'), inputs('off')[0]];
      const common = list('common')[0]!;
      const lines = list('ways').map((pin) => add(new Line(uid, [common, pin], [node(common), node(pin)], 0)));
      // The resistance is what the first pair says.
      const [volts, milliamps] = works.drive![0]!.high?.[0] ?? works.drive![0]!.low![0]!;
      chip.react = () => {
        const chosen = number(select.map((i) => bit(i)));
        lines.forEach((l, i) => (l.passes = bit(0) && !bit(off) && i === chosen ? milliamps / volts / 1000 : 0));
      };
      break;
    }
  }
  return chip;
}
