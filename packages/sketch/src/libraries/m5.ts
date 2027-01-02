import { byName, colorWrite, format, printing, SerialLine, show, takes } from '../core.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { isNum, type Type } from '../types.ts';
import { m5Only, M5GFX } from './lgfx.ts';
import { Screen } from './lgfx-display.ts';
import { colorOf, from332 } from './lgfx-sheet.ts';
import { BOARDS, INSIDE, PIN_NAMES, pinOf, TAKEN, without, type Inside } from './m5-boards.ts';
import { CLOCK_CODE, Rtc, RTC } from './m5-clock.ts';
import { Imu, IMU, INNER_CODE, INNER_NAMES, Wires, WIRES } from './m5-inner.ts';
import { KEY, Key } from './m5-key.ts';
import { single } from './m5-one.ts';
import { CHARGE, CHIPS, Power, POWER, POWER_CODE } from './m5-power.ts';
import { BUZZER, MIC, Mic, SOUND_CODE, SPEAKER, Speaker } from './m5-sound.ts';

// M5Unified: one object M5 for all boards of M5Stack. It finds out which board it runs on and brings what is inside of it.
// Written after its headers (version 0.3.3) and docs.m5stack.com/en/arduino/m5unified/helloworld.

/** `M5.config()`: type, name and what stands there at the start. */
const CONFIG: readonly (readonly [type: string, name: string, start: number | number[]])[] = [
  ['uint32_t', 'serial_baudrate', 0],
  ['bool', 'clear_display', 1],
  ['bool', 'output_power', 1],
  ['bool', 'pmic_button', 1],
  ['bool', 'internal_imu', 1],
  ['bool', 'internal_rtc', 1],
  ['bool', 'internal_mic', 1],
  ['bool', 'internal_spk', 1],
  ['bool', 'external_imu', 0],
  ['bool', 'external_rtc', 0],
  ['bool', 'disable_rtc_irq', 1],
  ['uint8_t', 'led_brightness', 0],
  ['int', 'fallback_board', 0],
  ['uint8_t', 'external_speaker_value', 0],
  ['uint16_t', 'external_display_value', 65535],
  ['uint8_t', 'external_spk', 0],
  ['m5_speakers_t', 'external_speaker', [0, 0, 0, 0, 0, 0]],
  ['m5_displays_t', 'external_display', [1, 1, 1, 1, 1, 1, 1, 1, 1]],
];
const setting = (cfg: unknown[], name: string): number => cfg[CONFIG.findIndex((c) => c[1] === name)] as number;
const start = (): unknown[] => CONFIG.map(([, , v]) => (Array.isArray(v) ? [...v] : v));

/** M5.Led: the colored light of the boards without a display. */
class Led {
  inside: Inside | undefined;
  private bright = 63;
  private auto = true;
  private color: readonly [number, number, number] = [0, 0, 0];

  get count(): number {
    return this.inside?.light === undefined ? 0 : 1;
  }
  set(m: Machine, n: number, r: number, g: number, b: number): void {
    if (!this.count) return m.world.note('m5 light', 'Bu kartta renkli ışık yok, bu yüzden M5.Led bir şey göstermez.', 'This board has no colored light, so M5.Led shows nothing.');
    if (n) return;
    this.color = [r, g, b];
    if (this.auto) this.show(m);
  }
  brighter(m: Machine, bright: number): void {
    this.bright = bright;
    if (this.auto) this.show(m);
  }
  automatic(on: boolean): void {
    this.auto = on;
  }
  show(m: Machine): void {
    const pin = this.inside?.light;
    if (pin === undefined) return;
    const [r, g, b] = this.color.map((c) => (c * (this.bright + 1)) >> 8) as [number, number, number];
    colorWrite(m, pin, r, g, b);
  }
}

/** What `M5.Log(level, ...)` puts in front of a text and behind it on the serial line (Log_Class.inl). */
const LEVEL_COLORS = [38, 31, 33, 32, 36, 37];
/** The same on a display. */
const LEVEL_SHADES = [0xff, 0xe0, 0xfc, 0x18, 0x1f, 0x92].map(from332);

/** M5.Log. Its three targets are the serial line, a display and a function of the program, which cannot be given here. */
class Log {
  display: Screen | undefined;
  /** Without "Core Debug Level" of the Arduino program nothing but `print` comes out. */
  readonly levels = [0, 0, 0];
  readonly colored = [true, true, true];
  readonly ends = ['\n', '\n', '\r\n'];

  /** A text with a level, such as ESP_LOG_INFO. */
  say(m: Machine, level: number, text: string): void {
    if (Math.max(...this.levels) < level) return quiet(m);
    if (this.levels[0]! >= level) this.line(m, `${this.colored[0] && level ? `\x1b[0;${LEVEL_COLORS[level]}m${text}\x1b[0m` : text}${this.ends[0]}`);
    const { display } = this;
    if (!display || this.levels[1]! < level) return;
    display.draw(m, () => {
      const { color, ground } = display;
      if (this.colored[1] && level) [display.color, display.ground] = [LEVEL_SHADES[level]!, color === ground ? LEVEL_SHADES[level]! : ground];
      display.text(text);
      [display.color, display.ground] = [color, ground];
      display.text(this.ends[1]!);
    });
  }

  write(m: Machine, text: string): number {
    this.line(m, text);
    this.display?.draw(m, () => this.display!.text(text));
    return text.length;
  }
  private line(m: Machine, text: string): void {
    const line = byName(m, SerialLine, (one) => one.baud > 0);
    if (line) line.write(m, text);
    else {
      takes(m, text.length * 2);
      m.world.print(text, 115_200);
    }
  }
}

/** The object M5. */
class Unified {
  readonly display = new Screen(false);
  readonly keys = ['BtnA', 'BtnB', 'BtnC', 'BtnEXT', 'BtnPWR'].map((name) => new Key(name));
  readonly speaker = new Speaker();
  readonly mic = new Mic();
  readonly imu = new Imu();
  readonly rtc = new Rtc();
  readonly power = new Power(this.display, this.rtc);
  readonly led = new Led();
  readonly log = new Log();
  readonly inner = new Wires('M5.In_I2C');
  readonly outer = new Wires('M5.Ex_I2C');
  board = 0;
  inside: Inside | undefined;
  updated = 0;
  private begun = false;

  begin(m: Machine, cfg: unknown[] = start()): void {
    // Only the first call counts.
    if (this.begun) return;
    this.begun = true;
    const baud = setting(cfg, 'serial_baudrate');
    if (baud) byName(m, SerialLine)?.begin(m, baud);
    this.display.silent = true;
    this.display.begin(m);
    const known = this.display.here?.board || without(m.world.chip);
    const taken = known ? undefined : TAKEN[m.world.chip.model];
    const board = (this.board = known || setting(cfg, 'fallback_board') || (taken?.[0] ?? 0));
    const inside = (this.inside = INSIDE[board]);
    if (taken && board === taken[0]) m.world.note('m5 board', `M5Unified, M5Stack kartları içindir. Bu kartı tanımaz ve onu bir ${taken[1]} sayar: M5.BtnA, GPIO${taken[2]} pinindeki BOOT düğmesidir. Ekranı bulmaz.`, `M5Unified is made for the boards of M5Stack. It does not know this board and takes it for a ${taken[1]}: M5.BtnA is the key BOOT at GPIO${taken[2]}. It finds no display.`);
    else if (!inside) m.world.note('m5 board', 'M5Unified, M5Stack kartları içindir. Bu kartta ne ekran ne de düğme bulur.', 'M5Unified is made for the boards of M5Stack. On this board it finds neither a display nor keys.');
    for (const [i, pin] of (inside?.keys ?? []).entries()) if (pin !== undefined) this.keys[i]!.attach(m, pin);
    this.power.setup(m, inside);
    this.led.inside = inside;
    if (inside && setting(cfg, 'internal_spk')) this.speaker.setup(inside);
    if (inside && setting(cfg, 'internal_mic')) this.mic.setup(inside);
    this.inner.pins = inside?.inner;
    this.outer.pins = inside?.outer;
    if (inside?.inner) this.inner.open(m);
    // First the chips inside, then the units at the red socket.
    const found = (one: Imu | Rtc, own: string, unit: string): void => {
      if (setting(cfg, own) && one.begin(m, this.inner)) return;
      if (setting(cfg, unit) && this.outer.pins) one.begin(m, this.outer);
    };
    found(this.imu, 'internal_imu', 'external_imu');
    found(this.rtc, 'internal_rtc', 'external_rtc');
    const red = setting(cfg, 'led_brightness');
    if (red) this.power.red(m, red);
  }

  update(m: Machine): void {
    takes(m, 10);
    const ms = (this.updated = Math.floor(m.time / 1000));
    for (const k of this.keys) k.look(m, ms);
    if (!this.begun) m.world.note('m5 begin', 'M5 başlatılmadı: setup() içine önce M5.begin(); yaz.', 'M5 was not started: write M5.begin(); first in setup().');
  }

  /** The address, so that a program can also keep it: `auto &key = M5.getButton(0);` */
  key(m: Machine, n: number): Ref {
    return this.keys[n] ? new Ref([this.keys[n]], 0) : m.stop(`M5.getButton(${n}) yok: numaralar 0 ile 4 arasındadır.`, `There is no M5.getButton(${n}): the numbers go from 0 to 4.`);
  }
}

const display = (m: Machine, u: Unified, n: number): Ref => (n ? m.stop('Bu kartta tek bir ekran var, numarası 0.', 'This board has only one display, with the number 0.') : new Ref([u.display], 0));
const has = (u: Unified): number => Number(u.display.cable !== undefined);

const FIELDS: Record<string, (u: Unified) => unknown> = {
  'M5GFX Display': (u: Unified) => u.display,
  'M5GFX Lcd': (u: Unified) => u.display,
  'Button_Class BtnA': (u: Unified) => u.keys[0],
  'Button_Class BtnB': (u: Unified) => u.keys[1],
  'Button_Class BtnC': (u: Unified) => u.keys[2],
  'Button_Class BtnEXT': (u: Unified) => u.keys[3],
  'Button_Class BtnPWR': (u: Unified) => u.keys[4],
  'Speaker_Class Speaker': (u: Unified) => u.speaker,
  'Buzzer_Class Buzzer': (u: Unified) => u.speaker,
  'Mic_Class Mic': (u: Unified) => u.mic,
  'IMU_Class Imu': (u: Unified) => u.imu,
  'RTC_Class Rtc': (u: Unified) => u.rtc,
  'Power_Class Power': (u: Unified) => u.power,
  'Touch_Class Touch': (u: Unified) => u,
  'LED_Class Led': (u: Unified) => u.led,
  'Log_Class Log': (u: Unified) => u.log,
  'I2C_Class In_I2C': (u: Unified) => u.inner,
  'I2C_Class Ex_I2C': (u: Unified) => u.outer,
};

const METHODS: Functions = {
  'm5_config_t config()': start,
  'void begin()': (m: Machine, u: Unified) => u.begin(m),
  'void begin(m5_config_t cfg)': (m: Machine, u: Unified, cfg: unknown[]) => u.begin(m, cfg),
  'void update()': (m: Machine, u: Unified) => u.update(m),
  'int getBoard()': (_m: Machine, u: Unified) => u.board,
  'uint32_t getUpdateMsec()': (_m: Machine, u: Unified) => u.updated,
  'uint32_t millis()': (m: Machine) => Math.floor(m.time / 1000),
  'uint32_t micros()': (m: Machine) => Math.floor(m.time),
  'void delay(uint32_t ms)': (m: Machine, _u: Unified, ms: number) => void (m.wait = { until: m.time + ms * 1000 }),
  'Button_Class& getButton(size_t number)': (m: Machine, u: Unified, n: number) => u.key(m, n),
  'Button_Class& Buttons(size_t number)': (m: Machine, u: Unified, n: number) => u.key(m, n),
  'M5GFX& getDisplay(size_t number)': display,
  'M5GFX& Displays(size_t number)': display,
  'size_t getDisplayCount()': (_m: Machine, u: Unified) => has(u),
  'int32_t getDisplayIndex(int board)': (_m: Machine, u: Unified, board: number) => (has(u) && board === u.board ? 0 : -1),
  'bool setPrimaryDisplay(size_t number)': (_m: Machine, u: Unified, n: number) => Number(!n && has(u)),
  'bool setPrimaryDisplayType(int board)': (_m: Machine, u: Unified, board: number) => Number(has(u) && board === u.board),
  'void setLogDisplayIndex(size_t number)': (_m: Machine, u: Unified, n: number) => void (u.log.display = n ? undefined : u.display),
  'int8_t getPin(int name)': (_m: Machine, u: Unified, name: number) => pinOf(u.inside, name),
  'void setLogDisplayType(int board)': (_m: Machine, u: Unified, board: number) => void (u.log.display = has(u) && board === u.board ? u.display : undefined),
  // M5.Log itself is an object that is called like a function.
  'void Log(int level, text pattern, ...)': (m: Machine, u: Unified, level: number, pattern: string, ...values: unknown[]) => u.log.say(m, level, format(m, pattern, values)),
  'bool hasSDMMC()': (_m: Machine, u: Unified) => Number(pinOf(u.inside, PIN_NAMES['sd_mmc_d1']!) >= 0),
  'bool hasSD()': (_m: Machine, u: Unified) => Number(pinOf(u.inside, PIN_NAMES['sd_mmc_clk']!) >= 0),
};

const noTouch = (m: Machine): number => {
  m.world.note('m5 touch', 'Bu kartın ekranı dokunmayı algılamaz, bu yüzden M5.Touch hep 0 verir. Düğmeleri kullan: M5.BtnA.', 'The display of this board does not feel fingers, so M5.Touch always gives 0. Use the keys: M5.BtnA.');
  return 0;
};
const color = (c: unknown, t: Type): [number, number, number] => {
  const v = isNum(t) ? colorOf(Number(c), t) : 0;
  return isNum(t) && !t.signed && t.size === 4 ? [(Number(c) >> 16) & 255, (Number(c) >> 8) & 255, Number(c) & 255] : [((v >> 11) * 255) / 31, (((v >> 5) & 63) * 255) / 63, ((v & 31) * 255) / 31].map(Math.round) as [number, number, number];
};
/** M5_LOGI and its sisters, and `M5.Log(level, ...)`, as long as no level is set. */
const quiet = (m: Machine): void => m.world.note('m5 log', "M5_LOGI(...) ve benzerleri bir şey yazmadı. Gerçek kartta da ancak Arduino programının Araçlar > Core Debug Level menüsü ya da M5.Log.setLogLevel(m5::log_target_serial, ESP_LOG_INFO); ile açılınca yazarlar. Hep yazsın istersen M5.Log.printf(...) kullan.", 'M5_LOGI(...) and its sisters wrote nothing. On a real board they also write only after the menu Tools > Core Debug Level of the Arduino program or M5.Log.setLogLevel(m5::log_target_serial, ESP_LOG_INFO); has switched them on. Use M5.Log.printf(...) for text that is always written.');

const CLASSES: Record<string, LibClass> = {
  Button_Class: KEY,
  Speaker_Class: SPEAKER,
  Buzzer_Class: BUZZER,
  Mic_Class: MIC,
  IMU_Class: IMU,
  RTC_Class: RTC,
  Power_Class: POWER,
  I2C_Class: WIRES,
  Touch_Class: {
    make: {},
    methods: {
      'bool isEnabled()': () => 0,
      'uint8_t getCount()': noTouch,
      'touch_detail_t getDetail(size_t number = 0)': (m: Machine) => (noTouch(m), Array.from({ length: 11 }, () => 0)),
      'void setHoldThresh(uint16_t ms)': noTouch,
      'void setFlickThresh(uint16_t distance)': noTouch,
    },
  },
  LED_Class: {
    make: {},
    methods: {
      'bool begin()': (_m: Machine, l: Led) => l.count,
      'bool isEnabled()': (_m: Machine, l: Led) => l.count,
      'size_t getCount()': (_m: Machine, l: Led) => l.count,
      'void display()': (m: Machine, l: Led) => l.show(m),
      'void setBrightness(uint8_t bright)': (m: Machine, l: Led, v: number) => l.brighter(m, v),
      'void setAutoDisplay(bool on)': (_m: Machine, l: Led, on: number) => l.automatic(!!on),
      'void setAllColor(uint8_t r, uint8_t g, uint8_t b)': (m: Machine, l: Led, r: number, g: number, b: number) => l.set(m, 0, r, g, b),
      'void setAllColor(any color)': (m: Machine, l: Led, c: unknown, t: Type) => l.set(m, 0, ...color(c, t)),
      'void setColor(size_t number, uint8_t r, uint8_t g, uint8_t b)': (m: Machine, l: Led, n: number, r: number, g: number, b: number) => l.set(m, n, r, g, b),
      'void setColor(size_t number, any color)': (m: Machine, l: Led, n: number, c: unknown, t: Type) => l.set(m, n, ...color(c, t)),
    },
  },
  Log_Class: {
    make: {},
    methods: {
      ...printing<Log>((m, l, text) => l.write(m, text)),
      'void println(any value)': (m: Machine, l: Log, v: unknown, t: Type) => void l.write(m, `${show(m, v, t)}\n`),
      'void printf(text pattern, ...)': (m: Machine, l: Log, pattern: string, ...values: unknown[]) => void l.write(m, format(m, pattern, values)),
      'void setDisplay(M5GFX* to)': (_m: Machine, l: Log, r: Ref | Screen) => void (l.display = r instanceof Ref ? (r.at[r.i] as Screen) : r),
      // Nothing of this changes what M5.Log.print writes.
      'void setLogLevel(int target, int level)': (_m: Machine, l: Log, target: number, level: number) => void (target in l.levels && (l.levels[target] = level)),
      'int getLogLevel(int target)': (_m: Machine, l: Log, target: number) => l.levels[target] ?? 0,
      'void setEnableColor(int target, bool on)': (_m: Machine, l: Log, target: number, on: number) => void (target in l.colored && (l.colored[target] = !!on)),
      'bool getEnableColor(int target)': (_m: Machine, l: Log, target: number) => Number(l.colored[target] ?? 0),
      'void setSuffix(int target, text suffix)': (_m: Machine, l: Log, target: number, suffix: string) => void (target in l.ends && (l.ends[target] = suffix)),
    },
  },
};

const plain = (values: readonly (readonly [string, string, unknown])[]): string => values.map(([type, name, v]) => `${type} ${name}${Array.isArray(v) ? '' : ` = ${v}`};`).join(' ');
const flags = (names: string, on: boolean): string => names.split(' ').map((n) => `bool ${n} = ${on};`).join(' ');
/** What a finger can be doing (Touch_Class.hpp). None of the boards here feels one. */
const TOUCHES = { none: 0, touch: 1, touch_end: 2, touch_begin: 3, hold: 5, hold_end: 6, hold_begin: 7, flick: 9, flick_end: 10, flick_begin: 11, drag: 13, drag_end: 14, drag_begin: 15, mask_touch: 1, mask_change: 2, mask_holding: 4, mask_moving: 8 };
/** `m5::Button_Class`. The types with small letters are found without this. */
const TYPES = ['I2C_Class', 'Button_Class', 'Speaker_Class', 'Mic_Class', 'IMU_Class', 'RTC_Class', 'Power_Class', 'Touch_Class', 'M5Unified'];
const CODE = `${M5GFX.code}
typedef int board_t; typedef int pin_name_t; typedef int imu_t;
struct m5_speakers_t { ${flags('module_display module_rca hat_spk atomic_spk hat_spk2 atomic_echo', false)} };
struct m5_displays_t { ${flags('module_display atom_display unit_oled unit_mini_oled unit_lcd unit_glass unit_glass2 unit_rca module_rca', true)} };
struct m5_config_t { ${plain(CONFIG)} };
namespace m5 { enum class touch_state_t { ${Object.entries(TOUCHES).map(([k, v]) => `${k} = ${v}`).join(', ')} }; }
typedef m5::touch_state_t touch_state_t;
struct touch_detail_t {
  int16_t x; int16_t y; uint16_t size; uint16_t id; int16_t prev_x; int16_t prev_y; int16_t base_x; int16_t base_y; uint32_t base_msec; m5::touch_state_t state; uint8_t click_count;
  int deltaX() { return x - prev_x; } int deltaY() { return y - prev_y; } int distanceX() { return x - base_x; } int distanceY() { return y - base_y; }
  uint8_t getClickCount() { return click_count; }
  ${['isPressed', 'wasPressed', 'wasClicked', 'isReleased', 'wasReleased', 'isHolding', 'wasHold', 'wasFlickStart', 'isFlicking', 'wasFlicked', 'wasDragStart', 'isDragging', 'wasDragged'].map((n) => `bool ${n}() { return ${n === 'isReleased'}; }`).join(' ')}
};
${CLOCK_CODE}
${INNER_CODE}
${SOUND_CODE}
${POWER_CODE}
namespace m5 { ${TYPES.map((t) => `typedef ${t} ${t};`).join(' ')} }`;

const names = (spaces: readonly string[], list: Record<string, number>): Record<string, number> => Object.fromEntries(Object.entries(list).flatMap(([k, v]) => ['', ...spaces].map((s) => [`${s}${k}`, v])));
const CONSTANTS: NonNullable<Library['constants']> = {
  ...M5GFX.constants,
  ...names(['board_t::', 'm5::board_t::', 'm5gfx::board_t::', 'lgfx::board_t::'], BOARDS),
  ...names(['pin_name_t::', 'm5::pin_name_t::'], PIN_NAMES),
  ...INNER_NAMES,
  ESP_LOG_NONE: 0, ESP_LOG_ERROR: 1, ESP_LOG_WARN: 2, ESP_LOG_INFO: 3, ESP_LOG_DEBUG: 4, ESP_LOG_VERBOSE: 5,
  ...names(['m5::'], { log_target_serial: 0, log_target_display: 1, log_target_callback: 2 }),
  ...Object.fromEntries(
    [
      ...Object.entries(CHARGE).map(([k, v]) => [`charge_state_t::${k}`, v] as const),
      ...Object.entries({ not_initialized: -3, io_error: -2, undetermined: -1, unsupported: 0, absent: 1, present: 2 }).map(([k, v]) => [`battery_presence_t::${k}`, v] as const),
      ...Object.entries({ ...CHIPS, is_discharging: 0, is_charging: 1, charge_unknown: 2, sleep_no_timer: 2 ** 64, cap_set_charge_enable: 1, cap_set_charge_current: 2, cap_set_charge_voltage: 4, cap_set_ext_output: 1, cap_set_usb_output: 2, cap_set_ext_port_bus: 4, cap_set_vibration: 8 }).map(([k, v]) => [`Power_Class::${k}`, v] as const),
    ].flatMap(([k, v]) => [[k, v], [`m5::${k}`, v]]),
  ),
  ...names(['Button_Class::', 'm5::Button_Class::'], { state_nochange: 0, state_clicked: 1, state_hold: 2, state_decide_click_count: 3 }),
  ...names(['m5::', 'input_channel_t::', 'm5::input_channel_t::'], { input_only_right: 0, input_only_left: 1, input_stereo: 2 }),
  I2C_NUM_0: 0, I2C_NUM_1: 1,
};

const one = single(() => new Unified(), METHODS, FIELDS);
export const M5UNIFIED: Library = {
  ...M5GFX,
  lacks: m5Only('M5Unified.h'),
  // The name of the function, which stands behind the line, is not known here.
  functions: { ...M5GFX.functions, ...Object.fromEntries(['E', 'W', 'I', 'D', 'V'].map((l, i) => [`void M5_LOG${l}(text pattern, ...)`, (m: Machine, pattern: string, ...values: unknown[]) => one.of(m).log.say(m, i + 1, `[${String(Math.floor(m.time / 1000)).padStart(6)}][${l}][sketch.ino:${m.line}] ${format(m, pattern, values)}`)])) },
  classes: { ...M5GFX.classes, ...CLASSES, M5Unified: one },
  constants: CONSTANTS,
  objects: { ...M5GFX.objects, M5: ['M5Unified', () => ({})] },
  code: CODE,
  needs: ['time.h'],
};
