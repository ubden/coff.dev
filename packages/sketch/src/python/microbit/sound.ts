import type { Sound } from '@coff/project';
import { pulse, mode } from '../../core.ts';
import { PinSpeaker } from '../../devices/aboard.ts';
import { core } from '../modules/board.ts';
import { wait, type Steps } from '../later.ts';
import type { Alarm, Runner } from '../runner.ts';
import type { Value } from '../value.ts';
import { pinsOf, routeSound, SPEAKER } from './pins.ts';

/**
 * What the micro:bit plays. The speaker on its back hears everything; a pin of the edge, pin0 unless the program says
 * otherwise, gets the same tone as a voltage that goes up and down.
 */

/** A piece of sound of some length. */
export interface Tone {
  us: number;
  /** What it sounds like at a share of its length, from 0 to 1. Undefined: silence. */
  at: (share: number) => Sound | undefined;
  /** It changes on its way. */
  moves?: boolean;
}
/** Gives one piece after the other. Undefined: that was all. */
export type Source = (m: Runner) => Tone | undefined;
/** Music and other sounds do not disturb each other. */
type Line = 'music' | 'audio';
interface Playing {
  next: Source;
  tone: Tone;
  began: number;
  alarm: Alarm | undefined;
  /** What went wrong while the next piece was fetched. */
  error?: unknown;
}
interface Player {
  on: boolean;
  /** 0 to 255 */
  volume: number;
  lines: Map<Line, Playing>;
  errors: Map<Line, unknown>;
}
const player = (m: Runner): Player => m.keep('microbit sound', () => ({ on: true, volume: 255, lines: new Map(), errors: new Map() }));

/** Microseconds after which the pin follows a tone that moves. */
const FOLLOWS = 10_000;

const nowOf = (p: Playing, time: number): Sound | undefined => p.tone.at(Math.max(0, Math.min(1, (time - p.began) / p.tone.us)));

function follow(m: Runner): void {
  const { sound } = pinsOf(m);
  if (sound === undefined) return;
  const all = [...player(m).lines.values()];
  const tone = all.length ? nowOf(all.at(-1)!, m.time) : undefined;
  m.sync();
  if (tone?.hertz) pulse(core(m), sound, 0.5 * tone.volume, tone.hertz);
  else mode(core(m), sound, 'down');
}

function step(m: Runner, line: Line): void {
  const s = player(m);
  const p = s.lines.get(line);
  if (!p) return;
  const end = p.began + p.tone.us;
  if (m.time >= end) {
    let tone: Tone | undefined;
    try {
      tone = p.next(m);
    } catch (e) {
      s.errors.set(line, e);
    }
    if (!tone) {
      s.lines.delete(line);
      return follow(m);
    }
    p.tone = tone;
    p.began = Math.max(end, m.time - 1000);
  }
  follow(m);
  const over = p.began + p.tone.us;
  if (over < Infinity || p.tone.moves) p.alarm = m.at(p.tone.moves ? Math.min(over, m.time + FOLLOWS) : over, () => step(m, line));
}

/** Plays from now on, instead of what was there. */
export function start(m: Runner, line: Line, next: Source, pin: Value): void {
  stop(m, line);
  routeSound(m, pin, line);
  const s = player(m);
  const speaker = m.world.bus.at(SPEAKER).map((c) => c.device).find((d) => d instanceof PinSpeaker);
  speaker?.play(() => {
    const all = s.on ? [...s.lines.values()] : [];
    const tone = all.length ? nowOf(all.at(-1)!, m.time) : undefined;
    const volume = tone ? (tone.volume * s.volume) / 255 : 0;
    return volume > 0 ? { hertz: tone!.hertz, volume } : undefined;
  });
  pinsOf(m).playing = () => s.lines.size > 0;
  s.lines.set(line, { next, tone: { us: 0, at: () => undefined }, began: m.time, alarm: undefined });
  step(m, line);
}
export function stop(m: Runner, line: Line): void {
  const s = player(m);
  m.cancel(s.lines.get(line)?.alarm);
  s.errors.delete(line);
  if (s.lines.delete(line)) follow(m);
}
export const plays = (m: Runner, line: Line): boolean => player(m).lines.has(line);

/** Waits until it is over. Something that goes wrong in the meantime ends it. */
export function* finished(m: Runner, line: Line, waits: boolean): Steps {
  const s = player(m);
  const mine = s.lines.get(line);
  if (waits && mine) {
    let over = false;
    try {
      yield* wait(Infinity, () => (s.lines.get(line) === mine ? undefined : true));
      over = true;
    } finally {
      if (!over && s.lines.get(line) === mine) stop(m, line);
    }
  }
  const error = s.errors.get(line);
  s.errors.delete(line);
  if (error) throw error;
  return null;
}

export const setVolume = (m: Runner, n: number): void => {
  player(m).volume = Math.max(0, Math.min(255, n));
};
export const setSpeaker = (m: Runner, on: boolean): void => {
  player(m).on = on;
};
/** Everything is silent, as after the board has gone to sleep. */
export function silence(m: Runner): void {
  for (const line of ['music', 'audio'] as const) stop(m, line);
}
export const speaks = (m: Runner): boolean => player(m).on;
