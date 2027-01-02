import { Chip, type ChipPlan } from '@coff/avr';
import type { Engine } from '../engine.ts';
import { eepromOf } from '../libraries/tools-eeprom.ts';
import { Lasting } from '../lasting.ts';
import type { World } from '../machine.ts';
import { Desk } from './desk.ts';

/** A program that the chip itself understands, and what people call its places. */
export interface Load {
  plan: ChipPlan;
  /** Times a second that the clock of the board ticks. */
  hertz: number;
  flash: Uint8Array;
  /** What the program wants to find in the EEPROM. */
  eeprom: Uint8Array | undefined;
  /** The word at which it begins: not 0 when the file holds nothing but a boot loader. */
  start: number;
  /** The line of the instruction at a word. */
  line(word: number): number;
  /** Words in front of which the chip stops for a line. */
  places(line: number): readonly number[];
}

/** What a program put into the EEPROM when it came onto the board, so that this is done once and not at every start. */
const brought = new Lasting<{ bytes: string }>();
const engines = new WeakMap<World, ChipEngine>();

/** What is in the RAM when the power comes on is chance, but on a real chip it is nearly the same every time. */
function noise(data: Uint8Array, from: number): void {
  let seed = 0x2f6e2b1;
  for (let i = from; i < data.length; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    data[i] = seed;
  }
}

/** Runs machine code on a chip, instruction by instruction, behind the same interface as the programs that are read as text. */
export class ChipEngine implements Engine {
  /** It is made when the program really begins. */
  chip: Chip | undefined;
  readonly load: Load;
  readonly over = false;
  halted = false;
  private readonly world: World;
  private readonly cause: 'power' | 'button';
  /** What the run before this one left in the chip, when only its reset button was pressed. */
  private readonly before: ChipEngine | undefined;
  private desk: Desk | undefined;
  private done = false;
  private stepping = false;
  private leaving = false;
  private marks: ReadonlySet<number> = new Set();

  constructor(load: Load, world: World) {
    this.load = load;
    this.world = world;
    const last = engines.get(world);
    // Pressing the button and letting it go both start the program. In between it does not run.
    const button = (world as { held?: boolean }).held === true || (last !== undefined && !last.chip && last.cause === 'button');
    this.cause = button && last?.load === load ? 'button' : 'power';
    this.before = this.cause === 'button' ? (last!.chip ? last : last!.before) : undefined;
    engines.set(world, this);
  }

  private make(): Chip {
    const { load, world, before } = this;
    const bytes = eepromOf(world);
    const { eeprom: wanted } = load;
    if (wanted) {
      const key = String(wanted);
      const had = brought.of(world, () => ({ bytes: '' }));
      if (had.bytes !== key) wanted.forEach((b, i) => i < bytes.length && (bytes[i] = b));
      had.bytes = key;
    }
    const eeprom = Uint8Array.from(bytes);
    const desk = (this.desk = new Desk(world, load.plan, () => chip));
    const chip: Chip = new Chip(load.plan, {
      hertz: load.hertz,
      outside: desk,
      eeprom,
      start: load.start,
      // A real chip waits for 65 ms, so that the chips around it have woken up when its program begins. These few are enough for that here.
      wait: 20,
      kept: (what) => {
        if (what === 'eeprom') eeprom.forEach((b, i) => (bytes[i] = b));
      },
    });
    const { cpu } = chip;
    const old = before?.chip?.cpu;
    cpu.load(old?.flash ?? load.flash);
    if (old) {
      cpu.data.set(old.data.subarray(0, 32));
      cpu.data.set(old.data.subarray(load.plan.ram[0]), load.plan.ram[0]);
      chip.reset('button');
    } else {
      noise(cpu.data.subarray(0, 32), 0);
      noise(cpu.data, load.plan.ram[0]);
    }
    this.chip = chip;
    this.mark();
    return chip;
  }

  get time(): number {
    return this.chip?.now ?? 0;
  }
  get line(): number {
    return this.load.line(this.chip?.cpu.pc ?? this.load.start);
  }
  spot(): { line: number; col: number; length: number } {
    return { line: this.line, col: 1, length: 1 };
  }
  get stops(): ReadonlySet<number> {
    return this.marks;
  }
  set stops(lines: ReadonlySet<number>) {
    this.marks = lines;
    this.mark();
  }
  private mark(): void {
    this.chip?.cpu.stopAt([...this.marks].flatMap((l) => this.load.places(l)));
  }

  run(until: number, work = Infinity): void {
    if (this.halted || this.done) return;
    const chip = this.chip ?? this.make();
    if (until <= chip.now) return;
    if (this.stepping) this.step(chip, until, work);
    else {
      // It was sent on from here, so a stop at this place does not count now.
      if (this.leaving) chip.step();
      this.leaving = false;
      chip.run(until, work);
      this.halted = chip.cpu.trapped;
    }
    this.desk!.tend();
  }
  /** Exactly one instruction. Asleep the chip does none, so it first has to wake up. */
  private step(chip: Chip, until: number, work: number): void {
    while (chip.nap) {
      if (chip.micros(chip.cpu.event) >= until) {
        chip.run(until, work);
        return;
      }
      chip.step();
    }
    chip.step();
    this.halted = true;
  }
  goOn(step = false): void {
    this.leaving = this.halted;
    this.halted = false;
    this.stepping = step;
  }
  rest(): void {
    this.done = true;
  }
}
