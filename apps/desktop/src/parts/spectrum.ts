import type { Spectrum } from '@coff/project';
import { sheetOf } from '../scale.ts';

/** What the chart needs to know about a wire. */
export interface Band {
  letter: string;
  color: string;
  spectrum: Spectrum;
}

/** Powers of ten from the top to the bottom of the chart. What is weaker is as good as gone. */
const TENS = 5;

interface Words {
  hertz: (hz: number) => string;
  volts: (v: number) => string;
}

/** Draws how loud every frequency of the wires is. Both axes grow by tens. */
export function paintSpectrum(canvas: HTMLCanvasElement, bands: readonly Band[], over: number | null, { hertz, volts }: Words): void {
  const sheet = sheetOf(canvas);
  if (!sheet || !bands.length) return;
  const { g, w, h, ink } = sheet;
  const most = Math.max(1e-3, ...bands.map(({ spectrum }) => spectrum.volts.subarray(2).reduce((a, b) => Math.max(a, b), 0)));
  const high = Math.ceil(Math.log10(most) - 1e-9);
  const low = high - TENS;
  g.font = `400 12px ${ink('--sans')}`;
  const lines = Array.from({ length: TENS + 1 }, (_, i) => high - i);
  const [left, right, top, bottom] = [Math.max(...lines.map((n) => g.measureText(volts(10 ** n)).width)) + 14, w - 26, 12, h - 22];
  // The window that fades in and out widens the steady part over the first two places.
  const step = Math.min(...bands.map((b) => b.spectrum.step));
  const [first, last] = [Math.log10(2 * step), Math.log10(Math.max(...bands.map((b) => b.spectrum.step * (b.spectrum.volts.length - 1))))];
  const x = (f: number) => left + ((Math.log10(f) - first) / (last - first)) * (right - left);
  const y = (v: number) => bottom - ((Math.log10(Math.max(v, 1e-12)) - low) / TENS) * (bottom - top);

  g.lineWidth = 1;
  g.textAlign = 'right';
  g.textBaseline = 'middle';
  for (const n of lines) {
    const at = Math.round(y(10 ** n)) + 0.5;
    g.strokeStyle = ink('--edge');
    g.beginPath();
    g.moveTo(left, at);
    g.lineTo(right, at);
    g.stroke();
    g.fillStyle = ink('--soft');
    g.fillText(volts(10 ** n), left - 6, at);
  }
  g.textAlign = 'center';
  g.textBaseline = 'alphabetic';
  const wide = (right - left) / (last - first);
  for (let ten = Math.ceil(first - 1e-6); ten <= last + 1e-6; ten++) {
    const at = Math.round(x(10 ** ten)) + 0.5;
    g.strokeStyle = ink('--edge');
    g.beginPath();
    g.moveTo(at, top);
    g.lineTo(at, bottom);
    g.stroke();
    if (wide < 46 && (ten - Math.ceil(first)) % 2) continue;
    g.fillStyle = ink('--soft');
    g.fillText(hertz(10 ** ten), Math.min(at, w - 22), h - 5);
  }

  g.save();
  g.beginPath();
  g.rect(left, top - 4, right - left, bottom - top + 4);
  g.clip();
  g.lineWidth = 1.6;
  g.lineJoin = 'round';
  for (const { color, spectrum } of bands) {
    g.strokeStyle = color;
    g.beginPath();
    // Many frequencies share one column of the screen: the loudest one speaks for them.
    let [column, peak] = [Number.NaN, 0];
    const close = () => void (Number.isNaN(column) || g.lineTo(column, y(peak)));
    for (let k = 2; k < spectrum.volts.length; k++) {
      const at = Math.round(x(k * spectrum.step));
      if (at !== column) {
        close();
        [column, peak] = [at, 0];
      }
      peak = Math.max(peak, spectrum.volts[k]!);
    }
    close();
    g.stroke();
  }
  g.restore();

  if (over === null || over < left || over > right) return;
  const from = 10 ** (first + ((over - 3 - left) / (right - left)) * (last - first));
  const to = 10 ** (first + ((over + 3 - left) / (right - left)) * (last - first));
  // The loudest frequency near the pointer is the one that is meant.
  const rows = bands.map(({ letter, color, spectrum }) => {
    const { step, volts: all } = spectrum;
    let best = Math.min(all.length - 1, Math.max(2, Math.round(from / step)));
    for (let k = best; k <= Math.min(all.length - 1, to / step); k++) if (all[k]! > all[best]!) best = k;
    return { letter, color, words: `${hertz(best * step)} · ${volts(all[best]!)}` };
  });
  const at = Math.round(over) + 0.5;
  g.strokeStyle = ink('--soft');
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(at, top);
  g.lineTo(at, bottom);
  g.stroke();
  g.font = `500 13px ${ink('--sans')}`;
  g.textAlign = 'left';
  g.textBaseline = 'middle';
  const boxWide = Math.max(...rows.map((r) => g.measureText(r.words).width)) + 38;
  const box = Math.max(left + 4, at + 12 + boxWide > right ? at - 12 - boxWide : at + 12);
  g.fillStyle = ink('--panel');
  g.strokeStyle = ink('--edge-strong');
  g.beginPath();
  g.roundRect(box, top + 6, boxWide, rows.length * 19 + 10, 8);
  g.fill();
  g.stroke();
  rows.forEach(({ letter, color, words }, n) => {
    const line = top + 20 + n * 19;
    g.fillStyle = color;
    g.fillRect(box + 9, line - 6, 3, 12);
    g.fillStyle = ink('--soft');
    g.fillText(letter, box + 16, line);
    g.fillStyle = ink('--text');
    g.fillText(words, box + 30, line);
  });
}
