/** What the sky over an everyday place does. */
export const WEATHERS = ['clear', 'cloudy', 'rain'] as const;
export type Weather = (typeof WEATHERS)[number];

/** A part of the circuit that does a job in the place. */
export interface Hired {
  uid: string;
  /** Which of its relays or lights, from 0, when it has several. */
  no?: number;
  /** It was put in the other way round: a servo that turns left instead of right, a motor with its wires swapped. */
  flipped?: true;
}

/** The everyday place around a circuit: a garage, a greenhouse, a lift. */
export interface Scene {
  /** Name of a ready place. */
  place: string;
  /** Which part does which job. `null`: nobody. Jobs that are not named here are given by the kinds of the parts. */
  jobs?: Record<string, Hired | null>;
  /** What the person set: how warm it is outside, the hour. What is not named is as the place has it at first. */
  set?: Record<string, number>;
  weather?: Weather;
  /** Seconds in which a day goes by. Without it the time of day stands still. */
  day?: number;
  /** People, animals and cars come and go by themselves. */
  alone?: true;
}

/** No place has more jobs than this. */
const MOST = 64;
/** The shortest and the longest day, in seconds. */
export const DAYS = { min: 10, max: 86_400 } as const;
/** Names of jobs and settings. Nothing that an object already has by itself. */
const NAME = /^[a-z][A-Za-z0-9]{0,31}$/;

/** Reads what somebody else may have written. Throws when it is something else. */
export function readScene(data: unknown): Scene {
  const fail = (): never => {
    throw new Error('structure');
  };
  const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : fail());
  const entries = (v: unknown): [string, unknown][] => {
    const all = Object.entries(record(v));
    return all.length <= MOST && all.every(([name]) => NAME.test(name) && !(name in Object.prototype)) ? all : fail();
  };
  const number = (v: unknown, most = 1e5): number => (typeof v === 'number' && Math.abs(v) <= most ? v : fail());
  const { place, jobs, set, weather, day, alone } = record(data);
  const scene: Scene = { place: typeof place === 'string' && NAME.test(place) ? place : fail() };
  if (jobs !== undefined)
    scene.jobs = Object.fromEntries(
      entries(jobs).map(([job, hired]) => {
        if (hired === null) return [job, null];
        const { uid, no, flipped } = record(hired);
        if (typeof uid !== 'string' || uid.length > 200 || (no !== undefined && !(Number.isInteger(no) && number(no, 999) >= 0))) return fail();
        return [job, { uid, ...(no !== undefined && { no: no as number }), ...(flipped === true && { flipped }) }];
      }),
    );
  if (set !== undefined) scene.set = Object.fromEntries(entries(set).map(([name, v]) => [name, number(v)]));
  if (weather !== undefined) scene.weather = WEATHERS.find((w) => w === weather) ?? fail();
  if (day !== undefined) scene.day = Math.max(DAYS.min, Math.min(DAYS.max, number(day)));
  if (alone === true) scene.alone = alone;
  return scene;
}
