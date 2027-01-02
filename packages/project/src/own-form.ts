import { OWN, type Control, type Item, type Lang, type Pin, type PinKind, type Point, type Prop, type Shape, type Side, type Text } from '@coff/catalog';
import { readJson, type Mistake, type Read } from './own-json.ts';
import { PICTURE_ROOM, readDrawing, type Drawing } from './own-picture.ts';
import { isModelText, modelItem } from './spice-item.ts';

// A chip of one's own is a description (chip.json), a program (chip.c) and, if wanted, a picture. docs/custom-chips.md
// tells how to write them. This file reads the description and makes the item out of it that the desk, the rules and the
// circuit work with. The program is looked at in packages/sketch.

/** The files of a chip, as they are kept in a project. */
export interface ChipFiles {
  /** Text of chip.json. */
  description: string;
  /** Text of chip.c, or of the model of a maker (model.lib) when the description names one. */
  program: string;
  /** Its picture as a data address. */
  picture?: string;
}

/** Limits for what may come from anywhere. */
export const CHIP_ROOM = { chips: 50, description: 100_000, program: 400_000, pins: 64, controls: 16, options: 24, side: 800, dots: 384_000 } as const;

/** What holds for a chip whose description says nothing about it. docs/custom-chips.md names these numbers. */
export const CHIP_USUAL = { supplyVolts: [1.8, 5.5], supplyMilliamps: 1, inputVoltsMax: 5.5, outputOhms: 40, outputMilliampsMax: 20, pullOhms: 45_000 } as const;
/** An input is 1 from this share of the supply on, and 0 again below the other one. */
export const CHIP_LEVELS = { up: 0.5, down: 0.48 } as const;

const SUPPLY = /^(?:vcc|vdd|vin|vbus|vsup|vs|v\+|\+?5v|\+?3v3|\+?3\.3v|\+?3v)(?:[._]?\d+)?$/i;
const GROUND = /^(?:[ad]?gnd|vss|v-|0v)(?:[._]?\d+)?$/i;
export const isChipName = (name: string): boolean => /^[a-z0-9][a-z0-9-]{0,39}$/.test(name);
const NAME = /^[\p{L}\p{N}_+\-./~#* ]{1,16}$/u;

const ASCII: Record<string, string> = { ç: 'c', ğ: 'g', ı: 'i', ö: 'o', ş: 's', ü: 'u' };
/** The name of a chip as a file can have it, one that is not taken yet. */
export function chipName(name: string, taken: Iterable<string> = []): string {
  const plain = name.toLocaleLowerCase('tr').replace(/[çğıöşü]/g, (c) => ASCII[c]!).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 36).replace(/-+$/, '') || 'chip';
  const used = new Set(taken);
  if (!used.has(plain)) return plain;
  for (let i = 2; ; i++) if (!used.has(`${plain}-${i}`)) return `${plain}-${i}`;
}

const COLORS = ['black', 'blue', 'green', 'red', 'white', 'purple', 'teal', 'tan'] as const;
const LOOKS = ['board', 'dip', 'picture'] as const;
const SIDES = ['left', 'right', 'top', 'bottom'] as const;

/** A list of pins is counted like the legs of a chip: down the left side, then up the right side. */
function bothSides(all: string[]): Pick<Record<Side, string[]>, 'left' | 'right'> {
  const half = Math.ceil(all.length / 2);
  return { left: all.slice(0, half), right: [...all.slice(half), ...(all.length % 2 ? [''] : [])].reverse() };
}

/** The names of the pins along each side, out of what a description says about them. */
export function chipSides(pins: unknown): Record<Side, string[]> {
  const words = (list: unknown) => (Array.isArray(list) ? list.map((v) => (typeof v === 'string' ? v : '')) : []);
  if (Array.isArray(pins)) return { ...bothSides(words(pins)), top: [], bottom: [] };
  const from = (typeof pins === 'object' && pins !== null ? pins : {}) as Partial<Record<Side, unknown>>;
  return { left: words(from.left), right: words(from.right), top: words(from.top), bottom: words(from.bottom) };
}

/** What a description says, checked. */
interface Described {
  name: Text;
  /** Names along each side, from top to bottom and from left to right. '' is a free place. */
  sides: Record<Side, string[]>;
  controls: Control[];
  display?: [number, number];
  look: { kind: (typeof LOOKS)[number]; color: (typeof COLORS)[number]; text: Text; width?: number; places: Map<string, Point>; screen?: [number, number, number] };
  electric: { supply: [number, number]; draws: number; input: number; ohms: number; most: number; pull: number };
}

export interface MadeChip {
  /** Left out while something is wrong. */
  item?: Item;
  mistakes: Mistake[];
}

/** Letters behind which a change of a chip can be seen. */
export function stampOf(chip: ChipFiles): string {
  const text = `${chip.description}\0${chip.program}\0${chip.picture ?? ''}`;
  let [a, b] = [0x9dc5, 0x1c9d];
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b + text.charCodeAt(i), 0x5bd1e995) ^ (b >>> 13);
  }
  return (a >>> 0).toString(36) + (b >>> 0).toString(36) + text.length.toString(36);
}

/** The item of a chip, or what is wrong with its description. `lang`: what is printed on it can be there in two languages. */
export function chipItem(name: string, chip: ChipFiles, lang: Lang = 'en'): MadeChip {
  const read = readJson(chip.description);
  if (!('at' in read)) return { mistakes: [read] };
  if (isModelText(read.value)) return modelItem(name, chip, read, lang);
  const mistakes: Mistake[] = [];
  const drawing = chip.picture === undefined ? undefined : readDrawing(chip.picture);
  const said = describe(read, mistakes, name, drawing);
  if (!said || mistakes.some((m) => !m.note)) return { mistakes };
  return { item: build(name, chip, said, drawing as Drawing | undefined, lang), mistakes };
}

/** Reads the description. Everything that is wrong goes into `mistakes`, each at its place. */
function describe(read: Read, mistakes: Mistake[], fallback: string, drawing: Drawing | { wrong: Text } | undefined): Described | undefined {
  const bad = (at: string, tr: string, en: string) => void mistakes.push({ ...read.at(at), text: { tr, en } });
  const hint = (at: string, tr: string, en: string) => void mistakes.push({ ...read.at(at), text: { tr, en }, note: true });
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
  const d = read.value;
  if (!isObject(d)) return bad('', 'Açıklama süslü parantezle başlamalı: { … }', 'The description has to begin with a curly bracket: { … }');

  /** What is known in an object. Something else is named, so that a slip of the finger does not stay unseen. */
  const known = (o: Record<string, unknown>, at: string, names: readonly string[]) => {
    for (const key of Object.keys(o)) if (!names.includes(key)) hint(at ? `${at}.${key}` : key, `"${key}" burada bilinmiyor, dikkate alınmaz. Bilinenler: ${names.join(', ')}.`, `"${key}" is not known here and is left out. Known are: ${names.join(', ')}.`);
  };
  const number = (o: Record<string, unknown>, at: string, key: string, usual: number, min: number, max: number): number => {
    const v = o[key];
    if (v === undefined) return usual;
    if (typeof v === 'number' && v >= min && v <= max) return v;
    bad(`${at}.${key}`, `"${key}" ${min} ile ${max} arasında bir sayı olmalı.`, `"${key}" has to be a number from ${min} to ${max}.`);
    return usual;
  };
  const words = (v: unknown, at: string, usual: string, most: number): Text => {
    if (v === undefined) return { tr: usual, en: usual };
    if (typeof v === 'string' && v.trim() && v.length <= most) return { tr: v, en: v };
    if (isObject(v) && typeof v.tr === 'string' && typeof v.en === 'string' && v.tr.trim() && v.en.trim() && Math.max(v.tr.length, v.en.length) <= most) return { tr: v.tr, en: v.en };
    bad(at, `Buraya tırnak içinde en çok ${most} harflik bir metin yaz.`, `Write a text in quotes here, with ${most} letters at most.`);
    return { tr: usual, en: usual };
  };

  known(d, '', ['name', 'author', 'pins', 'controls', 'display', 'look', 'electric', '$schema', 'version', 'license', 'description']);
  const name = words(d.name, 'name', fallback, 60);

  const sides: Record<Side, string[]> = { left: [], right: [], top: [], bottom: [] };
  const seen = new Set<string>();
  const names = (list: unknown, at: string): string[] => {
    if (!Array.isArray(list)) return (bad(at, 'Buraya köşeli parantez içinde pin adları yaz: ["VCC", "GND", "OUT"]', 'Write the names of pins in square brackets here: ["VCC", "GND", "OUT"]'), []);
    return list.map((v: unknown, i) => {
      if (v === '') return '';
      if (typeof v !== 'string' || !NAME.test(v) || v !== v.trim()) return (bad(`${at}.${i}`, 'Pin adı en çok 16 harf, rakam ya da _ + - . / işareti olabilir.', 'The name of a pin has up to 16 letters, digits or the signs _ + - . /'), '');
      if (seen.has(v)) return (bad(`${at}.${i}`, `"${v}" adında bir pin zaten var. İkisini ayır: "${v}.1" ve "${v}.2".`, `There is a pin "${v}" already. Tell them apart: "${v}.1" and "${v}.2".`), '');
      seen.add(v);
      return v;
    });
  };
  if (isObject(d.pins)) {
    known(d.pins, 'pins', SIDES);
    for (const side of SIDES) if (d.pins[side] !== undefined) sides[side] = names(d.pins[side], `pins.${side}`);
  } else if (d.pins === undefined) bad('', 'Çipin pinleri eksik. Şöyle yaz: "pins": ["VCC", "GND", "IN", "OUT"]', 'The pins of the chip are missing. Write: "pins": ["VCC", "GND", "IN", "OUT"]');
  else Object.assign(sides, bothSides(names(d.pins, 'pins')));
  const pins = SIDES.flatMap((s) => sides[s].filter(Boolean));
  if (SIDES.reduce((sum, s) => sum + sides[s].length, 0) > CHIP_ROOM.pins) bad('pins', `Bir çipin en çok ${CHIP_ROOM.pins} pini olabilir.`, `A chip can have ${CHIP_ROOM.pins} pins at most.`);
  else if (!mistakes.some((m) => !m.note)) {
    if (!pins.length) bad('pins', 'Çipin en az bir pini olmalı.', 'The chip needs a pin at least.');
    else if (!pins.some((p) => GROUND.test(p))) bad('pins', 'Çipin GND pini yok. Akım GND üzerinden geri döner, bu yüzden her çipin bir GND pini olur. Listeye "GND" ekle.', 'The chip has no GND pin. The current goes back through GND, so every chip has one. Add "GND" to the list.');
  }

  const controls: Control[] = [];
  if (d.controls !== undefined && !Array.isArray(d.controls)) bad('controls', 'Buraya köşeli parantez içinde ayarlar yaz: [ { "id": "level", … } ]', 'Write the controls in square brackets here: [ { "id": "level", … } ]');
  else if ((d.controls?.length ?? 0) > CHIP_ROOM.controls) bad('controls', `Bir çipin en çok ${CHIP_ROOM.controls} ayarı olabilir.`, `A chip can have ${CHIP_ROOM.controls} controls at most.`);
  else
    for (const [i, c] of ((d.controls ?? []) as unknown[]).entries()) {
      const at = `controls.${i}`;
      if (!isObject(c)) {
        bad(at, 'Bir ayar süslü parantezle yazılır: { "id": "level", "type": "range", "min": 0, "max": 100 }', 'A control is written in curly brackets: { "id": "level", "type": "range", "min": 0, "max": 100 }');
        continue;
      }
      if (typeof c.id !== 'string' || !/^[A-Za-z_][\w-]{0,31}$/.test(c.id)) {
        bad(c.id === undefined ? at : `${at}.id`, 'Ayarın "id" adı eksik ya da uygun değil. Program ayarı bu adla bulur. Harfle başlar, içinde harf, rakam ve _ olur.', 'The "id" of the control is missing or does not fit. The program finds the control by it. It begins with a letter and has letters, digits and _ in it.');
        continue;
      }
      if (controls.some((o) => o.id === c.id)) {
        bad(`${at}.id`, `"${c.id}" adında bir ayar zaten var.`, `There is a control "${c.id}" already.`);
        continue;
      }
      const own = { id: c.id, label: words(c.label, `${at}.label`, c.id, 40), ...(c.start === undefined && { open: true as const }) };
      const type = c.type ?? 'range';
      if (type === 'range') {
        known(c, at, ['id', 'label', 'type', 'min', 'max', 'step', 'start', 'unit']);
        const min = number(c, at, 'min', 0, -1e9, 1e9);
        const max = number(c, at, 'max', 100, -1e9, 1e9);
        if (!(max > min)) {
          bad(`${at}.max`, '"max" değeri "min" değerinden büyük olmalı.', '"max" has to be larger than "min".');
          continue;
        }
        const step = number(c, at, 'step', max - min < 2 ? (max - min) / 100 : 1, (max - min) / 1e9, max - min);
        controls.push({ ...own, type, min, max, step, start: number(c, at, 'start', min, min, max), unit: c.unit === undefined ? '' : words(c.unit, `${at}.unit`, '', 8).en });
      } else if (type === 'switch') {
        known(c, at, ['id', 'label', 'type', 'start']);
        controls.push({ ...own, type, start: c.start === true ? 1 : number({ start: c.start === false ? 0 : c.start }, at, 'start', 0, 0, 1) });
      } else if (type === 'choice') {
        known(c, at, ['id', 'label', 'type', 'options', 'start']);
        if (!Array.isArray(c.options) || c.options.length < 2 || c.options.length > CHIP_ROOM.options) {
          bad(c.options === undefined ? at : `${at}.options`, `Seçenekler eksik. En az 2, en çok ${CHIP_ROOM.options} tane yaz: "options": ["slow", "fast"]`, `The options are missing. Write 2 to ${CHIP_ROOM.options} of them: "options": ["slow", "fast"]`);
          continue;
        }
        const options = c.options.map((o: unknown, n) => {
          const plain = isObject(o) && !('tr' in o);
          return { value: plain ? number(o, `${at}.options.${n}`, 'value', n, -1e9, 1e9) : n, label: words(plain ? o.label : o, `${at}.options.${n}`, String(n), 40) };
        });
        const start = number(c, at, 'start', options[0]!.value, -1e9, 1e9);
        if (!options.some((o) => o.value === start)) bad(`${at}.start`, 'Seçeneklerin hiçbiri bu değerde değil.', 'None of the options has this value.');
        controls.push({ ...own, type, options, start });
      } else bad(`${at}.type`, 'Ayar türü "range" (sürgü), "switch" (anahtar) ya da "choice" (seçenekler) olabilir.', 'The type of a control is "range" (a slider), "switch" or "choice" (a list).');
    }

  let display: [number, number] | undefined;
  if (d.display !== undefined) {
    if (!isObject(d.display)) bad('display', 'Ekran şöyle yazılır: "display": { "width": 128, "height": 64 }', 'A display is written like this: "display": { "width": 128, "height": 64 }');
    else {
      known(d.display, 'display', ['width', 'height']);
      for (const key of ['width', 'height']) if (d.display[key] === undefined) bad('display', `Ekranın "${key}" değeri eksik.`, `"${key}" of the display is missing.`);
      display = [number(d.display, 'display', 'width', 128, 1, CHIP_ROOM.side), number(d.display, 'display', 'height', 64, 1, CHIP_ROOM.side)];
      if (!display.every(Number.isInteger)) bad('display', 'Ekranın boyu tam sayı olmalı.', 'The size of the display has to be whole numbers.');
      if (display[0] * display[1] > CHIP_ROOM.dots) bad('display', `Ekranda en çok ${CHIP_ROOM.dots} nokta olabilir.`, `The display can have ${CHIP_ROOM.dots} dots at most.`);
    }
  }

  const look: Described['look'] = { kind: drawing ? 'picture' : 'board', color: 'blue', text: name, places: new Map() };
  if (d.look !== undefined && !isObject(d.look)) bad('look', 'Görünüş şöyle yazılır: "look": { "kind": "board", "color": "blue" }', 'The look is written like this: "look": { "kind": "board", "color": "blue" }');
  else if (d.look) {
    const l = d.look;
    known(l, 'look', ['kind', 'color', 'text', 'width', 'places', 'screen']);
    const one = <T extends string>(key: string, all: readonly T[], usual: T): T => {
      if (l[key] === undefined || all.includes(l[key] as T)) return (l[key] as T | undefined) ?? usual;
      bad(`look.${key}`, `Burada şunlardan biri olabilir: ${all.join(', ')}.`, `One of these can stand here: ${all.join(', ')}.`);
      return usual;
    };
    look.kind = one('kind', LOOKS, look.kind);
    look.color = one('color', COLORS, look.color);
    if (l.text !== undefined) look.text = l.text === '' ? { tr: '', en: '' } : words(l.text, 'look.text', name.en, 40);
    if (l.width !== undefined) look.width = number(l, 'look', 'width', 25, 5, 200);
    if (l.places !== undefined) {
      if (!isObject(l.places)) bad('look.places', 'Pinlerin yeri milimetre olarak yazılır: "places": { "OUT": [2.54, 5.08] }', 'The places of pins are written in millimetres: "places": { "OUT": [2.54, 5.08] }');
      else
        for (const [pin, at] of Object.entries(l.places)) {
          if (!seen.has(pin)) hint(`look.places.${pin}`, `Çipin "${pin}" adında bir pini yok.`, `The chip has no pin "${pin}".`);
          else if (Array.isArray(at) && at.length === 2 && at.every((v) => typeof v === 'number' && v >= 0 && v <= 200)) look.places.set(pin, at as Point);
          else bad(`look.places.${pin}`, 'Yer, sol üst köşeden sağa ve aşağı milimetre olarak iki sayıdır: [2.54, 5.08]', 'A place is two numbers in millimetres from the top left corner, to the right and down: [2.54, 5.08]');
        }
    }
    if (l.screen !== undefined) {
      if (Array.isArray(l.screen) && l.screen.length === 3 && l.screen.every((v) => typeof v === 'number' && v >= 0 && v <= 200) && l.screen[2]! > 1) look.screen = l.screen as [number, number, number];
      else bad('look.screen', 'Ekranın resim üstündeki yeri üç sayıdır: soldan, yukarıdan ve genişlik, milimetre olarak.', 'The place of the display on the picture is three numbers: from the left, from the top and its width, in millimetres.');
    }
  }
  if (drawing && 'wrong' in drawing) mistakes.push({ ...read.at('look'), text: drawing.wrong });
  else if (look.kind === 'picture' && !drawing) bad('look.kind', 'Çipin resmi yok. Önce bir resim ekle ya da "board" yaz.', 'The chip has no picture. Add one first, or write "board".');
  if (look.kind === 'dip') {
    if (look.width !== undefined) hint('look.width', 'Bacaklı bir çipin eni pin sayısından bulunur, bu satır bir şey değiştirmez.', 'The size of a chip with legs comes from its pins, this line changes nothing.');
    if (sides.top.length || sides.bottom.length) bad('pins', 'Bacaklı bir çipin pinleri yalnız solda ve sağda olur.', 'A chip with legs has pins on the left and on the right only.');
    if (display) bad('look.kind', 'Bacaklı bir çipe ekran sığmaz. "board" yaz.', 'There is no room for a display on a chip with legs. Write "board".');
  }

  const electric: Described['electric'] = { supply: [...CHIP_USUAL.supplyVolts], draws: CHIP_USUAL.supplyMilliamps, input: CHIP_USUAL.inputVoltsMax, ohms: CHIP_USUAL.outputOhms, most: CHIP_USUAL.outputMilliampsMax, pull: CHIP_USUAL.pullOhms };
  if (d.electric !== undefined && !isObject(d.electric)) bad('electric', 'Elektrik sınırları şöyle yazılır: "electric": { "supplyVolts": [3, 5.5] }', 'The electrical limits are written like this: "electric": { "supplyVolts": [3, 5.5] }');
  else if (d.electric) {
    const e = d.electric;
    known(e, 'electric', ['supplyVolts', 'supplyMilliamps', 'inputVoltsMax', 'outputOhms', 'outputMilliampsMax', 'pullOhms']);
    const volts = e.supplyVolts;
    if (volts !== undefined) {
      if (Array.isArray(volts) && volts.length === 2 && volts.every((v) => typeof v === 'number' && v >= 0.5 && v <= 60) && volts[0]! <= volts[1]!) electric.supply = volts as [number, number];
      else bad('electric.supplyVolts', 'Besleme iki sayıdır, en az ve en çok kaç volt: [3, 5.5]', 'The supply is two numbers, the lowest and the highest voltage: [3, 5.5]');
    }
    electric.draws = number(e, 'electric', 'supplyMilliamps', electric.draws, 0.001, 5000);
    // Without a word about it the inputs bear as much as the supply.
    electric.input = number(e, 'electric', 'inputVoltsMax', Math.max(electric.input, electric.supply[1]), 0.5, 60);
    electric.ohms = number(e, 'electric', 'outputOhms', electric.ohms, 1, 1e6);
    electric.most = number(e, 'electric', 'outputMilliampsMax', electric.most, 0.01, 5000);
    electric.pull = number(e, 'electric', 'pullOhms', electric.pull, 100, 1e7);
  }
  return { name, sides, controls, ...(display && { display }), look, electric };
}

const GRID = 2.54;
const cents = (v: number): number => Math.round(v * 100) / 100;

/** Kind of a pin after its name. What the program does with it is found out later, see packages/sketch/src/own/item.ts. */
const kindOf = (name: string): PinKind => (GROUND.test(name) ? 'ground' : SUPPLY.test(name) ? 'supply' : 'io');

function build(name: string, chip: ChipFiles, d: Described, drawing: Drawing | undefined, lang: Lang): Item {
  const { sides, look, display, electric } = d;
  const { size, places, shapes, pcb } = look.kind === 'dip' ? asDip(d, lang) : look.kind === 'picture' ? asPicture(d, drawing!) : asBoard(d, lang);
  const style = look.kind === 'dip' ? { style: 'lead' as const } : {};
  const pins = SIDES.flatMap((side) =>
    sides[side].flatMap((id, i): Pin[] => {
      const at = places(side, i, id);
      if (id) return [{ id, at, kind: kindOf(id), side, ...style }];
      // The free leg of a chip is there, but leads nowhere.
      return look.kind === 'dip' ? [{ id: `NC.${side === 'left' ? i + 1 : sides.left.length + sides.right.length - i}`, label: 'NC', at, kind: 'nc', side, ...style }] : [];
    }),
  );
  const limit = (value: number) => ({ value, source: 'own' });
  const props = Object.fromEntries(d.controls.map((c): [string, Prop] => [c.id, propOf(c)]));
  return {
    format: 1,
    id: OWN + name,
    kind: 'part',
    brand: 'Generic',
    name: d.name.en,
    ...(d.name.tr !== d.name.en && { title: d.name }),
    category: display ? 'display' : 'chip',
    summary: { tr: 'Bu çipi sen yaptın. Nasıl davranacağını programı söyler.', en: 'You made this chip. Its program says how it behaves.' },
    size,
    ...(pcb && { pcb }),
    ...(d.controls.length && { props }),
    pins,
    drawing: shapes,
    limits: {
      supplyVoltsMin: limit(electric.supply[0]),
      supplyVoltsMax: limit(electric.supply[1]),
      supplyMilliamps: limit(electric.draws),
      ioVoltsMax: limit(electric.input),
      inputHighVoltsMin: { value: cents(5 * CHIP_LEVELS.up), ofSupply: CHIP_LEVELS.up, source: 'own' },
      ioMilliampsMax: limit(electric.most),
      ioMilliampsSafe: limit(cents(electric.most / 2)),
    },
    works: { as: 'own', source: 'own' },
    own: { name, stamp: stampOf(chip), ...(look.text.tr !== look.text.en && { printed: look.text[lang] }), code: chip.program, controls: d.controls, ...(display && { display }), ohms: { out: electric.ohms, pull: electric.pull } },
    sources: [],
    drawingSource: 'own',
    review: { state: 'draft', date: '' },
  };
}

/** The item when its controls begin somewhere else. */
export const startsAt = (item: Item, controls: Control[]): Item => ({ ...item, props: { ...item.props, ...Object.fromEntries(controls.map((c): [string, Prop] => [c.id, propOf(c)])) }, own: { ...item.own!, controls } });

/** What a control stands at when the power comes on. */
const propOf = (c: Control): Prop =>
  c.type === 'range'
    ? { type: 'number', label: c.label, unit: c.unit, default: c.start, min: c.min, max: c.max }
    : { type: 'choice', label: c.label, default: String(c.start), options: c.type === 'switch' ? [{ value: '0', label: { tr: 'Kapalı', en: 'Off' } }, { value: '1', label: { tr: 'Açık', en: 'On' } }] : c.options.map((o) => ({ value: String(o.value), label: o.label })) };

interface Layout {
  size: [number, number];
  places: (side: Side, i: number, id: string) => Point;
  shapes: Shape[];
  pcb?: NonNullable<Item['pcb']>;
}

/** A black package with two rows of legs. */
function asDip({ sides, look }: Described, lang: Lang): Layout {
  const title = look.text[lang];
  const n = Math.max(sides.left.length, sides.right.length);
  for (const side of [sides.left, sides.right]) while (side.length < n) side.push('');
  const rows = n > 10 ? 15.24 : 7.62;
  const size: [number, number] = [cents(rows + 0.8), cents(n * GRID)];
  return {
    size,
    places: (side, i) => [side === 'left' ? 0.4 : cents(rows + 0.4), cents(GRID * (i + 0.5))],
    shapes: [{ use: 'dip', at: [cents(size[0] / 2), cents(size[1] / 2)], pins: n * 2, ...(rows > 8 && { rows }), ...(title && { text: [title.slice(0, Math.max(6, n * 3))] }) } as Shape],
  };
}

const LETTER = 0.68;
const textRoom = (names: readonly string[]): number => Math.max(0, ...names.map((s) => s.length * LETTER * (s.length > 3 ? 1.28 : 1.6)));

/** A small circuit board with its pins at the edges. Two rows of pins stand as far apart as the holes of a breadboard allow. */
function asBoard({ sides, look, display }: Described, lang: Lang): Layout {
  const title = look.text[lang];
  // The pins stay where they are when the language changes, so there is room for the longer words.
  const letters = Math.max(look.text.tr.length, look.text.en.length);
  const { left, right, top, bottom } = sides;
  const [l, r] = [textRoom(left), textRoom(right)];
  const [up, down] = [top.length ? textRoom(top) + 3 : 0, bottom.length ? textRoom(bottom) + 3 : 0];
  // Somebody who says how wide the board is gets a display that fills it.
  const asked = look.width && Math.max(3, Math.round((look.width - 2.54) / GRID));
  const dots = display && (asked ? Math.max(5 / display[0], Math.min((asked * GRID - l - r - 8.1) / display[0], 100 / display[1])) : Math.min(0.5, Math.max(0.12, 12 / Math.max(...display)), 60 / display[0], 45 / display[1]));
  const screen = display && ([cents(display[0] * dots!), cents(display[1] * dots!)] as const);
  const middle = Math.max(screen ? screen[0] + 5 : 1.5, 0);
  // From one row of pins to the other.
  const across = Math.max(asked ?? 3, Math.ceil(Math.max(l + r + 3 + middle, Math.min(letters * 1.15, 24) - 1, (Math.max(top.length, bottom.length) + 1) * GRID) / GRID));
  const w = cents(across * GRID + 2.54);
  const head = up || (title ? 0 : 0.6);
  const start = head + (title ? 4.4 : 1.9);
  const long = Math.max(left.length, right.length);
  const body = Math.max((long - 1) * GRID + 1.9, screen ? screen[1] + 3.2 : 0, 2);
  const h = cents(start + body + down + (down ? 0 : 0.2));
  const along = (count: number) => cents(w / 2 - ((count - 1) * GRID) / 2);
  const size: [number, number] = [w, h];
  const shapes: Shape[] = [];
  if (title) shapes.push({ use: 'silk-text', at: [cents(w / 2), cents(head + 2)], text: title, size: cents(Math.min(1.9, (w - 2) / (title.length * 0.62))), weight: 700, ...(look.color === 'white' && { color: '#22262a' }) } as Shape);
  if (screen) shapes.push({ use: 'screen', id: 'screen', at: [cents(w / 2 + (l - r) / 2), cents(start + body / 2 - 0.6)], w: screen[0], h: screen[1], frame: [0.9, 0.9, 0.9, 0.9], kind: 'tft', pixels: display, title: { tr: 'Ekran', en: 'Display' }, info: { tr: 'Çipin programı buraya çizer.', en: 'The program of the chip draws here.' } } as Shape);
  return {
    size,
    pcb: { outline: { shape: 'rect', radius: 1 }, color: look.color, pinText: { size: 1.6, gap: 1.5 } },
    places: (side, i) => (side === 'left' ? [1.27, cents(start + i * GRID)] : side === 'right' ? [cents(w - 1.27), cents(start + i * GRID)] : side === 'top' ? [cents(along(top.length) + i * GRID), 1.27] : [cents(along(bottom.length) + i * GRID), cents(h - 1.27)]),
    shapes,
  };
}

/** A picture that the person brought along. Pins without a place stand at the edges. */
function asPicture({ sides, look, display }: Described, drawing: Drawing): Layout {
  const w = cents(look.width ?? Math.max(20, (Math.max(sides.top.length, sides.bottom.length) + 1) * GRID, ((Math.max(sides.left.length, sides.right.length) + 1) * GRID * drawing.width) / drawing.height));
  const h = cents(Math.min(250, Math.max(3, (w * drawing.height) / drawing.width)));
  const shapes: Shape[] = [{ use: 'picture', at: [cents(w / 2), cents(h / 2)], href: drawing.href, w, h } as Shape];
  if (display) {
    const [x, y, wide] = look.screen ?? [w * 0.2, h * 0.2, w * 0.6];
    const high = cents((wide * display[1]) / display[0]);
    shapes.push({ use: 'screen', id: 'screen', at: [cents(x + wide / 2), cents(y + high / 2)], w: cents(wide), h: high, frame: [0, 0, 0, 0], kind: 'tft', pixels: display, title: { tr: 'Ekran', en: 'Display' }, info: { tr: 'Çipin programı buraya çizer.', en: 'The program of the chip draws here.' } } as Shape);
  }
  const along = (count: number, i: number, room: number) => cents(room / 2 + (i - (count - 1) / 2) * Math.min(GRID, room / count));
  return {
    size: [w, h],
    places: (side, i, id) => {
      const own = look.places.get(id);
      if (own) return [cents(Math.min(own[0], w)), cents(Math.min(own[1], h))];
      const count = sides[side].length;
      return side === 'left' ? [1.27, along(count, i, h)] : side === 'right' ? [cents(w - 1.27), along(count, i, h)] : side === 'top' ? [along(count, i, w), 1.27] : [along(count, i, w), cents(h - 1.27)];
    },
    shapes,
  };
}

/** A chip in a file that cannot be used, with the words for the person. */
export class BrokenChip extends Error {
  readonly chip: string;
  readonly mistake: Mistake;
  constructor(chip: string, mistake: Mistake) {
    super('chip');
    this.chip = chip;
    this.mistake = mistake;
  }
  words(): Text {
    const { line, text } = this.mistake;
    // A file that is not there has no lines.
    if (!line) return { tr: `"${this.chip}" çipi: ${text.tr}`, en: `The chip "${this.chip}": ${text.en}` };
    return { tr: `"${this.chip}" çipinin açıklaması, satır ${line}: ${text.tr}`, en: `The description of the chip "${this.chip}", line ${line}: ${text.en}` };
  }
}

/** Reads the files of one chip out of something that may come from anywhere. */
export function readChip(name: string, data: unknown): ChipFiles {
  const { description, program, picture } = (data ?? {}) as Partial<ChipFiles>;
  if (!isChipName(name) || typeof description !== 'string' || typeof program !== 'string' || description.length > CHIP_ROOM.description || program.length > CHIP_ROOM.program) throw new Error('structure');
  if (picture !== undefined && (typeof picture !== 'string' || picture.length > PICTURE_ROOM)) throw new Error('structure');
  const drawing = picture === undefined ? undefined : readDrawing(picture);
  if (drawing && 'wrong' in drawing) throw new BrokenChip(name, { line: 1, col: 1, length: 1, text: drawing.wrong });
  const chip: ChipFiles = { description, program, ...(drawing && { picture: drawing.href }) };
  const wrong = chipItem(name, chip).mistakes.find((m) => !m.note);
  if (wrong) throw new BrokenChip(name, wrong);
  return chip;
}

/** Reads the chips of a project. */
export function readChips(data: unknown): Record<string, ChipFiles> {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) throw new Error('structure');
  const all = Object.entries(data);
  if (all.length > CHIP_ROOM.chips) throw new Error('structure');
  return Object.fromEntries(all.map(([name, chip]) => [name, readChip(name, chip)]));
}
