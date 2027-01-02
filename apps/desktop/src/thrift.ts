/** Seconds of one look, and how many pictures a second are too few. */
const LOOK = 2;
export const FEW = 20;
/** Milliseconds between two pictures that say nothing about the computer: the page was hidden or something was loading. */
const PAUSE = 400;

/** Counts the pictures of a scene that moves, and says when this computer needs an easier one. */
export class Thrift {
  /** Pictures a second in the last look. */
  rate = 0;
  private readonly tell: (rate: number) => void;
  private readonly seen: ((rate: number) => void) | undefined;
  private frame = 0;
  private last = 0;
  private first = 0;
  private count = 0;
  private slow = 0;

  /** `seen`: what every look has found. */
  constructor(tell: (rate: number) => void, seen?: (rate: number) => void) {
    [this.tell, this.seen] = [tell, seen];
  }

  /** Only a scene that moves can be too slow. */
  watch(on: boolean): void {
    if (on === !!this.frame) return;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.last = this.count = this.slow = 0;
    if (on) this.frame = requestAnimationFrame(this.look);
  }

  private readonly look = (at: number): void => {
    this.frame = requestAnimationFrame(this.look);
    this.note(at);
  };

  /** One more picture, at this many milliseconds. */
  note(at: number): void {
    const gap = at - this.last;
    this.last = at;
    if (!this.count || gap > PAUSE) [this.first, this.count] = [at, 1];
    else this.count++;
    const seconds = (at - this.first) / 1000;
    if (seconds < LOOK) return;
    this.rate = (this.count - 1) / seconds;
    [this.first, this.count] = [at, 1];
    this.seen?.(this.rate);
    // One slow moment is none. Two looks one after the other are.
    this.slow = this.rate < FEW ? this.slow + 1 : 0;
    if (this.slow < 2) return;
    this.slow = 0;
    this.tell(this.rate);
  }
}
