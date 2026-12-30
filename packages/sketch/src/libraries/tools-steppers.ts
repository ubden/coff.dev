import { mode, takes, write } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';
import { repeat } from './tools-help.ts';

/** Which pins are at 1 in each quarter of a full step. The pins are named as the wires 1, 2, 3, 4. */
const FULL = [0b0101, 0b0110, 0b1010, 0b1001];
/** Between two full steps only the wire stays on that both have in common. */
const HALF = FULL.flatMap((now, i) => [now & FULL[(i + 3) % 4]!, now]);
/** Two pins and an inverter do the same work as four. */
const PAIR = [0b10, 0b11, 0b01, 0b00];

const show = (m: Machine, pins: readonly number[], bits: number): void => pins.forEach((pin, i) => write(m, pin, (bits >> i) & 1));

/** The motor of Stepper.h: it turns while the program waits. */
class Stepper {
  private readonly pins: number[];
  private readonly turn: number;
  /** Microseconds between two steps. */
  private pause = 0;
  private place = 0;
  private last = 0;

  constructor(m: Machine, turn: number, pins: number[]) {
    this.turn = turn;
    this.pins = pins;
    for (const pin of pins) mode(m, pin, 'out');
  }

  speed(m: Machine, rpm: number): void {
    takes(m, 20, 0.5);
    this.pause = rpm > 0 ? Math.floor(60e6 / this.turn / rpm) : Infinity;
    if (rpm <= 0) m.world.note('stepper speed', `setSpeed(${rpm}) ile motor hiç dönmez ve step() bitmez. 0'dan büyük bir sayı yaz.`, `With setSpeed(${rpm}) the motor never turns and step() never ends. Write a number above 0.`);
  }

  step(m: Machine, count: number): number {
    if (!this.pause) m.world.note('stepper speed', 'setSpeed(…); yazılmadığı için adımlar çok hızlı geliyor ve motor dönemiyor.', 'The steps come much too fast for the motor because setSpeed(…); is missing.');
    const way = Math.sign(count);
    let left = Math.abs(count);
    const next = (): number | undefined => {
      if (!left) return undefined;
      const due = this.last + this.pause;
      if (m.time < due) return due;
      // The next step counts from this one, so that the time for the pins does not add up.
      this.last = m.time - due < 50 ? due : m.time;
      this.place = (this.place + way + this.turn) % this.turn;
      show(m, this.pins, (this.pins.length === 2 ? PAIR : FULL)[this.place % 4]!);
      return --left ? Math.max(m.time, this.last + this.pause) : undefined;
    };
    return repeat(m, next);
  }
}

export const STEPPER: Library = {
  classes: {
    Stepper: {
      make: {
        '(int steps, int pin1, int pin2)': (m: Machine, steps: number, ...pins: number[]) => new Stepper(m, steps, pins),
        '(int steps, int pin1, int pin2, int pin3, int pin4)': (m: Machine, steps: number, ...pins: number[]) => new Stepper(m, steps, pins),
      },
      methods: {
        'void setSpeed(long rpm)': (m: Machine, s: Stepper, rpm: number) => s.speed(m, rpm),
        'void step(int count)': (m: Machine, s: Stepper, count: number) => s.step(m, count),
        'int version()': () => 5,
      },
    },
  },
};

/** Ways to connect a motor, by their numbers in the library. */
const [BY_PROGRAM, DRIVER, TWO, FOUR, FOUR_HALF] = [0, 1, 2, 4, 8];

/** The motor of AccelStepper.h: it speeds up and slows down, and the program goes on meanwhile. */
class AccelStepper {
  private readonly way: number;
  private readonly pins: number[];
  private enablePin = -1;
  private flipped = 0;
  private enableFlipped = false;
  position = 0;
  target = 0;
  /** Steps in a second, below 0 for backwards. */
  speed = 0;
  most = 1;
  acceleration = 1;
  /** Steps that it has been speeding up, which are as many as it needs to stop. */
  private climb = 0;
  /** The speed comes from the way to the target and not from setSpeed(). */
  private ramps = false;
  /** Microseconds until the next step, 0 while it stands. */
  private pause = 0;
  private last = 0;
  /** Microseconds that the step pin of a driver stays at 1. */
  pulse = 1;

  constructor(m: Machine, way: number, pins: number[], enable: boolean) {
    this.way = way;
    this.pins = way === BY_PROGRAM ? [] : pins.slice(0, way === DRIVER || way === TWO ? 2 : 4);
    if (enable) this.enable(m);
  }

  enable(m: Machine): void {
    for (const pin of this.pins) mode(m, pin, 'out');
    if (this.enablePin >= 0) {
      mode(m, this.enablePin, 'out');
      write(m, this.enablePin, this.enableFlipped ? 0 : 1);
    }
  }
  disable(m: Machine): void {
    show(m, this.pins, this.flipped);
    if (this.enablePin >= 0) write(m, this.enablePin, this.enableFlipped ? 1 : 0);
  }
  setEnablePin(m: Machine, pin: number): void {
    this.enablePin = pin;
    if (pin >= 0) this.enable(m);
  }
  invert(pins: number, enable: boolean): void {
    this.flipped = pins;
    this.enableFlipped = enable;
  }

  get left(): number {
    return this.target - this.position;
  }
  /** Which way it goes: 1 or -1. */
  private get side(): number {
    return this.speed < 0 ? -1 : 1;
  }

  moveTo(target: number): void {
    if (target === this.target) return;
    this.target = target;
    this.ramps = true;
    this.plan();
  }

  /** What the next step will be. It speeds up, keeps its speed or slows down, always by one place on the ramp. */
  private get next(): { climb: number; way: number } {
    const { climb, left } = this;
    const way = climb ? this.side : Math.sign(left);
    // From standing still, n steps take the root of 2 * n / acceleration seconds.
    const top = Math.ceil((this.most * this.most) / (2 * this.acceleration)) + 1;
    // Never faster than it can still stop at the target.
    const now = Math.max(climb - 1, Math.min(climb + 1, top, left * way));
    // Standing still, or about to turn around.
    return now > 0 ? { climb: now, way } : { climb: Math.abs(Math.sign(left)), way: Math.sign(left) };
  }

  private plan(): void {
    const { climb, way } = this.next;
    if (!climb) {
      this.speed = this.pause = this.climb = 0;
      return;
    }
    const seconds = Math.sqrt(2 / this.acceleration) * (Math.sqrt(climb) - Math.sqrt(climb - 1));
    this.pause = Math.max(1 / this.most, seconds) * 1e6;
    this.speed = (way * 1e6) / this.pause;
  }

  setMost(speed: number): void {
    this.most = Math.max(1e-3, Math.abs(speed));
    if (this.ramps) this.plan();
  }
  setAcceleration(acceleration: number): void {
    if (!acceleration) return;
    const wanted = Math.abs(acceleration);
    // The same speed is reached after another number of steps.
    this.climb = Math.round((this.climb * this.acceleration) / wanted);
    this.acceleration = wanted;
    if (this.ramps) this.plan();
  }
  /** A speed that stays as it is, for runSpeed(). */
  setSpeed(m: Machine, speed: number): void {
    takes(m, 25, 0.3);
    if (Math.abs(speed) > this.most && this.most === 1) m.world.note('accel most', `setMaxSpeed(…); yazılmadığı için motor saniyede en çok 1 adım atar. Önce setMaxSpeed(${Math.abs(Math.trunc(speed))}); yaz.`, `Without setMaxSpeed(…); the motor takes one step a second at most. Write setMaxSpeed(${Math.abs(Math.trunc(speed))}); first.`);
    this.speed = Math.max(-this.most, Math.min(this.most, speed));
    this.pause = speed ? Math.abs(1e6 / this.speed) : 0;
    this.ramps = false;
  }

  setPosition(position: number): void {
    this.position = this.target = position;
    this.speed = this.pause = this.climb = 0;
  }

  /** The moment of the next step. */
  get due(): number {
    return this.pause ? this.last + this.pause : Infinity;
  }

  /** Takes a step if it is time for one. */
  runSpeed(m: Machine): boolean {
    takes(m, 12, 0.3);
    const { due } = this;
    if (m.time < due) return false;
    this.last = m.time - due < Math.min(200, this.pause / 4) ? due : m.time;
    this.position += this.side;
    this.output(m);
    return true;
  }
  /** The same with speeding up and slowing down. True while it is under way. */
  run(m: Machine): boolean {
    const { climb } = this.next;
    if (this.runSpeed(m)) {
      takes(m, 160, 1);
      this.climb = climb;
      this.plan();
    }
    return this.speed !== 0 || this.left !== 0;
  }

  private output(m: Machine): void {
    const { position, pins, flipped } = this;
    if (this.way === DRIVER) {
      const [step, direction] = pins as [number, number];
      write(m, direction, (this.speed > 0 ? 1 : 0) ^ ((flipped >> 1) & 1));
      write(m, step, 1 ^ (flipped & 1));
      m.time += this.pulse;
      write(m, step, flipped & 1);
    } else if (this.way === TWO) show(m, pins, PAIR[((position % 4) + 4) % 4]! ^ flipped);
    else if (this.way === FOUR) show(m, pins, FULL[((position % 4) + 4) % 4]! ^ flipped);
    else if (this.way === FOUR_HALF) show(m, pins, HALF[((position % 8) + 8) % 8]! ^ flipped);
  }

  /** Stops as soon as the motor can without losing its place. */
  stop(): void {
    if (this.speed) this.moveTo(this.position + this.side * Math.max(1, this.climb));
  }

  runToPosition(m: Machine): number {
    return repeat(m, () => {
      this.run(m);
      return this.speed || this.left ? Math.max(m.time, this.due) : undefined;
    });
  }
  runToAtSpeed(m: Machine): boolean {
    if (!this.left) return false;
    this.speed = Math.abs(this.speed) * Math.sign(this.left);
    return this.runSpeed(m);
  }
}

const make = (m: Machine, way: number, a: number, b: number, c: number, d: number, enable: number): AccelStepper => {
  if (![BY_PROGRAM, DRIVER, TWO, FOUR, FOUR_HALF].includes(way)) m.stop('AccelStepper burada DRIVER, FULL2WIRE, FULL4WIRE ve HALF4WIRE ile çalışır.', 'AccelStepper works with DRIVER, FULL2WIRE, FULL4WIRE and HALF4WIRE here.');
  return new AccelStepper(m, way, [a, b, c, d], !!enable);
};

const ACCEL: LibClass = {
  make: { '(uint8_t way = 4, uint8_t pin1 = 2, uint8_t pin2 = 3, uint8_t pin3 = 4, uint8_t pin4 = 5, bool enable = true)': make },
  methods: {
    'void moveTo(long position)': (m: Machine, s: AccelStepper, to: number) => (takes(m, 60, 0.5), s.moveTo(to)),
    'void move(long steps)': (m: Machine, s: AccelStepper, by: number) => (takes(m, 60, 0.5), s.moveTo(s.position + by)),
    'bool run()': (m: Machine, s: AccelStepper) => Number(s.run(m)),
    'bool runSpeed()': (m: Machine, s: AccelStepper) => Number(s.runSpeed(m)),
    'void setMaxSpeed(float speed)': (_m: Machine, s: AccelStepper, speed: number) => s.setMost(speed),
    'float maxSpeed()': (_m: Machine, s: AccelStepper) => s.most,
    'void setAcceleration(float acceleration)': (_m: Machine, s: AccelStepper, acceleration: number) => s.setAcceleration(acceleration),
    'float acceleration()': (_m: Machine, s: AccelStepper) => s.acceleration,
    'void setSpeed(float speed)': (m: Machine, s: AccelStepper, speed: number) => s.setSpeed(m, speed),
    'float speed()': (_m: Machine, s: AccelStepper) => s.speed,
    'long distanceToGo()': (_m: Machine, s: AccelStepper) => s.left,
    'long targetPosition()': (_m: Machine, s: AccelStepper) => s.target,
    'long currentPosition()': (_m: Machine, s: AccelStepper) => s.position,
    'void setCurrentPosition(long position)': (_m: Machine, s: AccelStepper, position: number) => s.setPosition(position),
    'void runToPosition()': (m: Machine, s: AccelStepper) => s.runToPosition(m),
    'bool runSpeedToPosition()': (m: Machine, s: AccelStepper) => Number(s.runToAtSpeed(m)),
    'void runToNewPosition(long position)': (m: Machine, s: AccelStepper, position: number) => {
      s.moveTo(position);
      return s.runToPosition(m);
    },
    'void stop()': (_m: Machine, s: AccelStepper) => s.stop(),
    'void enableOutputs()': (m: Machine, s: AccelStepper) => s.enable(m),
    'void disableOutputs()': (m: Machine, s: AccelStepper) => s.disable(m),
    'void setMinPulseWidth(unsigned int us)': (_m: Machine, s: AccelStepper, us: number) => void (s.pulse = us),
    'void setEnablePin(uint8_t pin = 255)': (m: Machine, s: AccelStepper, pin: number) => s.setEnablePin(m, pin === 255 ? -1 : pin),
    'void setPinsInverted(bool direction = false, bool step = false, bool enable = false)': (_m: Machine, s: AccelStepper, direction: number, step: number, enable: number) => s.invert(step | (direction << 1), !!enable),
    'void setPinsInverted(bool pin1, bool pin2, bool pin3, bool pin4, bool enable)': (_m: Machine, s: AccelStepper, a: number, b: number, c: number, d: number, enable: number) => s.invert(a | (b << 1) | (c << 2) | (d << 3), !!enable),
    'bool isRunning()': (_m: Machine, s: AccelStepper) => Number(s.speed !== 0 || s.left !== 0),
  },
};

/** Several motors that arrive at the same moment, each at a speed of its own that stays the same. */
class Together {
  readonly motors: AccelStepper[] = [];
  moveTo(m: Machine, positions: Ref): void {
    this.motors.forEach((s, i) => s.moveTo(positions.at[positions.i + i] as number));
    const longest = Math.max(...this.motors.map((s) => Math.abs(s.left) / s.most));
    if (longest > 0) for (const s of this.motors) s.setSpeed(m, s.left / longest);
  }
  run(m: Machine): boolean {
    for (const s of this.motors) s.runToAtSpeed(m);
    return this.motors.some((s) => s.left);
  }
}

export const MULTI_STEPPER: Library = {
  classes: {
    MultiStepper: {
      make: { '()': () => new Together() },
      methods: {
        'bool addStepper(AccelStepper stepper)': (_m: Machine, t: Together, s: AccelStepper) => Number(t.motors.length < 10 && t.motors.push(s) > 0),
        'void moveTo(long* positions)': (m: Machine, t: Together, positions: Ref) => t.moveTo(m, positions),
        'bool run()': (m: Machine, t: Together) => Number(t.run(m)),
        'void runSpeedToPosition()': (m: Machine, t: Together) => repeat(m, () => (t.run(m) ? Math.max(m.time, Math.min(...t.motors.filter((s) => s.left).map((s) => s.due))) : undefined)),
      },
    },
  },
  needs: ['AccelStepper.h'],
};

export const ACCEL_STEPPER: Library = {
  classes: { AccelStepper: ACCEL },
  code: 'enum MotorInterfaceType { FUNCTION = 0, DRIVER = 1, FULL2WIRE = 2, FULL3WIRE = 3, FULL4WIRE = 4, HALF3WIRE = 6, HALF4WIRE = 8 };',
};
