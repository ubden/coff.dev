import { takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { later, usualWire } from './tools-help.ts';
import type { TwoWire } from './wire.ts';

const MODE1 = 0;
const MODE2 = 1;
const FIRST = 6;
const PRESCALE = 0xfe;
const [RESTART, AUTO_INCREMENT, SLEEP] = [0x80, 0x20, 0x10];

/** The board with sixteen PWM outputs. */
class PwmDriver {
  private readonly address: number;
  private wire: TwoWire | undefined;
  /** Hertz of the clock in the chip, as the program believes it. */
  clock = 25e6;

  constructor(address: number, wire?: TwoWire) {
    this.address = address;
    this.wire = wire;
  }

  private lines(m: Machine): TwoWire {
    this.wire ??= usualWire(m);
    if (!this.wire.of(m).begun) m.world.note('pwm begin', 'pwm.begin(); yazılmadığı için PCA9685 ile konuşulamıyor.', 'The program cannot talk to the PCA9685 because pwm.begin(); is missing.');
    return this.wire;
  }
  write(m: Machine, place: number, ...bytes: number[]): void {
    if (this.lines(m).send(m, this.address, [place, ...bytes]) === 3) m.world.note('pwm power', 'PCA9685 kartının VCC pini boşta. V+ yalnız servolara elektrik verir, çip VCC ile çalışır.', 'The VCC of the PCA9685 board is open. V+ only feeds the servos; the chip itself runs from VCC.');
  }
  read = (m: Machine, place: number): number => this.lines(m).read(m, this.address, place, 1)[0] ?? 255;

  begin(m: Machine, prescale: number): number {
    this.wire ??= usualWire(m);
    if (!this.wire.of(m).begun) this.wire.begin(m);
    this.write(m, MODE1, RESTART);
    return later(m, 10_000, () => {
      this.clock = 25e6;
      const there = this.wire!.send(m, this.address, []) === 0;
      this.choose(m, prescale || this.scaleFor(1000));
      return Number(there);
    });
  }

  private scaleFor = (hertz: number): number => Math.max(3, Math.min(255, Math.floor(this.clock / (Math.max(1, Math.min(3500, hertz)) * 4096) + 0.5 - 1)));

  /** The frequency can only be changed while the chip sleeps. */
  private choose(m: Machine, scale: number): void {
    const before = this.read(m, MODE1);
    this.write(m, MODE1, (before & ~RESTART) | SLEEP);
    this.write(m, PRESCALE, scale);
    this.write(m, MODE1, before & ~SLEEP);
    m.time += 5000;
    this.write(m, MODE1, (before & ~SLEEP) | RESTART | AUTO_INCREMENT);
  }
  frequency(m: Machine, hertz: number): void {
    takes(m, 60, 1);
    this.choose(m, this.scaleFor(hertz));
  }

  set(m: Machine, output: number, on: number, off: number): void {
    takes(m, 6, 0.3);
    if (output > 15) return m.world.note('pwm output', `PCA9685 kartının çıkışları 0 ile 15 arasındadır, ${output} yok.`, `The outputs of the PCA9685 go from 0 to 15, there is no ${output}.`);
    this.write(m, FIRST + output * 4, on & 255, on >> 8, off & 255, off >> 8);
  }
  /** A share of 4095. 4096 in one of both numbers means always on or always off. */
  share(m: Machine, output: number, value: number, inverse: boolean): void {
    const v = Math.min(4095, value);
    const on = inverse ? 4095 - v : v;
    this.set(m, output, on === 4095 ? 4096 : 0, on === 4095 ? 0 : on === 0 ? 4096 : on);
  }
  pulse(m: Machine, output: number, us: number): void {
    const step = (1e6 * (this.read(m, PRESCALE) + 1)) / this.clock;
    takes(m, 80, 1);
    this.set(m, output, 0, Math.trunc(us / step) & 0xffff);
  }
  output(m: Machine, output: number, off: boolean): number {
    const [low = 0, high = 0] = this.lines(m).read(m, this.address, FIRST + output * 4 + (off ? 2 : 0), 2);
    return low + high * 256;
  }
}

export const PWM_SERVO_DRIVER: Library = {
  classes: {
    Adafruit_PWMServoDriver: {
      make: {
        '(uint8_t address = 64)': (_m: Machine, address: number) => new PwmDriver(address),
        '(uint8_t address, TwoWire wire)': (_m: Machine, address: number, wire: TwoWire) => new PwmDriver(address, wire),
      },
      methods: {
        'bool begin(uint8_t prescale = 0)': (m: Machine, p: PwmDriver, prescale: number) => p.begin(m, prescale),
        'void reset()': (m: Machine, p: PwmDriver) => {
          p.write(m, MODE1, RESTART);
          return later(m, 10_000);
        },
        'void sleep()': (m: Machine, p: PwmDriver) => {
          p.write(m, MODE1, p.read(m, MODE1) | SLEEP);
          return later(m, 5000);
        },
        'void wakeup()': (m: Machine, p: PwmDriver) => p.write(m, MODE1, p.read(m, MODE1) & ~SLEEP),
        'void setPWMFreq(float hertz)': (m: Machine, p: PwmDriver, hertz: number) => p.frequency(m, hertz),
        'void setOscillatorFrequency(uint32_t hertz)': (_m: Machine, p: PwmDriver, hertz: number) => void (p.clock = hertz),
        'uint32_t getOscillatorFrequency()': (_m: Machine, p: PwmDriver) => p.clock,
        'void setOutputMode(bool strong)': (m: Machine, p: PwmDriver, strong: number) => p.write(m, MODE2, (p.read(m, MODE2) & ~4) | (strong ? 4 : 0)),
        'uint8_t readPrescale()': (m: Machine, p: PwmDriver) => p.read(m, PRESCALE),
        'uint8_t setPWM(uint8_t output, uint16_t on, uint16_t off)': (m: Machine, p: PwmDriver, output: number, on: number, off: number) => (p.set(m, output, on, off), 0),
        'void setPin(uint8_t output, uint16_t value, bool inverse = false)': (m: Machine, p: PwmDriver, output: number, value: number, inverse: number) => p.share(m, output, value, !!inverse),
        'void writeMicroseconds(uint8_t output, uint16_t us)': (m: Machine, p: PwmDriver, output: number, us: number) => p.pulse(m, output, us),
        'uint16_t getPWM(uint8_t output, bool off = false)': (m: Machine, p: PwmDriver, output: number, off: number) => p.output(m, output, !!off),
      },
    },
  },
  needs: ['Wire.h'],
};
