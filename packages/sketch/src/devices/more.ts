import type { Kinds } from './device.ts';
import { Cap1188, Ttp229 } from './more-touch.ts';
import { Mcp3002, Mcp3202 } from './more-volts.ts';
import { FramSpi } from './store-fram.ts';

/** Small converters, fields for several fingers and a memory on SPI, each by its name in `works.as`. */
export const MORE: Kinds = {
  mcp3002: Mcp3002,
  mcp3202: Mcp3202,
  ttp229: Ttp229,
  cap1188: Cap1188,
  'fram-spi': FramSpi,
};
