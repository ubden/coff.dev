import { byName, mode, SerialLine, write } from '../core.ts';
import { LightGrid } from '../devices/aboard.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { FONT_CODE, READY } from './gfx-fonts.ts';
import { drawing, Gfx } from './gfx.ts';
import { LSM303AGR } from './microbit-motion.ts';

/** Pins of the rows and the columns as the Arduino core for the micro:bit V2 counts them. */
const ROWS = [21, 22, 23, 24, 25];
const COLUMNS = [4, 7, 3, 6, 10];
const SIDE = 5;
/** Milliseconds between two steps of a text that runs. */
const PACE = 150;

/** The 5 x 5 lights. A timer of the library goes through the rows, so a picture stays without any help of the program. */
class Lights extends Gfx {
  private readonly dots = new Array<number>(SIDE * SIDE).fill(0);
  private grid: LightGrid | undefined;
  private begun = false;

  constructor() {
    super(SIDE, SIDE);
  }

  begin(m: Machine): number {
    for (const pin of [...ROWS, ...COLUMNS]) mode(m, pin, 'out');
    for (const pin of ROWS) write(m, pin, 0);
    for (const pin of COLUMNS) write(m, pin, 1);
    this.grid = m.world.bus.at(ROWS[0]!).map((c) => c.device).find((d) => d instanceof LightGrid);
    this.begun = true;
    this.dots.fill(0);
    this.show();
    const taken = COLUMNS.filter((pin) => m.world.bus.wired(pin)).sort((a, b) => a - b);
    if (taken.length)
      m.world.note('microbit columns', `Işık alanı çalışırken ${taken.join(', ')} numaralı pinler sürekli açılıp kapanır, çünkü sütunları onlar çalıştırır. Kabloyu 0, 1, 2, 8, 9, 12, 13, 14, 15 ya da 16 numaralı pine tak.`, `While the lights work, the pins ${taken.join(', ')} go on and off all the time because they drive the columns. Put the wire on pin 0, 1, 2, 8, 9, 12, 13, 14, 15 or 16.`);
    return 1;
  }

  protected dot(x: number, y: number, color: number): void {
    this.dots[y * SIDE + x] = color ? 9 : 0;
  }
  override draw(m: Machine, what: () => void): void {
    super.draw(m, what);
    if (!this.begun) m.world.note('microbit begin', 'Işıklar yanmıyor, çünkü setup içinde microbit.begin(); yok.', 'The lights stay dark because microbit.begin(); is missing in setup.');
    this.show();
  }
  private show(words = ''): void {
    if (!this.begun) return;
    this.grid?.draw(this.dots);
    if (this.grid) this.grid.words = words;
  }

  clear(): void {
    this.rect(0, 0, this.width, this.height, 0);
  }
  private letters(): void {
    this.useFace(new Ref([READY['TomThumb']!()], 0));
    this.wrap = false;
    this.color = 1;
  }

  /** One sign stands still, more of them run past. */
  say(m: Machine, words: string): void {
    if (words.length > 1) return this.scroll(m, words, PACE);
    this.draw(m, () => {
      this.letters();
      this.clear();
      [this.x, this.y] = [0, SIDE];
      this.text(words);
    });
    this.show(words);
  }

  /** The program waits until the last letter is there. It stays on the lights. */
  scroll(m: Machine, words: string, pace: number): void {
    const last = -SIDE * (words.length - 1) + 1;
    const step = (at: number): void => {
      this.draw(m, () => {
        this.letters();
        this.clear();
        [this.x, this.y] = [at, SIDE];
        this.text(words);
      });
      this.show(words);
    };
    if (last > SIDE) return;
    let at = SIDE;
    step(at);
    const wait = {
      until: m.time + pace * 1000,
      silent: true,
      test: () => {
        if (m.time < wait.until || at <= last) return undefined;
        step(--at);
        wait.until = m.time + pace * 1000;
        return undefined;
      },
    };
    m.wait = wait;
  }
}

/** Digits behind the point, as the library cuts them: it adds half a step and leaves the rest away. */
const written = (value: number, digits: number): string => {
  const most = Math.min(10, digits < 0 ? Math.max(0, 6 - Math.max(0, Math.floor(Math.log10(Math.abs(value) || 0.1)) + 1)) : digits);
  const up = Math.abs(value) + (most ? 0.5 / 10 ** most : 0);
  const whole = Math.floor(up);
  let rest = up - whole;
  let text = `${value < 0 ? '-' : ''}${whole}${most ? '.' : ''}`;
  for (let i = 0; i < most; i++) {
    rest *= 10;
    text += Math.floor(rest);
    rest -= Math.floor(rest);
  }
  return text;
};

const MATRIX: Functions = {
  // The matrix has its own print, which hides the one of Adafruit GFX. println is still that of Adafruit GFX.
  ...Object.fromEntries(Object.entries(drawing).filter(([text]) => !text.startsWith('size_t print('))),
  'bool begin()': (m: Machine, d: Lights) => d.begin(m),
  'void clear()': (m: Machine, d: Lights) => d.draw(m, () => d.clear()),
  'void show(const uint8_t* bitmap)': (m: Machine, d: Lights, picture: Ref) =>
    d.draw(m, () => {
      d.clear();
      d.bitmap(-3, 0, picture, 8, SIDE, 1);
    }),
  'void print(text string)': (m: Machine, d: Lights, words: string) => d.say(m, words),
  'void print(int32_t i)': (m: Machine, d: Lights, n: number) => d.say(m, String(n)),
  'void print(int i)': (m: Machine, d: Lights, n: number) => d.say(m, String(n)),
  'void print(double f, int precision = 3)': (m: Machine, d: Lights, value: number, digits: number) => {
    const words = written(value, digits);
    // The library also writes the number to the computer.
    const line = byName(m, SerialLine, (l) => l.baud > 0);
    line?.write(m, `${words}\r\n`);
    d.say(m, words);
  },
  'void scrollText(text string, uint8_t stepdelay = 150)': (m: Machine, d: Lights, words: string, pace: number) => d.scroll(m, words, pace),
};

/** Five rows of a picture, the left light in the highest of five bits. */
const PICTURES: Record<string, readonly number[]> = {
  HEART: [0b01010, 0b11111, 0b11111, 0b01110, 0b00100],
  EMPTYHEART: [0b01010, 0b10101, 0b10001, 0b01010, 0b00100],
  NO: [0b10001, 0b01010, 0b00100, 0b01010, 0b10001],
  YES: [0b00000, 0b00001, 0b00010, 0b10100, 0b01000],
  MICROBIT_SMILE: [0b00000, 0b01010, 0b00000, 0b10001, 0b01110],
};
const fields = Object.fromEntries(Object.entries(PICTURES).map(([name, rows]) => [`const uint8_t* ${name}`, () => new Ref([...rows], 0)]));

const only = (macros: Record<string, string>) =>
  'ARDUINO_BBC_MICROBIT_V2' in macros ? undefined : { tr: '"Adafruit_Microbit.h" yalnız BBC micro:bit üzerinde çalışır. 5x5 ışık alanı onun üstündedir.', en: '"Adafruit_Microbit.h" only works on the BBC micro:bit, which has the 5x5 lights.' };

export const MICROBIT: Record<string, Library> = {
  'Adafruit_Microbit.h': {
    code: FONT_CODE,
    classes: {
      Adafruit_Microbit_Matrix: { make: { '()': () => new Lights() }, fields, methods: MATRIX },
      Adafruit_Microbit: {
        make: { '()': () => new Whole() },
        fields: { 'Adafruit_Microbit_Matrix& matrix': (b: Whole) => b.matrix },
        methods: { 'void begin()': (m: Machine, b: Whole) => void b.lights.begin(m) },
      },
    },
    constants: { LED_ON: 1, LED_OFF: 0 },
    needs: ['Adafruit_GFX.h'],
    lacks: only,
  },
  ...LSM303AGR,
};

/** The board as one object, with the lights as a part of it. */
class Whole {
  readonly lights = new Lights();
  readonly matrix = new Ref([this.lights], 0);
}
