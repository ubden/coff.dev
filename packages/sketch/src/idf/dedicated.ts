import { memory } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { crew } from '../tasks.ts';
import { only } from './chips.ts';
import { ERRORS, fields, givesOut, handle, held, isChip, perChip, refuse } from './help.ts';
import { directs, drives } from './pins.ts';

/** driver/dedic_gpio.h: up to eight pins that a program changes all at once. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_NOT_FOUND: NONE } = ERRORS;
const TAG = 'dedic_gpio';
/** Channels of a core, in each direction. */
const COUNT = 8;
type Way = 'in' | 'out';
/** Kinds of interrupts as the rest of the core counts them: low, high, falling, rising, both. */
const KINDS: Record<number, number> = { 2: 4, 3: 5, 4: 2, 5: 3, 6: 1 };

/** Channels that are taken. */
const busy = perChip(() => ({ in: 0, out: 0 }));
class Bundle {
  readonly pins: readonly number[];
  readonly flags: readonly number[];
  readonly offset: Record<Way, number> = { in: 0, out: 0 };
  readonly mask: Record<Way, number> = { in: 0, out: 0 };
  value = 0;
  constructor(pins: readonly number[], flags: readonly number[]) {
    [this.pins, this.flags] = [pins, flags];
  }
  write(m: Machine, mask: number, value: number): void {
    this.value = (this.value & ~mask) | (value & mask);
    this.pins.forEach((pin, i) => {
      if ((mask >> i) & 1) drives(m, pin, ((this.value >> i) & 1) !== (this.flags[3] ?? 0));
    });
  }
}
const bundle = (m: Machine, h: unknown): Bundle => held(m, h, Bundle, 'dedic_gpio_new_bundle');
const empty = (m: Machine, where: string): number => refuse(m, TAG, where, 'invalid argument', WRONG);
const gives = (name: string, line: number, what: (b: Bundle) => number) => (m: Machine, h: unknown, to: unknown): number => {
  if (!h || !(to instanceof Ref)) return empty(m, `${name}(${line})`);
  to.at[to.i] = what(bundle(m, h));
  return OK;
};

const CALLS: Functions = {
  'esp_err_t dedic_gpio_new_bundle(const dedic_gpio_bundle_config_t* config, dedic_gpio_bundle_handle_t* to)': (m: Machine, config: Ref, to: Ref) => {
    const no = (line: number, text: string, code = WRONG): number => refuse(m, TAG, `dedic_gpio_new_bundle(${line})`, text, code);
    if (!config || !to) return empty(m, 'dedic_gpio_new_bundle(210)');
    const [list, size, flags] = fields(config) as unknown as [Ref, number, number[]];
    if (!list || !size) return no(211, 'invalid GPIO array or size');
    if (!flags[0] && !flags[2]) return no(212, 'no input/output mode specified');
    const ways: Way[] = [...(flags[2] ? (['out'] as const) : []), ...(flags[0] ? (['in'] as const) : [])];
    const b = new Bundle(Array.from({ length: Math.min(size, 64) }, (_, i) => list.at[list.i + i] as number), flags);
    const core = crew(m).now.core ?? 0;
    for (const way of ways) {
      if (size > COUNT) return no(way === 'out' ? 225 : 251, `array size(${size}) exceeds maximum supported ${way} channels(${COUNT})`);
      const pattern = 2 ** size - 1;
      const from = Array.from({ length: COUNT - size + 1 }, (_, i) => i).find((i) => !(busy(m)[way] & (pattern << i)));
      if (from === undefined) return no(way === 'out' ? 244 : 266, `no free ${way}ward channels on core[${core}]`, NONE);
      [b.offset[way], b.mask[way]] = [from, pattern << from];
    }
    if (flags[2] && !b.pins.every((pin) => givesOut(m, pin))) return WRONG;
    for (const way of ways) busy(m)[way] |= b.mask[way];
    for (const pin of b.pins) directs(m, pin, !!flags[0], !!flags[2]);
    if (flags[2]) b.write(m, 2 ** size - 1, 0);
    to.at[to.i] = handle(b);
    return OK;
  },
  'esp_err_t dedic_gpio_del_bundle(dedic_gpio_bundle_handle_t bundle)': (m: Machine, h: unknown) => {
    if (!h) return empty(m, 'dedic_gpio_del_bundle(317)');
    const b = bundle(m, h);
    for (const way of ['in', 'out'] as const) busy(m)[way] &= ~b.mask[way];
    if (b.mask.out) for (const pin of b.pins) m.world.drive(pin, undefined);
    return OK;
  },
  'esp_err_t dedic_gpio_get_out_mask(dedic_gpio_bundle_handle_t bundle, uint32_t* to)': gives('dedic_gpio_get_out_mask', 358, (b) => b.mask.out),
  'esp_err_t dedic_gpio_get_in_mask(dedic_gpio_bundle_handle_t bundle, uint32_t* to)': gives('dedic_gpio_get_in_mask', 367, (b) => b.mask.in),
  'esp_err_t dedic_gpio_get_out_offset(dedic_gpio_bundle_handle_t bundle, uint32_t* to)': gives('dedic_gpio_get_out_offset', 376, (b) => b.offset.out),
  'esp_err_t dedic_gpio_get_in_offset(dedic_gpio_bundle_handle_t bundle, uint32_t* to)': gives('dedic_gpio_get_in_offset', 385, (b) => b.offset.in),
  'void dedic_gpio_bundle_write(dedic_gpio_bundle_handle_t bundle, uint32_t mask, uint32_t value)': (m: Machine, h: unknown, mask: number, value: number) => bundle(m, h).write(m, mask, value),
  'uint32_t dedic_gpio_bundle_read_out(dedic_gpio_bundle_handle_t bundle)': (m: Machine, h: unknown) => bundle(m, h).value,
  'uint32_t dedic_gpio_bundle_read_in(dedic_gpio_bundle_handle_t bundle)': (m: Machine, h: unknown) => {
    const b = bundle(m, h);
    return b.flags[0] ? b.pins.reduce((sum, pin, i) => sum | (m.world.level(pin) ^ (b.flags[1] ?? 0)) << i, 0) : 0;
  },
  'esp_err_t dedic_gpio_bundle_set_interrupt_and_callback(dedic_gpio_bundle_handle_t bundle, uint32_t mask, int kind, dedic_gpio_isr_callback_t run, void* context)': (m: Machine, h: unknown, mask: number, kind: number, run: unknown, context: unknown) => {
    if (!isChip(m, 'esp32s2')) return m.stop('Ayrılmış pinlerin kendi kesmesi yalnız ESP32-S2 çipinde var. Bu kartta gpio_isr_handler_add(…) kullan.', 'Only the ESP32-S2 has interrupts for dedicated pins. Use gpio_isr_handler_add(…) on this board.');
    if (!h) return empty(m, 'dedic_gpio_bundle_set_interrupt_and_callback(418)');
    const b = bundle(m, h);
    const { interrupts } = memory(m);
    if (b.flags[0]) b.pins.forEach((pin, i) => {
      if (!((mask >> i) & 1)) return;
      if (!KINDS[kind] || !(run instanceof FnRef)) return void interrupts.delete(pin);
      interrupts.set(pin, { fn: run, values: [h, i, context], mode: KINDS[kind], last: m.world.level(pin) });
      m.world.watching = true;
    });
    return OK;
  },
};
export const DEDICATED: Library = {
  functions: CALLS,
  constants: { DEDIC_GPIO_INTR_NONE: 0, DEDIC_GPIO_INTR_LOW_LEVEL: 2, DEDIC_GPIO_INTR_HIGH_LEVEL: 3, DEDIC_GPIO_INTR_NEG_EDGE: 4, DEDIC_GPIO_INTR_POS_EDGE: 5, DEDIC_GPIO_INTR_BOTH_EDGE: 6 },
  code: `typedef int dedic_gpio_intr_type_t; struct dedic_gpio_bundle_t { int id; }; typedef dedic_gpio_bundle_t *dedic_gpio_bundle_handle_t;
struct dedic_gpio_flags_ { unsigned int in_en : 1; unsigned int in_invert : 1; unsigned int out_en : 1; unsigned int out_invert : 1; };
struct dedic_gpio_bundle_config_t { const int *gpio_array; size_t array_size; dedic_gpio_flags_ flags; };
typedef bool (*dedic_gpio_isr_callback_t)(dedic_gpio_bundle_handle_t bundle, uint32_t index, void *args);`,
  needs: ['esp_err.h'],
  lacks: only('bundles', 'ayrılmış hızlı pinler (dedicated GPIO) yok. gpio_set_level(…) ya da GPIO_OUT_W1TS_REG yazmacını kullan.', 'has no dedicated GPIO. Use gpio_set_level(…) or the register GPIO_OUT_W1TS_REG.'),
};
