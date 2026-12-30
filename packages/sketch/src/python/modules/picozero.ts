import { script } from '../native.ts';
import type { Runner } from '../runner.ts';
import { str } from '../show.ts';
import { Exc, type Value } from '../value.ts';

/**
 * picozero: lights, buttons and motors in few words. Many first books and school lessons for the Pico use it.
 *
 * On a real board it is a file with a program in Python. It is one here as well, so that lights blink with the same
 * timers and pins as in a program of a person. Only the names and what they do come from the documentation of the
 * library (https://picozero.readthedocs.io), the program is our own.
 */
const SOURCE = String.raw`
from machine import ADC, PWM, Pin, Timer, time_pulse_us
from os import uname
from time import sleep, sleep_us, ticks_add, ticks_diff, ticks_ms
import micropython


class PWMChannelAlreadyInUse(Exception):
    pass


class EventFailedScheduleQueueFull(Exception):
    pass


# ---- one state after the other

def _rounds(steps, n):
    while steps and (n is None or n > 0):
        for step in steps:
            yield step
        if n is not None:
            n -= 1


# How far a change has come in each of its pictures, from 0 up to nearly 1.
def _ramp(seconds, fps):
    count = int(seconds * fps)
    return [i / count for i in range(count)]


# Shows the steps of a device: beside the program with a timer, or while the program waits.
class _Show:
    def __init__(self, device, steps, n):
        self.device = device
        self.steps = _rounds([s for s in steps if s[1] > 0], n)
        self.timer = None
        self.running = True

    def run(self, wait):
        if not wait:
            return self.tick()
        pause = self.step()
        while pause:
            sleep(pause)
            pause = self.step()

    # Shows the next step and gives its time. 0 says that there is none.
    def step(self):
        if self.running:
            for state, seconds in self.steps:
                self.device._put(state)
                return seconds
            self.device.off()
        return 0

    def tick(self, timer=None):
        pause = self.step()
        if pause:
            if self.timer is None:
                self.timer = Timer()
            self.timer.init(mode=Timer.ONE_SHOT, period=max(1, round(pause * 1000)), callback=self.tick)

    def stop(self):
        self.running = False
        if self.timer:
            self.timer.deinit()


# ---- what a pin gives

class OutputDevice:
    def __init__(self, active_high=True, initial_value=False):
        self._show = None
        self._active_high = bool(active_high)
        self._put(initial_value)

    def __str__(self):
        return "{} (pin {})".format(self.__class__.__name__, self.pin)

    @property
    def pin(self):
        return self._number

    @property
    def active_high(self):
        return self._active_high

    @active_high.setter
    def active_high(self, value):
        self._active_high = bool(value)

    @property
    def value(self):
        return self._get()

    @value.setter
    def value(self, value):
        self._stop()
        self._put(value)

    @property
    def is_active(self):
        return bool(self.value)

    def on(self, value=1, t=None, wait=False):
        if t is None:
            self.value = value
        else:
            self._play([(value, t)], 1, wait)

    def off(self):
        self.value = 0

    def toggle(self):
        if self.is_active:
            self.off()
        else:
            self.on()

    def blink(self, on_time=1, off_time=None, n=None, wait=False):
        self._play([(1, on_time), (0, on_time if off_time is None else off_time)], n, wait)

    def close(self):
        self.off()

    def _play(self, steps, n, wait):
        self._stop()
        self._show = _Show(self, steps, n)
        self._show.run(wait)

    def _stop(self):
        if self._show:
            self._show.stop()
            self._show = None


class DigitalOutputDevice(OutputDevice):
    def __init__(self, pin, active_high=True, initial_value=False):
        self._number = pin
        self._pin = Pin(pin, Pin.OUT)
        super().__init__(active_high, initial_value)

    def _put(self, value):
        self._pin.value(bool(value) == self._active_high)

    def _get(self):
        return int(self._pin.value() == self._active_high)


class DigitalLED(DigitalOutputDevice):
    is_lit = DigitalOutputDevice.is_active


class Buzzer(DigitalOutputDevice):
    beep = DigitalOutputDevice.blink


class PWMOutputDevice(OutputDevice):
    # Pin 0 and pin 16 share a channel, pin 1 and pin 17, and so on.
    _users = {}

    def __init__(self, pin, freq=100, duty_factor=65535, active_high=True, initial_value=False):
        self._number = pin
        self._factor = duty_factor
        self._channel = pin % 16 if isinstance(pin, int) else pin
        other = self._users.get(self._channel)
        if other:
            raise _shared(PWMChannelAlreadyInUse("PWM channel of pin {} is already in use by {}. Use a different pin".format(pin, other)), pin, other.pin)
        self._pwm = PWM(Pin(pin))
        self._pwm.freq(freq)
        self._users[self._channel] = self
        super().__init__(active_high, initial_value)

    def _put(self, value):
        if value > 1:
            _big(self.__class__.__name__, value)
        duty = int(value * self._factor)
        self._pwm.duty_u16(duty if self._active_high else self._factor - duty)

    def _get(self):
        share = self._pwm.duty_u16() / self._factor
        return share if self._active_high else 1 - share

    @property
    def freq(self):
        return self._pwm.freq()

    @freq.setter
    def freq(self, freq):
        self._pwm.freq(freq)

    def blink(self, on_time=1, off_time=None, n=None, wait=False, fade_in_time=0, fade_out_time=None, fps=25):
        if off_time is None:
            off_time = on_time
        if fade_out_time is None:
            fade_out_time = fade_in_time
        steps = [(x, 1 / fps) for x in _ramp(fade_in_time, fps)]
        steps.append((1, on_time))
        steps += [(1 - x, 1 / fps) for x in _ramp(fade_out_time, fps)]
        steps.append((0, off_time))
        self._play(steps, n, wait)

    def pulse(self, fade_in_time=1, fade_out_time=None, n=None, wait=False, fps=25):
        self.blink(0, 0, n, wait, fade_in_time, fade_out_time, fps)

    def close(self):
        self.off()
        self._pwm.deinit()
        self._users.pop(self._channel, None)


class PWMLED(PWMOutputDevice):
    brightness = PWMOutputDevice.value


def LED(pin, pwm=True, active_high=True, initial_value=False) -> PWMLED:
    if pwm:
        return PWMLED(pin, active_high=active_high, initial_value=initial_value)
    return DigitalLED(pin, active_high, initial_value)


# ---- sound

class PWMBuzzer(PWMOutputDevice):
    def __init__(self, pin, freq=440, duty_factor=1023, active_high=True, initial_value=False):
        super().__init__(pin, freq, duty_factor, active_high, initial_value)

    volume = PWMOutputDevice.value
    beep = PWMOutputDevice.blink


# A note is a name such as "c4", a number up to 128 as on an electronic piano, or a frequency.
def _hertz(note):
    if isinstance(note, str):
        name = note.lower()
        place = "c c#d d#e f f#g g#a a#b ".find("{:<2}".format(name[:-1])) if name[-1:].isdigit() else -1
        if place < 0 or place % 2:
            raise _tone(KeyError(note), note)
        note = 12 * (int(name[-1]) + 1) + place // 2
    return int(440 * 2 ** ((note - 69) / 12) + 0.5) if note <= 128 else int(note)


class Speaker(OutputDevice):
    def __init__(self, pin, initial_freq=440, initial_volume=0, duty_factor=1023, active_high=True):
        self._number = pin
        self._out = PWMBuzzer(pin, initial_freq, duty_factor, active_high)
        super().__init__(active_high, (initial_freq, initial_volume))

    def _put(self, value):
        note, volume = value
        if note:
            hertz = _hertz(note)
            if hertz != self._out.freq:
                self._out.freq = hertz
        self._out._put(volume if note else 0)

    def _get(self):
        return (self._out.freq, self._out._get())

    @property
    def freq(self):
        return self._out.freq

    @freq.setter
    def freq(self, freq):
        self.value = (freq, self.volume)

    @property
    def volume(self):
        return self._out._get()

    @volume.setter
    def volume(self, volume):
        self.value = (self.freq, volume)

    @property
    def is_active(self):
        return self.volume > 0

    def on(self, volume=1):
        self.volume = volume

    def off(self):
        self.volume = 0

    def beep(self, on_time=1, off_time=None, n=None, wait=False, fade_in_time=0, fade_out_time=None, fps=25):
        if off_time is None:
            off_time = on_time
        if fade_out_time is None:
            fade_out_time = fade_in_time
        tone = self.freq
        steps = [((tone, x), 1 / fps) for x in _ramp(fade_in_time, fps)]
        steps.append(((tone, 1), on_time))
        steps += [((tone, 1 - x), 1 / fps) for x in _ramp(fade_out_time, fps)]
        steps.append(((tone, 0), off_time))
        self._play(steps, n, wait)

    blink = beep

    def play(self, tune=440, duration=1, volume=1, n=1, wait=True):
        if not isinstance(tune, (list, tuple)):
            tune = [(tune, duration)]
        elif len(tune) == 2 and isinstance(tune[1], (int, float)):
            tune = [tune]
        steps = []
        for one in tune:
            note, seconds = one if isinstance(one, (list, tuple)) else (one, duration)
            # A short silence keeps two notes of the same height apart.
            steps.append(((note, volume), seconds * 0.9))
            steps.append(((note, 0), seconds * 0.1))
        self._play(steps, n, wait)

    def close(self):
        self.off()
        self._out.close()


# ---- a light of three colours

class RGBLED(OutputDevice):
    def __init__(self, red=None, green=None, blue=None, active_high=True, initial_value=(0, 0, 0), pwm=True):
        self._pwm = pwm
        self._last = (1, 1, 1)
        self._leds = [(PWMLED if pwm else DigitalLED)(pin, active_high=active_high) for pin in (red, green, blue)]
        super().__init__(active_high, initial_value)

    def __str__(self):
        return "RGBLED (pins {})".format(self.pins)

    def _put(self, value):
        for led, part in zip(self._leds, value):
            led._put(part)

    def _get(self):
        return tuple(led._get() for led in self._leds)

    @property
    def pins(self):
        return tuple(led.pin for led in self._leds)

    @property
    def is_active(self):
        return self.value != (0, 0, 0)

    is_lit = is_active

    @property
    def color(self):
        return tuple(round(part * 255) for part in self.value)

    @color.setter
    def color(self, value):
        if max(value) == 1:
            _dark()
        self.value = tuple(part / 255 for part in value)

    colour = color

    def _part(self, which, value):
        color = list(self.color)
        color[which] = value
        self.color = color

    @property
    def red(self):
        return self.color[0]

    @red.setter
    def red(self, value):
        self._part(0, value)

    @property
    def green(self):
        return self.color[1]

    @green.setter
    def green(self, value):
        self._part(1, value)

    @property
    def blue(self):
        return self.color[2]

    @blue.setter
    def blue(self, value):
        self._part(2, value)

    def on(self):
        self.value = (1, 1, 1)

    def off(self):
        self.value = (0, 0, 0)

    def invert(self):
        self.value = tuple(1 - part for part in self.value)

    def toggle(self):
        if self.is_active:
            self._last = self.value
            self.off()
        else:
            self.value = self._last

    def blink(self, on_times=1, fade_times=0, colors=((1, 0, 0), (0, 1, 0), (0, 0, 1)), n=None, wait=False, fps=25):
        count = len(colors)
        if not isinstance(on_times, (list, tuple)):
            on_times = (on_times,) * count
        if not isinstance(fade_times, (list, tuple)):
            fade_times = (fade_times,) * count
        if not self._pwm and any(fade_times):
            raise ValueError("fade_times must be 0 with non-PWM LEDs")
        if any(part > 1 for color in colors for part in color):
            colors = [tuple(part / 255 for part in color) for color in colors]
        steps = []
        for i in range(count):
            here = colors[i]
            there = colors[(i + 1) % count]
            steps.append((here, on_times[i]))
            for x in _ramp(fade_times[i], fps):
                steps.append((tuple(a + (b - a) * x for a, b in zip(here, there)), 1 / fps))
        self._play(steps, n, wait)

    def pulse(self, fade_times=1, colors=((0, 0, 0), (1, 0, 0), (0, 0, 0), (0, 1, 0), (0, 0, 0), (0, 0, 1)), n=None, wait=False, fps=25):
        self.blink(0, fade_times, colors, n, wait, fps)

    def cycle(self, fade_times=1, colors=((1, 0, 0), (0, 1, 0), (0, 0, 1)), n=None, wait=False, fps=25):
        self.blink(0, fade_times, colors, n, wait, fps)

    def close(self):
        self.off()
        for led in self._leds:
            led.close()


# ---- what moves

class Servo(PWMOutputDevice):
    def __init__(self, pin, initial_value=None, min_pulse_width=0.001, max_pulse_width=0.002, frame_width=0.02, duty_factor=65535):
        self._low = int(min_pulse_width / frame_width * duty_factor)
        self._span = int(max_pulse_width / frame_width * duty_factor) - self._low
        super().__init__(pin, round(1 / frame_width), duty_factor, True, initial_value)

    def _put(self, value):
        if value is None:
            self._pwm.duty_u16(0)
        else:
            if value > 1:
                _big("Servo", value)
            self._pwm.duty_u16(int(self._low + self._span * value))

    def _get(self):
        duty = self._pwm.duty_u16()
        return max(0, min(1, (duty - self._low) / self._span)) if duty else None

    @property
    def is_active(self):
        return self.value is not None

    def min(self):
        self.value = 0

    def mid(self):
        self.value = 0.5

    def max(self):
        self.value = 1

    def off(self):
        self.value = None


class Motor:
    def __init__(self, forward, backward, pwm=True):
        kind = PWMOutputDevice if pwm else DigitalOutputDevice
        self._forward = kind(forward)
        self._backward = kind(backward)

    def __str__(self):
        return "Motor (pins {})".format(self.pins)

    @property
    def pins(self):
        return (self._forward.pin, self._backward.pin)

    @property
    def value(self):
        return self._forward.value - self._backward.value

    @value.setter
    def value(self, value):
        self.on(value)

    def on(self, speed=1, t=None, wait=False):
        if speed > 0:
            self._backward.off()
            self._forward.on(speed, t, wait)
        elif speed < 0:
            self._forward.off()
            self._backward.on(-speed, t, wait)
        else:
            self.off()

    def off(self):
        self._forward.off()
        self._backward.off()

    start = on
    stop = off

    def forward(self, speed=1, t=None, wait=False):
        self.on(speed, t, wait)

    def backward(self, speed=1, t=None, wait=False):
        self.on(-speed, t, wait)

    def close(self):
        self._forward.close()
        self._backward.close()


class Robot:
    def __init__(self, left, right, pwm=True):
        self._left = Motor(left[0], left[1], pwm)
        self._right = Motor(right[0], right[1], pwm)

    @property
    def left_motor(self):
        return self._left

    @property
    def right_motor(self):
        return self._right

    @property
    def value(self):
        return (self._left.value, self._right.value)

    @value.setter
    def value(self, value):
        self._left.value, self._right.value = value

    # Both motors start at the same time, and the program waits for the second one.
    def _go(self, left, right, t, wait):
        self._left.on(left, t, False)
        self._right.on(right, t, wait)

    def forward(self, speed=1, t=None, wait=False):
        self._go(speed, speed, t, wait)

    def backward(self, speed=1, t=None, wait=False):
        self._go(-speed, -speed, t, wait)

    def left(self, speed=1, t=None, wait=False):
        self._go(-speed, speed, t, wait)

    def right(self, speed=1, t=None, wait=False):
        self._go(speed, -speed, t, wait)

    def stop(self):
        self._left.stop()
        self._right.stop()

    def close(self):
        self._left.close()
        self._right.close()


Rover = Robot


# Which of the four coils are on in each step.
_COILS = {
    "wave": (0b1000, 0b0100, 0b0010, 0b0001),
    "full": (0b1100, 0b0110, 0b0011, 0b1001),
    "half": (0b1000, 0b1100, 0b0100, 0b0110, 0b0010, 0b0011, 0b0001, 0b1001),
}


class Stepper:
    def __init__(self, pins, step_sequence="full", step_delay=0.002, steps_per_rotation=2048):
        if len(pins) != 4:
            raise ValueError("Stepper requires exactly 4 pins")
        if step_sequence not in _COILS:
            raise ValueError("step_sequence must be 'wave', 'full' or 'half'")
        self._coils = [DigitalOutputDevice(pin) for pin in pins]
        self._steps = _COILS[step_sequence]
        self._delay = step_delay
        self._turn = steps_per_rotation
        self._at = 0
        self._count = 0

    def __str__(self):
        return "Stepper (pins {})".format(self.pins)

    @property
    def pins(self):
        return tuple(coil.pin for coil in self._coils)

    @property
    def step_delay(self):
        return self._delay

    @step_delay.setter
    def step_delay(self, value):
        self._delay = value

    @property
    def step_count(self):
        return self._count

    @property
    def steps_per_rotation(self):
        return self._turn

    @property
    def angle(self):
        return (self._count % self._turn) * 360 / self._turn

    def _way(self, direction):
        if isinstance(direction, str):
            if direction.lower() in ("cw", "clockwise"):
                return 1
            if direction.lower() in ("ccw", "counter-clockwise"):
                return -1
            raise _turn(ValueError("direction must be 'cw' or 'ccw'"))
        return 1 if direction > 0 else -1

    def _one(self, way):
        self._at = (self._at + way) % len(self._steps)
        self._count += way
        for i, coil in enumerate(self._coils):
            coil.value = self._steps[self._at] >> (3 - i) & 1
        sleep(self._delay)

    def step(self, steps, direction=1):
        way = self._way(direction)
        for _ in range(abs(int(steps))):
            self._one(way)

    def step_to(self, steps, direction):
        if self._way(direction) > 0:
            steps = (steps - self._count) % self._turn if steps < self._count else steps - self._count
        self.step(max(0, steps), direction)

    def turn(self, angle, direction):
        self.step(abs(angle) / 360 * self._turn, direction)

    def rotate(self, rotations, direction):
        self.step(abs(rotations) * self._turn, direction)

    def turn_to(self, angle, direction):
        self.turn((angle - self.angle) * self._way(direction) % 360, direction)

    def run_continuous(self, seconds=None, direction=1):
        way = self._way(direction)
        end = None if seconds is None else ticks_add(ticks_ms(), int(seconds * 1000))
        while end is None or ticks_diff(end, ticks_ms()) > 0:
            self._one(way)

    def set_speed(self, rpm):
        if rpm <= 0:
            raise ValueError("RPM must be positive")
        self._delay = 60 / (rpm * self._turn)

    def reset_position(self):
        self._count = 0

    def off(self):
        for coil in self._coils:
            coil.off()

    def close(self):
        self.off()


# ---- what a pin feels

class InputDevice:
    def __init__(self, active_state=None):
        self._active_state = active_state

    def __str__(self):
        return "{} (pin {})".format(self.__class__.__name__, self.pin)

    @property
    def pin(self):
        return self._number

    @property
    def active_state(self):
        return self._active_state

    @active_state.setter
    def active_state(self, value):
        self._active_state = bool(value)

    @property
    def value(self):
        return self._get()


class DigitalInputDevice(InputDevice):
    def __init__(self, pin, pull_up=False, active_state=None, bounce_time=None):
        super().__init__(not pull_up if active_state is None else bool(active_state))
        self._number = pin
        self._pin = Pin(pin, Pin.IN, Pin.PULL_UP if pull_up else Pin.PULL_DOWN)
        self._bounce = int((bounce_time or 0) * 1000)
        self._activated = None
        self._deactivated = None
        self._state = self._pin.value()
        self._since = ticks_add(ticks_ms(), -self._bounce)
        self._pin.irq(self._change, Pin.IRQ_RISING | Pin.IRQ_FALLING)

    def _get(self):
        return self._pin.value() == self._active_state

    def _change(self, pin):
        state = pin.value()
        if state == self._state:
            return
        self._state = state
        now = ticks_ms()
        # The contacts of a button bounce: they open and close a few times.
        if ticks_diff(now, self._since) < self._bounce:
            return
        self._since = now
        call = self._activated if state == self._active_state else self._deactivated
        if call is not None:
            micropython.schedule(self._tell, call)

    def _tell(self, call):
        call()

    @property
    def is_active(self):
        return self.value

    @property
    def is_inactive(self):
        return not self.value

    @property
    def when_activated(self):
        return self._activated

    @when_activated.setter
    def when_activated(self, call):
        self._activated = call

    @property
    def when_deactivated(self):
        return self._deactivated

    @when_deactivated.setter
    def when_deactivated(self, call):
        self._deactivated = call

    def close(self):
        self._pin.irq(None)


class Switch(DigitalInputDevice):
    def __init__(self, pin, pull_up=True, bounce_time=0.02):
        super().__init__(pin, pull_up, None, bounce_time)

    is_closed = DigitalInputDevice.is_active
    is_open = DigitalInputDevice.is_inactive
    when_closed = DigitalInputDevice.when_activated
    when_opened = DigitalInputDevice.when_deactivated


class Button(Switch):
    is_pressed = Switch.is_active
    is_released = Switch.is_inactive
    when_pressed = Switch.when_activated
    when_released = Switch.when_deactivated


class TouchSensor(Button):
    def __init__(self, pin, pull_up=False, bounce_time=0.02):
        super().__init__(pin, pull_up, bounce_time)

    is_touched = Button.is_active
    is_not_touched = Button.is_inactive
    when_touch_starts = Button.when_activated
    when_touch_ends = Button.when_deactivated


class MotionSensor(DigitalInputDevice):
    def __init__(self, pin, pull_up=False, bounce_time=1.0):
        super().__init__(pin, pull_up, None, bounce_time)

    motion_detected = DigitalInputDevice.is_active
    motion_not_detected = DigitalInputDevice.is_inactive
    when_motion = DigitalInputDevice.when_activated
    when_no_motion = DigitalInputDevice.when_deactivated


class AnalogInputDevice(InputDevice):
    def __init__(self, pin, active_state=True, threshold=0.5):
        super().__init__(bool(active_state))
        self._number = pin
        self._adc = ADC(pin)
        self._threshold = threshold

    def _get(self):
        share = self._adc.read_u16() / 65535
        return share if self._active_state else 1 - share

    @property
    def threshold(self):
        return self._threshold

    @threshold.setter
    def threshold(self, value):
        self._threshold = value

    @property
    def is_active(self):
        return self.value > self._threshold

    @property
    def voltage(self):
        return self.value * 3.3

    def close(self):
        pass


class Potentiometer(AnalogInputDevice):
    pass


Pot = Potentiometer


class TemperatureSensor(AnalogInputDevice):
    def __init__(self, pin, active_state=True, threshold=0.5, conversion=None):
        super().__init__(pin, active_state, threshold)
        self._conversion = conversion

    @property
    def conversion(self):
        return self._conversion

    @conversion.setter
    def conversion(self, value):
        self._conversion = value

    @property
    def temp(self):
        return None if self._conversion is None else self._conversion(self.voltage)


TempSensor = TemperatureSensor
Thermistor = TemperatureSensor


class DistanceSensor:
    def __init__(self, echo, trigger, max_distance=1.0):
        self._numbers = (echo, trigger)
        self._echo = Pin(echo, Pin.IN, Pin.PULL_DOWN)
        self._trigger = Pin(trigger, Pin.OUT, value=0)
        self._max = max_distance

    def __str__(self):
        return "DistanceSensor (pins {})".format(self.pins)

    @property
    def pins(self):
        return self._numbers

    @property
    def max_distance(self):
        return self._max

    # In metres. Sound flies 343 metres in a second, and here it flies there and back.
    @property
    def distance(self):
        self._trigger.on()
        sleep_us(10)
        self._trigger.off()
        micros = time_pulse_us(self._echo, 1, 100000)
        return None if micros < 0 else min(micros * 0.000343 / 2, self._max)

    @property
    def value(self):
        distance = self.distance
        return None if distance is None else distance / self._max


# ---- the board itself

def pico_temp_conversion(voltage):
    return 27 - (voltage - 0.706) / 0.001721


pico_led = DigitalLED("LED" if " W " in uname().machine else 25)
pico_temp_sensor = TemperatureSensor(4, conversion=pico_temp_conversion)


def pinout(output=True):
    left = "GP0 GP1 GND GP2 GP3 GP4 GP5 GND GP6 GP7 GP8 GP9 GND GP10 GP11 GP12 GP13 GND GP14 GP15".split()
    right = "VBUS VSYS GND 3V3_EN 3V3 ADC_VREF GP28/A2 AGND GP27/A1 GP26/A0 RUN GP22 GND GP21 GP20 GP19 GP18 GND GP17 GP16".split()
    lines = ["          +--USB--+"]
    for i in range(20):
        lines.append("{:>5} {:>3} |o     o| {:<3} {}".format(left[i], i + 1, 40 - i, right[i]))
    lines.append("          +-------+")
    text = "\n".join(lines)
    if output:
        print(text)
    return text
`;

/** Gives an exception an explanation in simple words. */
const hint = (exc: Value, tr: string, en: string): Value => {
  if (exc instanceof Exc) exc.hint = { tr, en };
  return exc;
};

script(
  'picozero',
  SOURCE,
  ['rp2040'],
  {
    '_big(kind, value)': (m: Runner, kind: Value, value: Value) => {
      const [k, n] = [str(kind), str(value)];
      if (k === 'Servo') m.world.note('picozero servo', `Servo için value 0 ile 1 arasında bir sayıdır, açı değildir: 0 en başa, 0.5 ortaya, 1 en sona döndürür. ${n} çok büyük.`, `The value of a Servo is a number from 0 to 1 and not an angle: 0 turns to the start, 0.5 to the middle, 1 to the end. ${n} is too big.`);
      else if (k === 'PWMBuzzer') m.world.note('picozero volume', `Ses düzeyi 0 ile 1 arasında bir sayıdır: 1 en yüksek, 0.5 yarısı. ${n} çok büyük.`, `The volume is a number from 0 to 1: 1 is loudest, 0.5 is half. ${n} is too big.`);
      else if (k === 'PWMLED') m.world.note('picozero light', `Parlaklık 0 ile 1 arasında bir sayıdır: 1 en parlak, 0.5 yarısı. ${n} çok büyük.`, `The brightness is a number from 0 to 1: 1 is brightest, 0.5 is half. ${n} is too big.`);
      else m.world.note('picozero speed', `Hız 0 ile 1 arasında bir sayıdır: 1 en hızlı, 0.5 yarısı. ${n} çok büyük.`, `The speed is a number from 0 to 1: 1 is fastest, 0.5 is half. ${n} is too big.`);
      return null;
    },
    '_dark()': (m: Runner) => {
      m.world.note('picozero color', 'color içindeki sayılar 0 ile 255 arasındadır, 1 neredeyse sönük demektir. 0 ile 1 arasında sayılarla yazmak için value kullanılır: rgb.value = (1, 1, 0)', 'The numbers in color go from 0 to 255, so 1 is nearly dark. For numbers from 0 to 1 there is value: rgb.value = (1, 1, 0)');
      return null;
    },
    '_shared(exc, pin, other)': (_m: Runner, exc: Value, pin: Value, other: Value) =>
      pin === other
        ? hint(exc, `${str(pin)} numaralı pin zaten kullanılıyor. Bir pin için yalnız bir nesne yapılır.`, `Pin ${str(pin)} is in use already. Make only one object for a pin.`)
        : hint(exc, `${str(pin)} ve ${str(other)} numaralı pinler aynı PWM kanalını paylaşır, ikisi ayrı ayrı ayarlanamaz. Birini başka bir pine tak.`, `Pins ${str(pin)} and ${str(other)} share one PWM channel, so they cannot be set apart from each other. Move one of them to another pin.`),
    '_tone(exc, note)': (_m: Runner, exc: Value, note: Value) => hint(exc, `${str(note)} adında bir nota yok. Notalar şöyle yazılır: "c4" (do), "d4" (re), "c#4" (do diyez).`, `There is no note called ${str(note)}. Notes are written like this: "c4", "d4", "c#4".`),
    '_turn(exc)': (_m: Runner, exc: Value) => hint(exc, `Yön iki sözden biridir: "cw" saat yönünde, "ccw" saat yönünün tersine.`, `The direction is one of two words: "cw" is clockwise, "ccw" is counter-clockwise.`),
  },
);
