import { memory, takes } from '../core.ts';
import { background } from '../libraries/tools-help.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, type Machine } from '../machine.ts';
import { FUNCTION, only, pico, type Pico } from './chip.ts';

/** hardware/gpio.h and hardware/irq.h of the Pico SDK. */

const LOW = 1;
const HIGH = 2;
const FALL = 4;
const RISE = 8;

// ---- levels and directions

/** The pins in a mask. Only the ones of this board count. */
const pinsIn = (m: Machine, mask: number, from = 0): number[] => [...m.world.chip.pins.keys()].filter((n) => n >= from && n < from + 32 && (mask >>> (n - from)) & 1);

export function put(m: Machine, n: number, v: number): void {
  const p = pico(m);
  memory(m).high.set(n, v ? 1 : 0);
  const leg = p.leg(n);
  if (leg.out && leg.func === FUNCTION.SIO) p.set(n, {});
}
const one = (m: Machine, n: number, v: number): void => {
  // One write to a register, 8 steps with the call.
  takes(m, 1, 0.05);
  const leg = pico(m).leg(n);
  if (!m.world.chip.pins.has(n)) return pico(m).set(n, {});
  if (leg.func !== FUNCTION.SIO) m.world.note(`gpio func ${n}`, `${n} numaralı pin henüz gpio_put'u dinlemiyor. Önce gpio_init(${n}); yaz, sonra gpio_set_dir(${n}, GPIO_OUT);`, `Pin ${n} does not listen to gpio_put yet. Write gpio_init(${n}); first, then gpio_set_dir(${n}, GPIO_OUT);`);
  else if (!leg.out && v) m.world.note(`gpio dir ${n}`, `${n} numaralı pin çıkış değil, gpio_put bu yüzden bir şey değiştirmez. Önce gpio_set_dir(${n}, GPIO_OUT); yaz.`, `Pin ${n} is no output, so gpio_put changes nothing. Write gpio_set_dir(${n}, GPIO_OUT); first.`);
  put(m, n, v);
};
const get = (m: Machine, n: number): number => {
  takes(m, 1, 0.05);
  if (!m.world.chip.pins.has(n)) return (pico(m).set(n, {}), 0);
  return m.world.level(n);
};
const several = (m: Machine, mask: number, value: (n: number) => number, from = 0): void => {
  takes(m, 1, 0.02);
  for (const n of pinsIn(m, mask, from)) put(m, n, value(n));
};
/** What the program has written to a pin, whether or not it is an output. */
const latch = (m: Machine, n: number): number => memory(m).high.get(n) ?? 0;
const turn = (m: Machine, n: number, out: boolean): void => {
  takes(m, 1, 0.05);
  const p = pico(m);
  const leg = p.leg(n);
  // The program has the pin only after gpio_init, but the direction is kept for then.
  if (leg.func === FUNCTION.SIO || !m.world.chip.pins.has(n)) p.set(n, { out });
  else leg.out = out;
};
const turnAll = (m: Machine, mask: number, out: (n: number) => boolean): void => pinsIn(m, mask).forEach((n) => turn(m, n, out(n)));

function init(m: Machine, n: number): void {
  takes(m, 1, 0.1);
  memory(m).high.set(n, 0);
  pico(m).set(n, { func: FUNCTION.SIO, out: false });
}
const OTHER: Record<number, [tr: string, en: string]> = {
  [FUNCTION.SPI]: ['SPI için SPI.setSCK(pin), SPI.setTX(pin), SPI.setRX(pin) ve SPI.begin() kullan.', 'Use SPI.setSCK(pin), SPI.setTX(pin), SPI.setRX(pin) and SPI.begin() for SPI.'],
  [FUNCTION.UART]: ['Seri hat için Serial1.setTX(pin), Serial1.setRX(pin) ve Serial1.begin(9600) kullan.', 'Use Serial1.setTX(pin), Serial1.setRX(pin) and Serial1.begin(9600) for a serial line.'],
  [FUNCTION.I2C]: ['I2C için Wire.setSDA(pin), Wire.setSCL(pin) ve Wire.begin() kullan.', 'Use Wire.setSDA(pin), Wire.setSCL(pin) and Wire.begin() for I2C.'],
};
function route(m: Machine, n: number, func: number): void {
  takes(m, 1, 0.05);
  const p = pico(m);
  if (func === FUNCTION.SIO || func === FUNCTION.PWM || func === FUNCTION.NULL || (func >= FUNCTION.PIO && func < FUNCTION.PIO + p.pio.blocks.length)) return p.set(n, { func });
  const [tr, en] = OTHER[func] ?? ['Bu görev burada henüz yok.', 'This job is not here yet.'];
  m.world.note(`gpio job ${n}`, `gpio_set_function ile ${n} numaralı pine verilen görev burada çalışmaz. ${tr}`, `The job that gpio_set_function gives to pin ${n} does not work here. ${en}`);
}
const pulls = (m: Machine, n: number, up: number, down: number): void => {
  takes(m, 1, 0.05);
  // Both together hold the last level, which almost nobody uses.
  if (up && down) m.world.note(`pulls ${n}`, `${n} numaralı pinde iki direnç birden açıldı. Gerçek kartta pin son değerini korur, burada yalnız yukarı çeken direnç açılır.`, `Both resistors of pin ${n} are on. On a real board the pin then keeps its last level; here only the one to 3.3 V is on.`);
  pico(m).set(n, { pull: up ? 'up' : down ? 'down' : undefined });
};
const nothing = (what: string, tr: string, en: string) => (m: Machine): void => m.world.note(what, tr, en);
const strength = nothing('gpio strength', 'Pinin akım gücü ve hızı burada hesaba katılmaz: bir pin her zaman yaklaşık 4 mA ayarındaki gibi davranır.', 'The strength and the speed of a pin are not worked out here: a pin always behaves as with the setting for 4 mA.');
const override = nothing('gpio override', 'gpio_set_outover ve benzerleri burada henüz yok. Çıkışı programda ters çevir: gpio_put(pin, !deger);', 'gpio_set_outover and its relatives are not here yet. Turn the output around in the program: gpio_put(pin, !value);');

// ---- interrupts of pins

/** What a pin can interrupt the program with. */
interface Watch {
  mask: number;
  /** Edges that came and were not cleared yet. */
  edges: number;
  last: 0 | 1;
}
class Bank {
  readonly pins = new Map<number, Watch>();
  callback: FnRef | undefined;
  readonly raw: { mask: number; fn: FnRef }[] = [];
  private readonly p: Pico;
  constructor(p: Pico) {
    this.p = p;
    background(p.m, () => this.look());
    const line = p.line(p.irq.IO);
    line.wants = () => [...this.pins.keys()].some((n) => this.now(n) !== 0);
    line.inner = () => {
      for (const { mask, fn } of this.raw) if ([...this.pins.keys()].some((n) => (mask >>> n) & 1 && this.now(n))) return fn;
      for (const [n, w] of this.pins) {
        const events = this.now(n);
        if (!events || this.raw.some(({ mask }) => (mask >>> n) & 1)) continue;
        w.edges = 0;
        if (this.callback) p.m.call(this.callback, n, events);
      }
      return undefined;
    };
  }
  watch(n: number): Watch {
    let w = this.pins.get(n);
    if (!w) this.pins.set(n, (w = { mask: 0, edges: 0, last: this.p.m.world.level(n) }));
    return w;
  }
  /** What the pin wants to tell now. */
  now(n: number): number {
    const w = this.pins.get(n);
    return w ? (w.edges | (w.last ? HIGH : LOW)) & w.mask : 0;
  }
  private look(): void {
    const { m } = this.p;
    for (const [n, w] of this.pins) {
      const level = m.world.level(n);
      if (level !== w.last) w.edges |= level ? RISE : FALL;
      w.last = level;
      if (this.now(n)) m.waits = true;
    }
  }
}
const banks = new WeakMap<Pico, Bank>();
const bank = (m: Machine): Bank => {
  const p = pico(m);
  let b = banks.get(p);
  if (!b) banks.set(p, (b = new Bank(p)));
  return b;
};
function listen(m: Machine, n: number, events: number, on: number): void {
  takes(m, 1, 0.2);
  if (!m.world.chip.pins.has(n)) return pico(m).set(n, {});
  const w = bank(m).watch(n);
  // What came before is forgotten.
  w.edges = 0;
  w.last = m.world.level(n);
  w.mask = on ? w.mask | events : w.mask & ~events;
  pico(m).stir();
}
const functionOf = (m: Machine, fn: unknown): FnRef => (fn instanceof FnRef ? fn : m.stop('Kesme için fonksiyon verilmemiş (NULL). Adını parantezsiz yaz.', 'The function for the interrupt is missing (NULL). Write its name without brackets.'));

const raw = (m: Machine, mask: number, fn: unknown): void => {
  bank(m).raw.push({ mask: mask >>> 0, fn: functionOf(m, fn) });
};
const unraw = (m: Machine, mask: number, fn: FnRef): void => {
  const { raw: all } = bank(m);
  const i = all.findIndex((r) => r.mask === mask >>> 0 && r.fn.fn === fn.fn);
  if (i >= 0) all.splice(i, 1);
};

export const HARDWARE_GPIO: Library = {
  ...only('hardware/gpio.h'),
  needs: ['hardware/irq.h'],
  functions: {
    'void gpio_init(uint gpio)': init,
    'void gpio_deinit(uint gpio)': (m: Machine, n: number) => pico(m).set(n, { func: FUNCTION.NULL }),
    'void gpio_init_mask(uint32_t mask)': (m: Machine, mask: number) => pinsIn(m, mask).forEach((n) => init(m, n)),
    'void gpio_set_function(uint gpio, int fn)': route,
    'void gpio_set_function_masked(uint32_t mask, int fn)': (m: Machine, mask: number, fn: number) => pinsIn(m, mask).forEach((n) => route(m, n, fn)),
    'int gpio_get_function(uint gpio)': (m: Machine, n: number) => pico(m).leg(n).func,
    'void gpio_set_dir(uint gpio, bool out)': (m: Machine, n: number, out: number) => turn(m, n, !!out),
    'void gpio_set_dir_out_masked(uint32_t mask)': (m: Machine, mask: number) => turnAll(m, mask, () => true),
    'void gpio_set_dir_in_masked(uint32_t mask)': (m: Machine, mask: number) => turnAll(m, mask, () => false),
    'void gpio_set_dir_masked(uint32_t mask, uint32_t value)': (m: Machine, mask: number, v: number) => turnAll(m, mask, (n) => !!((v >>> n) & 1)),
    'void gpio_set_dir_all_bits(uint32_t values)': (m: Machine, v: number) => turnAll(m, 0xffffffff, (n) => !!((v >>> n) & 1)),
    'bool gpio_is_dir_out(uint gpio)': (m: Machine, n: number) => Number(pico(m).leg(n).out),
    'uint gpio_get_dir(uint gpio)': (m: Machine, n: number) => Number(pico(m).leg(n).out),
    'void gpio_put(uint gpio, bool value)': one,
    'bool gpio_get(uint gpio)': get,
    // Arduino.h of the core gives them other names.
    'void digitalWriteFast(uint gpio, bool value)': one,
    'bool digitalReadFast(uint gpio)': get,
    'uint32_t gpio_get_all()': (m: Machine) => (takes(m, 1, 0.05), pinsIn(m, 0xffffffff).reduce((all, n) => (all | (m.world.level(n) << n)) >>> 0, 0)),
    'bool gpio_get_out_level(uint gpio)': latch,
    'void gpio_set_mask(uint32_t mask)': (m: Machine, mask: number) => several(m, mask, () => 1),
    'void gpio_clr_mask(uint32_t mask)': (m: Machine, mask: number) => several(m, mask, () => 0),
    'void gpio_xor_mask(uint32_t mask)': (m: Machine, mask: number) => several(m, mask, (n) => 1 - latch(m, n)),
    'void gpio_put_masked(uint32_t mask, uint32_t value)': (m: Machine, mask: number, v: number) => several(m, mask, (n) => (v >>> n) & 1),
    'void gpio_put_all(uint32_t value)': (m: Machine, v: number) => several(m, 0xffffffff, (n) => (v >>> n) & 1),
    'void gpio_pull_up(uint gpio)': (m: Machine, n: number) => pulls(m, n, 1, 0),
    'void gpio_pull_down(uint gpio)': (m: Machine, n: number) => pulls(m, n, 0, 1),
    'void gpio_disable_pulls(uint gpio)': (m: Machine, n: number) => pulls(m, n, 0, 0),
    'void gpio_set_pulls(uint gpio, bool up, bool down)': pulls,
    'bool gpio_is_pulled_up(uint gpio)': (m: Machine, n: number) => Number(pico(m).leg(n).pull === 'up'),
    'bool gpio_is_pulled_down(uint gpio)': (m: Machine, n: number) => Number(pico(m).leg(n).pull === 'down'),
    'void gpio_set_drive_strength(uint gpio, int drive)': strength,
    'void gpio_set_slew_rate(uint gpio, int slew)': strength,
    'void gpio_set_input_hysteresis_enabled(uint gpio, bool enabled)': strength,
    'void gpio_set_input_enabled(uint gpio, bool enabled)': (m: Machine) => takes(m, 1, 0.05),
    'void gpio_set_outover(uint gpio, uint value)': override,
    'void gpio_set_inover(uint gpio, uint value)': override,
    'void gpio_set_oeover(uint gpio, uint value)': override,
    'void gpio_set_irq_enabled(uint gpio, uint32_t events, bool enabled)': listen,
    'void gpio_set_irq_callback(function callback)': (m: Machine, fn: unknown) => void (bank(m).callback = fn instanceof FnRef ? fn : undefined),
    'void gpio_set_irq_enabled_with_callback(uint gpio, uint32_t events, bool enabled, function callback)': (m: Machine, n: number, events: number, on: number, fn: unknown) => {
      const b = bank(m);
      // There is one function for all pins of a core, so the last one counts for all of them.
      if (on && b.callback && fn instanceof FnRef && b.callback.fn !== fn.fn) m.world.note('gpio callback', 'Bütün pinler için tek bir kesme fonksiyonu vardır: son verilen fonksiyon artık hepsi için çağrılır. Fonksiyonun içinde gpio değerine bakıp ayır.', 'There is one interrupt function for all pins: the last one that was given is called for all of them now. Look at gpio inside of the function to tell them apart.');
      b.callback = fn instanceof FnRef ? fn : undefined;
      listen(m, n, events, on);
      if (on) pico(m).line(pico(m).irq.IO).on = true;
    },
    'uint32_t gpio_get_irq_event_mask(uint gpio)': (m: Machine, n: number) => bank(m).now(n),
    'void gpio_acknowledge_irq(uint gpio, uint32_t events)': (m: Machine, n: number, events: number) => void (bank(m).watch(n).edges &= ~events),
    'void gpio_add_raw_irq_handler(uint gpio, function handler)': (m: Machine, n: number, fn: unknown) => raw(m, 2 ** n, fn),
    'void gpio_add_raw_irq_handler_masked(uint32_t mask, function handler)': raw,
    'void gpio_remove_raw_irq_handler(uint gpio, function handler)': (m: Machine, n: number, fn: FnRef) => unraw(m, 2 ** n, fn),
    'void gpio_remove_raw_irq_handler_masked(uint32_t mask, function handler)': unraw,
  },
  constants: {
    GPIO_OUT: 1, GPIO_IN: 0,
    GPIO_IRQ_LEVEL_LOW: LOW, GPIO_IRQ_LEVEL_HIGH: HIGH, GPIO_IRQ_EDGE_FALL: FALL, GPIO_IRQ_EDGE_RISE: RISE,
    GPIO_OVERRIDE_NORMAL: 0, GPIO_OVERRIDE_INVERT: 1, GPIO_OVERRIDE_LOW: 2, GPIO_OVERRIDE_HIGH: 3,
    GPIO_SLEW_RATE_SLOW: 0, GPIO_SLEW_RATE_FAST: 1,
    GPIO_DRIVE_STRENGTH_2MA: 0, GPIO_DRIVE_STRENGTH_4MA: 1, GPIO_DRIVE_STRENGTH_8MA: 2, GPIO_DRIVE_STRENGTH_12MA: 3,
    GPIO_FUNC_SPI: FUNCTION.SPI, GPIO_FUNC_UART: FUNCTION.UART, GPIO_FUNC_I2C: FUNCTION.I2C, GPIO_FUNC_PWM: FUNCTION.PWM, GPIO_FUNC_SIO: FUNCTION.SIO, GPIO_FUNC_PIO0: 6, GPIO_FUNC_PIO1: 7, GPIO_FUNC_PIO2: 8, GPIO_FUNC_NULL: FUNCTION.NULL,
  },
  code: 'typedef int gpio_function_t;\ntypedef void (*gpio_irq_callback_t)(uint gpio, uint32_t event_mask);',
};

// ---- hardware/irq.h

const lineOf = (m: Machine, number: number) => {
  takes(m, 1, 0.1);
  const p = pico(m);
  if (number >= p.irq.count) m.stop(`${number} numaralı kesme yok, en büyüğü ${p.irq.count - 1}.`, `There is no interrupt ${number}, the highest number is ${p.irq.count - 1}.`);
  return p.line(number);
};
const IRQ: Functions = {
  'void irq_set_enabled(uint num, bool enabled)': (m: Machine, number: number, on: number) => {
    lineOf(m, number).on = !!on;
    pico(m).stir();
  },
  'bool irq_is_enabled(uint num)': (m: Machine, number: number) => Number(lineOf(m, number).on),
  'void irq_set_mask_enabled(uint32_t mask, bool enabled)': (m: Machine, mask: number, on: number) => {
    for (let n = 0; n < 32; n++) if ((mask >>> n) & 1) lineOf(m, n).on = !!on;
    pico(m).stir();
  },
  'void irq_set_exclusive_handler(uint num, function handler)': (m: Machine, number: number, fn: unknown) => {
    const line = lineOf(m, number);
    const own = functionOf(m, fn);
    if (line.handlers.length && line.handlers[0]!.fn !== own.fn) m.stop(`${number} numaralı kesmenin zaten bir fonksiyonu var. Gerçek kart burada durur. Önce irq_remove_handler(${number}, eskisi); yaz ya da irq_add_shared_handler kullan.`, `Interrupt ${number} has a function already. A real board stops here. Write irq_remove_handler(${number}, old); first, or use irq_add_shared_handler.`);
    line.handlers = [own];
  },
  'function irq_get_exclusive_handler(uint num)': (m: Machine, number: number) => lineOf(m, number).handlers[0] ?? 0,
  // Those with a high order go first.
  'void irq_add_shared_handler(uint num, function handler, uint8_t order)': (m: Machine, number: number, fn: unknown) => void lineOf(m, number).handlers.push(functionOf(m, fn)),
  'void irq_remove_handler(uint num, function handler)': (m: Machine, number: number, fn: FnRef) => {
    const line = lineOf(m, number);
    line.handlers = line.handlers.filter((h) => h.fn !== fn.fn);
  },
  'bool irq_has_handler(uint num)': (m: Machine, number: number) => Number(lineOf(m, number).handlers.length > 0),
  'void irq_set_priority(uint num, uint8_t priority)': (m: Machine, number: number, priority: number) => void (lineOf(m, number).priority = priority & 0xc0),
  'uint irq_get_priority(uint num)': (m: Machine, number: number) => lineOf(m, number).priority,
  'void irq_set_pending(uint num)': (m: Machine, number: number) => {
    lineOf(m, number).forced = true;
    pico(m).stir();
  },
  'void irq_clear(uint num)': (m: Machine, number: number) => void (lineOf(m, number).forced = false),
  'int user_irq_claim_unused(bool required)': (m: Machine) => {
    const { irq } = pico(m);
    for (let n = irq.user; n < irq.count; n++) if (!pico(m).line(n).handlers.length) return n;
    return -1;
  },
};
export const HARDWARE_IRQ: Library = {
  ...only('hardware/irq.h'),
  functions: IRQ,
  constants: { PICO_DEFAULT_IRQ_PRIORITY: 0x80, PICO_LOWEST_IRQ_PRIORITY: 0xff, PICO_HIGHEST_IRQ_PRIORITY: 0, PICO_SHARED_IRQ_HANDLER_DEFAULT_ORDER_PRIORITY: 0x80, PICO_SHARED_IRQ_HANDLER_HIGHEST_ORDER_PRIORITY: 0xff, PICO_SHARED_IRQ_HANDLER_LOWEST_ORDER_PRIORITY: 0 },
  code: 'typedef void (*irq_handler_t)(void);',
};
