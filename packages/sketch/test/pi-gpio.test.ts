import { expect, test } from 'vitest';
import { isPulse } from '@coff/project';
import { BUTTON, fails, PI4, PI5, prints, Trial } from './pi.ts';

/** RPi.GPIO on real boards. */

const LED = { r: 'generic/resistor', led: 'generic/led-5mm' };
const LED_WIRES = ['u:GPIO17 r:1', 'r:2 led:A', 'led:K u:GND1'];
const KEY_WIRES = ['u:GPIO27 k:1', 'k:3 u:GND2'];
const HEAD = 'import RPi.GPIO as GPIO\nimport time\nGPIO.setmode(GPIO.BCM)\n';

test('blinks by the number of the chip and by the place in the header', () => {
  for (const [mode, pin] of [['BCM', 17], ['BOARD', 11]]) {
    const t = new Trial({ u: PI4, ...LED }, LED_WIRES, `import RPi.GPIO as GPIO\nfrom time import sleep\nGPIO.setmode(GPIO.${mode})\nGPIO.setup(${pin}, GPIO.OUT)\nwhile True:\n    GPIO.output(${pin}, True)\n    sleep(0.5)\n    GPIO.output(${pin}, GPIO.LOW)\n    sleep(0.5)\n`).run(0.3);
    expect(t.glow('led')).toBeGreaterThan(5);
    expect(t.run(0.5).glow('led')).toBeLessThan(0.1);
    expect(t.run(0.5).glow('led')).toBeGreaterThan(5);
  }
});

test('the pin stays as it is after the end, and cleanup lets it go', () => {
  const program = `${HEAD}GPIO.setup(17, GPIO.OUT, initial=GPIO.HIGH)\ntime.sleep(0.2)\n`;
  expect(new Trial({ u: PI4, ...LED }, LED_WIRES, program).run(0.5).glow('led')).toBeGreaterThan(5);
  const t = new Trial({ u: PI4, ...LED }, LED_WIRES, `${program}GPIO.cleanup()\nprint(GPIO.getmode())`).run(0.5);
  expect(t.glow('led')).toBeLessThan(0.1);
  expect(t.lines).toEqual(['None']);
});

test('reads a button with the resistor of the chip', () => {
  const t = new Trial({ u: PI4, k: BUTTON }, KEY_WIRES, `${HEAD}GPIO.setup(27, GPIO.IN, pull_up_down=GPIO.PUD_UP)\nwhile True:\n    print(GPIO.input(27))\n    time.sleep(0.1)\n`).run(0.35);
  expect(new Set(t.lines)).toEqual(new Set(['1']));
  t.press('k').run(0.3);
  expect(t.lines.at(-1)).toBe('0');
});

test('lists of pins, and what the functions of a pin are called', () => {
  expect(prints(`${HEAD}pins = [5, 6, 13]\nGPIO.setup(pins, GPIO.OUT)\nGPIO.output(pins, (1, 0, 1))\nprint([GPIO.input(p) for p in pins])\nGPIO.output(pins, 0)\nprint([GPIO.input(p) for p in pins], GPIO.gpio_function(5) == GPIO.OUT, GPIO.gpio_function(20) == GPIO.IN)\nprint(GPIO.VERSION, GPIO.RPI_INFO['P1_REVISION'], GPIO.RPI_INFO['TYPE'], GPIO.HIGH, GPIO.BCM, GPIO.PUD_UP)`)).toEqual(['[1, 0, 1]', '[0, 0, 0] True True', '0.7.1 3 Pi 4 Model B 1 11 22']);
});

test('events come from a thread of their own, and bouncetime swallows those that follow too soon', () => {
  const t = new Trial({ u: PI4, k: BUTTON }, KEY_WIRES, `${HEAD}GPIO.setup(27, GPIO.IN, pull_up_down=GPIO.PUD_UP)\ndef pressed(channel):\n    print("pressed", channel)\nGPIO.add_event_detect(27, GPIO.FALLING, callback=pressed, bouncetime=300)\nwhile True:\n    time.sleep(1)\n`).run(0.2);
  t.press('k').run(0.05).press('k', false).run(0.05).press('k').run(0.1);
  expect(t.lines).toEqual(['pressed 27']);
  t.press('k', false).run(0.4).press('k').run(0.1);
  expect(t.lines).toEqual(['pressed 27', 'pressed 27']);
});

test('wait_for_edge and event_detected', () => {
  const t = new Trial({ u: PI4, k: BUTTON }, KEY_WIRES, `${HEAD}GPIO.setup(27, GPIO.IN, pull_up_down=GPIO.PUD_UP)\nprint(GPIO.wait_for_edge(27, GPIO.FALLING, timeout=100))\nprint(GPIO.wait_for_edge(27, GPIO.FALLING))\nGPIO.add_event_detect(27, GPIO.RISING)\ntime.sleep(0.3)\nprint(GPIO.event_detected(27), GPIO.event_detected(27))\n`).run(0.2);
  expect(t.lines).toEqual(['None']);
  t.press('k').run(0.1);
  expect(t.lines).toEqual(['None', '27']);
  t.press('k', false).run(0.4);
  expect(t.lines.at(-1)).toBe('True False');
});

test('a mistake in a callback is printed, and the next event comes all the same', () => {
  const t = new Trial({ u: PI4, k: BUTTON }, KEY_WIRES, `${HEAD}GPIO.setup(27, GPIO.IN, pull_up_down=GPIO.PUD_UP)\ndef pressed(channel):\n    print("one")\n    print(1 / 0)\nGPIO.add_event_detect(27, GPIO.FALLING, callback=pressed)\nwhile True:\n    time.sleep(1)\n`).run(0.1);
  t.press('k').run(0.1).press('k', false).run(0.1).press('k').run(0.1);
  expect(t.lines.filter((l) => l === 'one')).toHaveLength(2);
  expect(t.text).toContain('ZeroDivisionError: division by zero');
  expect(t.board.problem).toBeUndefined();
  expect(t.notes).toContain('mishap 7');
});

test('PWM of a thread is slower than asked for, more so when it is fast', () => {
  const wave = (hertz: number, duty: number) => {
    const t = new Trial({ u: PI4, ...LED }, LED_WIRES, `${HEAD}GPIO.setup(17, GPIO.OUT)\np = GPIO.PWM(17, ${hertz})\np.start(${duty})\ntime.sleep(9)\n`).run(0.1);
    const hand = t.hand('GPIO17');
    return { ...(isPulse(hand) ? hand : { duty: hand, hertz: 0 }), notes: t.notes };
  };
  const servo = wave(50, 7.5);
  // 1.5 ms and 50 us in 20.1 ms.
  expect(servo.hertz).toBeCloseTo(49.75, 1);
  expect(servo.duty).toBeCloseTo(0.0771, 3);
  expect(wave(1000, 50).hertz).toBeCloseTo(909, 0);
  expect(wave(10000, 50)).toMatchObject({ hertz: 5000, notes: ['pwm 17'] });
  expect(wave(100, 0).duty).toBe('low');
  expect(wave(100, 100).duty).toBe('high');
});

test('ChangeDutyCycle makes the light brighter, stop ends it', () => {
  const t = new Trial({ u: PI4, ...LED }, LED_WIRES, `${HEAD}GPIO.setup(17, GPIO.OUT)\np = GPIO.PWM(17, 100)\np.start(10)\ntime.sleep(0.3)\np.ChangeDutyCycle(90)\ntime.sleep(0.3)\np.stop()\ntime.sleep(1)\n`).run(0.2);
  const dark = t.glow('led')!;
  expect(t.run(0.2).glow('led')).toBeGreaterThan(dark * 2);
  expect(t.run(0.2).glow('led')).toBeLessThan(0.1);
});

test('a second PWM is refused as long as somebody holds the first', () => {
  const start = `${HEAD}GPIO.setup(17, GPIO.OUT)\n`;
  expect(fails(`${start}p = GPIO.PWM(17, 50)\nq = GPIO.PWM(17, 50)`)).toMatchObject({ says: 'RuntimeError: A PWM object already exists for this GPIO channel', line: 6 });
  expect(prints(`${start}def turn():\n    p = GPIO.PWM(17, 50)\n    p.start(5)\nturn()\nturn()\nprint("ok")`)).toEqual(['ok']);
});

test('says what Python says, and what to do', () => {
  expect(fails('import RPi.GPIO as GPIO\nGPIO.setup(17, GPIO.OUT)')).toMatchObject({ says: 'RuntimeError: Please set pin numbering mode using GPIO.setmode(GPIO.BOARD) or GPIO.setmode(GPIO.BCM)', en: expect.stringContaining('GPIO.setmode(GPIO.BCM)') });
  expect(fails(`${HEAD}GPIO.setup(40, GPIO.OUT)`)).toMatchObject({ says: 'ValueError: The channel sent is invalid on a Raspberry Pi', line: 4 });
  expect(fails('import RPi.GPIO as GPIO\nGPIO.setmode(GPIO.BOARD)\nGPIO.setup(17, GPIO.OUT)').en).toContain('If you mean GPIO17, write 11');
  expect(fails(`${HEAD}GPIO.output(17, 1)`).says).toBe('RuntimeError: The GPIO channel has not been set up as an OUTPUT');
  expect(fails(`${HEAD}GPIO.input(17)`).says).toBe('RuntimeError: You must setup() the GPIO channel first');
  expect(fails(`${HEAD}GPIO.setmode(GPIO.BOARD)`).says).toBe('ValueError: A different mode has already been set!');
  expect(fails(`${HEAD}GPIO.setup(17, GPIO.IN)\nGPIO.add_event_detect(17, GPIO.FALLING)\nGPIO.add_event_detect(17, GPIO.RISING)`).says).toBe('RuntimeError: Conflicting edge detection already enabled for this GPIO channel');
  expect(fails(`${HEAD}GPIO.setup(17, GPIO.OUT)\np = GPIO.PWM(17, 50)\np.start(120)`).says).toBe('ValueError: dutycycle must have a value from 0.0 to 100.0');
});

test('prints its warnings, and setwarnings(False) stops them', () => {
  const pull = 'GPIO.setup(3, GPIO.IN, pull_up_down=GPIO.PUD_UP)';
  expect(prints(`${HEAD}${pull}`)).toEqual(['/home/pi/main.py:4: RuntimeWarning: A physical pull up resistor is fitted on this channel!', `  ${pull}`]);
  expect(prints(`${HEAD}GPIO.setwarnings(False)\n${pull}`)).toEqual([]);
  expect(prints('import RPi.GPIO as GPIO\nGPIO.cleanup()')[0]).toBe('/home/pi/main.py:2: RuntimeWarning: No channels have been set up yet - nothing to clean up!  Try cleaning up at the end of your program instead!');
});

test('GPIO2 is held up by the board, whatever the program chooses', () => {
  expect(prints(`${HEAD}GPIO.setwarnings(False)\nGPIO.setup([2, 4], GPIO.IN, pull_up_down=GPIO.PUD_DOWN)\nprint(GPIO.input(2), GPIO.input(4))`)).toEqual(['1 0']);
});

test('a program that ends while it waits for events hears why nothing happens', () => {
  const r = fails(`${HEAD}GPIO.setup(17, GPIO.IN, pull_up_down=GPIO.PUD_UP)\nGPIO.add_event_detect(17, GPIO.FALLING, callback=print)\n`);
  expect(r.notes).toContain('ended');
});

test('says that a Raspberry Pi 5 needs another package for it', () => {
  expect(new Trial({ u: PI5 }, [], `${HEAD}GPIO.setup(17, GPIO.OUT)`).run(0.1).notes).toContain('gpio 5');
});

test('the pins start with the resistors of the chip', () => {
  const t = new Trial({ u: PI4 }, [], 'pass').run(0.05);
  expect([t.hand('GPIO4'), t.hand('GPIO17')]).toEqual(['up', 'down']);
});

test('PWM ends with the object, also when a function forgets it', () => {
  const t = new Trial({ u: PI4, ...LED }, LED_WIRES, `${HEAD}GPIO.setup(17, GPIO.OUT)
def show():
    p = GPIO.PWM(17, 100)
    p.start(100)
    time.sleep(0.3)
show()
show()
time.sleep(9)`).run(0.2);
  expect(t.glow('led')).toBeGreaterThan(1);
  expect(t.run(0.6).glow('led')).toBeLessThan(0.1);
});

test('an input of another library is no pin in use', () => {
  expect(prints('import RPi.GPIO as GPIO\nfrom gpiozero import Button, LED\na = Button(17)\nb = LED(27)\nGPIO.setmode(GPIO.BCM)\nGPIO.setup(17, GPIO.IN)\nprint("quiet")\nGPIO.setup(27, GPIO.OUT)').map((l) => l.replace(/^.*?: /, ''))).toEqual(['quiet', 'RuntimeWarning: This channel is already in use, continuing anyway.  Use GPIO.setwarnings(False) to disable warnings.', '  GPIO.setup(27, GPIO.OUT)']);
});
