import { OWN, type Item, type Lang, type Pin, type Shape, type Text } from '@coff/catalog';
import { type ChipFiles, type MadeChip, stampOf } from './own-form.ts';
import type { Mistake, Read } from './own-json.ts';
import { cutSpice, readSpice, spiceFile, type Offered, type SpiceKind } from './spice-read.ts';
import { SPICE_ROOM } from './spice-text.ts';

// A part that is described by the model of its maker. In a project it is kept like a chip of one's own: the description says
// which model it is and how its legs are called, and where a chip has its program it has the text of the model.

const KIND: Readonly<Record<SpiceKind, Text>> = {
  diode: { tr: 'Diyot', en: 'Diode' },
  npn: { tr: 'NPN transistör', en: 'NPN transistor' },
  pnp: { tr: 'PNP transistör', en: 'PNP transistor' },
  nmos: { tr: 'N kanallı MOSFET', en: 'N channel MOSFET' },
  pmos: { tr: 'P kanallı MOSFET', en: 'P channel MOSFET' },
  circuit: { tr: 'Alt devre', en: 'Subcircuit' },
};
export const spiceKind = (kind: SpiceKind): Text => KIND[kind];

/** Is this description one of a model, and not one of a chip with a program? */
export const isModelText = (value: unknown): value is { model: string } => typeof value === 'object' && value !== null && typeof (value as { model?: unknown }).model === 'string';
export const isModelChip = ({ description }: Pick<ChipFiles, 'description'>): boolean => {
  try {
    return isModelText(JSON.parse(description));
  } catch {
    return false;
  }
};

const LEG = /^[\p{L}\p{N}_+\-./~#*]{1,16}$/u;

/** The files of a part for one of the models in a text. `legs`: better names for them than those of the file. */
export function modelChip(text: string, offered: Offered, legs: readonly string[] = offered.legs): ChipFiles {
  return { description: `${JSON.stringify({ name: offered.name.slice(0, 60), model: offered.name, pins: legs }, null, 2)}\n`, program: cutSpice(text, offered.name) };
}

/** What is wrong with the names of the legs, or nothing. */
export function legTrouble(legs: readonly string[]): Text | undefined {
  const odd = legs.find((l) => !LEG.test(l));
  if (odd !== undefined) return { tr: `"${odd}" bir bacak adı olamaz. En çok 16 harf ya da rakam yaz, boşluk koyma.`, en: `"${odd}" cannot be the name of a leg. Write up to 16 letters or digits without a space.` };
  const twice = legs.find((l, i) => legs.indexOf(l) !== i);
  return twice === undefined ? undefined : { tr: `"${twice}" adı iki bacakta var. Her bacağın kendi adı olmalı.`, en: `Two legs have the name "${twice}". Each needs its own.` };
}

/** The item of such a part. Mistakes in the lines of the model do not count here: then it lies on the desk without doing anything. */
export function modelItem(name: string, chip: ChipFiles, read: Read, lang: Lang): MadeChip {
  const mistakes: Mistake[] = [];
  const bad = (at: string, tr: string, en: string) => void mistakes.push({ ...read.at(at), text: { tr, en } });
  const d = read.value as Record<string, unknown> & { model: string };
  for (const key of Object.keys(d)) if (!['name', 'model', 'pins', 'author', 'license', 'version', '$schema'].includes(key)) mistakes.push({ ...read.at(key), text: { tr: `"${key}" bir modelde bilinmiyor, dikkate alınmaz.`, en: `"${key}" is not known for a model and is left out.` }, note: true });
  const offered = spiceFile(chip.program).found.find((f) => f.name.toLowerCase() === d.model.toLowerCase());
  if (!offered) return (bad('model', `Metinde ${d.model.slice(0, 60)} adında bir .model ya da .subckt yok.`, `The text has no .model and no .subckt with the name ${d.model.slice(0, 60)}.`), { mistakes });
  const title = typeof d['name'] === 'string' && d['name'].trim() && d['name'].length <= 60 ? d['name'] : offered.name;
  const legs = Array.isArray(d['pins']) ? (d['pins'] as unknown[]).map(String) : offered.legs;
  const trouble = legTrouble(legs);
  if (trouble) bad('pins', trouble.tr, trouble.en);
  else if (legs.length !== offered.legs.length || legs.length > SPICE_ROOM.legs) bad('pins', `${offered.name} modelinin ${offered.legs.length} bacağı var, burada ${legs.length} ad yazıyor.`, `The model ${offered.name} has ${offered.legs.length} legs, there are ${legs.length} names here.`);
  if (mistakes.some((m) => !m.note)) return { mistakes };
  const { size, pins, drawing } = lookOf(title, offered.kind, legs);
  const item: Item = {
    format: 1,
    id: OWN + name,
    kind: 'part',
    brand: 'Generic',
    name: title,
    category: offered.kind === 'circuit' ? 'chip' : 'semiconductor',
    summary: readSpice(chip.program, offered.name).mistakes.some((m) => !m.note)
      ? {
          tr: `${KIND[offered.kind].tr}. Devrede hiçbir şey yapmaz, çünkü ${offered.name} modelinin bir satırı anlaşılmıyor. "Modeli düzenle" hangisi olduğunu gösterir.`,
          en: `${KIND[offered.kind].en}. It does nothing in the circuit, because a line of its model ${offered.name} is not understood. "Edit the model" shows which one.`,
        }
      : {
          tr: `${KIND[offered.kind].tr}. Nasıl davrandığını üreticinin modeli söyler: ${offered.name}.`,
          en: `${KIND[offered.kind].en}. The model of its maker says how it behaves: ${offered.name}.`,
        },
    size,
    props: { celsius: { type: 'number', label: { tr: 'Sıcaklık', en: 'Temperature' }, unit: '°C', default: 27, min: -55, max: 150 } },
    pins,
    drawing,
    limits: {},
    own: { name, stamp: stampOf(chip), code: chip.program, controls: [], ohms: { out: 0, pull: 0 }, model: { name: offered.name, legs } },
    sources: [],
    drawingSource: 'own',
    review: { state: 'draft', date: '' },
  };
  void lang;
  return { item, mistakes };
}

/** What each leg of a transistor does, so that the rules know it. */
const JOBS: Partial<Record<SpiceKind, (string[] | undefined)[]>> = { npn: [['SINK'], ['BASE'], undefined], pnp: [undefined, ['BASE'], undefined], nmos: [['SINK'], ['GATE'], undefined], pmos: [undefined, ['GATE'], undefined] };
/** Legs from left to right, by their places in the model. MOSFETs usually have their gate on the left. */
const ORDER: Partial<Record<SpiceKind, number[]>> = { nmos: [1, 0, 2], pmos: [1, 0, 2] };

function lookOf(title: string, kind: SpiceKind, legs: readonly string[]): Pick<Item, 'size' | 'pins' | 'drawing'> {
  const pin = (i: number, x: number, y: number, side: NonNullable<Pin['side']>): Pin => {
    const jobs = JOBS[kind]?.[i];
    return { id: legs[i]!, at: [x, y], kind: 'passive', style: 'lead', side, ...(jobs && { functions: jobs }) };
  };
  const body: { title: Text; info: Text } = { title: { tr: 'Gövde', en: 'Body' }, info: { tr: 'Bu parçanın görünüşü yalnız bir örnektir. Gerçek bacak sırasını veri sayfasından öğren.', en: 'The look of this part is only an example. The data sheet tells the real order of its legs.' } };
  if (kind === 'diode') return { size: [11.36, 2.7], pins: [pin(0, 0.6, 1.35, 'left'), pin(1, 10.76, 1.35, 'right')], drawing: [{ use: 'diode', id: 'body', at: [5.68, 1.35], span: 10.16, ...body } as Shape] };
  if (legs.length === 3) {
    const order = ORDER[kind] ?? [0, 1, 2];
    if (kind === 'npn' || kind === 'pnp') {
      const words = title.length > 5 ? [title.slice(0, Math.ceil(title.length / 2)), title.slice(Math.ceil(title.length / 2))] : [title];
      return {
        size: [5.7, 12],
        pins: order.map((i, n) => pin(i, [0.31, 2.85, 5.39][n]!, 11.7, 'bottom')),
        drawing: [{ use: 'to92', id: 'body', at: [2.85, 2.3], text: words.map((w) => w.slice(0, 5)), reach: 4, ...body }, { use: 'leg', at: [0.31, 6.75], to: [0, 5.25] }, { use: 'leg', at: [2.85, 5], to: [0, 7] }, { use: 'leg', at: [5.39, 6.75], to: [0, 5.25] }] as Shape[],
      };
    }
    return {
      size: [10.2, 24.5],
      pins: order.map((i, n) => pin(i, [2.56, 5.1, 7.64][n]!, 24.2, 'bottom')),
      drawing: [{ use: 'to220', id: 'body', at: [5.1, 7.85], text: [title.slice(0, 9)], reach: 4, ...body }, ...[2.56, 5.1, 7.64].map((x) => ({ use: 'leg', at: [x, 17.95], to: [0, 6.3], width: 0.8 }))] as Shape[],
    };
  }
  // Like a chip: down the left side, then up the right side.
  const rows = Math.max(2, Math.ceil(legs.length / 2));
  const wide = rows > 10 ? 15.24 : 7.62;
  const size: [number, number] = [wide + 0.8, rows * 2.54];
  const y = (row: number) => Math.round((row + 0.5) * 254) / 100;
  const left = Math.ceil(legs.length / 2);
  return {
    size,
    pins: [
      ...legs.map((_, i) => (i < left ? pin(i, 0.4, y(i), 'left') : pin(i, wide + 0.4, y(rows - 1 - (i - left)), 'right'))),
      ...Array.from({ length: 2 * rows - legs.length }, (_, i): Pin => {
        const right = i >= rows - left;
        const row = right ? i - (rows - left) : left + i;
        return { id: `NC.${i + 1}`, label: 'NC', at: [right ? wide + 0.4 : 0.4, y(row)], kind: 'nc', side: right ? 'right' : 'left', style: 'lead' };
      }),
    ],
    drawing: [{ use: 'dip', id: 'body', at: [size[0] / 2, size[1] / 2], pins: rows * 2, ...(rows > 10 && { rows: wide }), text: [title.slice(0, Math.max(6, rows * 3))], ...body } as Shape],
  };
}
