import type { Library } from '../library.ts';
import { APDS9960, TCS34725 } from './measure-color.ts';
import { ADAFRUIT_VL53L0X, NEWPING, VL53L0X } from './measure-distance.ts';
import { ADAFRUIT_MPU6050, AS5600, MPU6050, MPU6050_LIGHT } from './measure-motion.ts';
import { HEART_RATE, MAX30105, OXYGEN } from './measure-pulse.ts';
import { ADS1X15, INA219, MCP3008 } from './measure-volts.ts';
import { HX711 } from './measure-weight.ts';

/** Sensors for distance, motion, color, voltage, weight and pulse. */
export const MEASURE: Record<string, Library> = {
  'Adafruit_MPU6050.h': ADAFRUIT_MPU6050,
  'MPU6050.h': MPU6050,
  'MPU6050_light.h': MPU6050_LIGHT,
  'I2Cdev.h': { needs: ['Wire.h'] },
  'AS5600.h': AS5600,
  'Adafruit_VL53L0X.h': ADAFRUIT_VL53L0X,
  'VL53L0X.h': VL53L0X,
  'NewPing.h': NEWPING,
  'Adafruit_TCS34725.h': TCS34725,
  'Adafruit_APDS9960.h': APDS9960,
  'Adafruit_ADS1X15.h': ADS1X15,
  'Adafruit_INA219.h': INA219,
  'Adafruit_MCP3008.h': MCP3008,
  'MAX30105.h': MAX30105,
  'heartRate.h': HEART_RATE,
  'spo2_algorithm.h': OXYGEN,
  'HX711.h': HX711,
};
