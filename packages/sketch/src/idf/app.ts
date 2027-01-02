import type { Text } from '@coff/catalog';
import type { Board } from '../board.ts';
import type { Setting } from '../compile.ts';
import type { Library } from '../library.ts';
import { crew, TASKS } from '../tasks.ts';
import type { More } from '../units.ts';
import { WITH_ARDUINO, WITH_TASKS } from './index.ts';
import type { App } from './mode.ts';

const own = ({ files }: More): readonly { name: string; text: string }[] => files ?? [];
const bare = (text: string): string => text.replace(/\/\*[\s\S]*?\*\//g, '');
const defines = (text: string, name: string): boolean => new RegExp(`^[ \\t]*(?:extern[ \\t]+"C"[ \\t]*\\{?[ \\t]*)?void[ \\t]+${name}[ \\t]*\\(`, 'm').test(bare(text));

/** Whether a program for an ESP32 is written for ESP-IDF: it has app_main() and no setup(). */
export function isApp(source: string, more: More = {}): boolean {
  if (!source.includes('app_main') && !own(more).some((f) => f.text.includes('app_main'))) return false;
  const all = [source, ...own(more).filter((f) => /\.(c|cpp|cc|ino)$/i.test(f.name)).map((f) => f.text)];
  return all.some((t) => defines(t, 'app_main')) && !all.some((t) => defines(t, 'setup'));
}

/** What `Kconfig` files of the project offer, with the values that hold when nobody chooses: `config BLINK_GPIO`, and below it `default 8 if IDF_TARGET_ESP32C3`. */
function offers(more: More, macros: Record<string, string>): Record<string, string> {
  const found: Record<string, string> = {};
  const holds = (rule: string): boolean => rule.split('||').some((any) => any.split('&&').every((word) => {
    const [, no, name] = /^[\s(]*(!?)\s*(\w+)[\s)]*$/.exec(word) ?? [];
    return !!name && !!no !== (`CONFIG_${name}` in macros || `CONFIG_${name}` in found);
  }));
  for (const { text } of own(more).filter((f) => /(^|\/)Kconfig(\.projbuild)?$/.test(f.name))) {
    for (const block of text.split(/^[ \t]*(?=(?:config|choice|menu|endmenu|endchoice|if|endif)\b)/m)) {
      const [, name] = /^config[ \t]+(\w+)/.exec(block) ?? [];
      const need = /^[ \t]*depends on[ \t]+(.+?)[ \t]*$/m.exec(block)?.[1];
      // A choice names the one of its entries that holds.
      const first = block.startsWith('choice');
      if ((!name && !first) || (need && !holds(need))) continue;
      const value = [...block.matchAll(/^[ \t]*default[ \t]+("(?:[^"\\]|\\.)*"|\S+)(?:[ \t]+if[ \t]+(.+?))?[ \t]*$/gm)].find(([, , rule]) => !rule || holds(rule))?.[1];
      if (value === undefined || value === 'n') continue;
      if (first) found[`CONFIG_${value}`] = '1';
      else found[`CONFIG_${name}`] = value === 'y' ? '1' : value;
    }
  }
  return found;
}

/** The settings of a project: `sdkconfig` holds all of them, `sdkconfig.defaults` only those that somebody chose. */
function choices(more: More, macros: Record<string, string>): Record<string, string> {
  const found = offers(more, macros);
  for (const name of ['sdkconfig.defaults', 'sdkconfig']) {
    const text = own(more).find((f) => f.name === name)?.text ?? '';
    for (const [, key, value] of text.matchAll(/^[ \t]*(CONFIG_\w+)[ \t]*=[ \t]*(.*?)[ \t]*$/gm)) {
      if (value === 'n') delete found[key!];
      else found[key!] = value === 'y' ? '1' : value!;
    }
  }
  return found;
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
};
/** Names of Arduino for which there is nothing of the same kind. */
const GONE = ['noTone', 'pulseIn', 'pulseInLong', 'shiftOut', 'shiftIn', 'digitalPinToInterrupt', 'randomSeed', 'map', 'constrain', 'radians', 'degrees', 'bitRead', 'lowByte', 'highByte', 'analogReadMilliVolts', 'analogReadResolution', 'analogWriteResolution', 'touchRead', 'dacWrite', 'rgbLedWrite', 'neopixelWrite', 'ledcAttach', 'ledcWrite', 'ledcSetup', 'ledcAttachPin', 'ledcFade', 'yield', 'Serial1', 'Serial2', 'HIGH', 'LOW', 'INPUT', 'OUTPUT', 'INPUT_PULLUP', 'LED_BUILTIN', 'BUILTIN_LED'];
const LEVEL: Record<string, string> = { HIGH: '1', LOW: '0', INPUT: 'GPIO_MODE_INPUT', OUTPUT: 'GPIO_MODE_OUTPUT', INPUT_PULLUP: 'GPIO_PULLUP_ENABLE', LED_BUILTIN: 'GPIO_NUM_2', BUILTIN_LED: 'GPIO_NUM_2' };
const AWAY: Record<string, Text> = Object.fromEntries([
  ...Object.entries({ ...INSTEAD, ...LEVEL }).map(([name, other]) => [name, { tr: `"${name}" Arduino'ya aittir. app_main() ile başlayan bir ESP-IDF programında şöyle yazılır: ${other}`, en: `"${name}" belongs to Arduino. A program for ESP-IDF, which starts with app_main(), has this in its place: ${other}` }] as const),
  ...GONE.filter((name) => !(name in LEVEL)).map((name) => [name, { tr: `"${name}" Arduino'ya aittir ve app_main() ile başlayan bir ESP-IDF programında yoktur. Arduino ile yazmak istersen setup() ve loop() kullan.`, en: `"${name}" belongs to Arduino, and a program for ESP-IDF, which starts with app_main(), does not have it. Use setup() and loop() to write it for Arduino.` }] as const),
]);

const LEVELS = ['NONE', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'VERBOSE'];
/** A level of messages out of the settings: as a number, or as the one that was chosen. */
const levelIn = (set: Record<string, string>, which: 'DEFAULT' | 'MAXIMUM'): number | undefined => {
  const named = LEVELS.findIndex((l) => set[`CONFIG_LOG_${which}_LEVEL_${l}`]);
  const number = Number(set[`CONFIG_LOG_${which}_LEVEL`] ?? NaN);
  return named >= 0 ? named : Number.isNaN(number) ? undefined : number;
};

/** How a program with app_main() is read, and what its settings say. */
export function appSetting(source: string, more: More, { always, macros, hints }: Board): { app: App; setting: Pick<Setting, 'always' | 'entry' | 'over' | 'away' | 'macros' | 'names' | 'plain' | 'hints' | 'folders'> } {
  const set = choices(more, macros);
  const texts = [source, ...own(more).map((f) => f.text)];
  const hertz = Math.max(1, Number(set['CONFIG_FREERTOS_HZ'] ?? 100) || 100);
  const log = levelIn(set, 'DEFAULT') ?? 3;
  // A file may ask for more messages before it includes esp_log.h.
  const wanted = texts.flatMap((t) => [...t.matchAll(/^[ \t]*#[ \t]*define[ \t]+LOG_LOCAL_LEVEL[ \t]+\(?(?:ESP_LOG_)?(\w+)/gm)].map(([, l]) => (LEVELS.includes(l!) ? LEVELS.indexOf(l!) : Number(l) || 0)));
  const app: App = { hertz, log, most: Math.max(log, levelIn(set, 'MAXIMUM') ?? 0, ...wanted), stack: Number(set['CONFIG_ESP_MAIN_TASK_STACK_SIZE'] ?? 3584) || 3584 };
  const arduino = texts.some((t) => /^[ \t]*#[ \t]*include[ \t]*[<"]Arduino\.h[>"]/m.test(t));
  const ticks: Library = {
    ...TASKS,
    homes: arduino ? WITH_ARDUINO : WITH_TASKS,
    functions: { ...TASKS.functions, 'uint32_t pdMS_TO_TICKS(uint32_t ms)': (_m, ms: number) => Math.floor((ms * hertz) / 1000), 'uint32_t pdTICKS_TO_MS(uint32_t ticks)': (_m, n: number) => Math.floor((n * 1000) / hertz) },
    constants: { ...TASKS.constants, configTICK_RATE_HZ: hertz, portTICK_PERIOD_MS: ['unsigned long', Math.floor(1000 / hertz)], portTICK_RATE_MS: ['unsigned long', Math.floor(1000 / hertz)] },
  };
  return {
    app,
    setting: {
      // The last one that brings a name wins.
      always: [...always.filter((l) => l !== TASKS), ticks],
      entry: 'app_main',
      // The others go on when app_main() is over.
      over: (m) => crew(m).end(crew(m).now),
      ...(!arduino && { away: AWAY, names: {} }),
      macros: { ...(arduino ? macros : Object.fromEntries(Object.entries(macros).filter(([name]) => !/^(ARDUINO|LED_BUILTIN$|BUILTIN_LED$|RGB_BUILTIN$|PIN_)/.test(name)))), ...set },
      hints,
      folders: true,
      plain: !texts.slice(0, 1).some((t) => /\bextern\s+"C"|\bstd::|\bclass\s+\w+|\bnullptr\b|\btemplate\s*<|\bnamespace\s/.test(bare(t))),
    },
  };
}
