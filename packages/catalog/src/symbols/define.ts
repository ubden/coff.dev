import type { Pen, Solid } from '../pen.ts';
import type { LightSignal } from './board.ts';

export interface Light {
  at: [number, number];
  /** Radius of the glowing area in millimetres. */
  r: number;
  color: string;
  signal: LightSignal | undefined;
}

/** Area on which a program draws, for example an OLED. */
export interface Screen {
  at: [number, number];
  size: [number, number];
  pixels: [number, number];
}

export interface SymbolDef<P> {
  /** Width and height around the middle; used for clicks and highlights. */
  size(p: P): [number, number];
  draw(pen: Pen, p: P): unknown;
  /** 3D body. z = 0 is the surface the part stands on. */
  solids?(p: P): Solid[];
  lights?(p: P): Light[];
  screen?(p: P): Screen;
}

export const define = <P>(def: SymbolDef<P>): SymbolDef<P> => def;
