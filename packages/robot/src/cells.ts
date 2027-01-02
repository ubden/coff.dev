import { cellAt, chargeOf, type Battery, type Bench, type Motion } from '@coff/project';

/** The batteries of a robot that get empty while it runs, as the panel of the robot sets it. What they are like is known in the project package. */
export class Cells {
  /** Percent that is left in each. */
  readonly left = new Map<string, number>();
  private readonly all: readonly Battery[];
  private readonly drawn = new Map<string, number>();
  /** The mean current of the last second or so. The harder a battery is pulled, the less comes out of it. */
  private readonly amps = new Map<string, number>();
  private readonly set: NonNullable<Motion['cells']>;

  constructor(all: readonly Battery[], set: NonNullable<Motion['cells']>, earlier?: Cells) {
    this.all = all;
    this.set = set;
    for (const { uid } of all) {
      // Another start, from the panel, fills them anew.
      this.left.set(uid, earlier?.set.left === set.left ? (earlier.left.get(uid) ?? set.left) : set.left);
      // The circuit goes on counting when only the floor or a setting is another one.
      const [drawn, amps] = [earlier?.drawn.get(uid), earlier?.amps.get(uid)];
      if (drawn !== undefined) this.drawn.set(uid, drawn);
      if (amps !== undefined) this.amps.set(uid, amps);
    }
  }

  /** As full as at the start. */
  fill(): void {
    for (const uid of this.left.keys()) this.left.set(uid, this.set.left);
  }

  /** Takes out what has flowed in these seconds. */
  follow(bench: Bench, seconds: number): void {
    for (const { uid, plus, kind } of this.all) {
      const now = bench.drawn(uid, plus);
      // What flowed before they were switched on in the middle of a run is no business of theirs.
      const before = this.drawn.get(uid) ?? (bench.time > seconds * 1.5 ? now : 0);
      this.drawn.set(uid, now);
      // A new bench starts to count from nothing.
      const went = Math.max(0, now >= before ? now - before : now);
      const flows = went / seconds;
      const mean = this.amps.get(uid) ?? flows;
      this.amps.set(uid, mean + (flows - mean) * Math.min(1, seconds));
      // Below nothing it gives up for good, as the curves say.
      this.left.set(uid, Math.max(-10, this.left.get(uid)! - (100 * went * this.set.faster) / chargeOf(kind, this.amps.get(uid)!)));
    }
  }

  /** What they give now. Steps of a hundredth of a volt, so that the circuit does not have to be worked out anew all the time. */
  hand(uid: string): { volts: number; ohms: number } | undefined {
    const battery = this.all.find((c) => c.uid === uid);
    if (!battery) return undefined;
    const { volts, ohms } = cellAt(battery.kind, 1 - this.left.get(uid)! / 100);
    return { volts: Math.round(volts * 100) / 100, ohms: Math.round(ohms * 100) / 100 };
  }
}
