import { COLOR_ENDS, type Item } from '@coff/catalog';
import { ledLimit, ledsOf, legsOf } from './circuit.ts';
import type { Placed } from './project.ts';

const keys = new WeakMap<Item, string[][]>();
/** What each light of an item is read by: its name, and the legs that it shares with no other light. */
export function lightKeys(item: Item): string[][] {
  let known = keys.get(item);
  if (!known) {
    const leds = ledsOf(item);
    const legs = leds.map((led) => legsOf(item, led));
    const times = new Map<string, number>();
    for (const id of legs.flat()) times.set(id, (times.get(id) ?? 0) + 1);
    known = leds.map(([, , name], i) => [...(name === undefined ? [] : [name]), ...legs[i]!.filter((id) => times.get(id) === 1)]);
    keys.set(item, known);
  }
  return known;
}

/** Whether the item has lights in rows and columns, or two that stand the other way round between the same legs. They are known by their names. */
export const hasNames = (item: Item): boolean => !!item.leds?.some((led) => led[2] !== undefined);

/**
 * Amperes from which on a light counts as lit. At its lowest step a chip that scans a field gives each light 0.08 mA on
 * average, and the picture can still be read. A single light with so little comes from a wire that nobody holds.
 */
export const litFrom = (item: Item | undefined): number => (item && hasNames(item) ? 2e-5 : 2e-4);

/** Two lights between the same legs, each for one direction. Neither of them is ever the wrong way round. */
export const isTwoFaced = (item: Item, [plus, minus]: readonly [string, string, string?]): boolean => !!item.leds?.some(([p, m]) => p === minus && m === plus);

/**
 * Current of a light with the resistance behind its junction, as one curve without a point between the two. A field of 64
 * lights would bring along 64 such points, and the circuit would have to work out every one of them.
 */
export function lamp(volts: number, amps: number, slope: number, ohms: number): (v: number) => number {
  const zero = amps * Math.exp(-volts / slope);
  return (v) => {
    // Most lights of a field stand the wrong way round or get nothing, and are asked for all the same.
    if (v < -20 * slope) return -zero;
    if (v < volts - 12 * slope) return zero * (Math.exp(v / slope) - 1);
    // Above this the resistance alone would hold the current, so the search starts there at the latest.
    let u = Math.min(v, volts + slope * Math.log(Math.max(1, (v - volts) / ohms / amps)) + slope);
    for (let i = 0; i < 40; i++) {
      const passes = zero * (Math.exp(u / slope) - 1);
      const step = (u + ohms * passes - v) / (1 + (ohms * (passes + zero)) / slope);
      u -= step;
      if (Math.abs(step) < 1e-11) break;
    }
    return (v - u) / ohms;
  };
}

/** Duty up to which a light survives its pulse current, as makers name it. */
const PULSED = 0.1;
/**
 * The most milliamperes that a light survives while it is on, when it is on for this share of the time. The maker names
 * two points: always on, and on for a tenth of the time. Between them the mean goes in a straight line from one to the other.
 */
export function mostInPulse(steady: number, pulse: number, duty: number): number {
  if (duty <= PULSED) return pulse;
  if (duty >= 1) return steady;
  return (PULSED * pulse + ((steady - PULSED * pulse) * (duty - PULSED)) / (1 - PULSED)) / duty;
}

/** What is too much for a light: always more than it survives, or more than it survives in pulses. Milliamperes; `peak` is the most, `mean` what it is on average. */
export function tooMuch(item: Item, placed: Placed, light: readonly [string, string, string?], peak: number, mean: number): { kind: 'light' | 'pulse'; value: number; max: number } | undefined {
  const steady = ledLimit(item, 'forwardMilliampsMax', placed, [...light]);
  if (steady === undefined || peak <= steady) return undefined;
  const pulse = ledLimit(item, 'pulseMilliampsMax', placed, [...light]);
  if (pulse === undefined || mean > steady) return { kind: 'light', value: peak, max: steady };
  const max = mostInPulse(steady, pulse, mean / peak);
  return peak > max ? { kind: 'pulse', value: peak, max } : undefined;
}

/** Amperes through a light by its name, and its color where two or three colors stand behind one name: red, green and blue, 0 to 1 each. */
export function readLight(read: (key: string) => number | undefined, name: string): { amps: number; parts?: [r: number, g: number, b: number] } | undefined {
  const amps = name === 'lit' || name === '' ? undefined : read(name);
  if (amps !== undefined) return { amps };
  const own = COLOR_ENDS.map((c) => read(name === 'lit' || name === '' ? c : `${name}:${c}`));
  if (own.every((a) => a === undefined)) return undefined;
  const parts = own.map((a) => Math.max(0, a ?? 0)) as [number, number, number];
  return { amps: Math.max(...parts), parts };
}
