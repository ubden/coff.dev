import type { Kinds } from './device.ts';
import { Adxl345 } from './motion-adxl345.ts';
import { Bmi160 } from './motion-bmi160.ts';
import { Bno055 } from './motion-bno055.ts';
import { Hmc5883l, Qmc5883l } from './motion-compass.ts';
import { Vl53l1x } from './motion-far.ts';
import { Paj7620 } from './motion-hand.ts';
import { TfLuna } from './motion-luna.ts';
import { Vl6180x } from './motion-near.ts';
import { Mpr121 } from './motion-touch.ts';
import { Lis3dh } from './motion-lis3dh.ts';
import { Lsm303agr } from './motion-lsm303agr.ts';
import { Lsm6ds3 } from './motion-lsm6ds3.ts';
import { BitMicrophone, Mpu6886 } from './motion-mpu6886.ts';
import { Mpu9250 } from './motion-mpu9250.ts';

/** Movement, direction, distance and fingers. */
export const MOTION: Kinds = {
  adxl345: Adxl345,
  mpu6886: Mpu6886,
  'bit-microphone': BitMicrophone,
  mpu9250: Mpu9250,
  bmi160: Bmi160,
  bno055: Bno055,
  qmc5883l: Qmc5883l,
  hmc5883l: Hmc5883l,
  lis3dh: Lis3dh,
  lsm303agr: Lsm303agr,
  lsm6ds3: Lsm6ds3,
  vl53l1x: Vl53l1x,
  vl6180x: Vl6180x,
  'tf-luna': TfLuna,
  mpr121: Mpr121,
  paj7620: Paj7620,
};
