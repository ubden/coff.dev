import { describe, expect, it } from 'vitest';
import { SENSES } from '@coff/catalog';
import { diskAt, fromBytes, type Language } from '@coff/sketch';
import { applyEdit, planBlock } from '../src/code/blocks.ts';
import { blockOf, ESP32, PICO, placeOf, Play, UNO, wireUp } from './blocks-desk.ts';

/** Ready blocks do what their titles promise: each one alone in an empty program, with its part wired as the guide says. */

const LED = 'genericled5mm';
const BUTTON = 'genericpushbutton6mm';
const KNOB = 'genericpotentiometer';
const BUZZER = 'genericbuzzerpassive';

function play(id: string, board = UNO, language: Language = 'arduino'): Play {
  const block = blockOf(id);
  const wired = wireUp(block, board, language);
  return new Play(wired, applyEdit('', planBlock('', block, {}, placeOf(wired, language), 'en').edit), language);
}
const press = (p: Play, seconds = 0.2) => p.hold(BUTTON, { closed: [0] }).run(seconds).hold(BUTTON, { closed: [] }).run(0.2);
const angle = (p: Play) => p.rig.bench.turn('towerprosg90')!.shows;
const last = (p: Play) => p.text.split('\n').at(-1);
const lights = (p: Play, n: number) => Array.from({ length: n }, (_, i) => (p.lit(`${LED}${i || ''}`, 'A', 0.004) > 1 ? '#' : '.')).join('');
const BOTH = [[UNO, 'arduino'], [ESP32, 'arduino'], [PICO, 'python'], [ESP32, 'python']] as const;

describe('light', () => {
  it.each(BOTH)('blinks on %s in %s', (board, language) => {
    const p = play('blink', board, language);
    expect(p.run(0.2).lit(LED)).toBeLessThan(0.01);
    expect(p.run(0.5).lit(LED)).toBeGreaterThan(1);
    expect(p.run(0.5).lit(LED)).toBeLessThan(0.01);
    expect(p.run(0.5).lit(LED)).toBeGreaterThan(1);
  });
  it('breathes', () => {
    const p = play('fade');
    const seen = [0.48, 0.48, 0.48, 0.48, 0.48].map((s) => p.run(s).lit(LED));
    expect(seen[2]).toBeGreaterThan(seen[1]!);
    expect(seen[1]).toBeGreaterThan(seen[0]!);
    expect(seen[3]).toBeLessThan(seen[2]!);
    expect(seen[4]).toBeLessThan(seen[3]!);
  });
  it('switches the traffic light in the right order', () => {
    const p = play('traffic-light');
    const now = () => ['red', 'yellow', 'green'].filter((c) => p.lit(LED + c) > 1).join(' ');
    expect([p.run(1) && now(), p.run(3.5) && now(), p.run(2) && now(), p.run(3) && now()]).toEqual(['red', 'red yellow', 'green', 'yellow']);
  });
  it('colours all NeoPixel lights', () => {
    const device = play('neopixel-color').run(0.5).rig.wiring.device('adafruitneopixelstick8')!;
    for (const i of ['0', '7']) expect(device.light(i)).toMatchObject({ color: 0x0077ff });
  });
  it.each(BOTH)('follows the knob on %s in %s', (board, language) => {
    const p = play('light-dimmer', board, language).hold(KNOB, { turned: 1 }).run(0.2);
    const full = p.lit(LED);
    expect(full).toBeGreaterThan(1);
    expect(p.hold(KNOB, { turned: 0.1 }).run(0.2).lit(LED)).toBeLessThan(full / 4);
  });
  it('is on while the button is down', () => {
    const p = play('button-light').run(0.1);
    expect(p.lit(LED)).toBeLessThan(0.01);
    expect(p.hold(BUTTON, { closed: [0] }).run(0.1).lit(LED)).toBeGreaterThan(1);
    expect(p.hold(BUTTON, { closed: [] }).run(0.1).lit(LED)).toBeLessThan(0.01);
  });
  it('runs to the end and back', () => {
    const p = play('running-light').run(0.05);
    const seen = Array.from({ length: 9 }, () => (p.run(0.1), lights(p, 5)));
    expect(seen).toEqual(['.#...', '..#..', '...#.', '....#', '...#.', '..#..', '.#...', '#....', '.#...']);
  });
  it('shows a value with more and more lights', () => {
    const p = play('light-bar');
    expect([0, 0.5, 1].map((turned) => lights(p.hold(KNOB, { turned }).run(0.1), 5))).toEqual(['.....', '##...', '#####']);
  });
  it('sends SOS', () => {
    const p = play('sos');
    // Short is 0.2 s, long is 0.6 s: one look in the middle of every 0.2 s.
    const seen = Array.from({ length: 27 }, () => (p.run(0.09), p.lit(LED) > 1 ? '#' : '.') + (p.run(0.09), ''));
    expect(seen.join('')).toBe('#.#.#...###.###.###...#.#.#');
  });
  it('changes the colour', () => {
    const p = play('rgb-led').run(0.05);
    const now = () => ['R', 'G', 'B'].map((leg) => p.lit('genericledrgb5mm', leg));
    const [red, green] = now();
    expect(red).toBeGreaterThan(green! * 5);
    const later = (p.run(1.9), now());
    expect(later[1]).toBeGreaterThan(later[0]! * 5);
  });
  it('fills the lights of a strip with the knob', () => {
    const p = play('neopixel-meter');
    const on = (turned: number) => {
      const strip = p.hold(KNOB, { turned }).run(0.2).rig.wiring.device('adafruitneopixelstick8')!;
      return Array.from({ length: 8 }, (_, i) => strip.light(`${i}`)).filter((l) => l && l.level > 0.01).length;
    };
    expect([on(0), on(0.55), on(1)]).toEqual([0, 4, 8]);
  });
  it('comes on in the dark', () => {
    const p = play('night-light').hold('genericldr5mm', { turned: 1 }).run(0.3);
    expect(p.lit(LED)).toBeLessThan(0.01);
    expect(p.hold('genericldr5mm', { turned: 0 }).run(0.3).lit(LED)).toBeGreaterThan(1);
  });
});

describe('sound', () => {
  it.each(BOTH)('beeps once on %s in %s', (board, language) => {
    const p = play('beep', board, language);
    expect(p.run(0.08).rig.bench.sound(BUZZER)?.hertz).toBeCloseTo(1000, -1);
    expect(p.run(0.4).rig.bench.sound(BUZZER)?.hertz).toBeUndefined();
  });
  it('plays the notes of the melody', () => {
    const p = play('melody');
    expect([0.1, 0.2, 0.2].map((s) => Math.round(p.run(s).rig.bench.sound(BUZZER)?.hertz ?? 0))).toEqual([262, 294, 330]);
  });
  it('plays only while the button is down', () => {
    const p = play('button-tone').run(0.1);
    expect(p.rig.bench.sound(BUZZER)?.hertz).toBeUndefined();
    expect(p.hold(BUTTON, { closed: [0] }).run(0.2).rig.bench.sound(BUZZER)?.hertz).toBeCloseTo(440, 0);
    expect(p.hold(BUTTON, { closed: [] }).run(0.2).rig.bench.sound(BUZZER)?.hertz).toBeUndefined();
  });
});

describe('sounds that go on', () => {
  const hertz = (p: Play) => p.rig.bench.sound(BUZZER)?.hertz ?? 0;
  it('goes up and down', () => {
    const p = play('siren');
    const [low, high, back] = [0.1, 0.4, 0.4].map((s) => hertz(p.run(s)));
    expect(high).toBeGreaterThan(low! + 250);
    expect(back).toBeLessThan(high! - 250);
  });
  it('is high in the light and low in the dark', () => {
    const p = play('light-tone');
    const dark = hertz(p.hold('genericldr5mm', { turned: 0 }).run(0.2));
    expect(hertz(p.hold('genericldr5mm', { turned: 1 }).run(0.2))).toBeGreaterThan(dark + 800);
  });
});

describe('displays', () => {
  it.each([
    ['oled-text', 'genericssd1306128x64i2c', UNO, 'arduino'],
    ['oled-text', 'genericssd1306128x64i2c', PICO, 'python'],
    ['lcd-text', 'genericlcd1602i2c', UNO, 'arduino'],
    ['lcd-text', 'genericlcd1602i2c', ESP32, 'python'],
    ['lcd-parallel', 'genericlcd1602parallel', UNO, 'arduino'],
    ['tft-st7735', 'adafruitst7735tft18', UNO, 'arduino'],
    ['tft-st7789', 'adafruitst7789tft13', ESP32, 'arduino'],
    ['tft-ili9341', 'adafruitili9341tft22', ESP32, 'arduino'],
  ] as const)('%s writes on %s', (id, uid, board, language) => {
    expect(play(id, board, language).run(1.5).dots(uid)).toBeGreaterThan(150);
  });
  it('the bar grows with the knob', () => {
    const p = play('oled-value').hold(KNOB, { turned: 0.1 }).run(0.5);
    const small = p.dots('genericssd1306128x64i2c');
    expect(p.hold(KNOB, { turned: 0.9 }).run(0.5).dots('genericssd1306128x64i2c')).toBeGreaterThan(small + 200);
  });
});

describe('digits and dots', () => {
  it('counts on seven lines', () => {
    const p = play('seven-segment');
    const lines = () => [...'abcdefg'].filter((leg) => p.lit('kingbrightsc5611', leg) > 0.5).join('');
    expect([p.run(0.5) && lines(), p.run(0.9) && lines(), p.run(0.9) && lines()]).toEqual(['abcdef', 'bc', 'abdeg']);
  });
  it('moves one light through the eight of the chip', () => {
    const p = play('shift-register').run(0.2);
    const lit = () => [...'ABCDEFGH'].filter((q) => p.lit(`texasinstrumentssn74hc595nl${q}`, 'A', 0.004) > 1).join('');
    expect([lit(), p.run(0.118) && lit(), p.run(0.118) && lit()]).toEqual(['A', 'B', 'C']);
  });
});

describe('sensing', () => {
  it.each(BOTH)('switches with each press on %s in %s', (board, language) => {
    const p = play('button-toggle', board, language).run(0.2);
    const seen = [p.lit(LED) > 1];
    for (let i = 0; i < 3; i++) seen.push(press(p).lit(LED) > 1);
    expect(seen).toEqual([false, true, false, true]);
  });
  it.each(BOTH)('counts presses on %s in %s', (board, language) => {
    const p = play('button-count', board, language).run(0.2);
    for (let i = 0; i < 3; i++) press(p);
    expect(p.text.split('\n').at(-1)).toBe('Presses: 3');
  });
  it('tells a short press from a long one', () => {
    const p = play('button-long').run(0.2);
    expect(press(press(p), 1.2).text).toBe('Short press\nLong press');
  });
  it('notices a press in an interrupt', () => {
    expect(press(play('button-interrupt').run(0.5)).text).toBe('The button was pressed');
  });
  it.each(BOTH)('measures the distance on %s in %s', (board, language) => {
    const p = play('distance', board, language).sense('generichcsr04', { centimetres: 80 }).run(0.5);
    expect(Number(/(\d+)$/.exec(p.text)![1])).toBeGreaterThan(77);
    expect(Number(/(\d+)$/.exec(p.text)![1])).toBeLessThan(83);
  });
  it('reads warmth', () => {
    expect(play('dht').sense('aosongdht22', { celsius: 31 }).run(4.2).text).toContain('Temperature: 31.0');
    expect(play('ds18b20').sense('analogdevicesds18b20', { celsius: 12 }).run(3.2).text).toMatch(/12\.0$/);
    expect(play('bme280').sense('genericbme280module', { celsius: 28 }).run(4.2).text).toContain('28.0');
  });
  it('reads knob, light and key', () => {
    expect(play('potentiometer').hold(KNOB, { turned: 1 }).run(0.5).text).toMatch(/100$/);
    const p = play('ldr').hold('genericldr5mm', { turned: 0 }).run(0.5);
    const dark = Number(/(\d+)$/.exec(p.text)![1]);
    expect(Number(/(\d+)$/.exec(p.hold('genericldr5mm', { turned: 1 }).run(0.5).text)![1])).toBeGreaterThan(dark + 300);
    expect(play('keypad').run(0.2).hold('generickeypad4x4', { closed: [5] }).run(0.2).hold('generickeypad4x4', { closed: [] }).run(0.2).text).toBe('Key: 5');
    expect(play('rfid').run(0.3).sense('genericrfidrc522', { card: 1 }).run(0.5).text).toBe('Card: DE AD BE EF');
  });
});

describe('more sensors', () => {
  it.each([
    ['bh1750', 'genericbh1750gy302', { lux: 800 }, /^Light lx: (\d+)$/, 790, 810],
    ['lm35', 'texasinstrumentslm35dz', { celsius: 40 }, /^Temperature: ([\d.]+)$/, 39, 41],
    ['tmp36', 'analogdevicestmp36gt9z', { celsius: 5 }, /^Temperature: ([\d.]+)$/, 4, 6],
    ['laser-distance', 'pololuvl53l0xcarrier', { centimetres: 60 }, /^Distance mm: (\d+)$/, 590, 610],
    ['infrared-thermometer', 'genericgy906', { target: 80 }, /^Object: ([\d.]+) Room/, 79, 81],
  ] as const)('%s reads what is there', (id, uid, around, words, from, to) => {
    const p = play(id).sense(uid, around).run(3.05);
    const found = Number(words.exec(p.text.split('\n').at(-2)!)?.[1]);
    expect(found).toBeGreaterThanOrEqual(from);
    expect(found).toBeLessThanOrEqual(to);
  });
  it('knows wet earth from dry', () => {
    const moisture = (value: number) => Number(/^Moisture %: (\d+) Measured: \d+$/m.exec(play('soil').sense('dfrobotsen0193', { moisture: value }).run(1).text)![1]);
    expect(moisture(5)).toBeLessThan(20);
    expect(moisture(95)).toBeGreaterThan(80);
  });
  it('says it once when somebody comes', () => {
    const p = play('pir').sense('generichcsr501', { motion: 0 }).run(1);
    const before = p.text;
    expect(p.sense('generichcsr501', { motion: 1 }).run(1).text.slice(before.length).trim().split('\n')).toHaveLength(1);
  });
  it('counts the clicks of a knob without an end', () => {
    const p = play('encoder').run(0.2);
    for (let i = 1; i <= 4; i++) p.sense('genericrotaryencoderky040', { notches: i }).run(0.1);
    expect(last(p)).toBe('4');
    for (let i = 3; i >= 2; i--) p.sense('genericrotaryencoderky040', { notches: i }).run(0.1);
    expect(last(p)).toBe('2');
  });
  it('hears a clap', () => {
    const clap = (p: Play) => p.sense('genericsoundsensorky037', { loudness: 100 }).run(0.05).sense('genericsoundsensorky037', { loudness: 0 }).run(0.5);
    const p = play('clap').sense('genericsoundsensorky037', { loudness: 0 }).run(0.5);
    expect(p.lit(LED)).toBeLessThan(0.01);
    expect(clap(p).lit(LED)).toBeGreaterThan(1);
    expect(clap(p).lit(LED)).toBeLessThan(0.01);
  });
  it('reads the keys of a remote control', () => {
    const p = play('ir-remote').run(0.2);
    p.sense('vishaytsop38238', { remote: SENSES.remote.buttons.indexOf('1') + 1 }).run(0.5).sense('vishaytsop38238', { remote: 0 }).run(0.2);
    expect(p.text).toBe('Key: 12');
  });
  it('opens with the right code only', () => {
    const type = (p: Play, keys: number[]) => {
      for (const k of keys) p.hold('generickeypad4x4', { closed: [k] }).run(0.15).hold('generickeypad4x4', { closed: [] }).run(0.15);
      return last(p);
    };
    // The keys stand in rows of four: 1 2 3 A, 4 5 6 B, 7 8 9 C, * 0 # D.
    expect(type(play('keypad-code').run(0.2), [0, 0, 14])).toBe('The code is wrong');
    expect(type(play('keypad-code').run(0.2), [1, 5, 9, 13, 14])).toBe('The code is right');
  });
  it('opens with a card', () => {
    const p = play('rfid-key').run(0.3);
    expect(p.lit(LED)).toBeLessThan(0.01);
    expect(p.sense('genericrfidrc522', { card: 1 }).run(0.5).lit(LED)).toBeGreaterThan(1);
  });
  it('says when a door opens and shuts', () => {
    const p = play('door').run(0.3);
    p.hold('genericreedswitch', { closed: [0] }).run(0.3);
    expect(last(p)).toBe('The door is shut');
    expect(last(p.hold('genericreedswitch', { closed: [] }).run(0.3))).toBe('The door is open');
  });
});

describe('moving', () => {
  it.each(BOTH)('turns the servo to 90 degrees on %s in %s', (board, language) => {
    expect(Math.abs(angle(play('servo', board, language).run(1)) - 90)).toBeLessThan(6);
  });
  it.each(BOTH)('the servo follows the knob on %s in %s', (board, language) => {
    const p = play('servo-knob', board, language).hold(KNOB, { turned: 1 }).run(1);
    expect(angle(p)).toBeGreaterThan(170);
    expect(angle(p.hold(KNOB, { turned: 0 }).run(1))).toBeLessThan(10);
  });
  it('sweeps', () => {
    const p = play('servo-sweep');
    const seen = [0.9, 0.9, 0.9, 1.5].map((s) => angle(p.run(s)));
    expect(seen[1]).toBeGreaterThan(seen[0]! + 30);
    expect(seen[2]).toBeGreaterThan(seen[1]! + 30);
    expect(seen[3]).toBeLessThan(seen[2]!);
  });
  it.each(['motor-l298n', 'motor-tb6612', 'motor-drv8833'])('%s turns forward, stops and turns back', (id) => {
    const p = play(id);
    const uid = p.rig.bench.project.items.find((x) => /motor/.test(x.item) && !/driver|module/.test(x.item))!.uid;
    const ahead = p.run(1).perMinute(uid);
    expect(ahead).toBeGreaterThan(100);
    expect(Math.abs(p.run(2.5).perMinute(uid))).toBeLessThan(ahead / 10);
    expect(p.run(1.5).perMinute(uid)).toBeLessThan(-100);
  });
  it.each(['stepper-uln2003', 'stepper-a4988'])('%s makes steps', (id) => {
    const p = play(id);
    const uid = p.rig.bench.project.items.find((x) => /motor|28byj|17hs/.test(x.item) || x.uid.endsWith('m'))!.uid;
    p.run(0.6);
    const a = p.turn(uid);
    expect(Math.abs(p.run(0.3).turn(uid) - a)).toBeGreaterThan(5);
  });
});

describe('more that moves and switches', () => {
  it('opens while the button is down', () => {
    const p = play('servo-button').run(0.5);
    expect(angle(p)).toBeLessThan(8);
    expect(Math.abs(angle(p.hold(BUTTON, { closed: [0] }).run(1)) - 90)).toBeLessThan(6);
  });
  it('gives a motor as much power as the knob says', () => {
    const p = play('mosfet');
    const speed = (turned: number) => p.hold(KNOB, { turned }).run(1.5).perMinute('genericirf520modulem');
    const full = speed(1);
    expect(full).toBeGreaterThan(500);
    expect(speed(0.2)).toBeLessThan(full * 0.85);
    expect(speed(0)).toBeLessThan(full / 10);
  });
  it('drives with both wheels, then turns on the spot', () => {
    const p = play('robot-drive').run(1.5);
    const wheels = () => ['m', 'n'].map((m) => Math.sign(Math.round(p.perMinute(`genericl298nmodule${m}`) / 20)));
    expect(wheels()).toEqual([1, 1]);
    p.run(1.2);
    expect(wheels()).toEqual([1, -1]);
  });
});

describe('time, logic and radio', () => {
  it('runs through its states', () => {
    expect(play('state-machine').run(6.5).text).toBe('State: 1\nState: 2\nState: 0');
  });
  it('does its two jobs in their own rhythm', () => {
    const lines = play('two-tasks').run(6.1).text.split('\n');
    const fast = lines.filter((l) => l.includes('fast')).length;
    const slow = lines.filter((l) => l.includes('slow')).length;
    expect(slow).toBeGreaterThan(0);
    expect(fast).toBeGreaterThan(slow * 2);
  });
  it('does its job once a second, and another one only once', () => {
    expect(play('timer-millis').run(3.1).text.split('\n')).toHaveLength(3);
    expect(play('once-after').run(4.9).text).toBe('');
    expect(play('once-after').run(9).text).toBe('Five seconds are over');
  });
  it('counts down and measures the time', () => {
    expect(play('countdown').run(3.1).text).toBe('9\n8\n7');
    const p = press(play('stopwatch').run(0.2)).run(1.6);
    expect(Number(/Time: ([\d.]+)$/.exec(press(p).text)![1])).toBeCloseTo(2, 1);
  });
  it('keeps the smallest and the largest value', () => {
    const p = play('min-max').run(0.1);
    for (const turned of [0.2, 0.9, 0.5]) p.hold('knob', { turned }).run(0.1);
    const [low, high] = /smallest (\d+), largest (\d+)$/.exec(p.text)!.slice(1).map(Number);
    expect(low).toBeLessThan(230);
    expect(high).toBeGreaterThan(900);
  });
  it('throws a dice from 1 to 6', () => {
    const thrown = play('dice').run(40).text.match(/\d+/g)!.map(Number);
    expect(thrown.length).toBeGreaterThan(15);
    expect(Math.min(...thrown)).toBeGreaterThanOrEqual(1);
    expect(Math.max(...thrown)).toBeLessThanOrEqual(6);
  });
  it('sends a message through the air every second', () => {
    expect(play('espnow-send', ESP32).run(4.5).text).toMatch(/Sent: 4$/);
  });
  it('writes what it is told to a file', () => {
    const { net } = play('file-log', PICO, 'python').run(16).rig;
    expect(new TextDecoder().decode(diskAt(net, 'u')!.read('log.csv'))).toMatch(/^(\d+,\d+\n){3}$/);
  });
  it('does not switch between its two limits', () => {
    const p = play('hysteresis').hold('knob', { turned: 0.5 }).run(0.2);
    expect(p.text).toBe('');
    expect(p.hold('knob', { turned: 0.7 }).run(0.2).hold('knob', { turned: 0.5 }).run(0.2).text).toBe('On');
    expect(p.hold('knob', { turned: 0.3 }).run(0.2).text).toBe('On\nOff');
  });
  it('takes orders and numbers', () => {
    const p = play('serial-menu').run(0.2);
    p.board.send('1');
    expect(p.run(0.2).text).toMatch(/On$/);
    const q = play('read-number').run(0.2);
    q.board.send('21');
    expect(q.run(0.2).text).toMatch(/Twice as much: 42$/);
  });
  it.each(['arduino', 'python'] as const)('switches the light from the phone in %s', (language) => {
    const p = play('web-switch', ESP32, language).run(4);
    const { net } = p.rig;
    let now = 4;
    const ask = (address: string): string => {
      const x = net.ask(net.phone, { address }, now);
      for (let i = 0; i < 400 && !x.look(now).done; i++) p.run(0.01), (now += 0.01);
      return fromBytes(x.reader.body);
    };
    net.joins(net.phone, 'Coff-WiFi', 'coffcoff', now, 1);
    p.run(1.2);
    now += 1.2;
    const { address } = net.pages(net.phone, now)[0]!;
    expect(ask(address)).toContain('light is off');
    expect(p.lit(LED)).toBeLessThan(0.01);
    now += 0.02;
    ask(`${address}switch`);
    expect(p.lit(LED)).toBeGreaterThan(1);
  });
  it('wakes up again and again', () => {
    expect(play('deep-sleep', ESP32).run(22).text).toBe('Woken up: 1\nWoken up: 2\nWoken up: 3');
  });
});
