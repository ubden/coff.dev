import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Bench, fitPart } from '@coff/project';
import { build, LIBRARIES, Rig } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { mismatches, offersAt } from '../src/code/links.ts';
import type { Block, Offer, Place } from '../src/code/types.ts';
import { MORE } from '../src/texts-links-code.ts';
import { apply, desk, itemOf, lesson } from './code-links-place.ts';

/** Behind @ stands what the program can do with a part: here every kind of chip in the catalogue gets its turn. */

const UNO = 'arduino/uno-r3';
const ESP32 = 'doit/esp32-devkit-v1';
const PICO = 'raspberry-pi/pico';
const root = resolve(import.meta.dirname, '../../..');

/** One part of each kind, and some that have a library of their own. */
const kinds = new Map<string, string>();
for (const brand of readdirSync(resolve(root, 'parts')))
  for (const name of readdirSync(resolve(root, 'parts', brand))) {
    if (!existsSync(resolve(root, 'parts', brand, name, 'part.json'))) continue;
    const { works } = itemOf(`${brand}/${name}`);
    if (works && !kinds.has(works.as)) kinds.set(works.as, `${brand}/${name}`);
  }
const OWN = ['adafruit/htu21d-f-breakout', 'adafruit/lsm6dsox-breakout', 'adafruit/matrix-16x8-backpack-12', 'adafruit/featherwing-seven-segment-056', 'adafruit/featherwing-oled-128x64', 'generic/epaper-213b-module'].filter((id) => existsSync(resolve(root, 'parts', id)));

/** The part alone on the desk, with the wires that the program proposes. */
function alone(board: string, id: string, language: Place['language'] = 'arduino'): { place: Place; wires: [string, string][] } {
  const wires = fitPart(itemOf(id), itemOf(board)).wiring;
  return { place: desk(board, { it: id }, wires.map(([own, pin]) => [`it.${own}`, `board.${pin}`]), language), wires };
}
/** What is offered for the part, and the program after a choice. */
function choices(place: Place, before = 'void setup() {\n}\n\nvoid loop() {\n  @\n}\n', blocks: Block[] = []) {
  const at = before.indexOf('@');
  const first = offersAt(before, at + 1, place, 'en', blocks)!;
  const handle = first.offers.every((o) => o.more) ? first.offers.find((o) => o.group?.en === 'Parts on the desk')?.label : '@';
  if (!handle) return { offers: [] as Offer[], write: () => '' };
  const source = before.replace('@', handle);
  const r = offersAt(source, at + handle.length, place, 'en', blocks)!;
  return { offers: r.offers.filter((o) => !/on the board/.test(o.group?.en ?? '')), write: (o: Offer) => apply(source, o.apply(source, r.from, r.to)) };
}
const open = (language: Place['language']) => (language === 'python' ? 'while True:\n    @\n' : undefined);

/** Runs the first offer and gives what the program printed. */
function printed(board: string, id: string, print: string, seconds: number, nth = 0, language: Place['language'] = 'arduino'): string[] {
  const { place } = alone(board, id, language);
  const { offers, write } = choices(place, open(language));
  const source = language === 'python' ? `import time\n${write(offers[nth]!).trimEnd()}\n    print(${print})\n    time.sleep(0.3)\n` : write(offers[nth]!).replace('void setup() {', 'void setup() {\n  Serial.begin(9600);').replace(/\n {4}\n {2}\}\n\}\n$|\n\}\n$/, (end) => (end.startsWith('\n    ') ? `\n    Serial.println(${print});\n  }\n}\n` : `\n  Serial.println(${print});\n  delay(300);\n}\n`));
  const { program, problem } = build(source, place.item, language);
  expect(problem?.text.en).toBeUndefined();
  const rig = new Rig(new Bench(place.project, place.items), new Map([['board', program!]]));
  for (let t = 0; t < seconds; t += 0.1) rig.run(0.1);
  return rig.controllers[0]!.text.replace(/\r/g, '').trim().split('\n');
}

describe('chips behind @', () => {
  for (const [board, language] of [[UNO, 'arduino'], [ESP32, 'arduino'], [ESP32, 'python'], [PICO, 'python']] as const)
    it(`every kind of part writes a program that runs: ${board}, ${language}`, () => {
      let tried = 0;
      const bad: string[] = [];
      for (const id of [...kinds.values(), ...OWN]) {
        const { place } = alone(board, id, language);
        const { offers, write } = choices(place, open(language));
        for (const o of offers) {
          if (/^\w+$/.test(o.label)) continue;
          tried++;
          const source = write(o);
          const wrong = build(source, place.item, language).problem?.text.en ?? mismatches(source, place)[0]?.text.en;
          if (wrong) bad.push(`${id}: ${o.label}: ${wrong}`);
        }
      }
      expect(bad).toEqual([]);
      expect(tried).toBeGreaterThan(language === 'python' ? 60 : 250);
    }, 60_000);

  it('are ready with all that they need', () => {
    const { place } = alone(UNO, 'adafruit/bme280-breakout');
    const { offers, write } = choices(place);
    expect(offers.map((o) => o.detail?.en)).toEqual(['read the temperature', 'read the humidity', 'read the air pressure', 'only make it ready']);
    expect(write(offers[0]!)).toBe(`#include <Wire.h>
#include <Adafruit_BME280.h>

Adafruit_BME280 weather;

void setup() {
  Wire.begin();
  weather.begin(0x77);
}

void loop() {
  float temperature = weather.readTemperature();
}
`);
  });

  it('are asked at the address that their wires give them', () => {
    const start = (id: string) => { const { offers, write } = choices(alone(UNO, id).place); return /\w+\.begin\(.*\);(?=\n\})/.exec(write(offers[0]!))![0]; };
    expect(start('seeed/grove-bme680')).toBe('air.begin(0x76);');
    expect(start('sparkfun/lis3dh-breakout')).toBe('motion.begin(0x19);');
    // The library knows this one by itself.
    expect(start('adafruit/lis3dh-breakout')).toBe('motion.begin();');
  });

  it('give values when they run', () => {
    expect(printed(UNO, 'adafruit/bme280-breakout', 'temperature', 1).at(-1)).toBe('22.00');
    expect(printed(ESP32, 'adafruit/ens160-breakout', 'co2', 3, 1).at(-1)).toMatch(/^4\d\d$/);
    expect(printed(PICO, 'adafruit/bme280-breakout', 'humidity', 1, 1, 'python').at(-1)).toMatch(/^4[45]/);
    // Its only wire goes to a pin that listens: the line does not need a second pin.
    expect(printed(ESP32, 'plantower/pms5003', 'fine', 4).at(-1)).toMatch(/^\d+$/);
  });

  it('know a display by its size', () => {
    const setup = (id: string) => { const { offers, write } = choices(alone(UNO, id).place); return write(offers[0]!); };
    expect(setup('adafruit/st7735-tft-096')).toContain('initR(INITR_MINI160x80_PLUGIN)');
    expect(setup('adafruit/featherwing-oled-128x64')).toMatch(/\(64, 128, &Wire\)[^]*setRotation\(1\)/);
  });
});

describe('what else an object can do', () => {
  const HEADERS: Record<string, string> = { HardwareSerial: '', FastLED: 'FastLED.h' };
  /** Classes of MicroPython, with a part that they are for. */
  const SNAKES: Record<string, string> = { SSD1306_I2C: 'adafruit/oled-128x64-096', I2cLcd: 'generic/lcd1602-i2c', RotaryIRQ: 'generic/rotary-encoder-ky-040', Matrix8x8: 'generic/max7219-4in1' };
  it('is really there', () => {
    for (const [of, list] of Object.entries(MORE)) {
      const header = HEADERS[of] ?? Object.entries(LIBRARIES).find(([, l]) => l.classes?.[of] || l.code?.includes(`class ${of}`))?.[0];
      expect(header !== undefined || of in SNAKES, of).toBe(true);
      for (const [code] of header === undefined ? [] : list) {
        const call = code.replaceAll('$', of === 'FastLED' ? of : 'it');
        const source = `${header && `#include <${header}>\n`}${of === 'FastLED' ? 'void use() {' : `void use(${of} &it) {`}\n  ${call}${call.endsWith(';') ? '' : ';'}\n}\nvoid setup() {}\nvoid loop() {}\n`;
        // Some libraries are only for one kind of board.
        const wrong = [UNO, ESP32].map((board) => build(source, itemOf(board)).problem?.text.en);
        expect(wrong.every(Boolean) ? wrong[0] : undefined, `${of} ${code}`).toBeUndefined();
      }
    }
  });

  it('is really there in MicroPython', () => {
    for (const [of, id] of Object.entries(SNAKES)) {
      const { place } = alone(PICO, id, 'python');
      const { offers, write } = choices(place, open('python'));
      for (const [code] of MORE[of]!) {
        const { program, problem } = build(`${write(offers[0]!).trimEnd()}\n    ${code.replaceAll('$', /^(\w+)\./.exec(offers.at(-2)!.label.replace(/^\w+ = /, ''))![1]!)}\n    print("fine")\n`, place.item, 'python');
        expect(problem?.text.en).toBeUndefined();
        const rig = new Rig(new Bench(place.project, place.items), new Map([['board', program!]]));
        rig.run(0.3);
        expect(rig.controllers[0]!.text, `${of} ${code}`).toMatch(/^fine/);
      }
    }
  });

  it('stands under the actions, without those again', () => {
    const { place } = lesson('servo');
    const source = lesson('servo').code!.en.replace('delay(', '@Servo\n  delay(');
    const r = offersAt(source, source.indexOf('@Servo') + 6, place, 'en')!;
    const more = r.offers.filter((o) => o.group?.en === 'Its other commands').map((o) => o.label);
    expect(more).toContain('arm.writeMicroseconds(1500);');
    expect(more.some((l) => l.startsWith('arm.write('))).toBe(false);
  });
});

describe('programs that have their objects', () => {
  /** Every offer for one part of a lesson, as whole programs. */
  const written = (id: string, handle: string) => {
    const { place, code } = lesson(id);
    const source = code!.en.replace(/(void loop\(\) \{\n)/, `$1  ${handle}\n`);
    const at = source.indexOf(handle) + handle.length;
    const r = offersAt(source, at, place, 'en')!;
    return { offers: r.offers, added: (o: Offer) => apply(source, o.apply(source, r.from, r.to)) };
  };

  it('are not made ready a second time', () => {
    for (const [id, handle] of [['parking', '@LCD'], ['robot-arm', '@Servo'], ['clock', '@Clock-module'], ['robot-packer', '@OLED']] as const) {
      const { offers } = written(id, handle);
      expect(offers.length, id).toBeGreaterThan(0);
      expect(offers.filter((o) => /begin|init|attach/.test(o.info?.en ?? '')).map((o) => `${id} ${o.label} ${o.info?.en}`)).toEqual([]);
    }
  });

  it('show each ready block once', () => {
    const { place } = lesson('traffic-light');
    const blocks = readdirSync(resolve(root, 'content/blocks')).map((f) => JSON.parse(readFileSync(resolve(root, 'content/blocks', f), 'utf8')) as Block);
    const labels = (handle: string) => { const source = `void setup() {\n}\n\nvoid loop() {\n  ${handle}\n}\n`; return offersAt(source, source.indexOf(handle) + handle.length, place, 'en', blocks)!.offers.filter((o) => o.group?.en === 'Ready blocks').map((o) => o.label); };
    expect(labels('@LED')).toEqual([]);
    const one = labels('@Red-LED');
    expect(new Set(one).size).toBe(one.length);
  });

  it('leave the pin of a buzzer to tone()', () => {
    const place = alone(UNO, 'generic/buzzer-passive').place;
    const { offers, write } = choices(place);
    expect(write(offers.find((o) => /^tone\(/.test(o.label))!)).not.toContain('pinMode');
  });
});
