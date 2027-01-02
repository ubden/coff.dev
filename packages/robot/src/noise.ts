import { senseOf, type SenseName } from '@coff/catalog';
import { chance, seedOf, wobble } from './chance.ts';
import type { Eye } from './fit.ts';
import type { Reading } from './robot.ts';

/** How far a value strays. `far`: the largest error its maker names, as a length or as a share of the value, whichever is more. `every`: seconds between two measurements. */
interface Strays {
  far: (value: number) => number;
  every: number;
}

// The numbers are those of the data sheets, for good conditions: a white wall, no sunlight.
// HC-SR04: 3 mm, one measurement in 60 ms.
const SONAR: Strays = { far: () => 0.3, every: 0.06 };
// VL53L0X: a standard deviation of 4 % indoors on a white target, and the limit here is twice that. 33 ms.
const BEAM: Strays = { far: (cm) => Math.max(0.2, cm * 0.08), every: 0.033 };
// TF-Luna: 6 cm up to 3 m, then 2 %, one hundred measurements a second.
const LIDAR: Strays = { far: (cm) => (cm < 300 ? 6 : cm * 0.02), every: 0.01 };
// GP2Y0A21YK0F: its output is steady to 200 mV at most, which is a tenth of the distance and more. New every 38.3 ms.
const SHARP: Strays = { far: (cm) => cm * 0.05, every: 0.0383 };
// MPU-6050: 0.05 degrees a second of noise, and 400 µg for each root of a hertz, which is 0.2 degrees at 94 Hz.
const SPIN: Strays = { far: () => 0.1, every: 0.005 };
const LEAN: Strays = { far: () => 0.45, every: 0.005 };
// A compass chip such as the QMC5883L is right to 1 to 2 degrees.
const NORTH: Strays = { far: () => 2, every: 0.05 };
// These have no such number in their data sheets: the last step of the converter of an Uno goes to and fro.
const COUNT: Strays = { far: () => 0.2, every: 0.005 };

/** How inexact a sensor is, for the help in the panel and for the tests. */
export function straysOf(eye: Pick<Eye, 'kind' | 'item'>, sense: SenseName | 'turned'): Strays {
  const { id, works } = eye.item;
  if (eye.kind === 'sonar') return SONAR;
  if (eye.kind === 'beam') return isLidar(eye.item) ? LIDAR : id.includes('gp2y') ? SHARP : works?.as === 'sensor' ? { far: () => 0, every: 1 } : BEAM;
  if (sense === 'spin') return SPIN;
  if (sense === 'pitch' || sense === 'roll') return LEAN;
  if (sense === 'heading') return NORTH;
  return COUNT;
}

/** A lidar has a thin beam that reaches far. */
export const isLidar = (item: { id: string }): boolean => /(?:^|\/)tf-?(?:luna|mini|nova)|lidar/.test(item.id);

/** What the sensor says in the place of the exact value. The same start gives the same errors. */
export function noisy(eye: Eye, reading: Reading, time: number, much: number): Reading {
  const seed = seedOf(eye.uid);
  const stray = (value: number, sense: SenseName | 'turned', share = 1) => {
    const { far, every } = straysOf(eye, sense);
    return value + (wobble(seed + sense.length * 101 + sense.charCodeAt(0), Math.floor(time / every + 1e-6)) / 2) * far(value) * much * share;
  };
  const sense = reading.sense && Object.fromEntries(Object.entries(reading.sense).map(([id, value]) => {
    const own = eye.item.senses?.find((s) => s.id === id);
    if (!own) return [id, value];
    const { min, max } = senseOf(own);
    // Nothing comes back from too far away, and that stays so.
    if (eye.kind !== 'gyro' && value >= max) return [id, value];
    return [id, Math.round(Math.max(min, Math.min(max, stray(value, id as SenseName))) * 1000) / 1000];
  }));
  return { ...reading, ...(sense && { sense }), ...(reading.turned !== undefined && { turned: Math.round(Math.max(0, Math.min(1, stray(reading.turned, 'turned', 0.01))) * 1e4) / 1e4 }) };
}

/** The motor whose gears run harder, and by how much of its strength in percent. */
export const harder = (wheels: readonly { uid: string }[], unlike: number, i: number): number => (i === 0 ? unlike : unlike * 0.3 * chance(seedOf(wheels[i]!.uid), 0));
