import type { Point } from '@coff/catalog';
import { shove, type Loose } from './cubes.ts';
import { AXLES, PLATES, TRACK, WHEEL, type Fit } from './fit.ts';
import { DRAG, WOOD } from './heap.ts';
import { harder } from './noise.ts';
import { restOf } from './own-fit.ts';
import type { Place } from './places.ts';
import { clamp, Robot, type Motors, type Pose, type Reading } from './robot.ts';
import { overlap, radians } from './shapes.ts';
import { GRAVITY, loaded, NEWTONS, standing, Tilt, type Weight } from './weight.ts';

const PLATE = PLATES.wheels;
/** For walls the robot is made of two circles of this radius with these middles, so that it does not get caught. */
const ROUND = 78;
const FRONT = PLATE.front + 12;
/** What it pushes meets its flat front between two small round corners. */
const CORNER = 14;
const STEP = 4e-3;
/** Tracks have to scrape sideways over the floor when they turn. The robot then turns as if they were this much further apart. */
export const SCRUB = 1.5;
/** What it weighs when nobody worked it out: with its motors, batteries and board. */
const USUAL: Weight = { grams: 600, ahead: -14, left: 0, high: 45 };
/** Shares of its weight: what it takes to roll, to turn wheels on the spot at a wall, and to pull tracks sideways. */
const ROLLS = 0.05;
const GRIPS = 0.7;
const SCRAPES = 0.5;
/** Newtons that it takes to push a cube of wood over the floor. */
const drag = ({ cube: { size } }: Loose): number => size ** 3 * WOOD * NEWTONS * DRAG.box;
/** From the middle to where wheels or tracks touch the floor. */
const REACH = { wheels: 58, tracks: 75 } as const;
/** What walls and other things meet of it, and where it stands on the floor. */
export interface Hull {
  front: number;
  back: number;
  /** Half of its width, and the middles of the circles that it is made of for walls. */
  round: number;
  middles: readonly number[];
  along: number;
  across: number;
  feet: readonly Point[];
}

export function hullOf(fit: Fit): Hull {
  if (!fit.own) {
    const along = REACH[fit.body === 'tracks' ? 'tracks' : 'wheels'];
    return { front: FRONT, back: PLATE.back, round: ROUND, middles: [FRONT - ROUND, PLATE.back + ROUND], along, across: TRACK / 2, feet: standing(fit.body, fit.wheels.length, along, TRACK / 2 + 10) };
  }
  const { front, back, left, right, feet } = restOf(fit.own.robot);
  const round = Math.max(8, Math.min((left - right) / 2, (front - back) / 2));
  const many = Math.max(1, Math.ceil((front - back - 2 * round) / round) + 1);
  const middles = Array.from({ length: many }, (_, i) => (many === 1 ? (front + back) / 2 : back + round + ((front - back - 2 * round) * i) / (many - 1)));
  return { front, back, round, middles, along: Math.max(5, (feet.front - feet.back) / 2), across: Math.max(5, (feet.left - feet.right) / 2), feet: [[feet.front, feet.left], [feet.back, feet.left], [feet.back, feet.right], [feet.front, feet.right]] };
}
/** The front wheels of a car turn so far to each side. */
export const STEERS = 35;
/** Its brush or its knife is this wide on each side of its middle. */
const BRUSH = 72;
/** The pen touches the floor from this angle of its servo on. */
export const PEN = 100;
/** A fan puts out a candle this near and this straight ahead, when it blows for so long. Slower fans only make it flicker. */
const BLOW = { near: 420, half: 22, seconds: 0.5, least: 1500 } as const;
/** How far it falls from a table, how long it takes to tip over, and how it lies there. */
const DROP = 240;
const TIPS = 0.35;
const LIES = 105;

/**
 * A robot with wheels or tracks on a floor. They turn as fast as their motors and do not slide while they
 * roll; at a wall the robot stops and they slide. Its weight holds the motors back: a little on a flat floor, more
 * uphill and where tracks scrape sideways, and most of all at a wall.
 */
export class Rover extends Robot {
  /** Turns of each wheel so far, for the drawing. */
  readonly rolled = new Map<string, number>();
  /** Degrees to the left of the front wheels of a car. */
  steered = 0;
  /** The pen is on the floor. */
  writes = false;
  /** Turns a minute of the fan that blows ahead. */
  wind = 0;
  /** Since when it falls off the table and over which side, seen from the robot. */
  falls: { since: number; way: Point } | undefined;
  /** Seconds that a fan has blown at each candle. */
  private readonly blown = new Map<number, number>();
  /** With the load that the person put on it. */
  readonly weight: Weight;
  private readonly hull = hullOf(this.fit);
  /** How it stands on its wheels, or falls over. */
  readonly tilt = new Tilt();
  /** Newtons that the things in front of it push back, and whether its wheels turn without moving it. */
  pushes = 0;
  slips = false;
  /** Share of its weight that holds its wheels here, and that each of them needs to roll. */
  private grip: number = GRIPS;
  private soft: readonly number[] = [];
  /** Millimetres a second ahead a moment ago. */
  private was = 0;

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place);
    this.weight = loaded(fit.weight ?? USUAL, place.motion?.load, fit.own ? restOf(fit.own.robot).top : PLATES[fit.body].up);
    this.goOn(earlier);
    if (earlier instanceof Rover) {
      if (earlier.weight.grams === this.weight.grams && earlier.weight.high === this.weight.high && earlier.pose.x === this.pose.x) this.tilt = earlier.tilt;
      for (const [uid, turns] of earlier.rolled) this.rolled.set(uid, turns);
      this.falls = earlier.pose.x === this.pose.x && earlier.pose.y === this.pose.y ? earlier.falls : undefined;
    }
    this.lean();
  }

  protected move(seconds: number, motors: Motors): void {
    const { fit, pose } = this;
    const rolled = this.roll(this.turns(seconds, motors), seconds, motors);
    if (this.falls) return this.drop(seconds);
    if (this.tilt.lies) {
      // It lies on its side and its wheels turn in the air.
      for (const { uid } of fit.wheels) this.loads.set(uid, 0);
      this.was = this.pushes = 0;
      return;
    }
    const steps = Math.max(1, Math.ceil(seconds / STEP));
    const dt = seconds / steps;
    this.tread();
    // With other grounds on the floor it may slide. Where things lie loose, the heap works that out.
    const slid = this.soil && !this.heap ? this.soil.slide(pose.a, rolled, this.grip, this.up, this.hull.across, seconds) : undefined;
    const { ahead: fast, left, spin } = slid ?? rolled;
    // Uphill it is as quick along the slope, which is less seen from above.
    const steep = !slid && this.up[0] * Math.sign(fast) > this.grip * this.up[2];
    const ahead = steep ? 0 : fast * Math.sqrt(1 - this.up[0] ** 2);
    const from = { x: pose.x, y: pose.y };
    this.slips = steep || (slid?.behind ?? 0) > 3;
    if (this.heap) this.press(ahead, left, spin, seconds);
    for (let i = 0; !this.heap && i < steps && (ahead || left || spin); i++) {
      const half = pose.a + (spin * dt) / 2;
      const [cos, sin] = [Math.cos(half), Math.sin(half)];
      pose.x += (cos * ahead - sin * left) * dt;
      pose.y += (sin * ahead + cos * left) * dt;
      pose.a += spin * dt;
      this.collide();
      this.shove({ ...pose, x: pose.x - (cos * ahead - sin * left) * dt, y: pose.y - (sin * ahead + cos * left) * dt });
    }
    const went = seconds > 0 ? ((pose.x - from.x) * Math.cos(pose.a) + (pose.y - from.y) * Math.sin(pose.a)) / seconds : 0;
    if (slid && seconds > 0) this.soil!.went((pose.x - from.x) / seconds, (pose.y - from.y) / seconds, spin);
    this.lean();
    this.topple(seconds, went, spin);
    this.strain(rolled.ahead, rolled.left, rolled.spin, Math.hypot(pose.x - from.x, pose.y - from.y) / Math.max(1e-6, Math.hypot(ahead, left) * seconds));
    this.cover?.clear(pose.x, pose.y, BRUSH);
    if (fit.fans) this.blow(seconds, motors);
    if (this.beyond(pose.x, pose.y)) this.tip(pose);
  }

  /** What holds its motors back. `went`: the share of its way that it really made, less than all of it at a wall. */
  private strain(ahead: number, left: number, spin: number, went: number): void {
    const { fit } = this;
    const [straight, round] = [Math.hypot(ahead, left), Math.abs(spin * TRACK) / 2];
    const slope = Math.max(0, this.up[0] * Math.sign(ahead)) * (straight > 1 ? 1 : 0);
    // Wheels that stand behind each other are pulled over the floor sideways while the robot turns.
    const long = fit.body === 'tracks' ? 2 * REACH.tracks : fit.body === 'wheels' && fit.wheels.length > 2 ? 2 * REACH.wheels : 0;
    const scrapes = straight + round > 1 ? ((SCRAPES * long) / (4 * TRACK)) * (round / (straight + round)) : 0;
    const slides = straight > 1 && this.bumped >= this.time ? this.grip * (1 - clamp(went, 0, 1)) : 0;
    const newtons = this.weight.grams * NEWTONS;
    const rolls = this.soft.reduce((sum, r) => sum + r, 0) / (this.soft.length || 1) || ROLLS;
    // Wheels that spin on ice have no more to do than to overcome its little hold.
    const need = rolls + slope + Math.max(slides, this.slips ? this.grip : 0);
    const each = (newtons * (this.soil && this.slips ? Math.min(need, rolls + this.grip) : need) + (this.slips ? 0 : this.pushes)) / fit.wheels.length + (newtons * scrapes * 2) / fit.wheels.length;
    const { unlike } = this.place.motion ?? {};
    fit.wheels.forEach((wheel, i) => {
      // The wheel in the sand has more to do than the one beside it, so the robot turns towards it.
      this.weigh(wheel, each + (newtons * ((this.soft[i] ?? rolls) - rolls)) / fit.wheels.length, wheel.across ?? WHEEL.across);
      if (unlike && wheel.torque) this.loads.set(wheel.uid, Math.min(100, this.loads.get(wheel.uid)! + Math.round(harder(fit.wheels, unlike, i))));
    });
  }

  /** What its wheels stand on. */
  private tread(): void {
    if (!this.soil) return;
    const { x, y, a } = this.pose;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    const under = this.fit.wheels.map((w) => {
      const side = w.side === 'left' ? this.hull.across : -this.hull.across;
      return this.soil!.at(x + w.x * cos - side * sin, y + w.x * sin + side * cos);
    });
    this.soft = under.map((g) => g?.rolls ?? ROLLS);
    this.grip = under.reduce((sum, g) => sum + (g?.grip ?? GRIPS), 0) / (under.length || 1) || GRIPS;
  }

  /** Things that lie loose on the floor push back, and the wheels hold only so well. */
  private press(ahead: number, left: number, spin: number, seconds: number): void {
    const { front, back, round, along } = this.hull;
    const middle = (front + back) / 2;
    const corner = Math.min(CORNER, round / 2);
    const next = this.heap!.run(seconds, this.blocks, this.cubes, this.place.size, !!this.place.open, this.steep, { ...this.pose, middle, half: [(front - back) / 2 - corner, round - corner], round: corner, grams: this.weight.grams, grips: this.grip * this.up[2], reach: along, ahead, left, spin });
    Object.assign(this.pose, next);
    this.collide();
    this.pushes = Math.max(0, this.heap!.pushes * Math.sign(ahead));
    this.slips ||= this.heap!.slips;
  }

  protected override stir(seconds: number): void {
    // One that fell takes no more part.
    if (this.falls || this.tilt.lies) this.heap?.run(seconds, this.blocks, this.cubes, this.place.size, !!this.place.open, this.steep);
  }

  /** A curve, a start, a slope or a wall can throw it over when its weight sits high. */
  private topple(seconds: number, went: number, spin: number): void {
    if (!(seconds > 0) || this.falls) return;
    const { up } = this;
    const grip = this.bumped >= this.time ? 3 : GRIPS;
    const pushes = clamp((went - this.was) / seconds / GRAVITY, -grip, grip);
    this.was = went;
    this.tilt.step(seconds, this.weight, this.hull.feet, [-up[0] / up[2] - pushes, -up[1] / up[2] - clamp((went * spin) / GRAVITY, -GRIPS, GRIPS)]);
    if (!this.tilt.angle) return;
    const { ahead, left, up: high, lift } = this.tilt.shown;
    const all = [up[0] * high + ahead, up[1] * high + left, up[2] * high] as const;
    const long = Math.hypot(...all);
    this.up = [all[0] / long, all[1] / long, all[2] / long];
    this.z += lift;
  }

  /** One that lies on its side sees nothing of the floor. */
  protected override notice(eye: Fit['eyes'][number], bearing: (uid: string) => number): Reading | undefined {
    if (!this.tilt.lies || (eye.kind !== 'floor' && eye.kind !== 'colour')) return super.notice(eye, bearing);
    return this.sense(eye, eye.kind === 'floor' ? { white: 0 } : { red: 0, green: 0, blue: 0, lux: 0 }, 1);
  }

  /** How many turns a second each wheel makes. */
  private turns(seconds: number, { perMinute }: Motors): number[] {
    const { fit } = this;
    const { unlike } = this.place.motion ?? {};
    return fit.wheels.map(({ uid, flipped, torque, exact }, i) => {
      // Motors that the circuit does not slow down lose the strength that their gears eat up as speed.
      const less = unlike && !torque && !exact ? 1 - harder(fit.wheels, unlike, i) / 100 : 1;
      const turns = ((flipped ? -1 : 1) * perMinute(uid) * less) / 60;
      this.rolled.set(uid, (this.rolled.get(uid) ?? 0) + turns * seconds);
      return turns;
    });
  }

  /** What its wheels make of the turns of their motors: millimetres a second ahead and to the left, radians a second. */
  protected roll(turns: readonly number[], _seconds: number, { degrees }: Motors): { ahead: number; left: number; spin: number } {
    const { fit } = this;
    if (fit.pen) this.writes = degrees(fit.pen) >= PEN;
    const speeds = turns.map((t) => t * Math.PI * WHEEL.across);
    const sum = (sign: (w: Fit['wheels'][number]) => number) => fit.wheels.reduce((all, w, i) => all + sign(w) * speeds[i]!, 0) / fit.wheels.length;
    const out = (w: { side: string }) => (w.side === 'right' ? 1 : -1);
    if (fit.body === 'car') {
      const { uid, flipped } = fit.joints[0]!;
      this.steered = clamp((flipped ? -1 : 1) * (degrees(uid) - 90), -STEERS, STEERS);
      const spin = (speeds[0]! * Math.tan(radians(this.steered))) / AXLES;
      // It turns around a point beside its back axle, so its middle also moves to the side.
      return { ahead: speeds[0]!, left: (spin * AXLES) / 2, spin };
    }
    // The rollers of these wheels stand at 45 degrees: opposite corners against the others push it to the side.
    if (fit.body === 'mecanum') return { ahead: sum(() => 1), left: sum((w) => out(w) * Math.sign(w.x)), spin: sum(out) / (REACH.wheels + TRACK / 2) };
    return { ahead: sum(() => 1), left: 0, spin: (2 * sum(out)) / (TRACK * (fit.body === 'tracks' ? SCRUB : 1)) };
  }

  protected override nib(): Point | undefined {
    return (this.fit.pen && !this.writes) || this.falls ? undefined : [this.pose.x, this.pose.y];
  }

  /** A candle goes out when a fan blows at it for a moment. */
  private blow(seconds: number, { perMinute }: Motors): void {
    this.wind = Math.max(...this.fit.fans!.map((uid) => Math.abs(perMinute(uid))));
    const { x, y, a } = this.pose;
    this.place.lamps.forEach(({ at, flame }, i) => {
      if (!flame || this.dark.has(i)) return;
      const [dx, dy] = [at[0] - x - Math.cos(a) * PLATE.front, at[1] - y - Math.sin(a) * PLATE.front];
      const away = Math.hypot(dx, dy);
      const reached = this.wind >= BLOW.least && away < BLOW.near && (dx * Math.cos(a) + dy * Math.sin(a)) / away > Math.cos(radians(BLOW.half));
      const blown = reached ? (this.blown.get(i) ?? 0) + seconds : 0;
      this.blown.set(i, blown);
      if (blown > BLOW.seconds) this.dark.add(i);
    });
  }

  /** Its middle is past the edge of the table. */
  private tip({ x, y, a }: Pose): void {
    const [w, h] = this.place.size;
    const [ox, oy] = [x < 0 ? -1 : x > w ? 1 : 0, y < 0 ? -1 : y > h ? 1 : 0];
    this.falls = { since: this.time, way: [ox * Math.cos(a) + oy * Math.sin(a), oy * Math.cos(a) - ox * Math.sin(a)] };
  }

  private drop(seconds: number): void {
    const { since, way } = this.falls!;
    const { pose } = this;
    const passed = this.time + seconds - since;
    const lean = radians(LIES * Math.min(1, passed / TIPS));
    this.up = [-way[0] * Math.sin(lean), -way[1] * Math.sin(lean), Math.cos(lean)];
    this.z = -Math.min(DROP, (9810 * passed ** 2) / 2);
    if (passed > TIPS) return;
    const [cos, sin, off] = [Math.cos(pose.a), Math.sin(pose.a), 420 * seconds];
    pose.x += (way[0] * cos - way[1] * sin) * off;
    pose.y += (way[0] * sin + way[1] * cos) * off;
  }

  override put(x: number, y: number, a?: number): void {
    this.falls = undefined;
    this.stand();
    super.put(x, y, a);
    this.lean();
  }

  /** A hand puts it back on its wheels. */
  private stand(): void {
    this.tilt.clear();
    this.heap?.forget();
    this.was = this.pushes = 0;
    this.slips = false;
  }

  override reset(): void {
    this.falls = undefined;
    this.stand();
    super.reset();
    this.lean();
  }

  /** On a slope it stands as its four corners do. */
  private lean(): void {
    if (this.falls) return;
    if (!this.place.hills?.length && !this.place.ramps?.length) {
      this.up = [0, 0, 1];
      this.z = 0;
      return;
    }
    const { x, y, a } = this.pose;
    const [cos, sin, along, across] = [Math.cos(a), Math.sin(a), this.hull.along, this.hull.across];
    const at = (u: number, v: number) => this.ground(x + u * cos - v * sin, y + u * sin + v * cos);
    const [fl, fr, bl, br] = [at(along, across), at(along, -across), at(-along, across), at(-along, -across)];
    const [ahead, left] = [(fl + fr - bl - br) / (4 * along), (fl + bl - fr - br) / (4 * across)];
    const long = Math.hypot(ahead, left, 1);
    this.up = [ahead / long, left / long, 1 / long];
    this.z = (fl + fr + bl + br) / 4;
  }

  /** One that only touches with a corner is turned by the wall. */
  protected collide(): void {
    const { pose } = this;
    const { middles, round } = this.hull;
    for (let turn = 0; turn < 3; turn++) {
      let touched = false;
      for (const m of middles)
        for (const b of this.blocks) {
          const [ox, oy] = [Math.cos(pose.a) * m, Math.sin(pose.a) * m];
          const hit = overlap(b, pose.x + ox, pose.y + oy, round);
          if (!hit) continue;
          touched = true;
          const lever = ox * hit.ny - oy * hit.nx;
          const share = 1 / (1 + (lever / round) ** 2);
          pose.x += hit.nx * hit.deep * share;
          pose.y += hit.ny * hit.deep * share;
          pose.a += (lever / round ** 2) * hit.deep * share;
        }
      if (!touched) return;
      this.bumped = this.time;
    }
  }

  /** Pushes the cubes out of its way. All that it pushes at once holds it back, and more than its wheels can hold stops it. */
  private shove(before: Pose): void {
    this.pushes = 0;
    if (!this.cubes.length) return;
    const were = this.cubes.map(({ x, y, a }) => ({ x, y, a }));
    const { x, y, a } = this.pose;
    const { front, back, round } = this.hull;
    const [cos, sin, middle] = [Math.cos(a), Math.sin(a), (front + back) / 2];
    const corner = Math.min(CORNER, round / 2);
    const body = { x: x + cos * middle, y: y + sin * middle, w: (front - back) / 2 - corner, d: round - corner, cos, sin };
    for (const cube of this.cubes) shove(cube, body, corner);
    this.pushes = this.cubes.reduce((sum, c, i) => sum + (c.x !== were[i]!.x || c.y !== were[i]!.y ? drag(c) : 0), 0);
    if (this.pushes <= GRIPS * this.weight.grams * NEWTONS) return;
    this.cubes.forEach((c, i) => Object.assign(c, were[i]));
    Object.assign(this.pose, { x: before.x, y: before.y });
    this.slips = true;
  }
}
