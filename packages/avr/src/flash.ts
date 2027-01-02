import type { Chip } from './chip.ts';
import type { Flag, Part } from './part.ts';

/** Microseconds for clearing or writing a page. */
const PAGE = 4000;

/** How a program changes its own memory, as boot loaders do: SPMCSR and the instruction spm. */
export class Flash implements Part {
  due = Infinity;
  at = Infinity;
  private readonly chip: Chip;
  private readonly flag: Flag | undefined;
  /** The page that is being filled. */
  private readonly buffer: Uint8Array;
  private control = 0;
  /** Cycle until which spm may follow. */
  private open = -1;

  constructor(chip: Chip) {
    this.chip = chip;
    this.buffer = new Uint8Array(chip.plan.page).fill(255);
    this.flag = chip.plan.names.includes('SPM_READY') ? chip.source('SPM_READY', false) : undefined;
    chip.on('SPMCSR', (v) => this.write(v), () => this.control);
    chip.cpu.onStore = (at) => this.store(at);
    chip.parts.push(this);
  }
  reset(): void {
    this.control = 0;
    this.open = -1;
    this.at = Infinity;
    this.buffer.fill(255);
  }

  private write(v: number): void {
    if (this.at < Infinity) return;
    const { cpu } = this.chip;
    this.control = (this.control & 64) | (v & 0xbf);
    this.flag?.allow(!!(v & 128));
    this.flag?.set(!(v & 1));
    if (!(v & 1)) return;
    this.open = cpu.cycles + 4;
    // Reading the fuses and the lock bits, or what the maker wrote into the chip.
    if (v & 8 || (v & 32 && !(v & 16))) {
      cpu.special = (z) => {
        cpu.special = undefined;
        if (cpu.cycles > this.open) return undefined;
        this.control &= ~0x29;
        const { fuses, signature } = this.chip.plan;
        if (v & 32) return z === 1 ? 0x9f : (signature[(z >> 1) as 0 | 1 | 2] ?? 255);
        return fuses[([0, 3, 2, 1] as const)[z & 3]!];
      };
    }
  }

  private store(at: number): void {
    const { chip, control } = this;
    const { cpu, plan } = chip;
    const late = cpu.cycles - 1 > this.open;
    this.open = -1;
    cpu.special = undefined;
    if (late || !(control & 1)) return;
    if (plan.bootMost && at * 2 < plan.words * 2 - plan.bootMost) {
      chip.outside.note('spm place', 'Program kendi belleğini değiştirmek istedi (spm). Bu yalnız belleğin sonundaki açılış bölümünden (boot section) çalışır, bu yüzden hiçbir şey olmadı.', 'The program wanted to change its own memory (spm). This only works from the boot section at the end of the memory, so nothing happened.');
      this.control &= ~0x1f;
      return;
    }
    const { data } = cpu;
    const z = data[30]! | (data[31]! << 8) | (plan.wide ? (data[0x5b]! & 3) << 16 : 0);
    const first = (z - (z % plan.page)) % (2 * plan.words);
    if (control & 8) this.control &= ~9;
    else if (control & 4 || control & 2) {
      // What is written can only turn ones into zeros. Clearing makes them all ones again.
      for (let i = 0; i < plan.page; i++) cpu.flash[first + i] = control & 2 ? 255 : cpu.flash[first + i]! & this.buffer[i]!;
      cpu.read(first >> 1, (first + plan.page) >> 1);
      chip.options.kept?.('flash');
      if (!(control & 2)) this.buffer.fill(255);
      if (!plan.boot || first >= plan.words * 2 - plan.bootMost) {
        // The program cannot be read meanwhile, so it stands still.
        cpu.cycles += Math.round((PAGE * chip.hertz) / 1e6);
        this.control &= ~7;
      } else {
        this.control |= 64;
        this.at = chip.now + PAGE;
        chip.think();
      }
    } else if (control & 16) {
      this.control &= ~0x51;
      this.buffer.fill(255);
    } else {
      const i = z % plan.page & ~1;
      this.buffer[i] = data[0]!;
      this.buffer[i + 1] = data[1]!;
      this.control &= ~1;
    }
    this.flag?.set(!(this.control & 1));
  }
  act(): void {
    this.at = Infinity;
    this.control &= ~7;
    this.flag?.raise();
  }
}
