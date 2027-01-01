import { CHIP_FILE, writeChip, zipChip } from '@coff/project';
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
  expect(await chipsIn(new File([zipChip(one)], 'sensor.zip'))).toEqual([one]);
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
