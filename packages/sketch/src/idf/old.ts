import type { Machine } from '../machine.ts';
import { log, perChip } from './help.ts';

/** Drivers of ESP-IDF that have been replaced, but are still there in 5.5. A program uses the old one or the new one of a part, never both. */
const PARTS = {
  timer: ['timer_group', 'driver/timer.h', '`driver/gptimer.h`', 'driver/gptimer.h'],
  pcnt: ['pcnt(legacy)', 'driver/pcnt.h', '`driver/pulse_cnt.h`', 'driver/pulse_cnt.h'],
  mcpwm: ['mcpwm(legacy)', 'driver/mcpwm.h', '`driver/mcpwm_prelude.h`', 'driver/mcpwm_prelude.h'],
  rmt: ['rmt(legacy)', 'driver/rmt.h', '`driver/rmt_tx.h` and/or `driver/rmt_rx.h`', 'driver/rmt_tx.h, driver/rmt_rx.h'],
  dac: ['DAC', 'driver/dac.h', '`driver/dac_oneshot.h`, `driver/dac_cosine.h` or `driver/dac_continuous.h` instead', 'driver/dac_oneshot.h, driver/dac_cosine.h'],
  sdm: ['sdm(legacy)', 'driver/sigmadelta.h', '`driver/sdm.h`', 'driver/sdm.h'],
  temperature: ['tsens', 'driver/temp_sensor.h', '`driver/temperature_sensor.h`', 'driver/temperature_sensor.h'],
  touch: ['legacy_touch_driver', 'driver/touch_pad.h', 'use driver/touch_sens.h', 'driver/touch_sens.h'],
  adc: ['ADC', 'driver/adc.h', '`esp_adc/adc_oneshot.h` and `esp_adc/adc_continuous.h` for oneshot mode and continuous mode drivers respectively', 'esp_adc/adc_oneshot.h, esp_adc/adc_continuous.h'],
} as const;
export type Part = keyof typeof PARTS;

const used = perChip(() => new Map<Part, boolean>());
/** The program begins to use the old (or the new) driver of a part. A real board tells it before app_main() runs. */
export function driverOf(m: Machine, part: Part, old: boolean): void {
  const all = used(m);
  const before = all.get(part);
  if (before === old) return;
  const [tag, header, words, other] = PARTS[part];
  if (before !== undefined) {
    log(m, 1, tag, part === 'touch' ? "CONFLICT! The new touch driver can't work along with the legacy touch driver" : 'CONFLICT! driver_ng is not allowed to be used with the legacy driver');
    m.stop(`Bu program aynı parçanın hem eski hem yeni sürücüsünü kullanıyor (${header} ve ${other}). Gerçek kart bu programla hiç başlamaz. Yalnız yenisini kullan.`, `This program uses the old and the new driver of the same part (${header} and ${other}). A real board does not even start with it. Use only the new one.`);
  }
  all.set(part, old);
  if (!old) return;
  log(m, 2, tag, `legacy ${part === 'touch' ? 'touch ' : ''}driver is deprecated, please migrate to ${words}`);
  m.world.note(`old ${part}`, `${header} eski bir sürücü: ESP-IDF 5.5'te daha var ama kaldırılacak. Yeni programlarda ${other} kullan.`, `${header} is an old driver: ESP-IDF 5.5 still has it, but it will go away. Use ${other} in new programs.`);
}
