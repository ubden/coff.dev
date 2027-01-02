import { charsText } from '../compile.ts';
import { counted, listed, mode, takes, write } from '../core.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref, Wait } from '../machine.ts';

/** More digits need a changed library. */
const MOST = 8;
const DOT = 0x80;
const DASH = 0x40;
/** Bars of each sign, bit 0 is the one on top, then clockwise, bit 6 is the one in the middle. M and W cannot be shown. */
const SIGNS: Record<string, number> = {
  0: 0x3f, 1: 0x06, 2: 0x5b, 3: 0x4f, 4: 0x66, 5: 0x6d, 6: 0x7d, 7: 0x07, 8: 0x7f, 9: 0x6f,
  A: 0x77, B: 0x7c, C: 0x39, D: 0x5e, E: 0x79, F: 0x71, G: 0x3d, H: 0x76, I: 0x30, J: 0x0e, K: 0x76, L: 0x38, M: 0, N: 0x54, O: 0x3f, P: 0x73, Q: 0x67, R: 0x50, S: 0x6d, T: 0x78, U: 0x3e, V: 0x3e, W: 0, X: 0x76, Y: 0x6e, Z: 0x5b,
  ' ': 0, '-': DASH, '.': DOT, '*': 0x63, _: 0x08,
};
/** A break this long, in microseconds, is seen as a flicker. */
const LONG = 40_000;

/** Up to eight digits whose bars share their wires: one part of them is lit at a time, and the program has to go on to the next again and again. */
class SevSeg {
  private digits: number[] = [];
  private bars: number[] = [];
  /** What a pin gets for a digit or a bar that is on. */
  private digitOn = 1;
  private barOn = 1;
  /** Resistors at the bars: digit after digit. Otherwise they are at the digits, and bar after bar is lit. */
  private byDigit = false;
  private waits = false;
  private zeros = false;
  private codes: number[] = [];
  private at = 0;
  private since = 0;
  private lit = 2000;
  private dark = 0;
  private resting = false;
  private called: number | undefined;
  private breaks = 0;

  begin(m: Machine, kind: number, count: number, digits: Ref, bars: Ref, byDigit: number, waits: number, zeros: number, noDot: number): void {
    const many = noDot ? 7 : 8;
    const few = (list: Ref, n: number, name: string, tr: string, en: string): number[] => (list.at.length - list.i < n ? m.stop(`${name} listesinde ${list.at.length - list.i} pin var ama ${n} pin okunuyor. ${tr}`, `The list ${name} has ${list.at.length - list.i} pins, but ${n} are read. ${en}`) : listed(list, n));
    this.digits = few(digits, Math.min(MOST, count), 'digitPins', 'Her hane için bir pin yaz.', 'Write one pin for each digit.');
    this.bars = few(bars, many, 'segmentPins', 'Nokta bağlı değilse begin içindeki son değeri true yap.', 'If the point is not connected, make the last value of begin true.');
    // COMMON_CATHODE, COMMON_ANODE, N_TRANSISTORS, P_TRANSISTORS
    if (kind >= 0 && kind < 4) [this.digitOn, this.barOn] = [[0, 1], [1, 0], [1, 1], [0, 0]][kind] as [number, number];
    this.byDigit = !!byDigit;
    this.waits = !!waits;
    this.zeros = !!zeros;
    for (const [pins, on] of [[this.digits, this.digitOn], [this.bars, this.barOn]] as const) for (const n of pins) mode(m, n, 'out'), write(m, n, 1 - on);
    this.blank(m);
  }

  private ready(m: Machine): boolean {
    if (!this.digits.length) m.world.note('sevseg begin', 'sevseg.begin(...) çağrılmadığı için ekranın pinleri bilinmiyor. setup içine ekle.', 'The pins of the display are unknown because sevseg.begin(...) is missing. Add it to setup.');
    return this.digits.length > 0;
  }

  /** Lights one digit, or one bar of all digits that have it. */
  private light(m: Machine, n: number): void {
    if (this.byDigit) {
      write(m, this.digits[n]!, this.digitOn);
      this.bars.forEach((p, i) => (this.codes[n]! >> i) & 1 && write(m, p, this.barOn));
    } else {
      write(m, this.bars[n]!, this.barOn);
      this.digits.forEach((p, i) => (this.codes[i]! >> n) & 1 && write(m, p, this.digitOn));
    }
  }

  private unlight(m: Machine, n: number): void {
    const [one, all] = this.byDigit ? [this.digits, this.bars] : [this.bars, this.digits];
    const [oneOn, allOn] = this.byDigit ? [this.digitOn, this.barOn] : [this.barOn, this.digitOn];
    for (const p of all) write(m, p, 1 - allOn);
    write(m, one[n]!, 1 - oneOn);
  }

  refresh(m: Machine): void {
    takes(m, 4);
    if (!this.ready(m)) return;
    const turns = (this.byDigit ? this.digits : this.bars).length;
    if (this.waits) return this.round(m, turns);
    const now = counted(m);
    if (this.called !== undefined && now - this.called > LONG && this.codes.some((c) => c) && ++this.breaks === 3)
      m.world.note('sevseg slow', `Ekran titriyor: refreshDisplay() arasında ${Math.round((now - this.called) / 1000)} ms geçiyor. Bu sürede yalnız bir ${this.byDigit ? 'hane' : 'çizgi'} yanar. delay() yerine millis() ile say ve refreshDisplay() her loop turunda çalışsın.`, `The display flickers: ${Math.round((now - this.called) / 1000)} ms pass between two calls of refreshDisplay(), and only one ${this.byDigit ? 'digit' : 'bar'} is lit meanwhile. Count with millis() instead of delay(), so that refreshDisplay() runs in every round of loop.`);
    this.called = now;
    const due = this.since + (this.resting ? this.dark : this.lit);
    if (now < due) return m.same(m.time + due - now);
    this.since = now;
    if (!this.resting) {
      this.unlight(m, this.at);
      if (this.dark) return void (this.resting = true);
    }
    this.resting = false;
    this.at = (this.at + 1) % turns;
    this.light(m, this.at);
  }

  /** The older way: one call shows everything once and waits in between. */
  private round(m: Machine, turns: number): void {
    let n = 0;
    let on = true;
    this.light(m, 0);
    const wait: Wait = {
      until: m.time + this.lit,
      silent: true,
      test: () => {
        while (m.time >= wait.until && n < turns) {
          if (on) this.unlight(m, n++);
          else if (n < turns) this.light(m, n);
          on = !on;
          wait.until = m.time + (on ? this.lit : this.dark);
        }
        return undefined;
      },
    };
    m.wait = wait;
  }

  bright(level: number): void {
    const b = Math.max(-200, Math.min(200, level));
    const us = 1 + Math.trunc((Math.abs(b) * 1999) / 100);
    [this.lit, this.dark] = b > 0 ? [us, 0] : [0, us];
    if (b > 0) this.resting = false;
  }

  blank(m: Machine): void {
    this.codes = this.digits.map(() => 0);
    for (const [pins, on] of [[this.digits, this.digitOn], [this.bars, this.barOn]] as const) for (const n of pins) write(m, n, 1 - on);
  }

  number(m: Machine, value: number, places: number, hex: number): void {
    takes(m, 60);
    if (!this.ready(m)) return;
    const count = this.digits.length;
    const base = hex ? 16 : 10;
    const whole = Math.trunc(value);
    if (whole >= base ** count || whole <= -(base ** (count - 1))) this.codes = this.digits.map(() => DASH);
    else {
      const signs = [...Math.abs(whole).toString(base).toUpperCase().padStart(whole < 0 ? count - 1 : count, '0')];
      // Zeros on the left go, but the one right before the point stays. The minus is always on the left end.
      if (!this.zeros) for (let i = 0; i < signs.length - 1 - Math.max(0, places) && signs[i] === '0'; i++) signs[i] = ' ';
      this.codes = (whole < 0 ? ['-', ...signs] : signs).map((c) => SIGNS[c]!);
    }
    const dot = count - 1 - places;
    if (places >= 0 && dot >= 0) this.codes[dot]! |= DOT;
  }

  text(m: Machine, text: string): void {
    takes(m, 20);
    if (!this.ready(m)) return;
    let i = 0;
    this.codes = this.digits.map(() => {
      if (i >= text.length) return 0;
      const code = SIGNS[text[i++]!.toUpperCase()] ?? DASH;
      // A point has no digit of its own, it goes to the sign before it.
      return text[i] === '.' ? (i++, code | DOT) : code;
    });
  }

  get shapes(): number[] {
    return this.codes;
  }
  set shapes(codes: number[]) {
    this.codes = codes;
  }
  get count(): number {
    return this.digits.length;
  }
}

/** SevSeg: digits whose bars hang right on the pins of the board. */
export const SEVSEG: Library = {
  classes: {
    SevSeg: {
      make: { '()': () => new SevSeg() },
      methods: {
        'void begin(uint8_t kind, uint8_t count, const uint8_t* digitPins, const uint8_t* segmentPins, bool resistorsOnSegments = false, bool updateWithDelays = false, bool leadingZeros = false, bool disableDecPoint = false)': (m: Machine, s: SevSeg, kind: number, count: number, digits: Ref, bars: Ref, byDigit: number, waits: number, zeros: number, noDot: number) => s.begin(m, kind, count, digits, bars, byDigit, waits, zeros, noDot),
        'void refreshDisplay()': (m: Machine, s: SevSeg) => s.refresh(m),
        'void setBrightness(int16_t level)': (_m: Machine, s: SevSeg, level: number) => s.bright(level),
        'void setNumber(int32_t number, int8_t decPlaces = -1, bool hex = false)': (m: Machine, s: SevSeg, v: number, places: number, hex: number) => s.number(m, v, places, hex),
        'void setNumberF(float number, int8_t decPlaces = -1, bool hex = false)': (m: Machine, s: SevSeg, v: number, places: number, hex: number) => {
          const big = Math.fround(v * (hex ? 16 : 10) ** Math.max(0, Math.min(MOST, places)));
          s.number(m, big + (big >= 0 ? 0.5 : -0.5), places, hex);
        },
        'void setChars(const char* text)': (m: Machine, s: SevSeg, text: unknown) => s.text(m, charsText(m, text)),
        'void setSegments(const uint8_t* segments)': (_m: Machine, s: SevSeg, r: Ref) => void (s.shapes = listed(r, s.count)),
        'void getSegments(uint8_t* segments)': (_m: Machine, s: SevSeg, r: Ref) => s.shapes.forEach((v, i) => (r.at[r.i + i] = v)),
        'void setSegmentsDigit(uint8_t digit, uint8_t segments)': (_m: Machine, s: SevSeg, n: number, v: number) => void (n < s.count && (s.shapes[n] = v)),
        'void blank()': (m: Machine, s: SevSeg) => s.blank(m),
        'uint8_t getNumDigits()': (_m: Machine, s: SevSeg) => s.count,
      },
    },
  },
  constants: { COMMON_CATHODE: 0, COMMON_ANODE: 1, N_TRANSISTORS: 2, P_TRANSISTORS: 3, NP_COMMON_CATHODE: 1, NP_COMMON_ANODE: 0, MAXNUMDIGITS: MOST },
};
