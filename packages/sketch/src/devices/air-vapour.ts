import type { Site } from './device.ts';

/**
 * How the sensors for vapours see the slider for gas. The slider goes from 10 ppm, which stands for clean air,
 * to 10,000 ppm. Such a chip reports vapours in parts per billion and feels only a part of what is in the air.
 * How large that part is differs from gas to gas and no data sheet tells it for this slider, so it is our own
 * choice: 6 ppb for each ppm, which takes the slider through the range of the chips (0 to 60,000 ppb).
 */
export const vapours = (site: Site): number => Math.max(0, (site.sense('gas') - 10) * 6);

/** Vapours in ppb and the carbon dioxide that usually goes with them, from the tables of the ENS160 for good and bad rooms. */
const PAIRS = [[0, 400], [65, 600], [220, 800], [660, 1000], [2200, 1500], [60_000, 20_000]] as const;

/**
 * Carbon dioxide as these chips guess it. They cannot measure it: they take the vapours and assume that people
 * made both. The slider for real carbon dioxide therefore changes nothing here.
 */
export function guessed(ppb: number): number {
  const i = Math.max(1, PAIRS.findIndex(([v]) => ppb <= v));
  const [[a, low], [b, high]] = [PAIRS[i - 1]!, PAIRS[i]!];
  return low + ((Math.min(ppb, b) - a) / (b - a)) * (high - low);
}
