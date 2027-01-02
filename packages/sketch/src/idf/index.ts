import type { Library } from '../library.ts';
import { CALIBRATION, OLD, OLD_CALIBRATION, ONCE } from './adc.ts';
import { I2C_MASTER, I2C_OLD } from './i2c.ts';
import { PWM } from './ledc.ts';
import { NVS } from './nvs.ts';
import { GPIO, REGISTERS } from './pins.ts';
import { STRIP } from './strip.ts';
import { CHIP_INFO, CPU, FLASH, HEAP, INTERRUPTS, LOG, MAC, PSRAM, RANDOM, ROM, SYSTEM, TIMER, VERSIONS } from './system.ts';
import { UART } from './uart.ts';

/** Only chips of Espressif have these. */
const here = (lib: Library): Library => ({ ...lib, instead: { avr: '', esp8266: '', rp2040: '', other: '' } });
/** One header that brings it, and others that include this one. */
const under = (lib: Library, first: string, ...names: string[]): Record<string, Library> => ({ [first]: here(lib), ...Object.fromEntries(names.map((name) => [name, here({ needs: [first] })])) });
const empty = (...names: string[]): Record<string, Library> => Object.fromEntries(names.map((name) => [name, here({})]));

/** Parts of ESP-IDF that are not here yet, with what does the same in an Arduino sketch. */
const LATER: [headers: string, tr: string, en: string][] = [
  ['driver/spi_master.h driver/spi_common.h driver/sdspi_host.h driver/sdmmc_host.h', 'SPI.h', 'SPI.h'],
  ['esp_event.h esp_netif.h esp_netif_ip_addr.h esp_eth.h protocol_examples_common.h wifi_provisioning/manager.h', 'WiFi.h', 'WiFi.h'],
  ['lwip/sockets.h lwip/netdb.h lwip/err.h lwip/sys.h lwip/inet.h lwip/ip_addr.h esp_tls.h', 'WiFiClient.h ya da WiFiUdp.h', 'WiFiClient.h or WiFiUdp.h'],
  ['esp_http_client.h esp_crt_bundle.h', 'HTTPClient.h', 'HTTPClient.h'],
  ['esp_https_ota.h esp_ota_ops.h', 'ArduinoOTA.h', 'ArduinoOTA.h'],
  ['mqtt_client.h', 'PubSubClient.h', 'PubSubClient.h'],
  ['esp_sntp.h esp_netif_sntp.h', 'configTime()', 'configTime()'],
  ['mdns.h', 'ESPmDNS.h', 'ESPmDNS.h'],
  ['esp_vfs.h esp_vfs_fat.h esp_spiffs.h esp_littlefs.h esp_partition.h sdmmc_cmd.h', 'LittleFS.h ya da SD.h', 'LittleFS.h or SD.h'],
  ['esp_lcd_panel_io.h esp_lcd_panel_ops.h esp_lcd_panel_vendor.h esp_lcd_types.h esp_lvgl_port.h', 'TFT_eSPI.h ya da Adafruit_GFX.h', 'TFT_eSPI.h or Adafruit_GFX.h'],
  ['driver/pulse_cnt.h driver/pcnt.h', 'attachInterrupt()', 'attachInterrupt()'],
  ['driver/gptimer.h driver/timer.h', 'timerBegin() ya da esp_timer.h', 'timerBegin() or esp_timer.h'],
  ['driver/dac_oneshot.h driver/dac_cosine.h driver/dac_continuous.h driver/dac.h', 'dacWrite()', 'dacWrite()'],
  ['driver/touch_pad.h driver/touch_sensor.h driver/touch_sens.h touch_element/touch_button.h', 'touchRead()', 'touchRead()'],
  ['driver/temperature_sensor.h', '', ''],
  ['esp_adc/adc_continuous.h', 'adc_oneshot.h ya da analogRead()', 'adc_oneshot.h or analogRead()'],
  ['nimble/nimble_port.h host/ble_hs.h esp_bt.h esp_bt_main.h esp_gap_ble_api.h esp_gatts_api.h', 'NimBLEDevice.h ya da BLEDevice.h', 'NimBLEDevice.h or BLEDevice.h'],
  ['esp_console.h linenoise/linenoise.h argtable3/argtable3.h', 'getchar() ya da fgets()', 'getchar() or fgets()'],
];
const later = Object.fromEntries(
  LATER.flatMap(([headers, tr, en]) =>
    headers.split(' ').map((name) => {
      const lacks: Library['lacks'] = (macros) =>
        macros['ESP32'] ? { tr: `"${name}" ESP-IDF'nin bir bölümü ve burada henüz yok.${tr && ` Bir Arduino programında aynı işi şu görür: ${tr}.`}`, en: `"${name}" is a part of ESP-IDF that is not here yet.${en && ` In an Arduino sketch this does the same: ${en}.`}` } : undefined;
      return [name, here({ lacks })];
    }),
  ),
);

/** BIT0 to BIT31. BIT(n) is a macro. */
const BITS: Library = { constants: Object.fromEntries(Array.from({ length: 32 }, (_, n) => [`BIT${n}`, ['unsigned long', 2 ** n]])) };

/** The headers of ESP-IDF, the kit of the chip maker that the Arduino core for the ESP32 stands on. */
export const IDF: Record<string, Library> = {
  ...under(GPIO, 'driver/gpio.h', 'hal/gpio_types.h', 'soc/gpio_num.h'),
  ...under(REGISTERS, 'soc/soc.h', 'soc/gpio_reg.h', 'soc/rtc_cntl_reg.h'),
  ...under(LOG, 'esp_log.h', 'esp32-hal-log.h', 'esp_check.h'),
  ...under(TIMER, 'esp_timer.h'),
  ...under(SYSTEM, 'esp_system.h'),
  ...under(VERSIONS, 'esp_idf_version.h'),
  ...under(CHIP_INFO, 'esp_chip_info.h'),
  ...under(MAC, 'esp_mac.h'),
  ...under(RANDOM, 'esp_random.h'),
  ...under(ROM, 'esp_rom_sys.h', 'rom/ets_sys.h', 'esp32/rom/ets_sys.h'),
  ...under(HEAP, 'esp_heap_caps.h'),
  ...under(PSRAM, 'esp_psram.h', 'esp32/spiram.h'),
  ...under(FLASH, 'esp_flash.h', 'esp_spi_flash.h', 'spi_flash_mmap.h'),
  ...under(CPU, 'esp_cpu.h'),
  ...under(INTERRUPTS, 'esp_intr_alloc.h'),
  ...under(PWM, 'driver/ledc.h'),
  ...under(ONCE, 'esp_adc/adc_oneshot.h', 'hal/adc_types.h'),
  ...under(CALIBRATION, 'esp_adc/adc_cali.h', 'esp_adc/adc_cali_scheme.h'),
  ...under(OLD, 'driver/adc.h'),
  ...under(OLD_CALIBRATION, 'esp_adc_cal.h'),
  ...under(UART, 'driver/uart.h'),
  ...under(I2C_MASTER, 'driver/i2c_master.h', 'driver/i2c_types.h'),
  ...under(I2C_OLD, 'driver/i2c.h'),
  ...under(NVS, 'nvs.h', 'nvs_flash.h'),
  ...under(STRIP, 'led_strip.h'),
  ...later,
  ...under(BITS, 'esp_bit_defs.h'),
  ...empty('sdkconfig.h', 'esp_attr.h', 'esp_types.h', 'esp_efuse.h', 'esp_compiler.h', 'esp_macros.h', 'soc/soc_caps.h', 'esp32-hal-gpio.h', 'esp32-hal-timer.h', 'rom/rtc.h', 'rom/gpio.h', 'esp_rom_gpio.h', 'freertos/portmacro.h', 'freertos/FreeRTOSConfig.h', 'freertos/stream_buffer.h', 'freertos/message_buffer.h', 'freertos/idf_additions.h', 'freertos/portable.h', 'esp_pm.h', 'esp_assert.h'),
};

/** Everything that a header gives a name to. */
const namesIn = ({ functions = {}, constants = {}, code = '' }: Library): string[] => [
  ...Object.keys(functions).map((t) => /(\w+)\(/.exec(t)![1]!),
  ...Object.keys(constants),
  ...[...code.matchAll(/\btypedef\b[^;{]*?\(\*(\w+)\)|\btypedef\b[^;{(]*?(\w+);|\bstruct (\w+) \{/g)].map((m) => (m[1] ?? m[2] ?? m[3])!),
];
/** Names of these headers, for what includes them on its own. */
const homes = (...headers: string[]): Record<string, string> => Object.fromEntries(headers.flatMap((h) => namesIn(IDF[h]!).map((name) => [name, h])));
/** What `freertos/FreeRTOS.h` brings along: portmacro.h includes them. */
export const WITH_TASKS = homes('esp_bit_defs.h', 'esp_cpu.h', 'esp_heap_caps.h', 'esp_rom_sys.h', 'esp_system.h', 'esp_timer.h');
/** What `Arduino.h` brings along: esp32-hal.h includes them. */
export const WITH_ARDUINO = { ...WITH_TASKS, ...homes('esp_log.h', 'driver/gpio.h', 'soc/soc.h') };
