import { drawItem, lookOf, toSvg } from '@coff/catalog';
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { BrokenChip, bringChips, changedChip, checkProject, chipSides, writeJson, chipFiles, chipItem, chipName, cleanSvg, crc32, openChips, readChip, readDrawing, readProject, settingsOf, withChip, withoutChip, writeChip, writeProject, zip, zipChip, type ChipFiles, type Project } from '../src/index.ts';
import { load } from './desk.ts';

const PROGRAM = '#include "wokwi-api.h"\nvoid chip_init(void) {}\n';
const made = (description: object | string, more: Partial<ChipFiles> = {}) => chipItem('t', { description: typeof description === 'string' ? description : JSON.stringify(description, null, 1), program: PROGRAM, ...more });
const wrong = (description: object | string, more: Partial<ChipFiles> = {}) => made(description, more).mistakes.map((m) => `${m.line}: ${m.text.en}`);

/** A PNG of one colour, made here. */
const png = (w: number, h: number): string => {
  const piece = (kind: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(kind, 'latin1'), data]);
    const ends = Buffer.alloc(8);
    ends.writeUInt32BE(data.length, 0);
    ends.writeUInt32BE(crc32(body), 4);
    return Buffer.concat([ends.subarray(0, 4), body, ends.subarray(4)]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(w, 0);
  head.writeUInt32BE(h, 4);
  head.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.alloc(h * (1 + 3 * w), 90);
  for (let y = 0; y < h; y++) rows[y * (1 + 3 * w)] = 0;
  return `data:image/png;base64,${Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), piece('IHDR', head), piece('IDAT', deflateSync(rows)), piece('IEND', Buffer.alloc(0))]).toString('base64')}`;
};

describe('the description of a chip', () => {
  it('puts the pins where they are on a chip with legs', () => {
    const { item, mistakes } = made({ name: 'Counter', author: 'somebody', pins: ['VCC', 'GND', 'RST', '', 'SCL', 'SDA'], look: { kind: 'dip' } });
    expect(mistakes).toEqual([]);
    const at = Object.fromEntries(item!.pins.map((p) => [p.id, [p.side, p.at[1]]]));
    // Down on the left, up on the right.
    expect(at).toEqual({ VCC: ['left', 1.27], GND: ['left', 3.81], RST: ['left', 6.35], 'NC.4': ['right', 6.35], SCL: ['right', 3.81], SDA: ['right', 1.27] });
    expect(item!.pins.map((p) => p.kind)).toEqual(['supply', 'ground', 'io', 'io', 'io', 'nc']);
  });

  it('gives a board whose rows of pins fit into a breadboard', () => {
    const { item } = made({ name: 'A board', pins: { left: ['VCC', 'GND'], right: ['OUT', 'IN'], bottom: ['X'] }, look: { color: 'green' } });
    const [vcc, , out] = item!.pins;
    expect(((out!.at[0] - vcc!.at[0]) / 2.54) % 1).toBeCloseTo(0, 6);
    expect(item!.pcb!.color).toBe('green');
    expect(toSvg(drawItem(item!), [0, 0, ...item!.size])).toContain('A board');
  });

  it('is as wide as somebody wants it, and its display with it', () => {
    const wide = (look: object) => made({ name: 'A', pins: ['VCC', 'GND'], display: { width: 96, height: 60 }, look });
    const screen = (look: object) => (wide(look).item!.drawing.find((s) => s.use === 'screen') as unknown as { w: number }).w;
    expect(wide({ width: 36 }).item!.size[0]).toBeCloseTo(36, -0.5);
    expect(screen({ width: 36 })).toBeGreaterThan(1.5 * screen({}));
    // Never smaller than what stands on it.
    expect(wide({ width: 5 }).item!.size[0]).toBeGreaterThan(10);
    expect(wrong({ name: 'A', pins: ['VCC', 'GND'], look: { kind: 'dip', width: 30 } }).join()).toMatch(/changes nothing/);
  });

  it('has the usual limits, or its own', () => {
    expect(made({ name: 'A', pins: ['VCC', 'GND'] }).item!.limits).toMatchObject({ supplyVoltsMin: { value: 1.8 }, supplyVoltsMax: { value: 5.5 }, ioVoltsMax: { value: 5.5 }, ioMilliampsMax: { value: 20 } });
    const { item } = made({ name: 'A', pins: ['VCC', 'GND'], electric: { supplyVolts: [3, 3.6], inputVoltsMax: 3.6, outputOhms: 100, pullOhms: 10000, supplyMilliamps: 12 } });
    expect(item!.limits).toMatchObject({ supplyVoltsMax: { value: 3.6 }, ioVoltsMax: { value: 3.6 }, supplyMilliamps: { value: 12 } });
    expect(item!.own!.ohms).toEqual({ out: 100, pull: 10000 });
  });

  it('turns controls into settings', () => {
    const { item } = made({ name: 'A', pins: ['VCC', 'GND'], controls: [{ id: 'level', label: { tr: 'Seviye', en: 'Level' }, type: 'range', min: 0, max: 100, step: 5, start: 20 }, { id: 'on', label: 'On', type: 'switch', start: 1 }, { id: 'mode', label: 'Mode', type: 'choice', options: ['slow', 'fast'] }] });
    // The slider is no word on a bag, as the ohms of a resistor are.
    expect(settingsOf(item!, undefined, 'en')).toEqual([]);
    expect(item!.props).toMatchObject({ level: { type: 'number', default: 20, min: 0, max: 100 }, on: { type: 'choice', default: '1' }, mode: { type: 'choice', default: '0' } });
  });

  it('names the line of each mistake', () => {
    expect(wrong('{\n "name": "A",\n "pins": ["VCC", "GND"\n}')[0]).toMatch(/^4: /);
    expect(wrong({ name: 'A', pins: ['VCC', 'OUT'] })[0]).toMatch(/GND/);
    expect(wrong({ name: 'A', pins: ['VCC', 'GND', 'A', 'A'] })[0]).toMatch(/^7: .*A/);
    expect(wrong({ name: 'A', pins: ['VCC', 'GND'], controls: [{ id: 'x', label: 'X', type: 'knob' }] })[0]).toMatch(/^11: The type of a control/);
    expect(wrong({ name: 'A', pins: ['VCC', 'GND'], display: { width: 5000, height: 10 } })[0]).toMatch(/^8: /);
    expect(wrong('[]')).toHaveLength(1);
    expect(wrong('')).toHaveLength(1);
    expect(wrong({ name: 'A', pins: ['VCC', 'GND'], look: { kind: 'picture' } })[0]).toMatch(/no picture/);
    // Something unknown is only worth a note.
    const { item, mistakes } = made({ name: 'A', pins: ['VCC', 'GND'], colour: 'red' });
    expect(item).toBeDefined();
    expect(mistakes).toMatchObject([{ note: true }]);
  });

  it('gives a chip a name for its files', () => {
    expect(chipName('Işık Sensörü 2')).toBe('isik-sensoru-2');
    expect(chipName('???')).toBe('chip');
    expect(chipName('a', ['a', 'a-2'])).toBe('a-3');
  });
});

describe('a picture of one\'s own', () => {
  it('takes PNG with a sensible size only', () => {
    expect(readDrawing(png(40, 20))).toMatchObject({ width: 40, height: 20 });
    expect(readDrawing('data:image/png;base64,AAAA')).toHaveProperty('wrong');
    expect(readDrawing('https://example.org/a.png')).toHaveProperty('wrong');
    expect(readDrawing('data:text/html;base64,PGI+')).toHaveProperty('wrong');
    const { item } = made({ name: 'A', pins: ['VCC', 'GND'], look: { kind: 'picture', width: 30, places: { VCC: [3, 4] } } }, { picture: png(40, 20) });
    expect(item!.size).toEqual([30, 15]);
    expect(item!.pins[0]!.at).toEqual([3, 4]);
  });

  it('writes an SVG anew without anything that could act', () => {
    const drawing = cleanSvg(`<?xml version="1.0"?><!DOCTYPE svg [<!ENTITY x "y">]><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 20 10" onload="alert(1)">
      <script>alert(2)</script><style>.a{fill:#f00;background:url(http://example.org/x)}</style>
      <foreignObject><body>hi</body></foreignObject><a href="javascript:alert(3)"><rect class="a" width="5" height="5" onclick="alert(4)" style="fill:url(http://example.org/y)"/></a>
      <image href="http://example.org/z.png" width="4" height="4"/><use xlink:href="http://example.org/#q"/><circle cx="5" cy="5" r="2" fill="blue"/></svg>`);
    if ('wrong' in drawing) throw new Error(drawing.wrong.en);
    const text = decodeURIComponent(drawing.href.includes(';base64,') ? atob(drawing.href.split(',')[1]!) : drawing.href);
    expect([drawing.width, drawing.height]).toEqual([20, 10]);
    expect(text).toContain('<circle');
    expect(text).not.toMatch(/script|onload|onclick|javascript|example\.org|foreignObject|<image|ENTITY/i);
  });
  it('says so when it is no picture', () => {
    for (const text of ['', 'hello', '<svg>', '<svg viewBox="0 0 1 1">'.padEnd(500_000, 'x'), `<svg viewBox="0 0 9 9">${'<g>'.repeat(3000)}${'</g>'.repeat(3000)}</svg>`]) expect(cleanSvg(text), text.slice(0, 30)).toHaveProperty('wrong');
  });
});

describe('the files of a chip', () => {
  const chip: ChipFiles = { description: JSON.stringify({ name: 'Işık', pins: ['VCC', 'GND', 'OUT'] }), program: PROGRAM };
  it('travels inside of a project', () => {
    const project: Project = { format: 1, name: 'p', items: [{ uid: 'c', item: 'own/light', at: [0, 0], rot: 0 }], wires: [], chips: { light: chip } };
    expect(readProject(writeProject(project)).chips).toEqual({ light: chip });
    const spoiled = (chips: unknown) => () => readProject(JSON.stringify({ ...project, chips }));
    expect(spoiled([])).toThrow();
    expect(spoiled({ '../x': chip })).toThrow();
    expect(spoiled({ light: { ...chip, program: 5 } })).toThrow();
    expect(spoiled({ light: { ...chip, picture: 'https://example.org/a.png' } })).toThrow(BrokenChip);
    expect(spoiled({ light: { ...chip, description: '{' } })).toThrow(BrokenChip);
    expect(spoiled(Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`c${i}`, chip])))).toThrow();
    expect(readChip('light', { ...chip, more: 1 })).toEqual(chip);
  });

  it('is written so that people can read it', () => {
    const value = { name: 'Test', pins: { left: ['VCC', 'GND'], right: ['OUT'] }, controls: [{ id: 'a', label: { tr: 'Işık', en: 'Light' }, type: 'range', min: 0, max: 100, step: 0.5, start: 20, unit: '%' }], look: {} };
    const text = writeJson(value);
    expect(JSON.parse(text)).toEqual(value);
    expect(text.split('\n')).toEqual(['{', '  "name": "Test",', '  "pins": { "left": ["VCC", "GND"], "right": ["OUT"] },', '  "controls": [', ...text.split('\n').slice(4, -4), '    }', '  ],', '  "look": {}', '}']);
    expect(chipSides(['1', '2', '3', '4', '5'])).toEqual({ left: ['1', '2', '3'], right: ['', '5', '4'], top: [], bottom: [] });
    expect(chipSides({ top: ['A'], left: 3 })).toEqual({ left: [], right: [], top: ['A'], bottom: [] });
  });

  it('goes into one file and into a .zip, and comes back', async () => {
    const all = { name: 'light', chip: { ...chip, picture: png(4, 4) } };
    expect(await openChips(new TextEncoder().encode(writeChip(all)))).toEqual([all]);
    expect([...chipFiles(all).keys()]).toEqual(['light.chip.json', 'light.chip.c', 'light.png']);
    // A picture that is too big is not left out without a word.
    for (const length of [320_000, 500_000]) {
      const why = await openChips(zip(chipFiles(all).set('light.png', new Uint8Array(length)))).catch((e: unknown) => (e instanceof BrokenChip ? e.words().en : 'other'));
      expect(why).toBe('The chip "light": The picture is too big. It can have 300 KB at most.');
    }
    expect(await openChips(zipChip(all))).toEqual([all]);
  });

  it('is written for other tools in the form that they know, and loses nothing on the way back', async () => {
    const description = `${writeJson({ name: { tr: 'Işık', en: 'Light' }, pins: { left: ['VCC', 'GND', 'IN'], right: ['OUT'], bottom: ['X'] }, controls: [{ id: 'lux', label: { tr: 'Işık', en: 'Light' }, type: 'range', min: 0, max: 9, start: 3 }, { id: 'on', label: 'On', type: 'switch' }, { id: 'baud', label: 'Baud', type: 'choice', options: [{ value: 9600, label: '9600' }, { value: 4800, label: '4800' }] }], look: { color: 'red' } })}\n`;
    const all = { name: 'light', chip: { description, program: PROGRAM } };
    const plain = JSON.parse(chipFiles(all).get('light.chip.json') as string) as Record<string, unknown>;
    expect(plain).toMatchObject({
      name: 'Light',
      pins: ['VCC', 'GND', 'IN', 'X', '', '', '', 'OUT'],
      controls: [{ id: 'lux', label: 'Light', type: 'range', min: 0, max: 9 }, { id: 'on', type: 'range', min: 0, max: 1, step: 1 }, { id: 'baud', type: 'range', min: 4800, max: 9600, step: 1 }],
      look: { color: 'red' },
    });
    expect(await openChips(zipChip(all))).toEqual([all]);
    // Somebody gave it another name there.
    const [back] = await openChips(zip(new Map([['light.chip.json', JSON.stringify({ ...plain, name: 'Lamp' })], ['light.chip.c', PROGRAM]])));
    expect(JSON.parse(back!.chip.description)).toEqual({ ...(JSON.parse(description) as object), name: 'Lamp' });
  });

  it('finds chips in the archive of another tool', async () => {
    const data = zip(new Map([['diagram.json', '{}'], ['sketch.ino', ''], ['My Counter.chip.json', chip.description], ['My Counter.chip.c', PROGRAM], ['sub/chip.json', chip.description], ['sub/chip.c', PROGRAM], ['alone.chip.json', '{}']]));
    expect((await openChips(data)).map((c) => c.name)).toEqual(['my-counter', 'sub']);
  });

  it('says no to everything else', async () => {
    for (const data of ['', '{}', '[]', '{"format":1,"chip":"a"}', `{"format":1,"chip":"../a","description":"{}","program":""}`]) await expect(openChips(new TextEncoder().encode(data)), data).rejects.toThrow();
    await expect(openChips(zip(new Map([['a.txt', 'x']])))).rejects.toThrow();
  });
});

describe('the words on a chip', () => {
  it('stand there in the language of the person, and move no pin', () => {
    const [en, tr] = (['en', 'tr'] as const).map((lang) => chipItem('x', { description: '{ "name": "A", "pins": ["GND", "OUT"], "look": { "text": { "tr": "Yağmur sensörü", "en": "Rain" } } }', program: '' }, lang).item!);
    const words = (item: typeof en) => item!.drawing.flatMap((s) => ('text' in s ? [s.text] : []));
    expect([words(en), words(tr)]).toEqual([['Rain'], ['Yağmur sensörü']]);
    expect([tr!.size, tr!.pins]).toEqual([en!.size, en!.pins]);
    // Each is drawn for itself.
    expect(lookOf(tr!)).not.toBe(lookOf(en!));
  });
});

describe('chips on their way into a project', () => {
  const a: ChipFiles = { description: '{ "pins": ["GND", "A"] }', program: PROGRAM };
  const b: ChipFiles = { ...a, program: `${PROGRAM}// another\n` };
  const desk = (chips: Record<string, ChipFiles>, ...names: string[]): Project => ({ format: 1, name: '', items: names.map((n, i) => ({ uid: `i${i}`, item: `own/${n}`, at: [i * 50, 0], rot: 0 })), wires: [], chips });

  it('keep their name, or get another one when it is taken', () => {
    const one = withChip(desk({}), { name: 'x', chip: a })!;
    expect(one.name).toBe('x');
    expect(withChip(one.project, { name: 'x', chip: a })).toEqual({ project: one.project, name: 'x' });
    const two = withChip(one.project, { name: 'x', chip: b })!;
    expect([two.name, two.project.chips]).toEqual(['x-2', { x: a, 'x-2': b }]);
    // Pasted once more it is the chip that is there, and not a third one.
    expect(withChip(two.project, { name: 'x', chip: b })).toEqual({ project: two.project, name: 'x-2' });
    expect(withChip(desk(Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`c${i}`, a]))), { name: 'x', chip: a })).toBeUndefined();
  });

  it('come along with a copied piece of a circuit', () => {
    const { project, copy } = bringChips(desk({ x: a }, 'x'), desk({ x: b, y: a, z: a }, 'x', 'y', 'constructor'));
    expect(project.chips).toEqual({ x: a, 'x-2': b, y: a });
    expect(copy.items.map((i) => i.item)).toEqual(['own/x-2', 'own/y', 'own/constructor']);
  });

  it('keep their wires while their pins change', () => {
    const pins = (...names: string[]) => ({ description: writeJson({ pins: names }) });
    const wire = (id: string, pin: string, to = 'A') => ({ id, from: ['i0', pin] as [string, string], to: ['i1', to] as [string, string], color: 'red' as const });
    const all: Project = { ...desk({ x: { ...a, ...pins('GND', 'IN', 'OUT') }, y: a }, 'x', 'y'), wires: [wire('w1', 'GND', 'GND'), wire('w2', 'OUT')] };
    const ends = (p: Project) => p.wires.map((w) => `${w.id} ${w.from[1]}`);
    const renamed = changedChip(all, 'x', pins('GND', 'IN', 'Q'));
    expect([ends(renamed.project), renamed.off]).toEqual([['w1 GND', 'w2 Q'], []]);
    const gone = changedChip(all, 'x', pins('GND', 'IN'));
    expect([ends(gone.project), gone.off.map((w) => w.id)]).toEqual([['w1 GND'], ['w2']]);
    const back = changedChip(gone.project, 'x', pins('OUT', 'GND', 'IN', 'VCC'), gone.off);
    expect([ends(back.project), back.off]).toEqual([['w1 GND', 'w2 OUT'], []]);
  });

  it('go with everything that is one', () => {
    const all: Project = { ...desk({ x: a, y: b }, 'x', 'y'), wires: [{ id: 'w', from: ['i0', 'A'], to: ['i1', 'A'], color: 'red' }] };
    const left = withoutChip(all, 'x');
    expect([left.items.length, left.wires, left.chips]).toEqual([1, [], { y: b }]);
    expect('chips' in withoutChip(left, 'y')).toBe(false);
  });
});

describe('the rules', () => {
  it('find too many volts at a chip with limits of its own', () => {
    const chip: ChipFiles = { description: JSON.stringify({ name: 'Low', pins: ['VCC', 'GND', 'IN'], electric: { supplyVolts: [3, 3.6], inputVoltsMax: 3.6 } }), program: PROGRAM };
    const { item } = chipItem('low', chip);
    const uno = load('arduino/uno-r3');
    const check = (wires: [string, string][]) => checkProject({ format: 1, name: '', items: [{ uid: 'u', item: uno.id, at: [0, 0], rot: 0 }, { uid: 'c', item: 'own/low', at: [100, 0], rot: 0 }], wires: wires.map(([a, b], i) => ({ id: `w${i}`, from: ['u', a], to: ['c', b], color: 'red' })), chips: { low: chip } }, new Map([[uno.id, uno], [item!.id, item!]])).map((f) => f.rule);
    expect(check([['5V', 'VCC'], ['GND1', 'GND']])).not.toEqual([]);
    expect(check([['3V3', 'VCC'], ['GND1', 'GND'], ['D8', 'IN']])).toContain('too-many-volts');
    expect(check([['3V3', 'VCC'], ['GND1', 'GND']])).toEqual([]);
  });
});
