import { build } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { labels, mismatches, offersAt, pinAt } from '../src/code/links.ts';
import type { Place } from '../src/code/types.ts';
import { apply, desk } from './code-links-place.ts';

const V2 = 'bbc/microbit-v2';
const place = desk(V2, { led: 'generic/led-5mm', r: 'generic/resistor', key: 'generic/push-button-6mm', arm: 'towerpro/sg90', buzz: 'generic/buzzer-passive', knob: 'generic/potentiometer', far: 'generic/hc-sr04p', ring: 'generic/ws2812-ring-12-50mm', oled: 'generic/ssd1306-128x64-i2c' }, [
  ['board.P0', 'r.1'], ['r.2', 'led.A'], ['led.K', 'board.GND'],
  ['board.P8', 'key.1'], ['key.3', 'board.GND'],
  ['board.P1', 'arm.Signal'],
  ['board.P16', 'buzz.+'], ['buzz.-', 'board.GND'],
  ['board.P2', 'knob.2'], ['knob.1', 'board.GND'], ['knob.3', 'board.3V'],
  ['board.P13', 'far.Trig'], ['board.P14', 'far.Echo'], ['far.VCC', 'board.3V'], ['far.GND', 'board.GND'],
  ['board.P15', 'ring.DI'], ['ring.GND', 'board.GND'],
  ['board.P20', 'oled.SDA'], ['board.P19', 'oled.SCL'], ['oled.VCC', 'board.3V'], ['oled.GND', 'board.GND'],
], 'python');

const offers = (text: string, at: Place = place, lang: 'tr' | 'en' = 'en') => {
  const [source, caret] = [text.replace('|', ''), text.indexOf('|')];
  const r = offersAt(source, caret, at, lang);
  return (r?.offers ?? []).map((o) => ({ ...o, code: () => apply(source, o.apply(source, r!.from, r!.to)) }));
};
/** Takes an offer behind `@` and gives the program that comes out. */
function take(text: string, label: string): string {
  const all = offers(text);
  // The list is narrow, so a long line ends in a dot.
  const offer = all.find((o) => (o.label.endsWith('…') && !label.endsWith('…') ? label.startsWith(o.label.slice(0, -1)) : o.label === label));
  if (!offer) throw new Error(`no ${label} in ${all.map((o) => o.label).join(' | ')}`);
  return offer.code();
}
const LOOP = 'while True:\n    @|\n';
const named = (name: string) => LOOP.replace('@', `@${name}`);

describe('the list behind @ on a micro:bit', () => {
  it('names what is wired and what the board has itself', () => {
    const all = offers(LOOP).map((o) => o.label);
    expect(all).toEqual(expect.arrayContaining(['@Servo-motor', '@Display', '@Button-A', '@Button-B', '@Logo', '@Motion', '@Compass', '@Microphone', '@Speaker', '@Light', '@Temperature', '@Radio']));
    expect(offers(LOOP, place, 'tr').map((o) => o.label)).toEqual(expect.arrayContaining(['@Ekran', '@A-düğmesi', '@Hoparlör']));
  });

  it.each([
    ['Display', 'display.show(Image.HEART)', 'from microbit import *\n'],
    ['Button-A', 'if button_a.was_pressed(): …', 'display.show("A")'],
    ['Motion', 'if accelerometer.was_gesture("shake"):', 'Image.SURPRISED'],
    ['Radio', 'radio.send("Hello")', 'radio.config(group=7)\nradio.on()\n'],
    ['Red-LED', 'pin0.write_digital(1)', 'from microbit import *\n'],
    ['Push-button', 'if pin8.read_digital() == 0: …', 'pin8.set_pull(pin8.PULL_UP)\n'],
    ['Servo-motor', 'pin1.write_analog(77)', 'pin1.set_analog_period(20)\n'],
    ['Potentiometer', 'pin2.read_analog()', 'value = pin2.read_analog()'],
  ])('writes the words of its Python: %s', (name, label, more) => {
    const code = take(named(name), label);
    expect(code).toContain(more);
    expect(code).not.toContain('machine');
    expect(build(code, place.item, 'python').problem).toBeUndefined();
  });

  it('only offers lines that the board understands', () => {
    const rows = offers(LOOP).filter((o) => o.label.startsWith('@'));
    let seen = 0;
    for (const row of rows) for (const start of ['', 'from microbit import *\n\n', 'import microbit\n\n'])
      for (const offer of offers(`${start}while True:\n    ${row.label}|\n`)) {
        const code = offer.code();
        expect(build(code, place.item, 'python').problem?.text.en, `${offer.label}\n${code}`).toBeUndefined();
        expect(mismatches(code, place).map((m) => m.text.en), code).toEqual([]);
        seen++;
      }
    expect(seen).toBeGreaterThan(100);
  });

  it('stays with the whole module where the program has that', () => {
    const code = take('import microbit\n\nwhile True:\n    @Display|\n', 'microbit.display.show(microbit.Image.HEART)');
    expect(code).toBe('import microbit\n\nwhile True:\n    microbit.display.show(microbit.Image.HEART)\n');
  });

  it('writes nothing twice', () => {
    const code = 'from microbit import *\nimport radio\n\nradio.config(group=3)\nradio.on()\n\nwhile True:\n    @Radio|\n';
    expect(take(code, 'radio.send("Hello")')).toBe(code.replace('@Radio|', 'radio.send("Hello")'));
  });
});

describe('pins of a micro:bit in a program', () => {
  const code = 'from microbit import *\nLAMP = pin0\nwhile True:\n    LAMP.write_digital(1)\n    print(pin2.read_analog())\n';

  it('are named by what hangs on them', () => {
    expect(labels(code, place).map((l) => l.text.en)).toEqual([expect.stringContaining('LED'), expect.stringContaining('Potentiometer')]);
    expect(pinAt(code, code.indexOf('pin2') + 2, place)).toContainEqual(['board', 'P2']);
  });

  it('are offered by their names', () => {
    const all = offers('from microbit import *\nimport neopixel\nlights = neopixel.NeoPixel(#|, 8)\n');
    expect(all.map((o) => o.label)).toEqual(expect.arrayContaining(['pin0', 'pin13']));
    expect(all.every((o) => o.label.startsWith('pin'))).toBe(true);
  });

  it('are looked at: the wrong one is told', () => {
    const wrong = mismatches('from microbit import *\npin8.read_analog()\n', place);
    expect(wrong.map((m) => m.text.en).join()).toMatch(/pin8/);
    expect(wrong.map((m) => m.text.tr).join()).toMatch(/pin2/);
  });
});
