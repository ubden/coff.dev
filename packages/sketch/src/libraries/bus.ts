import type { Library } from '../library.ts';
import { OLD_PCF8563 } from './bus-clock.ts';
import { ADAFRUIT_INA3221, INA226, INA226_WE, INA260, INA3221 } from './bus-current.ts';
import { FRAM, SERIAL_FLASH, SPIMEMORY } from './bus-memory.ts';
import { MCP23008, MCP23X08, QWIICMUX, TCA9548, TCA9548A } from './bus-pins.ts';
import { X9C10X } from './bus-slide.ts';
import { MCP320X, MCP4725, MCP4728, MCP_ADC, PCF8591 } from './bus-volts.ts';
import { MD_AD9833 } from './bus-wave.ts';

/** Clocks, converters between volts and numbers, current, more pins and memories. */
export const BUS: Record<string, Library> = {
  'Rtc_Pcf8563.h': OLD_PCF8563,
  'Adafruit_MCP4725.h': MCP4725,
  'Adafruit_MCP4728.h': MCP4728,
  'Adafruit_PCF8591.h': PCF8591,
  'Mcp320x.h': MCP320X,
  'MCP_ADC.h': MCP_ADC,
  'INA226.h': INA226,
  'INA226_WE.h': INA226_WE,
  'Adafruit_INA260.h': INA260,
  'Adafruit_INA3221.h': ADAFRUIT_INA3221,
  'INA3221.h': INA3221,
  'Adafruit_MCP23X08.h': MCP23X08,
  'Adafruit_MCP23008.h': MCP23008,
  'TCA9548A.h': TCA9548A,
  'TCA9548.h': TCA9548,
  'SparkFun_I2C_Mux_Arduino_Library.h': QWIICMUX,
  'X9C10X.h': X9C10X,
  'MD_AD9833.h': MD_AD9833,
  'Adafruit_FRAM_I2C.h': FRAM,
  'SPIMemory.h': SPIMEMORY,
  'SparkFun_SPI_SerialFlash.h': SERIAL_FLASH,
};
