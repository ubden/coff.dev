import type { Point } from '@coff/catalog';
import type { Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, Robot, type Motors } from './robot.ts';
import { PEN } from './rover.ts';

/** A machine that draws, in millimetres. */
export const PLOTTER = {
  paper: [200, 150],
  /** A belt with teeth 2 mm apart on a wheel with 20 of them: so far does a turn of a motor move the pen. */
  turn: 40,
  /** How far the carriages can go past the paper. */
  spare: 6,
} as const;

/** Two motors move a pen across a sheet of paper, one along x and one along y. A servo puts it down. */
export class Plotter extends Robot {
  /** Where the pen stands, from the lower left corner of the paper. */
  at: [number, number] = [0, 0];
  writes = false;
  /** A motor turns although its carriage stands at the end. */
  stuck = false;
  /** Millimetres of all lines. */
  ink = 0;
  protected override readonly grain: number = 0.4;

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.goOn(earlier);
    if (earlier instanceof Plotter) [this.at, this.writes, this.ink] = [earlier.at, earlier.writes, earlier.ink];
  }

  override reset(): void {
    // A new sheet of paper. The pen stays where it is, or the program would no longer know its place.
    super.reset();
    this.ink = 0;
    this.stuck = false;
  }

  protected move(seconds: number, { perMinute, degrees }: Motors): void {
    const { pen } = this.fit;
    this.writes = !pen || degrees(pen) >= PEN;
    const before = this.at;
    this.stuck = false;
    this.at = this.fit.wheels.slice(0, 2).map(({ uid, flipped }, i) => {
      const wanted = before[i]! + (((flipped ? -1 : 1) * perMinute(uid)) / 60) * PLOTTER.turn * seconds;
      const got = clamp(wanted, -PLOTTER.spare, PLOTTER.paper[i]! + PLOTTER.spare);
      if (Math.abs(wanted - got) > 1e-9) this.stuck = true;
      return got;
    }) as [number, number];
    if (this.writes) this.ink += Math.hypot(this.at[0] - before[0], this.at[1] - before[1]);
  }

  /** A place on the paper as a place on the table. */
  spot([x, y]: Point): Point {
    const { pose } = this;
    const [ahead, left] = [x - PLOTTER.paper[0] / 2, y - PLOTTER.paper[1] / 2];
    return [pose.x + ahead * Math.cos(pose.a) - left * Math.sin(pose.a), pose.y + ahead * Math.sin(pose.a) + left * Math.cos(pose.a)];
  }

  protected override nib(): Point | undefined {
    const [x, y] = this.at;
    const on = x >= 0 && y >= 0 && x <= PLOTTER.paper[0] && y <= PLOTTER.paper[1];
    return this.writes && on ? this.spot(this.at) : undefined;
  }

  protected collide(): void {
    const [w, h] = this.place.size;
    this.pose.x = clamp(this.pose.x, 130, w - 130);
    this.pose.y = clamp(this.pose.y, 110, h - 110);
  }
}
