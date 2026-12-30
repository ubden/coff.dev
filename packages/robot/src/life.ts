import type { AllHands, Bench } from '@coff/project';
import type { Fit } from './fit.ts';
import type { Place } from './places.ts';
import { Rover, type Reading } from './rover.ts';

/** Seconds between two looks of the sensors. */
export const LOOK = 5e-3;

/** Ties the motors and sensors of a running circuit to a robot on its floor. */
export class Life {
  readonly rover: Rover;
  readings: Map<string, Reading>;
  /** Degrees at which motors without a speed of their own stood. */
  private readonly stood = new Map<string, number>();
  private necks = new Map<string, number>();
  private told = '';

  constructor(fit: Fit, place: Place, earlier?: Life) {
    this.rover = new Rover(fit, place, earlier?.rover);
    if (earlier) for (const [uid, at] of earlier.stood) this.stood.set(uid, at);
    if (earlier) this.necks = earlier.necks;
    this.readings = this.rover.feel(this.bearing);
  }

  /** Degrees of a servo, 90 is straight ahead. */
  bearing = (uid: string): number => this.necks.get(uid) ?? 90;

  /** The circuit has run for so many seconds, and the robot does the same. Tells whether its sensors notice something new. */
  follow(bench: Bench, seconds: number): boolean {
    this.rover.run(seconds, (uid) => {
      const turn = bench.turn(uid);
      if (turn?.perMinute !== undefined) return turn.perMinute;
      const [now, was] = [turn?.turn ?? 0, this.stood.get(uid)];
      this.stood.set(uid, now);
      return was === undefined || !seconds ? 0 : ((now - was) / 360 / seconds) * 60;
    });
    const { neck } = this.rover.fit;
    const shown = neck && bench.turn(neck)?.shows;
    if (neck && typeof shown === 'number') this.necks.set(neck, shown);
    return this.feel();
  }

  /** Looks again, for example after the robot was moved. */
  feel(): boolean {
    this.readings = this.rover.feel(this.bearing);
    const now = JSON.stringify([...this.readings]);
    if (now === this.told) return false;
    this.told = now;
    return true;
  }

  /** What the person does, and what the robot notices on its floor. */
  hands(person: AllHands): AllHands {
    const all = new Map(person);
    for (const [uid, { sense, turned }] of this.readings) {
      const own = person.get(uid);
      all.set(uid, { ...own, ...(turned !== undefined && { turned }), ...(sense && { sense: { ...own?.sense, ...sense } }) });
    }
    return all;
  }
}
