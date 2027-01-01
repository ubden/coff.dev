import { computer } from '../native.ts';

/**
 * Small libraries of Adafruit for one part each, on top of Blinka. What they take, give and refuse comes from
 * https://docs.circuitpython.org/projects/motor and https://docs.circuitpython.org/projects/hcsr04.
 */

computer('adafruit_motor', { __version__: '3.4.17' });
computer('adafruit_motor.servo', {}, `
class _BaseServo:
    def __init__(self, pwm_out, *, min_pulse=750, max_pulse=2250):
        self._pwm_out = pwm_out
        self.set_pulse_width_range(min_pulse, max_pulse)
    # Of a period in microseconds the part at 1, as a number up to 65535.
    def set_pulse_width_range(self, min_pulse=750, max_pulse=2250):
        share = self._pwm_out.frequency / 1000000 * 65535
        self._min_duty = int(min_pulse * share)
        self._duty_range = int(max_pulse * share - self._min_duty)
    @property
    def fraction(self):
        duty = self._pwm_out.duty_cycle
        return None if duty == 0 else (duty - self._min_duty) / self._duty_range
    @fraction.setter
    def fraction(self, value):
        if value is None:
            self._pwm_out.duty_cycle = 0
            return
        if not 0.0 <= value <= 1.0:
            raise ValueError('Must be 0.0 to 1.0')
        self._pwm_out.duty_cycle = self._min_duty + int(value * self._duty_range)
class Servo(_BaseServo):
    def __init__(self, pwm_out, *, actuation_range=180, min_pulse=750, max_pulse=2250):
        super().__init__(pwm_out, min_pulse=min_pulse, max_pulse=max_pulse)
        self.actuation_range = actuation_range
    @property
    def angle(self):
        part = self.fraction
        return None if part is None else self.actuation_range * part
    @angle.setter
    def angle(self, new_angle):
        if new_angle is None:
            self.fraction = None
            return
        if new_angle < 0 or new_angle > self.actuation_range:
            raise ValueError('Angle out of range')
        self.fraction = new_angle / self.actuation_range
class ContinuousServo(_BaseServo):
    @property
    def throttle(self):
        part = self.fraction
        return None if part is None else part * 2 - 1
    @throttle.setter
    def throttle(self, value):
        if value is None:
            self.fraction = None
            return
        if value > 1.0 or value < -1.0:
            raise ValueError('Throttle must be between -1.0 and 1.0')
        self.fraction = (value + 1) / 2
    def __enter__(self):
        return self
    def __exit__(self, *args):
        self.throttle = 0
`);

computer('adafruit_hcsr04', { __version__: '0.4.20' }, `
import time
from digitalio import DigitalInOut, Direction
class HCSR04:
    def __init__(self, trigger_pin, echo_pin, *, timeout=0.1):
        self._timeout = timeout
        self._trig = DigitalInOut(trigger_pin)
        self._trig.direction = Direction.OUTPUT
        self._echo = DigitalInOut(echo_pin)
        self._echo.direction = Direction.INPUT
    def __enter__(self):
        return self
    def __exit__(self, *args):
        self.deinit()
    def deinit(self):
        self._trig.deinit()
        self._echo.deinit()
    def _until(self, level, start):
        while self._echo.value != level:
            if time.monotonic() - start > self._timeout:
                raise RuntimeError('Timed out')
        return time.monotonic()
    @property
    def distance(self):
        self._trig.value = True
        time.sleep(0.00001)
        self._trig.value = False
        start = self._until(True, time.monotonic())
        pulse = (self._until(False, start) - start) * 1000000
        if pulse >= 65535:
            raise RuntimeError('Timed out')
        # 0.017 cm for each microsecond: 340 m/s, there and back.
        return pulse * 0.017
`);
