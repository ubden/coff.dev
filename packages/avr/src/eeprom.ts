import type { Chip } from './chip.ts';
import type { Flag, Part } from './part.ts';

/** Microseconds for the three ways to write: clear and write, only clear, only write. */
const TIMES = [3400, 1800, 1800, 3400];

/** The EEPROM: bytes that stay when the power is gone, each written in its own time. */
export class Eeprom implements Part {
  due = Infinity;
  at = Infinity;
  readonly bytes: Uint8Array;
  private readonly chip: Chip;
  private readonly flag: Flag;
  /** Cycle until which a write may begin. */
  private open = -1;
  private control = 0;
  private place = 0;

  constructor(chip: Chip) {
    this.chip = chip;
    this.bytes = chip.options.eeprom ?? new Uint8Array(chip.plan.eeprom).fill(255);
    this.flag = chip.source(chip.plan.names.includes('EE_RDY') ? 'EE_RDY' : 'EE_READY', false);
    chip.on('EECR', (v) => this.write(v), () => this.control | (this.busy ? 2 : 0) | (chip.cpu.cycles <= this.open ? 4 : 0));
    const [low, high] = [chip.at('EEARL'), chip.at('EEARH')];
    // The address stays as it is while a byte is being written.
    chip.cpu.writes[low] = (v) => void (this.busy || (this.place = (this.place & 0xff00) | v));
    chip.cpu.writes[high] = (v) => void (this.busy || (this.place = (this.place & 0xff) | (v << 8)));
    chip.cpu.reads[low] = () => this.place & 255;
    chip.cpu.reads[high] = () => this.place >> 8;
    chip.parts.push(this);
  }
  get busy(): boolean {
    return this.at < Infinity;
  }
  reset(): void {
    // What is being written goes on to its end.
    this.control = 0;
    this.open = -1;
  }

  private write(v: number): void {
    const { chip } = this;
    const { cpu } = chip;
    const was = this.control;
    this.control = (v & 8) | (this.busy ? was & 48 : v & 48);
    const free = cpu.cycles <= this.open;
    if (v & 4 && !(v & 2)) this.open = cpu.cycles + 4;
    const data = chip.at('EEDR');
    const place = this.place % this.bytes.length;
    if (v & 2 && free && !this.busy) {
      const how = (v >> 4) & 3;
      const fresh = how === 1 ? 255 : how === 2 ? this.bytes[place]! & cpu.data[data]! : cpu.data[data]!;
      if (fresh !== this.bytes[place]) {
        this.bytes[place] = fresh;
        chip.options.kept?.('eeprom');
      }
      this.open = -1;
      this.at = chip.now + TIMES[how]!;
      cpu.cycles += 2;
      chip.think();
    } else if (v & 1) {
      if (!this.busy) cpu.data[data] = this.bytes[place]!;
      cpu.cycles += 4;
    }
    this.flag.allow(!!(v & 8));
    this.flag.set(!this.busy);
  }
  act(): void {
    this.at = Infinity;
    this.flag.raise();
  }
}
