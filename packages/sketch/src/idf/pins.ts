import { memory, onlyListens, takes } from '../core.ts';
import { hold, wakesAt } from '../esp.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { refuse } from './help.ts';
import { ERRORS } from './mode.ts';

/** driver/gpio.h: the pins as ESP-IDF sees them. Names and numbers from hal/gpio_types.h. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: EARLY } = ERRORS;
/** Bits of a mode. */
const [INPUT, OUTPUT, DRAIN] = [1, 2, 4];

interface Leg {
  mode: number;
  up: boolean;
  down: boolean;
  /** What the register holds, even while the pin is no output. */
  level: number;
  /** When the function is called: rising, falling, both, low, high. 0: never. */
  kind: number;
  on: boolean;
  run?: FnRef | undefined;
  value?: unknown;
}
interface Pins {
  legs: Map<number, Leg>;
  /** gpio_install_isr_service was called. */
  service: boolean;
}
const states = new WeakMap<Machine, Pins>();
const pinsOf = (m: Machine): Pins => {
  let s = states.get(m);
  if (!s) states.set(m, (s = { legs: new Map(), service: false }));
  return s;
};
/** What this pin was told, by these functions or by pinMode. */
function legOf(m: Machine, n: number): Leg | undefined {
  takes(m, 1, 0.15);
  if (!m.world.chip.pins.has(n)) {
    // The number may belong to a pin that only the chip has.
    if (n < 0 || n > 54) {
      m.world.note(`gpio ${n}`, `${n} numaralı bir GPIO yok.`, `There is no GPIO with the number ${n}.`);
      return undefined;
    }
  }
  const { legs } = pinsOf(m);
  let leg = legs.get(n);
  if (!leg) {
    const way = memory(m).mode.get(n);
    legs.set(n, (leg = { mode: way === 'out' ? INPUT | OUTPUT : way === 'drain' ? INPUT | OUTPUT | DRAIN : way ? INPUT : 0, up: way === 'up', down: way === 'down', level: memory(m).high.get(n) ?? 0, kind: 0, on: true }));
  }
  return leg;
}
/** The pin takes on what stands in its registers. */
function show(m: Machine, n: number, leg: Leg): void {
  if (!m.world.chip.pins.has(n)) return;
  const k = memory(m);
  const pull = leg.up === leg.down ? undefined : leg.up ? 'up' : 'down';
  k.high.set(n, leg.level);
  if (leg.mode & OUTPUT && !(leg.mode & DRAIN)) {
    k.mode.set(n, 'out');
    m.world.drive(n, leg.level ? 'high' : 'low');
  } else if (leg.mode & OUTPUT) {
    k.mode.set(n, 'drain');
    m.world.drive(n, leg.level ? pull : 'low');
  } else {
    k.mode.set(n, pull ?? 'in');
    m.world.drive(n, pull);
  }
}
/** Pins that can only listen have no output and no resistors. */
function refuses(m: Machine, n: number, what: 'out' | 'pull'): boolean {
  if (!onlyListens(m, n)) return false;
  if (what === 'out') m.world.note(`pull ${n}`, `GPIO${n} yalnız giriş olabilir. Çıkış için başka bir pin seç.`, `GPIO${n} can only be an input. Choose another pin for an output.`);
  else m.world.note(`pull ${n}`, `GPIO${n} pininin içinde direnç yok. Dışarıdan bir direnç tak ya da başka bir pin seç.`, `GPIO${n} has no resistor inside. Add one outside or choose another pin.`);
  return true;
}
const turn = (m: Machine, n: number, mode: number): number => {
  const leg = legOf(m, n);
  if (!leg || (mode & OUTPUT && refuses(m, n, 'out'))) return WRONG;
  leg.mode = mode;
  show(m, n, leg);
  return OK;
};
const pull = (m: Machine, n: number, up: boolean | undefined, down: boolean | undefined): number => {
  const leg = legOf(m, n);
  if (!leg || ((up || down) && refuses(m, n, 'pull'))) return WRONG;
  leg.up = up ?? leg.up;
  leg.down = down ?? leg.down;
  show(m, n, leg);
  return OK;
};

/** For parts of the chip that drive pins by themselves: a pin keeps its resistors, and one with an open drain is only let go. */
export function directs(m: Machine, n: number, into: boolean, out: boolean): void {
  const leg = legOf(m, n);
  if (!leg) return;
  leg.mode = (into ? INPUT : 0) | (out ? OUTPUT : 0) | (leg.mode & DRAIN);
  leg.level = 0;
  show(m, n, leg);
}
export function drives(m: Machine, n: number, high: boolean): void {
  const leg = pinsOf(m).legs.get(n);
  if (!leg) return;
  leg.level = high ? 1 : 0;
  show(m, n, leg);
}
const change = (m: Machine, n: number, on: number, off: number): number => turn(m, n, ((legOf(m, n)?.mode ?? 0) | on) & ~off);

/** Rising, falling and both as the rest of the core counts them. */
const KINDS = [0, 3, 2, 1, 4, 5];
/** Tells the core when to call the function of a pin. */
function listen(m: Machine, n: number): void {
  const { legs } = pinsOf(m);
  const leg = legs.get(n)!;
  const { interrupts } = memory(m);
  if (!leg.run || !leg.kind || !leg.on) return void interrupts.delete(n);
  interrupts.set(n, { fn: leg.run, values: [leg.value], mode: KINDS[leg.kind] ?? 0, last: m.world.level(n) });
  m.world.watching = true;
}

const PIN: Functions = {
  'esp_err_t gpio_config(const gpio_config_t* config)': (m: Machine, config: Ref) => {
    const [mask, mode, up, down, kind] = config.at[config.i] as number[];
    const all = [...Array(64).keys()].filter((n) => (BigInt(Math.trunc(mask!)) >> BigInt(n)) & 1n);
    if (!all.length) {
      m.world.note('gpio mask', 'gpio_config hiçbir pini ayarlamadı: pin_bit_mask boş. Pin numarasını değil, biti yaz: 1ULL << PIN', 'gpio_config set up no pin: pin_bit_mask is empty. Write the bit and not the number of the pin: 1ULL << PIN');
      return WRONG;
    }
    for (const n of all) {
      const leg = legOf(m, n);
      if (!leg || (mode! & OUTPUT && refuses(m, n, 'out')) || ((up || down) && refuses(m, n, 'pull'))) return WRONG;
      Object.assign(leg, { mode, up: !!up, down: !!down, kind, on: true });
      show(m, n, leg);
      listen(m, n);
    }
    return OK;
  },
  'esp_err_t gpio_reset_pin(gpio_num_t pin)': (m: Machine, n: number) => {
    const leg = legOf(m, n);
    if (!leg) return WRONG;
    Object.assign(leg, { mode: 0, up: !onlyListens(m, n), down: false, kind: 0, run: undefined });
    show(m, n, leg);
    listen(m, n);
    return OK;
  },
  'esp_err_t gpio_set_direction(gpio_num_t pin, int mode)': turn,
  'esp_err_t gpio_input_enable(gpio_num_t pin)': (m: Machine, n: number) => turn(m, n, (legOf(m, n)?.mode ?? 0) | INPUT),
  'esp_err_t gpio_set_level(gpio_num_t pin, uint32_t level)': (m: Machine, n: number, level: number) => {
    const leg = legOf(m, n);
    if (!leg) return WRONG;
    leg.level = level ? 1 : 0;
    // pinMode of the Arduino core may have come in between.
    if (memory(m).mode.get(n) === 'out') leg.mode |= OUTPUT;
    if (leg.mode & OUTPUT) show(m, n, leg);
    else m.world.note(`mode ${n}`, `GPIO${n} çıkış değil, bu yüzden gpio_set_level bir şey değiştirmiyor. Önce gpio_set_direction(GPIO_NUM_${n}, GPIO_MODE_OUTPUT); yaz.`, `GPIO${n} is no output, so gpio_set_level changes nothing. Write gpio_set_direction(GPIO_NUM_${n}, GPIO_MODE_OUTPUT); first.`);
    return OK;
  },
  'int gpio_get_level(gpio_num_t pin)': (m: Machine, n: number) => {
    const leg = legOf(m, n);
    if (!leg) return 0;
    if (leg.mode & INPUT) return m.world.level(n);
    if (leg.mode) m.world.note(`gpio listens ${n}`, `GPIO${n} yalnız çıkış olarak ayarlı, gpio_get_level onda hep 0 verir. Okumak da istiyorsan GPIO_MODE_INPUT_OUTPUT seç.`, `GPIO${n} is set up as an output only, where gpio_get_level always gives 0. Choose GPIO_MODE_INPUT_OUTPUT to read it too.`);
    else m.world.note(`gpio listens ${n}`, `GPIO${n} giriş olarak ayarlanmadı, gpio_get_level hep 0 verir. Önce gpio_set_direction(GPIO_NUM_${n}, GPIO_MODE_INPUT); yaz.`, `GPIO${n} is not set up as an input, so gpio_get_level always gives 0. Write gpio_set_direction(GPIO_NUM_${n}, GPIO_MODE_INPUT); first.`);
    return 0;
  },
  'esp_err_t gpio_set_pull_mode(gpio_num_t pin, int pull)': (m: Machine, n: number, v: number) => pull(m, n, v === 0 || v === 2, v === 1 || v === 2),
  'esp_err_t gpio_pullup_en(gpio_num_t pin)': (m: Machine, n: number) => pull(m, n, true, undefined),
  'esp_err_t gpio_pullup_dis(gpio_num_t pin)': (m: Machine, n: number) => pull(m, n, false, undefined),
  'esp_err_t gpio_pulldown_en(gpio_num_t pin)': (m: Machine, n: number) => pull(m, n, undefined, true),
  'esp_err_t gpio_pulldown_dis(gpio_num_t pin)': (m: Machine, n: number) => pull(m, n, undefined, false),
  'esp_err_t gpio_set_drive_capability(gpio_num_t pin, int strength)': () => OK,
  ...Object.fromEntries([['gpio_hold_en', true] as const, ['gpio_hold_dis', false] as const].map(([name, on]) => [`esp_err_t ${name}(gpio_num_t pin)`, (m: Machine, n: number) => (hold(m, n, on), OK)])),
  'esp_err_t gpio_wakeup_enable(gpio_num_t pin, int kind)': (m: Machine, n: number, kind: number) => {
    if (kind !== 4 && kind !== 5) return refuse(m, 'gpio', 'gpio_wakeup_enable', `GPIO wakeup only supports level mode, but edge mode set. gpio_num:${n}`, WRONG, 'Uyandıran pin için GPIO_INTR_LOW_LEVEL ya da GPIO_INTR_HIGH_LEVEL yaz.', 'Write GPIO_INTR_LOW_LEVEL or GPIO_INTR_HIGH_LEVEL for a pin that wakes the chip.');
    return wakesAt(m, n, kind === 5 ? 1 : 0), OK;
  },
  'esp_err_t gpio_wakeup_disable(gpio_num_t pin)': (m: Machine, n: number) => (wakesAt(m, n, undefined), OK),
  ...Object.fromEntries(['gpio_sleep_sel_dis', 'gpio_sleep_sel_en'].map((name) => [`esp_err_t ${name}(gpio_num_t pin)`, () => OK])),
  'void gpio_deep_sleep_hold_en()': () => 0,
  'void gpio_deep_sleep_hold_dis()': () => 0,

  'esp_err_t gpio_install_isr_service(int flags)': (m: Machine) => {
    const s = pinsOf(m);
    if (s.service) return EARLY;
    s.service = true;
    return OK;
  },
  'void gpio_uninstall_isr_service()': (m: Machine) => {
    const s = pinsOf(m);
    s.service = false;
    for (const [n, leg] of s.legs) if (leg.run) (leg.run = undefined), listen(m, n);
  },
  'esp_err_t gpio_isr_handler_add(gpio_num_t pin, gpio_isr_t run, void* value)': (m: Machine, n: number, run: unknown, value: unknown) => {
    const leg = legOf(m, n);
    if (!leg) return WRONG;
    if (!pinsOf(m).service) {
      m.world.note('gpio service', 'gpio_isr_handler_add çalışmadı: önce gpio_install_isr_service(0); yazılmalı.', 'gpio_isr_handler_add did not work: gpio_install_isr_service(0); has to come first.');
      return EARLY;
    }
    Object.assign(leg, { run: run instanceof FnRef ? run : undefined, value, on: true });
    if (!leg.kind) m.world.note(`gpio kind ${n}`, `GPIO${n} için kesme türü seçilmedi, fonksiyon hiç çağrılmaz. gpio_config içinde .intr_type = GPIO_INTR_NEGEDGE gibi bir tür ver.`, `No kind of interrupt was chosen for GPIO${n}, so the function is never called. Give one in gpio_config, such as .intr_type = GPIO_INTR_NEGEDGE.`);
    listen(m, n);
    return OK;
  },
  'esp_err_t gpio_isr_handler_remove(gpio_num_t pin)': (m: Machine, n: number) => {
    const leg = legOf(m, n);
    if (!leg) return WRONG;
    leg.run = undefined;
    listen(m, n);
    return OK;
  },
  'esp_err_t gpio_set_intr_type(gpio_num_t pin, int kind)': (m: Machine, n: number, kind: number) => {
    const leg = legOf(m, n);
    if (!leg) return WRONG;
    leg.kind = kind;
    // The hint of a handler that came first is settled.
    if (kind) m.world.unsay?.(`gpio kind ${n}`);
    listen(m, n);
    return OK;
  },
  'esp_err_t gpio_intr_enable(gpio_num_t pin)': (m: Machine, n: number) => {
    const leg = legOf(m, n);
    if (!leg) return WRONG;
    leg.on = true;
    listen(m, n);
    return OK;
  },
  'esp_err_t gpio_intr_disable(gpio_num_t pin)': (m: Machine, n: number) => {
    const leg = legOf(m, n);
    if (!leg) return WRONG;
    leg.on = false;
    listen(m, n);
    return OK;
  },
};
const count = (prefix: string, names: string[], from = 0): Record<string, number> => Object.fromEntries(names.map((name, i) => [`${prefix}${name}`, from + i]));

export const GPIO: Library = {
  functions: PIN,
  constants: {
    GPIO_NUM_NC: -1,
    ...count('GPIO_INTR_', ['DISABLE', 'POSEDGE', 'NEGEDGE', 'ANYEDGE', 'LOW_LEVEL', 'HIGH_LEVEL', 'MAX']),
    GPIO_MODE_DISABLE: 0, GPIO_MODE_INPUT: 1, GPIO_MODE_OUTPUT: 2, GPIO_MODE_OUTPUT_OD: 6, GPIO_MODE_INPUT_OUTPUT_OD: 7, GPIO_MODE_INPUT_OUTPUT: 3,
    GPIO_PULLUP_DISABLE: 0, GPIO_PULLUP_ENABLE: 1, GPIO_PULLDOWN_DISABLE: 0, GPIO_PULLDOWN_ENABLE: 1,
    GPIO_PULLUP_ONLY: 0, GPIO_PULLDOWN_ONLY: 1, GPIO_PULLUP_PULLDOWN: 2, GPIO_FLOATING: 3,
    GPIO_DRIVE_CAP_0: 0, GPIO_DRIVE_CAP_1: 1, GPIO_DRIVE_CAP_2: 2, GPIO_DRIVE_CAP_DEFAULT: 2, GPIO_DRIVE_CAP_3: 3,
    ...Object.fromEntries(Array.from({ length: 49 }, (_, n) => [`GPIO_SEL_${n}`, ['uint64_t', 2 ** n] as [string, number]])),
  },
  code: `typedef int gpio_mode_t; typedef int gpio_pullup_t; typedef int gpio_pulldown_t; typedef int gpio_int_type_t; typedef int gpio_pull_mode_t; typedef int gpio_drive_cap_t; typedef void (*gpio_isr_t)(void *);
struct gpio_config_t { uint64_t pin_bit_mask; gpio_mode_t mode; gpio_pullup_t pull_up_en; gpio_pulldown_t pull_down_en; gpio_int_type_t intr_type; };`,
  needs: ['esp_err.h', 'esp_intr_alloc.h'],
};

/** esp_private/gpio.h: single switches of a pin, for drivers. */
export const GPIO_PARTS: Library = {
  functions: {
    'esp_err_t gpio_func_sel(gpio_num_t pin, uint32_t what)': (m: Machine, n: number) => (legOf(m, n) ? OK : WRONG),
    'esp_err_t gpio_output_enable(gpio_num_t pin)': (m: Machine, n: number) => change(m, n, OUTPUT, 0),
    'esp_err_t gpio_output_disable(gpio_num_t pin)': (m: Machine, n: number) => change(m, n, 0, OUTPUT),
    'esp_err_t gpio_od_enable(gpio_num_t pin)': (m: Machine, n: number) => change(m, n, DRAIN, 0),
    'esp_err_t gpio_od_disable(gpio_num_t pin)': (m: Machine, n: number) => change(m, n, 0, DRAIN),
  },
  constants: { PIN_FUNC_GPIO: 2 },
  needs: ['driver/gpio.h'],
};

/** Registers of the pins: soc/gpio_reg.h. `of` is 0 for the pins 0 to 31 and 32 for those behind them. */
const SETS = { W1TS: 1, W1TC: 0 } as const;
const REGS: Record<string, { what: 'out' | 'way' | 'in'; of: number; to?: 0 | 1 }> = {
  ...Object.fromEntries([['OUT', 'out'] as const, ['ENABLE', 'way'] as const].flatMap(([name, what]) => [0, 32].flatMap((of) => [
    [`GPIO_${name}${of ? 1 : ''}_REG`, { what, of }] as const,
    ...Object.entries(SETS).map(([end, to]) => [`GPIO_${name}${of ? 1 : ''}_${end}_REG`, { what, of, to }] as const),
  ]))),
  GPIO_IN_REG: { what: 'in', of: 0 },
  GPIO_IN1_REG: { what: 'in', of: 32 },
};
const NAMES = Object.keys(REGS);
/** Their numbers only have to differ from each other. */
const PLACE = 0x3ff44000;
/** The one that programs with a camera switch off. */
const BROWN_OUT = 0x3ff480d4;

function poke(m: Machine, place: number, value: number): void {
  takes(m, 1, 0.05);
  if (place === BROWN_OUT) return;
  const reg = REGS[NAMES[(place - PLACE) / 4] ?? ''];
  if (!reg) return m.stop('Bu yazmaç burada yok. Pinler için GPIO_OUT_W1TS_REG, GPIO_OUT_W1TC_REG, GPIO_ENABLE_REG ve GPIO_IN_REG çalışır.', 'This register is not here. For the pins GPIO_OUT_W1TS_REG, GPIO_OUT_W1TC_REG, GPIO_ENABLE_REG and GPIO_IN_REG work.');
  if (reg.what === 'in') return;
  for (let i = 0; i < 32; i++) {
    const n = reg.of + i;
    const bit = (value >>> i) & 1;
    if ((reg.to !== undefined && !bit) || !m.world.chip.pins.has(n)) continue;
    const to = reg.to ?? bit;
    const leg = legOf(m, n)!;
    const before = reg.what === 'out' ? leg.level : Number(!!(leg.mode & OUTPUT));
    if (before === to) continue;
    if (reg.what === 'out') leg.level = to;
    else if (to && refuses(m, n, 'out')) continue;
    else leg.mode = to ? leg.mode | OUTPUT : leg.mode & ~OUTPUT;
    show(m, n, leg);
  }
}
function peek(m: Machine, place: number): number {
  takes(m, 1, 0.05);
  const reg = REGS[NAMES[(place - PLACE) / 4] ?? ''];
  let sum = 0;
  if (reg) for (const n of m.world.chip.pins.keys()) {
    if (n < reg.of || n > reg.of + 31) continue;
    const on = reg.what === 'in' ? m.world.level(n) : reg.what === 'out' ? legOf(m, n)!.level : Number(!!(legOf(m, n)!.mode & OUTPUT));
    if (on) sum += 2 ** (n - reg.of);
  }
  return sum;
}
export const REGISTERS: Library = {
  functions: {
    ...Object.fromEntries(['WRITE_PERI_REG', 'REG_WRITE'].map((name) => [`void ${name}(uint32_t place, uint32_t value)`, poke])),
    ...Object.fromEntries(['READ_PERI_REG', 'REG_READ'].map((name) => [`uint32_t ${name}(uint32_t place)`, peek])),
    ...Object.fromEntries(['SET_PERI_REG_MASK', 'REG_SET_BIT'].map((name) => [`void ${name}(uint32_t place, uint32_t bits)`, (m: Machine, place: number, bits: number) => poke(m, place, (peek(m, place) | bits) >>> 0)])),
    ...Object.fromEntries(['CLEAR_PERI_REG_MASK', 'REG_CLR_BIT'].map((name) => [`void ${name}(uint32_t place, uint32_t bits)`, (m: Machine, place: number, bits: number) => poke(m, place, (peek(m, place) & ~bits) >>> 0)])),
  },
  constants: { ...Object.fromEntries(NAMES.map((name, i) => [name, ['uint32_t', PLACE + 4 * i] as [string, number]])), RTC_CNTL_BROWN_OUT_REG: ['uint32_t', BROWN_OUT] },
};
