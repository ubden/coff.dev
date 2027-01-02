import { describe, expect, it } from 'vitest';
import { A, B, fails, prints, School } from './microbit.ts';

/** The module `microbit` with programs as teachers write them: lights, buttons, pins and what the board feels. */

const HEART = ['09090', '99999', '99999', '09990', '00900'];
const HAPPY = ['00000', '09090', '00000', '90009', '09990'];

describe('the lights', () => {
  it('shows a picture and leaves it there', () => {
    expect(new School('from microbit import *\ndisplay.show(Image.HEART)').run(0.3).lights()).toEqual(HEART);
  });
  it('scrolls a text from the right to the left', () => {
    const t = new School('from microbit import *\ndisplay.scroll("Hi")\nprint("done", running_time())').run(0.33);
    expect(t.lights().join('')).toMatch(/9/);
    const seen = new Set<string>();
    for (let i = 0; i < 20; i++) seen.add(t.run(0.15).lights().join(' '));
    // The H is on its way, and the i comes behind it.
    expect(seen).toContain('90090 90090 99990 90090 90090');
    expect(t.lines[0]).toMatch(/^done \d+/);
    expect(t.lights()).toEqual(['00000', '00000', '00000', '00000', '00000']);
  });
  it('shows numbers and texts one sign after the other', () => {
    const t = new School('from microbit import *\ndisplay.show(42)\nprint("end")').run(0.2);
    const four = t.lights();
    t.run(0.4);
    expect(t.lights()).not.toEqual(four);
    expect(t.lines).toEqual([]);
    expect(t.run(0.4).lines).toEqual(['end']);
  });
  it('goes on while an animation runs', () => {
    const t = new School('from microbit import *\ndisplay.show(Image.ALL_CLOCKS, wait=False, loop=True, delay=100)\nprint("on")').run(0.1);
    expect(t.lines).toEqual(['on']);
    const seen = new Set<string>();
    for (let i = 0; i < 12; i++) seen.add(t.run(0.1).lights().join(' '));
    expect(seen.size).toBe(12);
  });
  it('sets single lights with a brightness', () => {
    const t = new School('from microbit import *\nfor x in range(5):\n    display.set_pixel(x, 2, x * 2)\nprint(display.get_pixel(3, 2))').run(0.2);
    expect(t.lights()[2]).toBe('02468');
    expect(t.lines).toEqual(['6']);
    expect(fails('from microbit import *\ndisplay.set_pixel(5, 0, 9)')).toMatchObject({ says: 'ValueError: index out of bounds', line: 2 });
    expect(fails('from microbit import *\ndisplay.set_pixel(0, 0, 10)').says).toBe('ValueError: brightness out of bounds');
  });
  it('has the pictures of the documents and can make new ones', () => {
    expect(prints("from microbit import *\nprint(Image.HAPPY)\nprint(repr(Image.HEART))\nboat = Image('05050:05050:05050:99999:09990')\nprint(boat.width(), boat.height(), boat.get_pixel(1, 0))")).toEqual([
      "Image(", "    '00000:'", "    '09090:'", "    '00000:'", "    '90009:'", "    '09990:'", ')', "Image('09090:99999:99999:09990:00900:')", '5 5 5',
    ]);
    const t = new School('from microbit import *\ndisplay.show(Image.HAPPY.shift_up(1))').run(0.2);
    expect(t.lights()).toEqual([...HAPPY.slice(1), '00000']);
    expect(new School('from microbit import *\ndisplay.show(Image.HAPPY.invert())').run(0.2).lights()[0]).toBe('99999');
    expect(new School('from microbit import *\ndisplay.show(Image.HEART * (5/9))').run(0.2).lights()[1]).toBe('55555');
    expect(new School('from microbit import *\ndisplay.show(Image.HEART.crop(1, 0, 3, 2))').run(0.2).lights()).toEqual(['90900', '99900', '00000', '00000', '00000']);
    expect(prints('from microbit import *\nprint(len(Image.ALL_CLOCKS), len(Image.ALL_ARROWS))\nprint(Image(3, 2))')).toEqual(['12 8', 'Image(', "    '000:'", "    '000:'", ')']);
  });
  it('switches the lights off for the pins', () => {
    const t = new School('from microbit import *\ndisplay.show(Image.HEART)\nprint(display.is_on())\ndisplay.off()\nprint(display.is_on())\nsleep(200)\ndisplay.on()').run(0.1);
    expect(t.lines).toEqual(['True', 'False']);
    expect(t.lights().join('')).toBe('0'.repeat(25));
    expect(t.run(0.3).lights()).toEqual(HEART);
  });
  it('measures the light around the board', () => {
    const t = new School('from microbit import *\nwhile True:\n    print(display.read_light_level())\n    sleep(100)').sense({ lux: 1 }).run(0.3);
    expect(Number(t.lines.at(-1))).toBeLessThan(5);
    t.sense({ lux: 20000 }).run(0.3);
    expect(t.lines.at(-1)).toBe('255');
  });
});

describe('the buttons, the logo and the pins', () => {
  it('knows A, B and both', () => {
    const t = new School(`from microbit import *
while True:
    if button_a.is_pressed() and button_b.is_pressed():
        display.show('B')
        break
    elif button_a.is_pressed():
        display.show(Image.HAPPY)
    elif button_b.is_pressed():
        display.show(Image.HEART)
    else:
        display.clear()
    sleep(20)
print('end')
`).hold({ pressed: [A] }).run(0.2);
    expect(t.lights()).toEqual(HAPPY);
    expect(t.hold({ pressed: [B] }).run(0.2).lights()).toEqual(HEART);
    expect(t.hold({ pressed: [] }).run(0.2).lights().join('')).toBe('0'.repeat(25));
    expect(t.hold({ pressed: [A, B] }).run(0.2).lines).toEqual(['end']);
  });
  it('counts presses while the program sleeps', () => {
    const t = new School('from microbit import *\nsleep(1000)\nprint(button_a.get_presses(), button_a.get_presses())\nprint(button_b.was_pressed(), button_b.was_pressed())').run(0.1);
    t.press([A]).press([A]).press([A]).press([B]).run(1);
    expect(t.lines).toEqual(['3 0', 'True False']);
  });
  it('feels a finger on the logo and on the pins', () => {
    const t = new School(`from microbit import *
pin1.set_touch_mode(pin1.CAPACITIVE)
while True:
    print(pin_logo.is_touched(), pin0.is_touched(), pin1.is_touched())
    sleep(100)
`).run(0.15);
    expect(t.lines.at(-1)).toBe('False False False');
    t.hold({ touched: ['LOGO'] }).run(0.25);
    expect(t.lines.at(-1)).toBe('True False False');
    t.hold({ touched: ['P0'] }).run(0.25);
    expect(t.lines.at(-1)).toBe('False True False');
    t.hold({ touched: ['P1'] }).run(0.25);
    expect(t.lines.at(-1)).toBe('False False True');
  });
  it('drives a light and reads a button at the pins', () => {
    const t = new School('from microbit import *\nwhile True:\n    pin0.write_digital(1)\n    sleep(300)\n    pin0.write_digital(0)\n    sleep(300)', { led: 'generic/led-5mm', r: ['generic/resistor', { ohms: 220 }] }, ['u:P0 r:1', 'r:2 led:A', 'led:K u:GND']).run(0.1);
    expect(t.glow('led')).toBeGreaterThan(0.001);
    t.run(0.3);
    expect(t.glow('led')).toBeLessThan(0.0001);
  });
  it('reads a voltage as 0 to 1023 and writes one', () => {
    const t = new School('from microbit import *\npin2.write_analog(512)\nwhile True:\n    print(pin1.read_analog())\n    sleep(100)', { pot: 'generic/potentiometer' }, ['pot:1 u:GND', 'pot:3 u:3V', 'pot:2 u:P1']).run(0.3);
    const n = Number(t.lines.at(-1));
    expect(n).toBeGreaterThan(400);
    expect(n).toBeLessThan(640);
  });
  it('says what the real board says about pins that the lights use', () => {
    expect(fails('from microbit import *\npin3.write_digital(1)')).toMatchObject({ says: 'ValueError: Pin 3 in display mode', line: 2 });
    expect(prints('from microbit import *\ndisplay.off()\npin3.write_digital(1)\nprint("ok")')).toEqual(['ok']);
    expect(fails('from microbit import *\npin0.write_digital(2)').says).toBe('ValueError: value must be 0 or 1');
    expect(fails('from microbit import *\npin0.write_analog(1024)').says).toBe('ValueError: value must be between 0 and 1023');
    expect(fails('from microbit import *\nprint(pin8.read_analog())').says).toMatch(/^AttributeError: 'MicroBitDigitalPin' object has no attribute 'read_analog'/);
    expect(prints('from microbit import *\nprint(pin0.get_mode())\npin0.write_digital(1)\nprint(pin0.get_mode(), pin3.get_mode(), pin5.get_mode())\npin0.read_digital()\nprint(pin0.get_pull() == pin0.PULL_DOWN, pin0.NO_PULL, pin0.PULL_UP)')[1]).toBe('write_digital display button');
  });
});

describe('what the board feels', () => {
  it('measures in milli-g and knows how it lies', () => {
    const t = new School('from microbit import *\nwhile True:\n    print(accelerometer.get_values(), accelerometer.current_gesture())\n    sleep(200)').run(0.7);
    const at = (i: number) => Number(/\((-?\d+), (-?\d+), (-?\d+)\)/.exec(t.lines.at(-1)!)![i]);
    expect(Math.abs(at(1))).toBeLessThan(60);
    expect(at(3)).toBeLessThan(-900);
    expect(t.lines.at(-1)).toMatch(/face up$/);
    t.sense({ roll: 60 }).run(0.7);
    expect(at(1)).toBeGreaterThan(700);
    expect(t.lines.at(-1)).toMatch(/right$/);
    t.sense({ roll: -60 }).run(0.7);
    expect(t.lines.at(-1)).toMatch(/left$/);
    t.sense({ roll: 180 }).run(0.7);
    expect(t.lines.at(-1)).toMatch(/face down$/);
    t.sense({ roll: 0, pitch: -80 }).run(0.7);
    expect(t.lines.at(-1)).toMatch(/up$/);
    t.sense({ pitch: 80 }).run(0.7);
    expect(t.lines.at(-1)).toMatch(/down$/);
  });
  it('notices when somebody shakes it', () => {
    const t = new School("from microbit import *\nimport random\nwhile True:\n    if accelerometer.was_gesture('shake'):\n        print('shaken')\n    sleep(50)").run(1);
    expect(t.lines).toEqual([]);
    t.sense({ shaking: 1 }).run(1);
    expect(t.lines).toContain('shaken');
  });
  it('remembers the gestures', () => {
    const t = new School("from microbit import *\naccelerometer.current_gesture()\nsleep(3000)\nprint(accelerometer.get_gestures(), accelerometer.is_gesture('left'))").run(0.5);
    t.sense({ roll: -60 }).run(0.6);
    t.run(2);
    expect(t.lines[0]).toBe("('face up', 'left') True");
    expect(fails("from microbit import *\naccelerometer.is_gesture('wave')").says).toBe('ValueError: invalid gesture');
  });
  it('finds the north', () => {
    const t = new School('from microbit import *\ncompass.calibrate()\nwhile True:\n    print(compass.heading())\n    sleep(100)').sense({ heading: 90 }).run(12);
    expect(Math.abs(Number(t.lines.at(-1)) - 90)).toBeLessThan(4);
    t.sense({ heading: 200 }).run(0.5);
    expect(Math.abs(Number(t.lines.at(-1)) - 200)).toBeLessThan(4);
  });
  it('hears loud and quiet', () => {
    const t = new School(`from microbit import *
while True:
    if microphone.was_event(SoundEvent.LOUD):
        print('loud')
    if microphone.was_event(SoundEvent.QUIET):
        print('quiet')
    sleep(50)
`).sense({ loudness: 60 }).run(0.5);
    t.sense({ loudness: 95 }).run(0.5);
    expect(t.lines.at(-1)).toBe('loud');
    t.sense({ loudness: 2 }).run(0.5);
    expect(t.lines.at(-1)).toBe('quiet');
    expect(prints('from microbit import *\nprint(microphone.sound_level())').map(Number)[0]).toBeLessThan(40);
  });
  it('measures its own warmth', () => {
    const t = new School('from microbit import *\nwhile True:\n    print(temperature())\n    sleep(100)').sense({ celsius: 31 }).run(0.3);
    expect(t.lines.at(-1)).toBe('31');
  });
});

describe('time', () => {
  it('sleeps and tells the time', () => {
    const [a, b] = prints('from microbit import *\na = running_time()\nsleep(250)\nprint(running_time() - a)\nfrom microbit import scale\nprint(scale(1023, from_=(0, 1023), to=(0, 9)), scale(30, from_=(0.0, 100.0), to=(0.0, 1.0)))');
    expect(Number(a)).toBe(250);
    expect(b).toBe('9 0.3');
  });
  it('calls functions again and again', () => {
    const t = new School(`from microbit import *
n = 0
@run_every(ms=100)
def tick():
    global n
    n += 1
def tock():
    print('tock', n)
run_every(tock, s=1)
while True:
    sleep(10000)
`).run(2.05);
    expect(t.lines).toHaveLength(2);
    expect(t.lines[0]).toMatch(/^tock (9|10)$/);
    expect(t.lines[1]).toMatch(/^tock (19|20)$/);
  });
  it('ends the program when such a function makes a mistake', () => {
    const t = new School('from microbit import *\n@run_every(ms=100)\ndef tick():\n    print(1 / 0)\nwhile True:\n    sleep(50)\n').run(0.5);
    expect(t.board.problem?.line).toBe(4);
    expect(t.lines.at(-1)).toBe('ZeroDivisionError: divide by zero');
  });
  it('starts again after reset and stops at panic', () => {
    const t = new School("from microbit import *\nprint('start')\nsleep(300)\nreset()").run(1);
    expect(t.lines.filter((l) => l === 'start').length).toBeGreaterThan(1);
    const p = new School('from microbit import *\npanic(42)\nprint("no")').run(0.3);
    expect(p.lights()).toEqual(['00000', '09090', '00000', '09990', '90009']);
    expect(p.run(3).lines).toEqual([]);
    expect(p.notes).toContain('microbit panic');
  });
});
