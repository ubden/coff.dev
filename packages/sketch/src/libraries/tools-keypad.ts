import { digital, memory, mode, takes, write } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';

const [IDLE, PRESSED, HOLD, RELEASED] = [0, 1, 2, 3];
/** Keys that can be down at the same time. */
const MOST = 10;
/** Places in a `Key` of the program. */
const [SIGN, CODE, STATE, CHANGED] = [0, 1, 2, 3];

/** A field of keys: each one connects a row with a column. */
class Keypad {
  signs: Ref;
  private readonly rows: number[];
  private readonly columns: number[];
  debounce = 10;
  hold = 500;
  listener: FnRef | undefined;
  /** Keys that are down or have just been let go, as the program sees them. */
  readonly keys = Array.from({ length: MOST }, () => [0, -1, IDLE, 0]);
  private looked = -Infinity;
  /** Moment at which the last key changed. */
  private changed = 0;

  constructor(signs: Ref, rows: number[], columns: number[]) {
    this.signs = signs;
    this.rows = rows;
    this.columns = columns;
  }

  /** Looks at the pins, but not more often than the contacts need to come to rest. Tells whether a key changed. */
  look(m: Machine): boolean {
    takes(m, 4);
    const now = m.time / 1000;
    if (now - this.looked <= this.debounce) return false;
    this.looked = now;
    const closed = this.scan(m);
    for (const key of this.keys) {
      if (key[STATE] === IDLE) key.splice(0, 4, 0, -1, IDLE, 0);
      else this.step(m, key, closed.has(key[CODE]!), now);
    }
    for (const code of closed) {
      if (this.keys.some((k) => k[CODE] === code)) continue;
      const free = this.keys.find((k) => k[CODE] === -1);
      if (!free) break;
      free.splice(0, 2, this.sign(m, code), code);
      this.step(m, free, true, now);
    }
    return this.keys.some((k) => k[CHANGED]);
  }

  private sign(m: Machine, code: number): number {
    const { at, i } = this.signs;
    return (at[i + code] as number | undefined) ?? m.stop('makeKeymap içindeki tabloda Keypad satırında yazılandan az tuş var.', 'The table in makeKeymap has fewer keys than the line with Keypad says.');
  }

  /** One column after the other is pulled to 0. A key that is down passes the 0 on to its row. */
  private scan(m: Machine): Set<number> {
    const closed = new Set<number>();
    for (const n of this.rows) mode(m, n, 'up');
    this.columns.forEach((column, c) => {
      mode(m, column, 'out');
      write(m, column, 0);
      this.rows.forEach((row, r) => {
        if (!digital(m, row)) closed.add(r * this.columns.length + c);
      });
      // With an output at 1 two keys in a row would connect 0 with 1.
      write(m, column, 1);
      mode(m, column, 'in');
    });
    return closed;
  }

  private step(m: Machine, key: number[], down: boolean, now: number): void {
    const state = key[STATE]!;
    let next = state;
    if (state === IDLE && down) next = PRESSED;
    else if (state === PRESSED) next = !down ? RELEASED : now - this.changed > this.hold ? HOLD : PRESSED;
    else if (state === HOLD && !down) next = RELEASED;
    else if (state === RELEASED) next = IDLE;
    key[CHANGED] = Number(next !== state);
    if (next === state) return;
    key[STATE] = next;
    if (next === PRESSED) this.changed = now;
    if (this.listener) m.call(this.listener, key[SIGN]);
  }

  get(m: Machine): number {
    const [first] = this.keys as [number[]];
    return this.look(m) && first[CHANGED] && first[STATE] === PRESSED ? first[SIGN]! : 0;
  }

  wait(m: Machine): number {
    let sign = 0;
    let due = m.time;
    const act = (): number | undefined => {
      sign = this.get(m);
      return sign ? undefined : (due = Math.max(due + 1000, m.time));
    };
    const next = act();
    if (next === undefined) return sign;
    m.wait = {
      until: Infinity,
      each: 1000,
      test: () => {
        while (m.time >= due) if (act() === undefined) return sign;
        return undefined;
      },
    };
    return 0;
  }
}

const numbers = (r: Ref, count: number): number[] => r.at.slice(r.i, r.i + count) as number[];
const place = (k: Keypad, test: (key: number[]) => boolean): number => k.keys.findIndex(test);

const KEYPAD_CLASS: LibClass = {
  make: {
    '(char* signs, uint8_t* rowPins, uint8_t* columnPins, uint8_t rows, uint8_t columns)': (m: Machine, signs: Ref, rowPins: Ref, columnPins: Ref, rows: number, columns: number) => {
      const lists = [[rowPins, rows], [columnPins, columns]] as const;
      for (const [pins, count] of lists) if (pins.i + count > pins.at.length) m.stop(`Listede ${pins.at.length} pin var ama ${count} tane isteniyor. ROWS ve COLS sayılarına bak.`, `The list has ${pins.at.length} pins, but ${count} are asked for. Look at the numbers ROWS and COLS.`);
      return new Keypad(signs, numbers(rowPins, rows), numbers(columnPins, columns));
    },
  },
  methods: {
    'char getKey()': (m: Machine, k: Keypad) => k.get(m),
    'bool getKeys()': (m: Machine, k: Keypad) => Number(k.look(m)),
    'char waitForKey()': (m: Machine, k: Keypad) => k.wait(m),
    'bool isPressed(char sign)': (_m: Machine, k: Keypad, sign: number) => Number(k.keys.some((key) => key[SIGN] === sign && key[STATE] === PRESSED && key[CHANGED])),
    'KeyState getState()': (_m: Machine, k: Keypad) => k.keys[0]![STATE],
    'bool keyStateChanged()': (_m: Machine, k: Keypad) => k.keys[0]![CHANGED],
    'uint8_t numKeys()': () => MOST,
    'int findInList(char sign)': (_m: Machine, k: Keypad, sign: number) => place(k, (key) => key[SIGN] === sign),
    'int findInList(int code)': (_m: Machine, k: Keypad, code: number) => place(k, (key) => key[CODE] === code),
    'void setDebounceTime(unsigned int ms)': (_m: Machine, k: Keypad, ms: number) => void (k.debounce = Math.max(1, ms)),
    'void setHoldTime(unsigned int ms)': (_m: Machine, k: Keypad, ms: number) => void (k.hold = ms),
    'void addEventListener(function run)': (_m: Machine, k: Keypad, run: unknown) => void (k.listener = run instanceof FnRef ? run : undefined),
    'void begin(char* signs)': (_m: Machine, k: Keypad, signs: Ref) => void (k.signs = signs),
  },
  fields: { 'Key* key': (k: Keypad) => new Ref(k.keys, 0) },
};

export const KEYPAD: Library = {
  functions: {
    // The table of the program is a list of rows. The library wants one row after the other.
    'char* makeKeymap(any keys)': (_m: Machine, keys: Ref) => new Ref(Array.isArray(keys.at[0]) ? keys.at.flat() : keys.at, 0),
  },
  classes: { Keypad: KEYPAD_CLASS },
  constants: { LIST_MAX: MOST, OPEN: 0, CLOSED: 1 },
  code: `enum KeyState { IDLE, PRESSED, HOLD, RELEASED };
typedef char KeypadEvent;
struct Key { char kchar; int kcode; KeyState kstate; bool stateChanged; };
const char NO_KEY = '\\0';`,
};

/** Pins that can stop the program for a moment when they change, by the chip. Undefined: all of them. */
function quickPins(m: Machine): readonly number[] | undefined {
  const { family, model } = m.world.chip;
  if (family !== 'avr') return undefined;
  if (/328|168/.test(model)) return [2, 3];
  if (/2560/.test(model)) return [2, 3, 18, 19, 20, 21];
  if (/32u4/.test(model)) return [0, 1, 2, 3, 7];
  return /tiny/.test(model) ? [2] : undefined;
}

/** Steps by the levels of both pins before and after: `before * 4 + after`, with the second pin as the higher bit. */
const STEPS = [0, -1, 1, 2, 1, 0, -2, -1, -1, -2, 0, 1, 2, 1, -1, 0];

/** A knob with two contacts that close one after the other. */
class Encoder {
  private readonly pins: readonly [number, number];
  private levels = 0;
  count = 0;

  constructor(m: Machine, first: number, second: number) {
    this.pins = [first, second];
    for (const n of this.pins) mode(m, n, 'up');
    m.time += 2000;
    this.levels = this.look(m);
    const quick = quickPins(m);
    for (const n of this.pins) if (!quick || quick.includes(n)) this.listen(m, n);
  }

  private look = (m: Machine): number => m.world.level(this.pins[0]) | (m.world.level(this.pins[1]) << 1);

  /** Notices every change of the pin, also while the program does something else. */
  private listen(m: Machine, pin: number): void {
    if (!m.world.chip.pins.has(pin)) return;
    let last = m.world.level(pin);
    const { update } = this;
    memory(m).interrupts.set(pin, {
      fn: new FnRef(-1),
      // No function of the program is called. The library only counts.
      mode: 0,
      get last() {
        return last;
      },
      set last(level) {
        last = level;
        takes(m, 5, 0.5);
        update(m);
      },
    });
    m.world.watching = true;
  }

  update = (m: Machine): void => {
    const levels = this.look(m);
    this.count += STEPS[this.levels * 4 + levels]!;
    this.levels = levels;
  };

  read(m: Machine): number {
    takes(m, 5, 0.3);
    this.update(m);
    return this.count | 0;
  }
}

export const ENCODER: Library = {
  classes: {
    Encoder: {
      make: { '(uint8_t first, uint8_t second)': (m: Machine, first: number, second: number) => new Encoder(m, first, second) },
      methods: {
        'int32_t read()': (m: Machine, e: Encoder) => e.read(m),
        'int32_t readAndReset()': (m: Machine, e: Encoder) => {
          const count = e.read(m);
          e.count = 0;
          return count;
        },
        'void write(int32_t count)': (m: Machine, e: Encoder, count: number) => {
          e.read(m);
          e.count = count;
        },
      },
    },
  },
};
