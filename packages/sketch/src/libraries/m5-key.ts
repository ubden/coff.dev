import { digital, mode, takes } from '../core.ts';
import type { LibClass } from '../library.ts';
import type { Machine } from '../machine.ts';

/** What a key has just done. */
const NOTHING = 0;
const CLICKED = 1;
const HELD = 2;
const DECIDED = 3;

/** A key as M5Unified follows it (Button_Class): it counts after 10 ms, a hold after half a second. */
export class Key {
  /** Undefined: this board has no such key. */
  pin: number | undefined;
  debounce = 10;
  hold = 500;
  state = NOTHING;
  clicks = 0;
  /** 0: up, 1: down, 2: held. */
  press = 0;
  before = 0;
  changed = 0;
  last = 0;
  lasted = 0;
  private raw = false;
  private rawChanged = 0;
  private clicked = 0;
  private readonly name: string;
  /** Questions since the last update. */
  private asked = 0;
  private updated = false;

  constructor(name: string) {
    this.name = name;
  }

  /** The resistor that holds it up is on the board. */
  attach(m: Machine, pin: number): void {
    this.pin = pin;
    mode(m, pin, 'in');
  }

  look(m: Machine, ms: number): void {
    this.updated = true;
    if (this.pin !== undefined) this.feed(ms, !digital(m, this.pin));
  }

  feed(ms: number, down: boolean): void {
    this.asked = 0;
    const quiet = ms - this.last > this.debounce;
    this.before = this.press;
    if (this.raw !== down) [this.raw, this.rawChanged] = [down, ms];
    let state = NOTHING;
    if (quiet || ms - this.rawChanged >= this.debounce) {
      if (down !== this.press > 0) this.changed = ms;
      if (down) {
        this.lasted = ms - this.changed;
        if (!this.press) this.press = 1;
        else if (this.press === 1 && this.lasted >= this.hold) [this.press, state] = [2, HELD];
      } else {
        if (this.press === 1) state = CLICKED;
        this.press = 0;
      }
    }
    this.set(ms, state);
  }

  set(ms: number, state: number): void {
    if (this.state === DECIDED) this.clicks = 0;
    this.last = ms;
    if (state === CLICKED) [this.clicks, this.clicked] = [this.clicks + 1, ms];
    else if (state === NOTHING && ms - this.clicked > this.hold && !this.press && this.clicks) {
      if (!this.before && this.state === NOTHING) state = DECIDED;
      else this.clicks = 0;
    }
    this.state = state;
  }

  /** Before each answer: a program that never calls update, or asks for a key that is not there, waits for ever. */
  ask(m: Machine): this {
    takes(m, 1);
    if (this.pin === undefined && this.updated) m.world.note(`m5 key ${this.name}`, `Bu kartta ${this.name} düğmesi yok.`, `This board has no key ${this.name}.`);
    else if (!this.updated && ++this.asked === 20) m.world.note('m5 update', 'Düğmeler okunmuyor: loop() içine M5.update(); yaz.', 'The keys are not read: write M5.update(); into loop().');
    return this;
  }
}

type Say = (k: Key, ms: number) => boolean;
const says = (say: Say) => (m: Machine, k: Key, ms: number): number => Number(say(k.ask(m), ms));
const wasReleaseFor = says((k, ms) => k.before > 0 && !k.press && k.lasted >= ms);

export const KEY: LibClass = {
  make: { '()': () => new Key('Button') },
  methods: {
    'bool isPressed()': says((k) => k.press > 0),
    'bool isReleased()': says((k) => !k.press),
    'bool wasPressed()': says((k) => !k.before && k.press > 0),
    'bool wasReleased()': says((k) => k.before > 0 && !k.press),
    'bool wasClicked()': says((k) => k.state === CLICKED),
    'bool wasHold()': says((k) => k.state === HELD),
    'bool isHolding()': says((k) => k.press === 2),
    'bool wasSingleClicked()': says((k) => k.state === DECIDED && k.clicks === 1),
    'bool wasDoubleClicked()': says((k) => k.state === DECIDED && k.clicks === 2),
    'bool wasDecideClickCount()': says((k) => k.state === DECIDED),
    // The name that it had before. Many older programs have it.
    'bool wasDeciedClickCount()': says((k) => k.state === DECIDED),
    'uint8_t getClickCount()': (m: Machine, k: Key) => k.ask(m).clicks,
    'bool wasChangePressed()': says((k) => k.press > 0 !== k.before > 0),
    'bool wasReleasedAfterHold()': says((k) => !k.press && k.before === 2),
    'bool wasReleaseFor(uint32_t ms)': wasReleaseFor,
    'bool wasReleasefor(uint32_t ms)': wasReleaseFor,
    'bool pressedFor(uint32_t ms)': says((k, ms) => k.press > 0 && k.last - k.changed >= ms),
    'bool releasedFor(uint32_t ms)': says((k, ms) => !k.press && k.last - k.changed >= ms),
    'void setDebounceThresh(uint32_t ms)': (_m: Machine, k: Key, ms: number) => void (k.debounce = ms),
    'uint32_t getDebounceThresh()': (_m: Machine, k: Key) => k.debounce,
    'void setHoldThresh(uint32_t ms)': (_m: Machine, k: Key, ms: number) => void (k.hold = ms),
    'uint32_t getHoldThresh()': (_m: Machine, k: Key) => k.hold,
    // A program can also feed a key with what it has read itself.
    'void setRawState(uint32_t ms, bool pressed)': (_m: Machine, k: Key, ms: number, down: number) => k.feed(ms, !!down),
    'void setState(uint32_t ms, int state)': (_m: Machine, k: Key, ms: number, state: number) => k.set(ms, state),
    'int getState()': (_m: Machine, k: Key) => k.state,
    'uint32_t lastChange()': (_m: Machine, k: Key) => k.changed,
    'uint32_t getUpdateMsec()': (_m: Machine, k: Key) => k.last,
  },
};
