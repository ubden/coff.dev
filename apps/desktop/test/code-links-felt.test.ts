import { build } from '@coff/sketch';
import { describe, expect, it } from 'vitest';
import { mismatches } from '../src/code/links-check.ts';
import { offersAt } from '../src/code/links.ts';
import type { Place } from '../src/code/types.ts';
import { apply, desk } from './code-links-place.ts';

/** Switches that feel something, and sensors with two or three legs that the program only sees as a pin. */
const UNO = 'arduino/uno-r3';
const EMPTY = 'void setup() {\n  Serial.begin(9600);\n}\n\nvoid loop() {\n  @\n  delay(100);\n}\n';
/** The programs that come from what stands behind @ for the only part on the desk. */
function told(place: Place): string[] {
  const r = offersAt(EMPTY, EMPTY.indexOf('@') + 1, place, 'en', [])!;
  return r.offers.map((o) => apply(EMPTY, o.apply(EMPTY, r.from, r.to)));
}

describe('a contact that shaking or tilting closes', () => {
  for (const id of ['generic/sw-18015p', 'generic/sw-520d'])
    it(`${id} is a button for the program`, () => {
      const place = desk(UNO, { s: id }, [['board.D2', 's.1'], ['s.2', 'board.GND1']]);
      const [first] = told(place) as [string];
      expect(first).toContain('INPUT_PULLUP');
      expect(first).toContain('== LOW');
      expect(build(first, place.item, 'arduino').problem).toBeUndefined();
      // Without a resistor inside or outside nothing holds the wire while it is open.
      const [loose, ...more] = mismatches('void setup() {\n  pinMode(2, INPUT);\n  Serial.begin(9600);\n}\nvoid loop() {\n  if (digitalRead(2) == LOW) Serial.println(1);\n}\n', place);
      expect(more).toEqual([]);
      expect(loose!.fixes![0]!.label.en).toContain('INPUT_PULLUP');
    });
});

describe('light and heat on a pin', () => {
  const light = (pin: string, id = 'everlight/pt334-6b') => desk(UNO, { s: id, r: 'generic/resistor' }, [['board.5V', 'r.1'], ['r.2', 's.C'], ['s.C', `board.${pin}`], ['s.E', 'board.GND1']]);
  it('measures a phototransistor where the pin can, and reads 0 or 1 elsewhere', () => {
    const measured = told(light('A0')).join('\n');
    expect(measured).toMatch(/= A0;[^]*analogRead\(\w+\)/);
    const read = told(light('D2', 'vishay/bpw96c')).join('\n');
    expect(read).toMatch(/= 2;[^]*digitalRead\(\w+\)/);
    expect(read).not.toContain('analogRead');
  });
  it('measures the voltage of an LM335', () => {
    const place = desk(UNO, { s: 'texas-instruments/lm335z', r: 'generic/resistor' }, [['board.5V', 'r.1'], ['r.2', 's.+'], ['s.+', 'board.A1'], ['s.-', 'board.GND1']]);
    expect(told(place).join('\n')).toMatch(/= A1;[^]*analogRead\(\w+\)/);
  });
});
