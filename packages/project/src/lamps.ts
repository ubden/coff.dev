import { limitOf, type Item } from '@coff/catalog';
import { isRelay } from './bench.ts';
import type { PinState } from './live.ts';
import type { Solved } from './solved.ts';

/** Volts from which a pin counts as 1 where the maker names no level. */
const HIGH_VOLTS = 2;

/** Whether this many volts at a pin are a 1 for the part. */
export function isHigh(item: Item, pin: string, volts: number): boolean {
  const p = item.pins.find((x) => x.id === pin);
  return volts >= ((p && (p.kind === 'io' || p.kind === 'input') ? limitOf(item, 'inputHighVoltsMin', { pin: p })?.value : undefined) ?? HIGH_VOLTS);
}

/** Voltage between plus and minus of a part. */
export function fedVolts(item: Item, uid: string, solved: Solved): number | undefined {
  const [plus, minus] = (['supply', 'ground'] as const).map((kind) => item.pins.flatMap((p) => (p.kind === kind ? (solved.volts(uid, p.id) ?? []) : []))[0]);
  return plus === undefined || minus === undefined ? undefined : plus - minus;
}

/** Whether a part gets about the voltage it needs. */
export function isFed(item: Item, uid: string, solved: Solved): boolean {
  const volts = fedVolts(item, uid, solved);
  return volts !== undefined && volts > 1 && volts >= 0.75 * (limitOf(item, 'supplyVoltsMin')?.value ?? 0);
}

/**
 * Whether a light that follows a pin takes its current from the supply of the module, as beside a relay or at
 * the output of a sensor. The light of a bare MOSFET board hangs on the signal itself and needs nothing else.
 */
export function needsPower(item: Item, signal: string): boolean {
  if (item.kind !== 'part' || !signal.startsWith('pin') || !item.pins.some((p) => p.kind === 'supply')) return false;
  const pin = item.pins.find((p) => p.id === signal.slice(signal.indexOf(':') + 1));
  if (pin?.kind === 'output' || pin?.kind === 'io') return true;
  return pin?.kind === 'input' && (item.works?.pins?.common !== undefined || item.works?.as === 'switched' || item.works?.as === 'switches' || isRelay(item));
}

/** Below this brightness nobody sees a light. */
const DIM = 0.07;
/** What a light shows that follows `signal`, for example `pin-low:IN1`. Undefined while it is dark. */
export function lampState(item: Item, signal: string | undefined, read: (name: string) => PinState | undefined): PinState | undefined {
  if (!signal) return undefined;
  let state = read(signal.slice(signal.indexOf(':') + 1));
  if (signal.startsWith('pin-low:')) {
    if (!state || state.on === undefined) return undefined;
    // While the pin is low the light shines. On a pin that switches fast that is the rest of the time.
    const level = state.level === undefined ? Number(!state.on) : Math.sqrt(Math.max(0, 1 - state.level ** 2));
    state = { ...state, on: level > DIM, level };
  }
  if (!state?.on) return undefined;
  return needsPower(item, signal) && read('power')?.on === false ? undefined : state;
}
