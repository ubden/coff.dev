import type { Item } from '@coff/catalog';
import { describe, expect, it } from 'vitest';
import { namesOf, partsList, seatList, settingsOf, standsIn, toCsv, wireList } from '../src/index.ts';
import { build, catalogue } from './fixtures.ts';

const project = build({ u: 'uno', a: 'led', b: 'led', c: { item: 'led', props: { color: 'blue' } }, d: { item: 'led', name: 'Kapı' }, r: { item: 'resistor', props: { ohms: 4700 } } }, 'u.D2-r.1 r.2-a.A u.GND-a.K');

describe('lists of a circuit', () => {
  it('gives things of the same kind a number and leaves the others alone', () => {
    const names = [...namesOf(project, catalogue, 'en').values()];
    expect(new Set(names).size).toBe(names.length);
    expect(names.filter((n) => n.endsWith('(1)') || n.endsWith('(2)'))).toHaveLength(2);
    expect(names).toContain('Kapı');
  });

  it('counts parts with their value and adds the wires at the end', () => {
    const lines = partsList(project, catalogue, 'tr');
    expect(lines.find((l) => l.value === '4,7 kΩ')?.count).toBe(1);
    expect(lines.at(-1)).toMatchObject({ count: 3, name: 'Jumper kablo' });
    expect(partsList(project, catalogue, 'en').find((l) => l.value === '4.7 kΩ')).toBeDefined();
  });

  it('tells an address only where somebody changed it', () => {
    const item = { props: { address: { type: 'choice', label: { tr: 'Köprüler', en: 'Bridges' }, default: '0x70', options: [{ value: '0x70', label: { tr: 'Hepsi açık (0x70)', en: 'All open (0x70)' } }, { value: '0x71', label: { tr: 'A0 lehimli (0x71)', en: 'A0 soldered (0x71)' } }] } } } as unknown as Item;
    expect([settingsOf(item, undefined, 'tr'), settingsOf(item, { address: '0x71' }, 'tr'), settingsOf(item, { address: '0x71' }, 'en')]).toEqual([[], ['adres 0x71'], ['address 0x71']]);
  });

  it('keeps the capitals of units and names', () => {
    const label = (word: string) => ({ tr: word, en: word });
    const item = { ...catalogue.get('led')!, props: { amps: { type: 'choice', label: label('Amps'), default: '1', options: [{ value: '1', label: label('500 mA') }, { value: '2', label: label('Red') }, { value: '3', label: label('GND (0x3C)') }] } } } as unknown as Item;
    expect(['1', '2', '3'].map((amps) => settingsOf(item, { amps }, 'en')[0])).toEqual(['500 mA', 'red', 'GND (0x3C)']);
  });

  it('writes each wire with both ends', () => {
    const wires = wireList(project, catalogue, 'en');
    expect(wires).toHaveLength(3);
    expect(wires[0]!.from).toMatch(/ D2$/);
  });

  it('knows what stands in a breadboard', () => {
    const free = build({ b: { item: 'board', at: [0, 0] }, r: { item: 'resistor', at: [200, 200] } });
    expect(seatList(free, catalogue, 'en')).toEqual([]);
    const hole = catalogue.get('board')!.pins.find((p) => p.id === 'a3')!.at;
    const leg = catalogue.get('resistor')!.pins[0]!.at;
    const p = build({ b: { item: 'board', at: [0, 0] }, r: { item: 'resistor', at: [hole[0] - leg[0], hole[1] - leg[1]] } });
    expect(standsIn(p.items[1]!, p, catalogue)?.holes[0]).toEqual([catalogue.get('resistor')!.pins[0]!.id, 'a3']);
    expect(seatList(p, catalogue, 'en')[0]!.holes).toContain('→ a3');
  });

  it('writes tables that a spreadsheet opens without running anything', () => {
    const file = toCsv([['a', 'b'], [2, '=1+1'], ['x;y', 'say "hi"']], 'tr');
    expect(file.startsWith('\ufeff')).toBe(true);
    expect(file.slice(1).split('\r\n')).toEqual(['a;b', "2;'=1+1", '"x;y";"say ""hi"""', '']);
    expect(toCsv([['1,5', 2]], 'en')).toBe('\ufeff"1,5",2\r\n');
  });
});
