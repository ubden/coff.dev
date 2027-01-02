import { mode, pulse, takes, write } from '../core.ts';
import { sleep } from '../esp.ts';
import type { LibClass } from '../library.ts';
import type { Machine } from '../machine.ts';
import type { Inside } from './m5-boards.ts';
import type { Day, Rtc, Time } from './m5-clock.ts';
import type { Screen } from './lgfx-display.ts';

/** Millivolts of a battery, and how full it is then: the table in Power_Class.inl. */
const LEVELS = [[3300, 0], [3500, 10], [3600, 20], [4100, 100]] as const;
/** More microseconds than anybody waits. */
const NEVER = 2 ** 63;
/** `charge_state_t`. */
export const CHARGE: Record<string, number> = { not_initialized: -3, io_error: -2, undetermined: -1, unsupported: 0, charging: 1, not_charging: 2, full: 3, disabled: 4, discharging: 5, idle: 6 };
/** `Power_Class::pmic_t`. */
export const CHIPS: Record<string, number> = { pmic_unknown: 0, pmic_adc: 1, pmic_axp192: 2, pmic_ip5306: 3, pmic_axp2101: 4, pmic_aw32001: 5, pmic_m5pm1: 6 };

/** More than one state at once. */
export const POWER_CODE = `typedef int charge_state_t; typedef int battery_presence_t;
struct charge_state_set_t { uint32_t bits; bool contains(int state) const { return state > 0 && state < 7 && ((bits >> state) & 1); } bool empty() const { return !bits; } };
namespace m5 { ${[['known', 126], ['any_charging', 2], ['any_not_charging', 124]].map(([name, bits]) => `const charge_state_set_t charge_states_${name} = {${bits}};`).join(' ')} }`;

/** M5.Power. */
export class Power {
  inside: Inside | undefined;
  private readonly display: Screen;
  private readonly rtc: Rtc;
  /** The program lets the battery be charged. */
  fills = true;

  constructor(display: Screen, rtc: Rtc) {
    this.display = display;
    this.rtc = rtc;
  }

  setup(m: Machine, inside: Inside | undefined): void {
    this.inside = inside;
    if (inside?.stay !== undefined) this.hold(m, inside.stay, 1);
  }
  private hold(m: Machine, pin: number, on: number): void {
    mode(m, pin, 'out');
    write(m, pin, on);
  }

  /** Millivolts. 0: the library cannot measure it on this board. */
  volts(m: Machine): number {
    const { battery } = this.inside ?? {};
    if (typeof battery !== 'object') return 0;
    takes(m, 50);
    const half = m.world.volts(battery.pin);
    if (half === undefined) this.full(m);
    return Math.round((half === undefined ? 2.05 : half) * 2000);
  }
  /** Percent. -2: the board has no battery that the library knows. */
  level(m: Machine): number {
    const { battery } = this.inside ?? {};
    if (battery === 'chip') return this.full(m), 100;
    if (!battery) return -2;
    const mv = this.volts(m);
    const i = LEVELS.findIndex(([most]) => mv < most);
    if (i < 0) return 100;
    if (!i) return 0;
    const [[a, from], [b, to]] = [LEVELS[i - 1]!, LEVELS[i]!];
    return from + Math.trunc(((mv - a) * (to - from)) / (b - a));
  }
  private full(m: Machine): void {
    m.world.note('m5 battery', 'Kutunun içindeki pil burada hep dolu sayılır. Gerçek kartta değer zamanla düşer.', 'The battery inside of the case always counts as full here. On the real board the value goes down with time.');
  }

  /** Only the chip of the Core Basic can be asked. Its battery is full here, see `full`. */
  get charge(): number {
    return this.inside?.battery !== 'chip' ? CHARGE['unsupported']! : this.fills ? CHARGE['full']! : CHARGE['disabled']!;
  }
  /** The library has a way to do this on a few other boards only. */
  socket(m: Machine): number {
    m.world.note('m5 socket', 'Bu kartın kırmızı soketindeki 5 V programla açılıp kapatılamaz: hep açıktır. setExtOutput() bu yüzden false verir.', 'The 5 V at the red socket of this board cannot be switched by a program: it is always on. This is why setExtOutput() gives false.');
    return 0;
  }

  /** The red light of the StickC Plus2. */
  red(m: Machine, bright: number): void {
    const pin = this.inside?.red;
    if (pin === undefined) return m.world.note('m5 led', 'Bu kartta M5.Power.setLed() ile yanan bir ışık yok. Renkli ışık için M5.Led kullan.', 'This board has no light for M5.Power.setLed(). For a colored light use M5.Led.');
    pulse(m, pin, bright / 255, 256);
  }

  /** `touch`: a key of the board may end the sleep too. */
  nap(m: Machine, us: number, touch: boolean, deep: boolean): number {
    if (us <= 0) return 0;
    if (deep) this.dark(m);
    const wakes = touch ? this.inside?.wakes : undefined;
    return sleep(m, { ...(us < NEVER && { microseconds: us }), ...(wakes !== undefined && { pin: { n: wakes, level: 0 } }) }, deep);
  }
  private dark(m: Machine): void {
    if (!this.display.cable) return;
    this.display.cable.order(m, 0x10);
    this.display.shine(m, 0);
  }

  /** Until somebody presses the power key. With USB plugged in the board stays on and only sleeps. */
  off(m: Machine): number {
    this.dark(m);
    if (this.inside?.stay !== undefined) this.hold(m, this.inside.stay, 0);
    m.world.note('m5 off', 'Program kartı kapattı. Yeniden başlatmak için karttaki güç ya da reset düğmesine bas.', 'The program has switched the board off. Press the power key or the reset key of the board to start it again.');
    const { wakes } = this.inside ?? {};
    // No pin ever has the level 2, so that only the reset key helps on a board without such a key.
    return sleep(m, { pin: { n: wakes ?? 0, level: wakes === undefined ? 2 : 0 } }, true);
  }

  /** The clock chip wakes the board. Without one the board counts itself. */
  timer(m: Machine, seconds: number): number {
    const real = this.rtc.on ? (this.rtc.timer(m, seconds * 1000) ?? seconds * 1000) : seconds * 1000;
    return this.nap(m, real * 1000, false, true);
  }
  /** Until the clock chip shows this hour and minute, and this day when one is given. */
  until(m: Machine, day: Day | undefined, time: Time): number {
    const now = this.rtc.now(m);
    if (!now || !this.rtc.alarm(m, day, time)) return 0;
    const from = Date.UTC(now.day[0], now.day[1] - 1, now.day[2], ...now.time);
    // The chip compares at every full minute. A number below 0 fits always.
    for (let at = (Math.floor(from / 60_000) + 1) * 60_000; at < from + 400 * 86_400_000; at += 60_000) {
      const d = new Date(at);
      const fits = (want: number | undefined, is: number): boolean => want === undefined || want < 0 || want === is;
      if (fits(time[1], d.getUTCMinutes()) && fits(time[0], d.getUTCHours()) && fits(day?.[2], d.getUTCDate()) && fits(day?.[3], d.getUTCDay())) return this.nap(m, (at - from) * 1000, false, true);
    }
    return 0;
  }
}

/** 1: a chip charges the battery, and the library can talk to it. */
const chip = (p: Power): number => Number(p.inside?.battery === 'chip');
export const POWER: LibClass = {
  make: {},
  methods: {
    'bool begin()': () => 1,
    'int getBatteryLevel()': (m: Machine, p: Power) => p.level(m),
    'int16_t getBatteryVoltage()': (m: Machine, p: Power) => p.volts(m),
    'int32_t getBatteryCurrent()': () => 0,
    // The cable is always plugged in here, and none of the boards measures it.
    'int16_t getVBUSVoltage()': () => -1,
    'bool isCharging()': (_m: Machine, p: Power) => Number(p.charge === CHARGE['charging']),
    'charge_state_t getChargeState()': (_m: Machine, p: Power) => p.charge,
    'charge_state_set_t getChargeStateCaps()': (_m: Machine, p: Power) => [chip(p) * 30],
    'bool canReport(charge_state_t state)': (_m: Machine, p: Power, state: number) => Number(chip(p) && state >= CHARGE['charging']! && state <= CHARGE['disabled']!),
    // None of the boards can tell whether a battery is plugged in.
    'battery_presence_t getBatteryPresence()': () => 0,
    'int getType()': (_m: Machine, p: Power) => (chip(p) ? CHIPS['pmic_ip5306'] : p.inside?.battery ? CHIPS['pmic_adc'] : 0),
    'uint8_t getKeyState()': () => 0,
    'bool setBatteryCharge(bool on)': (_m: Machine, p: Power, on: number) => (chip(p) && (p.fills = !!on), chip(p)),
    'bool setChargeCurrent(uint16_t milliamps)': (_m: Machine, p: Power) => chip(p),
    'bool setChargeVoltage(uint16_t millivolts)': (_m: Machine, p: Power) => chip(p),
    'uint8_t getChargeControlCaps()': (_m: Machine, p: Power) => chip(p) * 7,
    'uint8_t getPowerOutputCaps()': () => 0,
    'bool setExtOutput(bool on, int ports = 255)': (m: Machine, p: Power) => p.socket(m),
    'void setExtPower(bool on, int ports = 255)': (m: Machine, p: Power) => void p.socket(m),
    'bool getExtOutput()': () => 0,
    'bool setUsbOutput(bool on)': () => 0,
    'bool getUsbOutput()': () => 0,
    'void setLed(uint8_t bright = 255)': (m: Machine, p: Power, bright: number) => p.red(m, bright),
    'bool setVibration(uint8_t strength)': (m: Machine) => m.world.note('m5 vibration', 'Bu kartın içinde titreşim motoru yok.', 'There is no vibration motor inside of this board.') ?? 0,
    'void powerOff()': (m: Machine, p: Power) => void p.off(m),
    'void deepSleep(uint64_t us = 18446744073709551615, bool touch = true)': (m: Machine, p: Power, us: number, touch: number) => void p.nap(m, us, !!touch, true),
    'void lightSleep(uint64_t us = 18446744073709551615, bool touch = true)': (m: Machine, p: Power, us: number, touch: number) => void p.nap(m, us, !!touch, false),
    'bool timerSleep(int seconds)': (m: Machine, p: Power, seconds: number) => (p.timer(m, seconds), 0),
    'bool timerSleep(rtc_time_t time)': (m: Machine, p: Power, time: Time) => (p.until(m, undefined, time), 0),
    'bool timerSleep(rtc_date_t date, rtc_time_t time)': (m: Machine, p: Power, day: Day, time: Time) => (p.until(m, day, time), 0),
  },
};
