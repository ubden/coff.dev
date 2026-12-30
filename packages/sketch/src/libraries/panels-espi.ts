/** Bits of the command 0x36, as in panels-display.ts. */
const MY = 0x80;
const MX = 0x40;
const MV = 0x20;
const BGR = 0x08;

type Four<T> = readonly [T, T, T, T];
type Place = readonly [left: number, top: number];

/** What TFT_eSPI does for one display: what the settings of its file User_Setup.h stand for. */
export interface Setup {
  /** Columns and rows of the upright picture. */
  size: readonly [number, number];
  /** The byte for the command 0x36 and the first place in the memory, for each of the four directions. */
  walk: Four<number>;
  starts: Four<Place>;
  /** Commands that differ between the chips. They are sent before the display goes on. */
  steps: readonly (readonly number[])[];
  /** Three bytes for each color. */
  wide: boolean;
  /** Lines for User_Setup.h that belong to this glass. The pins are not among them. */
  lines: readonly string[];
}

const same = (left: number, top: number): Four<Place> => [[left, top], [top, left], [left, top], [top, left]];
const ILI_WALK: Four<number> = [MX | BGR, MV | BGR, MY | BGR, MX | MY | MV | BGR];
const ST35_WALK: Four<number> = [MX | MY, MV | MY, 0, MX | MV];
const plus = (walk: Four<number>, bit: number): Four<number> => walk.map((w) => w | bit) as unknown as Four<number>;

/** Where the picture begins in the memory of an ST7789, by its size. The other sizes begin at 0. */
const ST89: Record<string, Four<Place>> = {
  '240x240': [[0, 0], [0, 0], [0, 80], [80, 0]],
  '135x240': [[52, 40], [40, 53], [53, 40], [40, 52]],
  '240x280': same(0, 20),
  '172x320': same(34, 0),
  '170x320': same(35, 0),
};
const ZERO = same(0, 0);

/** `kind`: the chip as its part names it. `size`: columns and rows of its glass, or what the program asked for. */
export function setupOf(kind: string, size: readonly [number, number]): Setup {
  const name = size.join('x');
  const measures = [`#define TFT_WIDTH ${size[0]}`, `#define TFT_HEIGHT ${size[1]}`];
  const plain = { size, starts: ZERO, wide: false };
  if (kind === 'st7789')
    return { ...plain, walk: [0, MX | MV, MX | MY, MV | MY], starts: ST89[name] ?? ZERO, steps: [[0x3a, 0x55], [0x21]], lines: [...measures, '#define TFT_RGB_ORDER TFT_RGB'] };
  if (kind === 'st7735') {
    // The film on the glass once had a tab of another color for each kind of glass.
    const small = name === '80x160';
    const square = name === '128x128';
    return {
      ...plain,
      walk: square ? plus(ST35_WALK, BGR) : ST35_WALK,
      starts: small ? same(24, 0) : square ? [[2, 3], [3, 2], [2, 1], [1, 2]] : ZERO,
      steps: [[0x3a, 0x05], [0x20]],
      lines: [`#define ST7735_${small ? 'REDTAB160x80' : square ? 'GREENTAB3' : 'BLACKTAB'}`, ...measures, ...(small ? ['#define TFT_RGB_ORDER TFT_RGB'] : [])],
    };
  }
  if (kind === 'gc9a01') return { ...plain, walk: [BGR, MX | MV | BGR, MX | MY | BGR, MV | MY | BGR], steps: [[0xb6, 0x00, 0x20], [0x3a, 0x05], [0x21]], lines: [] };
  if (kind === 'ili9488') return { ...plain, walk: ILI_WALK, steps: [[0x3a, 0x66], [0x20]], wide: true, lines: [] };
  return { ...plain, walk: ILI_WALK, steps: [[0x3a, 0x55], [0x20]], lines: [] };
}
