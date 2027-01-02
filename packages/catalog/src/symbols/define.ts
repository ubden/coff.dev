import type { Pen, Solid } from '../pen.ts';
import type { LightSignal } from './board.ts';

export interface Light {
  at: [number, number];
  /** Radius of the glowing area in millimetres. */
  r: number;
  /** A bar of light that goes from `at` to here, `r` to both sides. */
  to?: [number, number];
  /** A square with `r` to every side. */
  square?: true;
  color: string;
  signal: LightSignal | undefined;
}

/** Area on which a program draws, for example an OLED. */
export interface Screen {
  at: [number, number];
  size: [number, number];
  pixels: [number, number];
  /** Only the dots inside the circle exist. */
  round?: true;
  /** Colors of the dots from the top, each with its number of rows, where the chip only switches them on and off. */
  colors?: [color: string, rows: number][];
}

/** A piece that turns while the power is on: the arm of a servo, the shaft of a motor. */
export interface Turning {
  /** The axis it turns around. */
  at: [number, number];
  /** Degrees clockwise at which it stands while nothing moves it. */
  start: number;
  /** Farthest distance from the axis. */
  reach: number;
  /** Drawing and bodies around the axis, at 0 degrees. */
  draw(pen: Pen): void;
  solids: Solid[];
  /** It moves by this many millimetres when a contact changes over, as the lever of a switch does, or when a coil pulls: that is contact 0 of a solenoid. */
  slides?: { by: [number, number]; /** A place in the list of contacts, or the pin of a board. */ contact: number | string };
  /** It leans this many millimetres to every side, as a stick does. */
  leans?: number;
}

export interface SymbolDef<P> {
  /** Width and height around the middle; used for clicks and highlights. */
  size(p: P): [number, number];
  draw(pen: Pen, p: P): unknown;
  /** 3D body. z = 0 is the surface the part stands on. */
  solids?(p: P): Solid[];
  lights?(p: P): Light[];
  screen?(p: P): Screen;
  /** `draw` and `solids` leave this piece out. */
  turns?(p: P): Turning;
  /** Middle and size of each key, in the order of the contacts. */
  keys?(p: P): { at: [number, number]; size: [number, number]; label: string }[];
}

export const define = <P>(def: SymbolDef<P>): SymbolDef<P> => def;
