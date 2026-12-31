import { jobOf, propOf, type Item } from '@coff/catalog';
import type { Line } from './flow.ts';
import type { Placed } from './project.ts';

export const SHAPES = ['sine', 'square', 'triangle', 'saw', 'flat'] as const;
export type Shape = (typeof SHAPES)[number];

/** Pieces of one period between which the line has a corner or a jump. */
const PIECES: Record<Shape, number> = { sine: 0, square: 2, triangle: 2, saw: 1, flat: 0 };
/** Steps for one period of a line that is not flat. The meter draws straight lines between them. */
const STEPS = 48;

/** What a person set on one output of a signal generator. */
export interface Setting {
  pin: string;
  minus: string;
  shape: Shape;
  hertz: number;
  /** It goes this far up and down around `middle`. */
  reach: number;
  middle: number;
  /** The settings ask for more volts than it can give. `reach` is already the smaller one. */
  tooMuch: boolean;
}

/** The outputs of a signal generator. The settings of the second one end with "2", and so on. */
export function signalsOf(item: Item, placed: Placed): Setting[] {
  const { works } = item;
  if (works?.as !== 'signal') return [];
  return jobOf(works, 'out').map((pin, i) => {
    const [shape, hertz, volts, middle] = ['shape', 'hertz', 'volts', 'middle'].map((name) => propOf(item, placed.props, i ? `${name}${i + 1}` : name));
    const flat = shape === 'flat';
    const room = Math.max(0, works.volts! - Math.abs(middle as number));
    const asked = flat ? 0 : (volts as number) / 2;
    return { pin, minus: jobOf(works, 'minus')[i]!, shape: SHAPES.find((s) => s === shape) ?? 'sine', hertz: hertz as number, reach: Math.min(asked, room), middle: middle as number, tooMuch: asked > room + 1e-9 };
  });
}

/** What a chip gives that makes waves on its own. */
export type Swing = Pick<Setting, 'shape' | 'hertz' | 'reach' | 'middle'>;

/** The voltage of a signal generator. It lies between `middle` - `reach` and `middle` + `reach`. */
export class Signal {
  readonly line: Line;
  readonly shape: Shape;
  /** Seconds of one step at most. Infinity: it only jumps. */
  readonly step: number;
  private readonly hertz: number;
  private readonly reach: number;
  private readonly middle: number;
  /** Seconds of a piece, and the number of the present one. */
  private readonly long: number;
  private piece = 0;

  constructor(line: Line, { shape, hertz, reach, middle }: Swing) {
    this.line = line;
    this.shape = shape;
    this.hertz = hertz;
    this.reach = reach;
    this.middle = middle;
    this.long = PIECES[shape] ? 1 / hertz / PIECES[shape] : Infinity;
    this.step = shape === 'square' || shape === 'flat' ? Infinity : 1 / hertz / STEPS;
  }

  /** Seconds of a whole wave. */
  get wave(): number {
    return this.shape === 'flat' ? 0 : 1 / this.hertz;
  }

  /** When the present piece ends. */
  get next(): number {
    return this.long === Infinity ? Infinity : (this.piece + 1) * this.long;
  }

  /** Goes to the piece that this moment lies in, a new one if it is right between two. */
  go(time: number): void {
    if (this.long !== Infinity) this.piece = Math.floor(time / this.long + 1e-6);
    this.line.volts = this.at(time);
  }

  /** Follows the line of the present piece. */
  at(time: number): number {
    const { shape, middle, reach, piece } = this;
    if (shape === 'flat') return middle;
    if (shape === 'sine') return middle + reach * Math.sin(2 * Math.PI * ((time * this.hertz) % 1));
    const share = time / this.long - piece;
    const up = piece % 2 === 0;
    if (shape === 'square') return middle + (up ? reach : -reach);
    return middle + reach * (shape === 'triangle' && !up ? 1 - 2 * share : 2 * share - 1);
  }

  /** Its mean, as behind a filter. */
  rest(): void {
    this.line.volts = this.middle;
  }
}
