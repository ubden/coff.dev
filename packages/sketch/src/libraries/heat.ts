import type { Library } from '../library.ts';
import { AMG88, MLX90614, SPARKFUN_MLX90614 } from './heat-infrared.ts';
import { AS7341, DFROBOT_AS7341, LTR390, SPARKFUN_TSL2561, SPARKFUN_VEML7700, TSL2561_U, TSL2591, VEML7700 } from './heat-light.ts';
import { MAX31855, MAX31856, MAX31865, MAX6675 } from './heat-thermo.ts';
import { ADAFRUIT_TMP117, LM75_DERIVED, MCP9808, SPARKFUN_TMP102, SPARKFUN_TMP117 } from './heat-wire.ts';

/** Warmth and light. */
export const HEAT: Record<string, Library> = {
  'max6675.h': MAX6675,
  'Adafruit_MAX31855.h': MAX31855,
  'Adafruit_MAX31856.h': MAX31856,
  'Adafruit_MAX31865.h': MAX31865,
  'Adafruit_MLX90614.h': MLX90614,
  'SparkFunMLX90614.h': SPARKFUN_MLX90614,
  'Adafruit_AMG88xx.h': AMG88,
  'Temperature_LM75_Derived.h': LM75_DERIVED,
  'SparkFunTMP102.h': SPARKFUN_TMP102,
  'SparkFun_TMP117.h': SPARKFUN_TMP117,
  'Adafruit_TMP117.h': ADAFRUIT_TMP117,
  'Adafruit_MCP9808.h': MCP9808,
  'Adafruit_VEML7700.h': VEML7700,
  'SparkFun_VEML7700_Arduino_Library.h': SPARKFUN_VEML7700,
  'Adafruit_TSL2561_U.h': TSL2561_U,
  'SparkFunTSL2561.h': SPARKFUN_TSL2561,
  'Adafruit_TSL2591.h': TSL2591,
  'Adafruit_LTR390.h': LTR390,
  'Adafruit_AS7341.h': AS7341,
  'DFRobot_AS7341.h': DFROBOT_AS7341,
};
