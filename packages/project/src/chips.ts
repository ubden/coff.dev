import { counterWidths, isDevice, jobOf, limitOf, type Drive, type GateName, type Item, type Works, type Text } from '@coff/catalog';
import { Block, Contact, junction, Line, type Part } from './flow.ts';
import { above, clamp } from './math.ts';
import { buildMover } from './movers.ts';

/** What a chip needs from the circuit it sits in. */
export interface Socket {
  uid: string;
  item: Item;
  node(pin: string): number;
  /** What the person set at this part. */
  prop(name: string): unknown;
  wired(pin: string): boolean;
  /** Whether anything leads from one node to the other. Without a common ground a signal has no way back. */
  meets(a: number, b: number): boolean;
  add<P extends Part>(part: P): P;
  /** Amperes through its light, for a part that has one. */
  lit?(v: Float64Array): number;
  /** One more node, inside the chip. */
  inner(): number;
  /** Seconds since the power was switched on. */
  now(): number;
  /** What the person set around the part. */
  sense(id: string): number;
  /** All the buttons or pads of this sense that the person holds, one number for each. */
  held(id: string): readonly number[];
  /** The person does not want to wait until it is warm. */
  warm(): boolean;
  /** Calls back when the hands of the person moved, and once at the start. */
  follow(moved: () => void): void;
  /** Volts of a node at this moment. */
  at(node: number): number;
  /** Something conducting holds this node at a voltage. */
  holds(node: number): boolean;
  /** Something was switched by a chip that nobody asked. */
  touch(): void;
  /** Works out what follows from that. */
  settle(): void;
}

/** A chip that switches: it watches voltages and changes its outputs when one of them crosses a line. */
export interface Chip {
  uid: string;
  /** Above zero counts as 1. `now` is what it was, for inputs that turn on later than off. The first one is the supply. */
  watch: ((v: Float64Array, now: boolean) => number)[];
  bits: boolean[];
  /** Works out the outputs. `before`: the bits until now; `awake`: the power came on a while ago. */
  react(before: readonly boolean[], awake: boolean): void;
  /** Its inputs have nothing to do with each other, so it can answer one of them before the others. */
  single: boolean;
  /** When its power came on. */
  since: number;
  /** What it remembers. Survives when the circuit around it is changed. */
  memory: number[];
  /** Second at which it wants to do something by itself. */
  alarm: number;
  ring?(): void;
  /** Goes straight to where it would end with the voltages of now, for the state after everything has settled. True: it was not there yet. */
  rest?(): boolean;
  /** Pins to which the signal at this one goes on just now, for a chip with gates that only copy. `linked`: which of them are open. */
  links?(pin: string): string[];
  linked?(): string;
  /** Everything in its memory that decides how it acts on the circuit. Without it that is all of it. */
  mark?(): string;
  /** The amperes that melted the wire of a fuse, and those it is made for. */
  melted?(): { amps: number; rated: number } | undefined;
  /** Why it does not do what somebody wants from it. */
  advice?: Text | undefined;
  /** Seconds until it is warm, for a sensor that has to warm up. */
  cold?(): number;
  /** Whether its coil has moved its rod. */
  pulled?(): boolean;
  /** Which of its relays pull, from 0. */
  coils?(): readonly number[];
  /** How much of its supply current it takes now, from 0 to 1. Without it that is always all of it. */
  share?(): number;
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
  /** Where the last pulse sends a servo. Undefined: none has come yet. */
  goal?: number;
}

export type Level = boolean | undefined;

/** Amplification of an amplifier that nothing holds back. */
const GAIN = 1e5;
/** 1 / ohms of what leaks through an output even where its pairs say that nothing flows. It gives a pin without a load its voltage. */
const SEEPS = 1e-6;
/** Share of its strength within which the output of an amplifier goes over from giving to taking. A sharp corner there would never let the search come to rest. */
const HANDS = 1e-5;
/** Drivers that watch their supply, because switches that are only half open would burn. */
const GUARDED: ReadonlySet<string> = new Set(['h-bridges', 'step-driver']);
/** Shares of its lowest supply voltage at which a chip starts and at which it stops. The DRV8871 needs 6.5 V, starts at 6.3 V and stops at 6.1 V. */
const sharesOf = (works: Works) => (GUARDED.has(works.as) ? [0.97, 0.94] : [0.85, 0.82]) as readonly [starts: number, stops: number];
/** Behaviours that only care about what their inputs are, not about how they changed. */
const STEADY: ReadonlySet<string> = new Set(['gates', 'comparators', 'data-selector', 'pull-downs', 'pull-ups', 'half-bridges']);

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

/** What the item says about the strength of this output: its own lines, or else those for all. */
const driveOf = (works: Works, pin: string): Drive[] => {
  const all = works.drive ?? [];
  const own = all.filter((d) => d.pins?.includes(pin));
  return own.length ? own : all.filter((d) => !d.pins);
};

/** Ohms of a contact in the chip for any supply: in a straight line between the voltages the maker names, and flat outside. */
function contactOhms(drive: readonly Drive[]): (supply: number) => number {
  const known = drive
    .map((d): [number, number] => {
      const [volts, milliamps] = (d.high ?? d.low!).find(([, mA]) => mA > 0)!;
      return [d.supply, (volts / milliamps) * 1000];
    })
    .sort((a, b) => a[0] - b[0]);
  return (supply) => {
    const next = known.findIndex(([volts]) => volts >= supply);
    if (next <= 0) return known.at(next)![1];
    const [[low, from], [high, to]] = [known[next - 1]!, known[next]!];
    return from + ((to - from) * (supply - low)) / (high - low);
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

/** Whether this input of a chip, or the gate that leads to it, counts as 1 while only these of its legs do. */
export function counts(works: Works, id: string, high: ReadonlySet<string>): boolean {
  const way = works.gates?.[id];
  return way ? gate[way[0] as GateName](way.slice(1).map((from) => counts(works, from, high))) : high.has(id);
}

/** Segments a to g of the digits 0 to 9, lowest bit is a. The CD4511 draws 6 and 9 without their tails. */
const DIGITS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7c, 0x07, 0x7f, 0x67];
const digit = (n: number, tails = false): number => (DIGITS[n] ?? 0) | (tails ? (n === 6 ? 1 : n === 9 ? 8 : 0) : 0);

/** The same gates for voltages: how far each input is above the line where it counts as 1. */
const analog: Record<GateName, (x: number[]) => number> = {
  not: ([a]) => -a!,
  copy: ([a]) => a!,
  and: (x) => Math.min(...x),
  nand: (x) => -Math.min(...x),
  or: (x) => Math.max(...x),
  nor: (x) => -Math.max(...x),
  xor: (x) => x.reduce((a, b) => (a > 0 === b > 0 ? -1 : 1) * Math.min(Math.abs(a), Math.abs(b))),
  xnor: (x) => -analog.xor(x),
};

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
  const plus = supplies.find((id) => (id === list('power')[0]) === (works.as === 'relays' && !!list('power').length)) ?? supplies[0];
  const minus = item.pins.find((p) => p.kind === 'ground')?.id ?? item.pins[0]!.id;
  const [vcc, gnd] = [node(plus ?? minus), node(minus)];
  const strengthOf = (pin: string) => [strength(driveOf(works, pin), 'high'), strength(driveOf(works, pin), 'low')] as const;
  const lowest = item.limits.supplyVoltsMin?.value ?? 2;
  const [starts, stops] = sharesOf(works);
  const levels = works.levels ?? { up: 0.5, down: 0.48 };

  if (works.as === 'shunt') {
    const [reference, cathode, anode] = ['reference', 'cathode', 'anode'].map((job) => list(job)[0]!) as [string, string, string];
    // It needs a voltage of its own to work. One with a pin for its reference, used as a switch, keeps about 2 V (TL431, section 9.2.1.2.2).
    const least = reference === cathode ? 1.2 : 2;
    add(
      new Block(uid, [reference, cathode, anode], [node(reference), node(cathode), node(anode)], ([r, k, a]) => {
        const amps = 2 * above(r! - a! - works.volts!, 0.001) * clamp((k! - a! - least) / 0.5);
        return [0, amps, -amps];
      }),
    );
    return undefined;
  }

  if (works.as === 'amplifiers') {
    list('out').forEach((out, i) => {
      const [p, m] = [list('plus')[i]!, list('minus')[i]!];
      const { gain } = works;
      const [high, low] = strengthOf(out);
      const rest = list('reference')[i];
      const [speed, volts, amps] = (['bandwidthKilohertz', 'noiseNanovolts', 'noisePicoamps'] as const).map((name) => limitOf(item, name)?.value);
      const block = add(
        // The last node is not a pin: how hard the output pulls, from -1 to 1. Next to nothing between the inputs moves it, but only as far as that.
        new Block(uid, [out, p, m, plus, minus, undefined, ...(rest ? [rest] : [])], [node(out), node(p), node(m), vcc, gnd, socket.inner(), ...(rest ? [node(rest)] : [])], ([o, a, b, up, down, u, middle]) => {
          const supply = up! - down!;
          // With a fixed amplification the output is what the inputs differ, that many times.
          const back = gain ? (o! - (middle ?? (up! + down!) / 2)) / gain : 0;
          const rule = u! / GAIN + 10 * (above(u! - 1, 0.02) - above(-u! - 1, 0.02)) - (a! - b!) + back;
          // Nothing switches an amplifier off. It works far below the supply its maker recommends, and then gets weaker.
          const awake = clamp((4 * supply) / lowest - 1);
          if (!awake) return [0, 0, 0, 0, 0, u!, ...(rest ? [0] : [])];
          const pull = u! - above(u! - 1, 0.02) + above(-u! - 1, 0.02);
          // An output that pulls neither way still leaks to both sides. Without that nothing holds it, and its voltage would only be noise.
          const gives = awake * (above(pull, HANDS) * high(up! - o!, supply) + (up! - o!) * SEEPS);
          const takes = awake * (above(-pull, HANDS) * low(o! - down!, supply) + (o! - down!) * SEEPS);
          return [takes - gives, 0, 0, gives, -takes, rule, ...(rest ? [0] : [])];
        }),
      );
      block.finer = (s, v) => {
        const [o, a, b, , , u, middle] = block.nodes as [number, number, number, number, number, number, number?];
        if ((4 * (v[vcc]! - v[gnd]!)) / lowest <= 1 || Math.abs(v[u]!) >= 1) return void s.stuck.push(uid);
        // Whatever hangs on its output, that follows the inputs as the maker says: many times at low frequencies, and only once at its bandwidth.
        const rule = s.still.row(u).fill(0);
        rule[o]! += 1 / GAIN + (gain ? 1 / gain : 0);
        rule[a]! -= 1;
        rule[b]! += 1;
        if (gain) for (const [node, share] of middle === undefined ? ([[vcc, 0.5], [gnd, 0.5]] as const) : ([[middle, 1]] as const)) rule[node]! -= share / gain;
        if (speed) s.moving.row(u)[o]! += 1 / (2 * Math.PI * speed * 1000 * (gain ?? 1));
        else s.gaps.push({ uid, what: 'speed' });
        if (volts) s.hiss(uid, u, undefined, (volts * 1e-9) ** 2);
        else s.gaps.push({ uid, what: 'noise' });
        for (const input of [a, b]) s.hiss(uid, input, gnd, ((amps ?? 0) * 1e-12) ** 2);
      };
    });
    return undefined;
  }

  const chip: Chip = { uid, watch: [], bits: [], react: () => undefined, memory: [], single: STEADY.has(works.as), since: 0, alarm: Infinity };
  const watch = (f: Chip['watch'][number]): number => (chip.bits.push(false), chip.watch.push(f) - 1);
  if (plus) watch((v, now) => v[vcc]! - v[gnd]! - lowest * (now ? stops : starts));
  // Without a supply pin it works on its input signals alone.
  else watch(() => 1);

  const inverts = new Set(works.inverts ?? []);
  const held = new Set<string>();
  /** A pin that reads 1 while nothing drives it, also when it stands alone in a column of the breadboard. */
  const hold = (pin: string): void => {
    if (plus && !held.has(pin)) add(new Line(uid, [pin, plus], [node(pin), vcc], 1 / 100_000));
    held.add(pin);
  };
  /** An input. Gives the place of its bit. */
  const input = (pin: string): number => {
    const sign = inverts.has(pin) ? -1 : 1;
    // A wire inside the chip: a gate that looks at the voltages itself, so its bit can change like that of a pin.
    if (pin.startsWith('.')) {
      const [name, ...from] = works.gates![pin]!;
      const places = from.map(input);
      const line = analog[name];
      return watch((v) => sign * line(places.map((i) => chip.watch[i]!(v, chip.bits[i]!))));
    }
    if (works.open?.includes(pin)) {
      if (!socket.wired(pin)) return watch(() => sign);
      hold(pin);
    }
    const at = node(pin);
    const light = works.lights?.[pin];
    if (light) {
      const [into, out, ohms] = sign > 0 ? [at, node(light[0]), light[1]] : [node(light[0]), at, light[1]];
      // Without ohms the light is one of its `leds`, which is built already.
      if (ohms) add(new Block(uid, sign > 0 ? [pin, light[0]] : [light[0], pin], [into, out], ([a, b]) => [above(a! - b! - 1.2, 0.05) / ohms, -above(a! - b! - 1.2, 0.05) / ohms]));
      return watch((v, now) => (socket.meets(into, out) ? v[into]! - v[out]! : 0) - (now ? levels.down : levels.up));
    }
    const line = (v: Float64Array, now: boolean) => (now ? levels.down : levels.up) * (levels.of === 'volts' ? 1 : v[vcc]! - v[gnd]!);
    return watch((v, now) => sign * ((socket.meets(at, gnd) ? v[at]! - v[gnd]! : 0) - line(v, sign > 0 ? now : !now)));
  };
  const inputs = (job: string) => list(job).map(input);
  const bit = (i: number | undefined, missing = false): boolean => (i === undefined ? missing : chip.bits[i]!);
  if (buildMover({ works, socket, chip, list, vcc, gnd, plus, minus, watch, input, inputs, bit })) return chip;

  const frees = Object.entries(works.frees ?? {}).map(([pin, outs]) => ({ at: input(pin), outs }));
  /** An output with its strength. `power`: pin that feeds it. */
  const output = (pin: string, power = plus): ((level: Level) => void) => {
    let level: Level;
    const free = frees.filter((f) => f.outs.includes(pin)).map((f) => f.at);
    const upside = inverts.has(pin);
    const [high, low] = strengthOf(pin);
    add(
      new Block(uid, power ? [pin, power, minus] : [pin, minus], power ? [node(pin), node(power), gnd] : [node(pin), gnd], (at) => {
        const [o, up, down] = power ? at : [at[0]!, 0, at[1]!];
        const supply = power ? up! - down! : driveOf(works, pin)[0]!.supply;
        const gives = level === true ? high(up! - o!, supply) : 0;
        const takes = level === false ? low(o! - down!, supply) + (o! - down!) * SEEPS : 0;
        return power ? [takes - gives, gives, -takes] : [takes, -takes];
      }),
    );
    return (to) => (level = chip.bits[0] && !free.some((i) => chip.bits[i]) ? (to === undefined ? to : to !== upside) : undefined);
  };
  const outputs = (job: string, power?: string) => list(job).map((pin) => output(pin, power));
  const { memory } = chip;
  /** Contacts between pins, open for now. */
  const contacts = (from: string[], to: string[]) => {
    const ohms = contactOhms(works.drive!);
    const lines = to.map((pin, i) => add(new Contact(uid, [from[i]!, pin], [node(from[i]!), node(pin)], [vcc, gnd], ohms)));
    return (i: number, on: boolean) => lines[i]!.close(on);
  };
  /** The gates of the chip. `inner` keeps the wires inside, which later gates use. */
  const gates = () => {
    const places = new Map<string, number>();
    const inner = new Map<string, boolean>();
    const place = (pin: string) => places.get(pin) ?? (places.set(pin, input(pin)), places.get(pin)!);
    const all = Object.entries(works.gates!).map(([out, [name, ...from]]) => ({
      set: out.startsWith('.') ? (to: boolean) => inner.set(out, to !== inverts.has(out)) : output(out),
      from: from.map((pin) => (pin.startsWith('.') ? pin : place(pin))),
      work: gate[name],
    }));
    const copies = Object.entries(works.gates!).flatMap(([out, [name, from]]) => (name === 'copy' && !out.startsWith('.') && !from!.startsWith('.') && !inverts.has(out) && !inverts.has(from!) ? [{ out, from: from!, free: frees.filter((f) => f.outs.includes(out)).map((f) => f.at) }] : []));
    if (copies.length) {
      const open = ({ free }: (typeof copies)[number]): boolean => chip.bits[0]! && !free.some((i) => chip.bits[i]);
      chip.links = (pin) => copies.flatMap((c) => (c.from === pin && open(c) ? [c.out] : c.out === pin && open(c) ? [c.from] : []));
      chip.linked = () => copies.map((c) => Number(open(c))).join('');
    }
    return () => all.forEach((g) => g.set(g.work(g.from.map((i) => (typeof i === 'string' ? !!inner.get(i) : bit(i))))));
  };

  /** Diodes to both rails take the kick of a motor. */
  const kick = (pin: string, power: string) => {
    for (const [a, k] of [[pin, power], [minus, pin]] as const) add(new Block(uid, [a, k], [node(a), node(k)], ([x, y]) => [above(x! - y! - 0.9, 0.05), -above(x! - y! - 0.9, 0.05)]));
  };

  switch (works.as) {
    case 'gates': {
      chip.react = gates();
      return chip;
    }
    case 'timer': {
      const all = list('out').map((pin, i) => {
        const [middle, trigger, threshold, reset] = ['control', 'trigger', 'threshold', 'reset'].map((job) => node(list(job)[i]!)) as [number, number, number, number];
        // Three equal resistors between plus and ground set the two lines.
        add(new Line(uid, [plus, list('control')[i]], [vcc, middle], 1 / 5000));
        add(new Line(uid, [list('control')[i], minus], [middle, gnd], 1 / 10_000));
        const started = watch((v) => (v[middle]! - v[gnd]!) / 2 - (v[trigger]! - v[gnd]!));
        const full = watch((v) => v[threshold]! - v[middle]!);
        const stopped = watch((v, now) => (now ? 0.75 : 0.65) - (v[reset]! - v[gnd]!));
        const [out, discharge] = [output(pin), output(list('discharge')[i]!)];
        memory[i] = 0;
        return () => {
          if (bit(stopped)) memory[i] = 0;
          else if (bit(started)) memory[i] = 1;
          else if (bit(full)) memory[i] = 0;
          out(!!memory[i]);
          discharge(memory[i] ? undefined : false);
        };
      });
      chip.react = () => all.forEach((f) => f());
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
      const [data, clock, latch, follow, clear, off] = [inputs('data'), inputs('clock')[0]!, inputs('latch')[0], inputs('follow')[0], inputs('clear')[0], inputs('off')[0]];
      const out = outputs('out');
      const next = outputs('next')[0];
      memory[0] = memory[1] = 0;
      chip.react = (before, awake) => {
        const rises = (i: number | undefined) => i !== undefined && bit(i) && !before[i] && awake;
        // Both clocks at once: the outputs take what was there before the shift.
        if (rises(latch)) memory[1] = memory[0]!;
        if (!bit(0) || !bit(clear, true)) memory[0] = 0;
        else if (rises(clock)) memory[0] = ((memory[0]! << 1) | (data.every((i) => before[i]) ? 1 : 0)) & (2 ** out.length - 1);
        if (!bit(0) || (works.wipes && !bit(clear, true))) memory[1] = 0;
        else if (latch === undefined && (follow === undefined || bit(follow))) memory[1] = memory[0]!;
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
        const shows = !bit(test, true) ? 0x7f : !bit(blank, true) ? 0 : digit(memory[0]!, works.tails);
        out.forEach((set, i) => set(!!((shows >> i) & 1)));
      };
      break;
    }
    case 'digit-counter': {
      const [clock, stop, clear, on] = [inputs('clock')[0]!, inputs('stop')[0], inputs('clear')[0], inputs('on')[0]];
      const out = outputs('out');
      const carry = outputs('carry')[0];
      memory[0] = 0;
      chip.react = (before, awake) => {
        const runs = (bits: readonly boolean[]) => bits[clock]! && !(stop !== undefined && bits[stop]);
        if (!bit(0) || bit(clear)) memory[0] = 0;
        else if (runs(chip.bits) && !runs(before) && awake) memory[0] = (memory[0]! + 1) % 10;
        const shows = bit(on, true) ? digit(memory[0]!, works.tails) : 0;
        out.forEach((set, i) => set(!!((shows >> i) & 1)));
        carry?.(memory[0]! < 5);
      };
      break;
    }
    case 'counter': {
      const clocks = inputs('clock');
      const [back, load, down] = [inputs('back')[0], inputs('load')[0], inputs('down')[0]];
      const [on, stop, clear, from] = [inputs('on'), inputs('stop'), inputs('clear'), inputs('in')];
      const [out, carry] = [outputs('out'), outputs('carry')];
      const waits = (job: string) => list(job).some((pin) => works.waits?.includes(pin));
      const [clearWaits, loadWaits] = [waits('clear'), waits('load')];
      const widths = counterWidths(works);
      const [stops, clears] = [stop, clear].map((x) => clocks.map((_, i) => x.slice((i * x.length) / clocks.length, ((i + 1) * x.length) / clocks.length))) as [number[][], number[][]];
      const ons = clocks.map((_, i) => on.slice((i * on.length) / clocks.length, ((i + 1) * on.length) / clocks.length));
      clocks.forEach((_, i) => (memory[i] = 0));
      chip.react = (before, awake) => {
        let first = 0;
        clocks.forEach((clock, i) => {
          const width = widths[i]!;
          const places = works.places ?? Array.from({ length: width }, (_, n) => n);
          const count = (Array.isArray(works.counts) ? works.counts[i] : works.counts) ?? 2 ** (Math.max(...places) + 1);
          const rises = (at: number | undefined) => at !== undefined && awake && bit(at) && !before[at];
          const tick = rises(clock);
          const zero = clears[i]!.some((n) => (clearWaits ? before[n] : bit(n)));
          const takes = load !== undefined && (loadWaits ? before[load]! : bit(load));
          const step = (by: number) => (memory[i] = memory[i]! >= count ? (memory[i]! + by) % 2 ** width : (memory[i]! + by + count) % count);
          if (!bit(0)) memory[i] = 0;
          else if (zero && (tick || !clearWaits)) memory[i] = 0;
          else if (takes && (tick || !loadWaits)) memory[i] = number(from.map((n) => (loadWaits ? before[n]! : bit(n))));
          else if (!zero && !takes && ons[i]!.every((n) => before[n]) && !stops[i]!.some((n) => before[n])) {
            // Of two clocks each one counts only while the other is 1.
            if (tick && (back === undefined || before[back])) step(down !== undefined && before[down] ? -1 : 1);
            else if (rises(back) && before[clock]) step(-1);
          }
          places.forEach((n, k) => out[first + k]!(!!((memory[i]! >> n) & 1)));
          const most = memory[i] === count - 1;
          if (back === undefined) carry[i]?.((down !== undefined && bit(down) ? memory[i] === 0 : most) && bit(ons[i]!.at(-1), true));
          else (carry[0]?.(most && !bit(clock)), carry[1]?.(memory[i] === 0 && !bit(back)));
          first += places.length;
        });
      };
      break;
    }
    case 'data-selector': {
      const [select, off, from] = [inputs('select'), inputs('off'), inputs('in')];
      const [out, inverse] = [outputs('out'), outputs('inverse')];
      const ways = from.length / out.length;
      chip.react = () => {
        const chosen = number(select.map((i) => bit(i)));
        out.forEach((set, i) => {
          const shows = !bit(off[i]) && chosen < ways && bit(from[i * ways + chosen]);
          set(shows);
          inverse[i]?.(!shows);
        });
      };
      break;
    }
    case 'latches': {
      const [data, open, set, clear] = [inputs('data'), inputs('open'), inputs('set'), inputs('clear')];
      const [out, inverse] = [outputs('out'), outputs('inverse')];
      out.forEach((_, i) => (memory[i] = 0));
      chip.react = () => {
        out.forEach((show, i) => {
          if (!bit(0)) memory[i] = 0;
          else if (bit(set[i])) memory[i] = 1;
          else if (bit(clear[i])) memory[i] = 0;
          else if (data.length && bit(open[i], true)) memory[i] = bit(data[i]) ? 1 : 0;
          show(!!memory[i]);
          inverse[i]?.(!memory[i]);
        });
      };
      break;
    }
    case 'jk-flip-flops': {
      const [j, k, clock, set, clear] = [inputs('j'), inputs('k'), inputs('clock'), inputs('set'), inputs('clear')];
      const [out, inverse] = [outputs('out'), outputs('inverse')];
      out.forEach((_, i) => (memory[i] = 0));
      chip.react = (before, awake) => {
        out.forEach((show, i) => {
          const [s, c] = [!bit(set[i], true), !bit(clear[i], true)];
          if (!bit(0)) memory[i] = 0;
          else if (s) memory[i] = 1;
          else if (c) memory[i] = 0;
          else if (bit(clock[i]) && !before[clock[i]!] && awake) memory[i] = before[j[i]!] ? (before[k[i]!] ? 1 - memory[i]! : 1) : before[k[i]!] ? 0 : memory[i]!;
          show(!!memory[i]);
          inverse[i]?.(!memory[i] || (s && c));
        });
      };
      break;
    }
    case 'one-shots': {
      const [start, clear] = [inputs('start'), inputs('clear')];
      const [out, inverse, empties] = [outputs('out'), outputs('inverse'), outputs('timing')];
      const lines = list('timing').map((pin) => {
        const at = node(pin);
        const share = (part: number, v: Float64Array) => part * (v[vcc]! - v[gnd]!);
        return { empty: watch((v) => share(0.1, v) - (v[at]! - v[gnd]!)), full: watch((v) => v[at]! - v[gnd]! - share(works.until!, v)) };
      });
      // 0: waits, 1: empties the capacitor, 2: the resistor fills it again.
      out.forEach((_, i) => (memory[i] = 0));
      chip.react = (before, awake) => {
        out.forEach((show, i) => {
          if (!bit(0) || bit(clear[i])) memory[i] = 0;
          else if (bit(start[i]) && !before[start[i]!] && awake) memory[i] = 1;
          if (memory[i] === 1 && bit(lines[i]!.empty)) memory[i] = 2;
          else if (memory[i] === 2 && bit(lines[i]!.full)) memory[i] = 0;
          empties[i]!(memory[i] === 1 ? false : undefined);
          show(!!memory[i]);
          inverse[i]?.(!memory[i]);
        });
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
      // Such a transistor keeps about half a volt even without a load. A MOSFET does not, and its gate takes no current.
      const bipolar = (works.drive?.[0]?.low?.[0]?.[0] ?? 1) > 0.4;
      const sets = list('out').map((pin, i) => {
        const into = list('in')[i]!;
        // A resistor in front of two junctions, where the input is not a light of its own.
        const front = works.ohms ?? 2700;
        if (!works.lights?.[into] && bipolar) add(new Block(uid, [into, minus], [node(into), gnd], ([a, g]) => [above(a! - g! - 1.4, 0.05) / front, -above(a! - g! - 1.4, 0.05) / front]));
        if (common) add(new Block(uid, [pin, common], [node(pin), node(common)], ([a, k]) => [above(a! - k! - 0.9, 0.05) / 2, -above(a! - k! - 0.9, 0.05) / 2]));
        return output(pin, undefined);
      });
      chip.react = () => sets.forEach((set, i) => set(bit(from[i]) ? false : undefined));
      break;
    }
    case 'pull-ups': {
      const from = inputs('in');
      const power = list('power')[0]!;
      const sets = list('out').map((pin) => (kick(pin, power), output(pin, power)));
      chip.react = () => sets.forEach((set, i) => set(bit(from[i]) ? true : undefined));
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
      const ways = list('ways');
      const each = ways.length / list('common').length;
      const join = contacts(ways.map((_, i) => list('common')[Math.floor(i / each)]!), ways);
      chip.react = () => {
        const chosen = number(select.map((i) => bit(i)));
        ways.forEach((_, i) => join(i, bit(0) && !bit(off) && i % each === chosen));
      };
      break;
    }
    case 'changeovers': {
      const [select, off] = [inputs('select'), inputs('off')[0]];
      const [rest, way] = [contacts(list('common'), list('rest')), contacts(list('common'), list('way'))];
      chip.react = () =>
        select.forEach((s, i) => {
          rest(i, bit(0) && !bit(off) && !bit(s));
          way(i, bit(0) && !bit(off) && bit(s));
        });
      break;
    }
    case 'thyristor': {
      const limit = (name: 'gateVolts' | 'gateMilliamps' | 'holdMilliamps' | 'forwardVolts' | 'forwardMilliamps', missing: number) => limitOf(item, name)?.value ?? missing;
      const [a, k] = [node(list('anode')[0]!), node(list('cathode')[0]!)];
      const [needs, holds] = [limit('gateMilliamps', 5) / 1000, limit('holdMilliamps', 5) / 1000];
      const both = (pass: (v: number) => number) => (works.both ? (v: number) => pass(v) - pass(-v) : pass);
      const through = both(junction(limit('forwardVolts', 1.2), limit('forwardMilliamps', 1000) / 1000, 0.1, 10));
      const gate = list('gate')[0];
      const into = both(junction(limit('gateVolts', 0.8), needs, 0.05, 0.1));
      if (gate) add(new Block(uid, [gate, list('cathode')[0]], [node(gate), k], ([g, c]) => ((amps) => [amps, -amps])(into(g! - c!))));
      const asks = (v: Float64Array) => (gate ? Math.abs(into(v[node(gate)]! - v[k]!)) : (socket.lit?.(v) ?? 0)) - 0.98 * needs;
      const size = (v: Float64Array) => (works.both ? Math.abs(v[a]! - v[k]!) : v[a]! - v[k]!);
      // Once it is open the current itself keeps it open, whatever the gate does.
      const open = watch((v, now) => (now ? Math.max(asks(v), Math.abs(through(v[a]! - v[k]!)) - holds) : Math.min(asks(v), (size(v) - 1) / 1000)));
      let on = false;
      add(new Block(uid, [list('anode')[0], list('cathode')[0]], [a, k], ([x, y]) => ((amps) => [amps, -amps])(on ? through(x! - y!) : 0)));
      chip.react = () => (on = bit(open));
      break;
    }
    case 'relays': {
      const select = inputs('select');
      const [rest, way] = [contacts(list('common'), list('rest')), contacts(list('common'), list('way'))];
      const pulls = (i: number) => bit(0) && bit(i);
      chip.react = () =>
        select.forEach((s, i) => {
          rest(i, !pulls(s));
          way(i, pulls(s));
        });
      chip.share = () => select.filter(pulls).length / select.length;
      chip.coils = () => select.flatMap((s, i) => (pulls(s) ? [i] : []));
      // A spring holds them there before any power comes.
      chip.react(chip.bits, false);
      break;
    }
    case 'switched': {
      const on = inputs('in')[0]!;
      chip.share = () => Number(bit(0) && bit(on));
      break;
    }
    case 'switches': {
      const on = inputs('on');
      const join = contacts(list('one'), list('other'));
      chip.react = () => on.forEach((s, i) => join(i, bit(0) && bit(s)));
      break;
    }
  }
  if (works.gates) {
    const [own, more] = [chip.react, gates()];
    chip.react = (before, awake) => (own(before, awake), more());
  }
  return chip;
}
