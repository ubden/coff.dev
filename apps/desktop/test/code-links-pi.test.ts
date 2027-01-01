import { build } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { labels, mismatches, offersAt } from '../src/code/links.ts';
import type { Place } from '../src/code/types.ts';
import { apply, desk } from './code-links-place.ts';

const PI = 'raspberry-pi/4-model-b';
const place = desk(PI, { led: 'generic/led-5mm', r: 'generic/resistor', key: 'generic/push-button-6mm', arm: 'towerpro/sg90' }, [
  ['board.GPIO17', 'r.1'], ['r.2', 'led.A'], ['led.K', 'board.GND1'],
  ['board.GPIO22', 'key.1'], ['key.3', 'board.GND1'],
  ['board.GPIO18', 'arm.Signal'],
], 'python');

/** Takes an offer behind `@` and gives the program that comes out. */
function take(text: string, label: string, at: Place = place): string {
  const [source, caret] = [text.replace('|', ''), text.indexOf('|')];
  const r = offersAt(source, caret, at, 'en');
  const offer = r?.offers.find((o) => o.label === label);
  if (!offer) throw new Error(`no ${label} in ${r?.offers.map((o) => o.label).join(' | ')}`);
  return apply(source, offer.apply(source, r!.from, r!.to));
}
const LOOP = 'while True:\n    @|\n';

describe('parts beside a Raspberry Pi', () => {
  it.each([
    ['LED', 'led.toggle()', 'from gpiozero import LED\n', 'led = LED(17)'],
    ['Button', 'if button.is_pressed: …', 'from gpiozero import Button\n', 'button = Button(22)'],
    ['Servo', 'arm.angle = 90', 'from gpiozero import AngularServo\n', 'arm = AngularServo(18, min_angle=0'],
  ])('are used with gpiozero: %s', (name, label, include, top) => {
    const code = take(LOOP.replace('@', `@${name}`), label);
    expect(code).toContain(include);
    expect(code).toContain(top);
    expect(code).not.toContain('machine');
    expect(build(code, place.item, 'python').problem).toBeUndefined();
    expect(mismatches(code, place).map((m) => m.text.en)).toEqual([]);
  });

  it('are known again when the program has them already', () => {
    const code = 'from gpiozero import LED\n\nlamp = LED(17)\n\nwhile True:\n    @led|\n';
    const out = take(code, 'lamp.on()');
    expect(out).toBe(code.replace('@led|', 'lamp.on()'));
  });

  it('are named behind the pins', () => {
    expect(labels('from gpiozero import LED\nled = LED(17)\n', place).map((l) => l.text.en)).toEqual([expect.stringContaining('LED')]);
  });

  it('are used with RPi.GPIO where the program has it', () => {
    const code = 'import RPi.GPIO as GPIO\n\nGPIO.setmode(GPIO.BCM)\nGPIO.setup(17, GPIO.OUT)\n\nwhile True:\n    @|\n';
    const lit = take(code.replace('@', '@LED'), 'GPIO.output(17, GPIO.HIGH)');
    expect(lit).toBe(code.replace('@|', 'GPIO.output(17, GPIO.HIGH)'));
    const pressed = take(code.replace('@', '@Button'), 'if GPIO.input(22) == GPIO.LOW: …');
    expect(pressed).toContain('GPIO.setup(22, GPIO.IN, pull_up_down=GPIO.PUD_UP)\n');
    expect(pressed).not.toContain('gpiozero');
    expect(build(pressed, place.item, 'python').problem).toBeUndefined();
  });

  it('are not looked for behind the numbers of the header', () => {
    expect(mismatches('import RPi.GPIO as GPIO\nGPIO.setmode(GPIO.BOARD)\nGPIO.setup(22, GPIO.OUT)\n', place)).toEqual([]);
  });

  it('are not mixed up without a word', () => {
    const wrong = mismatches('from gpiozero import Button\nkey = Button(17)\n', place);
    expect(wrong.map((m) => m.text.en).join()).toMatch(/22|LED/);
  });
});
