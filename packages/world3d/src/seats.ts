import { itemTurning, type Item, type Point } from '@coff/catalog';
import type { Items, Placed, Project } from '@coff/project';
import { BELT, DRONE, loadRobot, PLATES, radians, TURRET, type Eye, type Fit } from '@coff/robot';
import * as THREE from 'three';
import { itemHeight } from './body.ts';
import type { Role } from './cast.ts';
import type { Spot } from './workshop.ts';

const SENSOR = 9;

/** Where the items of a circuit are on its robot. x looks ahead, y up and z to the right. */
export interface Seating {
  /** Height of the upper side of each plate, the lowest one first. */
  plates: number[];
  /** What lies on each of them, and what is plugged into the breadboards among it. */
  rows: Role[][];
  /** The breadboard that something is still plugged into. */
  on: Map<string, string>;
  /** Sensors that sit on the body, those on the head that turns, and those on what nods with it. */
  body: Role[];
  heads: Role[];
  tips: Role[];
  /** Where the head turns, if there is one. */
  head?: Spot;
}

/** Everything that a robot is built from. Whoever writes on its program does not build it anew with every letter. */
export function planOf({ items: all, wires, drive }: Project, items: Items, { body, build, own }: Fit): string {
  return JSON.stringify([body, build, own && numberOf(own.robot), drive?.seats, wires, all.map(({ uid, item, at, rot, props, feed }) => [uid, item, at, rot, props, feed, items.has(item)])]);
}

/** A robot of one's own is too long to compare letter by letter. Each one gets a number instead. */
const numbers = new WeakMap<object, number>();
let given = 0;
function numberOf(own: object): number {
  const number = numbers.get(own) ?? ++given;
  numbers.set(own, number);
  return number;
}

/** Puts every item of a circuit onto its robot, except for motors: those belong to the frame. */
export function seatAll(project: Project, items: Items, fit: Fit): Seating {
  if (fit.own) return { plates: [], rows: [], on: new Map(), body: [], heads: [], tips: [] };
  const placedOf = (uid: string): Placed => project.items.find((p) => p.uid === uid)!;
  const { up, aside = 0 } = PLATES[fit.body];
  const on = new Map<string, string>();
  const plates: number[] = [up];
  const loads = loadRobot(project, items, fit);
  let height: number = up;
  const rows = loads.map((row, i): Role[] => {
    if (i) plates.push(height);
    const beds = new Map(row.map((l) => [l.placed.uid, itemHeight(l.item, l.placed.props)]));
    let tallest = 0;
    const roles = row.map(({ placed, item, at, turned, on: bed }): Role => {
      const base = height + (bed ? (beds.get(bed) ?? 0) : 0);
      if (bed) on.set(placed.uid, bed);
      tallest = Math.max(tallest, base - height + itemHeight(item, placed.props));
      // The drawing lies with its top to the front.
      return { placed, item, matrix: standOn(item, [at[0], at[1] + aside], base, radians(turned) - Math.PI / 2) };
    });
    if (i < loads.length - 1) height += tallest + 12;
    return roles;
  });

  const seating: Seating = { plates, rows, on, body: [], heads: [], tips: [] };
  const { body, heads, tips } = seating;
  if (fit.cell) {
    const placed = placedOf(fit.cell);
    const item = items.get(placed.item)!;
    tips.push({ placed, item, matrix: lookAhead(item, [21, 0], 0, 0) });
  }
  const neck = fit.neck ? placedOf(fit.neck) : undefined;
  for (const eye of fit.eyes) {
    const placed = placedOf(eye.uid);
    const { item } = eye;
    if (eye.kind === 'gyro') continue;
    if (eye.neck && neck) {
      const servo = items.get(neck.item)!;
      const [turning] = itemTurning(servo);
      const [hx, hy] = turning?.at ?? [servo.size[0] / 2, servo.size[1] / 2];
      const base = up - 12;
      // Its axis stands where the eye is.
      body.push({ placed: neck, item: servo, matrix: new THREE.Matrix4().makeTranslation(eye.at[0], base, -eye.at[1]).multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2)).multiply(new THREE.Matrix4().makeTranslation(-hx, 0, -hy)) });
      seating.head = [eye.at[0], base + itemHeight(servo) + 2, -eye.at[1]];
      heads.push({ placed, item, matrix: lookAhead(item, [0, 0], item.size[1] / 2, 0) });
    } else if (fit.body === 'turret' && eye.kind === 'light') {
      // Each of them in its own corner of the cross.
      const high = 64 + Math.sign(eye.raised ?? 0) * 13;
      tips.push({ placed, item, matrix: new THREE.Matrix4().makeTranslation(24, high, -eye.at[1]).multiply(new THREE.Matrix4().makeRotationZ(radians(eye.raised ?? 0) / 2)).multiply(lookAhead(item, [0, 0], 0, eye.turned / 2)) });
    } else if (fit.body === 'arm') body.push({ placed, item, matrix: standOn(item, eye.at, 0, radians(eye.turned)) });
    else if (fit.body === 'drone' && eye.down) body.push({ placed, item, matrix: below(item, DRONE.sensor) });
    else if (fit.body === 'turret') heads.push({ placed, item, matrix: lookAhead(item, [eye.at[0] + 2, eye.at[1]], 0, eye.turned) });
    else if (fit.body === 'belt') body.push({ placed, item, matrix: overBelt(eye) });
    else if (eye.kind === 'floor') body.push({ placed, item, matrix: lookDown(item, eye.at, eye.turned) });
    else if (eye.kind === 'flame') body.push({ placed, item, matrix: standOn(item, [eye.at[0] - item.size[0] / 2 + 8, eye.at[1]], height, radians(eye.turned)) });
    else body.push({ placed, item, matrix: lookAhead(item, [eye.at[0] + 2, eye.at[1]], fit.body === 'biped' ? up - 28 : up + item.size[1] / 2 + 1, eye.turned) });
  }
  if (fit.body === 'turret') seating.head = [0, TURRET.eyes, 0];
  return seating;
}

/** Lies on a plate. `angle` turns it to the left; at 0 the right side of its drawing is in front. */
function standOn(item: Item, at: Point, height: number, angle: number): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(at[0], height, -at[1])
    .multiply(new THREE.Matrix4().makeRotationY(angle))
    .multiply(new THREE.Matrix4().makeTranslation(-item.size[0] / 2, 0, -item.size[1] / 2));
}

/** Stands upright with its face to the front and the top of its drawing up. */
function lookAhead(item: Item, at: Point, height: number, turned: number): THREE.Matrix4 {
  const face = new THREE.Matrix4().makeBasis(new THREE.Vector3(0, 0, -1), new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, -1, 0));
  return new THREE.Matrix4()
    .makeTranslation(at[0], height, -at[1])
    .multiply(new THREE.Matrix4().makeRotationY(radians(turned)))
    .multiply(face)
    .multiply(new THREE.Matrix4().makeTranslation(-item.size[0] / 2, 0, -item.size[1] / 2));
}

/** Below its bridge with its face to the belt, or behind the belt and looking across it. */
function overBelt({ item, at, kind, down }: Eye): THREE.Matrix4 {
  if (!down) return lookAhead(item, [at[0], BELT.aside], BELT.up + 15, -90);
  const high = BELT.up + (kind === 'sonar' || kind === 'beam' ? BELT.far : BELT.near);
  return new THREE.Matrix4()
    .makeTranslation(at[0], high + itemHeight(item) * 0.4, 0)
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI))
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))
    .multiply(new THREE.Matrix4().makeTranslation(-item.size[0] / 2, 0, -item.size[1] / 2));
}

/** Under the middle of a drone, looking straight down from this height. */
function below(item: Item, high: number): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(0, high + itemHeight(item) * 0.4, 0)
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI))
    .multiply(new THREE.Matrix4().makeRotationY(Math.PI / 2))
    .multiply(new THREE.Matrix4().makeTranslation(-item.size[0] / 2, 0, -item.size[1] / 2));
}

/** Hangs below the plate with its face to the floor. The sensor sits at the right end of such modules. */
function lookDown(item: Item, at: Point, turned: number): THREE.Matrix4 {
  return new THREE.Matrix4()
    .makeTranslation(at[0], SENSOR + itemHeight(item), -at[1])
    .multiply(new THREE.Matrix4().makeRotationY(radians(turned)))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI))
    .multiply(new THREE.Matrix4().makeTranslation(-item.size[0] + 4, 0, -item.size[1] / 2));
}
