import type { Point } from '@coff/catalog';
import type { Stripe } from '@coff/project';
import { simpler } from './plan.ts';

// A track from a picture: a photo of a line on paper, or a drawing. What is darker than its surroundings is ink. The
// ink is made thin until only its middle is left, and that is followed from end to end. The way of making it thin is
// the one that Zhang and Suen described in 1984.

/** How light each dot of a picture is, 0 to 255, row by row from the top. */
export interface Dots {
  width: number;
  height: number;
  light: Uint8Array;
}

/** The picture is made this small before anything else, or a photo would take minutes. */
export const LONGEST = 420;
/** Bytes of a picture that is opened. */
export const PICTURE_ROOM = 20e6;
/** Dots of it, which take four bytes each once it is open. */
const DOTS_ROOM = 64e6;
/** More lines than this are no track. */
const LINES = 40;

/** Where ink is. `much`: by how much it has to be darker than what lies around it, 0 to 1. */
export function inkOf({ width, height, light }: Dots, much: number): Uint8Array {
  // Sums of everything above and to the left give the mean of any box with four numbers.
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += light[y * width + x]!;
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row;
    }
  }
  const far = Math.max(8, Math.round(Math.max(width, height) / 10));
  const ink = new Uint8Array(width * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [x1, y1, x2, y2] = [Math.max(0, x - far), Math.max(0, y - far), Math.min(width, x + far + 1), Math.min(height, y + far + 1)];
      const sum = sums[y2 * (width + 1) + x2]! - sums[y1 * (width + 1) + x2]! - sums[y2 * (width + 1) + x1]! + sums[y1 * (width + 1) + x1]!;
      if (light[y * width + x]! < (sum / ((x2 - x1) * (y2 - y1))) * (1 - much)) ink[y * width + x] = 1;
    }
  return ink;
}

const AROUND = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]] as const;

/** Leaves out specks: pieces of ink with fewer dots than this. */
export function withoutSpecks(ink: Uint8Array, width: number, height: number, least: number): Uint8Array {
  const left = ink.slice();
  const clean = new Uint8Array(ink.length);
  for (let start = 0; start < left.length; start++) {
    if (!left[start]) continue;
    left[start] = 0;
    const piece = [start];
    for (let i = 0; i < piece.length; i++) {
      const [x, y] = [piece[i]! % width, Math.floor(piece[i]! / width)];
      for (const [dx, dy] of AROUND) {
        const [nx, ny] = [x + dx, y + dy];
        const at = ny * width + nx;
        if (nx < 0 || ny < 0 || nx >= width || ny >= height || !left[at]) continue;
        left[at] = 0;
        piece.push(at);
      }
    }
    if (piece.length >= least) for (const at of piece) clean[at] = 1;
  }
  return clean;
}

/** Takes dots away from the edge as long as nothing falls apart. */
export function thinned(ink: Uint8Array, width: number, height: number): Uint8Array {
  // An edge of nothing, so that every dot has eight neighbours.
  const w = width + 2;
  const now = new Uint8Array(w * (height + 2));
  for (let y = 0; y < height; y++) now.set(ink.subarray(y * width, (y + 1) * width), (y + 1) * w + 1);
  const steps = AROUND.map(([dx, dy]) => dy * w + dx);
  for (let gone = true; gone; ) {
    gone = false;
    for (const turn of [0, 1]) {
      const out: number[] = [];
      for (let at = 0; at < now.length; at++) {
        if (!now[at]) continue;
        const p = steps.map((s) => now[at + s]!);
        const many = p.reduce((a, b) => a + b, 0);
        if (many < 2 || many > 6) continue;
        let changes = 0;
        for (let i = 0; i < 8; i++) if (!p[i] && p[(i + 1) % 8]) changes++;
        // 0 is above, 2 to the right, 4 below and 6 to the left.
        if (changes === 1 && (turn ? !(p[0]! * p[2]! * p[6]!) && !(p[0]! * p[4]! * p[6]!) : !(p[0]! * p[2]! * p[4]!) && !(p[2]! * p[4]! * p[6]!))) out.push(at);
      }
      for (const at of out) now[at] = 0;
      gone ||= out.length > 0;
    }
  }
  const thin = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) thin.set(now.subarray((y + 1) * w + 1, (y + 1) * w + 1 + width), y * width);
  return thin;
}

interface Path {
  points: Point[];
  closed: boolean;
}

/** Follows lines that are one dot wide, from every end and crossing to the next one. */
export function pathsIn(thin: Uint8Array, width: number, height: number): Path[] {
  const at = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && thin[y * width + x] === 1;
  const near = (x: number, y: number): Point[] => {
    const all = AROUND.filter(([dx, dy]) => at(x + dx, y + dy));
    // A dot at the corner that also touches the one beside it is no way of its own.
    return all.filter(([dx, dy]) => !dx || !dy || !all.some(([ex, ey]) => (ex === dx && !ey) || (ey === dy && !ex))).map(([dx, dy]): Point => [x + dx, y + dy]);
  };
  const key = (a: Point, b: Point): string => `${a[0]},${a[1]},${b[0]},${b[1]}`;
  const gone = new Set<string>();
  const paths: Path[] = [];
  const follow = (from: Point, to: Point): Point[] => {
    const points = [from, to];
    gone.add(key(from, to)).add(key(to, from));
    for (;;) {
      const [last, now] = [points.at(-2)!, points.at(-1)!];
      const ways = near(...now);
      if (ways.length !== 2) return points;
      const next = ways.find((p) => p[0] !== last[0] || p[1] !== last[1]);
      if (!next || gone.has(key(now, next))) return points;
      gone.add(key(now, next)).add(key(next, now));
      points.push(next);
    }
  };
  const dots: Point[] = [];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) if (at(x, y)) dots.push([x, y]);
  for (const dot of dots) {
    const ways = near(...dot);
    if (ways.length === 2) continue;
    for (const next of ways) if (!gone.has(key(dot, next))) paths.push({ points: follow(dot, next), closed: false });
  }
  // What is left has neither ends nor crossings: it goes round.
  for (const dot of dots) {
    const [next] = near(...dot).filter((n) => !gone.has(key(dot, n)));
    if (next) paths.push({ points: follow(dot, next), closed: true });
  }
  return paths;
}

const length = (points: readonly Point[]): number => points.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - points[i]![0], y - points[i]![1]), 0);

/** Takes the trembling of single dots out of a line: each point goes to the middle of its neighbours. The ends stay. */
function calmed(points: readonly Point[], closed: boolean): Point[] {
  const n = points.length;
  return points.map((_, i) => {
    const far = closed ? Math.min(4, Math.floor((n - 1) / 2)) : Math.min(4, i, n - 1 - i);
    let [x, y] = [0, 0];
    for (let k = -far; k <= far; k++) {
      const p = points[(i + k + n) % n]!;
      [x, y] = [x + p[0], y + p[1]];
    }
    return [x / (2 * far + 1), y / (2 * far + 1)];
  });
}

/** Where a robot best starts on a line: at its point nearest to the viewer, along the line and to the right. */
export function startOn({ points, closed }: Stripe): [x: number, y: number, turned: number] {
  const ring = closed ? [...points, points[0]!] : points;
  let best: [number, number, number] = [...points[0]!, 0];
  let lowest = Infinity;
  for (let i = 1; i < ring.length; i++) {
    const [[x1, y1], [x2, y2]] = [ring[i - 1]!, ring[i]!];
    if (y1 + y2 >= lowest) continue;
    lowest = y1 + y2;
    const way = x2 >= x1 ? 1 : -1;
    best = [Math.round((x1 + x2) / 2), Math.round((y1 + y2) / 2), Math.round((Math.atan2(way * (y2 - y1), way * (x2 - x1)) * 180) / Math.PI)];
  }
  return best;
}

/** The lines of a picture, laid on a floor of this size. An empty list when there is nothing that looks like a line. */
export function trackFrom(dots: Dots, much: number, [w, h]: Point, wide?: number): Stripe[] {
  const { width, height } = dots;
  const clean = withoutSpecks(inkOf(dots, much), width, height, Math.round(Math.max(width, height) / 6));
  const thin = thinned(clean, width, height);
  const amount = (of: Uint8Array): number => of.reduce((a, b) => a + b, 0);
  const inkWide = amount(clean) / Math.max(1, amount(thin));
  const paths = pathsIn(thin, width, height)
    // Little twigs grow where an edge is rough.
    .filter((p) => p.closed || length(p.points) > 1.5 * inkWide)
    .sort((a, b) => length(b.points) - length(a.points))
    .slice(0, LINES);
  const edge = 60;
  const scale = Math.min((w - 2 * edge) / width, (h - 2 * edge) / height);
  const to = ([x, y]: Point): Point => [Math.round((w / 2 + (x + 0.5 - width / 2) * scale) * 10) / 10, Math.round((h / 2 - (y + 0.5 - height / 2) * scale) * 10) / 10];
  const across = Math.round(wide ?? Math.max(10, Math.min(60, inkWide * scale)));
  return paths.flatMap(({ points, closed }): Stripe[] => {
    const calm = calmed(points, closed);
    const few = simpler(closed ? [...calm, calm[0]!] : calm, 0.45);
    const ring = closed ? few.slice(0, -1) : few;
    return ring.length < (closed ? 3 : 2) ? [] : [{ points: ring.map(to), width: across, ...(closed && { closed: true as const }) }];
  });
}

/** How light the dots of a picture with four numbers each are. What is see-through counts as white paper. */
export function dotsOf(data: Uint8ClampedArray, width: number, height: number): Dots {
  const light = new Uint8Array(width * height);
  for (let i = 0; i < light.length; i++) {
    const [r, g, b, a] = [data[4 * i]!, data[4 * i + 1]!, data[4 * i + 2]!, data[4 * i + 3]! / 255];
    light[i] = Math.round((0.299 * r + 0.587 * g + 0.114 * b) * a + 255 * (1 - a));
  }
  return { width, height, light };
}

/** Width and height of a picture. The browser knows them before it unpacks all of its dots. */
async function sizeOf(file: Blob): Promise<[number, number]> {
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    await new Promise((done, failed) => {
      [picture.onload, picture.onerror] = [done, failed];
      picture.src = url;
    });
    return [picture.naturalWidth, picture.naturalHeight];
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Opens a picture of the person. Throws when it is none or too large: a small file can hold a picture that fills the memory. */
export async function readDots(file: Blob): Promise<Dots> {
  if (file.size > PICTURE_ROOM || !/^image\/(png|jpeg|webp|gif|bmp)$/.test(file.type)) throw new Error('structure');
  const [wide, tall] = await sizeOf(file);
  if (!(wide * tall <= DOTS_ROOM)) throw new Error('structure');
  const picture = await createImageBitmap(file);
  try {
    const scale = Math.min(1, LONGEST / Math.max(picture.width, picture.height));
    const [w, h] = [Math.max(1, Math.round(picture.width * scale)), Math.max(1, Math.round(picture.height * scale))];
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = [w, h];
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(picture, 0, 0, w, h);
    return dotsOf(ctx.getImageData(0, 0, w, h).data, w, h);
  } finally {
    picture.close();
  }
}
