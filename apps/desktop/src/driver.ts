import type { Point } from '@coff/catalog';
import type { Bench, PinSource } from '@coff/project';
import type { Life, Pose, Reading } from '@coff/robot';

/** What moves a robot on its floor: the simulated circuit, or the pins of a real board. */
export interface Driver {
  readonly life: Life | undefined;
  readonly source: PinSource;
  /** What a sensor on the robot measures. Undefined for one that the person holds. */
  noticed(uid: string): Reading | undefined;
  /** How a motor stands, in degrees as its maker counts them, and how fast it runs. */
  stands(uid: string): ReturnType<Bench['turn']>;
  carry(to: Partial<Pose>): void;
  putCube(index: number, at: Point): void;
  putTarget(index: number, at: Point): void;
  putFree(index: number, at: Point): void;
  refill(): void;
  goHome(): void;
}
