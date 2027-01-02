import { expect, it } from 'vitest';
import { buildNets, pluggedHoles, snap, type Placed } from '../src/index.ts';
import { build, load } from './desk.ts';

/** Boards that come with bare holes and two strips of legs to solder in. */
const BARE = ['wemos/d1-mini', 'wemos/c3-mini', 'wemos/s2-mini', 'weact/black-pill-f411ce', 'heltec/wifi-lora-32-v3', 'dfrobot/firebeetle-2-esp32-c6', 'generic/yd-rp2040'];

it('boards with bare holes stand on a breadboard too', () => {
  for (const id of BARE) {
    const { project, items } = build({ b: 'generic/breadboard-830' }, []);
    items.set(id, load(id));
    const bread = project.items[0]!;
    const item = load(id);
    const [w, h] = item.size;
    const tries = [0, 90].flatMap((rot) => [0, 1, 2].map((n): Placed => ({ uid: 'u', item: id, at: [bread.at[0] + 80 - w / 2, bread.at[1] + 27 + 1.27 * n - h / 2], rot: rot as 0 | 90 })));
    const best = tries.map((p) => ({ ...p, at: snap(p, item, project, items) })).map((p) => ({ p, holes: pluggedHoles(p, item, bread, items.get(bread.item)!) })).sort((a, b) => b.holes.length - a.holes.length)[0]!;
    const nets = buildNets({ ...project, items: [...project.items, best.p] }, items);
    const pins = best.holes.map(([pin]) => pin).filter((pin) => !item.joined?.some((g) => g.includes(pin)));
    expect([id, best.holes.length >= 14]).toEqual([id, true]);
    // No two of them meet in a row.
    expect([id, new Set(pins.map((pin) => nets.of('u', pin))).size]).toEqual([id, pins.length]);
  }
});
