import { digital, mode, takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { FnRef, type Machine } from '../machine.ts';
import { noteFloating } from './tools-help.ts';

/** The numbers that pinMode takes. */
const setPin = (m: Machine, pin: number, way: number): void => mode(m, pin, way === 2 || way === 5 ? 'up' : way === 9 ? 'down' : way === 1 ? 'out' : 'in');
const millis = (m: Machine): number => Math.floor(m.time / 1000);

/** A pin that counts as changed only when its level has stayed the same for a while. */
class Bounce {
  private pin = -1;
  interval = 10;
  /** The level the program knows, and the one that was seen last. */
  steady = 0;
  private seen = 0;
  private since = 0;
  private changedAt = 0;
  private lasted = 0;
  changed = false;
  /** For the class Button: the level while it is pressed. */
  pressed = 1;

  attach(m: Machine, pin: number, way?: number): void {
    if (way !== undefined) setPin(m, pin, way);
    else if (!m.world.chip.pins.has(pin)) mode(m, pin, 'in');
    this.pin = pin;
    this.steady = this.seen = digital(m, pin);
    this.since = this.changedAt = millis(m);
    noteFloating(m, pin);
  }

  update(m: Machine): number {
    takes(m, 5, 0.3);
    this.changed = false;
    if (this.pin < 0) {
      m.world.note('bounce attach', 'attach(pin, INPUT_PULLUP); yazılmadığı için hiçbir düğme okunmuyor.', 'No button is read because attach(pin, INPUT_PULLUP); is missing.');
      return 0;
    }
    const now = millis(m);
    const level = digital(m, this.pin);
    if (level !== this.seen) {
      this.seen = level;
      this.since = now;
    } else if (level !== this.steady && now - this.since >= this.interval) {
      this.steady = level;
      this.lasted = now - this.changedAt;
      this.changedAt = now;
      this.changed = true;
    }
    return Number(this.changed);
  }

  /** It has just become this level. */
  became = (level: number): number => Number(this.changed && this.steady === level);
  time = (m: Machine): number => (millis(m) - this.changedAt) >>> 0;
  get before(): number {
    return this.lasted;
  }
}

const BOUNCE: LibClass['methods'] = {
  'void attach(int pin)': (m: Machine, b: Bounce, pin: number) => b.attach(m, pin),
  'void attach(int pin, int mode)': (m: Machine, b: Bounce, pin: number, way: number) => b.attach(m, pin, way),
  'void interval(uint16_t ms)': (_m: Machine, b: Bounce, ms: number) => void (b.interval = ms),
  'bool update()': (m: Machine, b: Bounce) => b.update(m),
  'bool read()': (_m: Machine, b: Bounce) => b.steady,
  'bool fell()': (_m: Machine, b: Bounce) => b.became(0),
  'bool rose()': (_m: Machine, b: Bounce) => b.became(1),
  'bool changed()': (_m: Machine, b: Bounce) => Number(b.changed),
  'unsigned long duration()': (m: Machine, b: Bounce) => b.time(m),
  'unsigned long currentDuration()': (m: Machine, b: Bounce) => b.time(m),
  'unsigned long previousDuration()': (_m: Machine, b: Bounce) => b.before,
};
const NAMED: LibClass['methods'] = {
  'void setPressedState(bool level)': (_m: Machine, b: Bounce, level: number) => void (b.pressed = level),
  'bool getPressedState()': (_m: Machine, b: Bounce) => b.pressed,
  'bool isPressed()': (_m: Machine, b: Bounce) => Number(b.steady === b.pressed),
  'bool pressed()': (_m: Machine, b: Bounce) => b.became(b.pressed),
  'bool released()': (_m: Machine, b: Bounce) => b.became(1 - b.pressed),
};
const bounce = (m: Machine, pin: number, ms: number): Bounce => {
  const b = new Bounce();
  b.interval = ms;
  b.attach(m, pin);
  return b;
};

export const BOUNCE2: Library = {
  classes: {
    Bounce: { make: { '()': () => new Bounce(), '(int pin, unsigned long ms)': bounce }, methods: BOUNCE },
    Button: { make: { '()': () => new Bounce() }, methods: { ...BOUNCE, ...NAMED } },
  },
};

/** The button of ezButton: like the one above, but it also counts. */
class EzButton {
  private readonly pin: number;
  private readonly pressedLevel: number;
  debounce = 0;
  /** 0: count when the level falls, 1: when it rises, 2: both. */
  counts = 0;
  count = 0;
  private flicker: number;
  private since = 0;
  private steady: number;
  private before: number;
  private asked = false;

  constructor(m: Machine, pin: number, way: number) {
    this.pin = pin;
    setPin(m, pin, way);
    this.pressedLevel = way === 9 ? 1 : 0;
    this.flicker = this.steady = this.before = digital(m, pin);
    noteFloating(m, pin);
  }

  loop(m: Machine): void {
    this.asked = true;
    takes(m, 4, 0.2);
    const now = millis(m);
    const level = digital(m, this.pin);
    if (level !== this.flicker) {
      this.since = now;
      this.flicker = level;
    }
    if (now - this.since < this.debounce) return;
    this.before = this.steady;
    this.steady = level;
    if (this.before !== level && (this.counts === 2 || this.counts === level)) this.count++;
  }

  became(m: Machine, down: boolean): number {
    if (!this.asked) m.world.note(`ezbutton ${this.pin}`, 'loop() içinde önce button.loop(); yazılmalı. Yoksa düğme hiç okunmaz.', 'Write button.loop(); first in your loop(). Without it the button is never read.');
    return Number(this.before !== this.steady && (this.steady === this.pressedLevel) === down);
  }
  state = (): number => this.steady;
  raw = (m: Machine): number => digital(m, this.pin);
}

export const EZ_BUTTON: Library = {
  classes: {
    ezButton: {
      make: { '(int pin, int mode = 2)': (m: Machine, pin: number, way: number) => new EzButton(m, pin, way) },
      methods: {
        'void loop()': (m: Machine, b: EzButton) => b.loop(m),
        'void setDebounceTime(unsigned long ms)': (_m: Machine, b: EzButton, ms: number) => void (b.debounce = ms),
        'int getState()': (_m: Machine, b: EzButton) => b.state(),
        'int getStateRaw()': (m: Machine, b: EzButton) => b.raw(m),
        'bool isPressed()': (m: Machine, b: EzButton) => b.became(m, true),
        'bool isReleased()': (m: Machine, b: EzButton) => b.became(m, false),
        'void setCountMode(int mode)': (_m: Machine, b: EzButton, counts: number) => void (b.counts = counts),
        'unsigned long getCount()': (_m: Machine, b: EzButton) => b.count,
        'void resetCount()': (_m: Machine, b: EzButton) => void (b.count = 0),
      },
    },
  },
  constants: { COUNT_FALLING: 0, COUNT_RISING: 1, COUNT_BOTH: 2 },
};

type Event = 'press' | 'click' | 'double' | 'multi' | 'longStart' | 'long' | 'longStop' | 'idle';

/** Tells one click, two clicks and a long press apart and calls a function of the program for each. */
class OneButton {
  private pin = -1;
  private active = 0;
  /** How long a level has to last, the pause that ends a row of clicks, and the length of a long press. */
  debounce = 50;
  click = 400;
  press = 800;
  /** Milliseconds between two calls during a long press. */
  every = 0;
  readonly calls = new Map<Event, unknown[]>();
  private state: 'wait' | 'down' | 'up' | 'long' = 'wait';
  private since = 0;
  clicks = 0;
  private seen = false;
  private seenAt = 0;
  private steady = false;
  private called = 0;
  private lasted = 0;

  setup(m: Machine, pin: number, way: number, low: boolean): void {
    this.pin = pin;
    this.active = low ? 0 : 1;
    setPin(m, pin, way);
    noteFloating(m, pin);
  }

  private tell(m: Machine, event: Event): void {
    const call = this.calls.get(event);
    if (call) m.call(call[0] as FnRef, ...call.slice(1));
  }

  tick(m: Machine): void {
    if (this.pin < 0) return m.world.note('onebutton pin', 'Düğmenin pini yazılmamış: OneButton button(2, true);', 'The pin of the button is missing: OneButton button(2, true);');
    this.follow(m, digital(m, this.pin) === this.active);
  }

  /** `level`: whether the button is down at this moment. */
  follow(m: Machine, level: boolean): void {
    takes(m, 6, 0.3);
    const now = millis(m);
    if (level !== this.seen) {
      this.seen = level;
      this.seenAt = now;
    } else if (now - this.seenAt >= this.debounce) this.steady = level;
    const { steady: down } = this;
    const passed = now - this.since;
    const go = (state: OneButton['state']): void => {
      this.state = state;
      this.since = now;
    };
    if (this.state === 'wait') {
      if (!down) return;
      this.clicks = 0;
      go('down');
      this.tell(m, 'press');
    } else if (this.state === 'down') {
      if (!down) {
        this.clicks++;
        this.lasted = passed;
        go('up');
      } else if (passed > this.press) {
        this.tell(m, 'longStart');
        this.called = now;
        this.state = 'long';
      }
    } else if (this.state === 'long') {
      if (!down) {
        this.tell(m, 'longStop');
        // The function that is called now may still ask how long it was.
        this.lasted = passed;
        this.state = 'wait';
      } else if (now - this.called >= this.every) {
        this.called = now;
        this.tell(m, 'long');
      }
    } else if (down) {
      go('down');
      this.tell(m, 'press');
    } else if (passed >= this.click || this.clicks === this.most) {
      this.tell(m, this.clicks === 1 ? 'click' : this.clicks === 2 && this.calls.has('double') ? 'double' : 'multi');
      // The function that is called now may still ask how many clicks there were.
      this.state = 'wait';
    }
  }

  /** Nobody has to wait for a second click when the program does not ask for one. */
  private get most(): number {
    return this.calls.has('multi') ? 100 : this.calls.has('double') ? 2 : 1;
  }

  reset(): void {
    this.state = 'wait';
    this.clicks = 0;
  }
  get idle(): boolean {
    return this.state === 'wait';
  }
  get long(): boolean {
    return this.state === 'long';
  }
  /** How long it has been down by now, or was the last time. */
  held = (m: Machine): number => (this.state === 'down' || this.state === 'long' ? millis(m) - this.since : this.lasted);
}

const attach = (event: Event) => (_m: Machine, b: OneButton, ...call: unknown[]): void => {
  // A parameter of the program travels with its type, which the function does not take.
  if (call[0] instanceof FnRef) b.calls.set(event, call.slice(0, 2));
  else b.calls.delete(event);
};
const events: [name: string, event: Event][] = [['Click', 'click'], ['DoubleClick', 'double'], ['MultiClick', 'multi'], ['LongPressStart', 'longStart'], ['DuringLongPress', 'long'], ['LongPressStop', 'longStop'], ['Press', 'press']];
const times: [name: string, field: 'debounce' | 'click' | 'press'][] = [['Debounce', 'debounce'], ['Click', 'click'], ['Press', 'press']];

export const ONE_BUTTON: Library = {
  classes: {
    OneButton: {
      make: {
        '()': () => new OneButton(),
        '(int pin, bool activeLow = true, bool pullup = true)': (m: Machine, pin: number, low: number, pullup: number) => {
          const b = new OneButton();
          b.setup(m, pin, pullup ? 2 : 0, !!low);
          return b;
        },
      },
      methods: {
        'void setup(uint8_t pin, uint8_t mode = 2, bool activeLow = true)': (m: Machine, b: OneButton, pin: number, way: number, low: number) => b.setup(m, pin, way, !!low),
        ...Object.fromEntries(events.flatMap(([name, event]) => [
          [`void attach${name}(function run)`, attach(event)],
          [`void attach${name}(function run, any value)`, attach(event)],
        ])),
        ...Object.fromEntries(times.flatMap(([name, field]) => ['Ms', 'Ticks'].map((unit) => [`void set${name}${unit}(unsigned int ms)`, (_m: Machine, b: OneButton, ms: number) => void (b[field] = ms)]))),
        'void setLongPressIntervalMs(unsigned int ms)': (_m: Machine, b: OneButton, ms: number) => void (b.every = ms),
        'void tick()': (m: Machine, b: OneButton) => b.tick(m),
        'void tick(bool active)': (m: Machine, b: OneButton, active: number) => b.follow(m, !!active),
        'void reset()': (_m: Machine, b: OneButton) => b.reset(),
        'int getNumberClicks()': (_m: Machine, b: OneButton) => b.clicks,
        'bool isIdle()': (_m: Machine, b: OneButton) => Number(b.idle),
        'bool isLongPressed()': (_m: Machine, b: OneButton) => Number(b.long),
        'unsigned long getPressedMs()': (m: Machine, b: OneButton) => b.held(m),
      },
    },
  },
};
