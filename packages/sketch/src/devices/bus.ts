import { Ds1307Module, Pcf8523, Pcf8563 } from './bus-clock.ts';
import { Ina226, Ina260, Ina3221 } from './bus-current.ts';
import { Fram, W25q } from './bus-memory.ts';
import { Mcp23008, Mcp23s17, Tca9548a } from './bus-pins.ts';
import { Mcp4131, X9c103 } from './bus-slide.ts';
import { Ads1015, Mcp3208, Mcp4725, Mcp4728, Pcf8591 } from './bus-volts.ts';
import { Ad9833 } from './bus-wave.ts';
import type { Kinds } from './device.ts';

/** Clocks, volts and numbers, current, more pins and memories, each by its name in `works.as`. */
export const BUS: Kinds = {
  ds1307: Ds1307Module,
  pcf8523: Pcf8523,
  pcf8563: Pcf8563,
  mcp4725: Mcp4725,
  mcp4728: Mcp4728,
  pcf8591: Pcf8591,
  ads1015: Ads1015,
  mcp3208: Mcp3208,
  ina226: Ina226,
  ina260: Ina260,
  ina3221: Ina3221,
  mcp23008: Mcp23008,
  mcp23s17: Mcp23s17,
  tca9548a: Tca9548a,
  mcp4131: Mcp4131,
  x9c103: X9c103,
  ad9833: Ad9833,
  w25q: W25q,
  fram: Fram,
};
