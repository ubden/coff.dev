import type { Library } from '../library.ts';
import { ABSENT } from './absent.ts';
import { ABSENT_MORE } from './absent-more.ts';
import { CALIBRATION, OLD, OLD_CALIBRATION, ONCE } from './adc.ts';
import { SAMPLES } from './adc-continuous.ts';
import { BUTTON } from './button.ts';
import { ASSERT, ATOMIC, HOOKS, LOCALE, LOCKS, STRINGS } from './c-std.ts';
import { CLOCKS } from './chips.ts';
import { DAC_ONCE, DAC_TYPES } from './dac.ts';
import { DAC_STREAM } from './dac-continuous.ts';
import { DAC_COSINE } from './dac-cosine.ts';
import { DEDICATED } from './dedicated.ts';
import { UNISTD } from './descriptors.ts';
import { BUNDLE, TLS } from './dial.ts';
import { ERRNO } from './errno.ts';
import { EVENT } from './event.ts';
import { GPTIMER } from './gptimer.ts';
import { HTTP } from './http.ts';
import { MQTT } from './mqtt.ts';
import { KNOB } from './knob.ts';
import { I2C_MASTER, I2C_OLD } from './i2c.ts';
import { I2S_COMMON, I2S_PDM, I2S_STD } from './i2s.ts';
import { LCD_COMMANDS, LCD_GC9A01, LCD_ILI9341, LCD_IO, LCD_OPS, LCD_SH1107, LCD_TYPES, LCD_VENDOR } from './lcd.ts';
import { PWM } from './ledc.ts';
import { MCPWM, MCPWM_TYPES } from './mcpwm.ts';
import { NETIF } from './netif.ts';
import { NVS } from './nvs.ts';
import { OLD_DAC } from './old-dac.ts';
import { OLD_MCPWM } from './old-mcpwm.ts';
import { OLD_PCNT } from './old-pcnt.ts';
import { OLD_RMT } from './old-rmt.ts';
import { OLD_TOUCH } from './old-touch.ts';
import { OLD_TIMER } from './old-timer.ts';
import { ONEWIRE, THERMOMETER } from './onewire.ts';
import { SD_POWER, SD_TYPES, SDMMC, SDMMC_CMD, SDMMC_TYPES, SDSPI } from './card.ts';
import { CONNECT } from './connect.ts';
import { ADDR_FROM_STDIN, EXAMPLE_UTILS, TLS_CRYPTO } from './example-parts.ts';
import { UART_VFS, VFS_DEV } from './uart-vfs.ts';
import { UART_WAKEUP } from './uart-wakeup.ts';
import { DIRENT } from './dirent.ts';
import { FAT } from './fat.ts';
import { FLAGS, OPENS, PATHS } from './files.ts';
import { SPIFFS_IDF } from './spiffs.ts';
import { STAT } from './stat.ts';
import { VFS } from './vfs.ts';
import { BASE64_ARDUINO, BASE64_C, CRC, MBED_ERROR, MD5_C, MD_C, ROM_CRC, ROM_MD5, SHA1_C, SHA256_C } from './crypto.ts';
import { CJSON } from './json.ts';
import { LITTLEFS_IDF } from './littlefs.ts';
import { PARTITION } from './partition.ts';
import { MDNS_COMPONENT } from './mdns.ts';
import { PING } from './ping.ts';
import { PM } from './pm.ts';
import { REFUSED } from './refused.ts';
import { NETIF_SNTP, SNTP } from './sntp.ts';
import { GPIO, GPIO_PARTS, REGISTERS } from './pins.ts';
import { INET, LWIP_ERR, LWIP_SYS, NETDB, SOCKETS } from './sockets.ts';
import { PCNT, PCNT_TYPES } from './pcnt.ts';
import { RINGBUF } from './ringbuf.ts';
import { RMT_TYPES } from './rmt-line.ts';
import { RMT_RX } from './rmt-rx.ts';
import { RMT_COMMON, RMT_ENCODERS, RMT_TX } from './rmt-tx.ts';
import { RTC_IO } from './rtc-io.ts';
import { OLD_SDM, SDM } from './sdm.ts';
import { SERVO } from './servo.ts';
import { SPI_BUS, SPI_MASTER } from './spi.ts';
import { STRIP } from './strip.ts';
import { CHIP_INFO, CPU, FLASH, HEAP, INTERRUPTS, LOG, MAC, PSRAM, RANDOM, ROM, SYSTEM, TIMER, VERSIONS } from './system.ts';
import { OLD_TEMPERATURE, TEMPERATURE } from './temperature.ts';
import { TOUCH } from './touch.ts';
import { UART } from './uart.ts';
import { WIFI, WIFI_TYPES } from './wifi.ts';

/** Only chips of Espressif have these. */
const here = (lib: Library): Library => ({ ...lib, instead: { avr: '', esp8266: '', rp2040: '', other: '' } });
/** One header that brings it, and others that include this one. */
const under = (lib: Library, first: string, ...names: string[]): Record<string, Library> => ({ [first]: here(lib), ...Object.fromEntries(names.map((name) => [name, here({ needs: [first] })])) });
const empty = (...names: string[]): Record<string, Library> => Object.fromEntries(names.map((name) => [name, here({})]));

/** Parts of ESP-IDF that are not here yet, with what does the same in an Arduino sketch. */
const LATER: [headers: string, tr: string, en: string][] = [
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
  // These come first: a header that is here wins over the message that it is not.
  ...later,
  ...ABSENT,
  ...ABSENT_MORE,
  ...REFUSED,
  ...under(GPIO, 'driver/gpio.h', 'hal/gpio_types.h', 'soc/gpio_num.h'),
  ...under(GPIO_PARTS, 'esp_private/gpio.h'),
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
  ...under(I2S_COMMON, 'driver/i2s_common.h', 'driver/i2s_types.h', 'hal/i2s_types.h'),
  ...under(I2S_STD, 'driver/i2s_std.h'),
  ...under(I2S_PDM, 'driver/i2s_pdm.h'),
  ...under(SPI_BUS, 'driver/spi_common.h', 'hal/spi_types.h'),
  ...under(SPI_MASTER, 'driver/spi_master.h'),
  ...under(LCD_TYPES, 'esp_lcd_types.h'),
  ...under(LCD_IO, 'esp_lcd_panel_io.h', 'esp_lcd_io_spi.h', 'esp_lcd_io_i2c.h'),
  ...under(LCD_OPS, 'esp_lcd_panel_ops.h'),
  ...under(LCD_VENDOR, 'esp_lcd_panel_vendor.h', 'esp_lcd_panel_dev.h', 'esp_lcd_panel_st7789.h', 'esp_lcd_panel_ssd1306.h'),
  ...under(LCD_COMMANDS, 'esp_lcd_panel_commands.h'),
  ...under(LCD_ILI9341, 'esp_lcd_ili9341.h'),
  ...under(LCD_GC9A01, 'esp_lcd_gc9a01.h'),
  ...under(LCD_SH1107, 'esp_lcd_sh1107.h'),
  ...under(CLOCKS, 'esp_private/esp_clk.h'),
  ...under(GPTIMER, 'driver/gptimer.h', 'driver/gptimer_types.h', 'hal/timer_types.h'),
  ...under(PCNT_TYPES, 'hal/pcnt_types.h'),
  ...under(PCNT, 'driver/pulse_cnt.h'),
  ...under(MCPWM_TYPES, 'hal/mcpwm_types.h'),
  ...under(MCPWM, 'driver/mcpwm_prelude.h', 'driver/mcpwm_types.h', 'driver/mcpwm_timer.h', 'driver/mcpwm_oper.h', 'driver/mcpwm_cmpr.h', 'driver/mcpwm_gen.h', 'driver/mcpwm_fault.h', 'driver/mcpwm_sync.h', 'driver/mcpwm_cap.h'),
  ...under(RMT_TYPES, 'driver/rmt_types.h', 'hal/rmt_types.h'),
  ...under(RMT_COMMON, 'driver/rmt_common.h'),
  ...under(RMT_ENCODERS, 'driver/rmt_encoder.h'),
  ...under(RMT_TX, 'driver/rmt_tx.h'),
  ...under(RMT_RX, 'driver/rmt_rx.h'),
  ...under(OLD_TIMER, 'driver/timer.h', 'driver/timer_types_legacy.h'),
  ...under(OLD_PCNT, 'driver/pcnt.h', 'driver/pcnt_types_legacy.h'),
  ...under(OLD_MCPWM, 'driver/mcpwm.h', 'driver/mcpwm_types_legacy.h'),
  ...under(OLD_RMT, 'driver/rmt.h', 'driver/rmt_types_legacy.h'),
  ...under(RINGBUF, 'freertos/ringbuf.h'),
  ...under(DAC_TYPES, 'driver/dac_types.h', 'hal/dac_types.h'),
  ...under(DAC_ONCE, 'driver/dac_oneshot.h'),
  ...under(DAC_COSINE, 'driver/dac_cosine.h'),
  ...under(DAC_STREAM, 'driver/dac_continuous.h'),
  ...under(OLD_DAC, 'driver/dac.h', 'driver/dac_types_legacy.h'),
  ...under(SDM, 'driver/sdm.h', 'hal/sdm_types.h'),
  ...under(OLD_SDM, 'driver/sigmadelta.h', 'driver/sigmadelta_types_legacy.h'),
  ...under(TEMPERATURE, 'driver/temperature_sensor.h'),
  ...under(OLD_TEMPERATURE, 'driver/temp_sensor.h', 'driver/temp_sensor_types_legacy.h'),
  ...under(RTC_IO, 'driver/rtc_io.h', 'hal/rtc_io_types.h'),
  ...under(BUTTON, 'iot_button.h', 'button_gpio.h', 'button_types.h'),
  ...under(KNOB, 'iot_knob.h'),
  ...under(SERVO, 'iot_servo.h'),
  ...under(SAMPLES, 'esp_adc/adc_continuous.h'),
  ...under(DEDICATED, 'driver/dedic_gpio.h'),
  ...under(OLD_TOUCH, 'driver/touch_pad.h', 'driver/touch_sensor.h', 'driver/touch_sensor_common.h'),
  ...under(TOUCH, 'driver/touch_sens.h', 'driver/touch_sens_types.h', 'hal/touch_sens_types.h'),
  ...under(NVS, 'nvs.h', 'nvs_flash.h'),
  ...under(STRIP, 'led_strip.h'),
  ...under(ONEWIRE, 'onewire_bus.h', 'onewire_device.h', 'onewire_types.h', 'onewire_cmd.h', 'onewire_crc.h', 'onewire_bus_impl_rmt.h', 'onewire_bus_impl_uart.h'),
  ...under(THERMOMETER, 'ds18b20.h', 'ds18b20_types.h'),
  ...under(EVENT, 'esp_event.h', 'esp_event_base.h'),
  ...under(NETIF, 'esp_netif.h', 'esp_netif_types.h', 'esp_netif_ip_addr.h', 'esp_netif_defaults.h'),
  ...under(WIFI_TYPES, 'esp_wifi_types.h', 'esp_wifi_types_generic.h', 'esp_interface.h'),
  ...under(WIFI, 'esp_wifi.h', 'esp_wifi_default.h', 'esp_wifi_netif.h', 'esp_wifi_ap_get_sta_list.h'),
  ...under(ERRNO, 'errno.h', 'sys/errno.h'),
  ...under({ ...UNISTD, functions: { ...UNISTD.functions, ...PATHS } }, 'unistd.h', 'sys/unistd.h'),
  ...under({ functions: OPENS, constants: { ...FLAGS, O_NONBLOCK: 0x4000, O_ACCMODE: 3, F_GETFL: 3, F_SETFL: 4 }, needs: ['errno.h'] }, 'fcntl.h', 'sys/fcntl.h'),
  ...under(STAT, 'sys/stat.h'),
  ...under(DIRENT, 'dirent.h', 'sys/dirent.h'),
  ...under(VFS, 'esp_vfs.h'),
  ...under(SPIFFS_IDF, 'esp_spiffs.h'),
  ...under(LITTLEFS_IDF, 'esp_littlefs.h'),
  ...under(PARTITION, 'esp_partition.h'),
  ...under(FAT, 'esp_vfs_fat.h', 'wear_levelling.h', 'ff.h'),
  ...under(SD_TYPES, 'sd_protocol_types.h'),
  ...under(SDMMC_CMD, 'sdmmc_cmd.h'),
  ...under(SD_POWER, 'sd_pwr_ctrl_by_on_chip_ldo.h'),
  ...under(SDSPI, 'driver/sdspi_host.h'),
  ...under(SDMMC_TYPES, 'driver/sdmmc_types.h', 'driver/sdmmc_default_configs.h'),
  ...under(SDMMC, 'driver/sdmmc_host.h', 'driver/sdmmc_defs.h'),
  ...under(INET, 'lwip/inet.h', 'arpa/inet.h', 'lwip/ip_addr.h', 'lwip/ip4_addr.h', 'lwip/def.h'),
  ...under(SOCKETS, 'lwip/sockets.h', 'sys/socket.h', 'netinet/in.h', 'netinet/tcp.h', 'sys/select.h'),
  ...under(NETDB, 'lwip/netdb.h', 'netdb.h', 'lwip/dns.h'),
  ...under(LWIP_ERR, 'lwip/err.h'),
  ...under(LWIP_SYS, 'lwip/sys.h', 'lwip/opt.h', 'lwip/init.h', 'lwip/tcpip.h', 'lwip/netif.h'),
  ...under(HTTP, 'esp_http_client.h'),
  ...under(MQTT, 'mqtt_client.h'),
  ...under(SNTP, 'esp_sntp.h', 'lwip/apps/sntp.h'),
  ...under(NETIF_SNTP, 'esp_netif_sntp.h'),
  ...under(MDNS_COMPONENT, 'mdns.h'),
  ...under(CJSON, 'cJSON.h'),
  ...under(PING, 'ping/ping_sock.h'),
  ...under(CONNECT, 'protocol_examples_common.h'),
  ...under(EXAMPLE_UTILS, 'protocol_examples_utils.h'),
  ...under(ADDR_FROM_STDIN, 'addr_from_stdin.h'),
  ...under(TLS_CRYPTO, 'esp_tls_crypto.h'),
  ...under(UART_VFS, 'driver/uart_vfs.h'),
  ...under(UART_WAKEUP, 'driver/uart_wakeup.h'),
  ...under(VFS_DEV, 'esp_vfs_dev.h'),
  ...under(BASE64_C, 'mbedtls/base64.h'),
  ...under(SHA256_C, 'mbedtls/sha256.h'),
  ...under(SHA1_C, 'mbedtls/sha1.h'),
  ...under(MD5_C, 'mbedtls/md5.h'),
  ...under(MD_C, 'mbedtls/md.h'),
  ...under(MBED_ERROR, 'mbedtls/error.h'),
  ...under(ROM_MD5, 'esp_rom_md5.h'),
  ...under(ROM_CRC, 'esp_rom_crc.h', 'rom/crc.h', 'esp32/rom/crc.h'),
  ...under(CRC, 'esp_crc.h'),
  ...under(BASE64_ARDUINO, 'base64.h'),
  ...under(TLS, 'esp_tls.h', 'esp_tls_errors.h'),
  ...under(BUNDLE, 'esp_crt_bundle.h'),
  'sys/time.h': here({ needs: ['time.h'] }),
  ...under(BITS, 'esp_bit_defs.h'),
  ...empty('sdkconfig.h', 'esp_attr.h', 'esp_types.h', 'esp_efuse.h', 'esp_compiler.h', 'esp_macros.h', 'soc/soc_caps.h', 'esp32-hal-gpio.h', 'esp32-hal-timer.h', 'rom/rtc.h', 'rom/gpio.h', 'esp_rom_gpio.h', 'freertos/portmacro.h', 'freertos/FreeRTOSConfig.h', 'freertos/stream_buffer.h', 'freertos/message_buffer.h', 'freertos/idf_additions.h', 'freertos/portable.h', 'esp_assert.h', 'sys/types.h', 'sys/param.h', 'sys/cdefs.h', 'memory.h', 'malloc.h', 'stdnoreturn.h', 'stdalign.h', 'iso646.h'),
  ...under(ASSERT, 'assert.h'),
  ...under(ATOMIC, 'stdatomic.h'),
  ...under(LOCALE, 'locale.h'),
  ...under(STRINGS, 'strings.h'),
  ...under(LOCKS, 'sys/lock.h'),
  ...under(PM, 'esp_pm.h'),
  ...under(HOOKS, 'esp_freertos_hooks.h'),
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
export const WITH_TASKS = homes('errno.h', 'esp_bit_defs.h', 'esp_cpu.h', 'esp_heap_caps.h', 'esp_rom_sys.h', 'esp_system.h', 'esp_timer.h');
/** What `Arduino.h` brings along: esp32-hal.h includes them. */
export const WITH_ARDUINO = { ...WITH_TASKS, ...homes('esp_log.h', 'driver/gpio.h', 'driver/rtc_io.h', 'soc/soc.h') };
