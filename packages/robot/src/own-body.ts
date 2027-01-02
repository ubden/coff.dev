import { along, framesOf, movedOf, restOf, type Frame, type Rest } from './own-fit.ts';
import type { Eye, Fit } from './fit.ts';
import type { Place } from './places.ts';
import { clamp, Robot, type Motors, type Pose } from './robot.ts';
import { Rover } from './rover.ts';
import { radians } from './shapes.ts';

/** How strongly a wheel that is pulled sideways holds on, against one that is turned by its motor. */
const SIDEWAYS = 0.3;
/** A screw on the shaft of a motor moves what slides on it so many millimetres with each turn. */
const PITCH = 8;

/** A robot that a person brought along. It rolls on its own wheels, and everything else on it moves as its joints do. */
export class Built extends Rover {
  /** How far each joint has moved: radians, or millimetres. */
  moved: number[];
  /** Where each of its links is now. */
  frames: Frame[];
  private readonly rest: Rest;

  constructor(fit: Fit, place: Place, earlier?: Robot) {
    super(fit, place, earlier);
    const { robot, moves } = fit.own!;
    this.rest = restOf(robot);
    this.moved = robot.joints.map((_, i) => (earlier instanceof Built && earlier.fit.own?.robot === robot ? (earlier.moved[i] ?? 0) : 0));
    for (const { joint, servo } of moves) if (servo && !this.moved[joint]) this.moved[joint] = this.servoAt(joint, 90, false);
    this.frames = framesOf(robot, this.moved);
  }

  /** 90 degrees of a servo are 0 of a joint, or its middle when 0 lies outside of its ends. One that slides goes from end to end. */
  private servoAt(joint: number, degrees: number, flipped: boolean): number {
    const { kind, low = -Math.PI, high = Math.PI } = this.fit.own!.robot.joints[joint]!;
    const turn = (flipped ? -1 : 1) * (degrees - 90);
    if (kind === 'slides') return low + ((turn + 90) / 180) * (high - low);
    const middle = low <= 0 && high >= 0 ? 0 : (low + high) / 2;
    return middle + radians(turn);
  }

  protected override roll(turns: readonly number[], seconds: number, { perMinute, degrees }: Motors): { ahead: number; left: number; spin: number } {
    const { robot, moves } = this.fit.own!;
    const { joints } = robot;
    const speeds = new Map(this.fit.wheels.map((w, i) => [moves.find((m) => m.uid === w.uid)!.joint, turns[i]! * 2 * Math.PI]));
    for (const { uid, joint, flipped, servo } of moves) {
      if (servo) this.moved[joint] = this.servoAt(joint, degrees(uid), flipped);
      else if (!speeds.has(joint)) {
        const turned = (((flipped ? -1 : 1) * perMinute(uid)) / 60) * seconds;
        this.moved[joint] = (this.moved[joint] ?? 0) + turned * (joints[joint]!.kind === 'slides' ? PITCH : 2 * Math.PI);
      }
    }
    // Which way the robot goes so that each wheel rolls as its motor turns and slides to the side as little as it can.
    const sum = [[1e-6, 0, 0, 0], [0, 1e-6, 0, 0], [0, 0, 1e-3, 0]];
    const wants = (ahead: number, left: number, at: readonly [number, number], speed: number, weight: number) => {
      const row = [ahead, left, left * at[0] - ahead * at[1], speed];
      for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) sum[r]![c]! += weight * row[r]! * row[c]!;
    };
    const places = this.rest.rolls.flatMap(({ joint, radius }) => {
      const frame = this.frames[joints[joint]!.to]!;
      const axis = along(frame, joints[joint]!.axis);
      const long = Math.sqrt(axis[0] ** 2 + axis[1] ** 2);
      if (long < 0.5) return [];
      // The top of a wheel goes around its axis, and the robot goes where the top goes.
      const [dx, dy] = [axis[1] / long, -axis[0] / long];
      const at = [frame[3]!, frame[7]!] as const;
      return [{ joint, radius, dx, dy, at }];
    });
    for (const { joint, radius, dx, dy, at } of places) {
      const speed = speeds.get(joint);
      if (speed !== undefined) wants(dx, dy, at, speed * radius, 1);
      if (!this.swivels(joint)) wants(-dy, dx, at, 0, SIDEWAYS);
    }
    const [ahead, left, spin] = speeds.size ? solve(sum) : [0, 0, 0];
    for (const { joint, radius, dx, dy, at } of places) this.moved[joint] = (this.moved[joint] ?? 0) + (speeds.get(joint) ?? ((ahead! - spin! * at[1]) * dx + (left! + spin! * at[0]) * dy) / radius) * seconds;
    this.frames = framesOf(robot, this.moved);
    return { ahead: ahead!, left: left!, spin: spin! };
  }

  /** Hangs on a joint that turns by itself, as the wheel of an office chair does. */
  private swivels(joint: number): boolean {
    const { joints } = this.fit.own!.robot;
    for (let at = joints[joint]!.from; at; ) {
      const above = joints.findIndex((j) => j.to === at);
      if (joints[above]!.kind === 'spins' && !this.fit.own!.moves.some((m) => m.joint === above)) return true;
      at = joints[above]!.from;
    }
    return false;
  }

  /** What the drawing needs: each joint as far as it has moved. */
  get joints(): number[] {
    return movedOf(this.fit.own!.robot, this.moved);
  }
  /** So far its first link is above the floor. */
  get rise(): number {
    return this.rest.up;
  }

  override eye(eye: Eye, bearing: (uid: string) => number): Pose {
    const frame = eye.link === undefined ? undefined : this.frames[eye.link];
    if (!frame) return super.eye(eye, bearing);
    const { x, y, a } = this.pose;
    const [cos, sin] = [Math.cos(a), Math.sin(a)];
    // A sensor looks along the x of its link, as ROS has it.
    return { x: x + frame[3]! * cos - frame[7]! * sin, y: y + frame[3]! * sin + frame[7]! * cos, a: a + Math.atan2(frame[4]!, frame[0]!) };
  }

  protected override level(eye?: Eye): number {
    const frame = eye?.link === undefined ? undefined : this.frames[eye.link];
    return this.z + (frame ? frame[11]! + this.rest.up : clamp(this.rest.top * 0.7, 10, 200));
  }

  override reset(): void {
    this.moved = this.moved.map(() => 0);
    super.reset();
  }
}

/** Three equations with three unknowns. */
function solve(rows: number[][]): number[] {
  for (let c = 0; c < 3; c++) {
    const best = [0, 1, 2].filter((r) => r >= c).sort((a, b) => Math.abs(rows[b]![c]!) - Math.abs(rows[a]![c]!))[0]!;
    [rows[c], rows[best]] = [rows[best]!, rows[c]!];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const share = rows[r]![c]! / rows[c]![c]!;
      for (let k = c; k < 4; k++) rows[r]![k]! -= share * rows[c]![k]!;
    }
  }
  return rows.map((row, i) => row[3]! / row[i]!);
}
