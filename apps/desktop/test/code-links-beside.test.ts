import { Bench } from '@coff/project';
import { build, Rig } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { offersAt } from '../src/code/links.ts';
import type { Offer, Place } from '../src/code/types.ts';
import { apply, desk } from './code-links-place.ts';

/** A part with several chips stands behind @ once for each of them. */

const EMPTY = 'void setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n  @\n  delay(500);\n}\n';
const I2C: [string, string][] = [['board.5V', 'm.VCC'], ['board.GND1', 'm.GND'], ['board.A4', 'm.SDA'], ['board.A5', 'm.SCL']];

function behind(place: Place, source: string, words = '@'): { offers: Offer[]; write: (o: Offer) => string } {
  const text = source.replace('@', words);
  const at = source.indexOf('@') + words.length;
  const r = offersAt(text, at, place, 'en', [])!;
  return { offers: r.offers, write: (o) => apply(text, o.apply(text, r.from, r.to)) };
}

describe('a part with several chips behind @', () => {
  it('has a line for the clock and one for the memory beside it', () => {
    const place = desk('arduino/uno-r3', { m: 'generic/ds3231-zs-042' }, I2C);
    expect(behind(place, EMPTY).offers.map((o) => o.label)).toEqual(['@Clock-module', '@Memory-of-the-clock-module', '@Light-on-the-board']);
  });

  it('gives each of two sensors its own library', () => {
    const place = desk('arduino/uno-r3', { m: 'generic/aht20-bmp280' }, [['board.3V3', 'm.VDD'], ['board.GND1', 'm.GND'], ['board.A4', 'm.SDA'], ['board.A5', 'm.SCL']]);
    const objects = behind(place, EMPTY).offers.slice(0, 2).map((o) => {
      const { offers, write } = behind(place, EMPTY, o.label);
      return /^(\w+) \w+;$/m.exec(write(offers[0]!))?.[1];
    });
    expect(objects).toEqual(['Adafruit_AHTX0', 'Adafruit_BMP280']);
  });

  it('writes a program for the memory that runs', () => {
    const place = desk('arduino/uno-r3', { m: 'generic/ds3231-zs-042' }, I2C);
    const { offers, write } = behind(place, EMPTY, '@memory');
    const keep = offers.find((o) => /keep|write|store/i.test(o.detail?.en ?? ''))!;
    const source = write(keep);
    expect(source).toContain('memory.setMemoryType(32);');
    expect(source).toContain('memory.begin(0x57);');
    const { program, problem } = build(source, place.item, place.language);
    expect(problem?.text.en).toBeUndefined();
    const rig = new Rig(new Bench(place.project, place.items), new Map([['board', program!]]));
    rig.run(1);
    expect([...rig.controllers[0]!.notes.values()].map((n) => n.text.en)).toEqual([]);
  });
});
