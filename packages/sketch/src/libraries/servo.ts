import { memory, takes } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';

/** What a program knows about its servo. The motor itself hangs on the pin and only sees the pulses. */
export class Servo {
  pin = -1;
  least = 544;
  most = 2400;
  width = 1500;
  hertz = 50;

  attach(m: Machine, pin: number, least = 544, most = 2400): number {
    takes(m, 15);
    const { chip, note } = { chip: m.world.chip, note: m.world.note.bind(m.world) };
    if (!chip.pins.has(pin)) {
      note(`pin ${pin}`, `Bu kartta ${pin} numaralı pin yok ya da dışarı çıkmıyor.`, `This board has no pin ${pin}, or it does not lead outside.`);
      return 0;
    }
    Object.assign(this, { pin, least, most });
    // On the boards with an ATmega328P the library needs the timer of two PWM pins.
    if (chip.model === 'atmega328p') for (const n of [9, 10]) memory(m).taken.set(n, 'Servo');
    this.show(m);
    return 1;
  }
  detach(m: Machine): void {
    if (this.pin >= 0) m.world.drive(this.pin, 'low');
    this.pin = -1;
  }
  /** Small numbers are degrees, large ones microseconds. */
  write(m: Machine, value: number): void {
    takes(m, 12);
    if (value < 544) this.width = this.least + Math.trunc((Math.max(0, Math.min(180, value)) * (this.most - this.least)) / 180);
    else this.width = Math.max(this.least, Math.min(this.most, value));
    this.show(m);
  }
  show(m: Machine): void {
    if (this.pin < 0) return;
    memory(m).mode.set(this.pin, 'out');
    m.world.drive(this.pin, { hertz: this.hertz, duty: (this.width * this.hertz) / 1e6 });
  }
  get angle(): number {
    return Math.round(((this.width - this.least) * 180) / (this.most - this.least));
  }
}

const servo: NonNullable<Library['classes']>[string] = {
  make: { '()': () => new Servo() },
  methods: {
    'uint8_t attach(int pin)': (m: Machine, s: Servo, pin: number) => s.attach(m, pin),
    'uint8_t attach(int pin, int least, int most)': (m: Machine, s: Servo, pin: number, a: number, b: number) => s.attach(m, pin, a, b),
    'void detach()': (m: Machine, s: Servo) => s.detach(m),
    'void write(int angle)': (m: Machine, s: Servo, v: number) => s.write(m, v),
    'void writeMicroseconds(int us)': (m: Machine, s: Servo, us: number) => {
      takes(m, 10);
      s.width = Math.max(s.least, Math.min(s.most, us));
      s.show(m);
    },
    'int read()': (_m: Machine, s: Servo) => s.angle,
    'int readMicroseconds()': (_m: Machine, s: Servo) => s.width,
    'bool attached()': (_m: Machine, s: Servo) => Number(s.pin >= 0),
  },
};

export const SERVO: Library = { classes: { Servo: servo }, instead: { esp32: 'ESP32Servo.h' } };

export const ESP32_SERVO: Library = {
  classes: {
    Servo: {
      make: servo.make,
      methods: {
        ...servo.methods,
        'void setPeriodHertz(int hertz)': (m: Machine, s: Servo, hertz: number) => {
          s.hertz = Math.max(40, Math.min(400, hertz));
          s.show(m);
        },
      },
    },
    ESP32PWM: { make: { '()': () => ({}) }, methods: { 'void allocateTimer(int number)': () => 0 } },
  },
  instead: { avr: 'Servo.h', esp8266: 'Servo.h', rp2040: 'Servo.h', other: 'Servo.h' },
};
