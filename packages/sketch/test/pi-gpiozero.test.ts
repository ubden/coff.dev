import { expect, test } from 'vitest';
import { isPulse } from '@coff/project';
import { BUTTON, fails, PI4, prints, Trial, ZERO } from './pi.ts';

/** gpiozero on real boards. */

const LED = { r: 'generic/resistor', led: 'generic/led-5mm' };
const LED_WIRES = ['u:GPIO17 r:1', 'r:2 led:A', 'led:K u:GND1'];
const KEY = { k: BUTTON };
const KEY_WIRES = ['u:GPIO2 k:1', 'k:3 u:GND2'];
const lit = (source: string, more: Record<string, string> = {}, wires: string[] = []) => new Trial({ u: ZERO, ...LED, ...more }, [...LED_WIRES, ...wires], source);

test('an LED goes on and off, and out when the program ends', () => {
  const t = lit('from gpiozero import LED\nfrom time import sleep\nled = LED(17)\nled.on()\nsleep(0.3)\nled.off()\nsleep(0.3)\nled.on()\nsleep(0.2)\n').run(0.3);
  expect(t.glow('led')).toBeGreaterThan(5);
  expect(t.run(0.2).glow('led')).toBeLessThan(0.1);
  expect(t.run(0.6).glow('led')).toBeLessThan(0.1);
  // The other way round for a light that hangs on plus.
  const low = lit('from gpiozero import LED\nfrom signal import pause\nled = LED(17, active_high=False)\npause()').run(0.3);
  expect(low.glow('led')).toBeGreaterThan(5);
});

test('blink goes on beside the program with the times that were asked for', () => {
  const t = lit('from gpiozero import LED\nfrom time import sleep\nled = LED(17)\nled.blink(on_time=0.2, off_time=0.3)\nfor i in range(12):\n    print(int(led.is_lit), end="")\n    sleep(0.1)\nled.on()\nsleep(0.5)\nprint(led.is_lit)').run(2);
  expect(t.lines).toEqual(['110001100011True']);
});

test('PWMLED takes numbers from 0 to 1 and pulses', () => {
  const t = lit('from gpiozero import PWMLED\nfrom signal import pause\nled = PWMLED(17)\nled.value = 0.25\npause()').run(0.3);
  expect(t.hand('GPIO17')).toMatchObject({ duty: 0.25, hertz: 100 });
  const bright = t.glow('led');
  expect(bright).toBeGreaterThan(1);
  const p = lit('from gpiozero import PWMLED\nfrom signal import pause\nled = PWMLED(17)\nled.pulse(fade_in_time=1, fade_out_time=1)\npause()').run(0.6);
  const hand = p.hand('GPIO17');
  expect(isPulse(hand) && hand.duty).toBeCloseTo(0.48, 1);
  expect(fails('from gpiozero import PWMLED\nled = PWMLED(17)\nled.value = 128')).toMatchObject({ says: 'gpiozero.exc.OutputDeviceBadValue: PWM value must be between 0 and 1', line: 3, en: expect.stringContaining('from 0 to 1') });
});

test('a button calls functions, with and without the button as a value', () => {
  const t = new Trial({ u: PI4, ...KEY }, KEY_WIRES, 'from gpiozero import Button\nfrom signal import pause\nb = Button(2)\ndef down():\n    print("down", b.is_pressed)\ndef up(which):\n    print("up", which.pin)\nb.when_pressed = down\nb.when_released = up\npause()').run(0.3);
  t.press('k').run(0.1).press('k', false).run(0.1);
  expect(t.lines).toEqual(['down True', 'up GPIO2']);
});

test('led.on and a button: the first program in every book', () => {
  const t = lit('from gpiozero import LED, Button\nfrom signal import pause\nled = LED(17)\nbutton = Button(2)\nbutton.when_pressed = led.on\nbutton.when_released = led.off\npause()', KEY, KEY_WIRES).run(0.3);
  expect(t.glow('led')).toBeLessThan(0.1);
  expect(t.press('k').run(0.05).glow('led')).toBeGreaterThan(5);
  expect(t.press('k', false).run(0.05).glow('led')).toBeLessThan(0.1);
});

test('hold comes after a second, and again with hold_repeat', () => {
  const t = new Trial({ u: PI4, ...KEY }, KEY_WIRES, 'from gpiozero import Button\nfrom signal import pause\nb = Button(2, hold_time=0.5, hold_repeat=True)\nb.when_held = lambda: print("held", b.is_held)\npause()').run(0.3);
  t.press('k').run(0.4);
  expect(t.lines).toEqual([]);
  expect(t.run(0.2).lines).toEqual(['held True']);
  expect(t.run(0.5).lines).toHaveLength(2);
  expect(t.press('k', false).run(1).lines).toHaveLength(2);
});

test('wait_for_press waits, with a limit if one is given', () => {
  const t = new Trial({ u: PI4, ...KEY }, KEY_WIRES, 'from gpiozero import Button\nb = Button(2)\nprint(b.wait_for_press(timeout=0.2))\nb.wait_for_press()\nprint("pressed")\nb.wait_for_release()\nprint("free")').run(0.5);
  expect(t.lines).toEqual(['False']);
  expect(t.press('k').run(0.1).lines.at(-1)).toBe('pressed');
  expect(t.press('k', false).run(0.1).lines.at(-1)).toBe('free');
});

test('source follows the values of another device, also through a tool', () => {
  const t = lit('from gpiozero import PWMLED, Button\nfrom gpiozero.tools import negated, scaled\nfrom signal import pause\nled = PWMLED(17)\nb = Button(2)\nled.source = scaled(negated(b.values), 0.2, 0.8)\npause()', KEY, KEY_WIRES).run(0.3);
  expect(t.hand('GPIO17')).toMatchObject({ duty: 0.8 });
  const d = t.press('k').run(0.1).hand('GPIO17');
  expect(isPulse(d) && d.duty).toBeCloseTo(0.2, 6);
});

test('several lights as one', () => {
  expect(prints(`from gpiozero import LEDBoard, LEDBarGraph, TrafficLights
from time import sleep
leds = LEDBoard(5, 6, 13, pwm=True)
leds.value = (0.2, 0, 1)
print(leds.value)
leds.off()
leds[1].on()
print(leds.value, leds.is_active, len(leds))
leds.blink(0.1, 0.1)
sleep(0.05)
leds[0].off()
sleep(0.2)
print(leds.value)
leds.close()
bar = LEDBarGraph(5, 6, 13, 19)
bar.value = 1/2
print(bar.lit_count, bar.value, [led.value for led in bar])
bar.value = -1/4
print([led.value for led in bar], bar.lit_count)
lights = TrafficLights(16, 20, 21)
lights.amber.on()
print(lights.value, lights.yellow is lights.amber)
board = LEDBoard(a=22, b=LEDBoard(23, 24))
board.b.on()
print(board.a.value, board.b.value, board)`)).toEqual([
    'LEDBoardValue(device_0=0.2, device_1=0.0, device_2=1.0)', 'LEDBoardValue(device_0=0.0, device_1=1.0, device_2=0.0) True 3', 'LEDBoardValue(device_0=0.0, device_1=1.0, device_2=1.0)',
    '2 0.5 [1, 1, 0, 0]', '[0, 0, 0, 1] -1', 'TrafficLightsValue(red=0, amber=1, green=0) True', '0 LEDBoardValue(device_0=1, device_1=1) <gpiozero.LEDBoard object containing 2 devices: a, b>']);
});

test('a light with three colours', () => {
  const t = new Trial({ u: PI4, r1: 'generic/resistor', r2: 'generic/resistor', r3: 'generic/resistor', c: 'generic/led-rgb-5mm' }, [], 'from gpiozero import RGBLED\nfrom colorzero import Color\nfrom signal import pause\nled = RGBLED(red=17, green=27, blue=22)\nled.color = Color("orange")\nprint(led.value, led.color.html)\nled.red = 0\nprint(led.value[0], led.is_lit)\npause()').run(0.3);
  expect(t.lines).toEqual(['(1.0, 0.6470588235294118, 0.0) #ffa500', '0 True'.replace('0 ', '0.0 ')]);
  expect(t.hand('GPIO27')).toMatchObject({ duty: 165 / 255 });
});

test('a buzzer plays notes', () => {
  const t = new Trial({ u: PI4 }, [], 'from gpiozero import TonalBuzzer\nfrom gpiozero.tones import Tone\nfrom signal import pause\nb = TonalBuzzer(21)\nprint(b.min_tone, b.max_tone, Tone("C4").frequency, repr(Tone(midi=69)))\nb.play(Tone("C4"))\npause()').run(0.3);
  expect(t.lines).toEqual(["A3 A5 261.6255653005986 <Tone note='A4' midi=69 frequency=440.00Hz>"]);
  const hand = t.hand('GPIO21');
  expect(isPulse(hand) && [hand.duty, Math.round(hand.hertz)]).toEqual([0.5, 262]);
  expect(fails('from gpiozero import TonalBuzzer\nb = TonalBuzzer(21)\nb.play("C7")').says).toBe("ValueError: tone is out of the device's range");
});

test('a servo gets pulses of the right width, and says once that they shake', () => {
  const t = new Trial({ u: PI4, s: 'towerpro/sg90' }, ['u:5V_1 s:VCC', 'u:GND1 s:GND', 'u:GPIO25 s:Signal'], 'from gpiozero import AngularServo\nfrom signal import pause\ns = AngularServo(25, min_angle=0, max_angle=180, min_pulse_width=0.0005, max_pulse_width=0.0024)\ns.angle = 45\nprint(s.angle, round(s.pulse_width * 1e6))\npause()').run(0.8);
  expect(t.lines.at(-1)).toBe('45.0 975');
  expect(t.text).toContain('PWMSoftwareFallback: To reduce servo jitter');
  expect(t.rig.bench.turn('s')!.turn).toBeCloseTo(45, -1);
  expect(fails('from gpiozero import AngularServo\ns = AngularServo(25)\ns.angle = 120').says).toBe('gpiozero.exc.OutputDeviceBadValue: AngularServo angle must be between -90 and 90, or None');
});

test('motors through a driver, and a robot of two of them', () => {
  const t = new Trial({ u: PI4, d: 'generic/l298n-module', b: 'generic/battery-aa-4', m: 'generic/dc-motor-130' }, ['b:+ d:12V', 'b:- d:GND', 'u:GND1 d:GND', 'u:GPIO4 d:IN1', 'u:GPIO14 d:IN2', 'd:OUT1 m:M1', 'd:OUT2 m:M2'], 'from gpiozero import Motor, Robot\nfrom time import sleep\nm = Motor(forward=4, backward=14)\nm.forward()\nsleep(0.3)\nm.reverse()\nsleep(0.3)\nm.stop()\nprint(m.value)\nr = Robot(left=(5, 6), right=(13, 19))\nr.left(0.5)\nprint(r.value)\nr.forward(1, curve_right=0.25)\nprint(r.value)\nr.stop()\nprint(r.is_active)').run(0.2);
  expect([t.hand('GPIO4'), t.hand('GPIO14')]).toEqual(['high', 'low']);
  const forward = t.rig.bench.look().volts('m', 'M1')! - t.rig.bench.look().volts('m', 'M2')!;
  expect(forward).toBeGreaterThan(1);
  // It runs forward for a moment longer than the driver gives it the other way.
  t.run(0.4);
  expect(t.rig.bench.look().volts('m', 'M1')! - t.rig.bench.look().volts('m', 'M2')!).toBeLessThan(-1);
  expect(t.run(0.5).lines).toEqual(['0.0', 'RobotValue(left_motor=-0.5, right_motor=0.5)', 'RobotValue(left_motor=1.0, right_motor=0.75)', 'False']);
});

test('the distance sensor measures through two resistors that lower its 5 V', () => {
  const t = new Trial({ u: PI4, s: 'generic/hc-sr04', a: ['generic/resistor', { ohms: 1000 }], b: ['generic/resistor', { ohms: 2000 }] }, ['u:5V_1 s:VCC', 'u:GND1 s:GND', 'u:GPIO23 s:Trig', 's:Echo a:1', 'a:2 b:1', 'b:2 u:GND2', 'a:2 u:GPIO24'], 'from gpiozero import DistanceSensor\nfrom time import sleep\ns = DistanceSensor(echo=24, trigger=23, max_distance=2, threshold_distance=0.5)\ns.when_in_range = lambda: print("near")\ns.when_out_of_range = lambda: print("far")\nprint(s.max_distance, round(s.threshold_distance, 2))\nwhile True:\n    print(round(s.distance, 2))\n    sleep(1)').sense('s', { centimetres: 80 }).run(1);
  expect(t.lines).toEqual(['2 0.5', '0.8']);
  t.sense('s', { centimetres: 20 }).run(1.4);
  expect(t.lines.slice(2)).toContain('near');
  expect(t.lines.at(-1)).toBe('0.2');
});

test('sensors with a pin that is on or off', () => {
  const t = new Trial({ u: PI4, p: 'generic/hc-sr501', l: 'generic/tcrt5000-module' }, ['u:5V_1 p:VCC', 'u:GND1 p:GND', 'p:OUT u:GPIO4', 'u:3V3_1 l:VCC', 'u:GND2 l:GND', 'l:DO u:GPIO27'], 'from gpiozero import MotionSensor, LineSensor\nfrom signal import pause\npir = MotionSensor(4)\nline = LineSensor(27)\npir.when_motion = lambda: print("motion")\nline.when_line = lambda: print("line")\nline.when_no_line = lambda: print("no line")\nprint(pir.motion_detected, line.value)\npause()').sense('l', { white: 0 }).run(1);
  const first = t.lines.length;
  t.sense('l', { white: 100 }).sense('p', { motion: 1 }).run(1);
  expect(t.lines.slice(first)).toContain('motion');
  expect(t.lines.slice(first).some((l) => l === 'line' || l === 'no line')).toBe(true);
});

test('an MCP3008 measures volts, and several channels share it', () => {
  const t = new Trial({ u: PI4, c: 'microchip/mcp3008', p: 'generic/potentiometer' }, ['u:3V3_1 c:VDD', 'u:3V3_1 c:VREF', 'u:GND1 c:AGND', 'u:GND1 c:DGND', 'u:GPIO11 c:SCLK', 'u:GPIO9 c:DOUT', 'u:GPIO10 c:DIN', 'u:GPIO8 c:CS', 'u:3V3_2 p:3', 'u:GND2 p:1', 'p:2 c:CH0', 'u:3V3_2 c:CH1'], 'from gpiozero import MCP3008\nfrom time import sleep\npot = MCP3008(channel=0)\nfull = MCP3008(channel=1)\nwhile True:\n    print(round(pot.value, 2), pot.raw_value, round(pot.voltage, 2), full.raw_value)\n    sleep(0.5)').hold('p', { turned: 0.25 }).run(0.3);
  const [value, raw, volts, full] = t.lines[0]!.split(' ').map(Number);
  expect(value).toBeCloseTo(0.25, 1);
  expect(raw).toBeCloseTo(value! * 1023, -1);
  expect(volts).toBeCloseTo(value! * 3.3, 1);
  expect(full).toBeGreaterThan(1020);
  expect(fails('from gpiozero import MCP3008\nMCP3008(channel=8)').says).toBe('gpiozero.exc.SPIBadChannel: channel must be between 0 and 7');
});

test('light on a resistor and a capacitor, without a chip that measures volts', () => {
  const read = (turned: number) => {
    const t = new Trial({ u: PI4, l: 'generic/ldr-5mm', c: ['generic/capacitor-electrolytic', { microfarads: 1 }] }, ['u:3V3_1 l:1', 'l:2 u:GPIO18', 'u:GPIO18 c:+', 'c:- u:GND1'], 'from gpiozero import LightSensor\ns = LightSensor(18)\nprint(s.value)').hold('l', { turned }).run(2);
    return Number(t.lines[0]);
  };
  expect(read(1)).toBeGreaterThan(0.7);
  expect(read(0)).toBeLessThan(0.1);
});

test('counts the steps of a rotary encoder', () => {
  const t = new Trial({ u: PI4, k: 'generic/rotary-encoder-ky-040' }, ['u:3V3_1 k:VCC', 'u:GND1 k:GND', 'u:GPIO21 k:CLK', 'u:GPIO20 k:DT'], 'from gpiozero import RotaryEncoder\nfrom signal import pause\nr = RotaryEncoder(21, 20, max_steps=4)\nr.when_rotated = lambda: print(r.steps, r.value)\npause()').run(0.3);
  for (const n of [1, 2, 1, 0, -1]) t.sense('k', { notches: n }).run(0.2);
  expect(t.lines).toEqual(['1 0.25', '2 0.5', '1 0.25', '0 0.0', '-1 -0.25']);
});

test('RotaryEncoder counts on while a function of the program is slow', () => {
  const t = new Trial({ u: PI4, k: 'generic/rotary-encoder-ky-040' }, ['u:3V3_1 k:VCC', 'u:GND1 k:GND', 'u:GPIO21 k:CLK', 'u:GPIO20 k:DT'], `from gpiozero import RotaryEncoder
from time import sleep
e = RotaryEncoder(21, 20)
e.when_rotated = lambda: sleep(0.15)
sleep(1.5)
print(e.steps)`);
  t.run(0.3);
  for (let n = 1; n <= 5; n++) t.sense('k', { notches: n }).run(0.1);
  expect(t.run(2).lines).toEqual(['5']);
});

test('says what Python says, and what to do', () => {
  expect(fails('from gpiozero import LED\na = LED(17)\nb = LED(17)')).toMatchObject({ says: 'gpiozero.exc.GPIOPinInUse: pin GPIO17 is already in use by <gpiozero.LED object on pin GPIO17, active_high=True, is_active=False>', line: 3, en: expect.stringContaining('second object') });
  expect(fails('from gpiozero import LED\nLED(40)').says).toBe('gpiozero.exc.PinInvalidPin: 40 is not a valid pin name');
  expect(fails('from gpiozero import LED\nLED()').says).toBe('gpiozero.exc.GPIOPinMissing: No pin given');
  expect(fails('from gpiozero import Button\nb = Button(17)\nb.when_presed = print')).toMatchObject({ says: "AttributeError: 'Button' object has no attribute 'when_presed'. Did you mean: 'when_pressed'?", en: expect.stringContaining('when_pressed') });
  expect(fails('from gpiozero import Button\nb = Button(17)\ndef f():\n    pass\nb.when_pressed = f()').notes).toContain('gpiozero none');
  expect(fails('from gpiozero import DigitalInputDevice\nDigitalInputDevice(2)').says).toBe('gpiozero.exc.PinFixedPull: GPIO2 has a physical pull-up resistor');
  expect(fails('from gpiozero import pause').en).toContain('from signal import pause');
});

test('names of pins, and closing them', () => {
  expect(prints('from gpiozero import LED, Device\nfrom gpiozero.pins.pigpio import PiGPIOFactory\nfor name in ("GPIO17", "BCM17", "BOARD11", "J8:11", "WPI0", 17):\n    with LED(name) as led:\n        print(led.pin, end=" ")\nprint(led, led.closed)\nclass Lamp(LED):\n    def __init__(self, pin):\n        super().__init__(pin)\n        self.count = 0\n    def on(self):\n        self.count += 1\n        super().on()\nlamp = Lamp(17)\nlamp.on()\nprint(lamp.count, lamp.value, isinstance(lamp, Device))')).toEqual(['GPIO17 GPIO17 GPIO17 GPIO17 GPIO17 GPIO17 <gpiozero.LED object closed> True', '1 1 True']);
});

test('a mistake in when_pressed ends the listening, as it does on the board', () => {
  const t = new Trial({ u: PI4, ...KEY }, KEY_WIRES, 'from gpiozero import Button\nfrom signal import pause\nb = Button(2)\ndef down():\n    print("down")\n    print(missing)\nb.when_pressed = down\npause()').run(0.3);
  t.press('k').run(0.1).press('k', false).run(0.1).press('k').run(0.1);
  expect(t.lines.filter((l) => l === 'down')).toHaveLength(1);
  expect(t.text).toContain("NameError: name 'missing' is not defined");
  expect(t.notes).toContain('mishap 6');
});

test('without pause() the program is over at once, and hears why', () => {
  expect(fails('from gpiozero import Button\nb = Button(2)\nb.when_pressed = print').notes).toContain('ended');
  expect(fails('from gpiozero import LED\nled = LED(17)\nled.blink()').notes).toContain('ended');
  expect(fails('from gpiozero import LED\nled = LED(17)\nled.on()').notes).not.toContain('ended');
});

test('the temperature of the processor and the time of day', () => {
  expect(prints('from gpiozero import CPUTemperature, TimeOfDay\nfrom datetime import time\nc = CPUTemperature()\nprint(c.temperature, c.value, c.is_active)\nprint(TimeOfDay(time(0), time(23, 59, 59), utc=False).is_active)')).toEqual(['45.0 0.45 False', 'True']);
});

test('a device that nobody holds any more lets its pin go', () => {
  // The light goes out when the function is over, because `led` is gone then.
  const t = lit('from gpiozero import LED\nfrom time import sleep\ndef show():\n    led = LED(17)\n    led.on()\n    sleep(0.3)\nshow()\nsleep(9)').run(0.2);
  expect(t.glow('led')).toBeGreaterThan(1);
  expect(t.run(0.3).glow('led')).toBeLessThan(0.01);
  // The same name for another light.
  const other = lit('from gpiozero import LED\nfrom time import sleep\nled = LED(17)\nled.on()\nsleep(0.1)\nled = LED(27)\nprint(led)\nled = LED(17)\nprint(led.value)\nsleep(9)').run(0.3);
  expect(other.lines).toEqual(['<gpiozero.LED object on pin GPIO27, active_high=True, is_active=False>', '0']);
  expect(other.glow('led')).toBeLessThan(0.01);
  // Every press makes a new LED for the same pin.
  const key = lit('from gpiozero import LED, Button\nfrom signal import pause\ndef pressed():\n    led = LED(17)\n    led.on()\n    print("on")\nb = Button(2)\nb.when_pressed = pressed\npause()', KEY, KEY_WIRES).run(0.3);
  for (let i = 0; i < 3; i++) key.press('k').run(0.2).press('k', false).run(0.2);
  expect(key.lines).toEqual(['on', 'on', 'on']);
  // A list, a class or a thread holds it.
  expect(prints('from gpiozero import LED\nfrom threading import Thread\nfrom time import sleep\nleds = [LED(n) for n in (17, 27)]\nclass Lamp:\n    def __init__(self):\n        self.led = LED(22)\nlamp = Lamp()\nt = Thread(target=lambda d: (sleep(0.1), print(d.closed)), args=(LED(5),))\nt.start()\nt.join()\nprint([d.closed for d in leds], lamp.led.closed)')).toEqual(['False', '[False, False] False']);
});

test('how long a button is down', () => {
  const t = new Trial({ u: PI4, ...KEY }, KEY_WIRES, 'from gpiozero import Button\nfrom signal import pause\nb = Button(2, hold_time=0.5, hold_repeat=True, bounce_time=0.05)\nb.when_held = lambda: print("held", round(b.held_time, 1), round(b.active_time, 1))\nb.when_released = lambda: print("up", round(b.inactive_time, 1), b.held_time)\npause()').run(0.3);
  t.press('k').run(1.3).press('k', false).run(0.2);
  expect(t.lines).toEqual(['held 0.0 0.5', 'held 0.5 1.0', 'up 0.0 None']);
  // One that is down when the program starts is pressed but calls nothing.
  const down = new Trial({ u: PI4, ...KEY }, KEY_WIRES, 'from gpiozero import Button\nfrom time import sleep\nsleep(0.2)\nb = Button(2, hold_time=0.3)\nb.when_held = lambda: print("held")\nprint(b.is_pressed)\nsleep(1)\nprint(b.is_held)').press('k').run(2);
  expect(down.lines).toEqual(['True', 'False']);
});

test('a servo in words, and a warning that somebody does not want to see', () => {
  const t = new Trial({ u: PI4 }, [], 'import warnings\nwarnings.simplefilter("ignore")\nfrom gpiozero import Servo, TonalBuzzer\nfrom gpiozero.tones import Tone\ns = Servo(17)\nprint(s, len(s), s.value)\nb = TonalBuzzer(18)\nb.play("A4")\nprint(b.tone.frequency)').run(0.3);
  expect(t.lines[0]).toMatch(/^<gpiozero\.Servo object containing 1 devices: pwm_device> 1 /);
  expect(t.lines).toHaveLength(2);
  expect(t.lines[1]).toBe('440.0');
});
