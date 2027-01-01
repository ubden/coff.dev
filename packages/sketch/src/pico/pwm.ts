import { pulse, takes } from '../core.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { FUNCTION, only, pico, type Bell, type Pico } from './chip.ts';

/** hardware/pwm.h of the Pico SDK. How the counters work: 4.5 of the data sheet of the RP2040, 12.5 of that of the RP2350. */

/** `csr`, `div` and `top` of a `pwm_config`. */
type Config = [csr: number, div: number, top: number];
const EN = 1;
const PHASE = 2;
const INV_A = 4;
const INV_B = 8;
const MODE = 4; // lowest bit of the two for the clock mode

class Slice {
  csr = 0;
  /** Sixteenths. */
  div = 16;
  top = 0xffff;
  readonly level = [0, 0];
  /** What the counter stood at, and when that was. */
  count = 0;
  since = 0;
  bell: Bell | undefined;
}

class Pwm {
  readonly p: Pico;
  readonly slices: Slice[];
  /** One bit for each slice, for each of the interrupts: whether it asks, and whether anybody listens. */
  asks = 0;
  readonly hears = [0, 0];

  constructor(p: Pico) {
    this.p = p;
    this.slices = Array.from({ length: p.version ? 12 : 8 }, () => new Slice());
    p.pwm = (n) => this.show(n);
    p.clocked = () => this.slices.forEach((_, i) => this.renew(i));
    for (const i of p.version ? [0, 1] : [0]) p.line(p.irq.PWM + i).wants = () => (this.asks & this.hears[i]!) !== 0;
  }

  /** Microseconds of one step of the counter, and of one round. */
  private step = (s: Slice): number => ((s.div / 16) * 1e6) / this.p.hertz;
  private round = (s: Slice): number => this.step(s) * (s.top + 1) * (s.csr & PHASE ? 2 : 1);

  /** The counter as it stands now. */
  counter(s: Slice): number {
    if (!(s.csr & EN)) return s.count;
    const steps = s.count + (this.p.m.time - s.since) / this.step(s);
    const n = s.top + 1;
    if (!(s.csr & PHASE)) return Math.floor(steps % n);
    const at = Math.floor(steps % (2 * n));
    return at < n ? at : 2 * n - 1 - at;
  }
  /** Changes a slice. The counter goes on from where it is. */
  change(i: number, set: (s: Slice) => void): void {
    const s = this.slices[i]!;
    const now = this.counter(s);
    s.count = now;
    s.since = this.p.m.time;
    set(s);
    this.renew(i);
  }
  /** Tells the pins, and winds the clock for the interrupt. */
  renew(i: number): void {
    const { p } = this;
    const s = this.slices[i]!;
    for (const n of p.m.world.chip.pins.keys()) if (sliceOf(p, n) === i && p.leg(n).func === FUNCTION.PWM) this.show(n);
    p.silence(s.bell);
    s.bell = undefined;
    if (s.csr & EN && ((this.hears[0]! | this.hears[1]!) >> i) & 1) {
      const round = this.round(s);
      const wrap = (at: number): void => {
        s.bell = p.ring(at, () => {
          this.asks |= 1 << i;
          p.stir();
          wrap(at + round);
        });
      };
      wrap(s.since + round - s.count * this.step(s));
    }
  }
  show(n: number): void {
    const { m } = this.p;
    const s = this.slices[sliceOf(this.p, n)]!;
    const b = n & 1;
    const turned = (s.csr & (b ? INV_B : INV_A)) !== 0;
    const level = s.level[b]!;
    // A counter that stands still leaves the pin as it is.
    const high = s.csr & EN ? Math.min(1, level / (s.top + 1)) : Number(s.count < level);
    pulse(m, n, turned ? 1 - high : high, 1e6 / this.round(s));
  }
}
const all = new WeakMap<Pico, Pwm>();
const pwm = (m: Machine): Pwm => {
  const p = pico(m);
  let w = all.get(p);
  if (!w) all.set(p, (w = new Pwm(p)));
  return w;
};
const sliceOf = (p: Pico, n: number): number => (n < 32 || !p.version ? (n >> 1) & 7 : 8 + ((n >> 1) & 3));

const checked = (m: Machine, i: number): number => {
  takes(m, 1, 0.05);
  const { slices } = pwm(m);
  return i < slices.length ? i : m.stop(`${i} numaralı PWM dilimi yok, en büyüğü ${slices.length - 1}. Bir pinin dilimini pwm_gpio_to_slice_num(pin) verir.`, `There is no PWM slice ${i}, the highest number is ${slices.length - 1}. pwm_gpio_to_slice_num(pin) gives the slice of a pin.`);
};
const change = (set: (s: Slice, ...values: number[]) => void) => (m: Machine, i: number, ...values: number[]): void => pwm(m).change(checked(m, i), (s) => set(s, ...values));
const bit = (v: number, b: number, on: number): number => (on ? v | b : v & ~b);

/** Sixteenths of a divider, rounded to the nearest one as the SDK does it. */
function parts(m: Machine, div: number): number {
  if (!(div >= 1 && div < 256)) m.world.note('pwm div', `PWM'in saati en az 1'e, en çok 255'e bölünebilir, ${Math.round(div * 100) / 100} olmaz. Daha yavaş bir işaret için sarma sayısını (wrap) büyüt.`, `The clock of the PWM can be divided by 1 to 255, not by ${Math.round(div * 100) / 100}. For a slower signal make the wrap value larger.`);
  return Math.max(16, Math.min(4095, Math.floor(div * 16 + 0.5)));
}
const mode = (m: Machine, v: number): void => {
  if (v) m.world.note('pwm mode', 'PWM sayacıyla bir pindeki darbeleri saymak burada henüz yok, sayaç hep saatle ilerler. Darbeleri attachInterrupt ya da bir PIO programı ile say.', 'Counting the pulses on a pin with the PWM counter is not here yet, the counter always runs with the clock. Count them with attachInterrupt or with a PIO program.');
};
const config = (set: (m: Machine, c: Config, ...values: number[]) => void) => (m: Machine, c: Ref, ...values: number[]): void => {
  takes(m, 1, 0.02);
  set(m, c.at[c.i] as Config, ...values);
};

const hear = (index: number) => (m: Machine, mask: number, on: number): void => {
  const w = pwm(m);
  if (index && !w.p.version) return m.world.note('pwm irq1', 'Pico\'da PWM\'in tek bir kesmesi vardır, ikincisi yalnız Pico 2\'de bulunur.', 'The Pico has one interrupt for its PWM, only the Pico 2 has a second one.');
  w.hears[index] = on ? w.hears[index]! | mask : w.hears[index]! & ~mask;
  w.slices.forEach((_, i) => (mask >> i) & 1 && w.renew(i));
  w.p.stir();
};
const one = (index: number) => (m: Machine, i: number, on: number): void => hear(index)(m, 1 << checked(m, i), on);
const force = (m: Machine, i: number): void => {
  pwm(m).asks |= 1 << checked(m, i);
  pico(m).stir();
};

export const HARDWARE_PWM: Library = {
  ...only('hardware/pwm.h'),
  needs: ['hardware/gpio.h', 'hardware/irq.h'],
  functions: {
    'uint pwm_gpio_to_slice_num(uint gpio)': (m: Machine, n: number) => sliceOf(pico(m), n),
    'uint pwm_gpio_to_channel(uint gpio)': (_m: Machine, n: number) => n & 1,
    'pwm_config pwm_get_default_config()': () => [0, 16, 0xffff],
    'void pwm_config_set_phase_correct(pwm_config* c, bool on)': config((_m, c, on) => (c[0] = bit(c[0], PHASE, on!))),
    'void pwm_config_set_clkdiv(pwm_config* c, float div)': config((m, c, div) => (c[1] = parts(m, div!))),
    'void pwm_config_set_clkdiv_int(pwm_config* c, uint32_t div)': config((m, c, div) => (c[1] = parts(m, div!))),
    'void pwm_config_set_clkdiv_int_frac(pwm_config* c, uint8_t whole, uint8_t part)': config((_m, c, whole, part) => (c[1] = whole! * 16 + part!)),
    'void pwm_config_set_clkdiv_int_frac4(pwm_config* c, uint32_t whole, uint8_t part)': config((_m, c, whole, part) => (c[1] = whole! * 16 + part!)),
    'void pwm_config_set_clkdiv_mode(pwm_config* c, int mode)': config((m, c, v) => (mode(m, v!), (c[0] = (c[0] & ~(3 << MODE)) | (v! << MODE)))),
    'void pwm_config_set_output_polarity(pwm_config* c, bool a, bool b)': config((_m, c, a, b) => (c[0] = bit(bit(c[0], INV_A, a!), INV_B, b!))),
    'void pwm_config_set_wrap(pwm_config* c, uint16_t wrap)': config((_m, c, wrap) => (c[2] = wrap!)),
    'void pwm_init(uint slice, pwm_config* c, bool start)': (m: Machine, i: number, c: Ref, start: number) => {
      const [csr, div, top] = c.at[c.i] as Config;
      pwm(m).change(checked(m, i), (s) => {
        Object.assign(s, { csr: bit(csr, EN, start), div: div || 16, top, count: 0 });
        s.level.fill(0);
      });
    },
    'void pwm_set_wrap(uint slice, uint16_t wrap)': change((s, wrap) => (s.top = wrap!)),
    'void pwm_set_chan_level(uint slice, uint channel, uint16_t level)': change((s, channel, level) => (s.level[channel! & 1] = level!)),
    'void pwm_set_both_levels(uint slice, uint16_t a, uint16_t b)': change((s, a, b) => ([s.level[0], s.level[1]] = [a!, b!])),
    'void pwm_set_gpio_level(uint gpio, uint16_t level)': (m: Machine, n: number, level: number) => {
      const p = pico(m);
      if (p.leg(n).func !== FUNCTION.PWM) m.world.note(`pwm func ${n}`, `${n} numaralı pin PWM'i dinlemiyor. Önce gpio_set_function(${n}, GPIO_FUNC_PWM); yaz.`, `Pin ${n} does not listen to the PWM. Write gpio_set_function(${n}, GPIO_FUNC_PWM); first.`);
      pwm(m).change(checked(m, sliceOf(p, n)), (s) => (s.level[n & 1] = level));
    },
    'uint16_t pwm_get_counter(uint slice)': (m: Machine, i: number) => pwm(m).counter(pwm(m).slices[checked(m, i)]!),
    'void pwm_set_counter(uint slice, uint16_t count)': change((s, count) => (s.count = count!)),
    'void pwm_set_clkdiv(uint slice, float div)': (m: Machine, i: number, div: number) => pwm(m).change(checked(m, i), (s) => (s.div = parts(m, div))),
    'void pwm_set_clkdiv_int_frac(uint slice, uint8_t whole, uint8_t part)': change((s, whole, part) => (s.div = whole! * 16 + part! || 16)),
    'void pwm_set_clkdiv_int_frac4(uint slice, uint8_t whole, uint8_t part)': change((s, whole, part) => (s.div = whole! * 16 + part! || 16)),
    'void pwm_set_clkdiv_mode(uint slice, int mode)': (m: Machine, _i: number, v: number) => mode(m, v),
    'void pwm_set_output_polarity(uint slice, bool a, bool b)': change((s, a, b) => (s.csr = bit(bit(s.csr, INV_A, a!), INV_B, b!))),
    'void pwm_set_phase_correct(uint slice, bool on)': change((s, on) => (s.csr = bit(s.csr, PHASE, on!))),
    'void pwm_set_enabled(uint slice, bool on)': change((s, on) => (s.csr = bit(s.csr, EN, on!))),
    'void pwm_set_mask_enabled(uint32_t mask)': (m: Machine, mask: number) => pwm(m).slices.forEach((_, i) => pwm(m).change(i, (s) => (s.csr = bit(s.csr, EN, (mask >> i) & 1)))),
    'void pwm_set_irq_enabled(uint slice, bool on)': one(0),
    'void pwm_set_irq0_enabled(uint slice, bool on)': one(0),
    'void pwm_set_irq1_enabled(uint slice, bool on)': one(1),
    'void pwm_set_irq_mask_enabled(uint32_t mask, bool on)': hear(0),
    'void pwm_clear_irq(uint slice)': (m: Machine, i: number) => void (pwm(m).asks &= ~(1 << checked(m, i))),
    'uint32_t pwm_get_irq_status_mask()': (m: Machine) => pwm(m).asks & pwm(m).hears[0]!,
    'uint32_t pwm_get_irq0_status_mask()': (m: Machine) => pwm(m).asks & pwm(m).hears[0]!,
    'uint32_t pwm_get_irq1_status_mask()': (m: Machine) => pwm(m).asks & pwm(m).hears[1]!,
    'void pwm_force_irq(uint slice)': force,
    'void pwm_force_irq0(uint slice)': force,
  },
  constants: { PWM_CHAN_A: 0, PWM_CHAN_B: 1, PWM_DIV_FREE_RUNNING: 0, PWM_DIV_B_HIGH: 1, PWM_DIV_B_RISING: 2, PWM_DIV_B_FALLING: 3 },
  code: 'struct pwm_config { uint32_t csr; uint32_t div; uint32_t top; };',
};
