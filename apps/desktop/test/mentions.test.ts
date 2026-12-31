import { readdirSync, readFileSync } from 'node:fs';
import type { Item, Text } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { finderFor, KINDS, partsFor, type Kind, type Owner } from '../src/mentions.ts';

const root = new URL('../../../', import.meta.url);
const items = [['parts', 'part.json'], ['boards', 'board.json']].flatMap(([dir, file]) =>
  readdirSync(new URL(`${dir}/`, root), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith(file!)).map((f): Item => JSON.parse(readFileSync(new URL(`${dir}/${f.replaceAll('\\', '/')}`, root), 'utf8'))),
);
const find = finderFor(items);
const one = (id: string): Owner => ({ item: items.find((i) => i.id === id)!, uid: 'x' });

/** The names that lead somewhere, and where to. */
function names(text: Text, lang: 'tr' | 'en', ...owners: Owner[]): string[] {
  return find(text, lang, owners).flatMap((p) => (typeof p === 'string' ? [] : [`${p.words} → ${'pin' in p.to ? `pin ${p.to.pin}` : 'symbol' in p.to ? `symbol ${p.to.symbol}` : 'kind' in p.to ? p.to.kind : p.to.models.join(' ')}`]));
}

describe('names in sentences', () => {
  it('finds a kind of part with every Turkish ending', () => {
    const text = { tr: 'Motorun uçlarına bir diyodu ters bağla ve kartla transistörün arasına 1 kΩ dirençle gir.', en: 'Put a diode across the motor and a 1 kΩ resistor between the board and the transistor.' };
    expect(names(text, 'tr')).toEqual(['diyodu → diode', 'transistörün → transistor', 'dirençle → resistor']);
    expect(names(text, 'en')).toEqual(['diode → diode', 'resistor → resistor', 'transistor → transistor']);
  });

  it('takes the special kind before the general one, and no part for a word that means something else', () => {
    expect(names({ tr: 'Araya bir Schottky diyot koy.', en: 'Put a Schottky diode in between.' }, 'tr')).toEqual(['Schottky diyot → schottky']);
    expect(names({ tr: 'Pilin iç direnci yüksektir.', en: 'The resistance inside the battery is high.' }, 'tr')).toEqual([]);
    expect(names({ tr: 'Bu pinde iç direnç yok.', en: 'This pin has no internal resistor.' }, 'en')).toEqual([]);
  });

  it('knows models, but not buses, volts and cases', () => {
    const text = { tr: '1N4007 ya da 2N2222 kullan, I2C hattını 3V3 ile besle (TO-92).', en: 'Use a 1N4007 or a 2N2222 and feed the I2C line from 3V3 (TO-92).' };
    expect(names(text, 'tr')).toEqual(['1N4007 → vishay/1n4007', '2N2222 → diotec/2n2222a']);
  });

  it('finds the pins of the item and then those of the board beside it', () => {
    const text = { tr: 'VCC pinini 5V pinine, DATA pinini D2 pinine bağla.', en: 'Connect VCC to 5V and DATA to D2.' };
    const [part, board] = [one('generic/hc-sr501'), { ...one('arduino/uno-r3'), uid: 'u', aside: true }];
    expect(names(text, 'tr', part, board)).toEqual(['VCC → pin VCC', '5V → pin 5V', 'D2 → pin D2']);
    expect(names({ tr: 'Eksi ucu GND pinine bağla.', en: 'Connect the minus side to GND.' }, 'tr', one('arduino/uno-r3'))).toEqual(['GND → pin GND1']);
    // English has an article that looks like a pin.
    expect(names({ tr: 'A ucuna bir direnç bağla.', en: 'A resistor goes to the pin.' }, 'en', one('vishay/1n4007'))).toEqual(['resistor → resistor']);
  });

  it('has something to show for every kind it knows and links no item to itself', () => {
    const empty = (Object.keys(KINDS) as Kind[]).filter((kind) => !partsFor(items, { kind }).length);
    expect(empty).toEqual(['bridge']);
    const diode = one('vishay/1n4007');
    expect(names({ tr: 'Bu diyot 1N4007 gibi bir diyottur.', en: 'This diode is a diode like the 1N4007.' }, 'tr', diode)).toEqual([]);
  });
});
