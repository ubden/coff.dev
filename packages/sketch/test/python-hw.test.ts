import { Bench, type Hands } from '@coff/project';
import type { Item } from '@coff/catalog';
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/rig.ts';

/** MicroPython programs as tutorials write them, on real boards with real parts. */

const PICO = 'raspberry-pi/pico';
const PICO_W = 'raspberry-pi/pico-w';
const ESP32 = 'espressif/esp32-devkitc-v4';
const D1 = 'wemos/d1-mini';

class Trial {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  /** `parts`: uid → id, the board is `u`. `more`: programs of further boards. */
  constructor(parts: Record<string, string>, wires: string[], source: string, more: Record<string, string> = {}) {
    const { project, items } = desk(parts, wires);
    const programs = new Map();
    for (const [uid, s] of Object.entries({ u: source, ...more })) {
      const b = build(s, items.get(parts[uid]!)!, 'python');
      if (b.problem) throw new Error(`${b.problem.line}: ${b.problem.text.en}`);
      programs.set(uid, b.program);
    }
    this.rig = new Rig(new Bench(project, items), programs);
  }
  run(seconds: number): this {
    for (let t = 0; t < seconds - 1e-9 && !this.board.problem; t += 0.1) this.rig.run(Math.min(0.1, seconds - t));
    return this;
  }
  hold(uid: string, hands: Hands): this {
    this.hands = new Map(this.hands).set(uid, { ...this.hands.get(uid), ...hands });
    this.rig.bench.setHands(this.hands);
    return this;
  }
  sense(uid: string, values: Record<string, number>): this {
    return this.hold(uid, { sense: { ...this.hands.get(uid)?.sense, ...values } });
  }
  get board() {
    return this.rig.controllers[0]!;
  }
  /** What the program printed. */
  get lines(): string[] {
    return this.text.split('\n').filter((l) => l && l !== '>>> ');
  }
  get text(): string {
    return this.board.text.replace(/\r/g, '');
  }
  get notes(): string[] {
    return [...this.board.notes.keys()];
  }
  hand(pin: string) {
    return this.board.hands.get(pin);
  }
  light(uid: string, name = '') {
    return this.rig.wiring.device(uid)?.light(name);
  }
  /** Bright points of a display as rows of signs, cut to a part of it. */
  dots(uid: string, x = 0, y = 0, width = Infinity, height = Infinity): string[] {
    const p = this.rig.wiring.picture(uid)!;
    return Array.from({ length: Math.min(height, p.height - y) }, (_, r) =>
      Array.from({ length: Math.min(width, p.width - x) }, (_, c) => {
        const i = ((y + r) * p.width + x + c) * 4;
        return p.pixels[i + 3]! > 40 && p.pixels[i]! + p.pixels[i + 1]! + p.pixels[i + 2]! > 200 ? '#' : '.';
      }).join(''),
    );
  }
}
/** Runs a program that ends and gives what it printed. */
const prints = (board: string, source: string, parts: Record<string, string> = {}, wires: string[] = [], seconds = 1): string[] => {
  const t = new Trial({ u: board, ...parts }, wires, source).run(seconds);
  if (t.board.problem) throw new Error(`${t.board.problem.line}: ${t.board.problem.text.en}\n${t.text}`);
  return t.lines;
};
/** The last line of what MicroPython says about a mistake, and the sentence for the person. */
const fails = (board: string, source: string, parts: Record<string, string> = {}, wires: string[] = [], seconds = 1) => {
  const t = new Trial({ u: board, ...parts }, wires, source).run(seconds);
  return { says: t.lines.at(-1), line: t.board.problem?.line, en: t.board.problem?.text.en, tr: t.board.problem?.text.tr, notes: t.notes };
};
const power = (uid: string, plus = 'VCC') => [`u:3V3 ${uid}:${plus}`, `u:GND1 ${uid}:GND`];

describe('machine.Pin', () => {
  it('blinks a light on every board', () => {
    const blink = (pin: string) => `from machine import Pin\nfrom time import sleep\nled = Pin(${pin}, Pin.OUT)\nwhile True:\n    led.toggle() if hasattr(led, "toggle") else led.value(not led.value())\n    sleep(0.5)\n`;
    for (const [board, pin, id] of [[PICO, '25', 'GP25'], [PICO_W, '"LED"', 'WL_GPIO0'], [ESP32, '2', 'GPIO2'], [D1, '2', 'D4']] as const) {
      const t = new Trial({ u: board }, [], blink(pin)).run(0.3);
      const first = t.hand(id);
      expect(['high', 'low'], board).toContain(first);
      expect(t.run(0.5).hand(id), board).toBe(first === 'high' ? 'low' : 'high');
    }
  });

  it('counts the pins of a board by the chip, also where Arduino does not', () => {
    for (const [board, pin, id] of [['arduino/nano-esp32', '48', 'D13'], ['arduino/nano-esp32', '5', 'D2'], ['arduino/nano-esp32', '"D2"', 'D2'], ['arduino/nano-esp32', 'Pin.board.A7', 'A7'], ['arduino/nano-rp2040-connect', '6', 'D13'], ['arduino/nano-rp2040-connect', '"D2"', 'D2'], ['arduino/nano-rp2040-connect', '"LED"', 'D13'], ['seeed/xiao-esp32s3', '"D6"', 'D6'], ['seeed/xiao-rp2040', '"D10"', 'D10']] as const) {
      const t = new Trial({ u: board }, [], `from machine import Pin\nPin(${pin}, Pin.OUT, value=1)`).run(0.1);
      expect([board, pin, t.board.problem?.text.en, t.hand(id)]).toEqual([board, pin, undefined, 'high']);
    }
    // What its board measures on A0 is pin 1 of the chip.
    const t = new Trial({ u: 'arduino/nano-esp32', p: ['generic/potentiometer'] as never }, ['u:3V3 p:1', 'u:GND1 p:3', 'u:A0 p:2'], 'from machine import ADC, Pin\na = ADC(Pin(1), atten=ADC.ATTN_11DB)\nprint(a.read_u16() > 20000)').run(0.3);
    expect([t.lines, t.board.problem?.text.en]).toEqual([['True'], undefined]);
    expect(fails('arduino/nano-esp32', 'from machine import Pin\nPin("X1")').en).toContain('The names of this board are D0, D1');
    expect(fails(ESP32, 'from machine import Pin\nPin("D5")').en).toContain('by their number');
  });

  it('says that the watchdog started the board again', () => {
    const t = new Trial({ u: PICO }, [], 'from machine import WDT\nimport time\nprint("go")\nWDT(timeout=300)\ntime.sleep(2)').run(1);
    expect(t.lines.length).toBeGreaterThan(2);
    expect(t.notes).toEqual(['wdt']);
  });

  it('knows the names that each port allows', () => {
    expect(prints(PICO, 'from machine import Pin\nprint(Pin("LED"), Pin("GP15"), Pin(14, Pin.IN, Pin.PULL_UP), Pin.board.GP3)\np = Pin(15, Pin.OUT)\np.high(); print(p.value(), p()); p.off(); print(p.value()); p(1); print(p.value(), p is Pin(15))')).toEqual([
      'Pin(GPIO25, mode=ALT, pull=PULL_DOWN, alt=31) Pin(GPIO15, mode=ALT, pull=PULL_DOWN, alt=31) Pin(GPIO14, mode=IN, pull=PULL_UP) Pin(GPIO3, mode=ALT, pull=PULL_DOWN, alt=31)',
      '1 1',
      '0',
      '1 True',
    ]);
    expect(prints(ESP32, 'from machine import Pin\nprint(Pin(2, Pin.OUT, value=1).value(), Pin(2))')).toEqual(['1 Pin(2)']);
  });

  it('calls a function when a button goes down', () => {
    const t = new Trial({ u: PICO, b: 'generic/push-button-6mm' }, ['u:GP14 b:1', 'u:GND1 b:3'], `
from machine import Pin
import time
count = 0
def pressed(pin):
    global count
    count += 1
    print(count, pin)
Pin(14, Pin.IN, Pin.PULL_UP).irq(trigger=Pin.IRQ_FALLING, handler=pressed)
while True:
    time.sleep(1)
`).run(0.3);
    expect(t.lines).toEqual([]);
    t.hold('b', { closed: [0] }).run(0.2);
    expect(t.lines[0]).toBe('1 Pin(GPIO14, mode=IN, pull=PULL_UP)');
    const n = t.lines.length;
    expect(t.run(0.3).lines).toHaveLength(n);
  });

  it('says what to write when a name belongs to another board', () => {
    expect(fails(ESP32, 'from machine import Pin\nPin(2, Pin.OUT).high()')).toMatchObject({ says: "AttributeError: 'Pin' object has no attribute 'high'", en: 'Only the Pico has high(). On this board write on() or value(1).' });
    expect(fails(PICO, 'from machine import Pin, PWM\nPWM(Pin(15)).duty(512)').en).toContain('pwm.duty_u16(32768)');
    expect(fails(PICO, 'from machine import ADC\nADC(26).read()').en).toContain('adc.read_u16()');
    expect(fails(PICO, 'from machine import Pin\nPin(15, Pin.OUTPUT)').en).toContain('Pin.OUT');
    expect(fails(D1, 'from machine import Pin\nPin("D1", Pin.OUT)').says).toBe('ValueError: invalid pin');
  });

  it('notes a pin that is no output', () => {
    expect(fails(PICO, 'from machine import Pin\nPin(15).value(1)').notes).toEqual(['mode 15']);
    expect(fails(PICO_W, 'from machine import Pin\nPin(25, Pin.OUT).on()').notes).toEqual(['pin 25']);
  });
});

describe('picozero', () => {
  const button = ['u:GP13 r:1', 'r:2 l:A', 'l:K u:GND1', 'u:GP18 b:1', 'b:3 u:GND4'];
  const parts = { u: PICO, r: 'generic/resistor', l: 'generic/led-5mm', b: 'generic/push-button-6mm' };

  it('runs a function when a button is pressed', () => {
    const t = new Trial(parts, button, `
from picozero import Button, LED
led = LED(13)
button = Button(18)
count = 0
def pressed():
    global count
    count += 1
    print('pressed', count, button.is_pressed)
    led.toggle()
button.when_pressed = pressed
button.when_released = lambda: print('released')
`).run(0.5);
    const press = () => t.hold('b', { closed: [0] }).run(0.1).hold('b', { closed: [] }).run(0.2);
    expect(press().hand('GP13')).toBe('high');
    expect(press().hand('GP13')).toBe('low');
    // The program has ended, but the pins still call it.
    expect(t.lines).toEqual(['>>> pressed 1 True', 'released', 'pressed 2 True', 'released']);
    expect(t.notes).toEqual([]);
  });

  it('lights LEDs beside the program and while it waits', () => {
    const t = new Trial(parts, button, `
from picozero import LED, RGBLED, pico_led, pico_temp_sensor
from time import sleep, ticks_ms
pico_led.blink(0.1)
led = LED(13)
led.brightness = 0.5
print(led, round(led.value, 2), pico_led.is_lit)
start = ticks_ms()
led.pulse(0.2, n=2, wait=True)
print(790 < ticks_ms() - start < 830, led.is_active)
led.on(t=0.3)
sleep(0.2); print(led.value)
sleep(0.2); print(led.value)
rgb = RGBLED(red=1, green=2, blue=3)
rgb.color = (255, 127, 0)
print(rgb.color, rgb.is_lit)
rgb.invert(); print(rgb.color)
rgb.toggle(); print(rgb.value == (0, 0, 0))
rgb.toggle(); print(rgb.blue)
print(20 < pico_temp_sensor.temp < 30)
`).run(2.5);
    expect(t.lines).toEqual(['PWMLED (pin 13) 0.5 True', 'True False', '1.0', '0.0', '(255, 127, 0) True', '(0, 128, 255)', 'True', '255', 'True']);
    const [a, b] = [t.hand('GP25'), t.run(0.1).hand('GP25')];
    expect([a, b].sort()).toEqual(['high', 'low']);
  });

  it('plays a tune, drives a robot and turns motors', () => {
    expect(prints(PICO, `
from picozero import Speaker, Robot, Servo, Stepper
from time import sleep, ticks_ms
speaker = Speaker(5)
start = ticks_ms()
speaker.play([['c4', 0.2], ['a4', 0.1], [None, 0.1]])
print((ticks_ms() - start + 5) // 10, speaker.freq, speaker.volume)
speaker.play('d#5', 0.05); print(speaker.freq)
speaker.play(60, 0.05); print(speaker.freq)
robot = Robot(left=(14, 15), right=(12, 13))
robot.forward(0.5); print(tuple(round(v, 1) for v in robot.value))
robot.left(t=0.2, wait=True); print(robot.value)
robot.backward(t=5); robot.stop(); sleep(0.1); print(robot.value)
servo = Servo(16)
print(servo.value); servo.mid(); print(round(servo.value, 2)); servo.off(); print(servo.value)
stepper = Stepper((2, 3, 4, 0))
stepper.turn(45, 'cw'); print(stepper.angle, stepper.step_count)
stepper.turn_to(0, 'ccw'); print(stepper.angle, stepper.step_count)`, {}, [], 4)).toEqual(['40 440 0.0', '622', '262', '(0.5, 0.5)', '(0.0, 0.0)', '(0.0, 0.0)', 'None', '0.5', 'None', '45.0 256', '0.0 0']);
  });

  it('measures how far something is, and where a knob stands', () => {
    const t = new Trial({ u: PICO, s: 'generic/hc-sr04', p: 'generic/potentiometer', m: 'generic/ttp223-touch-module' }, ['u:VBUS s:VCC', 's:GND u:GND1', 'u:GP3 s:Trig', 's:Echo u:GP2', 'u:3V3 p:1', 'p:2 u:GP26', 'p:3 u:GND2', 'u:3V3 m:VCC', 'm:GND u:GND4', 'm:SIG u:GP17'], `
from picozero import DistanceSensor, Pot, TouchSensor
from time import sleep
far = DistanceSensor(echo=2, trigger=3)
dial = Pot(26)
touch = TouchSensor(17)
touch.when_touch_starts = lambda: print('touched')
for i in range(3):
    print(round(far.distance, 2), round(dial.value, 1), touch.is_touched)
    sleep(0.5)
`).sense('s', { centimetres: 80 }).run(0.6);
    expect(t.sense('s', { centimetres: 150 }).sense('m', { touch: 1 }).run(1.5).lines).toEqual(['0.8 0.5 False', 'touched', '1.0 0.5 True', '1.0 0.5 True']);
  });

  it('explains mistakes with the line of the program', () => {
    const f = fails(PICO, 'from picozero import LED\na = LED(0)\nb = LED(16)');
    expect(f).toMatchObject({ line: 3, says: 'PWMChannelAlreadyInUse: PWM channel of pin 16 is already in use by PWMLED (pin 0). Use a different pin' });
    expect(f.en).toContain('Pins 16 and 0 share one PWM channel');
    expect(fails(PICO, 'from picozero import Speaker\nSpeaker(5).play("x1")').en).toContain('no note called x1');
    expect(fails(PICO_W, 'from picozero import LED\nLED("LED")').line).toBe(2);
    expect(fails(ESP32, 'from picozero import LED').en).toContain('Raspberry Pi Pico');
    expect(fails(PICO, 'from picozero import Servo\nServo(5).value = 90').notes).toEqual(['picozero servo']);
    expect(fails(PICO, 'from picozero import RGBLED\nRGBLED(1, 2, 3).color = (1, 1, 0)').notes).toEqual(['picozero color']);
    expect(prints(PICO_W, 'import os\nfrom picozero import pico_led\nprint(pico_led, os.uname().machine)')).toEqual(['DigitalLED (pin LED) Raspberry Pi Pico W with RP2040']);
  });
});

describe('programs from books and tutorials', () => {
  it('is the traffic light with a button in a second thread', () => {
    const t = new Trial({ u: PICO, b: 'generic/push-button-6mm' }, ['u:3V3 b:1', 'b:3 u:GP16'], `
import machine, utime, _thread
red = machine.Pin(15, machine.Pin.OUT)
button = machine.Pin(16, machine.Pin.IN, machine.Pin.PULL_DOWN)
global button_pressed
button_pressed = False
def button_reader_thread():
    global button_pressed
    while True:
        if button.value() == 1:
            button_pressed = True
        utime.sleep(0.01)
_thread.start_new_thread(button_reader_thread, ())
while True:
    if button_pressed == True:
        print('walk', utime.ticks_ms() // 100)
        button_pressed = False
    red.value(1)
    utime.sleep(1)
    red.value(0)
    utime.sleep(1)
`).run(0.3);
    expect(t.hold('b', { closed: [0] }).run(0.1).hold('b', {}).hold('b', { closed: [] }).run(4).lines).toEqual(['walk 20']);
    expect(t.notes).toEqual([]);
  });

  it('measures a pulse in one thread while the other one counts', () => {
    expect(prints(PICO, `
import _thread, time
from machine import Pin, time_pulse_us
trig = Pin(3, Pin.OUT); echo = Pin(2, Pin.IN)
far = 0
def look():
    global far
    while True:
        trig.value(1); time.sleep_us(10); trig.value(0)
        far = time_pulse_us(echo, 1, 30000) / 58.2
        time.sleep_ms(100)
_thread.start_new_thread(look, ())
n = 0
while time.ticks_ms() < 600: n += 1
print(round(far), n > 1000)`, { s: 'generic/hc-sr04' }, ['u:VBUS s:VCC', 'u:GND1 s:GND', 'u:GP3 s:Trig', 'u:GP2 s:Echo'])).toEqual(['30 True']);
  });

  it('wakes an ESP32 with a button or with the clock, and remembers a number', () => {
    const t = new Trial({ u: ESP32, b: 'generic/push-button-6mm' }, ['u:3V3 b:1', 'b:3 u:GPIO14'], `
import esp, esp32, machine, time
from machine import Pin, deepsleep
esp.osdebug(None)
store = esp32.NVS('app')
try: n = store.get_i32('n')
except OSError as e: n = 0
store.set_i32('n', n + 1); store.commit()
print(n, machine.wake_reason(), machine.reset_cause() == machine.DEEPSLEEP_RESET)
wake1 = Pin(14, mode=Pin.IN, pull=Pin.PULL_DOWN)
esp32.wake_on_ext0(pin=wake1, level=esp32.WAKEUP_ANY_HIGH)
time.sleep(0.2)
deepsleep(2000)
`).run(1);
    expect(t.hold('b', { closed: [0] }).run(0.1).hold('b', { closed: [] }).run(2.6).lines).toEqual(['0 0 False', '1 2 True', '2 4 True']);
    expect(fails(ESP32, 'import esp32\nfrom machine import Pin\nesp32.wake_on_ext0(Pin(5), 1)').tr).toContain('uyandıramaz');
    expect(fails(PICO, 'import esp32').en).toContain('ESP32');
  });

  it('scans a keypad without a word about pins that are no output', () => {
    const t = new Trial({ u: PICO }, [], `
from machine import Pin
rows = [Pin(n, mode=Pin.OUT) for n in (2, 3)]
cols = [Pin(n, mode=Pin.IN, pull=Pin.PULL_DOWN) for n in (6, 7)]
for p in rows + cols: p.value(0)
`).run(0.1);
    expect(t.notes).toEqual([]);
    expect(fails(PICO, 'from machine import Pin\nPin(6, Pin.IN).value(1)').notes).toEqual(['mode 6']);
    expect(fails(PICO, 'from machine import Pin\nled = Pin(6, Pin.OUT)\nled.value = 1').tr).toContain('value(...)');
    expect(fails(PICO, 'from machine import Pin\nled = Pin(6, OUT)').en).toContain('Pin.OUT');
    expect(fails(PICO, 'from machine import Pin\nif Pin(6, Pin.IN).value: pass').notes).toEqual(['brackets value']);
  });

  it('takes settings for a library that is a file in Python on the board', () => {
    expect(prints(PICO_W, 'import ntptime\nntptime.host = "tr.pool.ntp.org"\nntptime.timeout = 3\nprint(ntptime.host)')).toEqual(['tr.pool.ntp.org']);
    expect(fails(PICO_W, 'import time\ntime.sleep = 3').says).toBe("AttributeError: 'module' object has no attribute 'sleep'");
  });

  it('tells about two parts with the same address on one bus', () => {
    const screen = (uid: string) => [`u:3V3 ${uid}:VCC`, `u:GND1 ${uid}:GND`, `u:GP0 ${uid}:SDA`, `u:GP1 ${uid}:SCL`];
    const source = 'from machine import I2C, Pin\nfrom ssd1306 import SSD1306_I2C\noled = SSD1306_I2C(128, 64, I2C(0, sda=Pin(0), scl=Pin(1)))\noled.show()';
    const two = { a: 'generic/ssd1306-128x64-i2c', b: 'generic/ssd1306-128x64-i2c' };
    expect(new Trial({ u: PICO, ...two }, [...screen('a'), ...screen('b')], source).run(1).notes).toContain('i2c twins 60');
    expect(new Trial({ u: PICO, a: two.a }, screen('a'), source).run(1).notes).toEqual([]);
  });

  it('asks for a Pin where the number is not enough', () => {
    const f = fails(PICO, 'from neopixel import NeoPixel\nNeoPixel(0, 8)');
    expect(f.says).toBe("AttributeError: 'int' object has no attribute 'init'");
    expect(f.en).toContain('NeoPixel(Pin(0), 8)');
    // The module for this sensor takes both.
    expect(prints(D1, 'import dht\ndht.DHT22(4)')).toEqual([]);
  });
});

describe('PWM and ADC', () => {
  it('dims a light', () => {
    const t = new Trial({ u: PICO }, [], 'from machine import Pin, PWM\np = PWM(Pin(15))\np.freq(1000)\np.duty_u16(16384)\nprint(p.freq(), p.duty_u16(), p.duty_ns())').run(0.2);
    const hand = t.hand('GP15') as { duty: number; hertz: number };
    expect(hand.hertz).toBeCloseTo(1000, 1);
    expect(hand.duty).toBeCloseTo(0.25, 3);
    // The counter has fewer steps than the number, so what comes back is a little off, as on the board.
    const [hertz, duty, ns] = t.lines[0]!.split(' ').map(Number);
    expect(hertz).toBe(1000);
    expect(Math.abs(duty! - 16384)).toBeLessThan(4);
    expect(Math.abs(ns! - 250_000)).toBeLessThan(20);
    expect(prints(ESP32, 'from machine import Pin, PWM\np = PWM(Pin(4), freq=5000, duty=512)\nprint(p.duty(), p.duty_u16())')).toEqual(['512 32768']);
    expect(fails(PICO, 'from machine import Pin, PWM\nPWM(Pin(15)).duty_u16(30000)').notes).toEqual(['pwm freq 15']);
    // Too small by a factor of 256, or only the beginning of a slow start.
    const notes = (steps: string) => [...new Trial({ u: PICO }, [], `from machine import Pin, PWM\nimport time\np = PWM(Pin(15), freq=1000)\nfor i in ${steps}:\n    p.duty_u16(i)\n    time.sleep_ms(4)`).run(1.5).board.notes.keys()];
    expect(notes('range(256)')).toEqual(['pwm small 15']);
    expect(notes('range(0, 65536, 200)')).toEqual([]);
  });

  it('measures a knob', () => {
    const t = new Trial({ u: PICO, k: 'generic/potentiometer' }, ['u:3V3 k:1', 'u:GND1 k:3', 'u:GP26 k:2'], 'from machine import ADC, Pin\nimport time\nadc = ADC(Pin(26))\nwhile True:\n    print(adc.read_u16())\n    time.sleep(0.2)');
    t.hold('k', { turned: 0.5 }).run(0.3);
    expect(Math.abs(Number(t.lines.at(-1)) - 32768)).toBeLessThan(1500);
    expect(prints(ESP32, 'from machine import ADC, Pin\na = ADC(Pin(34))\na.atten(ADC.ATTN_11DB)\na.width(ADC.WIDTH_10BIT)\nprint(a.read() < 1024, a.read_u16() < 65536, a.read_uv() >= 0)')).toEqual(['True True True']);
    expect(fails(PICO, 'from machine import ADC\nADC(15)').en).toContain('GP26, GP27');
    expect(fails(ESP32, 'from machine import ADC\nADC(5)').says).toBe('ValueError: invalid pin');
  });

  it('reads the heat of the chip as the tutorials do', () => {
    expect(prints(PICO, 'from machine import ADC\nv = ADC(4).read_u16() * 3.3 / 65535\nprint(20 < 27 - (v - 0.706) / 0.001721 < 30)')).toEqual(['True']);
  });
});

describe('timers, clock and serial line', () => {
  it('calls a function again and again', () => {
    expect(prints(PICO, 'from machine import Timer\nn = 0\ndef tick(t):\n    global n\n    n += 1\n    print("tick", n)\n    if n == 3: t.deinit()\nTimer(period=100, mode=Timer.PERIODIC, callback=tick)\nTimer(-1).init(mode=Timer.ONE_SHOT, period=50, callback=lambda t: print("once"))\nimport time\ntime.sleep(0.8)')).toEqual(['once', 'tick 1', 'tick 2', 'tick 3']);
    expect(prints(ESP32, 'from machine import Timer\nimport time\nt = Timer(0)\nt.init(freq=10, mode=Timer.PERIODIC, callback=lambda t: print("x"))\ntime.sleep(0.35)\nt.deinit()')).toEqual(['x', 'x', 'x']);
  });

  it('sets the clock', () => {
    expect(prints(PICO, 'from machine import RTC\nimport time\nRTC().datetime((2026, 5, 23, 5, 14, 30, 15, 0))\ntime.sleep(2)\nprint(RTC().datetime(), time.localtime()[:6])', {}, [], 3)).toEqual(['(2026, 5, 23, 5, 14, 30, 17, 0) (2026, 5, 23, 14, 30, 17)']);
  });

  it('talks to another board over two wires', () => {
    const t = new Trial({ u: PICO, v: ESP32 }, ['u:GP4 v:GPIO16', 'u:GP5 v:GPIO17', 'u:GND1 v:GND1'], `
from machine import UART, Pin
import time
uart = UART(1, baudrate=9600, tx=Pin(4), rx=Pin(5))
n = 0
while True:
    uart.write("n=%d\\n" % n)
    n += 1
    time.sleep(0.5)
    if uart.any():
        print(uart.readline())
`, { v: `
from machine import UART
import time
uart = UART(2, 9600)
while True:
    if uart.any():
        uart.write("ok " + uart.read().decode())
    time.sleep(0.05)
` }).run(2);
    expect(t.lines.length).toBeGreaterThanOrEqual(2);
    expect(t.lines.at(-1)).toMatch(/^b'ok n=\d\\n'$/);
    expect(fails(PICO, 'from machine import UART, Pin\nUART(0, tx=Pin(4), rx=Pin(5))')).toMatchObject({ says: 'ValueError: bad TX pin' });
  });
});

describe('values of a program that runs', () => {
  it('shows what needs its board to say what it is', () => {
    const shown = (board: string, source: string) => {
      const { project, items } = desk({ u: board }, []);
      const { program } = build(source, items.get(board)!, 'python');
      const rig = new Rig(new Bench(project, items), new Map([['u', program!]]));
      rig.run(0.1);
      expect(rig.controllers[0]!.problem).toBeUndefined();
      return Object.fromEntries(program!.values(rig.controllers[0]!.machine).map((v) => [v.name, v.value]));
    };
    const top = 'from machine import I2C, PWM, Pin, SPI, UART\nled = Pin("LED", Pin.OUT)\n';
    expect(shown(PICO_W, `${top}bus = I2C(0, sda=Pin(4), scl=Pin(5))\nwire = SPI(0)\nline = UART(0)\narm = PWM(Pin(15), freq=50)\nall = [bus]\n`)).toEqual({
      led: 'Pin(WL_GPIO0, mode=OUT)', bus: 'I2C(0, freq=399361, scl=5, sda=4, timeout=50000)', all: '[I2C(0, freq=399361, scl=5, sda=4, timeout=50000)]',
      wire: expect.stringMatching(/^SPI\(0, /), line: expect.stringMatching(/^UART\(0, /), arm: expect.stringMatching(/^<?PWM/),
    });
    expect(shown(ESP32, 'from machine import I2C, PWM, Pin, Timer\nbus = I2C(0)\narm = PWM(Pin(15), freq=50)\nclock = Timer(0)\n')).toMatchObject({ bus: 'I2C(0, scl=18, sda=19, freq=400000)' });
    expect(shown(D1, 'from machine import PWM, Pin\narm = PWM(Pin(15), freq=50)\n')).toMatchObject({ arm: 'PWM(15, freq=50, duty=0)' });
  });
});

describe('I2C and displays', () => {
  const oled = (sda: string, scl: string) => [...power('o'), `u:${sda} o:SDA`, `u:${scl} o:SCL`];
  const OLED = { o: 'generic/ssd1306-128x64-i2c' };

  it('writes on an OLED', () => {
    const t = new Trial({ u: PICO, ...OLED }, oled('GP4', 'GP5'), `
from machine import Pin, I2C
from ssd1306 import SSD1306_I2C
i2c = I2C(0, sda=Pin(4), scl=Pin(5), freq=400000)
print(i2c.scan(), i2c)
oled = SSD1306_I2C(128, 64, i2c)
oled.fill(0)
oled.text("T1", 0, 0)
oled.rect(120, 56, 8, 8, 1)
oled.show()
`).run(0.5);
    expect(t.board.problem).toBeUndefined();
    expect(t.lines[0]).toMatch(/^\[60\] I2C\(0, freq=399361, scl=5, sda=4, timeout=50000\)$/);
    const letters = t.dots('o', 0, 0, 16, 8);
    expect(letters.join('').replaceAll('.', '').length).toBeGreaterThan(20);
    expect(letters[0]!.slice(0, 8)).toMatch(/#{5,}/);
    expect(t.dots('o', 120, 56)).toEqual(['########', ...Array(6).fill('#......#'), '########']);
  });

  it('works with a class of the program and a picture', () => {
    const t = new Trial({ u: ESP32, o: 'generic/sh1106-128x64-i2c' }, [...power('o'), 'u:GPIO21 o:SDA', 'u:GPIO22 o:SCL'], `
from machine import Pin, SoftI2C
import sh1106, framebuf
class Screen(sh1106.SH1106_I2C):
    def logo(self, x, y):
        fb = framebuf.FrameBuffer(bytearray(b"\\x18\\x3c\\x7e\\xff\\x18\\x18\\x18\\x00"), 8, 8, framebuf.MONO_HLSB)
        self.blit(fb, x, y)
s = Screen(128, 64, SoftI2C(scl=Pin(22), sda=Pin(21)))
s.fill(0)
s.logo(60, 30)
s.show()
`).run(1);
    expect(t.board.problem).toBeUndefined();
    expect(t.dots('o', 60, 30, 8, 8)).toEqual(['...##...', '..####..', '.######.', '########', '...##...', '...##...', '...##...', '........']);
  });

  it('draws in every format', () => {
    expect(prints(PICO, `
import framebuf as f
for name, size in (("MONO_VLSB", 8), ("MONO_HLSB", 8), ("MONO_HMSB", 8), ("GS2_HMSB", 16), ("GS4_HMSB", 32), ("GS8", 64), ("RGB565", 128)):
    b = bytearray(size)
    fb = f.FrameBuffer(b, 8, 8, getattr(f, name))
    fb.pixel(1, 0, 1)
    fb.hline(0, 7, 8, 1)
    print(name, fb.pixel(1, 0), fb.pixel(0, 0), sum(fb.pixel(x, 7) for x in range(8)), bytes(b[:2]))
    fb.scroll(0, -7)
    assert fb.pixel(5, 0) == 1
`)).toEqual(['MONO_VLSB 1 0 8 b\'\\x80\\x81\'', 'MONO_HLSB 1 0 8 b\'@\\x00\'', 'MONO_HMSB 1 0 8 b\'\\x02\\x00\'', 'GS2_HMSB 1 0 8 b\'\\x04\\x00\'', 'GS4_HMSB 1 0 8 b\'\\x01\\x00\'', 'GS8 1 0 8 b\'\\x00\\x01\'', 'RGB565 1 0 8 b\'\\x00\\x00\'']);
  });

  it('says which pins a bus can use', () => {
    const scl = fails(PICO, 'from machine import Pin, I2C\ni2c = I2C(0, sda=Pin(4), scl=Pin(7))');
    expect(scl.says).toBe('ValueError: bad SCL pin');
    expect(scl.line).toBe(2);
    expect(scl.en).toBe('GP7 can be SCL of I2C(1), but not of I2C(0). Write I2C(1, ...), or choose GP1, GP5, GP9, GP13, GP17 or GP21.');
    expect(scl.tr).toContain('ya da GP21');
    expect(fails(PICO, 'from machine import Pin, I2C\nI2C(0, sda=Pin(5), scl=Pin(4))').en).toContain('sda and scl may have changed places');
  });

  it('says what is wrong when nobody answers', () => {
    const swapped = fails(PICO, 'from machine import Pin, I2C\nfrom ssd1306 import SSD1306_I2C\nSSD1306_I2C(128, 64, I2C(0, sda=Pin(4), scl=Pin(5)))', OLED, oled('GP5', 'GP4'));
    expect(swapped).toMatchObject({ says: 'OSError: [Errno 5] EIO', line: 3, notes: ['i2c 60'] });
    const alone = fails(ESP32, 'from machine import Pin, SoftI2C\ni = SoftI2C(sda=Pin(21), scl=Pin(22))\nprint(i.scan())\ni.writeto(60, b"x")');
    expect(alone).toMatchObject({ says: 'OSError: [Errno 19] ENODEV', notes: ['i2c scan', 'i2c 60'] });
  });

  it('writes on an LCD over two wires and over six', () => {
    const t = new Trial({ u: PICO, l: 'generic/lcd1602-i2c' }, ['u:VBUS l:VCC', 'u:GND1 l:GND', 'u:GP0 l:SDA', 'u:GP1 l:SCL'], `
from machine import I2C, Pin
from pico_i2c_lcd import I2cLcd
lcd = I2cLcd(I2C(0, sda=Pin(0), scl=Pin(1), freq=400000), 0x27, 2, 16)
lcd.putstr("Hello\\nPico")
`).run(1);
    const p = new Trial({ u: PICO, l: 'generic/lcd1602-parallel' }, ['u:VBUS l:VDD', 'u:GND1 l:VSS', 'u:GND1 l:V0', 'u:GND1 l:RW', 'u:GP2 l:RS', 'u:GP3 l:E', 'u:GP4 l:D4', 'u:GP5 l:D5', 'u:GP6 l:D6', 'u:GP7 l:D7', 'u:VBUS l:A', 'u:GND1 l:K'], `
from machine import Pin
from gpio_lcd import GpioLcd
lcd = GpioLcd(rs_pin=Pin(2), enable_pin=Pin(3), d4_pin=Pin(4), d5_pin=Pin(5), d6_pin=Pin(6), d7_pin=Pin(7), num_lines=2, num_columns=16)
lcd.putstr("Hello\\nPico")
`).run(1);
    expect(t.board.problem ?? p.board.problem).toBeUndefined();
    expect([...t.notes, ...p.notes]).toEqual([]);
    expect(t.dots('l').join('\n')).toBe(p.dots('l').join('\n'));
    expect(t.dots('l').join('')).toContain('#');
  });

  it('reads the sensors that sit on I2C', () => {
    const t = new Trial({ u: ESP32, b: 'generic/bme280-module', m: 'generic/gy-521', r: 'generic/ds3231-zs-042' }, [...power('b', 'VIN'), ...power('m'), ...power('r'), ...['b', 'm'].flatMap((p) => [`u:GPIO21 ${p}:SDA`, `u:GPIO22 ${p}:SCL`]), 'u:GPIO18 r:SDA', 'u:GPIO19 r:SCL'], `
from machine import I2C, Pin
import bme280, time
from imu import MPU6050
from ds3231 import DS3231
i2c = I2C(0, scl=Pin(22), sda=Pin(21))
print(bme280.BME280(i2c=i2c).values)
a = MPU6050(i2c).accel
print(round(a.x, 1), round(a.y, 1), round(a.z, 1))
# Both have the address 0x68, so the clock has pins of its own.
c = DS3231(I2C(1, sda=Pin(18), scl=Pin(19)))
c.datetime((2026, 5, 23, 5, 14, 30, 0, 0))
time.sleep(2)
print(c.datetime()[4:7])
`).sense('b', { celsius: 24.6, humidity: 55, hectopascal: 1001 }).run(4);
    expect(t.board.problem).toBeUndefined();
    const [air, still, time] = t.lines as [string, string, string];
    const [celsius, hpa, wet] = air.match(/[\d.]+/g)!.map(Number);
    expect(celsius).toBeCloseTo(24.6, 1);
    expect(Math.abs(hpa! - 1001)).toBeLessThan(1);
    expect(Math.abs(wet! - 55)).toBeLessThan(1);
    expect(still).toBe('0.0 0.0 1.0');
    expect(time).toBe('(14, 30, 2)');
    expect(t.notes).toEqual([]);
    const both = fails(ESP32, 'from machine import I2C, Pin\nfrom ds3231 import DS3231\nDS3231(I2C(0, sda=Pin(21), scl=Pin(22))).datetime()', { m: 'generic/gy-521', r: 'generic/ds3231-zs-042' }, ['m', 'r'].flatMap((p) => [...power(p), `u:GPIO21 ${p}:SDA`, `u:GPIO22 ${p}:SCL`]));
    expect(both.notes).toEqual(['i2c twins 104']);
  });
});

describe('parts with their own wire', () => {
  it('colours lights', () => {
    const t = new Trial({ u: PICO, n: 'adafruit/neopixel-stick-8' }, ['u:VBUS n:5V', 'u:GND1 n:GND', 'u:GP0 n:DIN'], `
from machine import Pin
from neopixel import NeoPixel
np = NeoPixel(Pin(0), 8)
np[0] = (255, 0, 0)
np[-1] = (0, 0, 64)
np.write()
print(np[0], len(np))
`).run(0.3);
    expect(t.lines).toEqual(['(255, 0, 0) 8']);
    expect(t.light('n', '0')!.level).toBeGreaterThan(t.light('n', '7')!.level);
    expect(t.light('n', '7')!.level).toBeGreaterThan(0);
    expect(t.light('n', '3')?.level ?? 0).toBe(0);
    expect(fails(PICO, 'from machine import Pin\nfrom neopixel import NeoPixel\nnp = NeoPixel(Pin(0), 8)\nnp[8] = (1, 1, 1)').en).toMatch(/7/);
    expect(fails(PICO, 'from machine import Pin\nfrom neopixel import NeoPixel\nnp = NeoPixel(Pin(0), 8)\nnp.fill((9, 9, 9))\nnp.show()').en).toContain('np.write()');
  });

  it('shows numbers and points', () => {
    const t = new Trial({ u: PICO, t: 'generic/tm1637-4-digit' }, [...power('t'), 'u:GP5 t:CLK', 'u:GP4 t:DIO'], 'import tm1637\nfrom machine import Pin\nd = tm1637.TM1637(clk=Pin(5), dio=Pin(4))\nd.numbers(12, 34)').run(0.3);
    const digits = [0, 1, 2, 3].map((d) => [...'abcdefg'].filter((s) => (t.light('t', `${d}${s}`)?.level ?? 0) > 0).join(''));
    expect(digits).toEqual(['bc', 'abdeg', 'abcdg', 'bcfg']);
    const m = new Trial({ u: PICO, t: 'generic/max7219-8x8' }, ['u:VBUS t:VCC', 'u:GND1 t:GND', 'u:GP2 t:CLK', 'u:GP3 t:DIN', 'u:GP5 t:CS'], 'from machine import Pin, SPI\nimport max7219\nd = max7219.Matrix8x8(SPI(0, sck=Pin(2), mosi=Pin(3)), Pin(5, Pin.OUT), 1)\nd.fill(0)\nd.pixel(1, 0, 1)\nd.hline(0, 7, 8, 1)\nd.show()').run(0.3);
    const on = (y: number) => [0, 1, 2, 3, 4, 5, 6, 7].map((x) => (m.light('t', `${y},${x}`)?.level ? '#' : '.')).join('');
    expect([on(0), on(3), on(7)]).toEqual(['.#......', '........', '########']);
  });

  it('measures heat and damp', () => {
    const t = new Trial({ u: ESP32, b: 'aosong/dht11', c: 'aosong/dht22', d: 'analog-devices/ds18b20', r: 'generic/resistor' }, [...power('b', 'VDD'), ...power('c', 'VDD'), ...power('d', 'VDD'), 'u:GPIO14 b:DATA', 'u:GPIO27 c:DATA', 'u:GPIO4 d:DQ', 'u:3V3 r:1', 'u:GPIO4 r:2'], `
from machine import Pin
import dht, onewire, ds18x20, time
time.sleep(2)
for s in (dht.DHT11(Pin(14)), dht.DHT22(Pin(27))):
    s.measure()
    print(s.temperature(), s.humidity())
ds = ds18x20.DS18X20(onewire.OneWire(Pin(4)))
roms = ds.scan()
ds.convert_temp()
time.sleep_ms(750)
print(len(roms), ds.read_temp(roms[0]))
`).sense('b', { celsius: 24, humidity: 40 }).sense('c', { celsius: -3.5, humidity: 61.2 }).sense('d', { celsius: 19.5 }).run(4);
    expect(t.board.problem).toBeUndefined();
    expect(t.lines).toEqual(['24 40', '-3.5 61.2', '1 19.5']);
    expect(fails(ESP32, 'from machine import Pin\nimport dht\ndht.DHT22(Pin(12)).measure()', {}, [], 3)).toMatchObject({ says: 'OSError: [Errno 116] ETIMEDOUT' });
    expect(fails(PICO, 'from machine import Pin\nimport dht\ndht.DHT22(Pin(12)).measure()', {}, [], 3)).toMatchObject({ says: 'OSError: [Errno 110] ETIMEDOUT' });
  });

  it('measures how far something is', () => {
    const t = new Trial({ u: PICO, s: 'generic/hc-sr04' }, ['u:VBUS s:VCC', 'u:GND1 s:GND', 'u:GP3 s:Trig', 'u:GP2 s:Echo'], `
from machine import Pin, time_pulse_us
from hcsr04 import HCSR04
import time
trigger = Pin(3, Pin.OUT)
echo = Pin(2, Pin.IN)
def ultra():
    trigger.low(); time.sleep_us(2)
    trigger.high(); time.sleep_us(5)
    trigger.low()
    while echo.value() == 0:
        off = time.ticks_us()
    while echo.value() == 1:
        on = time.ticks_us()
    return (on - off) * 0.0343 / 2
time.sleep(0.2)
print(ultra())
time.sleep(0.2)
trigger.high(); time.sleep_us(10); trigger.low()
print(time_pulse_us(echo, 1, 30000) * 0.0343 / 2)
time.sleep(0.2)
print(HCSR04(trigger_pin=3, echo_pin=2).distance_cm())
`).sense('s', { centimetres: 42 }).run(1.5);
    expect(t.board.problem).toBeUndefined();
    expect(t.lines).toHaveLength(3);
    for (const l of t.lines) expect(Math.abs(Number(l) - 42)).toBeLessThan(1);
    expect(fails(PICO, 'from hcsr04 import HCSR04\nHCSR04(3, 2).distance_cm()').notes).toEqual(['echo 2']);
  });

  it('turns a servo and hears a knob', () => {
    const s = new Trial({ u: PICO, s: 'towerpro/sg90' }, ['u:VBUS s:VCC', 'u:GND1 s:GND', 'u:GP15 s:Signal'], 'from servo import Servo\ns = Servo(15)\ns.write(90)').run(0.2);
    const hand = s.hand('GP15') as { duty: number; hertz: number };
    expect(hand.hertz).toBeCloseTo(50, 1);
    expect(hand.duty * 20_000).toBeCloseTo(1472, -1);
    const k = new Trial({ u: PICO, k: 'generic/rotary-encoder-ky-040' }, [...power('k'), 'u:GP13 k:CLK', 'u:GP14 k:DT', 'u:GP15 k:SW'], `
import time
from rotary_irq_rp2 import RotaryIRQ
r = RotaryIRQ(pin_num_clk=13, pin_num_dt=14, min_val=0, max_val=5, range_mode=RotaryIRQ.RANGE_WRAP)
old = r.value()
while True:
    if r.value() != old:
        old = r.value()
        print(old)
    time.sleep_ms(20)
`).run(0.2);
    for (let i = 1; i < 8; i++) k.sense('k', { notches: i }).run(0.3);
    expect(k.lines).toEqual(['1', '2', '3', '4', '5', '0', '1']);
  });

  it('has the state machines only on a Pico', () => {
    expect(fails(ESP32, 'import rp2').en).toContain('Raspberry Pi Pico');
  });
});

describe('WiFi', () => {
  const JOIN = `
import network, time
wlan = network.WLAN(network.STA_IF)
wlan.active(True)
wlan.connect("Coff-WiFi", "coffcoff")
while not wlan.isconnected():
    time.sleep(0.2)
`;
  /** The phone asks a board for a page. */
  const visit = (t: Trial, address: string) => {
    const { net } = t.rig;
    const now = () => t.board.at;
    if (!net.phone.link) net.joins(net.phone, 'Coff-WiFi', 'coffcoff', now(), 0);
    t.run(0.05);
    const x = net.ask(net.phone, { address }, now());
    for (let i = 0; i < 200 && !x.done; i++) {
      t.run(0.01);
      x.look(now());
    }
    return x;
  };

  it('shows a page without a line of HTTP, as a browser does, and says what is missing', () => {
    const t = new Trial({ u: PICO_W }, [], `${JOIN}
import socket
connection = socket.socket()
connection.bind((wlan.ifconfig()[0], 80))
connection.listen(1)
while True:
    client = connection.accept()[0]
    request = str(client.recv(1024)).split()[1]
    client.send('<!DOCTYPE html>\\n\\n<html>' + request + '</html>')
    client.close()
`).run(5);
    const { reader } = visit(t, 'http://192.168.1.100/lighton?');
    expect([reader.status, reader.body]).toEqual([200, '<!DOCTYPE html>\n\n<html>/lighton?</html>']);
    expect(t.notes).toEqual(['http line']);
  });

  it('takes umqttsimple as another name of umqtt.simple', () => {
    expect(prints(ESP32, 'import umqttsimple\nfrom umqttsimple import MQTTClient\nprint(MQTTClient)')).toEqual(["<class 'MQTTClient'>"]);
  });

  it('is a small web server, as in the tutorial for the Pico W', () => {
    const t = new Trial({ u: PICO_W }, [], `${JOIN}
import socket
from machine import Pin
led = Pin("LED", Pin.OUT)
s = socket.socket()
s.bind((wlan.ifconfig()[0], 80))
s.listen(1)
while True:
    client = s.accept()[0]
    request = str(client.recv(1024)).split()[1]
    print(request)
    if request == '/lighton?':
        led.on()
    client.send("HTTP/1.0 200 OK\\r\\nContent-type: text/html\\r\\n\\r\\n<p>ok</p>")
    client.close()
`).run(4);
    expect(visit(t, 'http://192.168.1.100/').reader.body).toBe('<p>ok</p>');
    expect(t.hand('WL_GPIO0')).toBe('low');
    expect(visit(t, 'http://192.168.1.100/lighton?').reader.status).toBe(200);
    expect(t.hand('WL_GPIO0')).toBe('high');
    expect(t.lines).toEqual(['/', '/lighton?']);
    expect(t.notes).toEqual([]);
  });

  it('serves pages while other things go on', () => {
    const t = new Trial({ u: ESP32 }, [], `${JOIN}
import asyncio
async def serve(reader, writer):
    line = await reader.readline()
    while await reader.readline() != b"\\r\\n":
        pass
    writer.write(b"HTTP/1.0 200 OK\\r\\n\\r\\n" + line)
    await writer.drain()
    await writer.wait_closed()
async def main():
    asyncio.create_task(asyncio.start_server(serve, "0.0.0.0", 80))
    while True:
        print("tick")
        await asyncio.sleep(1)
asyncio.run(main())
`).run(4);
    expect(visit(t, 'http://192.168.1.100/x').reader.body).toBe('GET /x HTTP/1.1\r\n');
    const before = t.lines.length;
    expect(t.run(2).lines.length).toBeGreaterThan(before);
  });

  it('asks another board, and sends messages', () => {
    const t = new Trial({ u: PICO_W, v: ESP32 }, [], `${JOIN}
import requests
from umqtt.simple import MQTTClient
time.sleep(4)
r = requests.post("http://192.168.1.100/", json={"t": 21.5})
print(r.status_code, r.json())
for url in ("http://192.168.1.77/", "http://192.168.1.100:8080/", "http://example.com/"):
    try:
        requests.get(url)
    except OSError as e:
        print(e)
c = MQTTClient("pico", "broker.hivemq.com")
c.connect()
c.publish("home/light", "on")
time.sleep(1)
`, { v: `${JOIN}
import socket, json
from umqtt.simple import MQTTClient
s = socket.socket()
s.bind(('', 80))
s.listen(5)
c, a = s.accept()
body = c.recv(1024).split(b"\\r\\n\\r\\n")[1]
c.send("HTTP/1.1 200 OK\\r\\n\\r\\n" + json.dumps({"got": json.loads(body)["t"]}))
c.close()
m = MQTTClient("esp", "broker.hivemq.com")
m.set_callback(lambda topic, msg: print(topic, msg))
m.connect()
m.subscribe(b"home/#")
while True:
    m.wait_msg()
` }).run(16);
    expect(t.board.problem).toBeUndefined();
    expect(t.lines).toEqual(["200 {'got': 21.5}", '[Errno 103] ECONNABORTED', '[Errno 104] ECONNRESET', '-2']);
    expect(t.rig.controllers[1]!.text.replace(/\r/g, '')).toBe("b'home/light' b'on'\n");
    expect(t.notes).toEqual(['internet example.com', 'mqtt here']);
  });

  it('opens a network of its own', () => {
    const t = new Trial({ u: ESP32, v: PICO_W }, [], `
import network, time
ap = network.WLAN(network.AP_IF)
ap.active(True)
ap.config(essid="Car", password="car12345", authmode=network.AUTH_WPA_WPA2_PSK)
time.sleep(6)
print(ap.isconnected(), ap.ifconfig()[0])
`, { v: `
import network, time
w = network.WLAN(network.STA_IF)
w.active(True)
print([s[0] for s in w.scan()])
w.connect("Car", "car12345")
while w.status() != 3: time.sleep(0.2)
print(w.ifconfig()[0])
` }).run(7);
    expect(t.lines).toEqual(['True 192.168.4.1']);
    expect(t.rig.controllers[1]!.text.replace(/\r/g, '').split('\n').slice(0, 2)).toEqual(["[b'Car', b'Coff-WiFi']", '192.168.4.2']);
  });

  it('says why there is no connection', () => {
    const wrong = 'import network, time\nw = network.WLAN(network.STA_IF)\nw.active(True)\nw.connect("Coff-WiFi", "wrong1234")\ntime.sleep(4)\nprint(w.status())\nw.connect("MyHome", "x")\ntime.sleep(4)\nprint(w.status())';
    const pico = new Trial({ u: PICO_W }, [], wrong).run(9);
    expect(pico.lines).toEqual(['-3', '-2']);
    expect(pico.notes).toEqual(['password', 'missing MyHome']);
    // With a password that a network can have, the lab takes the name of the one at home.
    const home = new Trial({ u: PICO_W }, [], wrong.replace('"x"', '"x1234567"')).run(9);
    expect(home.lines).toEqual(['-3', '3']);
    expect(home.notes).toEqual(['password', 'adopted']);
    expect(new Trial({ u: D1 }, [], wrong).run(9).lines).toEqual(['2', '3']);
    expect(fails(PICO, 'import network')).toMatchObject({ says: "ImportError: no module named 'network'" });
    expect(fails(PICO, 'import network').en).toContain('Pico with a W');
    expect(fails(ESP32, 'import network\nnetwork.WLAN(network.STA_IF).connect("Coff-WiFi", "coffcoff")').en).toContain('wlan.active(True)');
    expect(fails(PICO_W, 'import requests\nrequests.get("http://192.168.1.5/")')).toMatchObject({ says: 'OSError: -2', notes: ['no network'] });
    expect(fails(PICO_W, `${JOIN}import requests\nrequests.get("http://192.168.1.100/")`, {}, [], 3).en).toContain('the address of this board itself');
    expect(fails(PICO_W, 'import requests\nrequests.get("192.168.1.5")').en).toContain('"http://192.168.1.5/"');
  });
});

describe('the lessons in Python', () => {
  const lesson = (id: string, language: 'tr' | 'en' = 'en') => {
    const { project, code } = JSON.parse(readFileSync(`content/lessons/${id}.json`, 'utf8')) as { project: { items: { uid: string; item: string }[] }; code: Record<string, string> };
    const items = new Map<string, Item>();
    for (const p of project.items) for (const f of [`boards/${p.item}/board.json`, `parts/${p.item}/part.json`]) if (existsSync(f)) items.set(p.item, JSON.parse(readFileSync(f, 'utf8')) as Item);
    const built = build(code[language]!, items.get(PICO)!, 'python');
    expect(built.problem, id).toBeUndefined();
    const t = Object.create(Trial.prototype) as Trial;
    Object.assign(t, { hands: new Map(), rig: new Rig(new Bench(project as never, items), new Map([['pico', built.program!]])) });
    return t;
  };
  const press = (t: Trial, uid: string) => t.hold(uid, { closed: [0] }).run(0.1).hold(uid, { closed: [] });
  const fine = (t: Trial) => {
    expect(t.board.problem).toBeUndefined();
    expect(t.notes).toEqual([]);
  };

  it('pico-light blinks', () => {
    const t = lesson('pico-light').run(0.3);
    const first = t.hand('GP15');
    expect(t.run(0.5).hand('GP15')).not.toBe(first);
    fine(t);
  });

  it('pico-duel names the winner', () => {
    const t = lesson('pico-duel').run(0.5);
    expect(t.lines[0]).toBe('Get ready...');
    while (t.hand('GP15') !== 'high' && t.board.at < 8) t.run(0.1);
    press(t, 'b2').run(0.5);
    expect(t.lines[1]).toMatch(/^The winner is player 2 +0 - 1$/);
    fine(t);
  });

  it('pico-dice throws, pico-thermometer measures', () => {
    const dice = lesson('pico-dice').run(1);
    expect(dice.dots('oled').join('')).toContain('#');
    press(dice, 'b1').run(3);
    fine(dice);
    const warm = lesson('pico-thermometer').run(1.5);
    expect(warm.lines.at(-1)).toBe('22.0');
    const before = warm.dots('oled').join('');
    expect(warm.sense('temp', { celsius: 30 }).run(2).lines.at(-1)).toBe('30.0');
    expect(warm.dots('oled').join('')).not.toBe(before);
    fine(warm);
  });

  it('pico-diary writes a file', () => {
    const t = lesson('pico-diary').run(65);
    expect(t.dots('oled').join('')).toContain('#');
    fine(t);
  });
});
