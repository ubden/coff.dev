import type { LibClass } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { drawing, Gfx } from './gfx.ts';

/** Bytes that a program can get for one picture. What the board itself needs is taken off roughly. */
const ROOM: Record<string, number> = { atmega328p: 1500, atmega2560: 7000, atmega32u4: 2000, atmega4809: 5500, esp32: 110_000 };

/** A picture in the memory of the board. A program draws on it first and then puts all of it on the display at once. */
class Board extends Gfx {
  /** Bits for a dot: 1, 8 or 16. */
  readonly bits: number;
  /** Bytes from one row to the next with one bit for a dot, otherwise dots. */
  private readonly row: number;
  readonly list: number[];
  /** The board has no room for the picture. It stays dark, as nobody knows what a real board would show. */
  private readonly refused: boolean;

  constructor(m: Machine, bits: number, wide: number, tall: number) {
    super(Math.max(0, wide), Math.max(0, tall));
    this.bits = bits;
    this.row = bits === 1 ? (this.wide + 7) >> 3 : this.wide;
    const bytes = this.row * this.tall * (bits === 16 ? 2 : 1);
    const room = ROOM[m.world.chip.model] ?? Infinity;
    this.refused = bytes > room;
    if (this.refused) m.world.note('canvas room', `Bu resim için bellek yetmez: ${wide} x ${tall} nokta ${bytes} bayt ister, bu kartta yaklaşık ${room} bayt boştur. Daha küçük bir resim seç.`, `There is not enough memory for this picture: ${wide} x ${tall} dots need ${bytes} bytes, and this board has about ${room} free. Choose a smaller picture.`);
    this.list = new Array<number>(this.row * this.tall).fill(0);
  }

  protected dot(x: number, y: number, color: number): void {
    if (this.refused) return;
    if (this.bits > 1) this.list[y * this.row + x] = color & (this.bits === 8 ? 0xff : 0xffff);
    else if (color) this.list[y * this.row + (x >> 3)]! |= 0x80 >> (x & 7);
    else this.list[y * this.row + (x >> 3)]! &= ~(0x80 >> (x & 7));
  }

  look(x: number, y: number): number {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return 0;
    const [i, j] = this.rotation === 0 ? [x, y] : this.rotation === 1 ? [this.wide - 1 - y, x] : this.rotation === 2 ? [this.wide - 1 - x, this.tall - 1 - y] : [y, this.tall - 1 - x];
    return this.bits > 1 ? this.list[j * this.row + i]! : (this.list[j * this.row + (i >> 3)]! >> (7 - (i & 7))) & 1;
  }
}

const canvas = (bits: 1 | 8 | 16): LibClass => {
  const [dot, list] = bits === 1 ? ['bool', 'uint8_t*'] : bits === 8 ? ['uint8_t', 'uint8_t*'] : ['uint16_t', 'uint16_t*'];
  return {
    make: { '(uint16_t w, uint16_t h)': (m: Machine, w: number, h: number) => new Board(m, bits, w, h) },
    methods: {
      ...drawing,
      [`${list} getBuffer()`]: (_m: Machine, b: Board) => new Ref(b.list, 0),
      [`${dot} getPixel(int16_t x, int16_t y)`]: (_m: Machine, b: Board, x: number, y: number) => b.look(x, y),
    },
  };
};

/** Pictures in memory from the Adafruit GFX library. */
export const CANVASES: Record<string, LibClass> = { GFXcanvas1: canvas(1), GFXcanvas8: canvas(8), GFXcanvas16: canvas(16) };
