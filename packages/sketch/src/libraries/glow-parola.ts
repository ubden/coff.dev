import { charsText } from '../compile.ts';
import { printing, show, takes } from '../core.ts';
import type { Functions, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { isNum, type Type } from '../types.ts';
import { Letters, Matrix } from './glow-matrix.ts';
import { SPI_OBJECT, type Spi } from './spi.ts';

/** Ways in which a text comes and goes, in the order of their numbers. */
const EFFECTS = ['NO_EFFECT', 'PRINT', 'SCROLL_UP', 'SCROLL_DOWN', 'SCROLL_LEFT', 'SCROLL_RIGHT', 'SPRITE', 'SLICE', 'MESH', 'FADE', 'DISSOLVE', 'BLINDS', 'RANDOM', 'WIPE', 'WIPE_CURSOR', 'SCAN_HORIZ', 'SCAN_HORIZX', 'SCAN_VERT', 'SCAN_VERTX', 'OPENING', 'OPENING_CURSOR', 'CLOSING', 'CLOSING_CURSOR', 'SCROLL_UP_LEFT', 'SCROLL_UP_RIGHT', 'SCROLL_DOWN_LEFT', 'SCROLL_DOWN_RIGHT', 'GROW_UP', 'GROW_DOWN'] as const;
type Effect = (typeof EFFECTS)[number];
const [LEFT, CENTER, RIGHT] = [0, 1, 2];
const FULL = 255;

/** A picture: a byte for each column from left to right, the lowest bit on top. */
type Strip = number[];
const down = (c: number, by: number): number => (by >= 0 ? (c << by) & 255 : c >> -by);

/** What stands where while a text comes in, `step` frames before it is complete. For the way out the frames run backwards. */
type Frames = {
  /** How many frames there are before the complete text. */
  count: (rest: Strip, wide: number, out: boolean) => number;
  /** The frame with this many to go. `out`: the text goes away, and what moves goes on in the same direction. */
  draw: (rest: Strip, togo: number, out: boolean) => Strip;
};

/** Moves the whole picture to the side and up or down. */
const moved = (rest: Strip, right: number, low: number): Strip => rest.map((_, x) => down(rest[x - right] ?? 0, low));
const slide = (right: number, low: number): Frames => ({ count: () => 8, draw: (rest, togo, out) => moved(rest, (out ? -right : right) * togo, (out ? -low : low) * togo) });
/** Only some columns are seen. `bar`: the column that is lit as a whole. */
const columns = (count: (wide: number) => number, seen: (x: number, togo: number, wide: number) => boolean, bar?: (x: number, togo: number, wide: number) => boolean): Frames => ({
  count: (_rest, wide) => count(wide),
  draw: (rest, togo) => rest.map((c, x) => (bar?.(x, togo, rest.length) ? FULL : seen(x, togo, rest.length) ? c : 0)),
});
/** Only some rows are seen. */
const rows = (mask: (togo: number) => number): Frames => ({ count: () => 8, draw: (rest, togo) => rest.map((c) => c & mask(togo)) });
const middle = (x: number, wide: number): number => Math.abs(2 * x + 1 - wide) >> 1;
/** The same order of dots each time that looks like chance. */
const chance = (x: number, y: number): number => (x * 37 + y * 101 + x * y * 7) % 8;
const byDots = (order: (x: number, y: number) => number, count: number): Frames => ({
  count: () => count,
  draw: (rest, togo) => rest.map((c, x) => Array.from({ length: 8 }, (_, y) => (order(x, y) < count - togo ? c & (1 << y) : 0)).reduce((a, b) => a | b, 0)),
});

const WAYS: Partial<Record<Effect, Frames>> = {
  SCROLL_UP: slide(0, 1),
  SCROLL_DOWN: slide(0, -1),
  SCROLL_UP_LEFT: slide(1, 1),
  SCROLL_UP_RIGHT: slide(-1, 1),
  SCROLL_DOWN_LEFT: slide(1, -1),
  SCROLL_DOWN_RIGHT: slide(-1, -1),
  // Every second column comes from above, the others from below.
  MESH: { count: () => 8, draw: (rest, togo) => rest.map((c, x) => down(c, x & 1 ? togo : -togo)) },
  DISSOLVE: byDots((x, y) => (x + y) & 1, 2),
  RANDOM: byDots(chance, 8),
  // Bars of four columns close, then they open and the text is behind them.
  BLINDS: { count: () => 8, draw: (rest, togo) => rest.map((c, x) => (togo > 4 ? (x % 4 <= 8 - togo ? FULL : 0) : x % 4 < togo ? FULL : c)) },
  WIPE: columns((wide) => wide, (x, togo, wide) => x < wide - togo),
  WIPE_CURSOR: columns((wide) => wide, (x, togo, wide) => x < wide - togo, (x, togo, wide) => x === wide - togo),
  SCAN_HORIZ: columns((wide) => wide, (x, togo, wide) => x === wide - togo),
  SCAN_HORIZX: columns((wide) => wide, (x, togo, wide) => x !== wide - togo),
  SCAN_VERT: rows((togo) => 1 << (8 - togo)),
  SCAN_VERTX: rows((togo) => ~(1 << (8 - togo)) & 255),
  OPENING: columns((wide) => wide >> 1, (x, togo, wide) => middle(x, wide) < (wide >> 1) - togo),
  OPENING_CURSOR: columns((wide) => wide >> 1, (x, togo, wide) => middle(x, wide) < (wide >> 1) - togo, (x, togo, wide) => middle(x, wide) === (wide >> 1) - togo),
  CLOSING: columns((wide) => wide >> 1, (x, togo, wide) => middle(x, wide) >= togo),
  CLOSING_CURSOR: columns((wide) => wide >> 1, (x, togo, wide) => middle(x, wide) >= togo, (x, togo, wide) => middle(x, wide) === togo - 1),
  GROW_UP: rows((togo) => (FULL << togo) & 255),
  GROW_DOWN: rows((togo) => FULL >> togo),
  // One column after the other flies from the right end to its place, and leaves to the left.
  SLICE: {
    count: (rest, wide, out) => rest.reduce((sum, c, x) => sum + (c ? (out ? x + 1 : wide - 1 - x) : 0), 0),
    draw: (rest, togo, out) => {
      const now = rest.map(() => 0);
      const full = rest.flatMap((c, x) => (c ? [x] : []));
      for (const x of out ? full : full.reverse()) {
        const way = out ? x + 1 : rest.length - 1 - x;
        // Not there yet, or already gone.
        if (togo && togo >= way) togo -= way;
        else {
          now[out ? x - togo : x + togo] = rest[x]!;
          togo = 0;
        }
      }
      return now;
    },
  },
};

/** A picture that moves in front of the text, frame after frame. */
interface Sprite {
  data: Ref | undefined;
  wide: number;
  frames: number;
}
const NOTHING: Sprite = { data: undefined, wide: 0, frames: 1 };
/** It runs to the right and leaves the text behind it, and on the way back it takes the text along. */
const sprite = ({ data, wide, frames }: Sprite): Frames => {
  const count = (_rest: Strip, zone: number) => zone + wide;
  return {
    count,
    draw: (rest, togo, out) => {
      const left = rest.length - togo;
      const frame = Math.abs(count(rest, rest.length) - togo) % Math.max(1, frames);
      return rest.map((c, x) => {
        const i = x - left;
        if (i < 0) return c;
        // The picture is made for the way to the right.
        return data && i < wide ? Number(data.at[data.i + frame * wide + (out ? wide - 1 - i : i)] ?? 0) & 255 : 0;
      });
    },
  };
};

type State = 'start' | 'in' | 'pause' | 'out' | 'end';

/** A part of the display with a text of its own. */
class Zone {
  from: number;
  to: number;
  readonly letters = new Letters();
  /** A list of letters of the program, or a text of its own. */
  text: unknown = '';
  align = CENTER;
  speedIn = 10;
  speedOut = 10;
  pause = 10;
  in = 1;
  out = 1;
  gap = 1;
  space = 0;
  bright = 7;
  inverted = false;
  readonly flips = [false, false];
  sprites = { in: NOTHING, out: NOTHING };
  suspended = false;
  advanced = false;
  state: State = 'start';
  /** Milliseconds at which the last step was made. */
  last = 0;
  private togo = 0;
  /** The text as columns, and where its left end stands in the zone. */
  private strip: Strip = [];
  private at = 0;
  /** The text before, that is still on its way out while the next one comes in. */
  private before: { strip: Strip; at: number } | undefined;

  constructor(from: number, to: number) {
    this.from = from;
    this.to = to;
  }

  get wide(): number {
    return (this.to - this.from + 1) * 8;
  }

  private way(effect: Effect, out: boolean): Frames | undefined {
    return effect === 'SPRITE' ? sprite(out ? this.sprites.out : this.sprites.in) : WAYS[effect];
  }

  strips(m: Machine, text: unknown): Strip {
    const words = typeof text === 'string' ? text : text === undefined ? '' : charsText(m, text);
    return Array.from(words, (c) => this.letters.of(c.charCodeAt(0))).flatMap((c, i) => (i ? [...new Array<number>(this.gap).fill(0), ...c] : c));
  }
  /** The left end of the text when it stands in its place. A text that is too long begins at the left end of the zone. */
  private get place(): number {
    const free = this.wide - this.strip.length;
    return this.align === LEFT || (free < 0 && this.align === CENTER) ? 0 : this.align === RIGHT ? free : free >> 1;
  }
  private view(strip: Strip, at: number): Strip {
    return Array.from({ length: this.wide }, (_, x) => strip[x - at] ?? 0);
  }
  /** First and last column of the text, counted from the right as the library does. */
  get extent(): [number, number] {
    const left = (this.to + 1) * 8 - 1 - Math.max(0, this.place);
    return [Math.max(this.from * 8, left - this.strip.length + 1), left];
  }

  private paint(m: Machine, d: Matrix, now: Strip): void {
    const wide = this.wide;
    for (let x = 0; x < wide; x++) {
      let c = now[this.flips[1] ? wide - 1 - x : x] ?? 0;
      if (this.flips[0]) c = Array.from({ length: 8 }, (_, i) => ((c >> i) & 1) << (7 - i)).reduce((a, b) => a | b, 0);
      d.columns[(this.to + 1) * 8 - 1 - x] = this.inverted ? ~c & 255 : c;
    }
    d.changed(m);
    this.advanced = true;
  }
  clear(m: Machine, d: Matrix): void {
    this.paint(m, d, []);
  }

  shine(m: Machine, d: Matrix, level: number): void {
    d.order(m, 10, level, this.from, this.to);
  }

  /** Makes the next step if it is time for it. True when the text has come and gone. */
  step(m: Machine, d: Matrix, now: number): boolean {
    this.advanced = false;
    if (this.state === 'end') return true;
    if (this.suspended) return false;
    const wait = this.state === 'in' ? this.speedIn : this.state === 'out' ? this.speedOut : this.state === 'pause' ? this.pause : 0;
    if (now - this.last < wait) return false;
    this.last = now;
    if (this.state === 'start') this.enter(m, d);
    else if (this.state === 'in') this.coming(m, d);
    else {
      if (this.state === 'pause') this.leave();
      this.going(m, d);
    }
    return (this.state as State) === 'end';
  }

  private enter(m: Machine, d: Matrix): void {
    this.strip = this.strips(m, this.text);
    const effect = EFFECTS[this.in];
    this.state = 'in';
    const { wide } = this;
    if (effect === 'SCROLL_LEFT' || effect === 'SCROLL_RIGHT') this.at = effect === 'SCROLL_LEFT' ? wide : -this.strip.length;
    else {
      this.at = this.place;
      this.before = undefined;
      if (effect === 'FADE') this.togo = this.bright + 1;
      else this.togo = (this.way(effect!, false)?.count(this.view(this.strip, this.at), wide, false) ?? 0) + 1;
    }
    this.coming(m, d);
  }

  /** Where a text that runs sideways stops: in its place, or when its other end has come in. */
  private get stop(): number {
    const { wide, strip } = this;
    const long = strip.length > wide;
    return EFFECTS[this.in] === 'SCROLL_LEFT' ? (long ? wide - strip.length : this.place) : long ? 0 : this.place;
  }

  private coming(m: Machine, d: Matrix): void {
    const effect = EFFECTS[this.in]!;
    if (effect === 'NO_EFFECT') this.state = 'pause';
    else if (effect === 'SCROLL_LEFT' || effect === 'SCROLL_RIGHT') {
      const by = effect === 'SCROLL_LEFT' ? -1 : 1;
      if (this.at !== this.stop) this.at += by;
      const now = this.view(this.strip, this.at);
      if (this.before) {
        this.before.at += by;
        this.view(this.before.strip, this.before.at).forEach((c, x) => (now[x] = now[x]! | c));
      }
      this.paint(m, d, now);
      if (this.at === this.stop) this.state = 'pause';
    } else {
      this.togo--;
      const rest = this.view(this.strip, this.at);
      if (effect === 'FADE') {
        this.shine(m, d, this.bright - this.togo);
        if (this.togo === this.bright) this.paint(m, d, rest);
      } else this.paint(m, d, this.togo ? (this.way(effect, false)?.draw(rest, this.togo, false) ?? rest) : rest);
      if (!this.togo) this.state = 'pause';
    }
  }

  private leave(): void {
    this.state = 'out';
    this.togo = 0;
    this.before = undefined;
  }

  private going(m: Machine, d: Matrix): void {
    const effect = EFFECTS[this.out]!;
    const { wide } = this;
    if (effect === 'NO_EFFECT') this.state = 'end';
    else if (effect === 'SCROLL_LEFT' || effect === 'SCROLL_RIGHT') {
      const by = effect === 'SCROLL_LEFT' ? -1 : 1;
      this.at += by;
      this.paint(m, d, this.view(this.strip, this.at));
      const gone = by < 0 ? this.at + this.strip.length <= 0 : this.at >= wide;
      // With a gap the next text follows before this one has left.
      const near = this.space > 0 && (by < 0 ? this.at + this.strip.length <= wide - this.space : this.at >= this.space);
      if (near && !gone) this.before = { strip: this.strip, at: this.at };
      if (gone || near) this.state = 'end';
    } else {
      const rest = this.view(this.strip, this.at);
      const count = effect === 'FADE' ? this.bright : (this.way(effect, true)?.count(rest, wide, true) ?? 0);
      this.togo++;
      if (this.togo > count) {
        this.clear(m, d);
        if (effect === 'FADE') this.shine(m, d, this.bright);
        this.state = 'end';
      } else if (effect === 'FADE') this.shine(m, d, this.bright - this.togo);
      else this.paint(m, d, this.way(effect, true)!.draw(rest, this.togo, true));
    }
  }
}

/** Texts that come, stay and go on a row of matrices. */
class Parola {
  readonly matrix: Matrix;
  zones: Zone[];

  constructor(matrix: Matrix) {
    this.matrix = matrix;
    this.zones = [new Zone(0, matrix.count - 1)];
  }

  begin(m: Machine, zones: number): number {
    if (zones < 1 || zones > this.matrix.count) return 0;
    this.matrix.begin(m);
    this.zones = Array.from({ length: zones }, () => new Zone(0, this.matrix.count - 1));
    return 1;
  }

  /** The zone with this number. The library does nothing for one that is not there. */
  zone(n: number, run: (z: Zone) => void): void {
    const z = this.zones[n];
    if (z) run(z);
  }

  animate(m: Machine): boolean {
    takes(m, 12, 0.4);
    if (!this.matrix.begun) {
      this.matrix.changed(m);
      return true;
    }
    // Every zone gets its turn, also when one is finished.
    return this.zones.map((z) => z.step(m, this.matrix, Math.floor(m.time / 1000))).some((done) => done);
  }

  words(n: number, text: unknown, align: number, speed: number, pause: number, into: number, out: number): void {
    this.zone(n, (z) => Object.assign(z, { text, align, speedIn: speed, speedOut: speed, pause, in: into, out, state: 'start' }));
  }

  /** Shows a text at once. */
  print(m: Machine, text: string): number {
    const z = this.zones[0]!;
    const kept = { in: z.in, out: z.out, pause: z.pause };
    // Behind a line comes its end, which is a text of its own for this display.
    if (/\r\n$/.test(text)) {
      m.world.note('parola println', 'println ile yazı hemen silinir, çünkü bu ekran satır sonunu ayrı bir yazı sayar. println yerine print yaz.', 'With println the text vanishes at once, because this display takes the end of the line for a text of its own. Write print in place of println.');
      text = '';
    }
    Object.assign(z, { text, in: 1, out: 0, pause: 0, state: 'start' });
    // It comes, and leaves without an effect.
    if (this.matrix.begun) for (let i = 0; i < 4; i++) z.step(m, this.matrix, Math.floor(m.time / 1000));
    else this.matrix.changed(m);
    Object.assign(z, kept);
    return text.length;
  }

  /** Numbers go out in pieces, and each piece takes the place of the one before. */
  number(m: Machine, value: unknown, type: Type, base?: number): number {
    const text = show(m, value, type, base);
    if (isNum(type) && (type.float || /^-/.test(text)) && /^-?\d+(\.\d+)?$/.test(text) && text.length > 1) {
      m.world.note('parola number', 'Ekranda sayının yalnız son parçası kalır, çünkü eksi işareti, nokta ve basamaklar ayrı ayrı yazılır. Sayıyı önce yazıya çevir: P.print(String(sayi));', 'Only the last piece of the number stays on the display, because the minus, the point and the digits are written one by one. Turn the number into a text first: P.print(String(value));');
      return this.print(m, type.float && text.includes('.') ? text.at(-1)! : text.replace('-', ''));
    }
    return this.print(m, text);
  }
}

const both = <T extends unknown[]>(text: string, run: (z: Zone, m: Machine, p: Parola, ...values: T) => void): Functions => {
  // Every setting is there twice: for all zones, and with the number of a zone in front.
  const [name, values] = [text.slice(0, text.indexOf('(')), text.slice(text.indexOf('(') + 1)];
  return {
    [`void ${name}(${values}`]: (m: Machine, p: Parola, ...v: T) => p.zones.forEach((z) => run(z, m, p, ...v)),
    [`void ${name}(uint8_t zone${values === ')' ? '' : ', '}${values}`]: (m: Machine, p: Parola, n: number, ...v: T) => p.zone(n, (z) => run(z, m, p, ...v)),
  } as unknown as Functions;
};
const read = (type: string, name: string, of: (z: Zone) => number): Functions => ({
  [`${type} ${name}()`]: (_m: Machine, p: Parola) => of(p.zones[0]!),
  [`${type} ${name}(uint8_t zone)`]: (_m: Machine, p: Parola, n: number) => (p.zones[n] ? of(p.zones[n]!) : 0),
});
const set = (to: Ref, value: number): void => void (to.at[to.i] = value);

export const MD_PAROLA: Library = {
  code: `enum textPosition_t { PA_LEFT, PA_CENTER, PA_RIGHT };
enum textEffect_t { ${EFFECTS.map((e) => `PA_${e}`).join(', ')} };
enum zoneEffect_t { PA_FLIP_UD, PA_FLIP_LR };`,
  // A macro in the real library: how many items a list has.
  functions: { 'unsigned int ARRAY_SIZE(any list)': (_m: Machine, list: unknown) => (list instanceof Ref ? list.at.length : 0) },
  classes: {
    MD_Parola: {
      make: {
        '(moduleType_t kind, uint8_t data, uint8_t clock, uint8_t select, uint8_t count = 1)': (_m: Machine, kind: number, data: number, clock: number, select: number, count: number) => new Parola(new Matrix(kind, select, count, { data, clock })),
        '(moduleType_t kind, uint8_t select, uint8_t count = 1)': (_m: Machine, kind: number, select: number, count: number) => new Parola(new Matrix(kind, select, count)),
        '(moduleType_t kind, SPIClass& spi, uint8_t select, uint8_t count = 1)': (_m: Machine, kind: number, spi: Ref, select: number, count: number) => new Parola(new Matrix(kind, select, count, undefined, (spi.at[spi.i] as Spi) ?? SPI_OBJECT)),
      },
      methods: {
        ...printing<Parola>((m, p, text) => p.print(m, text)),
        'size_t print(any value)': (m: Machine, p: Parola, v: unknown, t: Type) => p.number(m, v, t),
        'size_t print(any value, int base)': (m: Machine, p: Parola, v: unknown, t: Type, base: number) => p.number(m, v, t, base),
        'bool begin()': (m: Machine, p: Parola) => p.begin(m, 1),
        'bool begin(uint8_t zones)': (m: Machine, p: Parola, n: number) => p.begin(m, n),
        'bool displayAnimate()': (m: Machine, p: Parola) => (p.animate(m) ? 1 : 0),
        'bool getZoneStatus(uint8_t zone)': (_m: Machine, p: Parola, n: number) => ((p.zones[n]?.state ?? 'end') === 'end' ? 1 : 0),
        ...both('displayClear()', (z, m, p) => z.clear(m, p.matrix)),
        ...both('displayReset()', (z) => (z.state = 'start')),
        'void displayShutdown(bool sleeps)': (m: Machine, p: Parola, sleeps: number) => p.matrix.order(m, 12, sleeps ? 0 : 1),
        'void displaySuspend(bool stands)': (_m: Machine, p: Parola, on: number) => p.zones.forEach((z) => (z.suspended = !!on)),
        'bool isAnimationAdvanced()': (_m: Machine, p: Parola) => (p.zones.some((z) => z.advanced) ? 1 : 0),
        'void getZone(uint8_t zone, uint8_t& from, uint8_t& to)': (_m: Machine, p: Parola, n: number, from: Ref, to: Ref) => p.zone(n, (z) => (set(from, z.from), set(to, z.to))),
        'bool setZone(uint8_t zone, uint8_t from, uint8_t to)': (_m: Machine, p: Parola, n: number, from: number, to: number) => {
          if (n >= p.zones.length || from > to || to >= p.matrix.count) return 0;
          p.zone(n, (z) => Object.assign(z, { from, to }));
          return 1;
        },
        'void displayScroll(const char* text, textPosition_t align, textEffect_t effect, uint16_t speed)': (_m: Machine, p: Parola, text: unknown, align: number, effect: number, speed: number) => p.words(0, text, align, speed, 0, effect, effect),
        'void displayText(const char* text, textPosition_t align, uint16_t speed, uint16_t pause, textEffect_t in, textEffect_t out = 0)': (_m: Machine, p: Parola, text: unknown, align: number, speed: number, pause: number, into: number, out: number) => p.words(0, text, align, speed, pause, into, out),
        'void displayZoneText(uint8_t zone, const char* text, textPosition_t align, uint16_t speed, uint16_t pause, textEffect_t in, textEffect_t out = 0)': (_m: Machine, p: Parola, n: number, text: unknown, align: number, speed: number, pause: number, into: number, out: number) => p.words(n, text, align, speed, pause, into, out),
        ...both<[number]>('setCharSpacing(uint8_t columns)', (z, _m, _p, v) => (z.gap = v)),
        ...both<[number]>('setIntensity(uint8_t level)', (z, m, p, v) => {
          z.bright = Math.min(15, v);
          z.shine(m, p.matrix, z.bright);
        }),
        ...both<[number]>('setInvert(uint8_t on)', (z, _m, _p, v) => (z.inverted = !!v)),
        ...both<[number]>('setPause(uint16_t ms)', (z, _m, _p, v) => (z.pause = v)),
        'void setScrollSpacing(uint16_t columns)': (_m: Machine, p: Parola, v: number) => p.zones.forEach((z) => (z.space = v)),
        ...both<[number]>('setSpeed(uint16_t ms)', (z, _m, _p, v) => Object.assign(z, { speedIn: v, speedOut: v })),
        ...both<[number, number]>('setSpeedInOut(uint16_t in, uint16_t out)', (z, _m, _p, a, b) => Object.assign(z, { speedIn: a, speedOut: b })),
        ...both<[number]>('setTextAlignment(textPosition_t align)', (z, _m, _p, v) => (z.align = v)),
        ...both<[number, number]>('setTextEffect(textEffect_t in, textEffect_t out)', (z, _m, _p, a, b) => Object.assign(z, { in: a, out: b })),
        ...both<[Ref, number, number, Ref, number, number]>('setSpriteData(const uint8_t* in, uint8_t inWidth, uint8_t inFrames, const uint8_t* out, uint8_t outWidth, uint8_t outFrames)', (z, _m, _p, a, aw, af, b, bw, bf) => (z.sprites = { in: { data: a, wide: aw, frames: af }, out: { data: b, wide: bw, frames: bf } })),
        'void setTextBuffer(const char* text)': (_m: Machine, p: Parola, text: unknown) => p.zone(0, (z) => (z.text = text)),
        'void setTextBuffer(uint8_t zone, const char* text)': (_m: Machine, p: Parola, n: number, text: unknown) => p.zone(n, (z) => (z.text = text)),
        'void setZoneEffect(uint8_t zone, bool on, zoneEffect_t effect)': (_m: Machine, p: Parola, n: number, on: number, effect: number) => p.zone(n, (z) => (z.flips[effect] = !!on)),
        'bool getZoneEffect(uint8_t zone, zoneEffect_t effect)': (_m: Machine, p: Parola, n: number, effect: number) => (p.zones[n]?.flips[effect] ? 1 : 0),
        'void synchZoneStart()': (_m: Machine, p: Parola) => p.zones.forEach((z) => (z.last = p.zones[0]!.last)),
        ...read('uint8_t', 'getCharSpacing', (z) => z.gap),
        ...read('uint8_t', 'getIntensity', (z) => z.bright),
        ...read('bool', 'getInvert', (z) => (z.inverted ? 1 : 0)),
        ...read('uint16_t', 'getPause', (z) => z.pause),
        'uint16_t getScrollSpacing()': (_m: Machine, p: Parola) => p.zones[0]!.space,
        ...read('uint16_t', 'getSpeed', (z) => z.speedIn),
        'uint16_t getSpeedIn(uint8_t zone)': (_m: Machine, p: Parola, n: number) => p.zones[n]?.speedIn ?? 0,
        'uint16_t getSpeedOut(uint8_t zone)': (_m: Machine, p: Parola, n: number) => p.zones[n]?.speedOut ?? 0,
        ...read('textPosition_t', 'getTextAlignment', (z) => z.align),
        'uint16_t getTextColumns(const char* text)': (m: Machine, p: Parola, text: unknown) => p.zones[0]!.strips(m, text).length,
        'uint16_t getTextColumns(uint8_t zone, const char* text)': (m: Machine, p: Parola, n: number, text: unknown) => p.zones[n]?.strips(m, text).length ?? 0,
        'void addChar(uint16_t code, const uint8_t* columns)': (_m: Machine, p: Parola, code: number, data: Ref) => p.zones.forEach((z) => z.letters.own.set(code, data)),
        'bool addChar(uint8_t zone, uint16_t code, const uint8_t* columns)': (_m: Machine, p: Parola, n: number, code: number, data: Ref) => (p.zones[n]?.letters.own.set(code, data) ? 1 : 0),
        'void delChar(uint16_t code)': (_m: Machine, p: Parola, code: number) => p.zones.forEach((z) => z.letters.own.delete(code)),
        'bool delChar(uint8_t zone, uint16_t code)': (_m: Machine, p: Parola, n: number, code: number) => (p.zones[n]?.letters.own.delete(code) ? 1 : 0),
        'void setFont(const uint8_t* table)': (_m: Machine, p: Parola, table: unknown) => p.zones.forEach((z) => z.letters.use(table)),
        'void setFont(uint8_t zone, const uint8_t* table)': (_m: Machine, p: Parola, n: number, table: unknown) => p.zone(n, (z) => z.letters.use(table)),
        'MD_MAX72XX* getGraphicObject()': (_m: Machine, p: Parola) => new Ref([p.matrix], 0),
        'void getDisplayExtent(uint16_t& from, uint16_t& to)': (_m: Machine, p: Parola, from: Ref, to: Ref) => (set(from, 0), set(to, p.matrix.count * 8 - 1)),
        'void getTextExtent(uint16_t& from, uint16_t& to)': (_m: Machine, p: Parola, from: Ref, to: Ref) => p.zone(0, (z) => (set(from, z.extent[0]), set(to, z.extent[1]))),
      },
    },
  },
  needs: ['MD_MAX72xx.h'],
};
