import type { Text } from '@coff/catalog';
import type { Board } from '../board.ts';
import type { Setting } from '../compile.ts';
import type { Library } from '../library.ts';
import { crew, TASKS } from '../tasks.ts';
import type { More } from '../units.ts';
import { tableOf } from './areas.ts';
import { embed } from './embed.ts';
import { WITH_ARDUINO, WITH_TASKS } from './index.ts';
import { PARAM_MACROS } from './macros.ts';
import type { App } from './mode.ts';
import { settingsOf } from './settings.ts';
import { STATS, STATS_CONSTANTS, statsCode } from './task-stats.ts';
import { WATCHDOG } from './watchdog.ts';

const own = ({ files }: More): readonly { name: string; text: string }[] => files ?? [];
const bare = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '');
const defines = (text: string, name: string): boolean => new RegExp(`^[ \\t]*(?:extern[ \\t]+"C"[ \\t]*\\{?[ \\t]*)?void[ \\t]+${name}[ \\t]*\\(`, 'm').test(bare(text));

/** Whether a program for an ESP32 is written for ESP-IDF: it has app_main() and no setup(). */
export function isApp(source: string, more: More = {}): boolean {
  if (!source.includes('app_main') && !own(more).some((f) => f.text.includes('app_main'))) return false;
  const all = [source, ...own(more).filter((f) => /\.(c|cpp|cc|ino)$/i.test(f.name)).map((f) => f.text)];
  return all.some((t) => defines(t, 'app_main')) && !all.some((t) => defines(t, 'setup'));
}

/** What these names of Arduino are in ESP-IDF. */
const INSTEAD: Record<string, string> = {
  pinMode: 'gpio_set_direction(GPIO_NUM_2, GPIO_MODE_OUTPUT);',
  digitalWrite: 'gpio_set_level(GPIO_NUM_2, 1);',
  digitalRead: 'gpio_get_level(GPIO_NUM_0)',
  analogRead: 'adc_oneshot_read(unit, ADC_CHANNEL_6, &raw);',
  analogWrite: 'ledc_set_duty(LEDC_LOW_SPEED_MODE, LEDC_CHANNEL_0, 512);',
  delay: 'vTaskDelay(pdMS_TO_TICKS(1000));',
  delayMicroseconds: 'esp_rom_delay_us(10);',
  millis: 'esp_timer_get_time() / 1000',
  micros: 'esp_timer_get_time()',
  tone: 'ledc_set_freq(LEDC_LOW_SPEED_MODE, LEDC_TIMER_0, 440);',
  attachInterrupt: 'gpio_isr_handler_add(GPIO_NUM_0, handler, NULL);',
  detachInterrupt: 'gpio_isr_handler_remove(GPIO_NUM_0);',
  random: 'esp_random() % 100',
  Serial: 'printf("%d\\n", value);',
  ESP: 'esp_restart(); esp_get_free_heap_size()',
  Wire: 'i2c_master_transmit(device, data, size, -1);',
  SPI: 'spi_device_transmit(device, &transaction);',
  WiFi: 'esp_wifi_connect();',
  MDNS: 'mdns_hostname_set("coff");',
  configTime: 'esp_netif_sntp_init(&config);',
  LittleFS: 'fopen("/littlefs/a.txt", "r");',
  SPIFFS: 'fopen("/spiffs/a.txt", "r");',
  SD: 'fopen("/sdcard/a.txt", "r");',
  byte: 'uint8_t',
  word: 'uint16_t',
  boolean: 'bool',
  String: 'char text[32]; snprintf(text, sizeof(text), "%d", value);',
};
/** Names of Arduino for which there is nothing of the same kind. */
const GONE = ['noTone', 'pulseIn', 'pulseInLong', 'shiftOut', 'shiftIn', 'digitalPinToInterrupt', 'randomSeed', 'map', 'constrain', 'radians', 'degrees', 'bitRead', 'lowByte', 'highByte', 'analogReadMilliVolts', 'analogReadResolution', 'analogWriteResolution', 'touchRead', 'dacWrite', 'rgbLedWrite', 'neopixelWrite', 'ledcAttach', 'ledcWrite', 'ledcSetup', 'ledcAttachPin', 'ledcFade', 'yield', 'Serial1', 'Serial2', 'HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'LED_BUILTIN', 'BUILTIN_LED'];
const LEVEL: Record<string, string> = { HIGH: '1', LOW: '0', INPUT: 'GPIO_MODE_INPUT', OUTPUT: 'GPIO_MODE_OUTPUT', INPUT_PULLUP: 'GPIO_PULLUP_ENABLE', LED_BUILTIN: 'GPIO_NUM_2', BUILTIN_LED: 'GPIO_NUM_2' };
const AWAY: Record<string, Text> = Object.fromEntries([
  ...Object.entries({ ...INSTEAD, ...LEVEL }).map(([name, other]) => [name, { tr: `"${name}" Arduino'ya aittir. app_main() ile başlayan bir ESP-IDF programında şöyle yazılır: ${other}`, en: `"${name}" belongs to Arduino. A program for ESP-IDF, which starts with app_main(), has this in its place: ${other}` }] as const),
  ...GONE.filter((name) => !(name in LEVEL)).map((name) => [name, { tr: `"${name}" Arduino'ya aittir ve app_main() ile başlayan bir ESP-IDF programında yoktur. Arduino ile yazmak istersen setup() ve loop() kullan.`, en: `"${name}" belongs to Arduino, and a program for ESP-IDF, which starts with app_main(), does not have it. Use setup() and loop() to write it for Arduino.` }] as const),
]);

const LEVELS = ['NONE', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'VERBOSE'];
/** What of the macros of a board a program without Arduino does not see: its names for pins, and the settings of the core. Those of the chip and of the components stay. */
const ARDUINO = /^(ARDUINO|LED_BUILTIN$|BUILTIN_LED$|RGB_BUILTIN$|PIN_|CONFIG_(?!IDF_TARGET|EXAMPLE_|LITTLEFS_))/;

/** How a program with app_main() is read, and what its settings say. */
export function appSetting(source: string, more: More, { chip, sizes, always, macros, hints }: Board): { app: App; setting: Pick<Setting, 'sizes' | 'always' | 'entry' | 'over' | 'words' | 'away' | 'macros' | 'names' | 'plain' | 'hints' | 'folders'> } {
  const texts = [source, ...own(more).map((f) => f.text)];
  const arduino = texts.some((t) => /^[ \t]*#[ \t]*include[ \t]*[<"]Arduino\.h[>"]/m.test(t));
  const around = arduino ? macros : Object.fromEntries(Object.entries(macros).filter(([name]) => !ARDUINO.test(name)));
  const { set, macros: settings } = settingsOf(own(more), around, chip.model);
  const hertz = Math.max(1, Number(settings['CONFIG_FREERTOS_HZ']) || 100);
  const [log, most] = [Number(settings['CONFIG_LOG_DEFAULT_LEVEL']) || 0, Number(settings['CONFIG_LOG_MAXIMUM_LEVEL']) || 0];
  // A file may ask for more messages before it includes esp_log.h.
  const wanted = texts.flatMap((t) => [...t.matchAll(/^[ \t]*#[ \t]*define[ \t]+LOG_LOCAL_LEVEL[ \t]+\(?(?:ESP_LOG_)?(\w+)/gm)].map(([, l]) => (LEVELS.includes(l!) ? LEVELS.indexOf(l!) : Number(l) || 0)));
  const app: App = { hertz, log, most: Math.max(log, most, ...wanted), stack: Number(settings['CONFIG_ESP_MAIN_TASK_STACK_SIZE']) || 3584, mhz: Number(settings['CONFIG_ESP_DEFAULT_CPU_FREQ_MHZ']) || 160, flash: Number(/\d+/.exec(settings['CONFIG_ESPTOOLPY_FLASHSIZE'] ?? '')?.[0]) || 2, set, ...tableOf(set, own(more)) };
  const yes = (name: string): boolean => settings[`CONFIG_ESP_TASK_WDT_${name}`] === '1';
  if (yes('INIT')) app.dog = { ms: (Number(settings['CONFIG_ESP_TASK_WDT_TIMEOUT_S']) || 5) * 1000, cores: Number(yes('CHECK_IDLE_TASK_CPU0')) + 2 * Number(yes('CHECK_IDLE_TASK_CPU1')), panic: yes('PANIC') };
  const ticks: Library = {
    ...TASKS,
    homes: arduino ? WITH_ARDUINO : WITH_TASKS,
    code: `${TASKS.code}\nstruct esp_task_wdt_user_handle_s { int id; }; typedef esp_task_wdt_user_handle_s* esp_task_wdt_user_handle_t;\n${statsCode(settings['CONFIG_FREERTOS_VTASKLIST_INCLUDE_COREID'] === '1')}`,
    functions: { ...TASKS.functions, ...WATCHDOG, ...STATS, 'uint32_t pdMS_TO_TICKS(uint32_t ms)': (_m, ms: number) => Math.floor((ms * hertz) / 1000), 'uint32_t pdTICKS_TO_MS(uint32_t ticks)': (_m, n: number) => Math.floor((n * 1000) / hertz) },
    constants: { ...TASKS.constants, ...STATS_CONSTANTS, configTICK_RATE_HZ: hertz, portTICK_PERIOD_MS: ['unsigned long', Math.floor(1000 / hertz)], portTICK_RATE_MS: ['unsigned long', Math.floor(1000 / hertz)] },
  };
  return {
    app,
    setting: {
      sizes: { ...sizes, time: 8 },
      // The last one that brings a name wins.
      always: [...always.filter((l) => l !== TASKS), ticks],
      entry: 'app_main',
      // The others go on when app_main() is over.
      over: (m) => crew(m).end(crew(m).now),
      ...(!arduino && { away: AWAY, names: {} }),
      macros: { ...PARAM_MACROS, ...around, __FILE__: '"./main/main.c"', ...(set['CONFIG_LWIP_DHCP_GET_NTP_SRV'] && { LWIP_DHCP_GET_NTP_SRV: '1' }), ...settings },
      hints,
      folders: true,
      words: (tokens, say) => embed(tokens, own(more), say),
      plain: !texts.slice(0, 1).some((t) => /\bextern\s+"C"|\bstd::|\bclass\s+\w+|\bnullptr\b|\btemplate\s*<|\bnamespace\s/.test(bare(t))),
    },
  };
}
