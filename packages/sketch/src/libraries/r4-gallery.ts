/**
 * The pictures and films that Arduino_LED_Matrix.h brings along. They have the names of the library and show the same
 * things, but they are drawn anew for Coff.dev, so single dots are not those of the real board.
 */

const WIDE = 12;
const TALL = 8;
/** Milliseconds for each picture of a film. */
const PACE = 66;

const ICONS: Record<string, string> = {
  BLUETOOTH: `
.....##.....
...#.#.#....
....####....
.....##.....
....####....
...#.#.#....
.....##.....
............`,
  BOOTLOADER_ON: `
.....##.....
...#.##.#...
..#..##..#..
..#..##..#..
..#......#..
...#....#...
....####....
............`,
  CHIP: `
...#.##.#...
..########..
.##......##.
..#.####.#..
..#.####.#..
.##......##.
..########..
...#.##.#...`,
  CLOUD_WIFI: `
....###.....
...#...##...
.##......#..
#.........#.
#.........#.
.#########..
............
............`,
  DANGER: `
.....##.....
....#..#....
....#..#....
...#.##.#...
..#..##..#..
..#......#..
.#...##...#.
.##########.`,
  EMOJI_BASIC: `
............
...##..##...
...##..##...
............
............
...######...
............
............`,
  EMOJI_HAPPY: `
............
...##..##...
...##..##...
............
..#......#..
...#....#...
....####....
............`,
  EMOJI_SAD: `
............
...##..##...
...##..##...
............
....####....
...#....#...
..#......#..
............`,
  HEART_BIG: `
..##....##..
.#..#..#..#.
.#...##...#.
.#........#.
..#......#..
...#....#...
....#..#....
.....##.....`,
  HEART_SMALL: `
............
...##.##....
..#######...
..#######...
...#####....
....###.....
.....#......
............`,
  LIKE: `
.....#......
....##......
....#.......
.########...
.#..#####...
.#..#####...
.#..####....
............`,
  MUSIC_NOTE: `
....######..
....#....#..
....#....#..
....#....#..
....#....#..
..###..###..
..###..###..
............`,
  RESISTOR: `
............
............
...#...#....
##.#.#.#.###
..##.#.##...
...#...#....
............
............`,
  UNO: `
............
#.#.#..#.##.
#.#.##.##..#
#.#.#.###..#
#.#.#..##..#
.#..#..#.##.
............
............`,
};

type Dot = (x: number, y: number) => boolean;
/** A film of `count` pictures: which dots are lit in picture `i`. */
type Film = [count: number, picture: (i: number) => Dot];
const at = (icon: string): Dot => {
  const rows = ICONS[icon]!.trim().split('\n');
  return (x, y) => rows[y]?.[x] === '#';
};
const off: Dot = () => false;
const sides = (x: number, y: number, [left, top, right, bottom]: readonly [number, number, number, number]): boolean => x >= left && x <= right && y >= top && y <= bottom && (x === left || x === right || y === top || y === bottom);
/** A round way of 16 steps in the middle of the field. */
const RING: readonly (readonly [number, number])[] = [[5, 1], [6, 1], [7, 1], [8, 2], [8, 3], [8, 4], [8, 5], [7, 6], [6, 6], [5, 6], [4, 6], [3, 5], [3, 4], [3, 3], [3, 2], [4, 1]];
/** A lying eight. */
const EIGHT: readonly (readonly [number, number])[] = [[6, 4], [7, 5], [8, 6], [9, 6], [10, 5], [10, 4], [10, 3], [9, 2], [8, 2], [7, 3], [5, 4], [4, 5], [3, 6], [2, 6], [1, 5], [1, 4], [1, 3], [2, 2], [3, 2], [4, 3]];
const trail = (way: readonly (readonly [number, number])[], i: number, long: number): Dot => (x, y) => way.some(([a, b], n) => a === x && b === y && (i - n + way.length * 2) % way.length < long);
const wave = (x: number): number => [5, 5, 5, 4, 5, 1, 7, 5, 4, 4, 5, 5][x]!;
const pillar = (x: number, i: number): number => 1 + Math.round(3 * (1 + Math.sin(x * 1.9 + i * 0.8) * Math.cos(x * 0.7 - i * 0.5)) * 0.9);

const FILMS: Record<string, Film> = {
  STARTUP: [30, (i) => (i < 20 ? (x, y) => EIGHT.some(([a, b], n) => n <= i && a === x && b === y) : i % 4 < 2 ? trail(EIGHT, 0, 20) : off)],
  TETRIS_INTRO: [24, (i) => (x, y) => x >= 2 && x <= 9 && y >= TALL - Math.floor(i / 3) + (((x * 5) % 3) - 1)],
  ATMEGA: [16, (i) => (x, y) => (y >= 2 && y <= 5 && sides(x, y, [1, 2, 10, 5])) || ((y === 1 || y === 6) && x > 1 && x < 10 && x % 2 === 0 && (x >> 1) <= (i % 8) + 1)],
  LED_BLINK_HORIZONTAL: [16, (i) => (_x, y) => y === i % TALL],
  LED_BLINK_VERTICAL: [24, (i) => (x) => x === i % WIDE],
  ARROWS_COMPASS: [16, (i) => (x, y) => {
    const [u, v] = [x - 5, y - 3];
    const [a, b] = [[u, v], [-v, u], [-u, -v], [v, -u]][i >> 2]! as [number, number];
    return (a === 0 && b >= -3 && b <= 3) || (b === -2 && Math.abs(a) === 1) || (b === -1 && Math.abs(a) === 2);
  }],
  AUDIO_WAVEFORM: [20, (i) => (x, y) => TALL - y <= pillar(x, i)],
  BATTERY: [20, (i) => (x, y) => sides(x, y, [1, 1, 9, 6]) || (x === 10 && y > 2 && y < 5) || (x > 2 && x < 3 + Math.floor(i / 4) * 1.25 && y > 2 && y < 5)],
  BOUNCING_BALL: [14, (i) => (x, y) => {
    const high = Math.round(6 - 6 * (1 - ((i - 7) / 7) ** 2));
    return (x === 5 || x === 6) && (y === high || y === high + 1);
  }],
  BUG: [12, (i) => (x, y) => (x > 3 && x < 8 && y > 1 && y < 7) || ((x === 2 || x === 3 || x === 8 || x === 9) && y > 1 && y < 7 && (y + (i >> 1) + (x === 2 || x === 9 ? 1 : 0)) % 2 === 0) || (y === 1 && (x === 4 || x === 7)) || (y === 0 && (x === 3 || x === 8))],
  CHECK: [16, (i) => (x, y) => ([[2, 4], [3, 5], [4, 6], [5, 5], [6, 4], [7, 3], [8, 2], [9, 1]] as const).some(([a, b], n) => n <= i && a === x && (b === y || b - 1 === y))],
  CLOUD: [12, (i) => (x, y) => at('CLOUD_WIFI')(x - (i < 6 ? 0 : 1), y)],
  DOWNLOAD: [16, (i) => (x, y) => (y === 7 && x > 1 && x < 10) || (y === 6 && (x === 2 || x === 9)) || (((x === 5 || x === 6) && y < 2 + (i % 8)) && y < 5) || (i % 8 > 3 && y < 5 && y > 2 && Math.abs(x - 5.5) === 5.5 - y)],
  DVD: [22, (i) => {
    const [left, top] = [i < 11 ? Math.min(i, 9) : Math.max(0, 20 - i), [0, 1, 2, 3, 4, 5, 6, 5, 4, 3, 2, 1][i % 12]!];
    return (x, y) => x >= left && x < left + 3 && y >= top && y < top + 2;
  }],
  HEARTBEAT_LINE: [24, (i) => (x, y) => x <= i && x > i - WIDE && (y === wave(x) || (x > 0 && y > Math.min(wave(x), wave(x - 1)) && y < Math.max(wave(x), wave(x - 1))))],
  HEARTBEAT: [14, (i) => at(i % 7 < 3 ? 'HEART_BIG' : 'HEART_SMALL')],
  INFINITY_LOOP_LOADER: [20, (i) => trail(EIGHT, i, 7)],
  LOAD_CLOCK: [16, (i) => (x, y) => sides(x, y, [2, 0, 9, 7]) || ([[5, 3], ([[5, 2], [7, 2], [7, 3], [7, 5], [5, 5], [4, 5], [4, 3], [4, 2]] as const)[i >> 1]!] as const).some(([a, b]) => a === x && b === y)],
  LOAD: [16, (i) => trail(RING, i, 5)],
  LOCK: [14, (i) => (x, y) => (x > 2 && x < 9 && y > 3 && !(y === 5 && (x === 5 || x === 6))) || (y + (i < 7 ? 1 : 0) >= 1 && y < 4 && (x === 4 || (x === 7 && (i >= 7 || y < 2))) && y + (i < 7 ? 1 : 0) > 1) || (y === (i < 7 ? 0 : 1) && x > 3 && x < 8)],
  NOTIFICATION: [16, (i) => {
    const lean = i < 8 ? [0, 1, 0, -1][i % 4]! : 0;
    return (x, y) => ((u) => (y === 1 && (u === 5 || u === 6)) || (y > 1 && y < 5 && u > 3 && u < 8) || (y === 5 && u > 2 && u < 9))(x - lean) || (y === 7 && (x === 5 + lean || x === 6 + lean));
  }],
  OPENSOURCE: [16, (i) => (x, y) => ([[5, 1], [6, 1], [4, 1], [7, 1], [3, 2], [8, 2], [3, 3], [8, 3], [3, 4], [8, 4], [3, 5], [8, 5], [4, 6], [7, 6], [4, 5], [7, 5]] as const).some(([a, b], n) => n <= i && a === x && b === y)],
  SPINNING_COIN: [16, (i) => (x, y) => {
    const half = [3, 3, 2, 1, 0.5, 1, 2, 3][i % 8]!;
    return y > 0 && y < 7 && Math.abs(x - 5.5) <= half - (y === 1 || y === 6 ? Math.min(1, half - 0.5) : 0) && (half < 2 || Math.abs(x - 5.5) > half - 1 || y === 1 || y === 6);
  }],
  TETRIS: [20, (i) => (x, y) => (y === 7 && x !== 5 && x !== 6) || (y === 6 && (x < 4 || x > 8)) || ((x === 5 || x === 6) && (y === Math.min(7, i >> 1) || y === Math.min(7, i >> 1) - 1))],
  WIFI_SEARCH: [16, (i) => (x, y) => {
    const far = Math.hypot(x - 5.5, (y - 7) * 1.25);
    return (y === 7 && (x === 5 || x === 6)) || [3, 5.4, 7.8].some((r, n) => n < i >> 2 && Math.abs(far - r) < 0.55 && Math.abs(x - 5.5) <= 7.4 - y);
  }],
};

/** Three numbers of 32 bits, the highest one is the light in the top left corner. */
const bits = (dot: Dot): number[] => {
  const list = [0, 0, 0];
  for (let i = 0; i < WIDE * TALL; i++) if (dot(i % WIDE, Math.floor(i / WIDE))) list[i >> 5] = (list[i >> 5]! | (1 << (31 - (i & 31)))) >>> 0;
  return list;
};
const numbers = (dot: Dot): string => `{${[...bits(dot).map((n) => `0x${n.toString(16)}`), PACE].join(',')}}`;

let code: string | undefined;
/** All of them in the form in which a program writes its own. */
export const galleryCode = (): string =>
  (code ??= [
    ...Object.keys(ICONS).map((name) => `const uint32_t LEDMATRIX_${name}[] = ${numbers(at(name))};`),
    ...Object.entries(FILMS).map(([name, [count, picture]]) => `const uint32_t LEDMATRIX_ANIMATION_${name}[][4] = {${Array.from({ length: count }, (_, i) => numbers(picture(i))).join(',')}};`),
  ].join('\n'));

let ours: Set<string> | undefined;
/** Whether these three numbers are one of the pictures here. */
export const fromGallery = (frame: readonly number[]): boolean =>
  (ours ??= new Set([...Object.keys(ICONS).map(at), ...Object.values(FILMS).map(([, picture]) => picture(0))].map((dot) => bits(dot).join()).filter((key) => key !== '0,0,0'))).has(frame.slice(0, 3).join());
