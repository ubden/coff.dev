/** Fuses whose look tells their rated current. Millimetres, origin in the middle. */
import { darker, lighter, paint, type Solid } from '../pen.ts';
import { define } from './define.ts';

/** Glass fuse with two metal caps, lying left to right. `span`: with a wire at each end, the tips so far apart. */
export const glassFuse = define<{ amps: number | string; w?: number; h?: number; span?: number }>({
  size: (p) => [p.span ?? p.w ?? 20, p.h ?? 5],
  draw: (pen, p) => {
    const [w, h] = [p.w ?? 20, p.h ?? 5];
    if (p.span) {
      pen.line([[-p.span / 2, 0], [p.span / 2, 0]], '#7c8289', 0.64);
      pen.line([[-p.span / 2, -0.07], [p.span / 2, -0.07]], '#d5d9dd', 0.3);
    }
    pen.shadow(-w / 2, -h / 2, w, h, 0.5, 3);
    pen.rect(-w / 2, -h * 0.45, w, h * 0.9, { r: 0.4, fill: { linear: [0, -h / 2, 0, h / 2], stops: [[0, '#e8f0f2'], [0.3, '#b9c8cd'], [0.7, '#8fa1a8'], [1, '#64757c']] }, stroke: '#4f5d63', width: 0.1 });
    // Inside the thin wire runs from cap to cap.
    pen.line([[-w / 2, 0.15], [0, 0.35], [w / 2, 0.15]], '#3c4245', 0.16);
    pen.rect(-w / 2, -h * 0.3, w, h * 0.13, { fill: '#ffffff', opacity: 0.45 });
    for (const s of [-1, 1]) {
      const x = s < 0 ? -w / 2 : w / 2 - w * 0.26;
      pen.rect(x, -h / 2, w * 0.26, h, { r: 0.35, fill: { linear: [0, -h / 2, 0, h / 2], stops: [[0, '#f4f6f7'], [0.4, '#c4cace'], [1, '#7d848a']] }, stroke: '#596066', width: 0.1 });
    }
    pen.text(-w * 0.37, 0, `${p.amps}A`, { size: h * 0.3, color: '#2b3034', weight: 600 });
  },
  solids: (p): Solid[] => {
    const [w, h] = [p.w ?? 20, p.h ?? 5];
    const z = h / 2 + 0.3;
    return [
      ...(p.span ? [{ body: 'rod', from: [-p.span / 2, 0, z], to: [p.span / 2, 0, z], r: 0.32, material: 'metal' } satisfies Solid] : []),
      { body: 'rod', from: [-w / 2, 0, z], to: [w / 2, 0, z], r: h * 0.45, material: paint('#a9bac0') },
      ...[-1, 1].map((s): Solid => ({ body: 'rod', from: [(s * w) / 2, 0, z], to: [s * w * 0.24, 0, z], r: h / 2, material: 'metal' })),
    ];
  },
});

/** Colors of blade fuses in cars, the same for all makers. */
const BLADES: Record<string, string> = { 1: '#24272b', 2: '#8d9298', 3: '#8a55a8', 4: '#ec8fb8', 5: '#c98d4b', 7.5: '#8a4b30', 10: '#d8232a', 15: '#1f8fcf', 20: '#f0cf1d', 25: '#ece6d2', 30: '#3f9d6c', 35: '#0c7a4a', 40: '#ee7f22' };

/** Blade fuse as used in cars, lying on its flat side with the two blades down. */
export const bladeFuse = define<{ amps: number | string }>({
  size: () => [19.1, 18.8],
  draw: (pen, p) => {
    const tone = BLADES[String(p.amps)] ?? '#8d9298';
    const ink = Number(p.amps) === 20 || Number(p.amps) === 25 ? '#2a2c2e' : '#ffffff';
    for (const s of [-1, 1]) pen.rect(s < 0 ? -7.25 : 2.05, 1, 5.2, 8.4, { r: 0.5, fill: { linear: [-7, 0, 7, 9], stops: [[0, '#f1f3f4'], [0.5, '#c3c8cd'], [1, '#8b9197']] }, stroke: '#5b6268', width: 0.12 });
    pen.shadow(-9.55, -9.4, 19.1, 12.3, 0.8, 3);
    pen.block(-8.8, -7.4, 17.6, 10.3, tone, { r: 0.9, depth: 0.12 });
    pen.block(-9.55, -9.4, 19.1, 3.2, lighter(tone, 0.08), { r: 0.7, depth: 0.14 });
    // The window through which the metal strip can be seen: it is broken when the fuse has blown.
    pen.rect(-4.6, -5.3, 9.2, 7.2, { r: 0.7, fill: darker(tone, 0.45), opacity: 0.75 });
    pen.path('M-3.6 1.6V-3.2H-2.2C-0.6 -3.2 -1.4 0.4 0 0.4S0.6 -3.2 2.2 -3.2H3.6V1.6', { stroke: '#d5dade', width: 0.75, round: true });
    for (const s of [-1, 1]) pen.rect(s * 6.4 - 0.8, -9, 1.6, 0.9, { r: 0.15, fill: '#d5dade' });
    pen.text(0, -7.8, `${p.amps}`, { size: 2.2, color: ink, weight: 700 });
  },
  solids: (p): Solid[] => {
    const material = paint(BLADES[String(p.amps)] ?? '#8d9298');
    return [
      ...[-1, 1].map((s): Solid => ({ body: 'box', at: [s * 4.65, 5.2], size: [5.2, 8.4], z: [2.2, 2.85], material: 'metal' })),
      { body: 'box', at: [0, -2.25], size: [17.6, 10.3], z: [0.6, 4.5], material, radius: 0.8 },
      { body: 'box', at: [0, -7.8], size: [19.1, 3.2], z: [0, 5.1], material, radius: 0.6 },
    ];
  },
});
