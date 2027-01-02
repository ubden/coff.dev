import type { Point } from '@coff/catalog';
import { Bench, type AllHands, type Items, type PinSource, type Project } from '@coff/project';
import { Life, LOOK, placeFor, type Fit, type Pose, type Reading } from '@coff/robot';
import type { Driver } from './driver.ts';

/** Milliseconds of computing for one picture. */
const WORK = 9;
/** Milliseconds between two drawings. */
const DRAW = 30;

/** What a real board does to the circuit: its outputs as hands on the pins, and the circuit without the other boards. */
export interface Outputs {
  hands: AllHands;
  circuit: Project;
}

/**
 * Moves the robot with the pins of a real board. The circuit behind the pins is worked out as always, so the motors run
 * as fast as their driver and their battery let them. What the robot notices stays on the screen: nobody can put it
 * into the real board.
 */
export class LinkLife implements Driver {
  life: Life;
  readonly source: PinSource;
  private readonly told: () => Outputs | undefined;
  private readonly items: Items;
  private readonly drawings = new Set<() => void>();
  private bench: Bench | undefined;
  private outputs: Outputs | undefined;
  private frame = 0;
  private last = 0;
  private drawn = 0;
  private ahead = 0;

  /** `told`: what the board says now. The same object as long as nothing has changed. */
  constructor(project: Project, items: Items, fit: Fit, board: PinSource, told: () => Outputs | undefined, before?: LinkLife) {
    [this.items, this.told] = [items, told];
    this.life = new Life(fit, placeFor(project.drive), before?.life);
    this.source = {
      kind: board.kind,
      read: (uid, pin) => board.read(uid, pin),
      wire: (id) => board.wire?.(id),
      turn: (uid) => this.bench?.turn(uid)?.turn,
      subscribe: (changed) => {
        this.drawings.add(changed);
        const stop = board.subscribe?.(changed);
        this.go();
        return () => {
          this.drawings.delete(changed);
          stop?.();
          if (!this.drawings.size) this.stop();
        };
      },
    };
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private go(): void {
    if (this.frame) return;
    this.last = performance.now();
    this.frame = requestAnimationFrame(this.tick);
  }

  private readonly tick = (at: number): void => {
    this.frame = requestAnimationFrame(this.tick);
    const due = Math.min(0.1, Math.max(0, at - this.last) / 1000) - this.ahead;
    this.last = at;
    const end = performance.now() + WORK;
    const went = this.advance(due, () => performance.now() < end);
    this.ahead = Math.max(0, went - due);
    if (at - this.drawn < DRAW) return;
    this.drawn = at;
    for (const draw of this.drawings) draw();
  };

  /** Lets so many seconds go by, in whole looks of the robot. Returns how many it were. */
  advance(seconds: number, goesOn: () => boolean = () => true): number {
    this.follow();
    let done = 0;
    while (seconds - done > 1e-9 && goesOn()) {
      this.bench?.run(LOOK);
      if (this.bench) this.life.follow(this.bench, LOOK);
      done += LOOK;
    }
    return done;
  }

  private follow(): void {
    const now = this.told();
    if (now === this.outputs) return;
    const before = this.outputs;
    this.outputs = now;
    if (!now) this.bench = undefined;
    else if (this.bench && before?.circuit === now.circuit) this.bench.setHands(now.hands);
    else this.bench = new Bench(now.circuit, this.items, now.hands, this.bench);
  }

  noticed = (uid: string): Reading | undefined => this.life.readings.get(uid);
  stands(uid: string): ReturnType<Bench['turn']> {
    return this.bench?.turn(uid);
  }
  carry(to: Partial<Pose>): void {
    const { x, y, a } = { ...this.life.robot.pose, ...to };
    this.life.robot.put(x, y, a);
    this.life.feel();
  }
  putCube(index: number, at: Point): void {
    this.life.robot.putCube(index, at);
    this.life.feel();
  }
  putTarget(index: number, at: Point): void {
    this.life.robot.putTarget(index, at);
    this.life.feel();
  }
  putFree(index: number, at: Point): void {
    this.life.robot.putFree(index, at);
    this.life.feel();
  }
  refill(): void {
    this.life.cells?.fill();
  }
  goHome(): void {
    this.life.robot.reset();
    this.life.feel();
  }
}
