import { byName, digital, mode, pulse, SerialLine, takes, write } from '../core.ts';
import { sleep } from '../esp.ts';
import type { Functions, LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { m5Only } from './lgfx.ts';
import { Imu, IMU, Wires, WIRES } from './m5-inner.ts';
import { single } from './m5-one.ts';
import { Tft, TFT_ESPI } from './tft-espi.ts';

// M5Stack.h, the library that came with the first boards: its display is TFT_eSPI, and its keys and sounds are simpler than those of M5Unified.
// Written after its headers (version 0.4.6).

const LIGHT = 32;
const SPEAKER = 25;
/** BtnA, BtnB, BtnC. */
const KEYS = [39, 38, 37];

class Lcd extends Tft {
  constructor() {
    super(0, 0);
  }
  /** The pins stand in the library itself. */
  protected override setup(): void {}

  begin(m: Machine): void {
    this.init(m);
    if (!this.cable) return;
    this.turn(m, 1);
    this.draw(m, () => this.rect(0, 0, this.width, this.height, 0));
    this.shine(m, 80);
  }
  override ready(m: Machine): ReturnType<Tft['ready']> {
    if (!this.cable) m.world.note('m5 old begin', 'Ekran çalışmıyor: setup() içine M5.begin(); yaz.', 'The display does not work: write M5.begin(); into setup().');
    return this.cable;
  }
  shine(m: Machine, bright: number): void {
    pulse(m, LIGHT, bright / 255, 44_100);
  }
  /** A picture in the memory, with the bytes of each color as the chip has them. */
  show(m: Machine, x: number, y: number, w: number, h: number, colors: Ref, clear?: number): void {
    this.draw(m, () => this.colors(x, y, colors, w, h, false, clear));
  }
}

class OldKey {
  private readonly pin: number;
  private readonly settle: number;
  private readonly upside: boolean;
  private begun = false;
  down = false;
  changed = false;
  time = 0;
  since = 0;
  private pressed = 0;
  private hold = Infinity;
  private long = 0;

  constructor(pin: number, upside: boolean, settle: number) {
    [this.pin, this.upside, this.settle] = [pin, upside, settle];
  }

  read(m: Machine): number {
    takes(m, 2);
    if (!this.begun) {
      mode(m, this.pin, 'up');
      this.begun = true;
    }
    const now = Math.floor(m.time / 1000);
    this.time = now;
    this.changed = false;
    if (now - this.since < this.settle) return Number(this.down);
    const down = !!digital(m, this.pin) !== this.upside;
    if (down !== this.down) [this.down, this.since, this.changed] = [down, now, true];
    if (this.changed && down) this.pressed = now;
    return Number(this.down);
  }
  private lasted(m: Machine): number {
    return Math.floor(m.time / 1000) - this.pressed;
  }
  left(m: Machine): boolean {
    return !this.down && this.changed && this.lasted(m) < this.hold;
  }
  leftAfter(m: Machine, ms: number): boolean {
    this.hold = ms;
    return !this.down && this.changed && this.lasted(m) >= ms;
  }
  held(ms: number, again: number): boolean {
    if (!this.down || this.time - this.since < ms || this.time - this.long < again) return false;
    if (again) this.long = this.time;
    return true;
  }
}

class OldSpeaker {
  private begun = false;
  private shift = 8;
  private beeps: readonly [hertz: number, ms: number] = [0, 0];
  /** When the tone has to end, in milliseconds. */
  private until: number | undefined;

  begin(m: Machine): void {
    this.begun = true;
    // The library tries its beep here.
    this.beep(m, 1000, 100);
  }
  beep(m: Machine, hertz: number, ms: number): void {
    this.beeps = [hertz, ms];
    if (this.begun) this.tone(m, hertz, ms);
  }
  again(m: Machine): void {
    if (!this.begun) this.begin(m);
    this.tone(m, ...this.beeps);
  }
  tone(m: Machine, hertz: number, ms?: number): void {
    if (!this.begun) this.begin(m);
    // The pin is high for this part of 1024. Half of it is loudest.
    pulse(m, SPEAKER, hertz ? Math.min(1, (0x400 >> this.shift) / 1024) : 0, hertz || 1000);
    if (ms !== undefined) this.until = m.time / 1000 + ms;
  }
  quiet(m: Machine): void {
    write(m, SPEAKER, 0);
  }
  end(m: Machine): void {
    this.quiet(m);
    this.begun = false;
  }
  loud(volume: number): void {
    this.shift = (11 - volume) & 255;
  }
  look(m: Machine): void {
    if (this.until === undefined || m.time / 1000 <= this.until) return;
    this.until = undefined;
    this.quiet(m);
  }
}

class OldPower {
  wakes = KEYS[0]!;
  nap(m: Machine, us: number, deep: boolean): void {
    sleep(m, { ...(us > 0 && { microseconds: us }), pin: { n: this.wakes, level: 0 } }, deep);
  }
}

class Old {
  readonly lcd = new Lcd();
  readonly keys = KEYS.map((pin) => new OldKey(pin, true, 10));
  readonly speaker = new OldSpeaker();
  readonly power = new OldPower();
  readonly imu = new Imu();
  readonly wires = new Wires('M5.I2C');
  private begun = false;

  begin(m: Machine, display: number, serial: number, wires: number): void {
    if (this.begun) return;
    this.begun = true;
    this.wires.pins = [21, 22];
    const line = byName(m, SerialLine);
    if (serial) {
      line?.begin(m, 115_200);
      m.time += 50_000;
      line?.write(m, 'M5Stack initializing...\r\n');
    }
    if (display) this.lcd.begin(m);
    if (wires) this.wires.open(m);
    if (serial) line?.write(m, 'OK\r\n');
    for (const k of this.keys) k.read(m);
  }
  update(m: Machine): void {
    for (const k of this.keys) k.read(m);
    this.speaker.look(m);
  }
}

const yes = (): number => 1;
const full = (m: Machine): number => (m.world.note('m5 battery', 'Kutunun içindeki pil burada hep dolu sayılır. Gerçek kartta değer zamanla düşer.', 'The battery inside of the case always counts as full here. On the real board the value goes down with time.'), 1);
const files = (m: Machine): void => m.world.note('m5 old file', 'Kart belleğinden ya da internetten JPG, PNG ve BMP resmi burada henüz çizilmez. Resmi bir renk listesine çevir ve M5.Lcd.drawBitmap ile çiz.', 'JPG, PNG and BMP pictures from a memory card or the internet are not drawn here yet. Turn the picture into a list of colors and draw it with M5.Lcd.drawBitmap.');
const draw = (m: Machine, l: Lcd, x: number, y: number, w: number, h: number, r: Ref, clear?: number): void => l.show(m, x, y, w, h, r, clear);
const clear = (m: Machine, l: Lcd, color: number): void => l.draw(m, () => l.rect(0, 0, l.width, l.height, color));
const FILE = 'const char* path, uint16_t x = 0, uint16_t y = 0, uint16_t wide = 0, uint16_t tall = 0, uint16_t left = 0, uint16_t top = 0';
const given = (r: unknown, bytes: readonly number[] | undefined): number => {
  if (bytes && r instanceof Ref) bytes.forEach((b, i) => (r.at[r.i + i] = b));
  return Number(!!bytes);
};
const PLAIN: Functions = Object.fromEntries(Object.entries(TFT_ESPI.classes!['TFT_eSPI']!.methods).filter(([name]) => !/ (drawBitmap|begin)\(/.test(name)));

const classes: Record<string, LibClass> = {
  ...TFT_ESPI.classes,
  M5Display: {
    make: { '()': () => new Lcd() },
    is: ['TFT_eSPI'],
    methods: {
      ...PLAIN,
      'void begin()': (m: Machine, l: Lcd) => l.begin(m),
      'void sleep()': (m: Machine, l: Lcd) => void l.ready(m)?.order(m, 0x10),
      'void wakeup()': (m: Machine, l: Lcd) => void l.ready(m)?.order(m, 0x11),
      'void setBrightness(uint8_t bright)': (m: Machine, l: Lcd, bright: number) => l.shine(m, bright),
      'void clear(uint32_t color = 0)': clear,
      'void clearDisplay(uint32_t color = 0)': clear,
      'void display()': () => undefined,
      'void setFont(const GFXfont* font)': PLAIN['void setFreeFont(const GFXfont* font = 0)']!,
      'void progressBar(int x, int y, int w, int h, uint8_t percent)': (m: Machine, l: Lcd, x: number, y: number, w: number, h: number, percent: number) =>
        l.draw(m, () => {
          l.rect(x, y, w, 1, 0x09f1);
          l.rect(x, y + h - 1, w, 1, 0x09f1);
          l.rect(x, y, 1, h, 0x09f1);
          l.rect(x + w - 1, y, 1, h, 0x09f1);
          l.rect(x + 1, y + 1, Math.trunc((w * percent) / 100), h - 1, 0x09f1);
        }),
      'void drawBitmap(int16_t x, int16_t y, int16_t w, int16_t h, const uint16_t* colors)': draw,
      'void drawBitmap(int16_t x, int16_t y, int16_t w, int16_t h, const uint16_t* colors, uint16_t clear)': draw,
      'void qrcode(text words, uint16_t x = 50, uint16_t y = 10, uint8_t width = 220, uint8_t version = 6)': (m: Machine) => m.world.note('m5 old code', 'Kare kod (QR) burada henüz çizilmez. Gerçek kartta çizilir.', 'QR codes are not drawn here yet. On the real board they are.'),
      [`void drawJpgFile(any files, ${FILE})`]: files,
      [`void drawPngFile(any files, ${FILE})`]: files,
      [`void drawJpg(any files, ${FILE})`]: files,
      'void drawJpg(const uint8_t* picture, size_t bytes, uint16_t x = 0, uint16_t y = 0)': files,
      'void drawBmp(any files, const char* path, uint16_t x, uint16_t y)': files,
      'void drawBmpFile(any files, const char* path, uint16_t x, uint16_t y)': files,
      'void drawPngUrl(const char* url, uint16_t x = 0, uint16_t y = 0)': files,
    },
  },
  Button: {
    make: { '(uint8_t pin, uint8_t upside, uint32_t settle)': (_m: Machine, pin: number, upside: number, settle: number) => new OldKey(pin, !!upside, settle) },
    methods: {
      'uint8_t read()': (m: Machine, k: OldKey) => k.read(m),
      'uint8_t isPressed()': (_m: Machine, k: OldKey) => Number(k.down),
      'uint8_t isReleased()': (_m: Machine, k: OldKey) => Number(!k.down),
      'uint8_t wasPressed()': (_m: Machine, k: OldKey) => Number(k.down && k.changed),
      'uint8_t wasReleased()': (m: Machine, k: OldKey) => Number(k.left(m)),
      'uint8_t wasReleasefor(uint32_t ms)': (m: Machine, k: OldKey, ms: number) => Number(k.leftAfter(m, ms)),
      'uint8_t pressedFor(uint32_t ms)': (_m: Machine, k: OldKey, ms: number) => Number(k.held(ms, 0)),
      'uint8_t pressedFor(uint32_t ms, uint32_t again)': (_m: Machine, k: OldKey, ms: number, again: number) => Number(k.held(ms, again)),
      'uint8_t releasedFor(uint32_t ms)': (_m: Machine, k: OldKey, ms: number) => Number(!k.down && k.time - k.since >= ms),
      'uint32_t lastChange()': (_m: Machine, k: OldKey) => k.since,
    },
  },
  SPEAKER: {
    make: { '()': () => new OldSpeaker() },
    methods: {
      'void begin()': (m: Machine, s: OldSpeaker) => s.begin(m),
      'void end()': (m: Machine, s: OldSpeaker) => s.end(m),
      'void mute()': (m: Machine, s: OldSpeaker) => s.quiet(m),
      'void tone(uint16_t hertz)': (m: Machine, s: OldSpeaker, hertz: number) => s.tone(m, hertz),
      'void tone(uint16_t hertz, uint32_t ms)': (m: Machine, s: OldSpeaker, hertz: number, ms: number) => s.tone(m, hertz, ms),
      'void beep()': (m: Machine, s: OldSpeaker) => s.again(m),
      'void setBeep(uint16_t hertz, uint16_t ms)': (m: Machine, s: OldSpeaker, hertz: number, ms: number) => s.beep(m, hertz, ms),
      'void setVolume(uint8_t volume)': (_m: Machine, s: OldSpeaker, v: number) => s.loud(v),
      'void update()': (m: Machine, s: OldSpeaker) => s.look(m),
      'void write(uint8_t value)': (m: Machine, _s: OldSpeaker, value: number) => m.world.drive(SPEAKER, { volts: (value / 255) * m.world.chip.volts }),
      'void playMusic(const uint8_t* sound, uint16_t rate)': (m: Machine) => m.world.note('m5 old music', 'Kayıtlı sesler bu eski kütüphaneyle burada çalınmaz. M5Unified.h ile M5.Speaker.playRaw() kullan.', 'Recorded sounds are not played here with this old library. Use M5.Speaker.playRaw() of M5Unified.h.'),
    },
  },
  POWER: {
    make: {},
    methods: {
      'void begin()': () => undefined,
      'bool canControl()': yes,
      ...Object.fromEntries(['setPowerBoostKeepOn', 'setAutoBootOnLoad', 'setPowerBoostOnOff', 'setPowerBoostSet', 'setPowerVin', 'setPowerWLEDSet', 'setPowerBtnEn', 'setCharge', 'batteryMode', 'setKeepLightLoad', 'setLowPowerShutdown'].map((name) => [`bool ${name}(bool on)`, yes])),
      'bool setLowPowerShutdownTime(int time)': yes,
      'bool setVinMaxCurrent(uint8_t amps)': yes,
      'bool setChargeVolt(uint8_t volts)': yes,
      'bool isChargeFull()': full,
      'bool isCharging()': (m: Machine) => full(m) - 1,
      'int8_t getBatteryLevel()': (m: Machine) => full(m) * 100,
      'void setWakeupButton(uint8_t pin)': (_m: Machine, p: OldPower, pin: number) => void (p.wakes = pin),
      'void deepSleep(uint64_t us = 0)': (m: Machine, p: OldPower, us: number) => p.nap(m, us, true),
      'void lightSleep(uint64_t us = 0)': (m: Machine, p: OldPower, us: number) => p.nap(m, us, false),
      'void powerOFF()': (m: Machine, p: OldPower) => p.nap(m, 0, true),
      'void reset()': (m: Machine) => m.world.restart(),
    },
  },
  IMU: {
    make: { '()': () => new Imu() },
    methods: {
      'int Init()': (m: Machine, s: Imu) => (s.update(m), -1),
      ...Object.fromEntries(Object.entries(IMU.methods).flatMap(([name, native]) => (/ get(Accel|Gyro)Data\(/.test(name) ? [[name.replace('bool', 'void'), native]] : []))),
      'void getTempData(float* celsius)': IMU.methods['bool getTemp(float* celsius)']!,
    },
  },
  CommUtil: {
    make: {},
    methods: {
      'bool writeCommand(uint8_t address, uint8_t command)': (m: Machine, w: Wires, a: number, command: number) => Number(w.tell(m, a, [command])),
      'bool writeByte(uint8_t address, uint8_t register, uint8_t value)': (m: Machine, w: Wires, a: number, reg: number, v: number) => Number(w.tell(m, a, [reg, v])),
      'bool writeBytes(uint8_t address, uint8_t register, uint8_t* values, uint8_t count)': (m: Machine, w: Wires, a: number, reg: number, r: Ref, n: number) => Number(w.tell(m, a, [reg, ...(r.at.slice(r.i, r.i + n) as number[])])),
      'bool readByte(uint8_t address, uint8_t register, uint8_t* to)': (m: Machine, w: Wires, a: number, reg: number, r: Ref) => given(r, w.fetch(m, a, reg, 1)),
      'bool readBytes(uint8_t address, uint8_t register, uint8_t count, uint8_t* to)': (m: Machine, w: Wires, a: number, reg: number, n: number, r: Ref) => given(r, w.fetch(m, a, reg, n)),
      'void scanID(bool* found)': (m: Machine, w: Wires, r: Ref) => (WIRES.methods['void scanID(bool* found, uint32_t hertz = 100000)'] as (m: Machine, w: Wires, r: Ref, hertz: number) => void)(m, w, r, 100_000),
    },
  },
  M5Stack: single(
    () => new Old(),
    {
      'void begin(bool display = true, bool card = true, bool serial = true, bool wires = false)': (m: Machine, o: Old, display: number, _card: number, serial: number, wires: number) => o.begin(m, display, serial, wires),
      'void update()': (m: Machine, o: Old) => o.update(m),
      'void setPowerBoostKeepOn(bool on)': () => undefined,
      'void setWakeupButton(uint8_t pin)': (_m: Machine, o: Old, pin: number) => void (o.power.wakes = pin),
      'void powerOFF()': (m: Machine, o: Old) => o.power.nap(m, 0, true),
    },
    {
      ...Object.fromEntries(['Lcd', 'lcd'].map((name) => [`M5Display ${name}`, (o: Old) => o.lcd])),
      'POWER Power': (o: Old) => o.power,
      'Button BtnA': (o: Old) => o.keys[0],
      'Button BtnB': (o: Old) => o.keys[1],
      'Button BtnC': (o: Old) => o.keys[2],
      'SPEAKER Speaker': (o: Old) => o.speaker,
      ...Object.fromEntries(['Imu', 'IMU', 'imu'].map((name) => [`IMU ${name}`, (o: Old) => o.imu])),
      'CommUtil I2C': (o: Old) => o.wires,
    },
  ),
};

const COLORS = { BLACK: 0x0000, NAVY: 0x000f, DARKGREEN: 0x03e0, DARKCYAN: 0x03ef, MAROON: 0x7800, PURPLE: 0x780f, OLIVE: 0x7be0, LIGHTGREY: 0xc618, DARKGREY: 0x7bef, BLUE: 0x001f, GREEN: 0x07e0, CYAN: 0x07ff, RED: 0xf800, MAGENTA: 0xf81f, YELLOW: 0xffe0, WHITE: 0xffff, ORANGE: 0xfd20, GREENYELLOW: 0xafe5, PINK: 0xf81f };
const colors = (front: string, list: Record<string, number>): Record<string, [string, number]> => Object.fromEntries(Object.entries(list).map(([name, v]) => [front + name, ['uint16_t', v]]));

export const OLD_M5STACK: Library = {
  ...TFT_ESPI,
  classes,
  constants: {
    ...TFT_ESPI.constants,
    ...colors('TFT_', { LIGHTGREY: 0xc618, PINK: 0xfc9f }),
    ...colors('', COLORS),
    ...colors('ILI9341_', COLORS),
    BTN_A: 0, BTN_B: 1, BTN_C: 2, BUTTON_A: 0, BUTTON_B: 1, BUTTON_C: 2, BUTTON_A_PIN: 39, BUTTON_B_PIN: 38, BUTTON_C_PIN: 37, SPEAKER_PIN: 25, TONE_PIN_CHANNEL: 0, TFCARD_CS_PIN: 4,
    TFT_BL: LIGHT,
  },
  objects: { ...TFT_ESPI.objects, M5: ['M5Stack', () => ({})] },
  needs: [...TFT_ESPI.needs!, 'Wire.h'],
  lacks: (macros) =>
    macros['ARDUINO_M5STACK_CORE']
      ? undefined
      : m5Only('M5Stack.h')(macros) ?? { tr: 'M5Stack.h yalnız M5Stack Core (Basic, Gray, M5GO, Fire) içindir. Bu kartta <M5Unified.h> kullan: M5.begin();, M5.Display ve M5.BtnA aynı biçimde yazılır.', en: 'M5Stack.h is only for the M5Stack Core (Basic, Gray, M5GO, Fire). Use <M5Unified.h> on this board: M5.begin();, M5.Display and M5.BtnA are written the same way.' },
};

const same = (type: string, names: string): string => names.split(' ').map((n) => `m5::${type} &${n} = M5.${n};`).join(' ');
const MOTION = same('IMU_Class', 'Imu');
const PARTS = `M5GFX &Display = M5.Display; M5GFX &Lcd = M5.Display; ${same('Power_Class', 'Power')} ${same('I2C_Class', 'In_I2C Ex_I2C')} ${MOTION}`;

/** The library for the StickC Plus2 only gives the things of M5Unified a second name. */
export const STICK: Library = {
  lacks: m5Only('M5StickCPlus2.h'),
  needs: ['M5Unified.h'],
  code: `class M5StickCP2 {
public:
  void begin() { M5.begin(); }
  void begin(m5_config_t cfg) { M5.begin(cfg); }
  void update() { M5.update(); }
  ${PARTS} ${same('RTC_Class', 'Rtc')} ${same('Speaker_Class', 'Speaker')} ${same('Mic_Class', 'Mic')} ${same('Button_Class', 'BtnA BtnB BtnPWR')}
};
M5StickCP2 StickCP2;`,
};

/** The one for the AtomS3 also has the colored light of the AtomS3 Lite, which takes at most 40 of 255. */
export const ATOM_S3: Library = {
  lacks: m5Only('M5AtomS3.h'),
  needs: ['M5Unified.h', 'FastLED.h'],
  code: `class LedDisplay {
  CRGB dot[1];
public:
  void begin() { FastLED.addLeds<NEOPIXEL, 35>(dot, 1); }
  void drawpix(CRGB color) { dot[0] = color; }
  void setBrightness(uint8_t percent) { FastLED.setBrightness(40 * min((int)percent, 100) / 100); }
  void clear() { dot[0] = CRGB(0, 0, 0); }
  void show() { FastLED.show(); }
};
class M5AtomS3 {
  bool lit = false;
public:
  void begin(bool light = false) { M5.begin(); start(light); }
  void begin(m5_config_t cfg, bool light = false) { M5.begin(cfg); start(light); }
  void update() { M5.update(); if (lit) dis.show(); }
  LedDisplay dis;
  ${PARTS} ${same('Button_Class', 'BtnA')}
private:
  void start(bool light) { lit = light; if (light) dis.begin(); }
};
M5AtomS3 AtomS3;`,
};
