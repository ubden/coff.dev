import { itemLights, type Item } from '@coff/catalog';
import { isFed, isHigh, isPulse, lampState, type PinState, type Placed, type Solved } from '@coff/project';
import type { Rig } from './rig.ts';

/** Lights that follow a pin: those of modules beside their input or output, and the plain ones on a board. By the name of the pin. */
export function lampsOn(rig: Rig, { uid, props }: Placed, item: Item, seen: Solved): Map<string, boolean> {
  const hands = rig.controllers.find((c) => c.uid === uid)?.hands;
  const read = (name: string): PinState | undefined => {
    if (name === 'power') return { on: isFed(item, uid, seen) };
    const hand = hands?.get(name);
    if (isPulse(hand)) return { on: hand.duty > 0.01, level: Math.sqrt(hand.duty) };
    const volts = seen.volts(uid, name);
    if (volts !== undefined) return { on: isHigh(item, name, volts) };
    return hand === 'high' || hand === 'low' ? { on: hand === 'high' } : undefined;
  };
  const signals = new Set(itemLights(item, props).flatMap(({ signal }) => (signal?.startsWith('pin') ? [signal] : [])));
  return new Map([...signals].map((signal) => [signal.slice(signal.indexOf(':') + 1), lampState(item, signal, read) !== undefined]));
}
