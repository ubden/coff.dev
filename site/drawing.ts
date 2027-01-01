// Drawings as short SVG text. A board holds the same pad a hundred times: here it is written once and used again.
import { allProps, BLEED, drawItem, type Item, type Op, type Paint, type Pin } from '../packages/catalog/src/index.ts';

type Box = [x: number, y: number, w: number, h: number];

const FONT = "'Instrument Sans Variable','Segoe UI',system-ui,sans-serif";
/** Moves the baseline so that y is the middle of the capital letters. */
const MIDDLE = 0.355;

const cents = (v: number) => Math.round(v * 100) / 100;
const written = new Map<number, string>();
/** A number with two digits after the point at most. There are millions of them, and most come again. */
const short = (v: number): string => {
  const n = Math.round(v * 100);
  let s = written.get(n);
  if (s === undefined) written.set(n, (s = String(n / 100).replace(/^(-?)0\./, '$1.')));
  return s;
};
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const color = (c: string) => esc(/^#(.)\1(.)\2(.)\3$/i.test(c) ? `#${c[1]}${c[3]}${c[5]}` : c);
/** Numbers side by side, with a space only where they would run into each other. */
const row = (numbers: number[]) => numbers.map((v, i) => (i && v >= 0 ? ' ' : '') + short(v)).join('');

/** How many numbers a letter of a path takes. */
const TAKES: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/** Where a path begins, and the rest of it counted from there. */
function relative(d: string): [x: number, y: number, rest: string] {
  const tokens = d.match(/[a-z]|-?(?:\d+\.?\d*|\.\d+)(?:e-?\d+)?/gi) ?? [];
  const start: [number, number] = [0, 0];
  let [x, y, left, top] = [0, 0, 0, 0];
  // What a reader of the short text adds up: rounding must not grow from step to step.
  let [rx, ry] = [0, 0];
  let rest = '';
  let letter = '';
  let first = true;
  let i = 0;
  while (i < tokens.length) {
    if (/[a-z]/i.test(tokens[i]!)) letter = tokens[i++]!;
    const small = letter.toLowerCase();
    const n = tokens.slice(i, i + TAKES[small]!).map(Number);
    i += n.length;
    if (small === 'z') {
      [x, y] = [left, top];
      [rx, ry] = [cents(left - start[0]), cents(top - start[1])];
      rest += 'z';
      continue;
    }
    const [bx, by] = letter === small ? [x, y] : [0, 0];
    if (small === 'h') x = bx + n[0]!;
    else if (small === 'v') y = by + n[0]!;
    else [x, y] = [bx + n.at(-2)!, by + n.at(-1)!];
    if (small === 'm') [left, top] = [x, y];
    if (first) {
      [start[0], start[1]] = [x, y];
      first = false;
      letter = letter === 'm' ? 'l' : 'L';
      continue;
    }
    const [ex, ey] = [cents(x - start[0] - rx), cents(y - start[1] - ry)];
    if (small === 'h') rest += `h${short(ex)}`;
    else if (small === 'v') rest += `v${short(ey)}`;
    else if (small === 'a') rest += `a${row([n[0]!, n[1]!])} ${short(n[2]!)} ${n[3]} ${n[4]} ${row([ex, ey])}`;
    else rest += small + row([...n.slice(0, -2).map((v, k) => (k % 2 ? by + v - start[1] - ry : bx + v - start[0] - rx)), ex, ey]);
    [rx, ry] = [cents(rx + ex), cents(ry + ey)];
    if (small === 'm') letter = letter === 'm' ? 'l' : 'L';
  }
  return [cents(start[0]), cents(start[1]), rest];
}

/** A piece of a drawing that can stand anywhere. Two pieces with the same key look the same. */
interface Piece {
  x: number;
  y: number;
  key: string;
  children: Piece[];
  /** The text of the piece at this place. `id`: it is kept to be used again. */
  write: (x: number, y: number, id?: string) => string;
}

/** Writes several drawings that share what they have in common. */
export function compact(drawings: Op[][], prefix = 'd'): { defs: string; bodies: string[] } {
  const defs: string[] = [];
  let names = 0;
  const name = () => `${prefix}${(names++).toString(36)}`;
  const gradients = new Map<string, string>();
  const colors = new Map<string, string>();

  const paint = (p: Paint, x: number, y: number): string => {
    if (typeof p === 'string') return color(p);
    const stops = p.stops.map(([o, c]) => `<stop offset="${short(o)}" stop-color="${color(c)}"/>`).join('');
    const at = 'linear' in p ? p.linear.map((v, i) => short(v + (i % 2 ? y : x))) : [short(p.radial[0] + x), short(p.radial[1] + y), short(p.radial[2])];
    const kind = 'linear' in p ? 'linear' : 'radial';
    const places = (kind === 'linear' ? ['x1', 'y1', 'x2', 'y2'] : ['cx', 'cy', 'r']).map((n, i) => `${n}="${at[i]}"`).join(' ');
    const key = `${places}${stops}`;
    let id = gradients.get(key);
    if (!id) {
      id = name();
      gradients.set(key, id);
      const same = colors.get(kind + stops);
      if (!same) colors.set(kind + stops, id);
      defs.push(same ? `<${kind}Gradient id="${id}" href="#${same}" ${places}/>` : `<${kind}Gradient id="${id}" gradientUnits="userSpaceOnUse" ${places}>${stops}</${kind}Gradient>`);
    }
    return `url(#${id})`;
  };
  const moved = (p: Paint, x: number, y: number): Paint => (typeof p === 'string' ? p : 'linear' in p ? { ...p, linear: p.linear.map((v, i) => cents(v - (i % 2 ? y : x))) as typeof p.linear } : { ...p, radial: [cents(p.radial[0] - x), cents(p.radial[1] - y), p.radial[2]] });

  const pieces = (ops: Op[]): Piece[] =>
    ops.flatMap((o): Piece[] => {
      if (o.op === 'group') {
        const children = pieces(o.ops);
        const turn = o.rot ? `rotate(${short(o.rot)})` : '';
        const inner = (x: number, y: number) => children.map((c) => put(c, x, y)).join('');
        const write = (x: number, y: number, id?: string): string => {
          if (!id && !turn) return inner(x, y);
          const move = x || y ? `translate(${row([x, y])})` : '';
          return `<g${id ? ` id="${id}"` : ''}${move || turn ? ` transform="${move}${turn}"` : ''}>${inner(0, 0)}</g>`;
        };
        return [{ x: o.at[0], y: o.at[1], key: `g${turn}[${children.map((c) => `${short(c.x)} ${short(c.y)}${c.key}`).join('|')}]`, children, write }];
      }
      // No item of the catalogue has one.
      if (o.op === 'picture') return [];
      const seen = o.opacity === undefined || o.opacity === 1 ? '' : ` opacity="${short(o.opacity)}"`;
      if (o.op === 'text') {
        const turn = o.rot ? short(o.rot) : '';
        const look = `${o.mono ? ' font-family="monospace"' : ''} font-size="${short(o.size)}"${o.weight === 600 ? '' : ` font-weight="${o.weight}"`} fill="${color(o.color)}"${o.align === 'center' ? '' : ` text-anchor="${o.align === 'left' ? 'start' : 'end'}"`}${seen}`;
        const drop = o.size * MIDDLE;
        const write = (x: number, y: number) => `<text ${turn ? `transform="translate(${row([x, y])})rotate(${turn})" y="${short(drop)}"` : `x="${short(x)}" y="${short(y + drop)}"`}${look}>${esc(o.text)}</text>`;
        return [{ x: o.x, y: o.y, key: `t${turn}${look}${o.text}`, children: [], write }];
      }
      if (o.fill === undefined && !o.stroke) return [];
      const [x, y, rest] = relative(o.d);
      const fill = o.fill === undefined ? 'none' : moved(o.fill, x, y);
      const line = `${o.stroke ? ` stroke="${color(o.stroke)}" stroke-width="${short(Math.max(0.01, o.width ?? 0.1))}"` : ''}${o.round ? ' stroke-linecap="round" stroke-linejoin="round"' : ''}${seen}`;
      const write = (px: number, py: number, id?: string) => `<path${id ? ` id="${id}"` : ''} d="M${row([px, py])}${rest}" fill="${paint(fill, px, py)}"${line}/>`;
      return [{ x, y, key: `p${rest}${JSON.stringify(fill)}${line}`, children: [], write }];
    });

  const often = new Map<string, number>();
  const count = (list: Piece[]) => {
    for (const p of list) {
      const n = (often.get(p.key) ?? 0) + 1;
      often.set(p.key, n);
      // What lies in a piece that is used again is written once.
      if (n === 1) count(p.children);
    }
  };
  const kept = new Map<string, string>();
  function put(p: Piece, x: number, y: number): string {
    const [at, down] = [cents(x + p.x), cents(y + p.y)];
    if (often.get(p.key)! < 2 || p.key.length < 60 || p.key[0] === 't') return p.write(at, down);
    let id = kept.get(p.key);
    if (!id) {
      id = name();
      kept.set(p.key, id);
      defs.push(p.write(0, 0, id));
    }
    return `<use href="#${id}"${at ? ` x="${short(at)}"` : ''}${down ? ` y="${short(down)}"` : ''}/>`;
  }
  const all = drawings.map(pieces);
  for (const list of all) count(list);
  const bodies = all.map((list) => list.map((p) => put(p, 0, 0)).join(''));
  return { defs: defs.length ? `<defs>${defs.join('')}</defs>` : '', bodies };
}

const open = (box: Box, more: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box.map(short).join(' ')}"${more} font-weight="600" text-anchor="middle">`;

/** A picture for a file of its own. */
const file = (inside: string, box: Box, pixelsPerMm: number): string => `${open(box, ` width="${Math.round(box[2] * pixelsPerMm)}" height="${Math.round(box[3] * pixelsPerMm)}" font-family="${FONT}"`)}${inside}</svg>\n`;
export function svgFile(ops: Op[], box: Box, pixelsPerMm: number): string {
  const { defs, bodies } = compact([ops]);
  return file(`${defs}${bodies[0]}`, box, pixelsPerMm);
}

/** Leaves out the shadow on the table: it is made of a few flat layers, which show as steps when a small module is drawn large on white. */
function flat(ops: Op[]): Op[] {
  const from = ops.findIndex((o) => !shade(o));
  const [first, ...rest] = ops.slice(Math.max(0, from));
  return !first ? [] : [first.op === 'group' ? { ...first, ops: flat(first.ops) } : first, ...rest];
}
const shade = (o: Op): boolean => (o.op === 'group' ? o.ops.every(shade) : 'fill' in o && o.fill === '#000000' && (o.opacity ?? 1) <= 0.2);

const drawn = new WeakMap<Item, string>();
/** The drawing of an item. Its pages and files all use the same text. */
function drawingOf(item: Item): string {
  let text = drawn.get(item);
  if (text === undefined) {
    const { defs, bodies } = compact([flat(drawItem(item, allProps(item, {})))]);
    drawn.set(item, (text = `${defs}${bodies[0]}`));
  }
  return text;
}
export const itemFile = (item: Item): string => file(drawingOf(item), [-BLEED, -BLEED, item.size[0] + 2 * BLEED, item.size[1] + 2 * BLEED], 8);

type Side = 'left' | 'right' | 'top' | 'bottom';
interface Name {
  pin: Pin;
  text: string;
  /** Jobs of the pin, shown where there is room. */
  more: string;
  /** Number of the leg. */
  leg?: number;
}

/** Legs of a chip in a row on each side: number 1 is at the top left, they run down there and up on the right. */
export function legNumbers(item: Item): Map<string, number> {
  const chips = item.drawing.filter((s) => s.use === 'dip');
  const ends = (side: Side) => item.pins.filter((p) => p.side === side && p.style === 'lead').sort((a, b) => a.at[1] - b.at[1]);
  const [left, right] = [ends('left'), ends('right')];
  if (chips.length !== 1 || (chips[0]!.rot ?? 0) !== 0 || left.length !== right.length || left.length * 2 !== item.pins.length) return new Map();
  return new Map([...left, ...right.reverse()].map((p, i) => [p.id, i + 1]));
}

/** Short names of the jobs that people look for in a pin diagram. */
function jobs(pin: Pin): string {
  const name = pin.label ?? pin.id;
  return (pin.functions ?? [])
    .flatMap((f) => {
      const word = /^GPIO\d+$/.test(f) ? (new RegExp(`(^|\\D)${f.slice(4)}$`).test(name) ? '' : f) : (/^(?:I2C|SPI|UART) (\w+)$/.exec(f)?.[1] ?? /^(?:ADC\d*_CH\d+|ADC\d+|DAC\d*|DAC_\d|TOUCH\d+)$/.exec(f)?.[0] ?? '');
      return word && word !== name ? [word] : [];
    })
    .slice(0, 3)
    .join(' ');
}

/** Moves things on a line apart until each has its room, and none further than it has to. */
export function spread(wanted: number[], room: number[]): number[] {
  const blocks: { from: number; to: number; sum: number }[] = [];
  // Room in front of each thing, counted from the first one.
  const before = room.map((_, i) => room.slice(0, i).reduce((s, r, k) => s + r / 2 + room[k + 1]! / 2, 0));
  for (let i = 0; i < wanted.length; i++) {
    blocks.push({ from: i, to: i + 1, sum: wanted[i]! - before[i]! });
    const middle = (b: (typeof blocks)[number]) => b.sum / (b.to - b.from);
    while (blocks.length > 1 && middle(blocks.at(-1)!) < middle(blocks.at(-2)!)) {
      const last = blocks.pop()!;
      const own = blocks.at(-1)!;
      own.to = last.to;
      own.sum += last.sum;
    }
  }
  return blocks.flatMap((b) => Array.from({ length: b.to - b.from }, (_, k) => b.sum / (b.to - b.from) + before[b.from + k]!));
}

const wide = (text: string, size: number) => text.length * size * 0.62;

export interface Pinout {
  /** What is drawn on top of the item, with classes for the colours of the page. */
  marks: string;
  box: Box;
  /** The same with the jobs of the pins beside their names. */
  wideBox: Box;
  /** Pixels for a millimetre that make the names easy to read. */
  scale: number;
  /** Height of the letters in millimetres. */
  size: number;
}

/** The names of the pins beside the drawing, each with a line to its pin. */
export function pinout(item: Item): Pinout {
  const [w, h] = item.size;
  const legs = legNumbers(item);
  const sides: Record<Side, Name[]> = { left: [], right: [], top: [], bottom: [] };
  for (const pin of item.pins) {
    const [x, y] = pin.at;
    // The inner row of a double header stands behind the outer one.
    const near = ([['left', x], ['right', w - x], ['top', y], ['bottom', h - y]] as [Side, number][]).sort((a, b) => a[1] - b[1])[0]!;
    const side = pin.side ?? (near[1] < 7 && item.pins.length < 200 ? near[0] : undefined);
    const leg = legs.get(pin.id);
    if (side) sides[side].push({ pin, text: pin.label ?? pin.id, more: item.kind === 'board' ? jobs(pin) : '', ...(leg !== undefined && { leg }) });
  }
  const rough = (side: Side) => Math.max(0, ...sides[side].map((n) => wide(n.text, 1.9) + 3));
  const [broad, tall] = [w + rough('left') + rough('right'), h + rough('top') + rough('bottom')];
  // A board may fill the window. A module of a centimetre is shown larger than the rest, or its place would look empty.
  const scale = Math.max(Math.min(13, 620 / broad, 640 / tall), Math.min(20, 620 / broad, 380 / tall));
  const size = Math.max(0.75, Math.min(2.1, 14.5 / scale));
  const out: Record<'start' | 'middle' | 'end', string[]> = { start: [], middle: [], end: [] };
  let lines = '';
  const reach = { left: 0, right: 0, top: 0, bottom: 0 };
  const more = { left: 0, right: 0 };
  let [low, high] = [0, h];
  let [west, east] = [0, w];

  const write = (n: Name, x: number, y: number, anchor: 'start' | 'middle' | 'end', line: [number, number][], turned = false, job = '') => {
    const color = ({ rail: 'v', supply: 'v', ground: 'g', control: 'c', nc: 'o' } as Partial<Record<Pin['kind'], string>>)[n.pin.kind];
    const place = turned ? `transform="translate(${row([x + size * MIDDLE, y])})rotate(-90)"` : `x="${short(x)}" y="${short(y + size * MIDDLE)}"`;
    const leg = n.leg === undefined ? '' : `<tspan class="k">${n.leg}</tspan>`;
    const words = leg ? (anchor === 'end' ? `${esc(n.text)} ${leg}` : `${leg} ${esc(n.text)}`) : esc(n.text);
    lines += `M${line.map(([a, b]) => row([cents(a), cents(b)])).join('L')}`;
    out[anchor].push(`<text${color ? ` class="${color}"` : ''} ${place}>${words}</text>${job}`);
  };

  for (const side of ['left', 'right', 'top', 'bottom'] as const) {
    const names = sides[side];
    if (!names.length) continue;
    const upright = side === 'left' || side === 'right';
    const along = (n: Name) => n.pin.at[upright ? 1 : 0];
    const depth = (n: Name) => ({ left: n.pin.at[0], right: w - n.pin.at[0], top: n.pin.at[1], bottom: h - n.pin.at[1] })[side];
    const edge = { left: 0, right: w, top: 0, bottom: h }[side];
    const out_ = side === 'left' || side === 'top' ? -1 : 1;
    const label = (n: Name) => wide(n.text, size) + (n.leg === undefined ? 0 : size * 1.7);
    const byPlace = [...names].sort((a, b) => along(a) - along(b));
    const rows = new Set(names.map((n) => Math.round(depth(n)))).size;
    const total = names.reduce((s, n) => s + label(n) + size, 0);

    // A few names below a small module stand upright beside each other. That reads better than turned ones.
    if (!upright && rows === 1 && names.length <= 12 && total < Math.max(w * 1.5, w + 16)) {
      const at = spread(byPlace.map(along), byPlace.map((n) => label(n) + size * 0.9));
      const y = edge + out_ * (2.2 + size);
      byPlace.forEach((n, i) => {
        write(n, at[i]!, y, 'middle', [n.pin.at, [n.pin.at[0], edge + out_ * 0.6], [at[i]!, y - out_ * size * 0.75]]);
        west = Math.min(west, at[i]! - label(n) / 2);
        east = Math.max(east, at[i]! + label(n) / 2);
      });
      reach[side] = 2.2 + size * 1.9;
      continue;
    }

    // Rows of pins one behind the other get columns of names, the row at the edge comes first.
    const columns: Name[][] = [];
    const rowsOf = new Map<number, Name[]>();
    for (const n of byPlace) {
      const key = [...rowsOf.keys()].find((k) => Math.abs(k - depth(n)) < 0.7) ?? depth(n);
      rowsOf.set(key, [...(rowsOf.get(key) ?? []), n]);
    }
    for (const [, group] of [...rowsOf].sort((a, b) => a[0] - b[0])) {
      const free = columns.find((c) => group.every((n) => c.every((o) => Math.abs(along(o) - along(n)) > size * 1.05)));
      if (free) free.push(...group);
      else columns.push([...group]);
    }
    let away = 1.6;
    columns.forEach((column, c) => {
      column.sort((a, b) => along(a) - along(b));
      const at = spread(column.map(along), column.map(() => size * 1.12));
      const start = edge + out_ * away;
      const last = c === columns.length - 1;
      column.forEach((n, i) => {
        const a = at[i]!;
        const job = upright && last && n.more ? `<text class="j" x="${short(start + out_ * (label(n) + size * 0.7))}" y="${short(a + size * MIDDLE)}">${esc(n.more)}</text>` : '';
        if (upright) {
          write(n, start, a, out_ < 0 ? 'end' : 'start', [n.pin.at, [edge, n.pin.at[1]], [start - out_ * 0.4, a]], false, job);
          if (job) more[side as 'left' | 'right'] = Math.max(more[side as 'left' | 'right'], away + label(n) + size * 0.7 + wide(n.more, size * 0.84));
        } else write(n, a, start, out_ < 0 ? 'start' : 'end', [n.pin.at, [n.pin.at[0], edge], [a, start - out_ * 0.4]], true);
        if (upright) [low, high] = [Math.min(low, a - size), Math.max(high, a + size)];
        else [west, east] = [Math.min(west, a - size), Math.max(east, a + size)];
      });
      away += Math.max(...column.map(label)) + size * 0.8;
    });
    reach[side] = away;
  }

  const [left, right] = [Math.min(west, -Math.max(reach.left, 1.5)), Math.max(east, w + Math.max(reach.right, 1.5))];
  const [top, bottom] = [Math.min(low, -Math.max(reach.top, 1.5)), Math.max(high, h + Math.max(reach.bottom, 2))];
  const [far, wideRight] = [Math.min(left, -more.left - 0.5), Math.max(right, w + more.right + 0.5)];
  const names = (['start', 'middle', 'end'] as const).map((k) => (out[k].length ? `<g text-anchor="${k}">${out[k].join('')}</g>` : '')).join('');
  return { marks: lines && `<g class="names" font-size="${short(size)}"><path d="${lines}"/>${names}</g>`, box: [left, top, right - left, bottom - top], wideBox: [far, top, wideRight - far, bottom - top], scale, size };
}

/** Colours of the names where no stylesheet of the page is at hand. */
const PAPER = '.names path{stroke:#9fb2ba;stroke-width:.14;fill:none}.names text{fill:#13232a;paint-order:stroke;stroke:#fff;stroke-width:.6}.names .k{fill:#63777f}.names .j{fill:#4a606a;font-size:.84em;font-weight:500}.names .v{fill:#bd2f26}.names .g{fill:#4a606a}.names .c{fill:#925c00}.names .o{fill:#8298a1}';

/** The drawing with the names of the pins on white paper, for a file that people keep. */
export function pinoutFile(item: Item, line: string): string {
  const { marks, wideBox: [x, y, w, h], scale } = pinout(item);
  const text = Math.min(2, 13 / scale, (w + 4) / (line.length * 0.56));
  const box: Box = [x - 2, y - 2, w + 4, h + 4 + text * 2.4];
  const paper = `<style>${PAPER}</style><path d="M${row([box[0], box[1]])}h${short(box[2])}v${short(box[3])}h${short(-box[2])}z" fill="#fff"/>`;
  return file(`${paper}${drawingOf(item)}${marks}<text x="${short(box[0] + 2)}" y="${short(box[1] + box[3] - text)}" font-size="${short(text)}" font-weight="500" fill="#4a606a" text-anchor="start">${esc(line)}</text>`, box, 12);
}

const percent = (part: number, whole: number) => `${short((part / whole) * 100)}%`;
/**
 * The drawing with the names of the pins for the page itself: the picture is a file, the names are text of the page.
 * `--w`: width with the jobs of the pins, `--n`: width without them, `--x`: what is cut off on the left then, `--min`: the names stay readable.
 */
export function pinoutPicture(item: Item, picture: string, about: string): string {
  const { marks, box, wideBox: [x, y, w, h], scale, size } = pinout(item);
  const [width, height] = item.size;
  const style = `--w:${Math.round(w * scale)}px;--n:${Math.round(box[2] * scale)}px;--r:${(w / box[2]).toFixed(4)};--x:${((x - box[0]) / box[2]).toFixed(4)};--min:${Math.round((box[2] / size) * 9)}px`;
  const place = `left:${percent(-BLEED - x, w)};top:${percent(-BLEED - y, h)};width:${percent(width + 2 * BLEED, w)}`;
  return `<div class="pinout"><div style="${style}"><div style="aspect-ratio:${short(w)}/${short(h)}"><img src="${esc(picture)}" width="${Math.round((width + 2 * BLEED) * 8)}" height="${Math.round((height + 2 * BLEED) * 8)}" alt="${esc(about)}" style="${place}">${marks && `<svg viewBox="${[x, y, w, h].map(short).join(' ')}" aria-hidden="true" font-weight="600">${marks}</svg>`}</div></div></div>`;
}
