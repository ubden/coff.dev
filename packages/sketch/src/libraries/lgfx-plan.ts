import { jobOf } from '@coff/catalog';
import { mode, write } from '../core.ts';
import { Panel } from '../devices/tft-panel.ts';
import type { Machine } from '../machine.ts';
import type { TouchPlan } from './lgfx-touch.ts';
import type { EightPins } from './tft-eight.ts';
import type { Pins } from './tft-cable.ts';

// Displays as LovyanGFX describes them, and the boards whose display it finds by itself.

type Two = readonly [number, number];

/** What the library has to know about a display. */
export interface Plan {
  /** The chip, as the catalogue calls it. */
  chip: string;
  memory: Two;
  glass: Two;
  /** Where the glass begins in the memory. */
  offset: Two;
  /** Quarter turns that are added to those of the program. */
  turned: number;
  invert: boolean;
  /** Red comes first. Otherwise the program says that blue does. */
  rgb: boolean;
  /** Over SPI, or eight bits at once. */
  spi?: { sck: number; mosi: number; miso: number };
  pins: Pins;
  eight?: EightPins;
  hertz: number;
  light?: { pin: number; hertz: number; invert: boolean; least: number };
  touch?: TouchPlan;
  /** How the picture stands after the start. */
  rotation?: number;
}

/** What differs from chip to chip: the size of the memory, and what the library sends before the display goes on. */
export const CHIPS: Record<string, { memory: Two; steps: readonly (readonly number[])[]; wide?: true }> = {
  st7735: { memory: [132, 162], steps: [] },
  // With this byte in 0xC0 red and blue trade places, which the bit for BGR turns round again.
  st7789: { memory: [240, 320], steps: [[0xc0, 0x0c]] },
  // The second byte of 0xB6 says at which end the lines or the columns begin.
  ili9341: { memory: [240, 320], steps: [[0xb6, 0x08, 0xc2, 0x27]] },
  ili9342: { memory: [320, 240], steps: [] },
  ili9488: { memory: [320, 480], steps: [[0xb6, 0x02, 0x22, 0x3b]], wide: true },
  gc9a01: { memory: [240, 240], steps: [[0xb6, 0x00, 0x20]] },
  // Registers that the datasheet does not explain. After them the picture begins at line 32.
  gc9107: { memory: [128, 160], steps: [[0xfe], [0xef], [0xb0, 0xc0], [0xb2, 0x2f], [0xb3, 0x03], [0xb6, 0x19], [0xb7, 0x01], [0xac, 0xcb], [0xab, 0x0e], [0xb4, 0x04], [0xa8, 0x19], [0xb8, 0x08], [0xe8, 0x24], [0xe9, 0x48], [0xea, 0x22], [0xc6, 0x30], [0xc7, 0x18]] },
};

/** A board that the library knows by looking at its pins. */
export interface Known {
  /** The number in `board_t`. */
  board: number;
  model: string;
  /** Only `LGFX` with `LGFX_AUTODETECT` finds it, M5GFX does not. */
  other?: true;
  /** A pin that switches the electricity of the display on. */
  power?: number;
  plan: Plan;
}

const same = { turned: 0, invert: true, rgb: false, hertz: 40e6 };
const KNOWN: readonly Known[] = [
  {
    board: 1,
    model: 'esp32',
    plan: { ...same, chip: 'ili9342', memory: [320, 240], glass: [320, 240], offset: [0, 0], turned: 3, rotation: 1, spi: { sck: 18, mosi: 23, miso: 19 }, pins: { cs: 14, dc: 27, rst: 33 }, light: { pin: 32, hertz: 44_100, invert: false, least: 0 } },
  },
  {
    board: 5,
    model: 'esp32',
    plan: { ...same, chip: 'st7789', memory: [240, 320], glass: [135, 240], offset: [52, 40], spi: { sck: 13, mosi: 15, miso: -1 }, pins: { cs: 5, dc: 14, rst: 12 }, light: { pin: 27, hertz: 256, invert: false, least: 40 } },
  },
  {
    board: 11,
    model: 'esp32-s3',
    plan: { ...same, chip: 'gc9107', memory: [128, 160], glass: [128, 128], offset: [0, 32], invert: false, spi: { sck: 17, mosi: 21, miso: -1 }, pins: { cs: 15, dc: 33, rst: 34 }, light: { pin: 16, hertz: 256, invert: false, least: 48 } },
  },
  {
    board: 0,
    other: true,
    model: 'esp32',
    plan: { ...same, chip: 'st7789', memory: [240, 320], glass: [135, 240], offset: [52, 40], spi: { sck: 18, mosi: 19, miso: -1 }, pins: { cs: 5, dc: 16, rst: 23 }, light: { pin: 4, hertz: 44_100, invert: false, least: 0 } },
  },
  {
    board: 0,
    other: true,
    model: 'esp32',
    plan: { ...same, chip: 'ili9341', memory: [240, 320], glass: [240, 320], offset: [0, 0], turned: 2, invert: false, spi: { sck: 14, mosi: 13, miso: 12 }, pins: { cs: 15, dc: 2, rst: -1 }, light: { pin: 21, hertz: 12_000, invert: false, least: 0 }, touch: { known: true, spi: { sck: 25, mosi: 32, miso: 39 }, cs: 33, irq: -1, hertz: 1e6, x: [300, 3900], y: [3700, 200], turned: 0 } },
  },
  {
    board: 0,
    other: true,
    model: 'esp32-s3',
    power: 21,
    plan: { ...same, chip: 'st7789', memory: [240, 320], glass: [135, 240], offset: [52, 40], turned: 1, spi: { sck: 36, mosi: 35, miso: -1 }, pins: { cs: 7, dc: 39, rst: 40 }, light: { pin: 45, hertz: 12_000, invert: false, least: 0 } },
  },
];

/** The board whose display has its pins where the library looks for them. `all`: also those that are not from M5Stack. */
export function knownBoard(m: Machine, all: boolean): Known | undefined {
  const { chip, bus } = m.world;
  return KNOWN.find(({ model, other, power, plan }) => {
    if (model !== chip.model || (other && !all)) return false;
    if (power !== undefined && chip.pins.has(power)) {
      mode(m, power, 'out');
      write(m, power, 1);
    }
    const leg = (n: number, job: string): boolean => bus.at(n).some(({ device, pin }) => device instanceof Panel && device.site.item.works!.as === plan.chip && jobOf(device.site.item.works!, job)[0] === pin);
    return leg(plan.pins.cs, 'select') && leg(plan.pins.dc, 'command');
  });
}
