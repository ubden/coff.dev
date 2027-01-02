import type { Library } from '../library.ts';
import { ADAFRUIT_ADXL345, SPARKFUN_ADXL345 } from './motion-adxl345.ts';
import { BMI160_GEN, DFROBOT_BMI160 } from './motion-bmi160.ts';
import { ADAFRUIT_BNO055, IMUMATHS } from './motion-bno055.ts';
import { ADAFRUIT_HMC5883, DFROBOT_QMC5883, QMC5883L } from './motion-compass.ts';
import { ADAFRUIT_VL53L1X, POLOLU_VL53L1X, SPARKFUN_VL53L1X } from './motion-far.ts';
import { DFROBOT_PAJ7620, GROVE_GESTURE, GROVE_PAJ7620, REVENG_PAJ7620 } from './motion-hand.ts';
import { TFLI2C } from './motion-luna.ts';
import { ADAFRUIT_VL6180X, POLOLU_VL6180X } from './motion-near.ts';
import { ADAFRUIT_MPR121 } from './motion-touch.ts';
import { ADAFRUIT_LIS3DH } from './motion-lis3dh.ts';
import { ADAFRUIT_LSM6DS, ADAFRUIT_LSM6DS3, ADAFRUIT_LSM6DS33, ADAFRUIT_LSM6DS3TRC, ADAFRUIT_LSM6DSOX } from './motion-lsm6ds.ts';
import { ASUKIAAA, HIDEAKITAI } from './motion-mpu9250.ts';
import { SEEED_LSM6DS3, SPARKFUN_LIS3DH, SPARKFUN_LSM6DS3, SPARKFUN_LSM6DSO } from './motion-sparkfun.ts';

/** Movement, direction, distance and fingers. */
export const MOTION: Record<string, Library> = {
  'Adafruit_ADXL345_U.h': ADAFRUIT_ADXL345,
  'SparkFun_ADXL345.h': SPARKFUN_ADXL345,
  'MPU9250_asukiaaa.h': ASUKIAAA,
  'MPU9250.h': HIDEAKITAI,
  'DFRobot_BMI160.h': DFROBOT_BMI160,
  'BMI160Gen.h': BMI160_GEN,
  'Adafruit_BNO055.h': ADAFRUIT_BNO055,
  'utility/imumaths.h': IMUMATHS,
  'QMC5883LCompass.h': QMC5883L,
  'Adafruit_HMC5883_U.h': ADAFRUIT_HMC5883,
  'DFRobot_QMC5883.h': DFROBOT_QMC5883,
  'Adafruit_LIS3DH.h': ADAFRUIT_LIS3DH,
  'SparkFunLIS3DH.h': SPARKFUN_LIS3DH,
  'SparkFunLSM6DS3.h': SPARKFUN_LSM6DS3,
  'LSM6DS3.h': SEEED_LSM6DS3,
  'SparkFunLSM6DSO.h': SPARKFUN_LSM6DSO,
  'Adafruit_LSM6DS.h': ADAFRUIT_LSM6DS,
  'Adafruit_LSM6DS3TRC.h': ADAFRUIT_LSM6DS3TRC,
  'Adafruit_LSM6DSOX.h': ADAFRUIT_LSM6DSOX,
  'Adafruit_LSM6DS3.h': ADAFRUIT_LSM6DS3,
  'Adafruit_LSM6DS33.h': ADAFRUIT_LSM6DS33,
  'VL53L1X.h': POLOLU_VL53L1X,
  'Adafruit_VL53L1X.h': ADAFRUIT_VL53L1X,
  'SparkFun_VL53L1X.h': SPARKFUN_VL53L1X,
  'Adafruit_VL6180X.h': ADAFRUIT_VL6180X,
  'VL6180X.h': POLOLU_VL6180X,
  'TFLI2C.h': TFLI2C,
  'Adafruit_MPR121.h': ADAFRUIT_MPR121,
  'RevEng_PAJ7620.h': REVENG_PAJ7620,
  'paj7620.h': GROVE_PAJ7620,
  'Gesture.h': GROVE_GESTURE,
  'DFRobot_PAJ7620U2.h': DFROBOT_PAJ7620,
};
