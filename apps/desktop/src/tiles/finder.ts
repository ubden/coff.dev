import type { Spot } from './walk.ts';

/** From a place among the blocks to its box on the page and back. Each box only knows its own step of the way (`.2`, `:test`), so that it need not be drawn again when something in front of it changes. */
export class Finder {
  private readonly root: () => HTMLElement | null;
  private boxes: Map<Spot, HTMLElement> | undefined;
  private spots = new WeakMap<Element, Spot>();

  constructor(root: () => HTMLElement | null) {
    this.root = root;
  }
  /** The blocks were drawn anew. */
  forget(): void {
    this.boxes = undefined;
  }
  private all(): Map<Spot, HTMLElement> {
    if (this.boxes) return this.boxes;
    this.boxes = new Map();
    this.spots = new WeakMap();
    // Those around come before those within.
    for (const box of this.root()?.querySelectorAll<HTMLElement>('[data-at]') ?? []) {
      const around = box.parentElement?.closest('[data-at]');
      const spot = ((around && this.spots.get(around)) ?? '') + box.dataset.at;
      this.spots.set(box, spot);
      this.boxes.set(spot, box);
    }
    return this.boxes;
  }
  box(spot: Spot): HTMLElement | undefined {
    return this.all().get(spot);
  }
  /** The place that somebody has pressed. Undefined: between the blocks. */
  spot(target: EventTarget | null): Spot | undefined {
    const all = this.all();
    const box = (target as Element | null)?.closest?.<HTMLElement>('[data-at]');
    const spot = box ? this.spots.get(box) : undefined;
    return spot === undefined || spot.endsWith('|') || !all.has(spot) ? undefined : spot;
  }
}

/** Signs on the boxes that are not drawn with them: what is chosen, where the program is, where it stops. So none of this draws a block again. */
export class Marks {
  private on: [HTMLElement, string][] = [];
  paint(finder: Finder, want: Iterable<readonly [spot: Spot, sign: string]>): void {
    for (const [box, sign] of this.on) delete box.dataset[sign];
    this.on = [];
    for (const [spot, sign] of want) {
      const box = finder.box(spot);
      if (!box) continue;
      box.dataset[sign] = '';
      this.on.push([box, sign]);
    }
  }
}
