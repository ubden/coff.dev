import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { chipsAboard, type Item } from '@coff/catalog';
import { Bench, fitPart } from '@coff/project';
import { build, Rig } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { mismatches, offersAt } from '../src/code/links.ts';
import type { Offer, Place } from '../src/code/types.ts';
import { apply, desk, itemOf } from './code-links-place.ts';

/** Behind @ stand the things on the board itself too: its display, its keys, the chips inside. */

const root = resolve(import.meta.dirname, '../../..');
const BOARDS = readdirSync(resolve(root, 'boards')).flatMap((brand) => readdirSync(resolve(root, 'boards', brand)).map((name) => `${brand}/${name}`)).filter((id) => itemOf(id).aboard);
/** The boards with this chip. */
const having = (as: string): string[] => BOARDS.filter((id) => chipsAboard(itemOf(id)).some((c) => c.works.as === as));
/** Those with a display that shows words. */
const SCREENS = BOARDS.filter((id) => chipsAboard(itemOf(id)).some((c) => c.item.drawing.some((s) => s.use === 'screen')));
const EMPTY = 'void setup() {\n}\n\nvoid loop() {\n  @\n}\n';
const SNAKE = 'while True:\n    @\n';
const BEGINS = 'void setup() {\n  @\n}\n\nvoid loop() {\n}\n';

/** What the list has for these words, and the program after a choice. */
function behind(place: Place, source: string, words = '@'): { offers: Offer[]; write: (o: Offer) => string } {
  const text = source.replace('@', words);
  const at = source.indexOf('@') + words.length;
  const r = offersAt(text, at, place, 'en', []);
  return { offers: r?.offers ?? [], write: (o) => apply(text, o.apply(text, r!.from, r!.to)) };
}
/** One row for each thing on the board. */
function rows(place: Place, source: string): string[] {
  const { offers } = behind(place, source);
  return offers.every((o) => o.more) ? offers.map((o) => o.label) : ['@'];
}
const of = (board: string, words: string, say: string, source = EMPTY): string => {
  const { offers, write } = behind(desk(board, {}, []), source, words);
  return write(offers.find((o) => o.detail?.en === say)!);
};
function run(place: Place, source: string, seconds = 1) {
  const { program, problem } = build(source, place.item, place.language);
  expect(problem?.text.en).toBeUndefined();
  const rig = new Rig(new Bench(place.project, place.items), new Map([['board', program!]]));
  rig.run(seconds);
  return { rig, text: () => rig.controllers[0]!.text, notes: () => [...rig.controllers[0]!.notes.values()].map((n) => n.text.en) };
}
const lit = ({ rig }: ReturnType<typeof run>): number => {
  const p = rig.wiring.picture('board');
  let n = 0;
  for (let i = 0; p && i < p.pixels.length; i += 4) if (p.pixels[i + 3]! > 60 && p.pixels[i]! + p.pixels[i + 1]! + p.pixels[i + 2]! > 300) n++;
  return n;
};

describe('the board itself behind @', () => {
  it.each(['arduino', 'python'] as const)('writes programs that run, in %s', (language) => {
    const bad: string[] = [];
    let tried = 0;
    for (const board of BOARDS) {
      const place = desk(board, {}, [], language);
      if (language === 'python' && build('', place.item, language).problem) continue;
      const source = language === 'python' ? SNAKE : EMPTY;
      for (const row of rows(place, source)) {
        const { offers, write } = behind(place, source, row);
        for (const o of offers) {
          tried++;
          const text = write(o);
          const wrong = build(text, place.item, language).problem?.text.en ?? mismatches(text, place)[0]?.text.en;
          if (wrong) bad.push(`${board} ${row}: ${o.label}: ${wrong}`);
        }
      }
    }
    expect(bad).toEqual([]);
    expect(tried).toBeGreaterThan(language === 'python' ? 60 : 150);
  });

  it('names every chip that the catalogue has on the board', () => {
    for (const board of BOARDS) {
      const labels = behind(desk(board, {}, []), EMPTY).offers.map((o) => `${o.label} ${o.group?.en}`.toLowerCase().replace(/-/g, ' ')).join('|');
      for (const { title } of chipsAboard(itemOf(board))) expect(labels, board).toContain(title.en.replace('The ', '').replace(/[-()\s]+/g, ' ').trim().toLowerCase());
    }
  });

  it.each([
    ['cytron/maker-pi-rp2040', '1', ['M1A', 'M1B'], undefined], ['cytron/maker-pi-rp2040', '2', ['M2A', 'M2B'], undefined], ['cytron/motion-2350-pro', '4', ['M4A', 'M4B'], undefined],
    ['dfrobot/romeo-ble', '1', ['M1+', 'M1-'], 'M-VIN'], ['dfrobot/romeo-esp32-s3', '3', ['M3+', 'M3-'], 'VIN'],
  ] as const)('turns motors on the screws of %s, motor %s', (board, n, [one, two], battery) => {
    const parts = { m: 'generic/dc-motor-130', ...(battery && { b: 'generic/battery-9v' }) };
    const wires: [string, string][] = [[`board.${one}`, 'm.M1'], [`board.${two}`, 'm.M2'], ...(battery ? [[`board.${battery}`, 'b.+'], [`board.${battery === 'VIN' ? 'VIN-' : 'M-GND'}`, 'b.-']] as [string, string][] : [])];
    for (const language of ['arduino', 'python'] as const) {
      const place = desk(board, parts, wires, language);
      if (language === 'python' && build('', place.item, language).problem) continue;
      const turns = ['turn forwards', 'turn backwards', 'stop'].map((act) => {
        const row = rows(place, language === 'python' ? SNAKE : BEGINS).find((r) => /motor-driver/i.test(r))!;
        const { offers, write } = behind(place, language === 'python' ? SNAKE : BEGINS, row);
        const look = run(place, write(offers.find((o) => o.detail?.en === `Motor ${n}: ${act}`)!), 0.5).rig.bench.look();
        return Math.sign(Math.round((look.volts('m', 'M1') ?? 0) - (look.volts('m', 'M2') ?? 0))) + 0;
      });
      expect(turns, language).toEqual([1, -1, 0]);
    }
  });

  it('tells the lights of a board apart by their pins, as it does with the keys', () => {
    const place = desk('cytron/motion-2350-pro', {}, []);
    const lights = rows(place, EMPTY).filter((r) => /^@Light/.test(r));
    expect(new Set(lights).size).toBe(lights.length);
    expect(lights).toContain('@Light-18-on-the-board');
    const { offers, write } = behind(place, EMPTY, '@Light-18-on-the-board');
    expect(offers.length).toBeLessThan(10);
    expect(write(offers[0]!)).toMatch(/LED_PIN = 18;/);
  });

  it('switches the relays of the Olimex ESP32-EVB', () => {
    const place = desk('olimex/esp32-evb', {}, []);
    const row = rows(place, BEGINS).find((r) => /relays/i.test(r))!;
    const { offers, write } = behind(place, BEGINS, row);
    expect(offers.map((o) => o.detail?.en)).toEqual(['switch relay 1 on', 'switch relay 1 off', 'switch relay 2 on', 'switch relay 2 off', 'only make it ready']);
    expect(write(offers[2]!)).toContain('digitalWrite(RELAY2_PIN, HIGH);');
  });

  it.each(SCREENS)('lights the display of %s, the right way up', (board) => {
    const place = desk(board, {}, []);
    const row = rows(place, EMPTY)[0]!;
    const { offers, write } = behind(place, EMPTY, row);
    const t = run(place, write(offers.find((o) => o.detail?.en === 'write words')!));
    expect(t.notes().filter((n) => !/fonts of U8g2/.test(n))).toEqual([]);
    expect(lit(t)).toBeGreaterThan(100);
    // The words stand on the left, as somebody sees them who looks at the drawing of the board.
    if (/oled|macropad|heltec|s2-pico|rp2040-lcd/.test(board)) return;
    const p = t.rig.wiring.picture('board')!;
    const at = [...Array(p.width * p.height).keys()].filter((i) => p.pixels[i * 4]! + p.pixels[i * 4 + 1]! + p.pixels[i * 4 + 2]! > 300).map((i) => i % p.width);
    expect(Math.max(...at) - Math.min(...at)).toBeGreaterThan(40);
    expect(Math.min(...at)).toBeLessThan(p.width * 0.15);
  });

  it('gives the display of the T-Display-S3 the power that it needs on a battery', () => {
    const text = of('lilygo/t-display-s3', '@Colour-display-on-the-board', 'write words');
    expect(text).toMatch(/const int POWER_PIN = 15;[^]*pinMode\(POWER_PIN, OUTPUT\);\n  digitalWrite\(POWER_PIN, HIGH\);\n  delay\(50\);\n[^]*\.begin\(\);/);
  });

  it('works from MicroPython where a module fits the display', () => {
    for (const board of ['heltec/wifi-lora-32-v3', 'adafruit/macropad-rp2040', 'generic/esp32-c3-oled-042', 'wemos/s2-pico']) {
      const place = desk(board, {}, [], 'python');
      const { offers, write } = behind(place, SNAKE, rows(place, SNAKE)[0]!);
      expect(lit(run(place, write(offers[0]!))), board).toBeGreaterThan(50);
    }
  });
});

describe('what sits on a board beside its display', () => {
  /** The program with the line for this, and what it prints while it runs. */
  const said = (board: string, source: string, hands: object = {}, seconds = 1): { text: string; notes: string[] } => {
    const t = run(desk(board, {}, []), source, 0.01);
    t.rig.bench.setHands(new Map([['board', hands]]));
    t.rig.run(seconds);
    return { text: t.text(), notes: t.notes() };
  };
  const LOOPS = 'void setup() {\n  Serial.begin(115200);\n}\n\nvoid loop() {\n  @\n}\n';
  const PRINTS = 'void setup() {\n  Serial.begin(115200);\n  @\n}\n\nvoid loop() {\n}\n';

  it.each(having('sd-card'))('writes to the memory card of %s and reads it again', (board) => {
    const write = of(board, '@Memory-card-slot-on-the-board', 'write a line to the card', PRINTS);
    const both = of(board, '@Memory-card-slot-on-the-board', 'show what is on the card', write.replace(/(\.close\(\);\n)/, '$1  @\n'));
    // It opens the card once, before the first line that needs it.
    expect(both.match(/\bSD(?:_MMC)?\.begin\(/g), both).toHaveLength(1);
    expect(said(board, both)).toEqual({ text: expect.stringContaining('Hello'), notes: [] });
  });

  it.each([...having('i2s-mic'), ...having('pin-microphone')])('hears with the microphone of %s', (board) => {
    const source = of(board, '@Microphone-on-the-board', 'read how loud it is around the board', LOOPS).replace(/\n\}\n(?=[^]*$)(?![^]*loop)/, '\n  Serial.println(loud);\n  delay(50);\n}\n');
    const last = (loudness: number) => Number(said(board, source, { sense: { loudness } }).text.trim().split(/\s+/).at(-1));
    expect(last(90)).toBeGreaterThan(last(30) + 20);
  });

  it('shows a heart on the micro:bit, and feels how it lies', () => {
    const heart = of('bbc/microbit-v2', '@5x5-lights-on-the-board', 'show a picture', PRINTS);
    const t = run(desk('bbc/microbit-v2', {}, []), heart);
    expect(t.notes()).toEqual([]);
    expect([...Array(25).keys()].filter((i) => (t.rig.wiring.device('board')!.light(`${Math.floor(i / 5)},${i % 5}`)?.level ?? 0) > 0.5)).toHaveLength(16);
    const lies = of('bbc/microbit-v2', '@Motion-sensor-and-compass-on-the-board', 'read the acceleration', LOOPS).replace(/(GetAxes\(axes\);\n)/, '$1  Serial.println(abs(axes[2]));\n  delay(50);\n');
    expect(Number(said('bbc/microbit-v2', lies).text.trim().split(/\s+/).at(-1))).toBeGreaterThan(900);
  });
});

describe('the boards of M5Stack behind @', () => {
  const core = desk('m5stack/core-basic', {}, []);

  it('have keys with their letters', () => {
    expect(rows(core, EMPTY)).toEqual(['@Colour-display-on-the-board', '@Speaker-on-the-board', '@Memory-card-slot-on-the-board', '@Button-A-on-the-board', '@Button-B-on-the-board', '@Button-C-on-the-board']);
    expect(rows(desk('m5stack/stickc-plus2', {}, []), EMPTY).slice(-3)).toEqual(['@Button-A-on-the-board', '@Button-B-on-the-board', '@Power-button-on-the-board']);
  });

  it.each([['m5stack/core-basic', 'Button-A', 'GPIO39'], ['m5stack/core-basic', 'Button-B', 'GPIO38'], ['m5stack/core-basic', 'Button-C', 'GPIO37'], ['m5stack/stickc-plus2', 'Button-A', 'GPIO37'], ['m5stack/stickc-plus2', 'Button-B', 'GPIO39'], ['m5stack/stickc-plus2', 'Power-button', 'GPIO35'], ['m5stack/atoms3', 'Button', 'GPIO41'], ['m5stack/atoms3-lite', 'Button', 'GPIO41'], ['m5stack/atom-lite', 'Button', 'GPIO39'], ['m5stack/stamp-s3', 'Button', 'GPIO0']])('%s feels %s', (board, name, pin) => {
    const place = desk(board, {}, []);
    const source = of(board, `@${name}-on-the-board`, 'when pressed').replace('  M5.begin();', '  M5.begin();\n  Serial.begin(115200);').replace(/\n {4}\n/, '\n    Serial.println("down");\n');
    const t = run(place, source, 1.2);
    expect(t.text()).not.toContain('down');
    t.rig.bench.setHands(new Map([['board', { pressed: [pin] }]]));
    t.rig.run(0.3);
    expect(t.text()).toContain('down');
  });

  it('ask for their keys in every round of the loop', () => {
    const source = of('m5stack/core-basic', '@Button-A-on-the-board', 'is it pressed', 'void setup() {\n}\n\nvoid loop() {\n  if (@) {\n    delay(5);\n  }\n}\n');
    expect(source).toBe(`#include <M5Unified.h>

void setup() {
  M5.begin();
}

void loop() {
  M5.update();

  if (M5.BtnA.isPressed()) {
    delay(5);
  }
}
`);
    // Once is enough.
    expect(of('m5stack/core-basic', '@Button-B-on-the-board', 'when pressed', source.replace('delay(5);', '@')).match(/M5\.update\(\);/g)).toHaveLength(1);
  });

  it('keep the library that a program has', () => {
    const old = '#include <M5Stack.h>\n\nvoid setup() {\n  M5.begin();\n}\n\nvoid loop() {\n  @\n}\n';
    const write = of('m5stack/core-basic', '@Colour-display-on-the-board', 'write words', old);
    expect(write).toContain('M5.Lcd.print("Hello");');
    expect(write).not.toContain('Unified');
    expect(lit(run(core, write, 1.5))).toBeGreaterThan(100);
    const stick = '#include <M5StickCPlus2.h>\n\nvoid setup() {\n  StickCP2.begin();\n}\n\nvoid loop() {\n  @\n}\n';
    const turn = of('m5stack/stickc-plus2', '@Motion-sensor-on-the-board', 'read how fast it turns', stick);
    expect(turn).toContain('StickCP2.Imu.getGyro(&x, &y, &z);');
    expect(turn.match(/begin/g)).toHaveLength(1);
    run(desk('m5stack/stickc-plus2', {}, []), turn);
  });

  it('measure and sound when they run', () => {
    const stick = desk('m5stack/stickc-plus2', {}, []);
    const loop = (words: string, say: string, print: string) => of('m5stack/stickc-plus2', words, say).replace('  M5.begin();', '  M5.begin();\n  Serial.begin(115200);').replace(/\n\}\n$/, `\n  Serial.println(${print});\n  delay(100);\n}\n`);
    expect(run(stick, loop('@Motion-sensor-on-the-board', 'read the acceleration', 'z')).text()).toMatch(/^-?[01]\.\d\d/);
    expect(run(stick, loop('@Clock-chip-on-the-board', 'read the time', 'hour')).text()).toMatch(/^\d+\r?\n/);
    const quiet = run(stick, loop('@Microphone-on-the-board', 'read how loud it is around the board', 'loud'), 2).text().trim().split(/\s+/).map(Number);
    expect(quiet.length).toBeGreaterThan(3);
    expect(quiet.every((n) => n >= 0)).toBe(true);
    const beep = run(stick, of('m5stack/stickc-plus2', '@Buzzer-on-the-board', 'play a note for 0.2 seconds'));
    expect(beep.rig.bench.sound('board')?.hertz).toBeCloseTo(880, -1);
  });
});

describe('a unit on the red socket', () => {
  it('is read over the pins of the socket', () => {
    const wires = fitPart(itemOf('m5stack/unit-dlight'), itemOf('m5stack/atoms3')).wiring;
    const place = desk('m5stack/atoms3', { it: 'm5stack/unit-dlight' }, wires.map(([own, pin]) => [`it.${own}`, `board.${pin}`]));
    const { offers, write } = behind(place, EMPTY, rows(place, EMPTY).find((r) => !/on-the-board/.test(r)) ?? '@');
    const source = write(offers[0]!);
    expect(source).toContain('  Wire.begin(2, 1);\n');
    expect(mismatches(source, place)).toEqual([]);
    run(place, source);
  });
});

describe('a program that draws already', () => {
  it('goes on with its own object', () => {
    const espi = '#include <TFT_eSPI.h>\nTFT_eSPI glass = TFT_eSPI();\nvoid setup() {\n  glass.init();\n}\nvoid loop() {\n  @\n}\n';
    const source = of('lilygo/t-display', '@Colour-display-on-the-board', 'draw a circle', espi);
    expect(source).toBe(espi.replace('@', 'glass.fillCircle(67, 120, 30, TFT_YELLOW);'));
    const gfx = '#include <Arduino_GFX_Library.h>\nArduino_DataBus *bus = new Arduino_ESP32LCD8(7, 6, 8, 9, 39, 40, 41, 42, 45, 46, 47, 48);\nArduino_GFX *gfx = new Arduino_ST7789(bus, 5, 0, true, 170, 320, 35, 0, 35, 0);\nvoid setup() {\n  gfx->begin();\n}\nvoid loop() {\n  @\n}\n';
    expect(of('lilygo/t-display-s3', '@Colour-display-on-the-board', 'draw a circle', gfx)).toBe(gfx.replace('@', 'gfx->fillCircle(85, 160, 30, RGB565_YELLOW);'));
  });

  it('gets no name that the board has already', () => {
    const wires = fitPart(itemOf('adafruit/st7789-tft-154'), itemOf('adafruit/feather-esp32-s3-tft')).wiring;
    const place = desk('adafruit/feather-esp32-s3-tft', { it: 'adafruit/st7789-tft-154' }, wires.map(([own, pin]) => [`it.${own}`, `board.${pin}`]));
    const { offers } = behind(place, EMPTY);
    const { offers: its, write } = behind(place, EMPTY, offers.find((o) => o.group?.en === 'Parts on the desk')!.label);
    const text = write(its[0]!);
    expect(text).not.toMatch(/const int TFT_(?:CS|DC|RST) /);
    expect(build(text, place.item).problem?.text.en).toBeUndefined();
  });
});

describe('an OLED on SPI', () => {
  const ID = 'waveshare/oled-gray-15-module';
  /** A module with the chip of the small displays and the wires of the grey one. */
  function small(board: string, language: Place['language'], change = (wires: [string, string][]) => wires): Place {
    const gray = itemOf(ID);
    const item: Item = { ...gray, works: { ...gray.works!, as: 'ssd1306' } as NonNullable<Item['works']>, drawing: gray.drawing.map((s) => ('pixels' in s ? { ...s, pixels: [128, 64] } : s)) as Item['drawing'] };
    const place = desk(board, { it: ID }, change(fitPart(gray, itemOf(board)).wiring.map(([own, pin]) => [`it.${own}`, `board.${pin}`])), language);
    return { ...place, items: new Map(place.items).set(ID, item) };
  }
  const draws = (place: Place, source: string) => {
    const row = behind(place, source).offers.find((o) => o.group?.en === 'Parts on the desk')?.label ?? '@';
    const { offers, write } = behind(place, source, row);
    const text = write(offers.find((o) => o.detail?.en === 'write words')!);
    expect(mismatches(text, place)).toEqual([]);
    expect(run(place, text).rig.wiring.picture('it')?.pixels.some((v) => v > 200)).toBe(true);
    return text;
  };

  it.each(['raspberry-pi/pico', 'doit/esp32-devkit-v1'])('is drawn on from MicroPython: %s', (board) => {
    expect(draws(small(board, 'python'), SNAKE)).toMatch(/SSD1306_SPI\(128, 64, spi, Pin\(\d+\), Pin\(\d+\), Pin\(\d+\)\)/);
  });

  it('may hang on any pins', () => {
    const other = (wires: [string, string][]) => wires.map(([own, pin]): [string, string] => (own === 'it.DIN' ? [own, 'board.D6'] : own === 'it.CLK' ? [own, 'board.D7'] : [own, pin]));
    expect(draws(small('arduino/uno-r3', 'arduino'), EMPTY)).toContain('&SPI, TFT_DC');
    expect(draws(small('arduino/uno-r3', 'arduino', other), EMPTY)).toContain('128, 64, MOSI_PIN, SCK_PIN,');
  });
});

describe.each(['adafruit/circuit-playground-express', 'adafruit/circuit-playground-bluefruit'])('%s behind @', (board) => {
  const place = desk(board, {}, []);

  it('has its own library for all that sits on it', () => {
    const all = rows(place, EMPTY);
    for (const name of ['@Switch-on-the-board', '@Button-4-on-the-board', '@The-light-sensor-on-the-board']) expect(all.join(' ')).toContain(name.replace('@The-light', '@Light').replace('4', '').split('-on')[0]!.replace('Button-', 'Button'));
    const source = of(board, '@Light-sensor', 'read the light', BEGINS);
    expect(source).toContain('#include <Adafruit_CircuitPlayground.h>');
    expect(source).toContain('CircuitPlayground.begin();');
  });
  it.each([
    ['@Light-sensor', 'read the light', { lux: 1000 }, /^(4[2-9]\d)\b/],
    ['@Temperature-sensor', 'read the temperature', { celsius: 30 }, /^(2[5-9]|30)\./],
    ['@Motion-sensor', 'read the acceleration', { roll: 180 }, undefined],
    ['@Microphone', 'read how loud it is around the board', { loudness: 80 }, /^10\d\./],
  ] as const)('%s: %s', (words, say, sense, text) => {
    const made = of(board, words, say).replace('CircuitPlayground.begin();', 'CircuitPlayground.begin();\n  Serial.begin(115200);');
    const [, name] = /(?:int|float) (\w+) = CircuitPlayground/.exec(made)!;
    const t = run(place, made.replace(/\n\}\n$/, `\n  Serial.println(${name});\n}\n`), 0.1);
    t.rig.bench.setHands(new Map([['board', { sense }]]));
    t.rig.run(0.4);
    if (text) expect(t.text().split('\n').at(-2)).toMatch(text);
    expect(t.notes()).toEqual([]);
  });
  it('asks a program without the library in its own way', () => {
    const source = of(board, '@Light-sensor', 'read the light', 'void setup() {\n}\n\nvoid loop() {\n  int a = analogRead(A1);\n  @\n}\n');
    expect(source).toContain('analogRead(A8)');
    expect(source).not.toContain('CircuitPlayground');
  });
});

it('reads the light sensor of a FeatherS3 by the number of its pin', () => {
  const place = desk('unexpected-maker/feathers3', {}, []);
  const source = of('unexpected-maker/feathers3', '@Light-sensor', 'read the light', 'void setup() {\n  Serial.begin(115200);\n}\n\nvoid loop() {\n  @\n}\n');
  const [, name] = /int (\w+) = analogRead\(4\);/.exec(source)!;
  const t = run(place, source.replace(/\n\}\n$/, `\n  Serial.println(${name});\n}\n`), 0.1);
  t.rig.bench.setHands(new Map([['board', { sense: { lux: 100 } }]]));
  t.rig.run(0.4);
  expect(Math.abs(Number(t.text().split('\n').at(-2)) - 1861)).toBeLessThan(30);
  expect(t.notes()).toEqual([]);
});

it.each([
  ['@Motion-sensor', 'read the acceleration', 'z', { roll: 180 }, -1],
  ['@Motion-sensor', 'read how fast it turns', 'z', { spin: 90 }, 90],
  ['@Motion-sensor', 'read the temperature', 'temperature', { celsius: 30 }, 30],
] as const)('gives the motion sensor of the XIAO Sense its power: %s, %s', (words, say, name, sense, value) => {
  const place = desk('seeed/xiao-nrf52840-sense', {}, []);
  const source = of('seeed/xiao-nrf52840-sense', words, say, 'void setup() {\n  Serial.begin(115200);\n}\n\nvoid loop() {\n  @\n}\n');
  expect(source).toContain('LSM6DS3 motion(I2C_MODE, 0x6A);');
  const t = run(place, source.replace(/\n\}\n$/, `\n  Serial.println(${name});\n}\n`), 0.1);
  t.rig.bench.setHands(new Map([['board', { sense }]]));
  t.rig.run(0.4);
  expect(Math.abs(Number(t.text().split('\n').at(-2)) - value)).toBeLessThan(0.5);
  expect(t.notes()).toEqual([]);
});
