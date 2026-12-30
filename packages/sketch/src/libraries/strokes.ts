/**
 * Letters as lines of a pen. The fonts of the display libraries have licences of their own, so every letter
 * here is our own drawing; only its width and height follow the real ones.
 *
 * Each letter lies on a grid: 0 to 10 from its left to its right edge, 0 on the line and 10 at the top of
 * capital letters. Small letters are 7.2 high and go down to -3.
 *   M x y        start here          L x y     straight line
 *   C x y x y x y  curve             O x y x y  oval between two corners
 *   A x y a b from to   part of an oval around x y with the radii a and b, in degrees against the clock
 *   D x y        dot
 */
const DRAWN: Record<string, string> = {
  '!': 'M 5 10 L 5 3 D 5 0',
  '"': 'M 1.5 10 L 1.5 7 M 8.5 10 L 8.5 7',
  '#': 'M 2 0 L 4 10 M 6 0 L 8 10 M 0 3.2 L 9.4 3.2 M .6 6.8 L 10 6.8',
  $: 'M 9.2 7.4 C 8.9 8.8 7.3 9.4 5 9.4 C 2.4 9.4 .7 8.6 .7 7.2 C .7 5.6 2.6 5.4 5.2 5 C 8 4.5 10 4.2 10 2.8 C 10 1.4 8 .6 5.2 .6 C 2.2 .6 .3 1.4 0 3.2 M 5 11 L 5 -1',
  '%': 'O 0 5.2 3.8 10 O 6.2 0 10 4.8 M 2 0 L 8 10',
  '&': 'M 10 0 L 2.6 6.6 C .8 8.4 2 10 4 10 C 6.2 10 7 8 5 6.2 C 3 5 0 4.4 0 2.4 C 0 .8 1.4 0 3.4 0 C 6.6 0 8.8 2 9 4.6',
  "'": 'M 5 10 L 5 7',
  '(': 'M 9 10.4 C 0 7 0 1 9 -2.4',
  ')': 'M 1 10.4 C 10 7 10 1 1 -2.4',
  '*': 'M 5 10 L 5 5.6 M .4 8.9 L 9.6 6.7 M 9.6 8.9 L .4 6.7',
  '+': 'M 5 7.6 L 5 .6 M 0 4.1 L 10 4.1',
  ',': 'D 5 0 M 5.4 0 L 3.6 -2',
  '-': 'M 0 3.6 L 10 3.6',
  '.': 'D 5 0',
  '/': 'M 0 0 L 10 10',
  '0': 'O 0 0 10 10',
  '1': 'M 1 7.8 C 4 8.2 5.4 8.8 6 10 L 6 0',
  '2': 'A 5 7.2 5 2.8 165 -20 C 8.4 3.6 .6 3.2 0 0 L 10 0',
  '3': 'A 5 7.6 4.6 2.4 160 -90 M 5 5.2 A 5 2.6 5 2.6 90 -160',
  '4': 'M 7.6 0 L 7.6 10 L 0 3 L 10 3',
  '5': 'M 9.2 10 L 1.6 10 L .8 5.2 A 5 3.2 5 3.2 140 -158',
  '6': 'A 5 7.6 4.6 2.4 20 90 C 1.6 10 0 8 0 4 L 0 3.1 O 0 0 10 6.2',
  '7': 'M 0 10 L 10 10 C 6 6 4 3 3.6 0',
  '8': 'O .6 5.3 9.4 10 O 0 0 10 5.3',
  '9': 'A 5 2.4 4.6 2.4 200 270 C 8.4 0 10 2 10 6 L 10 6.9 O 0 3.8 10 10',
  ':': 'D 5 0 D 5 6',
  ';': 'D 5 6 D 5 0 M 5.4 0 L 3.6 -2',
  '<': 'M 10 7.6 L 0 4.1 L 10 .6',
  '=': 'M 0 5.6 L 10 5.6 M 0 2.6 L 10 2.6',
  '>': 'M 0 7.6 L 10 4.1 L 0 .6',
  '?': 'A 5 7.4 5 2.6 170 -30 C 8 4.9 5 5 5 2.8 D 5 0',
  '@': 'M 7.3 6.4 L 7 3.2 C 6.9 1.6 10 1.4 10 5 C 10 8.4 7.6 10.2 5 10.2 C 2 10.2 0 7.6 0 4.2 C 0 .6 2.4 -1.8 5.4 -1.8 L 8 -1.3 O 2.8 1.8 7 6.4',
  A: 'M 0 0 L 5 10 L 10 0 M 1.7 3.4 L 8.3 3.4',
  B: 'M 0 5.2 L 5.6 5.2 M 0 0 L 0 10 L 5.6 10 A 5.6 7.6 3.6 2.4 90 -90 A 6 2.6 4 2.6 90 -90 L 0 0',
  C: 'A 5 5 5 5 42 318',
  D: 'M 0 0 L 0 10 L 4 10 C 8.4 10 10 8 10 5 C 10 2 8.4 0 4 0 L 0 0',
  E: 'M 10 10 L 0 10 L 0 0 L 10 0 M 0 5.2 L 9 5.2',
  F: 'M 10 10 L 0 10 L 0 0 M 0 5.2 L 8.6 5.2',
  G: 'A 5 5 5 5 42 318 L 10 2.8 L 10 4.8 L 5.6 4.8',
  H: 'M 0 0 L 0 10 M 10 0 L 10 10 M 0 5.2 L 10 5.2',
  I: 'M 5 0 L 5 10',
  J: 'M 10 10 L 10 3 A 5 3 5 3 0 -180',
  K: 'M 0 0 L 0 10 M 10 10 L 0 3.6 M 3.6 6 L 10 0',
  L: 'M 0 10 L 0 0 L 10 0',
  M: 'M 0 0 L 0 10 L 5 .4 L 10 10 L 10 0',
  N: 'M 0 0 L 0 10 L 10 0 L 10 10',
  O: 'O 0 0 10 10',
  P: 'M 0 0 L 0 10 L 5.6 10 A 5.8 7.3 4.2 2.7 90 -90 L 0 4.6',
  Q: 'O 0 0 10 10 M 6 2.8 L 10 -.4',
  R: 'M 0 0 L 0 10 L 5.6 10 A 5.8 7.4 4.2 2.6 90 -90 L 0 4.8 M 5.6 4.8 L 10 0',
  S: 'M 9.2 7.6 C 8.9 9.2 7.3 10 5 10 C 2.4 10 .7 9.1 .7 7.5 C .7 5.8 2.6 5.5 5.2 5 C 8 4.5 10 4.1 10 2.6 C 10 1 8 0 5.2 0 C 2.2 0 .3 1 0 3',
  T: 'M 0 10 L 10 10 M 5 10 L 5 0',
  U: 'M 0 10 L 0 3.6 A 5 3.6 5 3.6 180 360 L 10 10',
  V: 'M 0 10 L 5 0 L 10 10',
  W: 'M 0 10 L 2.6 0 L 5 10 L 7.4 0 L 10 10',
  X: 'M 0 10 L 10 0 M 0 0 L 10 10',
  Y: 'M 0 10 L 5 4.4 L 10 10 M 5 4.4 L 5 0',
  Z: 'M 0 10 L 10 10 L 0 0 L 10 0',
  '[': 'M 9 10.4 L 2 10.4 L 2 -2.4 L 9 -2.4',
  '\\': 'M 0 10 L 10 0',
  ']': 'M 1 10.4 L 8 10.4 L 8 -2.4 L 1 -2.4',
  '^': 'M 0 5 L 5 10 L 10 5',
  _: 'M -1.6 -2.4 L 11.6 -2.4',
  '`': 'M 2 10.4 L 7 8.4',
  a: 'M .6 5.4 C .9 6.7 2.4 7.2 4.8 7.2 C 7.6 7.2 8.8 6.5 8.8 4.9 L 8.8 1.4 C 8.8 .4 9.2 0 10 0 M 8.8 4.3 C 7 3.7 0 4.4 0 1.9 C 0 .7 1.3 0 3.4 0 C 6.2 0 8.8 1.2 8.8 3',
  b: 'M 0 10 L 0 0 O 0 0 10 7.2',
  c: 'A 5 3.6 5 3.6 42 318',
  d: 'M 10 10 L 10 0 O 0 0 10 7.2',
  e: 'M 0 3.6 L 10 3.6 A 5 3.6 5 3.6 0 322',
  f: 'M 10 10 C 5.8 10 4.2 9.6 4.2 7.6 L 4.2 0 M 0 7.2 L 9.4 7.2',
  g: 'O 0 0 10 7.2 M 10 7.2 L 10 0 C 10 -2.2 8 -3 5 -3 C 2.6 -3 1 -2.6 .5 -1.5',
  h: 'M 0 10 L 0 0 M 0 4.2 C .6 6.4 3 7.2 5.2 7.2 C 8.4 7.2 10 6.2 10 4 L 10 0',
  i: 'M 5 7.2 L 5 0 D 5 10',
  j: 'M 7 7.2 L 7 -1.4 C 7 -2.8 5.4 -3 2 -3 D 7 10',
  k: 'M 0 10 L 0 0 M 9.4 7.2 L 0 2.4 M 3.6 4.3 L 10 0',
  l: 'M 5 10 L 5 0',
  m: 'M 0 7.2 L 0 0 M 0 4.4 C .4 6.4 1.4 7.2 2.8 7.2 C 4.4 7.2 5 6.3 5 4.4 L 5 0 M 5 4.4 C 5.4 6.4 6.4 7.2 7.8 7.2 C 9.4 7.2 10 6.3 10 4.4 L 10 0',
  n: 'M 0 7.2 L 0 0 M 0 4.2 C .6 6.4 3 7.2 5.2 7.2 C 8.4 7.2 10 6.2 10 4 L 10 0',
  o: 'O 0 0 10 7.2',
  p: 'M 0 7.2 L 0 -3 O 0 0 10 7.2',
  q: 'M 10 7.2 L 10 -3 O 0 0 10 7.2',
  r: 'M 0 7.2 L 0 0 M 0 4 C .6 6.2 4 7.4 10 7.2',
  s: 'M 9.3 5.4 C 9 6.6 7.3 7.2 5 7.2 C 2.5 7.2 .7 6.6 .7 5.3 C .7 4.1 2.5 3.9 5.2 3.6 C 8 3.2 10 3 10 1.9 C 10 .6 8 0 5.2 0 C 2.4 0 .3 .6 0 2',
  t: 'M 4 9.4 L 4 2 C 4 .3 5.6 0 9.6 0 M 0 7.2 L 9.4 7.2',
  u: 'M 0 7.2 L 0 3 C 0 1 1.6 0 4.6 0 C 7.2 0 9.6 1.2 10 2.8 M 10 7.2 L 10 0',
  v: 'M 0 7.2 L 5 0 L 10 7.2',
  w: 'M 0 7.2 L 2.6 0 L 5 7.2 L 7.4 0 L 10 7.2',
  x: 'M 0 7.2 L 10 0 M 0 0 L 10 7.2',
  y: 'M 0 7.2 L 5 0 M 10 7.2 L 4.4 -1.6 C 3.6 -2.8 2.4 -3 .6 -3',
  z: 'M .3 7.2 L 9.7 7.2 L 0 0 L 10 0',
  '{': 'M 9 10.4 C 4.8 10.4 5.4 8.8 5.4 7 C 5.4 5 5 4 1.4 4 C 5 4 5.4 3 5.4 1 C 5.4 -.8 4.8 -2.4 9 -2.4',
  '|': 'M 5 10.4 L 5 -2.4',
  '}': 'M 1 10.4 C 5.2 10.4 4.6 8.8 4.6 7 C 4.6 5 5 4 8.6 4 C 5 4 4.6 3 4.6 1 C 4.6 -.8 5.2 -2.4 1 -2.4',
  '~': 'M 0 3.2 C 1.4 5.8 3.6 5 5 4.1 C 6.4 3.2 8.6 2.4 10 5',
  ı: 'M 5 7.2 L 5 0',
  ß: 'M 0 0 L 0 7.4 C 0 9.4 2 10 4.4 10 C 7.4 10 8.6 9 8.6 7.6 C 8.6 6 6 5.8 4.6 5.2 C 8.6 5 10 4 10 2.4 C 10 .8 8 0 4 0',
  µ: 'M 0 7.2 L 0 -3 M 0 3 C 0 1 1.6 0 4.6 0 C 7.2 0 9.6 1.2 10 2.8 M 10 7.2 L 10 0',
  '±': 'M 5 8.6 L 5 2.4 M 0 5.5 L 10 5.5 M 0 0 L 10 0',
  '÷': 'M 0 4.1 L 10 4.1 D 5 7.4 D 5 .8',
  '°': 'O 1.4 6.4 8.6 10',
  '·': 'D 5 4',
  '²': 'A 5 8.6 3.6 1.4 165 -20 C 7.4 6.8 1.6 6.6 1.4 5 L 8.6 5',
};

/** What stands over or under a letter, by the sign that Unicode puts behind the plain one. Drawn over a small letter. */
const MARKS: Record<string, string> = {
  '\u0300': 'M 2.6 10.6 L 5.8 8.8',
  '\u0301': 'M 7.4 10.6 L 4.2 8.8',
  '\u0302': 'M 2 8.8 L 5 10.6 L 8 8.8',
  '\u0303': 'M 1.6 9 C 3 11 4.4 10 5 9.6 C 6 9 7.2 8.8 8.4 10.4',
  '\u0306': 'A 5 10.4 3 1.6 180 360',
  '\u0307': 'D 5 10',
  '\u0308': 'D 2.2 9.8 D 7.8 9.8',
  '\u030a': 'O 3 8.4 7 11',
  '\u030c': 'M 2 10.6 L 5 8.8 L 8 10.6',
  '\u0327': 'M 5 0 L 5 -1.2 C 8 -1.2 7.6 -3 5 -3 L 3.4 -3',
  '\u0328': 'M 8.4 0 C 6.6 -1.2 6.6 -3 9.4 -2.8',
};

type Point = readonly [x: number, y: number];
interface Line {
  points: Point[];
  dot?: true;
}

const parsed = new Map<string, Line[]>();

/** The lines of a letter on the grid, with every curve cut into short pieces. */
function lines(path: string): Line[] {
  const before = parsed.get(path);
  if (before) return before;
  const list: Line[] = [];
  const words = path ? path.split(' ') : [];
  let i = 0;
  const next = (): number => Number(words[i++]);
  const oval = (x: number, y: number, a: number, b: number, from: number, to: number): Point[] => {
    const steps = Math.ceil(Math.abs(to - from) / 9);
    return Array.from({ length: steps + 1 }, (_, n) => {
      const turn = ((from + ((to - from) * n) / steps) * Math.PI) / 180;
      return [x + a * Math.cos(turn), y + b * Math.sin(turn)];
    });
  };
  while (i < words.length) {
    const what = words[i++];
    const line = list.at(-1);
    if (what === 'M') list.push({ points: [[next(), next()]] });
    else if (what === 'D') list.push({ points: [[next(), next()]], dot: true });
    else if (what === 'L') line!.points.push([next(), next()]);
    else if (what === 'O') {
      const [x0, y0, x1, y1] = [next(), next(), next(), next()];
      list.push({ points: oval((x0 + x1) / 2, (y0 + y1) / 2, (x1 - x0) / 2, (y1 - y0) / 2, 0, 360) });
    } else if (what === 'A') {
      const points = oval(next(), next(), next(), next(), next(), next());
      // Goes on where the pen is, unless it begins a letter or follows an oval or a dot.
      const last = line?.points.at(-1);
      if (last && Math.hypot(last[0] - points[0]![0], last[1] - points[0]![1]) < 1.5) line!.points.push(...points);
      else list.push({ points });
    } else if (what === 'C') {
      const [x0, y0] = line!.points.at(-1)!;
      const [x1, y1, x2, y2, x3, y3] = [next(), next(), next(), next(), next(), next()];
      for (let n = 1; n <= 10; n++) {
        const [t, s] = [n / 10, 1 - n / 10];
        const [a, b, c, d] = [s * s * s, 3 * s * s * t, 3 * s * t * t, t * t * t];
        line!.points.push([a * x0 + b * x1 + c * x2 + d * x3, a * y0 + b * y1 + c * y2 + d * y3]);
      }
    } else throw new Error(`no such line: ${what}`);
  }
  parsed.set(path, list);
  return list;
}

/** How a font draws its letters. All sizes in dots. */
export interface Pen {
  /** Height of a capital letter. */
  tall: number;
  /** Width of a line that goes up, and of one that lies flat. */
  thick: number;
  flat?: number | undefined;
  /** Dots to the right for each dot up. */
  slant?: number | undefined;
  /** Small feet at the ends of upright lines. */
  feet?: boolean | undefined;
}

/** A row of dots: from the left edge, up from the line on which the letter stands, and how many. Row 0 lies on the line. */
export type Run = readonly [x: number, up: number, length: number];

/** Whether there is a letter for this sign. */
export const drawn = (sign: string): boolean => sign in DRAWN || (sign.normalize('NFD')[0]! in DRAWN && sign.normalize('NFD').length === 2 && sign.normalize('NFD')[1]! in MARKS);

/** The dots of a letter between two edges, given from the point where it begins. */
export function strokes(sign: string, left: number, right: number, pen: Pen): Run[] {
  const { tall, slant = 0 } = pen;
  const [left0, right0] = [left, right];
  const flat = pen.flat ?? pen.thick;
  const [base, mark] = DRAWN[sign] ? [sign] : sign.normalize('NFD');
  const upper = base !== undefined && base !== base.toLowerCase();
  const all: Line[] = [
    ...lines(DRAWN[mark && base === 'i' ? 'ı' : base!] ?? ''),
    // A capital letter has its mark higher up.
    ...lines(mark ? MARKS[mark]! : '').map((l) => ({ ...l, points: l.points.map(([x, y]): Point => [x, y > 0 && upper ? y + 2.8 : y]) })),
  ];
  // Upright and flat lines have to fill whole dots, otherwise the same line is thick in one letter and thin in the next.
  const [tx, ty] = [Math.max(1, Math.round(pen.thick)), Math.max(1, Math.round(flat))];
  const snap = (v: number, t: number) => Math.round(v - t / 2) + t / 2;
  // Feet stand where a line that goes up or down ends on one of the lines of the writing.
  const foot = Math.max(1, Math.round(tx * 0.6));
  const feet = pen.feet
    ? all.flatMap((line) => {
        const p = line.points;
        return p.length < 2 || line.dot ? [] : [false, true].filter((end) => {
          const [[x, y], [nx, ny]] = end ? [p.at(-1)!, p.at(-2)!] : [p[0]!, p[1]!];
          return Math.abs(y - ny) >= Math.abs(x - nx) * 0.8 && [0, 7.2, 10, -3].includes(y);
        }).map((end) => ({ line, end }));
      })
    : [];
  for (const { line, end } of feet) {
    const x = (end ? line.points.at(-1)! : line.points[0]!)[0];
    if (x < 1 && left < Math.min(left0 + foot, right)) left = left0 + foot;
    if (x > 9 && right > Math.max(right0 - foot, left)) right = right0 - foot;
  }
  const across = (x: number) => snap(left + tx / 2 + (x * (right - left - tx)) / 10, tx);
  const along = (y: number) => snap(ty / 2 + (y * (tall - ty)) / 10, ty);
  // Ends of straight pieces lie on whole dots. In between, a curve keeps its shape.
  const place = (line: Line): Point[] => {
    const ends = line.points;
    const [xs, ys] = [ends.map((p) => p[0]), ends.map((p) => p[1])];
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const fit = (v: number, a: number, b: number, to: (v: number) => number) => (b > a ? to(a) + ((v - a) / (b - a)) * (to(b) - to(a)) : to(v));
    return ends.map(([x, y]) => [fit(x, x0, x1, across), fit(y, y0, y1, along)]);
  };
  const pieces: { line: Point[]; dot?: true | undefined }[] = all.map((l) => ({ line: place(l), dot: l.dot }));
  for (const { line, end } of feet) {
    const [x, y] = place(line)[end ? line.points.length - 1 : 0]!;
    const level = line.points[end ? line.points.length - 1 : 0]![1];
    // The foot at the top of a small letter only points to the left.
    const both = level <= 0 || upper;
    pieces.push({ line: [[x - tx / 2 - foot + ty / 2, y], [x + tx / 2 + (both ? foot : 0) - ty / 2, y]] });
  }
  const [rx, ry] = [tx / 2, ty / 2];
  const lit = (x: number, y: number): boolean =>
    pieces.some(({ line, dot }) => {
      if (dot) return Math.abs(x - line[0]![0]) <= Math.max(rx, 0.5) && Math.abs(y - line[0]![1] - (rx - ry)) <= Math.max(rx, 0.5);
      for (let n = 1; n < line.length; n++) if (near(x, y, line[n - 1]!, line[n]!, rx, ry)) return true;
      return false;
    });
  const list: Run[] = [];
  const [low, high] = [Math.floor(-0.36 * tall - 1), Math.ceil(1.35 * tall + 1)];
  for (let up = low; up <= high; up++) {
    const shift = slant * (up + 0.5);
    for (let x = Math.floor(left - tx + shift - 1); x < right + tx + shift + 1; x++) {
      const from = x;
      while (lit(x + 0.5 - shift, up + 0.5)) x++;
      if (x > from) list.push([from, up, x - from]);
    }
  }
  return list;
}

/** Whether a pen with an oval tip that goes from one point to another touches this place. */
function near(x: number, y: number, [x0, y0]: Point, [x1, y1]: Point, rx: number, ry: number): boolean {
  // Measured in tips of the pen, so that the tip becomes round.
  const [px, py, dx, dy] = [(x - x0) / rx, (y - y0) / ry, (x1 - x0) / rx, (y1 - y0) / ry];
  const length = dx * dx + dy * dy;
  const t = length ? Math.max(0, Math.min(1, (px * dx + py * dy) / length)) : 0;
  // The ends of upright and flat lines are cut off straight.
  const [ox, oy] = [px - t * dx, py - t * dy];
  if ((dx === 0 || dy === 0) && length) return Math.abs(ox) <= 1 && Math.abs(oy) <= 1;
  return ox * ox + oy * oy <= 1;
}
