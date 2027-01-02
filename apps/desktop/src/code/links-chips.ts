import { itemLights, itemScreens, tabOf, type Item, type Text } from '@coff/catalog';
import { LIBRARIES } from '@coff/sketch';
import { ACTS } from '../texts-links-code.ts';
import type { Spot } from './links-desk.ts';
import { hex, jobOn, wire, type Act, type Kit, type Maker, type Names, type Part } from './links-kit.ts';
import { speaksTo } from './links-read.ts';

/** Chips with a library of their own: how a program makes them ready, and what it can do with them. */

type Say = { [K in keyof typeof ACTS]: (typeof ACTS)[K] extends Text ? K : never }[keyof typeof ACTS];
type Line = [say: Say, code: string, into?: string];

/**
 * In all lines `$` is the name of the object and `@` the address of the part. `%cs` is one of its pins,
 * `~` the serial line that it hangs on, and `{word}` a variable that no other line has.
 */
interface Chip {
  /** The headers behind Wire.h. */
  header: string;
  of: string;
  name: string;
  /** What stands behind the name where the object is made. */
  make?: string;
  /** The same, when the wires of the SPI bus are not on the usual pins. */
  soft?: string;
  /** More lines at the top. */
  top?: string;
  /** The lines of setup(), when they are more than `$.begin();`. */
  start?: string;
  /** The address that the library takes when it hears none. */
  at?: string;
  /** Letters per second on its serial line. */
  baud?: number;
  /** The library makes the object itself. */
  made?: true;
  /** `into` is the variable for a value that stands alone. Lines without it are whole commands. */
  acts: Line[];
}

const event = (n: string, field: string, into: string): string => `sensors_event_t {event};\n${n}.getEvent(&{event});\nfloat {${into}} = {event}.${field};`;
const warm = (call = 'readTemperature'): Line => ['temperature', `$.${call}()`, 'float temperature'];
const damp = (call = 'readHumidity'): Line => ['humidity', `$.${call}()`, 'float humidity'];
const press: Line = ['pressure', '$.readPressure() / 100', 'float pressure'];
const clock: Line[] = [['hour', 'DateTime {now} = $.now();\nint {hour} = {now}.hour();']];
const tilt = (header: string, of: string): Chip => ({ header, of, name: 'motion', at: '0x6A', start: '$.begin_I2C(@);', acts: [['motion', 'sensors_event_t {accel}, {gyro}, {temp};\n$.getEvent(&{accel}, &{gyro}, &{temp});\nfloat {side} = {accel}.acceleration.x;'], ['shaken', 'if ($.shake()) {\n  $0\n}']] });
const digits: Chip = { header: 'Adafruit_LEDBackpack.h', of: 'Adafruit_7segment', name: 'digits', start: '$.begin(@);', at: '0x70', acts: [['writeNumber', '$.print(42);\n$.writeDisplay();'], ['clear', '$.clear();\n$.writeDisplay();']] };
const dots = (of: string, color = 'LED_ON'): Chip => ({ header: 'Adafruit_LEDBackpack.h', of, name: 'matrix', start: '$.begin(@);', at: '0x70', acts: [['dot', `$.drawPixel(2, 3, ${color});\n$.writeDisplay();`], ['circle', `$.drawCircle(3, 3, 3, ${color});\n$.writeDisplay();`], ['clear', '$.clear();\n$.writeDisplay();']] });
const pinsOf = (header: string, of: string, start = '$.begin_I2C(@);'): Chip => ({ header, of, name: 'pins', at: '0x20', start: `${start}\n$.pinMode(0, OUTPUT);\n$.pinMode(1, INPUT_PULLUP);`, acts: [['outOn', '$.digitalWrite(0, HIGH);'], ['outOff', '$.digitalWrite(0, LOW);'], ['readIn', '$.digitalRead(1)', 'int state']] });
const couple = (header: string, of: string, more: Partial<Chip> = {}): Chip => ({ header, of, name: 'thermometer', make: '(%cs)', soft: '(%sck, %cs, %miso)', acts: [warm('readCelsius')], ...more });

/** By the name of the chip, or by the name of one part where that has a library of its own. */
const CHIPS: Record<string, Chip> = {
  // Air
  bme280: { header: 'Adafruit_BME280.h', of: 'Adafruit_BME280', name: 'weather', start: '$.begin(@);', acts: [warm(), damp(), press] },
  bmp280: { header: 'Adafruit_BMP280.h', of: 'Adafruit_BMP280', name: 'weather', start: '$.begin(@);', acts: [warm(), press] },
  bmp388: { header: 'Adafruit_BMP3XX.h', of: 'Adafruit_BMP3XX', name: 'weather', at: '0x77', start: '$.begin_I2C(@);', acts: [warm(), press] },
  bme680: { header: 'Adafruit_BME680.h', of: 'Adafruit_BME680', name: 'air', at: '0x77', start: '$.begin(@);', acts: [warm(), damp(), press, ['gas', '$.readGas()', 'long gas']] },
  dps310: { header: 'Adafruit_DPS310.h', of: 'Adafruit_DPS310', name: 'weather', at: '0x77', start: '$.begin_I2C(@);', acts: [['pressure', 'sensors_event_t {temp}, {event};\n$.getEvents(&{temp}, &{event});\nfloat {pressure} = {event}.pressure;'], ['temperature', 'sensors_event_t {temp}, {event};\n$.getEvents(&{temp}, &{event});\nfloat {degrees} = {temp}.temperature;']] },
  lps22hb: { header: 'Adafruit_LPS2X.h', of: 'Adafruit_LPS22', name: 'weather', at: '0x5D', start: '$.begin_I2C(@);', acts: [['pressure', 'sensors_event_t {event}, {temp};\n$.getEvent(&{event}, &{temp});\nfloat {pressure} = {event}.pressure;'], ['temperature', 'sensors_event_t {event}, {temp};\n$.getEvent(&{event}, &{temp});\nfloat {degrees} = {temp}.temperature;']] },
  sht3x: { header: 'Adafruit_SHT31.h', of: 'Adafruit_SHT31', name: 'climate', start: '$.begin(@);', acts: [warm(), damp()] },
  sht4x: { header: 'Adafruit_SHT4x.h', of: 'Adafruit_SHT4x', name: 'climate', acts: [['temperature', 'sensors_event_t {humidity}, {temperature};\n$.getEvent(&{humidity}, &{temperature});\nfloat {degrees} = {temperature}.temperature;'], ['humidity', 'sensors_event_t {humidity}, {temperature};\n$.getEvent(&{humidity}, &{temperature});\nfloat {percent} = {humidity}.relative_humidity;']] },
  aht20: { header: 'Adafruit_AHTX0.h', of: 'Adafruit_AHTX0', name: 'climate', acts: [['temperature', 'sensors_event_t {humidity}, {temperature};\n$.getEvent(&{humidity}, &{temperature});\nfloat {degrees} = {temperature}.temperature;'], ['humidity', 'sensors_event_t {humidity}, {temperature};\n$.getEvent(&{humidity}, &{temperature});\nfloat {percent} = {humidity}.relative_humidity;']] },
  si7021: { header: 'Adafruit_Si7021.h', of: 'Adafruit_Si7021', name: 'climate', acts: [warm(), damp()] },
  'htu21d-f-breakout': { header: 'Adafruit_HTU21DF.h', of: 'Adafruit_HTU21DF', name: 'climate', acts: [warm(), damp()] },
  hdc1080: { header: 'ClosedCube_HDC1080.h', of: 'ClosedCube_HDC1080', name: 'climate', start: '$.begin(@);', acts: [warm(), damp()] },
  scd4x: { header: 'SparkFun_SCD4x_Arduino_Library.h', of: 'SCD4x', name: 'air', acts: [['co2', 'if ($.readMeasurement()) {\n  int {co2} = $.getCO2();\n  $0\n}'], ['temperature', 'if ($.readMeasurement()) {\n  float {temperature} = $.getTemperature();\n  $0\n}']] },
  sgp30: { header: 'Adafruit_SGP30.h', of: 'Adafruit_SGP30', name: 'air', acts: [['vapour', '$.IAQmeasure();\nint {vapour} = $.TVOC;']] },
  sgp40: { header: 'Adafruit_SGP40.h', of: 'Adafruit_SGP40', name: 'air', acts: [['vocIndex', '$.measureVocIndex()', 'int quality']] },
  ccs811: { header: 'Adafruit_CCS811.h', of: 'Adafruit_CCS811', name: 'air', at: '0x5A', start: '$.begin(@);', acts: [['vapour', 'if ($.available() && !$.readData()) {\n  int {vapour} = $.getTVOC();\n  $0\n}']] },
  ens160: { header: 'ScioSense_ENS160.h', of: 'ScioSense_ENS160', name: 'air', make: '(@)', start: '$.begin();\n$.setMode(ENS160_OPMODE_STD);', acts: [['quality', '$.measure();\nint {quality} = $.getAQI();'], ['co2', '$.measure();\nint {co2} = $.geteCO2();']] },
  pms5003: { header: 'PMS.h', of: 'PMS', name: 'dustEye', make: '(~)', top: 'PMS::DATA dust;', start: '', baud: 9600, acts: [['dust', 'if ($.read(dust)) {\n  int {fine} = dust.PM_AE_UG_2_5;\n  $0\n}']] },
  'mh-z19': { header: 'MHZ19.h', of: 'MHZ19', name: 'air', start: '$.begin(~);', baud: 9600, acts: [['co2', '$.getCO2()', 'int co2']] },

  // Warmth
  tmp102: { header: 'SparkFunTMP102.h', of: 'TMP102', name: 'thermometer', at: '0x48', start: '$.begin(@);', acts: [warm('readTempC')] },
  tmp117: { header: 'SparkFun_TMP117.h', of: 'TMP117', name: 'thermometer', at: '0x48', start: '$.begin(@);', acts: [warm('readTempC')] },
  mcp9808: { header: 'Adafruit_MCP9808.h', of: 'Adafruit_MCP9808', name: 'thermometer', at: '0x18', start: '$.begin(@);', acts: [warm('readTempC')] },
  lm75: { header: 'Temperature_LM75_Derived.h', of: 'Generic_LM75', name: 'thermometer', make: '(@)', start: '', acts: [warm('readTemperatureC')] },
  mlx90614: { header: 'Adafruit_MLX90614.h', of: 'Adafruit_MLX90614', name: 'thermometer', start: '$.begin();\ndelay(300);', acts: [['farHeat', '$.readObjectTempC()', 'float temperature'], ['airHeat', '$.readAmbientTempC()', 'float room']] },
  amg8833: { header: 'Adafruit_AMG88xx.h', of: 'Adafruit_AMG88xx', name: 'heatEye', acts: [['warmest', 'float {pixels}[64];\n$.readPixels({pixels});\nfloat {warmest} = {pixels}[0];\nfor (int i = 1; i < 64; i++) {\n  {warmest} = max({warmest}, {pixels}[i]);\n}']] },
  max6675: couple('max6675.h', 'MAX6675', { make: '(%sck, %cs, %miso)', start: '' }),
  max31855: couple('Adafruit_MAX31855.h', 'Adafruit_MAX31855'),
  max31856: couple('Adafruit_MAX31856.h', 'Adafruit_MAX31856', { soft: '(%cs, %mosi, %miso, %sck)', start: '$.begin();\n$.setThermocoupleType(MAX31856_TCTYPE_K);', acts: [warm('readThermocoupleTemperature')] }),
  max31865: couple('Adafruit_MAX31865.h', 'Adafruit_MAX31865', { soft: '(%cs, %mosi, %miso, %sck)', start: '$.begin(MAX31865_2WIRE);', acts: [['temperature', '$.temperature(100, 430)', 'float temperature']] }),

  // Light
  bh1750: { header: 'BH1750.h', of: 'BH1750', name: 'lightMeter', at: '0x23', start: '$.begin(BH1750::CONTINUOUS_HIGH_RES_MODE, @);', acts: [['light', '$.readLightLevel()', 'float lux']] },
  veml7700: { header: 'Adafruit_VEML7700.h', of: 'Adafruit_VEML7700', name: 'lightMeter', acts: [['light', '$.readLux()', 'float lux']] },
  tsl2561: { header: 'Adafruit_TSL2561_U.h', of: 'Adafruit_TSL2561_Unified', name: 'lightMeter', make: '(@)', start: '$.begin();\n$.enableAutoRange(true);', acts: [['light', event('$', 'light', 'lux')]] },
  tsl2591: { header: 'Adafruit_TSL2591.h', of: 'Adafruit_TSL2591', name: 'lightMeter', acts: [['light', event('$', 'light', 'lux')]] },
  ltr390: { header: 'Adafruit_LTR390.h', of: 'Adafruit_LTR390', name: 'sunMeter', start: '$.begin();\n$.setMode(LTR390_MODE_UVS);', acts: [['uv', '$.readUVS()', 'long ultraviolet']] },
  as7341: { header: 'Adafruit_AS7341.h', of: 'Adafruit_AS7341', name: 'colorEye', at: '0x39', start: '$.begin(@);\n$.setATIME(100);\n$.setASTEP(999);\n$.setGain(AS7341_GAIN_256X);', acts: [['redLight', '$.readAllChannels();\nint {red} = $.getChannel(AS7341_CHANNEL_680nm_F8);']] },
  tcs34725: { header: 'Adafruit_TCS34725.h', of: 'Adafruit_TCS34725', name: 'colorEye', make: '(TCS34725_INTEGRATIONTIME_50MS, TCS34725_GAIN_4X)', acts: [['colors', 'uint16_t {red}, {green}, {blue}, {clear};\n$.getRawData(&{red}, &{green}, &{blue}, &{clear});']] },
  apds9960: { header: 'Adafruit_APDS9960.h', of: 'Adafruit_APDS9960', name: 'handEye', start: '$.begin();\n$.enableProximity(true);', acts: [['howNear', '$.readProximity()', 'int near']] },
  paj7620: { header: 'RevEng_PAJ7620.h', of: 'RevEng_PAJ7620', name: 'handEye', acts: [['handUp', 'if ($.readGesture() == GES_UP) {\n  $0\n}']] },
  max30102: { header: 'MAX30105.h', of: 'MAX30105', name: 'pulseEye', start: '$.begin(Wire);\n$.setup();', acts: [['finger', '$.getIR()', 'long infrared']] },

  // Movement and distance
  mpu6050: { header: 'Adafruit_MPU6050.h', of: 'Adafruit_MPU6050', name: 'motion', at: '0x68', start: '$.begin(@);', acts: [['motion', 'sensors_event_t {accel}, {gyro}, {temp};\n$.getEvent(&{accel}, &{gyro}, &{temp});\nfloat {side} = {accel}.acceleration.x;'], ['spin', 'sensors_event_t {accel}, {gyro}, {temp};\n$.getEvent(&{accel}, &{gyro}, &{temp});\nfloat {turning} = {gyro}.gyro.z;']] },
  mpu9250: { header: 'MPU9250_asukiaaa.h', of: 'MPU9250_asukiaaa', name: 'motion', make: '(@)', at: '0x68', start: '$.setWire(&Wire);\n$.beginAccel();\n$.beginGyro();', acts: [['motion', '$.accelUpdate();\nfloat {side} = $.accelX();'], ['spin', '$.gyroUpdate();\nfloat {turning} = $.gyroZ();']] },
  bmi160: { header: 'DFRobot_BMI160.h', of: 'DFRobot_BMI160', name: 'motion', start: '$.softReset();\n$.I2cInit(@);', acts: [['motion', 'int16_t {accel}[3];\n$.getAccelData({accel});\nfloat {side} = {accel}[0] / 16384.0;']] },
  bno055: { header: 'Adafruit_BNO055.h', of: 'Adafruit_BNO055', name: 'motion', make: '(55, @)', acts: [['heading', event('$', 'orientation.x', 'heading')]] },
  adxl345: { header: 'Adafruit_ADXL345_U.h', of: 'Adafruit_ADXL345_Unified', name: 'motion', at: '0x53', start: '$.begin(@);', acts: [['motion', event('$', 'acceleration.x', 'side')]] },
  lis3dh: { header: 'Adafruit_LIS3DH.h', of: 'Adafruit_LIS3DH', name: 'motion', at: '0x18', start: '$.begin(@);', acts: [['motion', event('$', 'acceleration.x', 'side')]] },
  lsm6ds3: tilt('Adafruit_LSM6DS3.h', 'Adafruit_LSM6DS3'),
  'lsm6ds3tr-c-breakout': tilt('Adafruit_LSM6DS3TRC.h', 'Adafruit_LSM6DS3TRC'),
  'lsm6dsox-breakout': tilt('Adafruit_LSM6DSOX.h', 'Adafruit_LSM6DSOX'),
  'lsm6dso-breakout': { header: 'SparkFunLSM6DSO.h', of: 'LSM6DSO', name: 'motion', start: '$.begin(@);\n$.initialize(BASIC_SETTINGS);', acts: [['motion', '$.readFloatAccelX()', 'float side'], ['spin', '$.readFloatGyroZ()', 'float turning']] },
  qmc5883l: { header: 'QMC5883LCompass.h', of: 'QMC5883LCompass', name: 'compass', start: '$.init();', acts: [['heading', '$.read();\nint {heading} = $.getAzimuth();']] },
  hmc5883l: { header: 'Adafruit_HMC5883_U.h', of: 'Adafruit_HMC5883_Unified', name: 'compass', acts: [['heading', 'sensors_event_t {event};\n$.getEvent(&{event});\nfloat {heading} = atan2({event}.magnetic.y, {event}.magnetic.x) * 180 / PI;']] },
  as5600: { header: 'AS5600.h', of: 'AS5600', name: 'wheel', acts: [['turned', '$.readAngle() * AS5600_RAW_TO_DEGREES', 'float degrees']] },
  vl53l0x: { header: 'Adafruit_VL53L0X.h', of: 'Adafruit_VL53L0X', name: 'laser', acts: [['distance', 'VL53L0X_RangingMeasurementData_t {measure};\n$.rangingTest(&{measure});\nint {centimeters} = {measure}.RangeMilliMeter / 10;']] },
  vl53l1x: { header: 'VL53L1X.h', of: 'VL53L1X', name: 'laser', start: '$.init();\n$.startContinuous(50);', acts: [['distance', '$.read() / 10', 'int centimeters']] },
  vl6180x: { header: 'Adafruit_VL6180X.h', of: 'Adafruit_VL6180X', name: 'laser', acts: [['distance', '$.readRange() / 10', 'int centimeters']] },
  'tf-luna': { header: 'TFLI2C.h', of: 'TFLI2C', name: 'laser', start: '', acts: [['distance', 'int16_t {centimeters};\n$.getData({centimeters}, @);']] },
  mpr121: { header: 'Adafruit_MPR121.h', of: 'Adafruit_MPR121', name: 'pads', at: '0x5A', start: '$.begin(@);', acts: [['padTouched', 'if ($.touched() & (1 << 0)) {\n  $0\n}']] },

  // Volts and current
  ads1115: { header: 'Adafruit_ADS1X15.h', of: 'Adafruit_ADS1115', name: 'meter', at: '0x48', start: '$.begin(@);', acts: [['volts', '$.computeVolts($.readADC_SingleEnded(0))', 'float volts'], ['number', '$.readADC_SingleEnded(0)', 'int reading']] },
  ads1015: { header: 'Adafruit_ADS1X15.h', of: 'Adafruit_ADS1015', name: 'meter', at: '0x48', start: '$.begin(@);', acts: [['volts', '$.computeVolts($.readADC_SingleEnded(0))', 'float volts'], ['number', '$.readADC_SingleEnded(0)', 'int reading']] },
  ina219: { header: 'Adafruit_INA219.h', of: 'Adafruit_INA219', name: 'meter', make: '(@)', at: '0x40', acts: [['current', '$.getCurrent_mA()', 'float current'], ['voltage', '$.getBusVoltage_V()', 'float volts'], ['power', '$.getPower_mW()', 'float power']] },
  ina226: { header: 'INA226.h', of: 'INA226', name: 'meter', make: '(@)', start: '$.begin();\n$.setMaxCurrentShunt(0.8, 0.1);', acts: [['current', '$.getCurrent_mA()', 'float current'], ['voltage', '$.getBusVoltage()', 'float volts'], ['power', '$.getPower_mW()', 'float power']] },
  ina260: { header: 'Adafruit_INA260.h', of: 'Adafruit_INA260', name: 'meter', at: '0x40', start: '$.begin(@);', acts: [['current', '$.readCurrent()', 'float current'], ['voltage', '$.readBusVoltage() / 1000', 'float volts'], ['power', '$.readPower()', 'float power']] },
  ina3221: { header: 'Adafruit_INA3221.h', of: 'Adafruit_INA3221', name: 'meter', at: '0x40', start: '$.begin(@);', acts: [['current', '$.getCurrentAmps(0) * 1000', 'float current'], ['voltage', '$.getBusVoltage(0)', 'float volts']] },
  pcf8591: { header: 'Adafruit_PCF8591.h', of: 'Adafruit_PCF8591', name: 'meter', at: '0x48', start: '$.begin(@);\n$.enableDAC(true);', acts: [['number', '$.analogRead(0)', 'int reading'], ['halfVolts', '$.analogWrite(128);']] },
  mcp3008: { header: 'Adafruit_MCP3008.h', of: 'Adafruit_MCP3008', name: 'meter', start: '$.begin(%cs);', acts: [['number', '$.readADC(0)', 'int reading']] },
  mcp3208: { header: 'MCP_ADC.h', of: 'MCP3208', name: 'meter', start: 'SPI.begin();\n$.begin(%cs);', acts: [['number', '$.analogRead(0)', 'int reading']] },
  mcp4725: { header: 'Adafruit_MCP4725.h', of: 'Adafruit_MCP4725', name: 'dac', start: '$.begin(@);', acts: [['halfVolts', '$.setVoltage(2048, false);']] },
  mcp4728: { header: 'Adafruit_MCP4728.h', of: 'Adafruit_MCP4728', name: 'dac', at: '0x60', start: '$.begin(@);', acts: [['halfVolts', '$.setChannelValue(MCP4728_CHANNEL_A, 2048);']] },
  ad9833: { header: 'MD_AD9833.h', of: 'MD_AD9833', name: 'wave', make: '(%cs)', soft: '(%mosi, %sck, %cs)', acts: [['sine', '$.setFrequency(MD_AD9833::CHAN_0, 1000);\n$.setMode(MD_AD9833::MODE_SINE);'], ['silence', '$.setMode(MD_AD9833::MODE_OFF);']] },

  // More pins, clocks, memories
  mcp23017: pinsOf('Adafruit_MCP23X17.h', 'Adafruit_MCP23X17'),
  mcp23008: pinsOf('Adafruit_MCP23X08.h', 'Adafruit_MCP23X08'),
  mcp23s17: pinsOf('Adafruit_MCP23X17.h', 'Adafruit_MCP23X17', '$.begin_SPI(%cs);'),
  pcf8574: { header: 'PCF8574.h', of: 'PCF8574', name: 'pins', make: '(@)', acts: [['outOn', '$.write(0, HIGH);'], ['outOff', '$.write(0, LOW);'], ['readIn', '$.read(1)', 'int state']] },
  tca9548a: { header: 'TCA9548A.h', of: 'TCA9548A', name: 'branches', make: '(@)', at: '0x70', start: '$.begin();', acts: [['branch', '$.closeAll();\n$.openChannel(0);']] },
  ds3231: { header: 'RTClib.h', of: 'RTC_DS3231', name: 'rtc', acts: clock },
  ds1307: { header: 'RTClib.h', of: 'RTC_DS1307', name: 'rtc', acts: clock },
  pcf8523: { header: 'RTClib.h', of: 'RTC_PCF8523', name: 'rtc', acts: clock },
  pcf8563: { header: 'RTClib.h', of: 'RTC_PCF8563', name: 'rtc', acts: clock },
  fram: { header: 'Adafruit_FRAM_I2C.h', of: 'Adafruit_FRAM_I2C', name: 'memory', at: '0x50', start: '$.begin(@);', acts: [['keep', '$.write(0, 42);'], ['recall', '$.read(0)', 'int number']] },
  '24lc256': { header: 'SparkFun_External_EEPROM.h', of: 'ExternalEEPROM', name: 'memory', at: '0x50', start: '$.setMemoryType(256);\n$.begin(@);', acts: [['keep', '$.write(0, 42);'], ['recall', '$.read(0)', 'int number']] },
  eeprom: { header: 'SparkFun_External_EEPROM.h', of: 'ExternalEEPROM', name: 'memory', at: '0x50', start: '$.setMemoryType(#kilobits);\n$.begin(@);', acts: [['keep', '$.write(0, 42);'], ['recall', '$.read(0)', 'int number']] },
  w25q: { header: 'SPIMemory.h', of: 'SPIFlash', name: 'memory', make: '(%cs)', acts: [['keep', '$.eraseSector(0);\n$.writeByte(0, 42);'], ['recall', '$.readByte(0)', 'int number']] },
  'sd-card': { header: 'SD.h', of: 'SDClass', name: 'SD', made: true, start: '$.begin(%cs);', acts: [['writeFile', 'File {file} = $.open("/log.txt", FILE_WRITE);\n{file}.println("#hello");\n{file}.close();'], ['readFile', 'File {file} = $.open("/log.txt");\nwhile ({file}.available()) {\n  Serial.write({file}.read());\n}\n{file}.close();']] },
  pca9685: { header: 'Adafruit_PWMServoDriver.h', of: 'Adafruit_PWMServoDriver', name: 'servos', make: '(@)', at: '0x40', start: '$.begin();\n$.setPWMFreq(50);', acts: [['channel', '$.writeMicroseconds(0, 1500);']] },

  // Sound, radio, place
  dfplayer: { header: 'DFRobotDFPlayerMini.h', of: 'DFRobotDFPlayerMini', name: 'player', start: '$.begin(~);\n$.volume(20);', baud: 9600, acts: [['playFile', '$.play(1);'], ['stopFile', '$.pause();'], ['louder', '$.volumeUp();']] },
  gps: { header: 'TinyGPS++.h', of: 'TinyGPSPlus', name: 'gps', start: '', baud: 9600, acts: [['place', 'while (~.available()) {\n  $.encode(~.read());\n}\nif ($.location.isUpdated()) {\n  double {north} = $.location.lat();\n  double {east} = $.location.lng();\n  $0\n}']] },
  nrf24l01: { header: 'SPI.h RF24.h', of: 'RF24', name: 'radio', make: '(%ce, %cs)', top: 'const byte channel[6] = "00001";', start: '$.begin();\n$.openReadingPipe(1, channel);\n$.startListening();', acts: [['take', 'if ($.available()) {\n  int {number};\n  $.read(&{number}, sizeof({number}));\n  $0\n}'], ['give', 'int {number} = 42;\n$.stopListening();\n$.openWritingPipe(channel);\n$.write(&{number}, sizeof({number}));\n$.startListening();']] },
  sx1278: { header: 'SPI.h LoRa.h', of: 'LoRaClass', name: 'LoRa', made: true, start: '$.setPins(%cs, %rst, %out);\n$.begin(433E6);', acts: [['send', '$.beginPacket();\n$.print("#hello");\n$.endPacket();'], ['hear', 'if ($.parsePacket()) {\n  String {words} = $.readString();\n  $0\n}']] },

  // Lights and digits
  apa102: { header: 'Adafruit_DotStar.h', of: 'Adafruit_DotStar', name: 'lights', make: '(#lights, %data, %clock, DOTSTAR_BGR)', start: '$.begin();\n$.show();', acts: [['color', '$.fill($.Color(0, 120, 255));\n$.show();'], ['pixel', '$.setPixelColor(0, $.Color(255, 80, 0));\n$.show();'], ['dark', '$.clear();\n$.show();']] },
  tm1638: { header: 'TM1638plus.h', of: 'TM1638plus', name: 'panel', make: '(%strobe, %clock, %data, #fast)', start: '$.displayBegin();', acts: [['write', '$.displayText("#hello");'], ['writeNumber', '$.displayIntNum(42, false);'], ['dot', '$.setLED(0, 1);'], ['keys', '$.readButtons()', 'int keys']] },
  st7920: { header: 'U8g2lib.h', of: 'U8G2_ST7920_128X64_F_SW_SPI', name: 'screen', make: '(U8G2_R0, %clock, %data, %cs, %rst)', start: '$.begin();\n$.setFont(u8g2_font_ncenB14_tr);', acts: [['write', '$.clearBuffer();\n$.drawStr(0, 24, "#hello");\n$.sendBuffer();'], ['writeNumber', '$.clearBuffer();\n$.setCursor(0, 24);\n$.print(42);\n$.sendBuffer();'], ['circle', '$.drawDisc(64, 32, 10);\n$.sendBuffer();'], ['clear', '$.clearBuffer();\n$.sendBuffer();']] },
  ht16k33: dots('Adafruit_8x8matrix'),
  'bicolor-8x8-matrix-backpack': dots('Adafruit_BicolorMatrix', 'LED_GREEN'),
  'matrix-16x8-backpack-12': dots('Adafruit_8x16matrix'),
  'featherwing-matrix-8x16': dots('Adafruit_8x16minimatrix'),
  'featherwing-seven-segment-056': digits,
  'seven-segment-backpack-056': digits,
  'seven-segment-backpack-12': digits,
};

const PIN: Record<string, [RegExp, string]> = {
  cs: [/(?:^|\.)select$/, 'CS_PIN'], sck: [/^sck$/, 'SCK_PIN'], mosi: [/^mosi$/, 'MOSI_PIN'], miso: [/^miso$/, 'MISO_PIN'], dc: [/\.command$/, 'DC_PIN'], rst: [/\.reset$/, 'RST_PIN'], busy: [/\.busy$/, 'BUSY_PIN'],
  ce: [/\.enable$/, 'CE_PIN'], out: [/\.out$/, 'DIO0_PIN'], data: [/\.data$/, 'DATA_PIN'], clock: [/\.clock$/, 'CLOCK_PIN'], strobe: [/\.(?:select|strobe|latch)$/, 'STROBE_PIN'],
};
const spotOf = (part: Part, key: string): Spot | undefined => part.on.find((x) => PIN[key]![0].test(x.hang.does[0]!) || PIN[key]![0].test(x.hang.job))?.spot;

/** The pins of the SPI bus are those that the board uses by itself. */
function usual(part: Part, { read }: Names): boolean {
  const { lines } = read.desk.board.chip;
  return (['sck', 'mosi', 'miso'] as const).every((l) => { const spot = spotOf(part, l); return !spot || spot.n === lines[l]; });
}

/** The serial line that a part speaks on: one of the chip, or one that the program makes of two pins. */
export function lineFor(part: Part, names: Names, baud: number, base = 'line'): { name: string; of: string; there: boolean; include: string[]; top: string; setup: string } | undefined {
  // What the part sends arrives at the pin that listens.
  const [hears, tells] = ['tx', 'rx'].map((d) => part.on.find((x) => x.hang.does[0] === d)?.spot);
  if (!hears) return undefined;
  const { family, uarts } = names.read.desk.board.chip;
  const own = names.read.pins.asks.find((a) => a.object && /Serial/.test(a.by) && a.pins.some((p) => p.pin === hears.n));
  if (own) return { name: own.object!, of: own.by.split('.')[0]!, there: true, include: [], top: '', setup: `${own.object}.begin(${baud});` };
  const hard = uarts.findIndex((u) => u && u.rx === hears.n && (!tells || u.tx === tells.n));
  const line = (name: string, setup: string) => ({ name, of: 'HardwareSerial', there: true, include: [], top: '', setup });
  if (family === 'esp32') {
    const name = uarts[0] && uarts.length > 2 ? 'Serial2' : 'Serial1';
    return line(name, `${name}.begin(${baud}, SERIAL_8N1, ${names.pin(hears, 'RX_PIN')}, ${tells ? names.pin(tells, 'TX_PIN') : -1});`);
  }
  if (hard >= 0) return line(hard ? `Serial${hard}` : 'Serial', `${hard ? `Serial${hard}` : 'Serial'}.begin(${baud});`);
  if (family === 'rp2040') return line('Serial1', `Serial1.setRX(${hears.word});\n${tells ? `Serial1.setTX(${tells.word});\n` : ''}Serial1.begin(${baud});`);
  if (family !== 'avr' && family !== 'esp8266') return undefined;
  const it = names.object('SoftwareSerial', base, [hears, ...(tells ? [tells] : [])]);
  return { ...it, include: ['SoftwareSerial.h'], top: `SoftwareSerial ${it.name}(${names.pin(hears, 'RX_PIN')}, ${tells ? names.pin(tells, 'TX_PIN') : -1});`, setup: `${it.name}.begin(${baud});` };
}

export const HELLO = { tr: 'Merhaba', en: 'Hello' };

/** Every chip of the table. */
export const chip: Maker = (part, names) => {
  const model = part.item.id.split('/')[1]!;
  const known = CHIPS[model] ?? CHIPS[part.item.works?.as ?? ''];
  if (!known || names.read.python) return undefined;
  const wants = `${known.make ?? ''}${known.start ?? ''}`;
  if (/@/.test(`${wants}${known.acts.join()}`) && !part.bus) return undefined;
  if (part.item.i2c && !part.bus && !/%/.test(wants)) return undefined;
  const pins = [...new Set([...wants.matchAll(/%(\w+)/g)].map((m) => m[1]!))];
  if (pins.some((p) => !spotOf(part, p) && !/^(?:rst|out)$/.test(p))) return undefined;
  const port = known.baud ? lineFor(part, names, known.baud) : undefined;
  if (known.baud && !port) return undefined;

  const word = new Map<string, string>();
  const pinWord = (key: string) => {
    const spot = spotOf(part, key);
    if (!spot) return '-1';
    if (!word.has(key)) word.set(key, names.pin(spot, PIN[key]![1]));
    return word.get(key)!;
  };
  const address = part.bus && hex(part.bus.address ?? 0);
  // The address that the library takes by itself is not written.
  const plain = address === known.at;
  const it = known.made ? { name: known.name, of: known.of, there: true } : names.object(known.of, known.name, pins.flatMap((p) => spotOf(part, p) ?? []), pins.length ? undefined : part.bus?.address);
  const write = (text: string) => text.replace(/(, )?@/g, (_, comma = '') => (plain ? '' : `${comma}${address}`)).replace(/%(\w+)/g, (_, key: string) => pinWord(key)).replaceAll('~', port?.name ?? '')
    .replaceAll('#hello', HELLO[names.lang]).replaceAll('#fast', String(names.read.desk.board.chip.family !== 'avr')).replaceAll('#lights', () => String(itemLights(part.item, part.placed.props).length)).replaceAll('#kilobits', () => String((part.item.works?.stores?.bytes ?? 32768) / 128)).replace(/\$(?!0)/g, it.name);
  const spi = pins.includes('cs') || pins.includes('sck');
  const strange = spi && !usual(part, names);
  const make = write((strange && known.soft) || (known.make ?? '')).replace(/^\(\)$/, '');
  const setup = [...(part.bus && !spi ? [wire(names, part.bus)] : []), ...(strange && !known.soft ? spiLines(part, names) : []), ...(port ? [port.setup] : []), write(known.start ?? '$.begin();')].filter(Boolean);
  const acts = known.acts.map(([say, code, into]): Act => {
    const locals = new Map<string, string>();
    const local = (name: string) => locals.get(name) ?? locals.set(name, names.local(name)).get(name)!;
    const text = write(code).replace(/\{(\w+)\}/g, (_, name: string) => local(name));
    const [type, name] = into?.split(' ') ?? [];
    return type && name ? { say: ACTS[say], value: text, into: [type, names.local(name)] } : { say: ACTS[say], code: text };
  });
  return {
    include: [...(part.bus && !spi ? ['Wire.h'] : []), ...(port?.include ?? []), ...known.header.split(' ')], object: it, setup: setup.join('\n'), acts,
    ...(!it.there && { top: [...(port && !port.there ? [port.top] : []), ...(known.top ? [known.top] : []), `${known.of} ${it.name}${make};`].join('\n') }),
  };
};

/** The bus of the chip on other pins than usual. */
function spiLines(part: Part, { read }: Names): string[] {
  const [sck, miso, mosi] = ['sck', 'miso', 'mosi'].map((l) => spotOf(part, l)?.word);
  const { family } = read.desk.board.chip;
  return family === 'esp32' ? [`SPI.begin(${sck ?? -1}, ${miso ?? -1}, ${mosi ?? -1});`] : family === 'rp2040' ? [...(sck ? [`SPI.setSCK(${sck});`] : []), ...(miso ? [`SPI.setRX(${miso});`] : []), ...(mosi ? [`SPI.setTX(${mosi});`] : [])] : [];
}

const NUMBER = /^(?:const )?(u?int(?:8|16|32)_t|int|long|unsigned long|float|double) ((?:read|get)\w+)\(\)$/;
/** Words for what somebody wants to know. Everything else that a class can tell is about itself. */
const TELLS = /Temp|Humid|Press|Lux|Light|Distance|Range|Volt|Current|Power|Angle|Weight|CO2|Accel|Gyro/;

/** Any other sensor: a class with its name, `begin()` and values that can be asked for. */
export const stranger: Maker = (part, names) => {
  if (!part.bus || !part.item.works || names.read.python || part.item.category !== 'sensor') return undefined;
  for (const [file, { classes }] of Object.entries(LIBRARIES))
    for (const [of, { methods, make }] of Object.entries(classes ?? {})) {
      const all = Object.keys(methods);
      if (!speaksTo(of, part.item) || !('()' in make) || !all.some((m) => /^\w+ begin\((?:\)|.*=)/.test(m))) continue;
      const reads = all.flatMap((m) => { const [, type, name] = NUMBER.exec(m) ?? []; return type && name && TELLS.test(name) ? [{ type, name }] : []; });
      if (!reads.length) continue;
      const it = names.object(of, 'sensor', [], part.bus.address);
      return { include: ['Wire.h', file], object: it, top: `${of} ${it.name};`, setup: `${wire(names, part.bus)}\n${it.name}.begin();`, acts: reads.slice(0, 4).map(({ type, name }): Act => ({ say: ACTS.read, value: `${it.name}.${name}()`, into: [/float|double/.test(type) ? 'float' : 'long', names.local('reading')] })) };
    }
  return undefined;
};

// ---- displays that are drawn on

interface Glass {
  /** Headers behind Adafruit_GFX.h. */
  header: string;
  of: string;
  /** The start of the names of its colours. */
  colors: string;
  /** What stands between the brackets where it is made. */
  make: (p: Wired, bus: string) => string;
  start: (p: Wired) => string;
  /** The object that speaks to the bus, where the library wants one. */
  bus?: (p: Wired, name: string) => string;
  /** Pictures are drawn in the memory first and shown with `display()`. */
  kept?: true;
  /** Letters are dark on a light ground. */
  dark?: true;
}
interface Wired { w: number; h: number; tab: string; address: string; cs: string; dc: string; rst: string; busy: string; mosi: string; sck: string; bus: boolean; usual: boolean; select: boolean }

const overSpi = (p: Wired) => `${p.usual ? '&SPI' : `${p.mosi}, ${p.sck}`}, ${p.dc}, ${p.rst}, ${p.cs}`;
const tftPins = (p: Wired) => (p.usual ? `${p.cs}, ${p.dc}, ${p.rst}` : `${p.cs}, ${p.dc}, ${p.mosi}, ${p.sck}, ${p.rst}`);
const GLASSES: Record<string, Glass> = {
  ssd1306: { header: 'Adafruit_SSD1306.h', of: 'Adafruit_SSD1306', colors: 'SSD1306', make: (p) => `${p.w}, ${p.h}, ${p.bus ? '&Wire, -1' : overSpi(p)}`, start: (p) => `begin(SSD1306_SWITCHCAPVCC${p.bus ? `, ${p.address}` : ''})`, kept: true },
  sh1107: { header: 'Adafruit_SH110X.h', of: 'Adafruit_SH1107', colors: 'SH110X', make: (p) => `${p.w}, ${p.h}, &Wire`, start: (p) => `begin(${p.address}, true)`, kept: true },
  sh1106: { header: 'Adafruit_SH110X.h', of: 'Adafruit_SH1106G', colors: 'SH110X', make: (p) => `${p.w}, ${p.h}, ${p.bus ? '&Wire, -1' : overSpi(p)}`, start: (p) => `begin(${p.bus ? p.address : '0'}, true)`, kept: true },
  ssd1327: { header: 'Adafruit_SSD1327.h', of: 'Adafruit_SSD1327', colors: 'SSD1327', make: (p) => `${p.w}, ${p.h}, ${p.bus ? '&Wire, -1' : overSpi(p)}`, start: (p) => `begin(${p.bus ? p.address : ''})`, kept: true },
  pcd8544: { header: 'Adafruit_PCD8544.h', of: 'Adafruit_PCD8544', colors: '', make: (p) => (p.usual ? `${p.dc}, ${p.cs}, ${p.rst}` : `${p.sck}, ${p.mosi}, ${p.dc}, ${p.cs}, ${p.rst}`), start: () => 'begin()', kept: true, dark: true },
  st7789: { header: 'Adafruit_ST7789.h', of: 'Adafruit_ST7789', colors: 'ST77XX', make: tftPins, start: (p) => `init(${p.w}, ${p.h}${p.select ? '' : ', SPI_MODE3'})` },
  st7735: { header: 'Adafruit_ST7735.h', of: 'Adafruit_ST7735', colors: 'ST77XX', make: tftPins, start: (p) => `initR(${p.tab})` },
  ili9341: { header: 'Adafruit_ILI9341.h', of: 'Adafruit_ILI9341', colors: 'ILI9341', make: tftPins, start: () => 'begin()' },
  gc9a01: { header: 'Adafruit_GC9A01A.h', of: 'Adafruit_GC9A01A', colors: 'GC9A01A', make: tftPins, start: () => 'begin()' },
  ili9488: { header: 'Arduino_GFX_Library.h', of: 'Arduino_ILI9488_18bit', colors: 'RGB565', bus: (p, name) => `Arduino_HWSPI ${name}(${p.dc}, ${p.cs});`, make: (p, bus) => `&${bus}, ${p.rst}`, start: () => 'begin()' },
  ssd1351: { header: 'Adafruit_SSD1351.h', of: 'Adafruit_SSD1351', colors: '', make: (p) => (p.usual ? `${p.w}, ${p.h}, &SPI, ${p.cs}, ${p.dc}, ${p.rst}` : `${p.w}, ${p.h}, ${p.cs}, ${p.dc}, ${p.mosi}, ${p.sck}, ${p.rst}`), start: () => 'begin()' },
};
/** Panels of paper by the class that fits them. */
const PAPERS: Record<string, [header: string, driver: string]> = {
  'epaper-154-module': ['GxEPD2_BW', 'GxEPD2_154_D67'], 'epaper-213-module': ['GxEPD2_BW', 'GxEPD2_213_GDEY0213B74'], 'ssd1680-eink-213': ['GxEPD2_BW', 'GxEPD2_213_GDEY0213B74'], 'epaper-29-module': ['GxEPD2_BW', 'GxEPD2_290_T94_V2'], 'epaper-213b-module': ['GxEPD2_3C', 'GxEPD2_213_Z98c'],
};

function wiredOf(part: Part, names: Names, bases: Partial<Record<'cs' | 'dc' | 'rst', string>>): Wired {
  const [w = 240, h = 240] = itemScreens(part.item, part.placed.props)[0]?.pixels ?? [];
  const pin = (key: 'cs' | 'dc' | 'rst' | 'busy' | 'mosi' | 'sck') => { const spot = spotOf(part, key); return spot ? names.pin(spot, bases[key as 'cs'] ?? PIN[key]![1]) : '-1'; };
  const bus = !!part.bus && !spotOf(part, 'mosi');
  const fine = usual(part, names);
  return { w, h, tab: tabOf(part.item) ?? 'INITR_BLACKTAB', address: hex(part.bus?.address ?? 0x3c), bus, usual: fine, select: !!spotOf(part, 'cs'), ...(bus ? { cs: '', dc: '', rst: '', busy: '', mosi: '', sck: '' } : { cs: pin('cs'), dc: pin('dc'), rst: pin('rst'), busy: PAPERS[model(part.item)] ? pin('busy') : '', mosi: fine ? '' : pin('mosi'), sck: fine ? '' : pin('sck') }) };
}
const model = (item: Item): string => item.id.split('/')[1]!;

/** How large letters can be so that a word fits. */
export const lettersFor = (w: number): number => (w < 100 ? 1 : w < 170 ? 2 : 3);
/** What can be done on a display with one colour. A picture is drawn in the memory and shown when it is ready. */
export function inked(name: string, w: number, h: number, ink: string, hello: string): Act[] {
  const [big, wide] = w < 100 ? [1, 2] : [2, 3];
  const show = (size: number, what: string) => `${name}.clearDisplay();\n${name}.setTextSize(${size});\n${name}.setCursor(0, 0);\n${name}.print(${what});\n${name}.display();`;
  return [{ say: ACTS.write, code: show(big, `"${hello}"`) }, { say: ACTS.writeNumber, code: show(wide, '42') }, { say: ACTS.circle, code: `${name}.fillCircle(${w >> 1}, ${h >> 1}, 10, ${ink});\n${name}.display();` }, { say: ACTS.clear, code: `${name}.clearDisplay();\n${name}.display();` }];
}
/** The same in colour. `name` ends with the dot, or with the arrow of a pointer. */
export function painted(name: string, w: number, h: number, color: (c: string) => string, hello: string, size = ''): Act[] {
  const at = `${name}setCursor(${w < 170 ? 10 : 20}, ${(h >> 1) - 10});${size}`;
  return [{ say: ACTS.write, code: `${at}\n${name}print("${hello}");` }, { say: ACTS.writeNumber, code: `${at}\n${name}print(42);` }, { say: ACTS.circle, code: `${name}fillCircle(${w >> 1}, ${h >> 1}, 30, ${color('YELLOW')});` }, { say: ACTS.clear, code: `${name}fillScreen(${color('BLACK')});` }];
}

export const canvas: Maker = (part, names) => {
  if (names.read.python) return undefined;
  if (PAPERS[model(part.item)]) return paper(part, names);
  const kind = GLASSES[part.item.works?.as ?? ''];
  const command = spotOf(part, 'dc');
  if (!kind || (!part.bus && !command)) return undefined;
  const it = names.object(kind.of, kind.kept ? 'screen' : 'tft', part.bus && !command ? [] : [(kind.bus && spotOf(part, 'rst')) || command!], part.bus?.address);
  const p = wiredOf(part, names, { cs: 'TFT_CS', dc: 'TFT_DC', rst: 'TFT_RST' });
  const { name } = it;
  const color = (c: string) => (kind.colors ? `${kind.colors}_${c}` : { BLACK: '0x0000', WHITE: '0xFFFF', YELLOW: '0xFFE0' }[c]!);
  // This chip only knows glasses that stand.
  const lying = kind.of === 'Adafruit_SH1107' && p.w > p.h;
  const bus = kind.bus ? names.fresh('bus') : '';
  const made = kind.make(lying ? { ...p, w: p.h, h: p.w } : p, bus);
  const ready = part.bus && !command ? [wire(names, part.bus)] : [];
  const hello = HELLO[names.lang];
  if (kind.kept) {
    const ink = kind.dark ? 'BLACK' : color('WHITE');
    return {
      include: [part.bus && !command ? 'Wire.h' : 'SPI.h', 'Adafruit_GFX.h', kind.header], object: it, top: `${kind.of} ${name}(${made});`,
      setup: [...ready, `${name}.${kind.start(p)};`, ...(lying ? [`${name}.setRotation(1);`] : []), `${name}.setTextColor(${ink});`].join('\n'),
      acts: inked(name, p.w, p.h, ink, hello),
    };
  }
  return {
    include: kind.bus ? [kind.header] : ['SPI.h', 'Adafruit_GFX.h', kind.header], object: it, top: `${kind.bus ? `${kind.bus(p, bus)}\n` : ''}${kind.of} ${name}(${made});`,
    setup: `${name}.${kind.start(p)};\n${name}.fillScreen(${color('BLACK')});\n${name}.setTextColor(${color('WHITE')}, ${color('BLACK')});\n${name}.setTextSize(${lettersFor(p.w)});`,
    acts: painted(`${name}.`, p.w, p.h, color, hello),
  };
};

/** Electronic paper is drawn in rounds, until the last strip of it is ready. */
function paper(part: Part, names: Names): Kit | undefined {
  const [header, driver] = PAPERS[model(part.item)]!;
  if (['cs', 'dc'].some((k) => !spotOf(part, k))) return undefined;
  const p = wiredOf(part, names, {});
  // The object is made around its panel, and the panel is what gets the pins.
  const { asks } = names.read.pins;
  const panel = asks.find((a) => a.by.startsWith('GxEPD2_') && a.pins.some((x) => x.pin === spotOf(part, 'dc')!.n));
  const [, of, word] = (panel && /(GxEPD2_\w+)<[^;]*>\s*(\w+)\s*\($/.exec(names.read.source.slice(names.read.source.lastIndexOf(';', panel.at) + 1, panel.at))) || [];
  const it = word ? { name: word, of: of!, there: true } : names.object(header, 'paper', [spotOf(part, 'dc')!]);
  const { name } = it;
  const page = (draw: string) => `${name}.firstPage();\ndo {\n  ${name}.fillScreen(GxEPD_WHITE);${draw}\n} while (${name}.nextPage());`;
  return {
    include: [`${header}.h`], object: it, top: `${header}<${driver}, ${driver}::HEIGHT / 8> ${name}(${driver}(${p.cs}, ${p.dc}, ${p.rst}, ${p.busy}));`,
    setup: `${name}.init();\n${name}.setRotation(1);\n${name}.setTextColor(GxEPD_BLACK);\n${name}.setTextSize(3);`,
    acts: [{ say: ACTS.write, code: page(`\n  ${name}.setCursor(10, 20);\n  ${name}.print("${HELLO[names.lang]}");`) }, { say: ACTS.writeNumber, code: page(`\n  ${name}.setCursor(10, 20);\n  ${name}.print(42);`) }, { say: ACTS.clear, code: page('') }],
  };
}

/** Chips that get their eight bits without a library. */
export const shifts: Maker = (part, names) => {
  if (names.read.python) return undefined;
  const as = part.item.works?.as;
  const at = (job: RegExp) => jobOn(part, job);
  if (as === 'shift-out') {
    const [data, clock, latch] = [at(/\.data$/), at(/\.clock$/), at(/\.(?:latch|follow)$/)];
    if (!data || !clock) return undefined;
    const [d, c, l] = [names.pin(data, 'DATA_PIN'), names.pin(clock, 'CLOCK_PIN'), latch && names.pin(latch, 'LATCH_PIN')];
    return { setup: [d, c, ...(l ? [l] : [])].map((p) => `pinMode(${p}, OUTPUT);`).join('\n'), acts: [{ say: ACTS.eight, code: `${l ? `digitalWrite(${l}, LOW);\n` : ''}shiftOut(${d}, ${c}, MSBFIRST, 0b00000101);${l ? `\ndigitalWrite(${l}, HIGH);` : ''}` }] };
  }
  if (as === 'mcp4131') {
    const select = spotOf(part, 'cs');
    if (!select) return undefined;
    const cs = names.pin(select, 'CS_PIN');
    const [order, middle] = part.item.id.includes('mcp41010') ? ['0x11', 128] : ['0', 64];
    return { include: ['SPI.h'], setup: `pinMode(${cs}, OUTPUT);\ndigitalWrite(${cs}, HIGH);\nSPI.begin();`, acts: [{ say: ACTS.middle, code: `digitalWrite(${cs}, LOW);\nSPI.transfer(${order});\nSPI.transfer(${middle});\ndigitalWrite(${cs}, HIGH);` }] };
  }
  if (as !== 'shift-in') return undefined;
  const [load, clock, out] = [at(/\.load$/), at(/\.clock$/), at(/\.out$/)];
  if (!load || !clock || !out) return undefined;
  const [l, c, o] = [names.pin(load, 'LOAD_PIN'), names.pin(clock, 'CLOCK_PIN'), names.pin(out, 'DATA_PIN')];
  const eight = names.local('inputs');
  return { setup: `pinMode(${l}, OUTPUT);\npinMode(${c}, OUTPUT);\npinMode(${o}, INPUT);\ndigitalWrite(${l}, HIGH);`, acts: [{ say: ACTS.eightIn, code: `digitalWrite(${l}, LOW);\ndigitalWrite(${l}, HIGH);\nbyte ${eight} = 0;\nfor (int i = 0; i < 8; i++) {\n  ${eight} = ${eight} << 1 | digitalRead(${o});\n  digitalWrite(${c}, HIGH);\n  digitalWrite(${c}, LOW);\n}` }] };
};

/** Bluetooth and radio modules that hand on every letter as it comes. */
export const radio: Maker = (part, names) => {
  if (!/hc-05|hc-06|hm-10|hc-12|bluetooth/.test(part.item.id) || names.read.python) return undefined;
  const port = lineFor(part, names, 9600, /hc-12/.test(part.item.id) ? 'radio' : 'bluetooth');
  if (!port) return undefined;
  const { name, of, there, include, top, setup } = port;
  const letter = names.local('letter');
  return { include, object: { name, of, there }, ...(top && !there && { top }), setup, acts: [{ say: ACTS.letter, code: `if (${name}.available()) {\n  char ${letter} = ${name}.read();\n  $0\n}` }, { say: ACTS.send, code: `${name}.println("${HELLO[names.lang]}");` }] };
};
