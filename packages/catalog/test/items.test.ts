import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkWorks, itemSolids, validateItem, type Item, type Works } from '../src/index.ts';

const root = resolve(import.meta.dirname, '../../..');
const files = (['boards', 'parts'] as const).flatMap((kind) =>
  readdirSync(join(root, kind), { recursive: true, encoding: 'utf8' })
    .map((p) => p.replaceAll('\\', '/'))
    .filter((p) => /\/(board|part)\.json$/.test(p))
    .map((p) => ({ kind, folder: dirname(p), file: join(root, kind, p) })),
);

describe('every item in the catalogue', () => {
  it('exists', () => expect(files.length).toBeGreaterThan(0));

  for (const { kind, folder, file } of files) {
    it(`${kind}/${folder} is complete and can be drawn`, () => {
      const item = JSON.parse(readFileSync(file, 'utf8')) as Item;
      expect(validateItem(item, folder)).toEqual([]);
      expect(itemSolids(item).length).toBeGreaterThan(0);
    });
  }
});

describe('validateItem', () => {
  const good = JSON.parse(readFileSync(join(root, 'boards/espressif/esp32-devkitc-v4/board.json'), 'utf8')) as Item;
  const broken = (change: (item: any) => void) => {
    const copy = structuredClone(good);
    change(copy);
    return validateItem(copy, 'espressif/esp32-devkitc-v4').join('\n');
  };

  it('finds a missing translation', () => expect(broken((i) => delete i.summary.en)).toContain('"en" text is missing'));
  it('finds an unknown source', () => expect(broken((i) => (i.limits.logicVolts.source = 'memory'))).toContain('not in the list of sources'));
  it('finds two pins with one name', () => expect(broken((i) => (i.pins[1].id = i.pins[0].id))).toContain('appears twice'));
  it('finds a pin outside the board', () => expect(broken((i) => (i.pins[0].at = [90, 1]))).toContain('outside the item'));
  it('finds an unknown limit', () => expect(broken((i) => (i.limits.maxVolts = i.limits.logicVolts))).toContain('unknown name'));
  it('finds a wrong folder', () => expect(validateItem(good, 'espressif/other')).toHaveLength(1));
  it('finds a broken drawing', () => expect(broken((i) => delete i.drawing[0].w)).toContain('broken number'));
  it('finds a symbol that would be cut off', () => expect(broken((i) => (i.drawing[0].at = [70, 10]))).toContain('cut off'));
  it('finds a limit of a pin without a source', () => expect(broken((i) => (i.pins[0].limits = { railMilliampsMax: { value: 5, source: 'memory' } }))).toContain('not in the list of sources'));
  it('finds a limit that cannot belong to one pin', () => expect(broken((i) => (i.pins[0].limits = { supplyVoltsMax: i.limits.logicVolts }))).toContain('cannot be given for one pin'));
  it('finds a limit by a choice that does not exist', () => expect(broken((i) => (i.limits.logicVolts.by = { prop: 'color', values: { red: 1 } }))).toContain('is none'));
  it('finds a wrong I2C address', () => expect(broken((i) => (i.i2c = { addresses: ['0x9c'], source: 'guide' }))).toContain('7-bit'));
});

describe('checkWorks', () => {
  const good: Works = { as: 'gates', gates: { Y: ['nand', 'A', 'B'] }, drive: [{ supply: 5, high: [[0.2, 4]], low: [[0.17, 4]] }], source: 'datasheet' };
  const check = (works: object, pins = ['A', 'B', 'Y', 'Z']) => {
    const found: string[] = [];
    checkWorks({ ...good, ...works } as Works, new Set(pins), new Set(['lux']), (what) => found.push(what));
    return found.join('\n');
  };

  it('accepts a complete one', () => expect(check({})).toBe(''));
  it('finds an unknown behaviour', () => expect(check({ as: 'magic' })).toContain('unknown behaviour'));
  it('finds an unknown field', () => expect(check({ speed: 3 })).toContain('unknown field "speed"'));
  it('finds a pin that does not exist', () => expect(check({}, ['A', 'Y'])).toContain('pin "B" does not exist'));
  it('finds a gate with too few inputs', () => expect(check({ gates: { Y: ['and', 'A'] } })).toContain('wrong number of inputs'));
  it('finds an unknown gate', () => expect(check({ gates: { Y: ['maybe', 'A', 'B'] } })).toContain('unknown gate'));
  it('finds a missing strength', () => expect(check({ drive: [] })).toContain('"drive" is missing'));
  it('finds pairs that do not rise', () => expect(check({ drive: [{ supply: 5, low: [[0.4, 4], [0.2, 8]] }] })).toContain('have to rise'));
  it('finds a threshold that makes no sense', () => expect(check({ levels: { up: 0.3, down: 0.6 } })).toContain('"levels"'));
  it('finds lists of different length', () => {
    const works = { as: 'comparators', pins: { plus: ['A', 'B'], minus: ['Z'], out: ['Y'] }, drive: good.drive, source: 'datasheet' } as const;
    expect(check({ ...works, gates: undefined })).toContain('the same number of pins');
  });
  it('finds a missing job', () => expect(check({ as: 'timer', gates: undefined })).toContain('needs one pin for "trigger"'));
});
