import type { Look } from '@coff/canvas';

/** A shape in a world that a person has written. Millimetres and degrees; x to the right, y away from the viewer, z up to its lowest point. */
export interface Toy {
  id: number;
  kind: 'box' | 'ball' | 'can' | 'label';
  x: number;
  y: number;
  z: number;
  /** To the left, seen from above. */
  turned: number;
  /** By so much its right end goes up. */
  tilted: number;
  /** As #rrggbb. */
  color: string;
  /** 0 to 1: how much it shines by itself. */
  glow: number;
  seen: boolean;
  /** Along x, along y and up. For a ball and a can the first two are alike, for words only the last one counts. */
  size: readonly [number, number, number];
  text: string;
}

export interface ToyFloor {
  width: number;
  depth: number;
  color: string;
}

export interface ToyEvents {
  /** A click on a shape, or beside all of them. */
  pick(id: number | null): void;
}

/** Draws such a world, whether a graphics card helps or not. */
export interface Toys {
  show(floor: ToyFloor, toys: ReadonlyMap<number, Toy>): void;
  setLook(look: Look): void;
  setSaving(saving: 0 | 1 | 2): void;
  zoomBy(factor: number): void;
  fit(): void;
  renderNow(): void;
  readonly canvas: HTMLCanvasElement;
  destroy(): void;
}
