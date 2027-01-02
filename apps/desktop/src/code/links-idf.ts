import type { Ask } from '@coff/sketch';
import { DRIVEN, type Does } from './links-desk.ts';
import type { Want } from './links-read.ts';

/** What the drivers of ESP-IDF expect on their pins: the fields of their structs and the values of their calls. */

const want = (can: Want['can'], does: readonly Does[], job?: RegExp, sure = true): Want => ({ can, does, sure, ...(job && { job }) });
const OUT: readonly Does[] = ['light', 'sound', 'motor', 'gate', 'drive', 'trigger', 'servo'];
const IN: readonly Does[] = ['button', 'sense', 'echo'];
const [PULSES, HEARS] = [want('pwm', OUT, undefined, false), want('digital', IN, undefined, false)];

/** `struct.field` or the call, with the word that the list of calls has for the value. */
const WANTS: [RegExp, Want][] = [
  [/^gpio_set_level$|^rtc_gpio_set_level$/, want('out', OUT, undefined, false)],
  [/^gpio_get_level$|^rtc_gpio_get_level$/, HEARS],
  [/^gpio_(?:isr_handler|intr|wakeup|set_intr)|^esp_(?:deep_)?sleep_enable/, want('interrupt', [...IN, 'ir'], undefined, false)],
  [/^ledc_|^sdm_|^mcpwm_(?:generator|pin|gpio_init)/, PULSES],
  [/^mcpwm_/, HEARS],
  [/^servo_/, want('pwm', ['servo'])],
  [/^adc$/, want('analog', ['analog'], undefined, false)],
  [/^dac$/, want('dac', [], undefined, false)],
  [/^touch$/, want('touch', [], undefined, false)],
  [/^(?:pcnt|knob)_/, want('digital', [...IN, 'tx'], /^encoder\.[ab]$/, false)],
  [/^button_/, want('digital', ['button', 'sense'], undefined, false)],
  [/^led_strip_/, want('out', ['pixels'])],
  [/^rmt_rx|^RMT_DEFAULT_CONFIG_RX/, want('digital', [...IN, 'dht', 'ir', 'onewire'], undefined, false)],
  [/^rmt_|^RMT_/, want('out', [...OUT, 'pixels', 'dht', 'onewire'], undefined, false)],
  [/^i2c_.*\.sda/, want('sda', ['sda'])],
  [/^i2c_.*\.scl/, want('scl', ['scl'])],
  [/^spi_bus.*\.(?:mosi|data0)/, want('out', ['mosi'], /\.data$/, false)],
  [/^spi_bus.*\.(?:miso|data1)/, want('digital', ['miso'], /\.(?:data|out)$/, false)],
  [/^spi_bus.*\.sclk/, want('out', ['sck'], /\.clock$/, false)],
  [/^spi_dev.*\.spics|^sdspi.*\.gpio_cs|^esp_lcd.*\.cs_/, want('out', ['select'], /\.select$/, false)],
  [/^esp_lcd.*\.dc_/, want('out', [], /\.command$/)],
  [/^esp_lcd.*\.reset_/, want('out', [], /\.reset$/, false)],
  [/^uart_set_pin\.tx/, want('out', ['rx'], undefined, false)],
  [/^uart_set_pin\.rx/, want('digital', ['tx'], undefined, false)],
  [/^i2s_.*\.(?:bclk|bck_io_num|clk)$/, want('out', ['sck'], /^i2s-.*\.clock$/, false)],
  [/^i2s_.*\.ws(?:_io_num)?$/, want('out', [], /^i2s-.*\.word$/, false)],
  [/^i2s_.*\.(?:dout|data_out_num)$/, want('out', [], /^i2s-amp\.data$/, false)],
  [/^i2s_.*\.(?:din|data_in_num)$/, want('digital', [], /^i2s-mic\.data$/, false)],
];

/** Undefined: this is no call of ESP-IDF, or it says nothing about the part behind the pin. */
export function idfWant({ by, value, mode }: Pick<Ask, 'by' | 'value' | 'mode'>): Want | undefined {
  if (mode && /^(?:rtc_)?gpio_(?:config|set_direction)$/.test(by)) return /OUTPUT/.test(mode.text) ? want('out', [...DRIVEN], undefined, false) : want('digital', [...IN, 'analog', 'dht', 'ir', 'tx', 'scan'], undefined, false);
  const name = value === undefined ? by : `${by}.${value}`;
  return WANTS.find(([re]) => re.test(name))?.[1];
}
