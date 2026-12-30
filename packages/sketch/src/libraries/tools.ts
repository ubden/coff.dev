import type { Library } from '../library.ts';
import { BOUNCE2, EZ_BUTTON, ONE_BUTTON } from './tools-buttons.ts';
import { MFRC522 } from './tools-card.ts';
import { RTCLIB } from './tools-clock.ts';
import { EEPROM } from './tools-eeprom.ts';
import { ENCODER, KEYPAD } from './tools-keypad.ts';
import { PWM_SERVO_DRIVER } from './tools-pwm.ts';
import { IR_REMOTE } from './tools-remote.ts';
import { SOFTWARE_SERIAL } from './tools-software-serial.ts';
import { ACCEL_STEPPER, MULTI_STEPPER, STEPPER } from './tools-steppers.ts';
import { TICKER } from './tools-ticker.ts';
import { HCSR04, MS_TIMER, TIME_LIB, TIMER_ONE, ULTRASONIC } from './tools-timers.ts';

/** Clocks, card readers, remote controls and chips with more pins. */
export const TOOLS: Record<string, Library> = {
  'RTClib.h': RTCLIB,
  'Keypad.h': KEYPAD,
  'Encoder.h': ENCODER,
  'Bounce2.h': BOUNCE2,
  'ezButton.h': EZ_BUTTON,
  'OneButton.h': ONE_BUTTON,
  'Stepper.h': STEPPER,
  'AccelStepper.h': ACCEL_STEPPER,
  'MultiStepper.h': MULTI_STEPPER,
  'EEPROM.h': EEPROM,
  'SoftwareSerial.h': SOFTWARE_SERIAL,
  'Adafruit_PWMServoDriver.h': PWM_SERVO_DRIVER,
  'MFRC522.h': MFRC522,
  'IRremote.h': IR_REMOTE,
  'IRremote.hpp': IR_REMOTE,
  'Ticker.h': TICKER,
  'TimerOne.h': TIMER_ONE,
  'MsTimer2.h': MS_TIMER,
  'TimeLib.h': TIME_LIB,
  'Ultrasonic.h': ULTRASONIC,
  'HCSR04.h': HCSR04,
};
