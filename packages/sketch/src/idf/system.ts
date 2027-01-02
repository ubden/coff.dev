import { format, takes, toConsole, wait } from '../core.ts';
import { behind } from '../core-c.ts';
import { chars } from '../libraries/net-base.ts';
import { bytesAt, putAt } from '../libraries/store-bytes.ts';
import { background, forget } from '../libraries/tools-help.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { memory as bytes } from '../memory.ts';
import { extra, extraFree, extraSize, giveBack } from '../psram.ts';
import { askedFor, startAgain, wokenBy } from '../sleep.ts';
import { crew } from '../tasks.ts';
import type { Type } from '../types.ts';
import { megahertz } from './chips.ts';
import { textIn } from './kit.ts';
import { appOf, ERRORS, VERSION } from './mode.ts';
import { FIXED_MAC } from './packets.ts';

const { ESP_OK: OK, ESP_ERR_INVALID_ARG: WRONG, ESP_ERR_INVALID_STATE: STATE } = ERRORS;

/** Writes to the first serial line, which ESP-IDF opens with 115200 before the program begins. */
export const say = (m: Machine, text: string): void => void toConsole(m, text);
/** Milliseconds as the messages show them: the clock of FreeRTOS goes in steps. */
const stamp = (m: Machine): number => {
  const ms = m.time / 1000;
  const step = 1000 / (appOf(m)?.hertz ?? 1000);
  return Math.floor(Math.floor(ms / step) * step);
};
/** Name of an error, as esp_err_to_name gives it. */
export const errorName = (code: number): string => Object.entries(ERRORS).find(([, v]) => v === code)?.[0] ?? 'UNKNOWN ERROR';

// ---- esp_log.h

const LETTERS = ['', 'E', 'W', 'I', 'D', 'V'];
/** Levels that the program chose for single tags. '*' stands for all others. */
const levels = new WeakMap<Machine, Map<string, number>>();
const levelOf = (m: Machine, tag: string): number => {
  const own = levels.get(m);
  return own?.get(tag) ?? own?.get('*') ?? appOf(m)?.log ?? 0;
};
/** Is a message of this level written? If not it says why, where that is a surprise. */
function shown(m: Machine, tag: string, level: number): boolean {
  takes(m, 1, 0.5);
  const app = appOf(m);
  if (!app) {
    m.world.note('log quiet', 'ESP_LOGI ve benzeri satırlar bir Arduino programında görünmez: Araçlar menüsündeki "Core Debug Level" ayarı başta kapalıdır. Yazıyı görmek için Serial.println(…) ya da Serial.printf(…) kullan.', 'Lines with ESP_LOGI do not show up in an Arduino program: the setting "Core Debug Level" in the Tools menu is off at the start. Use Serial.println(…) or Serial.printf(…) to see the text.');
    return false;
  }
  if (level > app.most && level <= (levels.get(m)?.get(tag) ?? 0)) {
    m.world.note(`log ${level}`, `ESP_LOG${LETTERS[level]} satırları programa hiç girmez, esp_log_level_set onları açamaz. Dosyanın başına, #include "esp_log.h" satırından önce #define LOG_LOCAL_LEVEL ESP_LOG_VERBOSE yaz.`, `Lines with ESP_LOG${LETTERS[level]} are not in the program at all, so esp_log_level_set cannot switch them on. Write #define LOG_LOCAL_LEVEL ESP_LOG_VERBOSE at the top of the file, before #include "esp_log.h".`);
    return false;
  }
  return level <= app.most && level <= levelOf(m, tag);
}
export const line = (level: number) => (m: Machine, tag: string, pattern: string, ...values: unknown[]): void => {
  if (shown(m, tag, level)) say(m, `${LETTERS[level]} (${stamp(m)}) ${tag}: ${format(m, pattern, values)}\n`);
};
/** Bytes as a table: 16 in a line. */
const dump = (level: number, letters: boolean | 'both') => (m: Machine, tag: string, list: unknown, t: Type, count: number): void => {
  if (!shown(m, tag, level)) return;
  const all = bytesAt(m, list, t, count);
  const sign = (b: number): string => (b > 31 && b < 127 ? String.fromCharCode(b) : '.');
  for (let i = 0; i < all.length; i += 16) {
    const row = all.slice(i, i + 16);
    const hex = row.map((b) => b.toString(16).padStart(2, '0'));
    const text = letters === 'both' ? `0x${i.toString(16).padStart(8, '0')}  ${hex.slice(0, 8).join(' ').padEnd(23)}  ${hex.slice(8).join(' ').padEnd(23)}  |${row.map(sign).join('')}|` : letters ? String.fromCharCode(...row) : hex.join(' ');
    say(m, `${LETTERS[level]} (${stamp(m)}) ${tag}: ${text}\n`);
  }
};
const everyLevel = (make: (letter: string, level: number) => Functions): Functions => Object.assign({}, ...LETTERS.slice(1).map((l, i) => make(l, i + 1)));

export const LOG: Library = {
  functions: {
    ...everyLevel((letter, level) => Object.fromEntries(['ESP_LOG', 'ESP_EARLY_LOG', 'ESP_DRAM_LOG'].map((name) => [`void ${name}${letter}(text tag, text pattern, ...)`, line(level)]))),
    'void ESP_LOG_LEVEL(int level, text tag, text pattern, ...)': (m: Machine, level: number, tag: string, pattern: string, ...values: unknown[]) => line(level)(m, tag, pattern, ...values),
    'void ESP_LOG_LEVEL_LOCAL(int level, text tag, text pattern, ...)': (m: Machine, level: number, tag: string, pattern: string, ...values: unknown[]) => line(level)(m, tag, pattern, ...values),
    'void esp_log_write(int level, text tag, text pattern, ...)': (m: Machine, level: number, tag: string, pattern: string, ...values: unknown[]) => void (shown(m, tag, level) && say(m, format(m, pattern, values))),
    'void esp_log_writev(int level, text tag, text pattern, void* list)': (m: Machine, level: number, tag: string, pattern: string, list: unknown) => void (shown(m, tag, level) && say(m, format(m, pattern, behind(m, list)))),
    'void esp_log_level_set(text tag, int level)': (m: Machine, tag: string, level: number) => {
      const own = levels.get(m) ?? new Map<string, number>();
      // "*" is for everybody, also for those that had a level of their own.
      if (tag === '*') own.clear();
      levels.set(m, own.set(tag, level));
    },
    'int esp_log_level_get(text tag)': levelOf,
    'uint32_t esp_log_timestamp()': stamp,
    'uint32_t esp_log_early_timestamp()': (m: Machine) => Math.floor(m.time / 1000),
    'void ESP_LOG_BUFFER_HEX(text tag, any list, uint32_t count)': dump(3, false),
    'void ESP_LOG_BUFFER_CHAR(text tag, any list, uint32_t count)': dump(3, true),
    'void ESP_LOG_BUFFER_HEX_LEVEL(text tag, any list, uint32_t count, int level)': (m: Machine, tag: string, list: unknown, t: Type, count: number, level: number) => dump(level, false)(m, tag, list, t, count),
    'void ESP_LOG_BUFFER_CHAR_LEVEL(text tag, any list, uint32_t count, int level)': (m: Machine, tag: string, list: unknown, t: Type, count: number, level: number) => dump(level, true)(m, tag, list, t, count),
    'void ESP_LOG_BUFFER_HEXDUMP(text tag, any list, uint32_t count, int level)': (m: Machine, tag: string, list: unknown, t: Type, count: number, level: number) => dump(level, 'both')(m, tag, list, t, count),
  },
  constants: Object.fromEntries(['NONE', 'ERROR', 'WARN', 'INFO', 'DEBUG', 'VERBOSE', 'MAX'].map((name, i) => [`ESP_LOG_${name}`, i])),
  code: 'typedef int esp_log_level_t;',
  needs: ['esp_err.h'],
};

// ---- esp_err.h

const check = (stops: boolean) => (m: Machine, code: number): number => {
  takes(m, 1, 0.1);
  if (!code) return code;
  const name = errorName(code);
  say(m, `ESP_ERROR_CHECK${stops ? '' : '_WITHOUT_ABORT'} failed: esp_err_t 0x${(code >>> 0).toString(16)} (${name})\n`);
  if (stops) return m.stop(`ESP_ERROR_CHECK programı durdurdu: içindeki fonksiyon ${name} verdi. Gerçek kart burada hatayı yazar ve baştan başlar.`, `ESP_ERROR_CHECK stopped the program: the function in it gave ${name}. A real board prints the error here and starts again.`);
  m.world.note(`error check ${name}`, `Buradaki fonksiyon ${name} verdi.`, `The function here gave ${name}.`);
  return code;
};
export const ERROR_CHECKS: Functions = {
  'void ESP_ERROR_CHECK(int code)': check(true),
  'int ESP_ERROR_CHECK_WITHOUT_ABORT(int code)': check(false),
  // The struct in which the thing at this address is a field.
  'void* __holder(void* part)': (_m: Machine, part: unknown) => (part instanceof Ref ? new Ref([part.at], 0) : part),
  'void __assert_func(text file, int line, text name, text what)': (m: Machine, file: string, at: number, name: string, what: string) => {
    say(m, `\nassert failed: ${name} ${file}:${at} (${what})\n`);
    return m.stop(`assert programı durdurdu: "${what}" doğru değil. Gerçek kart burada bunu yazar ve baştan başlar.`, `assert stopped the program: "${what}" is not true. A real board prints this here and starts again.`);
  },
  'const char* esp_err_to_name_r(int code, char* to, size_t room)': (_m: Machine, code: number, to: Ref) => {
    [...errorName(code), ''].forEach((c, i) => (to.at[to.i + i] = c ? c.charCodeAt(0) : 0));
    return to;
  },
};

// ---- esp_timer.h

/** One that calls a function beside the program, to the microsecond. */
class Alarm {
  readonly run: FnRef;
  readonly value: unknown;
  /** Microseconds between two calls. 0: only one. */
  every = 0;
  due = 0;
  place: number | undefined;
  /** What esp_timer_dump tells: how often it was started, how often it called, and how long the function took in all. */
  armed = 0;
  calls = 0;
  took = 0;
  readonly name: string;
  constructor(run: FnRef, value: unknown, name: string) {
    this.run = run;
    this.value = value;
    this.name = name;
  }
  start(m: Machine, us: number, every: number): number {
    if (this.place !== undefined) return STATE;
    this.armed++;
    this.set(m, us, every);
    this.place = background(m, () => {
      if (m.time < this.due) return;
      if (this.every) this.due += this.every;
      else this.stop(m);
      this.calls++;
      const from = m.time;
      m.serve(this.run, [this.value], () => (this.took += m.time - from));
    });
    return OK;
  }
  /** The shortest time between two calls is 50 microseconds: esp_timer.c. */
  set(m: Machine, us: number, every: number): void {
    if (every && every < 50) m.world.note('esp timer fast', `esp_timer ${every} mikrosaniyede bir çalışamaz: en kısa aralık 50 mikrosaniyedir.`, `An esp_timer cannot run every ${every} microseconds: the shortest time is 50 microseconds.`);
    this.every = every && Math.max(50, every);
    this.due = m.time + Math.max(us, every ? 50 : 20);
  }
  stop(m: Machine): number {
    if (this.place === undefined) return STATE;
    forget(m, this.place);
    this.place = undefined;
    return OK;
  }
}
/** All of a program, until it deletes them. */
const alarms = new WeakMap<Machine, Alarm[]>();
const alarmsOf = (m: Machine): Alarm[] => {
  let all = alarms.get(m);
  if (!all) alarms.set(m, (all = []));
  return all;
};
/** The list that esp_timer_dump writes. Without CONFIG_ESP_TIMER_PROFILING it has only those that run, and no names. */
function dumped(m: Machine): string {
  const all = alarmsOf(m);
  const counts = !!appOf(m)?.set['CONFIG_ESP_TIMER_PROFILING'];
  const on = all.filter((a) => a.place !== undefined).sort((a, b) => a.due - b.due);
  const name = (a: Alarm): string => `timer@0x${(0x3ffb5000 + 48 * all.indexOf(a)).toString(16)}`;
  const line = (...words: [text: unknown, width: number][]): string => `${words.map(([text, width]) => String(text).padEnd(width)).join('  ')}\n`;
  const head = ['Period', 'Alarm', ...(counts ? ['Times_armed', 'Times_trigg', 'Times_skip', 'Cb_exec_time'] : [])];
  const row = (a: Alarm): string => {
    const due = a.place === undefined ? 0 : Math.floor(a.due);
    return counts ? line([a.name.slice(0, 20) || name(a), 20], [a.every, 10], [due, 12], [a.armed, 12], [a.calls, 12], [0, 12], [Math.round(a.took), 12]) : line([name(a), 20], [a.every, 10], [due, 12]);
  };
  return `Timer stats:\n${line(['Name', 20], ...head.map((word, i): [string, number] => [word, i ? 12 : 10]))}${[...on, ...(counts ? all.filter((a) => a.place === undefined) : [])].map(row).join('')}`;
}
const alarmOf = (m: Machine, h: unknown): Alarm => {
  const it = h instanceof Ref ? (h.at[h.i] as unknown[])[0] : undefined;
  return it instanceof Alarm ? it : m.stop('Zamanlayıcı daha yok: önce esp_timer_create(…) yazılmalı.', 'The timer is not there yet: esp_timer_create(…) has to come first.');
};
const tell = (to: unknown, value: number): number => {
  if (to instanceof Ref) to.at[to.i] = value;
  return OK;
};

export const TIMER: Library = {
  functions: {
    'esp_err_t esp_timer_create(const esp_timer_create_args_t* args, esp_timer_handle_t* to)': (m: Machine, args: Ref, to: Ref) => {
      const [run, value, , name] = args.at[args.i] as unknown[];
      if (!(run instanceof FnRef)) return WRONG;
      const alarm = new Alarm(run, value, name instanceof Ref ? textIn(name.at.slice(name.i, name.i + 32)) : '');
      alarmsOf(m).push(alarm);
      to.at[to.i] = new Ref([[alarm]], 0);
      return OK;
    },
    'esp_err_t esp_timer_start_once(esp_timer_handle_t timer, uint64_t us)': (m: Machine, h: unknown, us: number) => alarmOf(m, h).start(m, us, 0),
    'esp_err_t esp_timer_start_periodic(esp_timer_handle_t timer, uint64_t us)': (m: Machine, h: unknown, us: number) => alarmOf(m, h).start(m, us, us),
    'esp_err_t esp_timer_restart(esp_timer_handle_t timer, uint64_t us)': (m: Machine, h: unknown, us: number) => {
      const a = alarmOf(m, h);
      return a.place === undefined ? STATE : (a.set(m, us, a.every && us), OK);
    },
    'esp_err_t esp_timer_stop(esp_timer_handle_t timer)': (m: Machine, h: unknown) => alarmOf(m, h).stop(m),
    'esp_err_t esp_timer_delete(esp_timer_handle_t timer)': (m: Machine, h: unknown) => {
      const alarm = alarmOf(m, h);
      if (alarm.place !== undefined) return STATE;
      alarms.set(m, alarmsOf(m).filter((a) => a !== alarm));
      return OK;
    },
    'esp_err_t esp_timer_dump(any stream)': (m: Machine, stream: unknown) => (stream && say(m, dumped(m)), OK),
    'bool esp_timer_is_active(esp_timer_handle_t timer)': (m: Machine, h: unknown) => Number(alarmOf(m, h).place !== undefined),
    'esp_err_t esp_timer_get_period(esp_timer_handle_t timer, uint64_t* to)': (m: Machine, h: unknown, to: Ref) => tell(to, alarmOf(m, h).every),
    'esp_err_t esp_timer_get_expiry_time(esp_timer_handle_t timer, uint64_t* to)': (m: Machine, h: unknown, to: Ref) => tell(to, Math.floor(alarmOf(m, h).due)),
    'esp_err_t esp_timer_init()': () => STATE,
    'esp_err_t esp_timer_early_init()': () => OK,
  },
  constants: { ESP_TIMER_TASK: 0, ESP_TIMER_ISR: 1, ESP_TIMER_MAX: 2 },
  code: `typedef void (*esp_timer_cb_t)(void *); typedef int esp_timer_dispatch_t; struct esp_timer { int id; }; typedef esp_timer *esp_timer_handle_t;
struct esp_timer_create_args_t { esp_timer_cb_t callback; void *arg; esp_timer_dispatch_t dispatch_method; const char *name; bool skip_unhandled_events; };`,
  needs: ['esp_err.h'],
};

// ---- esp_system.h, esp_chip_info.h, esp_mac.h, esp_random.h, esp_heap_caps.h and others about the chip itself

/** Number of a chip in esp_chip_info.h, and the version of its silicon that most boards have. */
/** A delay that keeps the processor: tasks with a lower number wait as well. */
const stand = (m: Machine, us: number): number => {
  wait(m, us);
  m.wait!.busy = true;
  return 0;
};
const CHIPS: Record<string, [model: number, revision: number]> = { esp32: [1, 301], 'esp32-s2': [2, 0], 'esp32-s3': [9, 2], 'esp32-c3': [5, 4], 'esp32-c2': [12, 200], 'esp32-c6': [13, 1], 'esp32-h2': [16, 1], 'esp32-p4': [18, 100], 'esp32-c61': [20, 100], 'esp32-c5': [23, 100] };
const WIFI = 2;
const [BLE, CLASSIC, THREAD] = [16, 32, 64];
function features(m: Machine): number {
  const { model } = m.world.chip;
  const has = (...list: string[]): boolean => list.includes(model);
  return (has('esp32-h2', 'esp32-p4') ? 0 : WIFI) | (has('esp32-s2', 'esp32-p4') ? 0 : BLE) | (has('esp32') ? CLASSIC : 0) | (has('esp32-c6', 'esp32-h2', 'esp32-c5') ? THREAD : 0);
}
/** The address of the board, and those that belong to its other radios: one more each time. */
function address(m: Machine, kind: number): number[] {
  const all = m.world.net.host(m.world).mac.split(':').map((x) => parseInt(x, 16));
  all[5] = (all[5]! + [0, 1, 2, 3][kind]!) & 255;
  return all;
}
const INTERNAL = 2048;
const SPIRAM = 1024;
/** Free bytes of the memory in the chip. */
const INSIDE = 290_000;
/** Free bytes of the memory that has these marks. */
const room = (m: Machine, marks: number): number => (marks & SPIRAM ? extraFree(m) : INSIDE + (marks & INTERNAL ? 0 : extraFree(m)));
/** Large pieces come from the extra memory when nobody says where. */
const fetch = (m: Machine, size: number, marks: number): unknown => (marks & SPIRAM ? extra(m, size) : size <= INSIDE ? bytes(size) : marks & INTERNAL ? 0 : extra(m, size, true));

/** esp_idf_version.h */
export const VERSIONS: Library = {
  functions: {
    'const char* esp_get_idf_version()': () => chars(`v${VERSION.join('.')}`),
  },
};
/** esp_system.h */
export const SYSTEM: Library = {
  functions: {
    'int esp_reset_reason()': (m: Machine) => (wokenBy(m) ? 8 : askedFor(m) || 1),
    'uint32_t esp_get_free_heap_size()': (m: Machine) => room(m, 0),
    'uint32_t esp_get_free_internal_heap_size()': () => 290_000,
    'uint32_t esp_get_minimum_free_heap_size()': (m: Machine) => room(m, 0) - 5_000,
    'void __start_again()': (m: Machine) => startAgain(m),
    'void esp_system_abort(text why)': (m: Machine, why: string) => m.stop(`Program burada durdu: ${why}`, `The program stopped here: ${why}`),
  },
  constants: Object.fromEntries(['UNKNOWN', 'POWERON', 'EXT', 'SW', 'PANIC', 'INT_WDT', 'TASK_WDT', 'WDT', 'DEEPSLEEP', 'BROWNOUT', 'SDIO'].map((name, i) => [`ESP_RST_${name}`, i])),
  code: `
typedef int esp_reset_reason_t;
typedef void (*shutdown_handler_t)(void);
static shutdown_handler_t __last_words[5];
esp_err_t esp_register_shutdown_handler(shutdown_handler_t run) {
  for (int i = 0; i < 5; i++) if (__last_words[i] == run) return ESP_ERR_INVALID_STATE;
  for (int i = 0; i < 5; i++) if (!__last_words[i]) { __last_words[i] = run; return ESP_OK; }
  return ESP_ERR_NO_MEM;
}
esp_err_t esp_unregister_shutdown_handler(shutdown_handler_t run) {
  for (int i = 0; i < 5; i++) if (__last_words[i] == run) { __last_words[i] = NULL; return ESP_OK; }
  return ESP_ERR_INVALID_STATE;
}
void esp_restart(void) {
  for (int i = 4; i >= 0; i--) if (__last_words[i]) __last_words[i]();
  __start_again();
}`,
  needs: ['esp_err.h', 'esp_idf_version.h'],
};
/** esp_chip_info.h */
export const CHIP_INFO: Library = {
  functions: {
    'void esp_chip_info(esp_chip_info_t* to)': (m: Machine, to: Ref) => {
      const [model, revision] = CHIPS[m.world.chip.model] ?? CHIPS['esp32']!;
      const info = to.at[to.i] as unknown[];
      [info[0], info[1], info[2], info[3]] = [model, features(m), revision, ['esp32', 'esp32-s3', 'esp32-p4'].includes(m.world.chip.model) ? 2 : 1];
    },
  },
  constants: {
    ...Object.fromEntries(Object.entries(CHIPS).map(([name, [model]]) => [`CHIP_${name.toUpperCase().replace('-', '')}`, model])),
    CHIP_FEATURE_EMB_FLASH: 1, CHIP_FEATURE_WIFI_BGN: WIFI, CHIP_FEATURE_BLE: BLE, CHIP_FEATURE_BT: CLASSIC, CHIP_FEATURE_IEEE802154: THREAD, CHIP_FEATURE_EMB_PSRAM: 128,
  },
  code: 'typedef int esp_chip_model_t; struct esp_chip_info_t { esp_chip_model_t model; uint32_t features; uint16_t revision; uint8_t cores; };',
};
/** esp_mac.h */
export const MAC: Library = {
  functions: {
    'esp_err_t esp_read_mac(any to, int kind)': (m: Machine, to: unknown, t: Type, kind: number) => (kind < 0 || kind > 6 || kind === 4 ? WRONG : (putAt(m, to, t, address(m, kind > 3 ? 0 : kind)), OK)),
    ...Object.fromEntries(['esp_efuse_mac_get_default', 'esp_base_mac_addr_get'].map((name) => [`esp_err_t ${name}(any to)`, (m: Machine, to: unknown, t: Type) => (putAt(m, to, t, address(m, 0)), OK)])),
    ...FIXED_MAC,
  },
  constants: { ESP_MAC_WIFI_STA: 0, ESP_MAC_WIFI_SOFTAP: 1, ESP_MAC_BT: 2, ESP_MAC_ETH: 3, ESP_MAC_IEEE802154: 4, ESP_MAC_BASE: 5, ESP_MAC_EFUSE_FACTORY: 6 },
  code: 'typedef int esp_mac_type_t;',
  needs: ['esp_err.h'],
};
/** esp_random.h */
export const RANDOM: Library = {
  functions: {
    'void esp_fill_random(any to, size_t count)': (m: Machine, to: unknown, t: Type, count: number) => putAt(m, to, t, Array.from({ length: count }, () => Math.floor(m.world.chance() * 256))),
  },
};
/** esp_rom_sys.h */
export const ROM: Library = {
  functions: {
    'void esp_rom_delay_us(uint32_t us)': stand,
    'void ets_delay_us(uint32_t us)': stand,
    'int esp_rom_printf(text pattern, ...)': (m: Machine, pattern: string, ...values: unknown[]) => {
      const text = format(m, pattern, values);
      say(m, text);
      return text.length;
    },
  },
};
/** esp_heap_caps.h */
export const HEAP: Library = {
  functions: {
    'void* heap_caps_malloc(size_t size, uint32_t marks)': fetch,
    'void* heap_caps_calloc(size_t count, size_t size, uint32_t marks)': (m: Machine, count: number, size: number, marks: number) => fetch(m, count * size, marks),
    'void* heap_caps_aligned_alloc(size_t step, size_t size, uint32_t marks)': (m: Machine, _step: number, size: number, marks: number) => fetch(m, size, marks),
    'void* heap_caps_malloc_prefer(size_t size, size_t ways, uint32_t first, uint32_t second)': (m: Machine, size: number, _ways: number, first: number, second: number) => fetch(m, size, first) || fetch(m, size, second),
    'void heap_caps_free(any place)': (m: Machine, place: unknown) => giveBack(m, place),
    'size_t heap_caps_get_free_size(uint32_t marks)': room,
    'size_t heap_caps_get_minimum_free_size(uint32_t marks)': (m: Machine, marks: number) => Math.max(0, room(m, marks) - 5_000),
    'size_t heap_caps_get_total_size(uint32_t marks)': (m: Machine, marks: number) => (marks & SPIRAM ? extraSize(m) : room(m, marks) + 40_000),
    'size_t heap_caps_get_largest_free_block(uint32_t marks)': (m: Machine, marks: number) => (marks & SPIRAM ? room(m, marks) : Math.min(110_000, room(m, marks))),
    'bool heap_caps_check_integrity_all(bool print)': () => 1,
  },
  constants: { MALLOC_CAP_EXEC: 1, MALLOC_CAP_32BIT: 2, MALLOC_CAP_8BIT: 4, MALLOC_CAP_DMA: 8, MALLOC_CAP_SPIRAM: SPIRAM, MALLOC_CAP_INTERNAL: INTERNAL, MALLOC_CAP_DEFAULT: 4096, MALLOC_CAP_IRAM_8BIT: 8192 },
};
/** esp_psram.h */
export const PSRAM: Library = {
  functions: {
    'bool esp_psram_is_initialized()': (m: Machine) => Number(extraSize(m) > 0),
    'size_t esp_psram_get_size()': (m: Machine) => m.world.chip.set?.psram ?? 0,
    'esp_err_t esp_psram_init()': (m: Machine) => (extraSize(m) > 0 ? OK : ERRORS.ESP_ERR_NOT_FOUND),
  },
  needs: ['esp_err.h'],
};
/** Megabytes of flash in the module. */
const physical = (m: Machine): number => (m.world.chip.set?.flash ? m.world.chip.set.flash / 1_048_576 : m.world.chip.model === 'esp32-s3' ? 8 : 4);
/** esp_flash.h */
export const FLASH: Library = {
  functions: {
    // What the project counts on, which the program file tells the chip. A project that chose nothing has 2 MB, also on a module with more.
    'esp_err_t esp_flash_get_size(void* chip, uint32_t* to)': (m: Machine, _chip: unknown, to: Ref) => tell(to, (appOf(m)?.flash ?? physical(m)) * 1_048_576),
    'esp_err_t esp_flash_get_physical_size(void* chip, uint32_t* to)': (m: Machine, _chip: unknown, to: Ref) => tell(to, physical(m) * 1_048_576),
  },
  needs: ['esp_err.h'],
};
/** esp_cpu.h */
export const CPU: Library = {
  functions: {
    'uint32_t esp_cpu_get_cycle_count()': (m: Machine) => Math.floor(m.time * megahertz(m)) % 4294967296,
    'int esp_cpu_get_core_id()': (m: Machine) => crew(m).core,
  },
};
/** esp_intr_alloc.h */
export const INTERRUPTS: Library = {
  functions: {
    'int esp_intr_alloc(int source, int flags, any run, void* value, void* handle)': (m: Machine) => m.stop('esp_intr_alloc burada yok. Pinler için gpio_isr_handler_add, zaman için esp_timer kullan.', 'esp_intr_alloc is not here. Use gpio_isr_handler_add for pins and esp_timer for time.'),
  },
  constants: { ESP_INTR_FLAG_LEVEL1: 2, ESP_INTR_FLAG_LEVEL2: 4, ESP_INTR_FLAG_LEVEL3: 8, ESP_INTR_FLAG_SHARED: 256, ESP_INTR_FLAG_EDGE: 512, ESP_INTR_FLAG_IRAM: 1024, ESP_INTR_FLAG_LOWMED: 14 },
  code: 'typedef void *intr_handle_t;',
};
