import type { Nets } from './nets.ts';

/**
 * Whether another board can change what this pin reads. Every part on the way counts, as a transistor, a gate or
 * the contact of a relay passes a signal on too, and a part that sees infrared light can see the lights of any board.
 */
export function inCompany(nets: Nets, uid: string, pin: string): boolean {
  const seen = new Set([nets.of(uid, pin)]);
  const passed = new Set<string>([uid]);
  for (const net of seen) {
    if (!net || net.contacts.some(({ pin: p }) => p.kind === 'ground' || p.kind === 'supply' || p.kind === 'rail')) continue;
    for (const { placed, item } of net.contacts) {
      if (item.category === 'breadboard' || passed.has(placed.uid)) continue;
      if (item.kind === 'board' || item.works?.as === 'ir-receiver' || item.works?.sees) return true;
      passed.add(placed.uid);
      for (const p of item.pins) seen.add(nets.of(placed.uid, p.id));
    }
  }
  return false;
}
