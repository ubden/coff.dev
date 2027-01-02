import type { Item, Point } from '@coff/catalog';
import type { Items, Motion, Project } from '@coff/project';
import { loadRobot } from './deck.ts';
import { PLATES, type Body, type Fit } from './fit.ts';
import { clamp } from './robot.ts';

/** Millimetres a second squared. */
export const GRAVITY = 9810;
/** Newtons for each gram. */
export const NEWTONS = GRAVITY / 1e6;

/** What a robot weighs, and where the middle of that weight is: ahead of and to the left of its own middle, and above the floor. */
export interface Weight {
  grams: number;
  ahead: number;
  left: number;
  high: number;
}

/** Grams of the parts that decide the weight: with the batteries in them, as their makers and scales say. */
const KNOWN: Record<string, number> = {
  'generic/battery-9v': 45,
  'generic/battery-aa-4': 4 * 23 + 15,
  'generic/battery-holder-18650': 47 + 10,
  'generic/battery-holder-18650-2s': 2 * 47 + 18,
  // A slim power bank with 5000 mAh.
  'feed/bank': 120,
};
/** Grams for a square millimetre of a circuit board with its parts, and of a breadboard. */
const BOARD = 0.0055;
const BREADBOARD = 0.009;
/** A gear motor with its wheel and its tyre, and a small servo. */
const MOTOR = { small: 65, step: 110 } as const;
const SERVO = 12;
/** A sheet of acrylic glass, 3 mm thick, for a square millimetre. */
const SHEET = 0.0036;
/** The ball that is the third point of a robot on two wheels. */
const CASTOR = 20;
/** No kit of this size is lighter when it stands on its wheels: screws, spacers, cables and a second plate make up the rest. */
const LEAST = 600;

/** About what a part weighs. */
export function gramsOf(item: Item): number {
  const known = KNOWN[item.id];
  if (known !== undefined) return known;
  if (item.works?.as === 'servo') return item.size[0] > 36 ? 55 : SERVO;
  return Math.max(1, item.size[0] * item.size[1] * (item.category === 'breadboard' ? BREADBOARD : BOARD));
}

/** Adds up everything that is on a robot with wheels. */
export function weigh(project: Project, items: Items, fit: Fit): Weight {
  const plate = PLATES[fit.body];
  const area = (plate.front - plate.back) * plate.wide;
  const pieces: [grams: number, ahead: number, left: number, high: number][] = [];
  for (const { uid, x, side } of fit.wheels) {
    const item = items.get(project.items.find((p) => p.uid === uid)?.item ?? '');
    pieces.push([item?.works?.as === 'stepper' ? MOTOR.step : MOTOR.small, x, side === 'left' ? 50 : -50, 32]);
  }
  if (fit.body === 'wheels' && fit.wheels.length === 2) pieces.push([CASTOR, plate.back + 26, 0, 15]);
  loadRobot(project, items, fit).forEach((row, i) => {
    const up = plate.up + i * 32;
    pieces.push([area * SHEET, (plate.front + plate.back) / 2, 0, up]);
    for (const { item, at } of row) pieces.push([gramsOf(item), at[0], at[1], up + 9]);
  });
  pieces.push([Math.max(0, LEAST - pieces.reduce((sum, p) => sum + p[0], 0)), (plate.front + plate.back) / 2, 0, plate.up]);
  const grams = pieces.reduce((sum, p) => sum + p[0], 0);
  const mean = (i: 1 | 2 | 3) => pieces.reduce((sum, p) => sum + p[0] * p[i], 0) / grams;
  // Whoever builds one on two wheels puts the batteries so that it rests on the ball behind them.
  return { grams, ahead: fit.wheels.length === 2 ? Math.min(mean(1), -14) : clamp(mean(1), -25, 25), left: clamp(mean(2), -12, 12), high: mean(3) };
}

/** The same with what the person put on top. */
export function loaded(weight: Weight, load: Motion['load'], up: number): Weight {
  if (!load?.grams) return weight;
  const grams = weight.grams + load.grams;
  const mix = (mine: number, its: number) => (mine * weight.grams + its * load.grams) / grams;
  return { grams, ahead: mix(weight.ahead, load.ahead ?? weight.ahead), left: mix(weight.left, 0), high: mix(weight.high, up + load.high) };
}

/** The corners of the surface that it stands on, to the left around. One on two wheels touches the floor with its nose before it falls on it. */
export function standing(body: Body, wheels: number, along: number, across: number): Point[] {
  if (body === 'wheels' && wheels === 2) return [[50, across], [0, across], [-69, 0], [0, -across], [50, -across]];
  return [[along, across], [-along, across], [-along, -across], [along, -across]];
}

/** Which side of a robot gets lighter: over which edge it tips, how far it has tipped, and how fast. */
export class Tilt {
  /** Radians. */
  angle = 0;
  private speed = 0;
  /** It lies on its side or on its back. */
  lies = false;
  /** The edge it tips over: its distance from the middle of the weight and the way out over it. */
  private edge: { far: number; out: Point; off: number } | undefined;
  /** How much of its weight could go to one side before it starts to tip, 0 to 1. */
  margin = 1;

  clear(): void {
    this.angle = this.speed = 0;
    this.lies = false;
    this.edge = undefined;
    this.margin = 1;
  }

  /**
   * Lets a moment go by. `push`: how strongly everything on it is pulled ahead and to the left, in parts of its weight.
   * That is the slope it stands on and the force of a curve, a start or a stop.
   */
  step(seconds: number, { ahead, left, high }: Weight, corners: readonly Point[], [px, py]: Point): void {
    if (this.lies) return;
    // Where the weight presses on the floor, seen from above.
    const [x, y] = [ahead + high * px, left + high * py];
    let least: { far: number; out: Point; off: number; now: number } | undefined;
    corners.forEach(([ax, ay], i) => {
      const [bx, by] = corners[(i + 1) % corners.length]!;
      const long = Math.sqrt((bx - ax) ** 2 + (by - ay) ** 2);
      // The corners go round to the left, so the way out is to the right of each side.
      const out: Point = [(by - ay) / long, (ax - bx) / long];
      const off = ax * out[0] + ay * out[1];
      const now = off - x * out[0] - y * out[1];
      if (!least || now < least.now) least = { far: off - ahead * out[0] - left * out[1], out, off, now };
    });
    const { far } = least!;
    this.margin = clamp(least!.now / Math.max(1, far), 0, 1);
    if (!this.angle && least!.now >= 0) return;
    if (!this.angle) this.edge = least;
    const edge = this.edge!;
    const pull = px * edge.out[0] + py * edge.out[1];
    // A pendulum that stands on its head: the force pulls it over, its weight pulls it back until its middle is above the edge.
    const [sin, cos] = [this.angle - this.angle ** 3 / 6, 1 - this.angle ** 2 / 2];
    const turns = pull * (high * cos + edge.far * sin) - (edge.far * cos - high * sin);
    this.speed += ((GRAVITY * turns) / (1.33 * (edge.far ** 2 + high ** 2))) * seconds;
    this.angle = Math.max(0, this.angle + this.speed * seconds);
    if (!this.angle) return void ((this.speed = 0), (this.edge = undefined));
    if (this.angle > 1.45) [this.lies, this.angle, this.speed] = [true, 1.5, 0];
  }

  /** Where the sky is, seen from the robot, when it stands on a flat floor, and how far its middle is lifted. */
  get shown(): { ahead: number; left: number; up: number; lift: number } {
    if (!this.edge || !this.angle) return { ahead: 0, left: 0, up: 1, lift: 0 };
    const [sin, cos] = [Math.sin(this.angle), Math.cos(this.angle)];
    const [x, y] = this.edge.out;
    return { ahead: -x * sin, left: -y * sin, up: cos, lift: Math.max(0, this.edge.off * sin) };
  }
}
