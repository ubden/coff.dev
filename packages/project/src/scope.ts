import type { End } from './project.ts';

/** How the oscilloscope and the logic analyzer are set. That is kept with the project. */

/** As many red leads as there are. */
export const CHANNELS = 4;
/** Boxes of the screen from the bottom to the top when the volts for each of them are set by hand, and from left to right. */
export const BOXES = 8;
export const BOXES_WIDE = 10;

/** Volts for each box, in the steps of 1, 2 and 5 that every oscilloscope has: from 1 mV to 50 V. */
export const VOLT_STEPS: readonly number[] = [-3, -2, -1, 0, 1].flatMap((e) => [1, 2, 5].map((n) => Number(`${n}e${e}`)));

export interface ScopeChannel {
  /** Volts for each box. Without it the screen chooses. */
  div?: number;
  /** Boxes that it is moved up, or down below zero. */
  shift?: number;
  /** A capacitor in front of the input keeps the steady part away. */
  ac?: true;
  /** Upside down. */
  turned?: true;
}

/** A line that is worked out from two channels, by their places. */
export interface ScopeMath extends Pick<ScopeChannel, 'div' | 'shift'> {
  does: 'less' | 'times';
  of: readonly [number, number];
}

export const EDGES = ['up', 'down', 'both'] as const;
export const MODES = ['auto', 'normal', 'single'] as const;

/** What a screen waits for before it shows a new picture. */
export interface Rule {
  level: number;
  edge: (typeof EDGES)[number];
  /** It waits for the end of a pulse that was shorter or longer than this. `edge`: a pulse upwards, downwards or both. */
  pulse?: { way: 'shorter' | 'longer'; seconds: number };
  /** Seconds after a picture in which nothing counts. */
  hold?: number;
}

export interface ScopeTrigger extends Rule {
  /** The red lead it looks at. */
  place: number;
  /** `auto`: goes on by itself when nothing comes. `normal`: the last picture stands until the next one. `single`: the time stops with the first one. */
  mode: (typeof MODES)[number];
}

/** The oscilloscope of a project. What is missing is as usual. */
export interface Scope {
  /** Where the red leads sit, and the black one. */
  leads?: readonly (End | null)[];
  black?: End;
  /** Seconds from left to right. */
  span?: number;
  channels?: readonly (ScopeChannel | null)[];
  math?: ScopeMath;
  trigger?: ScopeTrigger;
  /** Two lines in time, as shares of the screen, and two in height, in boxes from the middle. */
  cursors?: { times?: readonly [number, number]; volts?: readonly [number, number]; /** The channel whose volts count: its place, or the worked out line. */ of?: number | 'math' };
  /** Seconds that old pictures still shine. 0: for ever. */
  glow?: number;
  /** The table with measured values is open. */
  table?: true;
  /** The logic analyzer: its pins from top to bottom, and seconds from left to right. */
  logic?: { pins: readonly End[]; span?: number };
}

/** More pins than fit on the screen of a logic analyzer are of no use. */
export const LOGIC_PINS = 16;

/** Reads what somebody else may have written. Throws when it is something else. */
export function readScope(data: unknown): Scope {
  const fail = (): never => {
    throw new Error('structure');
  };
  const record = (v: unknown): Record<string, unknown> => (typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : fail());
  const number = (v: unknown, least: number, most: number): number => (typeof v === 'number' && v >= least && v <= most ? v : fail());
  const list = (v: unknown, most: number): unknown[] => (Array.isArray(v) && v.length <= most ? v : fail());
  const one = <T extends string>(v: unknown, of: readonly T[]): T => of.find((o) => o === v) ?? fail();
  const end = (v: unknown): End => {
    const [uid, pin, ...more] = list(v, 2);
    return typeof uid === 'string' && typeof pin === 'string' && !more.length && uid.length <= 200 && pin.length <= 200 ? [uid, pin] : fail();
  };
  const pair = (v: unknown, least: number, most: number): [number, number] => {
    const l = list(v, 2);
    return [number(l[0], least, most), number(l[1], least, most)];
  };
  const place = (v: unknown): number => (Number.isInteger(v) ? number(v, 0, CHANNELS - 1) : fail());
  const size = (c: Record<string, unknown>): Pick<ScopeChannel, 'div' | 'shift'> => ({
    ...(c.div !== undefined && { div: number(c.div, VOLT_STEPS[0]!, VOLT_STEPS.at(-1)!) }),
    ...(c.shift !== undefined && { shift: number(c.shift, -BOXES, BOXES) }),
  });

  const { leads, black, span, channels, math, trigger, cursors, glow, table, logic } = record(data);
  const scope: Scope = {};
  if (leads !== undefined) scope.leads = list(leads, CHANNELS).map((l) => (l === null ? null : end(l)));
  if (black !== undefined) scope.black = end(black);
  if (span !== undefined) scope.span = number(span, 1e-7, 1000);
  if (channels !== undefined)
    scope.channels = list(channels, CHANNELS).map((v) => {
      if (v === null) return null;
      const c = record(v);
      return { ...size(c), ...(c.ac === true && { ac: true as const }), ...(c.turned === true && { turned: true as const }) };
    });
  if (math !== undefined) {
    const m = record(math);
    const [a, b] = list(m.of, 2);
    scope.math = { does: one(m.does, ['less', 'times']), of: [place(a), place(b)], ...size(m) };
  }
  if (trigger !== undefined) {
    const t = record(trigger);
    const pulse = t.pulse === undefined ? undefined : record(t.pulse);
    scope.trigger = {
      place: place(t.place),
      level: number(t.level, -1000, 1000),
      edge: one(t.edge, EDGES),
      mode: one(t.mode, MODES),
      ...(t.hold !== undefined && { hold: number(t.hold, 0, 1000) }),
      ...(pulse && { pulse: { way: one(pulse.way, ['shorter', 'longer']), seconds: number(pulse.seconds, 1e-9, 1000) } }),
    };
  }
  if (cursors !== undefined) {
    const c = record(cursors);
    scope.cursors = {
      ...(c.times !== undefined && { times: pair(c.times, 0, 1) }),
      ...(c.volts !== undefined && { volts: pair(c.volts, -BOXES, BOXES) }),
      ...(c.of !== undefined && { of: c.of === 'math' ? c.of : place(c.of) }),
    };
  }
  if (glow !== undefined) scope.glow = number(glow, 0, 60);
  if (table === true) scope.table = true;
  if (logic !== undefined) {
    const l = record(logic);
    scope.logic = { pins: list(l.pins, LOGIC_PINS).map(end), ...(l.span !== undefined && { span: number(l.span, 1e-7, 1000) }) };
  }
  return scope;
}

/** The next larger or smaller step of a list, from a value that need not be in it. */
export function stepFrom(steps: readonly number[], now: number, by: 1 | -1): number {
  const next = by > 0 ? steps.find((s) => s > now * 1.001) : steps.findLast((s) => s < now * 0.999);
  return next ?? (by > 0 ? steps.at(-1)! : steps[0]!);
}

/** The smallest step with which everything from `low` to `high` fits on the screen around its middle, with a little room. */
export const divFor = (low: number, high: number): number => VOLT_STEPS.find((d) => Math.max(Math.abs(low), Math.abs(high), 1e-4) <= d * (BOXES / 2) * 0.95) ?? VOLT_STEPS.at(-1)!;
