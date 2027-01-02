import { BOXES, BOXES_WIDE, voltsAt, type Strip } from '@coff/project';
import type { FastLook } from '@coff/sketch';
import { sheetOf, stepOf } from './scale.ts';
import { secondsText, tidy, voltsText, type Digits } from './scope-units.ts';

type Mark = FastLook['marks'][number];

/** A line as it stands on the screen. */
export interface Row {
  letter: string;
  color: string;
  strip: Strip;
  marks: readonly Mark[];
  /** A product has another unit. */
  unit?: 'V²';
  /** Volts at the bottom and at the top. */
  low: number;
  high: number;
}

export interface Scene {
  from: number;
  span: number;
  rows: readonly Row[];
  /** Each line has volts of its own for a box. Without it they share the numbers on the left. */
  boxes: boolean;
  /** The line whose volts stand on the left then. Without one only the size of a box is written. */
  axis?: Row | undefined;
  /** The level somebody waits for, and the moment at which it was crossed. */
  level?: { row: Row; volts: number; at: number | undefined } | undefined;
  /** What older pictures left behind. */
  glow?: Glow | undefined;
}

/** Room around the lines, in pixels. */
export const ROOM = { left: 48, right: 26, top: 12, bottom: 22 } as const;
/** Pixels for the bytes above the lines, and for the bits under them. */
const BYTE = 18;
const BIT = 14;
/** A digit needs so many pixels. */
const DIGIT = 11;
const SHORT: Readonly<Record<string, string>> = { START: 'S', STOP: 'P', ACK: 'A', NACK: 'N', RESET: 'R' };

/** Pixels above the lines for what their bits mean. */
export function marksRoom(scene: Pick<Scene, 'rows' | 'span'>, wide: number): number {
  const rows = scene.rows.filter((r) => r.marks.length);
  return rows.length ? rows.length * (BYTE + 2) + (rows.some((r) => bitsFit(r, scene.span, wide)) ? rows.length * BIT : 0) : 0;
}
const bitsFit = ({ marks }: Row, span: number, wide: number): boolean => {
  const bit = marks.find((m) => m.kind === 'bit');
  return !!bit && ((bit.to - bit.from) / span) * wide >= DIGIT;
};

/** Draws a line. Many moments share one column of the screen: its lowest and its highest point are enough. */
function trail(g: CanvasRenderingContext2D, { strip, color }: Row, x: (t: number) => number, y: (v: number) => number): void {
  g.strokeStyle = color;
  g.beginPath();
  let column = Number.NaN;
  let [least, most, end] = [0, 0, 0];
  const close = () => {
    if (Number.isNaN(column)) return;
    if (most - least > 0.5) {
      g.lineTo(column, least);
      g.lineTo(column, most);
    }
    g.lineTo(column, end);
  };
  for (let i = 0; i < strip.length; i++) {
    const at = Math.round(x(strip.times[i]!) * 2) / 2;
    const high = y(strip.volts[i]!);
    if (Number.isNaN(high)) continue;
    if (at !== column) {
      close();
      g.lineTo(at, high);
      [column, least, most] = [at, high, high];
    }
    [least, most, end] = [Math.min(least, high), Math.max(most, high), high];
  }
  close();
  g.stroke();
}

/** Old pictures that still shine. They become weaker in four steps, or stay for ever. */
export class Glow {
  private layers: { sheet: HTMLCanvasElement; since: number }[] = [];
  private key = '';

  /** `seconds`: how long a picture shines, 0 for ever. `key`: what has to stay as it is, or everything goes. */
  add(key: string, [w, h]: readonly [number, number], seconds: number, draw: (g: CanvasRenderingContext2D) => void): void {
    const ratio = window.devicePixelRatio || 1;
    const now = performance.now() / 1000;
    const wanted = `${key} ${w} ${h} ${ratio} ${seconds}`;
    if (wanted !== this.key) [this.key, this.layers] = [wanted, []];
    const steps = seconds ? 4 : 1;
    if (!this.layers.length || (seconds && now - this.layers[0]!.since > seconds / steps)) {
      // The oldest sheet is used again.
      const sheet = this.layers.length >= steps ? this.layers.pop()!.sheet : document.createElement('canvas');
      [sheet.width, sheet.height] = [Math.round(w * ratio), Math.round(h * ratio)];
      this.layers.unshift({ sheet, since: now });
    }
    // After a long pause everything is over.
    if (seconds) this.layers = this.layers.filter((l) => now - l.since < seconds * 1.3);
    const g = this.layers[0]!.sheet.getContext('2d')!;
    g.setTransform(ratio, 0, 0, ratio, 0, 0);
    draw(g);
  }

  onto(g: CanvasRenderingContext2D, [w, h]: readonly [number, number]): void {
    this.layers.forEach(({ sheet }, age) => {
      g.globalAlpha = 0.55 - age * 0.13;
      g.drawImage(sheet, 0, 0, w, h);
    });
    g.globalAlpha = 1;
  }

  clear(): void {
    this.layers = [];
  }
}

/** Where things stand on the screen. */
export function placesOf(canvas: HTMLCanvasElement, scene: Scene): { left: number; right: number; top: number; bottom: number; x: (t: number) => number; y: (row: Row) => (v: number) => number } {
  const [left, right, bottom] = [ROOM.left, canvas.clientWidth - ROOM.right, canvas.clientHeight - ROOM.bottom];
  const top = ROOM.top + Math.min(marksRoom(scene, right - left), (bottom - ROOM.top) * 0.6);
  return { left, right, top, bottom, x: (t) => left + ((t - scene.from) / scene.span) * (right - left), y: ({ low, high }) => (v) => bottom - ((v - low) / (high - low)) * (bottom - top) };
}

/** Draws only the lines, for the glow. */
export function paintTrails(g: CanvasRenderingContext2D, canvas: HTMLCanvasElement, scene: Scene): void {
  const { left, right, top, bottom, x, y } = placesOf(canvas, scene);
  g.save();
  g.beginPath();
  g.rect(left, top - 4, right - left, bottom - top + 8);
  g.clip();
  g.lineWidth = 1.5;
  for (const row of scene.rows) trail(g, row, x, y(row));
  g.restore();
}

/** The whole screen. `over`: where the pointer stands. */
export function paintScope(canvas: HTMLCanvasElement, scene: Scene, over: number | null, number: Digits, perBox: string): void {
  const sheet = sheetOf(canvas);
  if (!sheet) return;
  const { g, w, h, ink } = sheet;
  const { left, right, top, bottom, x, y } = placesOf(canvas, scene);
  const { from, span, rows, boxes, axis, level } = scene;

  g.font = `400 12px ${ink('--sans')}`;
  g.lineWidth = 1;
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  const across = (at: number, strong: boolean) => {
    g.strokeStyle = ink(strong ? '--edge-strong' : '--edge');
    g.beginPath();
    g.moveTo(left, Math.round(at) + 0.5);
    g.lineTo(right, Math.round(at) + 0.5);
    g.stroke();
  };
  const first = axis ?? rows[0] ?? { low: 0, high: 5 };
  if (boxes) {
    const [tall, tight] = [(bottom - top) / BOXES, bottom - top < 150];
    for (let i = 0; i <= BOXES; i++) {
      across(bottom - i * tall, i === BOXES / 2);
      if (!axis || (tight && i % 2)) continue;
      // Like a real one it says how many volts a line is away from the zero of its channel.
      g.fillStyle = axis.color;
      g.fillRect(left - 15, bottom - i * tall - 4, 2, 8);
      g.fillStyle = ink('--soft');
      g.fillText(`${tidy(axis.low + ((axis.high - axis.low) * i) / BOXES, number)}`, left - 18, bottom - i * tall);
    }
  } else {
    const { low, high } = first;
    const step = stepOf(high - low);
    for (let v = Math.ceil(low / step - 1e-6) * step; v <= high + step * 1e-6; v += step) {
      const at = bottom - ((v - low) / (high - low)) * (bottom - top);
      across(at, Math.abs(v) < step * 1e-6);
      g.fillStyle = ink('--soft');
      g.fillText(`${number(Number(v.toFixed(3)))} V`, left - 6, at);
    }
  }
  g.strokeStyle = ink('--edge');
  g.beginPath();
  for (let i = 0; i <= BOXES_WIDE; i++) {
    const at = Math.round(left + ((right - left) * i) / BOXES_WIDE) + 0.5;
    g.moveTo(at, top);
    g.lineTo(at, bottom);
  }
  g.stroke();
  g.fillStyle = ink('--soft');
  g.textBaseline = 'alphabetic';
  g.textAlign = 'center';
  const sizes = [secondsText(span / BOXES_WIDE, number), ...(boxes ? rows.map((r) => `${r.letter} ${voltsText((r.high - r.low) / BOXES, number)}${r.unit ? '²' : ''}`) : [])];
  g.fillText(perBox.replace('{}', sizes.join(' · ')), (left + right) / 2, h - 5);

  scene.glow?.onto(g, [w, h]);
  paintMarks(g, scene, { left, right, top, bottom, x }, ink);

  g.save();
  g.beginPath();
  g.rect(left, top - 4, right - left, bottom - top + 8);
  g.clip();
  g.lineWidth = 2;
  g.lineJoin = 'round';
  for (const row of rows) trail(g, row, x, y(row));
  g.restore();

  if (level && level.volts >= level.row.low && level.volts <= level.row.high) {
    const at = Math.round(y(level.row)(level.volts)) + 0.5;
    g.strokeStyle = g.fillStyle = level.row.color;
    g.lineWidth = 1;
    g.setLineDash([5, 5]);
    g.beginPath();
    g.moveTo(left, at);
    g.lineTo(right, at);
    if (level.at !== undefined) {
      g.moveTo(Math.round(x(level.at)) + 0.5, top);
      g.lineTo(Math.round(x(level.at)) + 0.5, bottom);
    }
    g.stroke();
    g.setLineDash([]);
    g.beginPath();
    g.moveTo(right, at - 6);
    g.lineTo(right - 8, at);
    g.lineTo(right, at + 6);
    g.fill();
  }

  // Letters at the ends, moved apart where the lines meet.
  let taken = -Infinity;
  g.font = `600 13px ${ink('--sans')}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const ends = rows.filter((r) => r.strip.length).map((r) => ({ r, at: y(r)(voltsAt(r.strip, r.strip.read, from + span)) }));
  for (const { r, at } of ends.sort((a, b) => a.at - b.at)) {
    if (Number.isNaN(at)) continue;
    const place = Math.min(Math.max(at, taken + 14, top + 2), bottom);
    taken = place;
    g.fillStyle = r.color;
    g.fillRect(right + 4, place - 6, 3, 12);
    g.fillStyle = ink('--text');
    g.fillText(r.letter, right + 11, place);
  }

  if (over === null || over < left || over > right) return;
  const time = from + ((over - left) / (right - left)) * span;
  const here = rows.filter((r) => r.strip.length && r.strip.times[0]! <= time);
  if (!here.length) return;
  g.strokeStyle = ink('--soft');
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(Math.round(over) + 0.5, top);
  g.lineTo(Math.round(over) + 0.5, bottom);
  g.stroke();
  g.font = `500 13px ${ink('--sans')}`;
  const lines = here.map((r) => ({ r, words: `${tidy(voltsAt(r.strip, r.strip.read, time), number)} V${r.unit ? '²' : ''}` }));
  const wide = Math.max(...lines.map((l) => g.measureText(l.words).width)) + 38;
  const tall = lines.length * 19 + 10;
  const box = over + 12 + wide > right ? over - 12 - wide : over + 12;
  g.fillStyle = ink('--panel');
  g.strokeStyle = ink('--edge-strong');
  g.beginPath();
  g.roundRect(box, top + 6, wide, tall, 8);
  g.fill();
  g.stroke();
  lines.forEach(({ r, words }, n) => {
    const line = top + 6 + 14 + n * 19;
    g.fillStyle = r.color;
    g.fillRect(box + 9, line - 6, 3, 12);
    g.fillStyle = ink('--soft');
    g.fillText(r.letter, box + 16, line);
    g.fillStyle = ink('--text');
    g.fillText(words, box + 30, line);
  });
}

/** The bytes above the lines, and under each of them its bits when there is room for a digit. */
function paintMarks(g: CanvasRenderingContext2D, { rows, span, from }: Scene, { left, right, top, bottom, x }: { left: number; right: number; top: number; bottom: number; x: (t: number) => number }, ink: (name: string) => string): void {
  let y = ROOM.top - 4;
  for (const row of rows) {
    if (!row.marks.length) continue;
    const digits = bitsFit(row, span, right - left);
    const tall = BYTE + (digits ? BIT : 0) + 2;
    if (y + tall > top + 1) break;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    for (const [i, m] of row.marks.entries()) {
      if (m.to < from || m.from > from + span) continue;
      const [a, b] = [Math.max(left, x(m.from)), Math.min(right, x(m.to))];
      const middle = (a + b) / 2;
      if (m.kind === 'bit') {
        // A bit that is cut by the edge of the screen would say nothing.
        if (!digits || b - a < DIGIT - 2) continue;
        g.font = `500 12px ${ink('--sans')}`;
        g.fillStyle = ink('--text');
        g.fillText(m.label, middle, y + BYTE + BIT / 2);
        continue;
      }
      g.font = `600 12px ${ink('--sans')}`;
      // A START lasts a moment only, so its name may use the gap around it.
      const beside = (step: 1 | -1) => row.marks.slice(step > 0 ? i + 1 : Math.max(0, i - 9), step > 0 ? i + 10 : i)[step > 0 ? 'find' : 'findLast']((o) => o.kind !== 'bit');
      const [before, next] = m.kind === 'edge' ? [beside(-1), beside(1)] : [];
      const [low, high] = m.kind === 'edge' ? [Math.max(left - 4, before ? x(before.to) : -Infinity), Math.min(right + 4, next ? x(next.from) : Infinity)] : [a, b];
      const label = [m.label, SHORT[m.label] ?? ''].find((l) => l && g.measureText(l).width + 3 <= high - low);
      if (m.kind !== 'edge') {
        g.globalAlpha = m.good === false ? 0.5 : m.kind === 'answer' ? 0.16 : 0.3;
        g.fillStyle = m.good === false ? ink('--danger') || row.color : row.color;
        g.beginPath();
        g.roundRect(a + 0.5, y, Math.max(1.5, b - a - 1), BYTE - 2, 4);
        g.fill();
        g.globalAlpha = 1;
        if (digits && m.kind !== 'answer' && b - a > 30) {
          // Where a byte begins and ends, down to the lines.
          g.strokeStyle = row.color;
          g.globalAlpha = 0.35;
          g.setLineDash([2, 4]);
          g.beginPath();
          for (const at of [x(m.from), x(m.to)]) {
            if (at < left || at > right) continue;
            g.moveTo(Math.round(at) + 0.5, y + BYTE);
            g.lineTo(Math.round(at) + 0.5, bottom);
          }
          g.stroke();
          g.setLineDash([]);
          g.globalAlpha = 1;
        }
      }
      if (!label) continue;
      g.fillStyle = ink(m.kind === 'edge' ? '--soft' : '--text');
      const half = g.measureText(label).width / 2 + 1;
      g.fillText(label, Math.max(low + half, Math.min(high - half, middle)), y + (BYTE - 2) / 2 + 0.5);
    }
    g.textAlign = 'left';
    g.font = `600 12px ${ink('--sans')}`;
    g.fillStyle = row.color;
    g.fillText(row.letter, left - 14, y + (BYTE - 2) / 2);
    y += tall;
  }
}
