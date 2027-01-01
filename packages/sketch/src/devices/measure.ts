import type { Kinds } from './device.ts';
import { Apds9960, Tcs34725, Vl53l0x } from './measure-light.ts';
import { As5600, Mpu6050 } from './measure-motion.ts';
import { Max30102 } from './measure-pulse.ts';
import { Ads1115 } from './bus-volts.ts';
import { Ina219, Mcp3008 } from './measure-volts.ts';
import { Hx711 } from './measure-weight.ts';

/** Sensors for distance, motion, color, voltage, weight and pulse. */
export const MEASURE: Kinds = { mpu6050: Mpu6050, as5600: As5600, vl53l0x: Vl53l0x, tcs34725: Tcs34725, apds9960: Apds9960, max30102: Max30102, ads1115: Ads1115, ina219: Ina219, mcp3008: Mcp3008, hx711: Hx711 };
