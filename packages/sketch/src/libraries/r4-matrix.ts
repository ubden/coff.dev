import { counted, takes } from '../core.ts';
import { BoardMatrix } from '../devices/glow-board.ts';
import type { Functions, Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import type { Type } from '../types.ts';
import { Canvas, CANVAS_CLASSES, CANVAS_CONSTANTS, DRAWS, FONTS } from './r4-canvas.ts';
import { fromGallery, galleryCode } from './r4-gallery.ts';

const WIDE = 12;
const TALL = 8;
const LIGHTS = WIDE * TALL;
/** One of the pins that lead to the lights. Programs have no name for them. */
const FIRST = 28;
/** Bytes of one picture of a film: three numbers for the lights, one for the time. */
const PICTURE = 16;
/** Microseconds that a program may take from its first picture to begin(). */
const SOON = 50_000;
/** Milliseconds after which a film does not try to catch up any more. */
const LATE = 1000;

/** The steps of a running text, for a program that shows them while it does something else. */
class TextFilm {
  readonly most: number;
  frames: number[][] = [];
  constructor(most: number) {
    this.most = most;
  }
}

/** Pictures in the memory of the program, which it can still change while they are shown. `own`: drawn light by light by the person, so none of the ready ones. */
type Film = { count: number; at: (i: number) => ArrayLike<unknown> | undefined; own?: boolean };

/** The 96 lights of the Arduino UNO R4 WiFi, as Arduino_LED_Matrix.h shows pictures on them. They are on or off, nothing in between. */
class Matrix extends Canvas {
  private begun = false;
  private bits: number[] = [0, 0, 0];
  private film: Film = { count: 0, at: () => undefined };
  private current = 0;
  /** Milliseconds for the picture that is shown. 0: it stays. */
  private interval = 0;
  private last = 0;
  private loop = false;
  private over = false;
  private tell: FnRef | undefined;
  /** What loadPixels has put together last. */
  private readonly held = [0, 0, 0];
  private speed = 100;

  constructor() {
    super(WIDE, TALL);
  }

  private board = (m: Machine): BoardMatrix | undefined => m.world.bus.at(FIRST).find((c) => c.device instanceof BoardMatrix)?.device as BoardMatrix | undefined;
  private show(m: Machine): void {
    if (this.begun) this.board(m)?.show(Array.from({ length: LIGHTS }, (_, i) => (this.bits[i >> 5]! >>> (31 - (i & 31))) & 1));
  }

  begin(m: Machine): number {
    takes(m, 0, 30);
    this.begun = true;
    m.world.unsay?.('matrix begin');
    m.world.drive(FIRST, 'low');
    this.board(m)?.play(() => this.turn(m));
    this.show(m);
    return 1;
  }

  /** A timer asks at each light whether the next picture is due. */
  private turn(m: Machine): void {
    const now = Math.floor(counted(m) / 1000);
    while (this.interval && now - this.last > this.interval) {
      const due = this.last + this.interval + 1;
      this.next(m);
      this.last = now - due > LATE ? now : due;
    }
  }

  next(m: Machine): void {
    const { count, at } = this.film;
    if (!count) return m.world.note('matrix film', 'Gösterilecek resim yok: önce matrix.loadSequence(resimler); ya da matrix.loadFrame(resim); yaz.', 'There is no picture to show: write matrix.loadSequence(frames); or matrix.loadFrame(frame); first.');
    const picture = at(this.current);
    if (!picture) return void m.stop('Filmin dışında bir resim isteniyor.', 'This asks for a picture outside of the film.');
    const numbers = Array.from({ length: 4 }, (_, i) => Number(picture[i] ?? 0) >>> 0);
    this.bits = numbers.slice(0, 3);
    this.interval = numbers[3]!;
    if (!this.film.own && fromGallery(this.bits)) m.world.note('matrix gallery', 'Kütüphanenin hazır resimleri (LEDMATRIX_...) burada yeniden çizildi. Gerçek kartta aynı şeyi gösterir ama bazı ışıkların yeri farklıdır.', 'The pictures of the library (LEDMATRIX_...) are drawn anew here. The real board shows the same things, but single lights are in other places.');
    this.current = (this.current + 1) % count;
    if (!this.current) {
      if (!this.loop) this.interval = 0;
      if (this.tell) m.call(this.tell);
      this.over = true;
    }
    this.show(m);
    this.early(m);
  }
  /** The lights stay dark until the program begins. Many load a picture just before that. */
  private asked = false;
  private early(m: Machine): void {
    if (this.begun || this.asked) return;
    this.asked = true;
    const since = m.time;
    this.board(m)?.play(() => {
      if (!this.begun && m.time - since > SOON) m.world.note('matrix begin', 'LED matrisi karanlık kalıyor, çünkü matrix.begin(); yazılmamış. setup içine ekle.', 'The LED matrix stays dark because matrix.begin(); is missing. Add it to setup.');
    });
  }

  private put(film: Film): void {
    this.current = 0;
    this.film = film;
  }
  loadSequence(m: Machine, frames: unknown, type: Type): void {
    if (!(frames instanceof Ref) || !Array.isArray(frames.at[frames.i])) {
      const one = type.k === 'array' || type.k === 'ptr';
      return void m.stop(`loadSequence bir resim listesi ister: const uint32_t film[][4] = { ... };${one ? ' Tek bir resim için loadFrame kullan.' : ''}`, `loadSequence needs a list of pictures: const uint32_t film[][4] = { ... };${one ? ' For a single picture use loadFrame.' : ''}`);
    }
    this.wrap(frames, (frames.at.length - frames.i) * PICTURE);
  }
  wrap(frames: Ref, bytes: number): void {
    this.put({ count: Math.floor(bytes / PICTURE), at: (i) => frames.at[frames.i + i] as unknown[] | undefined });
  }
  loadText(film: TextFilm): void {
    const { frames } = film;
    this.put({ count: frames.length, at: (i) => frames[i] });
  }
  /** Three numbers of 32 bits, the highest bit of the first one is the light in the top left corner. */
  loadFrame(m: Machine, numbers: readonly number[], own = false): void {
    takes(m, 0, 4);
    const frame = [...numbers.slice(0, 3), 0];
    this.put({ count: 1, at: () => frame, own });
    this.next(m);
    this.interval = 0;
  }
  frame(m: Machine, r: Ref): void {
    const numbers = r.at.slice(r.i, r.i + 3) as number[];
    if (numbers.length < 3) return void m.stop('Bir resim 32 bitlik üç sayıdan oluşur: uint32_t resim[] = { 0x..., 0x..., 0x... };', 'A picture is made of three numbers of 32 bits: uint32_t frame[] = { 0x..., 0x..., 0x... };');
    this.loadFrame(m, numbers);
  }
  renderFrame(m: Machine, n: number): void {
    this.current = n % Math.max(1, this.film.count);
    this.next(m);
    this.interval = 0;
  }
  play(m: Machine, loop: number): void {
    this.loop = !!loop;
    this.over = false;
    this.last = Math.floor(counted(m) / 1000);
    this.next(m);
  }
  done(m: Machine): number {
    this.turn(m);
    const { over } = this;
    this.over = false;
    return Number(over);
  }
  autoscroll(ms: number): void {
    this.interval = ms;
  }
  setCallback(run: unknown): void {
    this.tell = run instanceof FnRef ? run : undefined;
  }

  /** A number for each light: 1 is on. They are pushed together, so a larger one also lights its neighbours. */
  private static pack(pixels: ArrayLike<number>, into: number[]): number[] {
    let word = 0;
    for (let i = 0; i < pixels.length; i++) {
      word = (word | (pixels[i]! & 255)) >>> 0;
      if (i % 32 === 31) into[i >> 5] = word;
      word = (word << 1) >>> 0;
    }
    return into;
  }
  loadPixels(m: Machine, pixels: readonly number[], count: number): void {
    if (count > LIGHTS || pixels.length < count) return void m.stop(`Matriste 8 satırda 12'şer ışık var. Resim için 96 sayı gerekir, listede ${pixels.length} sayı var, istenen ${count}.`, `The matrix has 8 rows of 12 lights. A picture needs 96 numbers; the list has ${pixels.length}, and ${count} are asked for.`);
    takes(m, 0, 12);
    if (pixels.some((v, i) => i < count && v & 254)) m.world.note('matrix pixels', 'renderBitmap içindeki sayılar yalnız 0 ya da 1 olmalı. Işıkların parlaklığı değişmez: daha büyük bir sayı yanındaki ışıkları da yakar.', 'The numbers for renderBitmap can only be 0 or 1. The lights have no shades: a larger number lights those next to it as well.');
    Matrix.pack(pixels.slice(0, count), this.held);
    this.loadFrame(m, this.held, true);
  }
  renderBitmap(m: Machine, bitmap: unknown, rows: number, columns: number): void {
    if (!(bitmap instanceof Ref) || !Array.isArray(bitmap.at[bitmap.i])) return void m.stop('renderBitmap satırlardan oluşan bir liste ister: uint8_t resim[8][12]; Düz bir liste için loadPixels(liste, 96) kullan.', 'renderBitmap needs a list of rows: uint8_t frame[8][12]; For a plain list use loadPixels(list, 96).');
    this.loadPixels(m, (bitmap.at.slice(bitmap.i) as number[][]).flat(), rows * columns);
  }

  /** One light by its number, past the pictures. */
  single(m: Machine, n: number, on: boolean): void {
    if (this.begun) return m.world.note('matrix on', 'on() ve off() begin() sonrasında görünmez: kütüphane ışıkları saniyede 100 kez yeniden yakar. Resmi renderBitmap ile göster.', 'on() and off() cannot be seen after begin(): the library lights everything anew 100 times a second. Show a picture with renderBitmap.');
    if (n >= LIGHTS) return void m.stop(`Matriste 96 ışık var, numaraları 0 ile 95 arasında: ${n} olmaz.`, `The matrix has 96 lights with the numbers 0 to 95, so there is no ${n}.`);
    m.world.drive(FIRST, 'low');
    this.board(m)?.show(Array.from({ length: LIGHTS }, (_, i) => Number(on && i === n)));
  }

  present(m: Machine): void {
    this.loadPixels(m, this.dots, LIGHTS);
  }
  clearAll(m: Machine): void {
    this.loadFrame(m, [0, 0, 0]);
    this.wipe();
  }
  override scrollSpeed(ms: number): void {
    super.scrollSpeed(ms);
    this.speed = ms;
  }
  endAnimation(m: Machine, way: number, film: TextFilm): void {
    film.frames = [];
    let lost = 0;
    this.endText(m, way, (dots) => void (film.frames.length < film.most ? film.frames.push([...Matrix.pack(dots, [0, 0, 0]), this.speed]) : lost++));
    if (lost) m.world.note('matrix film long', `Yazı sonuna kadar gitmiyor: ${film.most + lost} adım gerekir, TEXT_ANIMATION_DEFINE içinde ${film.most} adım yazıyor.`, `The text does not run to its end: it needs ${film.most + lost} steps, and TEXT_ANIMATION_DEFINE has ${film.most}.`);
  }
}

const graphics = (m: Machine): never => m.stop('Çizim ve yazı için ArduinoGraphics kütüphanesi gerekir. En üste #include "ArduinoGraphics.h" yaz, Arduino_LED_Matrix.h satırından önce.', 'Drawing and text need the library ArduinoGraphics. Write #include "ArduinoGraphics.h" at the top, above the line with Arduino_LED_Matrix.h.');
const shades = (m: Machine): never => m.stop('UNO R4 WiFi kartının kütüphanesinde gri ton yok: her ışık ya yanar ya söner. setGrayscaleBits() ve draw() UNO Q kartı içindir. Burada renderBitmap() ya da loadFrame() kullan.', 'The library of the UNO R4 WiFi has no shades of gray: each light is on or off. setGrayscaleBits() and draw() belong to the board UNO Q. Use renderBitmap() or loadFrame() here.');
/** Drawing, and a text that becomes a film. ArduinoGraphics brings them. */
const WITH_GRAPHICS: Functions = {
  ...DRAWS,
  'void endTextAnimation(int way, TextAnimation& film)': (m: Machine, x: Matrix, way: number, film: Ref) => x.endAnimation(m, way, film.at[film.i] as TextFilm),
};
const print = (m: Machine): never => graphics(m);

const R4 = 'ARDUINO_UNOR4_WIFI';
/** Only one board has these lights. */
const only = (what: { tr: string; en: string }): NonNullable<Library['lacks']> => (macros) => (R4 in macros ? undefined : { tr: `${what.tr} Arduino UNO R4 WiFi kartını seç ya da karta bir 8x8 LED matris bağla (MD_MAX72xx kütüphanesi).`, en: `${what.en} Choose the board Arduino UNO R4 WiFi, or connect an 8x8 LED matrix (library MD_MAX72xx).` });
const NO_LIGHTS = { tr: 'Arduino_LED_Matrix.h kartın üstündeki LED matrisi içindir, bu kartta öyle bir matris yok.', en: 'Arduino_LED_Matrix.h is for the LED matrix on a board, and this board has none.' };
const NO_CANVAS = { tr: 'ArduinoGraphics.h burada yalnız UNO R4 WiFi kartının LED matrisine çizer.', en: 'ArduinoGraphics.h only draws on the LED matrix of the UNO R4 WiFi here.' };
const first = (before?: ReadonlySet<string>) => (before?.has('Arduino_LED_Matrix.h') ? { tr: 'ArduinoGraphics.h satırını Arduino_LED_Matrix.h satırının üstüne taşı. Altta kalırsa matris yazı yazamaz.', en: 'Move the line with ArduinoGraphics.h above the one with Arduino_LED_Matrix.h. Below it the matrix cannot write text.' } : undefined);

const MATRIX: Library = {
  lacks: only(NO_LIGHTS),
  classes: {
    TextAnimation: { make: { '(uint32_t steps)': (_m: Machine, steps: number) => new TextFilm(steps) }, methods: {} },
    ArduinoLEDMatrix: {
      make: { '()': () => new Matrix() },
      methods: {
        // Fonts and images are unknown without that library, so nobody gets as far as those functions.
        ...Object.fromEntries(Object.keys(WITH_GRAPHICS).flatMap((text) => (/const (Font|Image)&/.test(text) ? [] : [[text, graphics]]))),
        // Whoever adds the real ones knows the class by this function.
        'size_t print(any value)': print,
        'int begin()': (m: Machine, x: Matrix) => x.begin(m),
        'void clear()': (m: Machine, x: Matrix) => x.clearAll(m),
        'void next()': (m: Machine, x: Matrix) => x.next(m),
        'void loadFrame(const uint32_t* frame)': (m: Machine, x: Matrix, r: Ref) => x.frame(m, r),
        'void renderFrame(uint8_t number)': (m: Machine, x: Matrix, n: number) => x.renderFrame(m, n),
        'void loadSequence(any frames)': (m: Machine, x: Matrix, frames: unknown, type: Type) => x.loadSequence(m, frames, type),
        'void loadWrapper(any frames, uint32_t bytes)': (_m: Machine, x: Matrix, frames: unknown, _type: Type, bytes: number) => (frames instanceof Ref ? x.wrap(frames, bytes) : undefined),
        'void loadTextAnimationSequence(TextAnimation& film)': (_m: Machine, x: Matrix, film: Ref) => x.loadText(film.at[film.i] as TextFilm),
        'void play(bool loop = false)': (m: Machine, x: Matrix, loop: number) => x.play(m, loop),
        'bool sequenceDone()': (m: Machine, x: Matrix) => x.done(m),
        'void autoscroll(uint32_t ms)': (_m: Machine, x: Matrix, ms: number) => x.autoscroll(ms),
        'void setCallback(function run)': (_m: Machine, x: Matrix, run: unknown) => x.setCallback(run),
        'void loadPixels(const uint8_t* pixels, size_t count)': (m: Machine, x: Matrix, r: Ref, n: number) => x.loadPixels(m, r.at.slice(r.i, r.i + LIGHTS) as number[], n),
        'void renderBitmap(any bitmap, int rows, int columns)': (m: Machine, x: Matrix, bitmap: unknown, _type: Type, rows: number, columns: number) => x.renderBitmap(m, bitmap, rows, columns),
        'void on(size_t light)': (m: Machine, x: Matrix, n: number) => x.single(m, n, true),
        'void off(size_t light)': (m: Machine, x: Matrix, n: number) => x.single(m, n, false),
        'void setGrayscaleBits(uint8_t bits)': shades,
        'void draw(const uint8_t* shades)': shades,
      },
    },
  },
  /** Put together when the first program asks for it. */
  get code() {
    return galleryCode();
  },
};

export const R4_MATRIX: Record<string, Library> = {
  'Arduino_LED_Matrix.h': MATRIX,
  'ArduinoGraphics.h': { classes: CANVAS_CLASSES, constants: CANVAS_CONSTANTS, objects: FONTS, printing: (how) => (how === print ? WITH_GRAPHICS : {}), lacks: (macros, before) => only(NO_CANVAS)(macros) ?? first(before) },
  'TextAnimation.h': { needs: ['ArduinoGraphics.h', 'Arduino_LED_Matrix.h'], lacks: (macros, before) => only(NO_LIGHTS)(macros) ?? (before?.has('ArduinoGraphics.h') ? undefined : { tr: 'TextAnimation.h, ArduinoGraphics ile çalışır. Üstüne önce #include "ArduinoGraphics.h", sonra #include "Arduino_LED_Matrix.h" yaz.', en: 'TextAnimation.h works with ArduinoGraphics. Write #include "ArduinoGraphics.h" and then #include "Arduino_LED_Matrix.h" above it.' }) },
};
