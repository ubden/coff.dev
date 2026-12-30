/**
 * How a chip works while it has power. The behaviour itself is written once for each name; an item says
 * which of its pins has which job and how strong its outputs are.
 */
export interface Works {
  as: WorksName;
  /** Pin or pins for each job, see WORKS. */
  pins?: Record<string, string | string[]>;
  /** For "gates": what each output shows of its inputs, for example {"1Y": ["nand", "1A", "1B"]}. */
  gates?: Record<string, [GateName, ...string[]]>;
  /** Share of the supply at which an input turns to 1 and back to 0, or fixed volts. Without it both are at half the supply. */
  levels?: { up: number; down: number; of?: 'supply' | 'volts' };
  /** Inputs that something inside keeps at 1 while nothing is connected, for example a jumper on the module. */
  open?: string[];
  /** Strength of the outputs at one supply voltage or at several. */
  drive?: Drive[];
  /** Id of an entry in sources. */
  source: string;
  /** Page, table or section in that source. */
  where?: string;
}

/**
 * What an output loses inside the chip: pairs of volts and the milliamps that flow then, small ones first.
 * A first pair with 0 mA says that nothing flows below these volts.
 */
export interface Drive {
  /** Supply voltage for which the numbers hold. */
  supply: number;
  /** Towards plus, while the output is 1. Missing: the output only pulls to ground. */
  high?: [volts: number, milliamps: number][];
  /** Towards ground, while the output is 0. */
  low?: [volts: number, milliamps: number][];
}

export const GATES = ['not', 'copy', 'and', 'nand', 'or', 'nor', 'xor', 'xnor'] as const;
export type GateName = (typeof GATES)[number];

/** Number of pins for a job: exactly one, a list, or none when the chip has no such pin. */
type Job = 'one' | 'many' | 'maybe' | 'some';

/** The behaviours and the jobs their pins can have. Lists that belong together have the same length. */
export const WORKS = {
  /** Logic gates, see `gates`. */
  gates: {},
  /** The 555 timer. */
  timer: { trigger: 'one', threshold: 'one', control: 'one', reset: 'one', discharge: 'one', out: 'one' },
  /** One output after the other is 1, for example CD4017. */
  'ring-counter': { clock: 'one', stop: 'maybe', reset: 'maybe', out: 'many', carry: 'maybe' },
  /** Bits go in one after the other and come out side by side, for example 74HC595. */
  'shift-out': { data: 'one', clock: 'one', latch: 'one', clear: 'maybe', off: 'maybe', out: 'many', next: 'maybe' },
  /** Bits go in side by side and come out one after the other, for example 74HC165. The first pin of `in` comes out last. */
  'shift-in': { load: 'one', clock: 'one', stop: 'maybe', data: 'maybe', in: 'many', out: 'one', inverse: 'maybe' },
  /** The number at `select` (lowest bit first) pulls one output to 0, for example 74HC138. */
  decoder: { select: 'many', on: 'some', off: 'some', out: 'many' },
  /** Shows a digit on seven segments, for example CD4511. `in`: lowest bit first; `out`: a to g. */
  'digit-driver': { in: 'many', test: 'maybe', blank: 'maybe', hold: 'maybe', out: 'many' },
  /** Takes over its data input at a rising clock, for example 74HC74. `set` and `clear` work at 0. */
  'flip-flops': { data: 'many', clock: 'many', set: 'some', clear: 'some', out: 'many', inverse: 'some' },
  /** Pulls its output to ground while plus is lower than minus. */
  comparators: { plus: 'many', minus: 'many', out: 'many' },
  /** Operational amplifiers. */
  amplifiers: { plus: 'many', minus: 'many', out: 'many' },
  /** Pulls its output to ground while the input is 1, with a diode to `common`: ULN2003. */
  'pull-downs': { in: 'many', out: 'many', common: 'maybe' },
  /** Connects each output to plus or to ground. `power`: the pin that feeds the outputs; `on`: one enable pin for each output. */
  'half-bridges': { in: 'many', on: 'some', power: 'one', out: 'many' },
  /**
   * Bridges for motors, two inputs and two outputs each: 1 and 0 turn it, 0 and 1 turn it back, twice 0 lets
   * go, twice 1 brakes. `speed`: one pin for each bridge that brakes at 0; `on`: lets go of everything at 0.
   */
  'h-bridges': { in: 'many', out: 'many', speed: 'some', on: 'maybe', power: 'one' },
  /** Connects one of `ways` with `common`, chosen by the number at `select` (lowest bit first). `drive` gives the resistance. */
  selector: { select: 'many', off: 'maybe', common: 'one', ways: 'many' },
} as const satisfies Record<string, Record<string, Job>>;

export type WorksName = keyof typeof WORKS;

/** Pins an item names for a job, as a list. */
export const jobOf = (works: Works, job: string): string[] => {
  const pins = works.pins?.[job];
  return pins === undefined ? [] : typeof pins === 'string' ? [pins] : pins;
};

/** Checks what the item says about its behaviour. */
export function checkWorks(works: Works, pins: ReadonlySet<string>, bad: (what: string) => void): void {
  const jobs: Record<string, Job> | undefined = Object.hasOwn(WORKS, works.as) ? WORKS[works.as] : undefined;
  if (!jobs) return bad(`unknown behaviour "${works.as}"`);
  for (const key of Object.keys(works)) if (!['as', 'pins', 'gates', 'levels', 'open', 'drive', 'source', 'where'].includes(key)) bad(`unknown field "${key}"`);
  for (const job of Object.keys(works.pins ?? {})) if (!Object.hasOwn(jobs, job)) bad(`"${works.as}" has no pin for "${job}"`);
  for (const [job, count] of Object.entries(jobs)) {
    const list = jobOf(works, job);
    if (count === 'one' && list.length !== 1) bad(`needs one pin for "${job}"`);
    if (count === 'many' && !list.length) bad(`needs pins for "${job}"`);
    if (count === 'maybe' && list.length > 1) bad(`"${job}" is one pin`);
    for (const id of list) if (!pins.has(id)) bad(`pin "${id}" does not exist`);
  }
  const lists = (SIDE_BY_SIDE[works.as] ?? []).map((job) => [job, jobOf(works, job).length] as const).filter(([, count]) => count);
  if (lists.some(([, count]) => count !== lists[0]![1])) bad(`these need the same number of pins: ${lists.map(([job]) => job).join(', ')}`);
  const wide = jobOf(works, 'select').length;
  if (wide && jobOf(works, works.as === 'selector' ? 'ways' : 'out').length > 2 ** wide) bad('there are more outputs than "select" can count');
  if ((works.as === 'gates') !== !!works.gates) bad('"gates" belongs to the behaviour "gates"');
  for (const [out, [gate, ...inputs]] of Object.entries(works.gates ?? {})) {
    if (!(GATES as readonly string[]).includes(gate)) bad(`unknown gate "${gate}"`);
    if (gate === 'not' || gate === 'copy' ? inputs.length !== 1 : inputs.length < 2) bad(`the gate at "${out}" has the wrong number of inputs`);
    for (const id of [out, ...inputs]) if (!pins.has(id)) bad(`pin "${id}" does not exist`);
  }
  if (works.levels) {
    const { up, down, of } = works.levels;
    if (!(up > 0) || !(down > 0) || down > up || (of !== 'volts' && up >= 1)) bad('"levels" needs "up" and a smaller "down"');
  }
  for (const id of works.open ?? []) if (!pins.has(id)) bad(`pin "${id}" does not exist`);
  if (!works.drive?.length) bad('"drive" is missing');
  for (const d of works.drive ?? []) {
    if (!(d.supply > 0)) bad('"drive" needs the supply voltage');
    if (!d.high && !d.low) bad('"drive" needs "high" or "low"');
    for (const list of [d.high, d.low]) {
      if (!list) continue;
      if (!list.some(([, mA]) => mA > 0)) bad('"drive" needs a pair with a current');
      list.forEach(([volts, mA], i) => {
        const before = list[i - 1];
        if (!(volts > 0) || !(mA >= 0) || (before && (volts <= before[0] || mA <= before[1]))) bad('the pairs in "drive" have to rise');
      });
    }
  }
}

/** Jobs whose lists belong together: the first pin of one goes with the first pin of the others. */
const SIDE_BY_SIDE: Partial<Record<WorksName, string[]>> = {
  'flip-flops': ['data', 'clock', 'set', 'clear', 'out', 'inverse'],
  comparators: ['plus', 'minus', 'out'],
  amplifiers: ['plus', 'minus', 'out'],
  'pull-downs': ['in', 'out'],
  'half-bridges': ['in', 'on', 'out'],
  'h-bridges': ['in', 'out'],
};
