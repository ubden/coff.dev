import { memory } from '../core.ts';
import { usualSpeed } from '../esp.ts';
import { background } from '../libraries/tools-help.ts';
import type { FnRef, Machine } from '../machine.ts';
import { Pio, type Pull } from '../pio/pio.ts';

/** What the functions of the Pico SDK share: the clock of the chip, what its pins listen to, its interrupts and its timers. */

/** What a pin listens to: 1.4.3 of the data sheet of the RP2040, 9.4 of that of the RP2350. The third PIO of the RP2350 is number 8. */
export const FUNCTION = { XIP: 0, SPI: 1, UART: 2, I2C: 3, PWM: 4, SIO: 5, PIO: 6, NULL: 31 } as const;

/** Numbers of the interrupts: 2.3.2 of the data sheet of the RP2040, 3.2 of that of the RP2350. */
export const IRQS = [
  { TIMER: 0, PWM: 4, PIO: 7, IO: 13, count: 32, user: 26 },
  { TIMER: 0, PWM: 8, PIO: 15, IO: 21, count: 52, user: 46 },
] as const;

/** Something that will happen. */
export interface Bell {
  /** Microsecond of the program. */
  at: number;
  go: () => void;
}

/** One of the interrupts of the chip. */
export interface Line {
  handlers: FnRef[];
  on: boolean;
  priority: number;
  /** The program has asked for it itself. */
  forced: boolean;
  /** Whether something in the chip wants it now. It stays like that until the program has cleared it. */
  wants?: () => boolean;
  /** What the SDK itself does when the program has given no function of its own. It may give one that has to run. */
  inner?: () => FnRef | undefined;
  /** How often its function was called in a row. */
  row: number;
}
/** After so many calls without a break the cause was surely forgotten. */
const FORGOTTEN = 300;

/** A pin as the SDK sees it. */
interface Leg {
  func: number;
  /** An output, for the program itself. */
  out: boolean;
  pull: Pull;
}

export class Pico {
  readonly m: Machine;
  /** 1 on an RP2350. */
  readonly version: 0 | 1;
  readonly irq: (typeof IRQS)[number];
  /** Steps of the chip in a second. The Arduino core lets an RP2040 run at 200 MHz (boards.txt), the RP2350 at 150 MHz. */
  hertz: number;
  readonly pio: Pio;
  /** Which state machines of each PIO belong to somebody, as bits. */
  readonly claimed = [0, 0, 0];
  private readonly legs = new Map<number, Leg>();
  private readonly lines = new Map<number, Line>();
  private readonly bells: Bell[] = [];
  private looking = false;
  /** Tells the PWM that a pin listens to it now. */
  pwm: ((n: number) => void) | undefined;
  /** Called when the clock has changed. */
  clocked: (() => void) | undefined;

  constructor(m: Machine) {
    this.m = m;
    this.version = m.world.chip.model.startsWith('rp2350') ? 1 : 0;
    this.irq = IRQS[this.version];
    this.hertz = (m.world.chip.set?.mhz ?? usualSpeed(m.world.chip)) * 1e6;
    const { mode } = memory(m);
    this.pio = new Pio(m.world, () => this.hertz, { has: (n) => mode.has(n), pull: (n) => this.leg(n).pull, free: (n) => mode.delete(n) });
    m.source = () => this.wanted();
  }

  // ---- pins

  leg(n: number): Leg {
    let leg = this.legs.get(n);
    // After the start every pin has a resistor to ground and listens to nobody.
    if (!leg) this.legs.set(n, (leg = { func: FUNCTION.NULL, out: false, pull: 'down' }));
    const way = memory(this.m).mode.get(n);
    // pinMode may have had the pin in the meantime.
    if (way && leg.func !== FUNCTION.PWM) {
      leg.func = FUNCTION.SIO;
      leg.out = way === 'out' || way === 'drain';
      if (!leg.out) leg.pull = way === 'up' ? 'up' : way === 'down' ? 'down' : undefined;
    }
    return leg;
  }
  /** Changes a pin and tells the circuit. */
  set(n: number, change: Partial<Leg>): void {
    const { m, pio } = this;
    if (!m.world.chip.pins.has(n)) return m.world.note(`pin ${n}`, `Bu kartta ${n} numaralı pin yok ya da dışarı çıkmıyor.`, `This board has no pin ${n}, or it does not lead outside.`);
    const leg = Object.assign(this.leg(n), change);
    const { mode, high } = memory(m);
    const block = leg.func - FUNCTION.PIO;
    if (block >= 0 && block < pio.blocks.length) {
      if (change.func !== undefined) {
        mode.delete(n);
        pio.lend(block, n, m.time);
      }
      return pio.pull(n, leg.pull, m.time);
    }
    if (leg.func === FUNCTION.PWM) return this.pwm?.(n);
    mode.set(n, leg.func === FUNCTION.SIO && leg.out ? 'out' : (leg.pull ?? 'in'));
    m.world.drive(n, mode.get(n) === 'out' ? (high.get(n) ? 'high' : 'low') : leg.pull);
    if (leg.func !== FUNCTION.SIO) mode.delete(n);
  }

  // ---- things that happen later

  /** Has something happen at a moment. */
  ring(at: number, go: () => void): Bell {
    const bell = { at, go };
    this.bells.push(bell);
    this.wind();
    return bell;
  }
  silence(bell: Bell | undefined): void {
    const i = bell ? this.bells.indexOf(bell) : -1;
    if (i >= 0) this.bells.splice(i, 1);
    this.wind();
  }
  private wind(): void {
    const { m } = this;
    m.alarm = this.bells.reduce((min, b) => Math.min(min, b.at), Infinity);
    m.bell = () => {
      for (const b of this.bells.filter((x) => x.at <= m.time)) {
        this.bells.splice(this.bells.indexOf(b), 1);
        b.go();
      }
      this.wind();
    };
  }

  // ---- interrupts

  line(number: number): Line {
    let line = this.lines.get(number);
    if (!line) this.lines.set(number, (line = { handlers: [], on: false, priority: 0x80, forced: false, row: 0 }));
    return line;
  }
  /** Something may want an interrupt now. */
  stir = (): void => {
    this.m.waits = true;
  };
  /** From now on what works next to the program is never far behind it, because it may interrupt it. */
  follow(): void {
    if (this.looking) return;
    this.looking = true;
    background(this.m, () => this.m.world.sync(this.m.time));
  }

  /** The function that has to run now, if any. The interrupt with the lowest number goes first. */
  private wanted(): FnRef | undefined {
    const { world } = this.m;
    for (const [number, line] of [...this.lines].sort(([a, x], [b, y]) => x.priority - y.priority || a - b)) {
      if (!line.forced && !line.wants?.()) {
        line.row = 0;
        continue;
      }
      if (!line.on) continue;
      line.forced = false;
      const [first, ...others] = line.handlers;
      if (!first) {
        if (line.inner) {
          const fn = line.inner();
          if (fn || this.m.asks) return fn;
          continue;
        }
        world.note(`irq ${number}`, `${number} numaralı kesme geldi ama onun için fonksiyon verilmemiş. Gerçek kart burada donar. irq_set_exclusive_handler(${number}, fonksiyon); yaz.`, `Interrupt ${number} came, but there is no function for it. A real board hangs here. Write irq_set_exclusive_handler(${number}, function);`);
        line.on = false;
        continue;
      }
      if (++line.row === FORGOTTEN) world.note(`irq row ${number}`, `${number} numaralı kesmenin fonksiyonu durmadan yeniden çağrılıyor, çünkü kesmenin nedeni silinmiyor. Onu fonksiyonun içinde sil, örneğin pio_interrupt_clear(pio0, 0); ya da pwm_clear_irq(dilim); ile.`, `The function of interrupt ${number} is called again and again, because its cause is never cleared. Clear it inside of the function, for example with pio_interrupt_clear(pio0, 0); or pwm_clear_irq(slice);`);
      for (const f of others) this.m.call(f);
      return first;
    }
    return undefined;
  }
}

const picos = new WeakMap<Machine, Pico>();
/** The chip that a program runs on. */
export function pico(m: Machine): Pico {
  let p = picos.get(m);
  if (!p) picos.set(m, (p = new Pico(m)));
  return p;
}

/** Waits for something that works next to the program. It looks again whenever that has done something. */
export function until(m: Machine, test: () => unknown): number {
  const now = test();
  if (now !== undefined) return now as number;
  m.wait = {
    until: Infinity,
    test,
    get each() {
      return Math.max(1, (m.world.beside?.next ?? Infinity) - m.time);
    },
  };
  return 0;
}

/** Why a board without such a chip cannot use these headers. */
export const only = (header: string) => ({
  lacks: (macros: Record<string, string>) => (macros['ARDUINO_ARCH_RP2040'] ? undefined : { tr: `"${header}" yalnız Raspberry Pi Pico gibi RP2040 ya da RP2350 taşıyan kartlarda çalışır.`, en: `"${header}" only works on boards with an RP2040 or RP2350, such as the Raspberry Pi Pico.` }),
  instead: { avr: '', esp32: '', esp8266: '', other: '' },
});
