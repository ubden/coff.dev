import type { Found, Lane } from '@coff/project';
import { after } from './logic-capture.ts';
import { sheetOf } from './scale.ts';
import { secondsText, type Digits } from './scope-units.ts';

/** A stripe of the logic analyzer: the levels of a line, or what was read out of them. */
export type Stripe = { lane: Lane } | { found: readonly Found[] };
/** Pixels of a stripe, and of the line with the times under them. */
export const TALL = { lane: 30, found: 26, times: 20 } as const;
export const tallOf = (s: Stripe): number => ('lane' in s ? TALL.lane : TALL.found);
const BOXES_WIDE = 10;
const SHORT: Readonly<Record<string, string>> = { START: 'S', STOP: 'P', ACK: 'A', NACK: 'N', RESET: 'R' };

export interface LogicScene {
  stripes: readonly Stripe[];
  from: number;
  span: number;
  /** The place that a search has found. */
  hit?: Found | undefined;
}

/** The first thing that ends after a moment. They follow each other in time. */
function firstAfter(found: readonly Found[], time: number): number {
  let [low, high] = [0, found.length];
  while (low < high) {
    const middle = (low + high) >> 1;
    if (found[middle]!.to < time) low = middle + 1;
    else high = middle;
  }
  return Math.max(0, low - 2);
}

/** Draws the stripes under each other. `over`: where the pointer stands. */
export function paintLogic(canvas: HTMLCanvasElement, { stripes, from, span, hit }: LogicScene, over: readonly [x: number, y: number] | null, number: Digits, perBox: string): void {
  const sheet = sheetOf(canvas);
  if (!sheet) return;
  const { g, w, h, ink } = sheet;
  const bottom = h - TALL.times;
  const x = (t: number) => ((t - from) / span) * w;
  const to = from + span;
  g.lineWidth = 1;
  g.strokeStyle = ink('--edge');
  g.beginPath();
  for (let i = 1; i < BOXES_WIDE; i++) {
    const at = Math.round((w * i) / BOXES_WIDE) + 0.5;
    g.moveTo(at, 0);
    g.lineTo(at, bottom);
  }
  g.stroke();
  let y = 0;
  let pulse: { a: number; b: number; y: number } | undefined;
  for (const s of stripes) {
    const tall = tallOf(s);
    if ('lane' in s) {
      paintLane(g, s.lane, { from, to, x, w, y, tall }, ink);
      if (over && over[1] >= y && over[1] < y + tall) {
        // The pulse under the pointer: between the change before it and the one after it.
        const k = after(s.lane, from + (over[0] / w) * span);
        if (s.lane[k - 1] && s.lane[k] && k > 1) pulse = { a: s.lane[k - 1]![0], b: s.lane[k]![0], y: y + tall / 2 };
      }
    } else paintFound(g, s.found, { from, to, x, w, y, tall, hit }, ink);
    y += tall;
  }
  g.font = `400 12px ${ink('--sans')}`;
  g.fillStyle = ink('--soft');
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.fillText(perBox.replace('{}', secondsText(span / BOXES_WIDE, number)), w / 2, h - TALL.times / 2);
  g.textAlign = 'left';
  g.fillText(`${number(Number(from.toFixed(6)))} s`, 6, h - TALL.times / 2);

  if (!over || over[1] > bottom) return;
  g.strokeStyle = ink('--soft');
  g.beginPath();
  g.moveTo(Math.round(over[0]) + 0.5, 0);
  g.lineTo(Math.round(over[0]) + 0.5, bottom);
  if (pulse) {
    g.moveTo(Math.max(0, x(pulse.a)), pulse.y);
    g.lineTo(Math.min(w, x(pulse.b)), pulse.y);
  }
  g.stroke();
  if (!pulse) return;
  const words = secondsText(pulse.b - pulse.a, number);
  g.font = `500 13px ${ink('--sans')}`;
  const wide = g.measureText(words).width + 14;
  const left = over[0] + 10 + wide > w ? over[0] - 10 - wide : over[0] + 10;
  g.fillStyle = ink('--panel');
  g.strokeStyle = ink('--edge-strong');
  g.beginPath();
  g.roundRect(left, Math.max(1, pulse.y - 11), wide, 22, 6);
  g.fill();
  g.stroke();
  g.fillStyle = ink('--text');
  g.fillText(words, left + 7, Math.max(1, pulse.y - 11) + 11.5);
}

interface Place {
  from: number;
  to: number;
  x: (t: number) => number;
  w: number;
  y: number;
  tall: number;
}

function paintLane(g: CanvasRenderingContext2D, lane: Lane, { from, to, x, w, y, tall }: Place, ink: (name: string) => string): void {
  const [high, low] = [y + 6.5, y + tall - 6.5];
  const middle = (high + low) / 2;
  const places = [low, high, middle] as const;
  let k = Math.max(0, after(lane, from) - 1);
  const first = lane[k];
  if (!first) return;
  g.strokeStyle = g.fillStyle = ink('--ok');
  g.lineWidth = 1.6;
  g.lineJoin = 'round';
  g.beginPath();
  let level = first[1];
  let at = Math.max(0, x(first[0]));
  g.moveTo(at, places[level]);
  /** Where many changes fall together there is a filled stripe. */
  const dense: [number, number][] = [];
  for (k++; k < lane.length && lane[k]![0] <= to; k++) {
    const next = x(lane[k]![0]);
    if (next - at < 1.2) {
      const last = dense.at(-1);
      if (last && at - last[1] < 1.5) last[1] = next;
      else dense.push([at, next]);
    }
    g.lineTo(next, places[level]);
    level = lane[k]![1];
    g.lineTo(next, places[level]);
    at = next;
  }
  g.lineTo(w, places[level]);
  g.stroke();
  g.globalAlpha = 0.45;
  for (const [a, b] of dense) if (b - a > 2) g.fillRect(a, high, b - a, low - high);
  g.globalAlpha = 1;
}

function paintFound(g: CanvasRenderingContext2D, found: readonly Found[], { from, to, x, w, y, tall, hit }: Place & { hit: Found | undefined }, ink: (name: string) => string): void {
  const [top, height] = [y + 2, tall - 7];
  const middle = top + height / 2 + 0.5;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.font = `600 12px ${ink('--sans')}`;
  let said = -Infinity;
  /** Boxes that are too narrow for words grow together, or a second of traffic would take seconds to draw. */
  let filled = -Infinity;
  for (let i = firstAfter(found, from); i < found.length && found[i]!.from <= to; i++) {
    const f = found[i]!;
    const [a, b] = [Math.max(-4, x(f.from)), Math.min(w + 4, x(f.to))];
    const bad = f.kind === 'wrong' || f.good === false;
    if (f.kind !== 'edge' && (b > filled || f === hit)) {
      const wide = Math.max(1, b - a - 1);
      g.fillStyle = ink(bad ? '--alarm' : f.kind === 'data' ? '--edge' : '--raised');
      g.beginPath();
      g.roundRect(a + 0.5, top, wide, height, Math.min(4, wide / 2));
      g.fill();
      g.strokeStyle = ink(bad ? '--danger' : f.kind === 'address' ? '--ok' : '--edge-strong');
      g.lineWidth = 1;
      if (wide > 3 || bad) g.stroke();
      if (wide < 2) filled = a + 1.5;
      if (f === hit) {
        g.strokeStyle = ink('--pick');
        g.lineWidth = 2;
        g.beginPath();
        g.roundRect(a - 2, top - 1, Math.max(6, b - a + 4), height + 2, 5);
        g.stroke();
      }
    }
    const room = f.kind === 'edge' ? 24 : b - a - 4;
    if (room < 7) continue;
    const label = [f.label, SHORT[f.label] ?? ''].find((l) => l && g.measureText(l).width <= room);
    const at = f.kind === 'edge' ? Math.max(8, Math.min(w - 8, (a + b) / 2)) : (Math.max(0, a) + Math.min(w, b)) / 2;
    if (!label || (f.kind === 'edge' && at - 7 < said)) continue;
    g.fillStyle = ink(f.kind === 'edge' ? '--soft' : '--text');
    g.fillText(label, at, middle);
    said = at + g.measureText(label).width / 2;
  }
}
