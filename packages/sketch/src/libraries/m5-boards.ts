import type { Chip } from '../machine.ts';

/** What M5Unified knows about a board: the pins of its keys and plugs and the things inside (M5Unified.inl, Power_Class.inl). */
export interface Inside {
  /** BtnA, BtnB, BtnC, BtnEXT, BtnPWR. */
  keys: readonly (number | undefined)[];
  /** SDA and SCL of the chips inside, and of the red socket. */
  inner?: readonly [sda: number, scl: number];
  outer?: readonly [sda: number, scl: number];
  /** The pin of the speaker. */
  sound?: number;
  /** Undefined: none. 'base': only with the bottom of the M5GO. */
  ear?: 'bits' | 'base';
  light?: number;
  /** A pin that keeps the board on while it runs on its battery. */
  stay?: number;
  /** What the library says about the battery: the pin that measures half of its voltage, or the chip that charges it. */
  battery?: { pin: number } | 'chip';
  /** A red light without colors. */
  red?: number;
  /** The key that ends a sleep. */
  wakes?: number;
  /** Numbers for `getPin`, in the order of its names. */
  pins?: Record<string, number>;
}

const NAMES = ['in_i2c_scl', 'in_i2c_sda', 'port_a_pin1', 'port_a_pin2', 'port_b_pin1', 'port_b_pin2', 'port_c_pin1', 'port_c_pin2', 'port_d_pin1', 'port_d_pin2', 'port_e_pin1', 'port_e_pin2', 'sd_mmc_clk', 'sd_mmc_cmd', 'sd_mmc_d0', 'sd_mmc_d1', 'sd_mmc_d2', 'sd_mmc_d3', 'rgb_led', 'power_hold'];
const SAME: Record<string, string> = {
  port_a_scl: 'port_a_pin1', ex_i2c_scl: 'port_a_pin1', port_a_sda: 'port_a_pin2', ex_i2c_sda: 'port_a_pin2',
  port_b_in: 'port_b_pin1', port_b_out: 'port_b_pin2', port_c_rxd: 'port_c_pin1', port_c_txd: 'port_c_pin2',
  sd_spi_sclk: 'sd_mmc_clk', sd_spi_copi: 'sd_mmc_cmd', sd_spi_mosi: 'sd_mmc_cmd', sd_spi_cipo: 'sd_mmc_d0', sd_spi_miso: 'sd_mmc_d0', sd_spi_cs: 'sd_mmc_d3', sd_spi_ss: 'sd_mmc_d3',
};
/** The names that `getPin` takes, with their numbers. */
export const PIN_NAMES: Record<string, number> = { ...Object.fromEntries(NAMES.map((n, i) => [n, i])), ...Object.fromEntries(Object.entries(SAME).map(([n, of]) => [n, NAMES.indexOf(of)])) };

/** By the number of `board_t`. */
export const INSIDE: Record<number, Inside> = {
  // Core Basic.
  1: { keys: [39, 38, 37], inner: [21, 22], outer: [21, 22], sound: 25, ear: 'base', battery: 'chip', pins: { port_b_pin1: 36, port_b_pin2: 26, port_c_pin1: 16, port_c_pin2: 17, port_d_pin1: 34, port_d_pin2: 35, port_e_pin1: 5, port_e_pin2: 13, sd_mmc_clk: 18, sd_mmc_cmd: 23, sd_mmc_d0: 19, sd_mmc_d3: 4, rgb_led: 15 } },
  // StickC Plus2.
  5: { keys: [37, 39, undefined, undefined, 35], inner: [21, 22], outer: [32, 33], sound: 2, ear: 'bits', battery: { pin: 38 }, red: 19, stay: 4, wakes: 35 },
  // AtomS3.
  11: { keys: [41], inner: [38, 39], outer: [2, 1] },
  // Atom Lite.
  128: { keys: [39], inner: [25, 21], outer: [26, 32], light: 27 },
  // StampC3U.
  135: { keys: [9], outer: [1, 0], light: 2 },
  // StampS3.
  136: { keys: [0], outer: [13, 15], light: 21 },
  // AtomS3 Lite.
  137: { keys: [41], inner: [38, 39], outer: [2, 1], light: 35 },
};

/** What the library takes a board for that it does not know, by the chip (`_default_fallback_board`). */
export const TAKEN: Record<string, readonly [board: number, name: string, key: number] | undefined> = { 'esp32-s3': [136, 'StampS3', 0], 'esp32-c3': [135, 'StampC3U', 9] };

/** A board without a display, by its chip and the pins that `Wire` has on it. */
export const without = ({ model, lines }: Chip): number =>
  Number(Object.entries(INSIDE).find(([id, { light, inner, outer }]) => light !== undefined && [inner, outer].some((p) => p?.[0] === lines.sda && p?.[1] === lines.scl) && (id === '128' ? 'esp32' : 'esp32-s3') === model)?.[0] ?? 0);

/** The pins of a board by the names of `getPin`. */
export function pinOf(inside: Inside | undefined, name: number): number {
  if (!inside) return -1;
  const { inner, outer, light, stay, pins } = inside;
  const all: Record<string, number | undefined> = { in_i2c_scl: inner?.[1], in_i2c_sda: inner?.[0], port_a_pin1: outer?.[1], port_a_pin2: outer?.[0], rgb_led: light, power_hold: stay, ...pins };
  return all[NAMES[name] ?? ''] ?? -1;
}

/** `board_t`. Only the ones above can be built here, but programs compare with others. */
export const BOARDS: Record<string, number> = {
  board_unknown: 0, board_M5Stack: 1, board_M5StackCore2: 2, board_M5StickC: 3, board_M5StickCPlus: 4, board_M5StickCPlus2: 5, board_M5StackCoreInk: 6, board_M5Paper: 7, board_M5Tough: 8, board_M5Station: 9, board_M5StackCoreS3: 10,
  board_M5AtomS3: 11, board_M5Dial: 12, board_M5DinMeter: 13, board_M5Cardputer: 14, board_M5AirQ: 15, board_M5VAMeter: 16, board_M5StackCoreS3SE: 17, board_M5AtomS3R: 18, board_M5PaperS3: 19, board_M5CoreMP135: 20, board_M5StampPLC: 21,
  board_M5AtomLite: 128, board_M5ATOM: 128, board_M5Atom: 128, board_M5AtomPsram: 129, board_M5AtomU: 130, board_M5Camera: 131, board_M5TimerCam: 132, board_M5StampPico: 133, board_M5StampC3: 134, board_M5StampC3U: 135, board_M5StampS3: 136, board_M5AtomS3Lite: 137,
  board_M5AtomS3U: 138, board_M5Capsule: 139, board_M5NanoC6: 140, board_M5AtomMatrix: 141, board_M5AtomEcho: 142, board_M5AtomS3RExt: 143, board_M5AtomS3RCam: 144,
};
