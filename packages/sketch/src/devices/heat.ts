import type { Kinds } from './device.ts';
import { Amg8833, Mlx90614 } from './heat-infrared.ts';
import { As7341, Ltr390, Tsl2561, Tsl2591, Veml7700 } from './heat-light.ts';
import { Max31855, Max31856, Max31865, Max6675 } from './heat-thermo.ts';
import { Lm75, Mcp9808, Tmp102, Tmp117 } from './heat-wire.ts';

/** Warmth and light. */
export const HEAT: Kinds = {
  max6675: Max6675,
  max31855: Max31855,
  max31856: Max31856,
  max31865: Max31865,
  mlx90614: Mlx90614,
  amg8833: Amg8833,
  lm75: Lm75,
  tmp102: Tmp102,
  tmp117: Tmp117,
  mcp9808: Mcp9808,
  veml7700: Veml7700,
  tsl2561: Tsl2561,
  tsl2591: Tsl2591,
  ltr390: Ltr390,
  as7341: As7341,
};
