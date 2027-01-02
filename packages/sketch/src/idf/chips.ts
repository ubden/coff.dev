import { speed } from '../esp.ts';
import type { Library } from '../library.ts';
import type { Machine } from '../machine.ts';
import { appOf } from './mode.ts';
import { CHIPS, type Inside } from './soc.ts';

const target = (model: string): string => model.replace('-', '');
export const insideOf = (m: Machine): Inside => CHIPS[target(m.world.chip.model)] ?? CHIPS['esp32']!;

/** For headers whose part is missing in some chips. `tr`, `en`: what is missing, and what to do. */
export const only = (part: keyof Inside, tr: string, en: string): NonNullable<Library['lacks']> => (macros) => {
  const name = (macros['CONFIG_IDF_TARGET'] ?? '').replaceAll('"', '');
  if (!CHIPS[name] || CHIPS[name][part]) return undefined;
  const chip = name.toUpperCase().replace(/^ESP32(?=.)/, 'ESP32-');
  return { tr: `${chip} çipinde ${tr}`, en: `The ${chip} ${en}` };
};

/** The clocks that drive the parts of a chip. The numbers are those of the ESP32; each other chip counts its own way. */
export const [USUAL, FAST80, FAST160, INSIDE, CRYSTAL, SLOW] = [4, 5, 6, 8, 10, 11];
/** Ticks in a second of such a clock. `usual`: those of the clock that a part has when nobody asks for another one. Undefined: this chip does not lead it there. */
export function clockOf(m: Machine, source: number, usual: number): number | undefined {
  if (source === USUAL) return usual;
  const old = m.world.chip.model === 'esp32';
  if (source === SLOW) return old || m.world.chip.model === 'esp32-s2' ? 1e6 : undefined;
  if (source === FAST80) return m.world.chip.model === 'esp32-h2' ? undefined : 80e6;
  if (source === FAST160) return 160e6;
  return old ? undefined : source === CRYSTAL ? insideOf(m).crystal : source === INSIDE ? 17.5e6 : undefined;
}
/** All the names of the clocks for one part of the chip. */
export const clockNames = (part: string): Record<string, number> => ({ [`${part}_CLK_SRC_DEFAULT`]: USUAL, [`${part}_CLK_SRC_APB`]: USUAL, [`${part}_CLK_SRC_PLL_F80M`]: FAST80, [`${part}_CLK_SRC_PLL_F48M`]: USUAL, [`${part}_CLK_SRC_PLL160M`]: FAST160, [`${part}_CLK_SRC_PLL_F160M`]: FAST160, [`${part}_CLK_SRC_PLL96M`]: USUAL, [`${part}_CLK_SRC_XTAL`]: CRYSTAL, [`${part}_CLK_SRC_RC_FAST`]: INSIDE, [`${part}_CLK_SRC_REF_TICK`]: SLOW });

/** Megahertz of the processor. ESP-IDF runs the first chips at 160 until the project says something else. */
export const megahertz = (m: Machine): number => m.world.chip.set?.mhz ?? appOf(m)?.mhz ?? speed(m);
/** esp_private/esp_clk.h: how fast the clocks of the chip run. */
export const CLOCKS: Library = {
  functions: {
    'int esp_clk_cpu_freq()': (m: Machine) => megahertz(m) * 1e6,
    'int esp_clk_apb_freq()': (m: Machine) => (m.world.chip.model === 'esp32-h2' ? 32e6 : 80e6),
    'int esp_clk_xtal_freq()': (m: Machine) => insideOf(m).crystal,
  },
};
