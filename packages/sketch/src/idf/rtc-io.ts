import { hold } from '../esp.ts';
import type { Functions, Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { ERRORS, refuse } from './help.ts';

/** driver/rtc_io.h: pins that the sleeping chip still has in its hand. */

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG } = ERRORS;
const run = (from: number, to: number): number[] => Array.from({ length: to - from + 1 }, (_, i) => from + i);
/** In the order of their own numbers. rtc_io_channel.h of every chip. */
const PINS: Record<string, readonly number[]> = {
  esp32: [36, 37, 38, 39, 34, 35, 25, 26, 33, 32, 4, 0, 2, 15, 13, 12, 14, 27],
  'esp32-s2': run(0, 21),
  'esp32-s3': run(0, 21),
  'esp32-c5': run(0, 6),
  'esp32-c6': run(0, 7),
  'esp32-h2': run(7, 14),
  'esp32-p4': run(0, 15),
};
const numberOf = (m: Machine, pin: number): number => (PINS[m.world.chip.model] ?? []).indexOf(pin);
function outside(m: Machine, name: string, pin: number): boolean {
  if (numberOf(m, pin) >= 0) return false;
  const list = [...(PINS[m.world.chip.model] ?? [])].sort((a, b) => a - b).join(', ');
  refuse(m, 'RTCIO', `rtc_gpio_${name}`, 'RTCIO number error', WRONG, list ? `GPIO${pin} derin uykuda çalışan pinlerden değil. Bu çipte onlar: ${list}.` : 'Bu çipte derin uykuda çalışan ayrı pin yok.', list ? `GPIO${pin} is none of the pins that work in deep sleep. On this chip they are: ${list}.` : 'This chip has no pins of their own for deep sleep.');
  return true;
}
const does = (name: string, what: (m: Machine, pin: number) => void = () => undefined) => (m: Machine, pin: number): number => {
  if (outside(m, name, pin)) return WRONG;
  what(m, pin);
  return OK;
};

const CALLS: Functions = {
  'bool rtc_gpio_is_valid_gpio(gpio_num_t pin)': (m: Machine, pin: number) => Number(numberOf(m, pin) >= 0),
  'int rtc_io_number_get(gpio_num_t pin)': numberOf,
  'bool rtc_outside_(const char* name, gpio_num_t pin)': (m: Machine, name: unknown, pin: number) => Number(outside(m, String(name), pin)),
  'esp_err_t rtc_gpio_init(gpio_num_t pin)': does('init(46)'),
  'esp_err_t rtc_gpio_deinit(gpio_num_t pin)': does('deinit(59)', (m, pin) => hold(m, pin, false)),
  // The resistor works on while the chip sleeps.
  'esp_err_t rtc_stays_(const char* name, gpio_num_t pin)': (m: Machine, name: unknown, pin: number) => does(String(name), (_, n) => hold(m, n, true))(m, pin),
  'esp_err_t rtc_gpio_hold_en(gpio_num_t pin)': does('hold_en(203)', (m, pin) => hold(m, pin, true)),
  'esp_err_t rtc_gpio_hold_dis(gpio_num_t pin)': does('hold_dis(212)', (m, pin) => hold(m, pin, false)),
  'esp_err_t rtc_gpio_force_hold_en_all()': (m: Machine) => (PINS[m.world.chip.model]?.forEach((pin) => hold(m, pin, true)), OK),
  'esp_err_t rtc_gpio_force_hold_dis_all()': (m: Machine) => (PINS[m.world.chip.model]?.forEach((pin) => hold(m, pin, false)), OK),
  'esp_err_t rtc_gpio_set_drive_capability(gpio_num_t pin, int strength)': does('set_drive_capability(91)'),
  'esp_err_t rtc_gpio_set_direction_in_sleep(gpio_num_t pin, int mode)': does('set_direction_in_sleep(123)'),
  'esp_err_t rtc_gpio_wakeup_disable(gpio_num_t pin)': does('wakeup_disable(270)'),
};
export const RTC_IO: Library = {
  functions: CALLS,
  constants: { RTC_GPIO_MODE_INPUT_ONLY: 0, RTC_GPIO_MODE_OUTPUT_ONLY: 1, RTC_GPIO_MODE_INPUT_OUTPUT: 2, RTC_GPIO_MODE_DISABLED: 3, RTC_GPIO_MODE_OUTPUT_OD: 4, RTC_GPIO_MODE_INPUT_OUTPUT_OD: 5 },
  // Awake, the pin does what every other pin does.
  code: `typedef int rtc_gpio_mode_t;
esp_err_t rtc_gpio_set_level(gpio_num_t pin, uint32_t level) { return rtc_outside_("set_level(75)", pin) ? ESP_ERR_INVALID_ARG : gpio_set_level(pin, level); }
uint32_t rtc_gpio_get_level(gpio_num_t pin) { return rtc_outside_("get_level(85)", pin) ? ESP_ERR_INVALID_ARG : gpio_get_level(pin); }
esp_err_t rtc_gpio_set_direction(gpio_num_t pin, rtc_gpio_mode_t mode) { const int modes[] = { 1, 2, 3, 0, 6, 7 }; return rtc_outside_("set_direction(113)", pin) ? ESP_ERR_INVALID_ARG : gpio_set_direction(pin, modes[mode]); }
esp_err_t rtc_gpio_isolate(gpio_num_t pin) { if (rtc_outside_("isolate(241)", pin)) return ESP_ERR_INVALID_ARG; gpio_set_direction(pin, 0); gpio_set_pull_mode(pin, 3); return rtc_gpio_hold_en(pin); }
esp_err_t rtc_gpio_pullup_en(gpio_num_t pin) { return rtc_stays_("pullup_en(133)", pin) ? ESP_ERR_INVALID_ARG : gpio_pullup_en(pin); }
esp_err_t rtc_gpio_pulldown_en(gpio_num_t pin) { return rtc_stays_("pulldown_en(153)", pin) ? ESP_ERR_INVALID_ARG : gpio_pulldown_en(pin); }
esp_err_t rtc_gpio_pullup_dis(gpio_num_t pin) { return rtc_outside_("pullup_dis(143)", pin) ? ESP_ERR_INVALID_ARG : gpio_pullup_dis(pin); }
esp_err_t rtc_gpio_pulldown_dis(gpio_num_t pin) { return rtc_outside_("pulldown_dis(163)", pin) ? ESP_ERR_INVALID_ARG : gpio_pulldown_dis(pin); }
esp_err_t rtc_gpio_wakeup_enable(gpio_num_t pin, gpio_int_type_t kind) { return rtc_outside_("wakeup_enable(256)", pin) ? ESP_ERR_INVALID_ARG : gpio_wakeup_enable(pin, kind); }`,
  needs: ['driver/gpio.h'],
};
