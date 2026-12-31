import { paint, type Solid } from '../pen.ts';
import { define } from './define.ts';

/** Where boards get their power from: the plug in their socket and what is at the other end of the cable. */

/** Width of the grip, height of the grip and width of the metal end, in millimetres. */
const PLUGS = { micro: [10.6, 7, 6.8], c: [11.2, 6.6, 8.2], mini: [11, 8, 6.7], b: [14.6, 11, 11.4] } as const;
export const PLUG_LENGTH = 21;
const [TIP, GRIP] = [1.8, 13.4];

/** USB plug. Its metal end points up (-y) into the socket, the cable leaves at the bottom. `z`: height of its middle. */
export const usbPlug = define<{ type: keyof typeof PLUGS; z?: number }>({
  size: (p) => [PLUGS[p.type][0], PLUG_LENGTH],
  draw: (pen, p) => {
    const [w, , metal] = PLUGS[p.type];
    const top = -PLUG_LENGTH / 2;
    pen.shadow(-w / 2, top + TIP, w, GRIP, 1.8, 6);
    pen.rect(-metal / 2, top - 0.6, metal, TIP + 1.2, { r: 0.4, fill: { linear: [-metal / 2, 0, metal / 2, 0], stops: [[0, '#9aa1a8'], [0.35, '#e3e7ea'], [1, '#a4abb1']] }, stroke: '#7c838a', width: 0.12 });
    const neck = top + TIP + GRIP;
    for (let i = 0; i < 4; i++) pen.rect(-2.5 + i * 0.18, neck - 0.3 + i * 1.5, 5 - i * 0.36, 1.25, { r: 0.5, fill: '#1b2023', stroke: '#0f1315', width: 0.1 });
    pen.block(-w / 2, top + TIP, w, GRIP, '#2a3136', { r: 1.8, depth: 0.5 });
    for (const y of [8.6, 10, 11.4]) pen.line([[-w * 0.28, top + y + 1.4], [w * 0.28, top + y + 1.4]], '#171c1f', 0.45);
    // The three-pronged sign of USB.
    pen.line([[0, top + 8.2], [0, top + 3.6]], '#8d989e', 0.42);
    pen.line([[0, top + 7], [-1.5, top + 5.9], [-1.5, top + 5.2]], '#8d989e', 0.36);
    pen.line([[0, top + 6.4], [1.5, top + 5.4], [1.5, top + 4.8]], '#8d989e', 0.36);
    pen.circle(0, top + 8.2, 0.55, { fill: '#8d989e' });
  },
  solids: (p) => {
    const [w, h, metal] = PLUGS[p.type];
    const z = p.z ?? h / 2;
    const top = -PLUG_LENGTH / 2;
    return [
      { body: 'box', at: [0, top + TIP / 2], size: [metal, TIP + 1], z: [z - h * 0.2, z + h * 0.2], material: 'metal' },
      { body: 'box', at: [0, top + TIP + GRIP / 2], size: [w, GRIP], z: [Math.max(0.2, z - h / 2), z + h / 2], material: paint('#2a3136'), radius: 1.8 },
      { body: 'rod', from: [0, top + TIP + GRIP, z], to: [0, PLUG_LENGTH / 2, z], r: 2.3, material: paint('#1b2023') },
    ];
  },
  lights: () => [{ at: [0, -PLUG_LENGTH / 2 + 12.6], r: 0.7, color: '#39d98a', signal: 'power' }],
});

/** Both ends of a cable are drawn much smaller than they are, or they would fill the desk. */
export const LAPTOP_SIZE = [44, 44] as const;
/** Middle of the socket on its sides, from the middle of the laptop. */
export const LAPTOP_PORT = 13;
const LID = 26;

/** Laptop seen from above, opened flat. */
export const laptop = define<object>({
  size: () => [...LAPTOP_SIZE],
  draw: (pen) => {
    const [w, h] = LAPTOP_SIZE;
    const [x, y] = [-w / 2, -h / 2];
    pen.shadow(x, y, w, h, 1.8, 3);
    pen.block(x, y, w, LID, '#1d2327', { r: 1.8, depth: 0.12 });
    pen.rect(x + 1.4, y + 1.4, w - 2.8, LID - 3.4, { r: 0.6, fill: { linear: [0, y, 0, y + LID], stops: [[0, '#17353f'], [1, '#0f232b']] } });
    // A program is open on it.
    const rows: [number, number, string][][] = [[[0, 7, '#e8b45a'], [8, 6, '#7cc7ee']], [[0, 5, '#7cc7ee'], [6, 4, '#d7e2e6']], [[2.4, 9, '#d7e2e6']], [[2.4, 5, '#8be0a4'], [8.4, 5.6, '#d7e2e6']], [[2.4, 7.4, '#d7e2e6']], [[0, 1.6, '#7cc7ee']]];
    rows.forEach((row, i) => row.forEach(([from, long, color]) => pen.line([[x + 4.6 + from, y + 4.8 + i * 2.9], [x + 4.6 + from + long, y + 4.8 + i * 2.9]], color, 0.9, 0.85)));
    pen.rect(x + w - 19, y + 4, 14.4, 10, { r: 1.2, fill: '#1d4a55' });
    pen.text(x + w - 11.8, y + 9, '5 V', { size: 5.4, color: '#8df3b5', weight: 700 });
    pen.block(x, y + LID, w, h - LID, '#b7bfc4', { r: 1.8, depth: 0.12 });
    pen.rect(x + 0.8, y + LID - 0.5, w - 1.6, 1.1, { r: 0.5, fill: '#3a4247' });
    for (let row = 0; row < 3; row++) for (let i = 0; i < 12; i++) pen.rect(x + 3.4 + i * 3.12, y + LID + 2 + row * 2.7, 2.6, 2.2, { r: 0.4, fill: '#2b3237' });
    pen.rect(-6.4, y + LID + 10.8, 12.8, 5.6, { r: 0.8, fill: '#a4adb3', stroke: '#8c969c', width: 0.16 });
    for (const side of [-1, 1]) pen.rect(side * (w / 2 - 0.5) - 0.5, LAPTOP_PORT - 3.4, 1, 6.8, { r: 0.3, fill: '#23292d' });
  },
  solids: (): Solid[] => {
    const [w, h] = LAPTOP_SIZE;
    return [
      { body: 'box', at: [0, -h / 2 + LID + (h - LID) / 2], size: [w, h - LID], z: [0, 5], material: paint('#b7bfc4'), radius: 1.8 },
      // The lid lies open, so that the picture on it can be seen from above.
      { body: 'box', at: [0, -h / 2 + LID / 2], size: [w, LID], z: [0, 1.8], material: paint('#1d2327'), radius: 1.8 },
    ];
  },
});

export const CHARGER_SIZE = [34, 38] as const;
const [BRICK_W, BRICK_H] = [21, 27];

/** USB charger in a wall socket. The cable goes in at the bottom. */
export const wallCharger = define<object>({
  size: () => [...CHARGER_SIZE],
  draw: (pen) => {
    const [w, h] = CHARGER_SIZE;
    const y = -h / 2;
    const foot = h / 2 - BRICK_H;
    pen.shadow(-w / 2, y, w, w, 2.4, 3);
    pen.block(-w / 2, y, w, w, '#e4e7e6', { r: 2.4, depth: 0.05 });
    pen.rect(-w / 2 + 1.6, y + 1.6, w - 3.2, w - 3.2, { r: 1.6, stroke: '#c3c9c8', width: 0.24 });
    pen.circle(0, y + 14.6, 12.6, { fill: '#d5dad9', stroke: '#bcc3c2', width: 0.24 });
    pen.shadow(-BRICK_W / 2, foot, BRICK_W, BRICK_H, 3, 14);
    pen.block(-BRICK_W / 2, foot, BRICK_W, BRICK_H, '#2d3439', { r: 3, depth: 0.2 });
    pen.text(0, foot + 9, '5 V', { size: 6, color: '#8df3b5', weight: 700 });
    pen.text(0, foot + 16, '2 A', { size: 4, color: '#c8d0d4', weight: 600 });
    pen.rect(-4.6, h / 2 - 2.6, 9.2, 2.1, { r: 0.5, fill: '#11161a' });
  },
  solids: (): Solid[] => {
    const [w, h] = CHARGER_SIZE;
    return [
      { body: 'box', at: [0, -h / 2 + w / 2], size: [w, w], z: [0, 3], material: paint('#e4e7e6'), radius: 2.4 },
      { body: 'box', at: [0, h / 2 - BRICK_H / 2], size: [BRICK_W, BRICK_H], z: [0, 14], material: paint('#2d3439'), radius: 3 },
    ];
  },
});

export const BANK_SIZE = [24, 42] as const;

/** Power bank with its socket at the top. */
export const powerBank = define<object>({
  size: () => [...BANK_SIZE],
  draw: (pen) => {
    const [w, h] = BANK_SIZE;
    pen.shadow(-w / 2, -h / 2, w, h, 3.4, 9);
    pen.block(-w / 2, -h / 2, w, h, '#27506a', { r: 3.4, depth: 0.22 });
    pen.rect(-w / 2 + 1.5, -h / 2 + 1.5, w - 3, h - 3, { r: 2.4, stroke: '#4d7b97', width: 0.22 });
    pen.rect(-4.4, -h / 2 + 0.3, 8.8, 2.2, { r: 0.5, fill: '#101619' });
    pen.path('M1.6 -8.6L-4.6 1.4H-0.6L-1.6 9.4L4.6 -1.4H0.6z', { fill: '#ffd35c' });
    for (let i = 0; i < 4; i++) pen.circle(-4.8 + i * 3.2, h / 2 - 5.4, 0.8, { fill: i < 3 ? '#8df3b5' : '#1c3a4c' });
  },
  solids: () => [{ body: 'box', at: [0, 0], size: [...BANK_SIZE], z: [0, 9], material: paint('#27506a'), radius: 3.4 }],
});
