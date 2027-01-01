import { CHIP_FILE, chipFiles, writeChip, zip, zipChip } from '@coff/project';
import { chipWords } from '@coff/sketch';
import { expect, it } from 'vitest';
import { chipArrival, chipsIn } from '../src/chip-file.ts';
import { CHIP_TEMPLATES, chipFrom } from '../src/chip-templates.ts';
import { CHIP_HELP } from '../src/texts-chips.ts';

const named = CHIP_TEMPLATES.map((t) => ({ name: t.id, chip: chipFrom(t, 'en') }));

it('opens each chip that was saved as one file, on the desk or in a list', async () => {
  for (const one of named) {
    const file = new File([writeChip(one)], one.name + CHIP_FILE);
    expect(await chipsIn(file)).toEqual([one]);
    const arrival = await chipArrival(file);
    expect(arrival?.project?.chips).toEqual({ [one.name]: one.chip });
    expect(arrival?.project?.items.map((i) => i.item)).toEqual([`own/${one.name}`]);
  }
});

it('opens a .zip with the files that other tools know', async () => {
  const one = named.find((n) => n.name === 'i2c-sensor')!;
  const file = new File([zipChip(one)], 'sensor.zip');
  expect(await chipsIn(file)).toEqual([one]);
  // The same file opened like a circuit, and two chips in one file.
  expect((await chipArrival(file))?.project?.chips).toEqual({ [one.name]: one.chip });
  // The circuit is called like its chip, in the language of the person.
  const both = new File([writeChip({ name: 'rain', chip: { description: '{ "name": { "tr": "Yağmur sensörü", "en": "Rain sensor" }, "pins": ["GND", "OUT"] }', program: '' } })], 'rain.coffchip');
  expect([(await chipArrival(both, 'tr'))?.name, (await chipArrival(both, 'en'))?.name]).toEqual(['Yağmur sensörü', 'Rain sensor']);
  const two = await chipArrival(new File([zip(new Map(named.slice(0, 2).flatMap((n) => [...chipFiles(n)])))], 'two.zip'));
  expect([two?.project?.items.length, Object.keys(two?.project?.chips ?? {})]).toEqual([2, named.slice(0, 2).map((n) => n.name)]);
  // A circuit that brings chips along is a circuit.
  expect(await chipArrival(new File([zip(new Map<string, string | Uint8Array>([...chipFiles(one), ['diagram.json', '{}']]))], 'circuit.zip'))).toBeUndefined();
});

it('says what is wrong with a file, and leaves other files to others', async () => {
  const wrong = async (words: string, name = 'a.coffchip') => (await chipsIn(new File([words], name))) as { en: string };
  expect((await wrong('hello')).en).toBe('There is no chip in this file that can be opened.');
  expect((await wrong(JSON.stringify({ format: 1, chip: 'a', description: '{ "name": "A", "pins": [] }', program: '' }))).en).toMatch(/pin/);
  expect(await chipArrival(new File(['{}'], 'circuit.coff'))).toBeUndefined();
  await expect(chipArrival(new File(['{}'], 'a.coffchip'))).rejects.toThrow();
});

it('explains only names that a chip can use, in both languages', () => {
  const words = chipWords();
  for (const [name, says] of Object.entries(CHIP_HELP)) {
    if (name !== 'chip_init') expect(words.has(name) || words.has(`.${name}`), name).toBe(true);
    expect(says.tr && says.en && says.tr !== says.en, name).toBeTruthy();
  }
});
