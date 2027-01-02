import type { AllHands, Bench } from '@coff/project';
import { Arm } from './arm.ts';
import { Balancer } from './balancer.ts';
import { Belt } from './belt.ts';
import { Biped } from './biped.ts';
import { Cells } from './cells.ts';
import type { Body, Fit } from './fit.ts';
import { Drone } from './drone.ts';
import { Hand } from './hand.ts';
import { Legs } from './legs.ts';
import { noisy } from './noise.ts';
import { Built } from './own-body.ts';
import type { Place } from './places.ts';
import { Plotter } from './plotter.ts';
import type { Motors, Reading, Robot } from './robot.ts';
import { Rover } from './rover.ts';
import { Senses } from './senses.ts';
import { Turret } from './turret.ts';

/** Seconds between two looks of the sensors. */
export const LOOK = 5e-3;

/** Volts at which a laser made for 5 V can be seen. */
const LIT = 2.5;

const MADE: Record<Body, new (fit: Fit, place: Place, earlier?: Robot) => Robot> = { wheels: Rover, tracks: Rover, mecanum: Rover, car: Rover, plotter: Plotter, drone: Drone, balance: Balancer, arm: Arm, hand: Hand, legs: Legs, biped: Biped, belt: Belt, turret: Turret, own: Built };

/** Ties the motors and sensors of a running circuit to a robot on its floor. */
export class Life {
  readonly robot: Robot;
  readings: Map<string, Reading>;
  /** Batteries that get empty. Without them they give the same for ever. */
  readonly cells: Cells | undefined;
  /** What its parts feel that are no eyes. */
  private readonly senses: Senses;
  /** Degrees at which motors without a speed of their own stood. */
  private readonly stood = new Map<string, number>();
  /** Where the servos stand. Without power they stay where they were. */
  private readonly servos = new Map<string, number>();
  private told = '';

  constructor(fit: Fit, place: Place, earlier?: Life) {
    this.robot = new MADE[fit.body](fit, place, earlier?.robot);
    this.senses = new Senses(this.robot, earlier?.senses);
    if (earlier) {
      for (const [uid, at] of earlier.stood) this.stood.set(uid, at);
      for (const [uid, at] of earlier.servos) this.servos.set(uid, at);
    }
    if (place.motion?.cells && fit.batteries) this.cells = new Cells(fit.batteries, place.motion.cells, earlier?.cells);
    this.readings = this.look();
  }

  /** What the sensors say, as exactly as the person wants it. */
  private look(): Map<string, Reading> {
    const { fit, place, time } = this.robot;
    const readings = this.robot.feel(this.bearing);
    const much = place.motion?.noise;
    if (much) for (const eye of fit.eyes) if (readings.has(eye.uid)) readings.set(eye.uid, noisy(eye, readings.get(eye.uid)!, time, much));
    for (const [uid, felt] of this.senses.readings()) readings.set(uid, { ...readings.get(uid), ...felt, ...(felt.sense && { sense: { ...readings.get(uid)?.sense, ...felt.sense } }) });
    return readings;
  }

  /** Degrees of a servo, 90 is the middle. */
  bearing = (uid: string): number => this.servos.get(uid) ?? 90;

  /** The circuit has run for so many seconds, and the robot does the same. Tells whether its sensors notice something new. */
  follow(bench: Bench, seconds: number): boolean {
    const { joints, neck, pen } = this.robot.fit;
    for (const uid of [...joints.map((j) => j.uid), ...(neck ? [neck] : []), ...(pen ? [pen] : [])]) {
      const shown = bench.turn(uid)?.shows;
      if (typeof shown === 'number') this.servos.set(uid, shown);
    }
    const motors: Motors = {
      degrees: this.bearing,
      lit: ({ uid, plus, minus }) => (bench.probe(uid, plus, minus) ?? 0) > LIT,
      perMinute: (uid) => {
        const turn = bench.turn(uid);
        if (turn?.perMinute !== undefined) return turn.perMinute;
        const [now, was] = [turn?.turn ?? 0, this.stood.get(uid)];
        this.stood.set(uid, now);
        return was === undefined || !seconds ? 0 : ((now - was) / 360 / seconds) * 60;
      },
    };
    this.cells?.follow(bench, seconds);
    this.robot.run(seconds, motors);
    this.senses.run(seconds);
    return this.feel();
  }

  /** Looks again, for example after the robot was moved. */
  feel(): boolean {
    this.readings = this.look();
    for (const [uid, load] of this.robot.loads) this.readings.set(uid, { sense: { load } });
    const now = JSON.stringify([...this.readings, ...(this.cells ? [...this.cells.left.keys()].map((uid) => this.cells!.hand(uid)) : [])]);
    if (now === this.told) return false;
    this.told = now;
    return true;
  }

  /** What the person does, and what the robot notices on its floor. */
  hands(person: AllHands): AllHands {
    const all = new Map(person);
    for (const [uid, { sense, turned, closed }] of this.readings) {
      const own = person.get(uid);
      all.set(uid, { ...own, ...(turned !== undefined && { turned }), ...(sense && { sense: { ...own?.sense, ...sense } }), ...(closed && { closed: closed.length ? [...closed] : [...(own?.closed ?? [])] }) });
    }
    for (const uid of this.cells?.left.keys() ?? []) all.set(uid, { ...all.get(uid), cell: this.cells!.hand(uid)! });
    return all;
  }
}
