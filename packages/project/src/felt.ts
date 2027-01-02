import type { Kit } from './chips.ts';
import { Curve, Line, Reader } from './flow.ts';
import { above, clamp } from './math.ts';

/** Value at `x` on straight lines through these points where both scales count in powers of ten. Flat outside. */
export function betweenTens(points: readonly (readonly [number, number])[], x: number): number {
  const i = points.findIndex(([at]) => at >= x);
  if (i < 0) return points.at(-1)![1];
  if (i === 0) return points[0]![1];
  const [[a, from], [b, to]] = [points[i - 1]!, points[i]!];
  return from * (to / from) ** (Math.log(x / a) / Math.log(b / a));
}

/** Ohms of a small contact that touches, as with a button. */
const TOUCH_OHMS = 0.05;

/** A spring that touches when it shakes, or a ball that rolls onto two wires. It needs no supply and does not care which way the current goes. */
export function buildFeltContact({ works, socket, chip, list }: Kit): void {
  const { uid, node, add } = socket;
  const { of, from, to, swings, lasts, rests } = works.closes!;
  const ends = [list('one')[0]!, list('other')[0]!] as const;
  const { memory } = chip;
  const part = add(new Line(uid, ends, [node(ends[0]), node(ends[1])], 0));
  // Whether it has left its place, and when it goes on.
  memory.push(0, Infinity);
  const show = (): void => {
    part.passes = !!memory[0] === !rests ? 1 / TOUCH_OHMS : 0;
    chip.alarm = memory[1]!;
  };
  const look = (): void => {
    const value = socket.sense(of);
    const moved = value >= from && value <= to;
    if (!moved) [memory[0], memory[1]] = [0, Infinity];
    else if (!swings) memory[0] = 1;
    else if (memory[1] === Infinity) [memory[0], memory[1]] = [1, socket.now() + lasts!];
    show();
  };
  chip.react = look;
  chip.mark = () => String(memory[0]);
  chip.ring = () => {
    if (!swings || memory[1]! > socket.now() + 1e-9) return show();
    // It flies off and comes back. How long it touches stays the same, so the pauses are what is left.
    [memory[0], memory[1]] = [1 - memory[0]!, memory[1]! + (memory[0] ? 1 / swings - lasts! : lasts!)];
    show();
  };
  socket.follow(look);
}

/** Volts across a transistor that light opens, when it is open as far as it goes. */
const FULL = 0.1;

/** A transistor whose base is the light. The other way round nothing flows, and with more volts a little more does. */
export function buildPhototransistor({ socket, list }: Kit, light: () => number): void {
  const ends = [list('collector')[0]!, list('emitter')[0]!] as const;
  socket.add(new Curve(socket.uid, ends, [socket.node(ends[0]), socket.node(ends[1])], (volts) => light() * 1e-6 * (Math.tanh(above(volts, 0.01) / FULL) + Math.max(0, volts) / 100)));
}

/** From degrees Celsius to kelvins. */
const ZERO = 273.15;
/** For an LM135, LM235 or LM335: amperes below which it does not hold its voltage yet, and how many ohms it has above them. */
const [LEAST, INNER] = [0.4e-3, 0.6];

/**
 * Holds a voltage that says how warm it is, from a current that a resistor sends through it. With less than it needs
 * the voltage falls, and the other way round it is a plain diode.
 */
export function buildHeatDiode({ works, socket, list }: Kit): void {
  const { uid, node, add } = socket;
  const [cathode, anode] = [list('cathode')[0]!, list('anode')[0]!] as const;
  const holds = () => works.perKelvin! * (socket.sense('celsius') + ZERO);
  // Below its voltage a little current gets through all the same, and this little is what it needs to work.
  add(new Curve(uid, [cathode, anode], [node(cathode), node(anode)], (volts) => (volts < 0 ? -above(-volts - 0.7, 0.03) / 1 : LEAST * clamp(volts / holds()) ** 6 + above(volts - holds(), 0.002) / INNER)));
}

/** The warmth is looked at again after this share of the time it needs, and its heater counts as steady when it changes by less than this share of its heat. */
const [LOOKS, STEADY] = [0.1, 0.05];

/**
 * The sensor of a gas module without its board. A heater warms a small resistor, and only while that is as warm as its
 * maker wants it says something about the air. The warmth follows the heat in the wire, so a quickly switched supply
 * warms like its mean.
 */
export function buildGasCell({ works, socket, chip, list }: Kit): void {
  const { uid, node, add } = socket;
  const { of, kiloohms, volts, cleans, seconds } = works.cell!;
  const { memory } = chip;
  const heat = list('heat') as [string, string];
  const wires = [node(heat[0]), node(heat[1])] as const;
  add(new Line(uid, heat, wires, 1 / works.ohms!));
  const full = volts ** 2;
  // Its warmth, as the square of the steady volts that would make it; the square at the heater since the last look, and when that was.
  memory.push(0, 0, 0);
  const ends = [list('one')[0]!, list('other')[0]!] as const;
  const cell = add(new Line(uid, ends, [node(ends[0]), node(ends[1])], 0));
  for (const job of ['one', 'other']) {
    // The legs of one side are one piece of wire inside.
    const [first, ...others] = list(job);
    for (const pin of others) add(new Line(uid, [first!, pin], [node(first!), node(pin)], 1 / TOUCH_OHMS));
  }
  const kilo = (): number => {
    const air = betweenTens(kiloohms, Math.max(socket.sense(of), 1e-3));
    const warm = Math.max(memory[0]!, full / 100);
    if (warm < full) return air * (full / warm) ** 1.5;
    // Much too hot it burns off what it has caught and shows the same whatever is in the air.
    const share = cleans ? clamp(Math.log(warm / full) / Math.log(cleans[0] ** 2 / full)) : 0;
    return cleans ? air ** (1 - share) * cleans[1] ** share : air;
  };
  const warm = (): void => {
    const now = socket.now();
    memory[0] = memory[1]! + (memory[0]! - memory[1]!) * Math.exp(-Math.max(0, now - memory[2]!) / seconds);
    memory[2] = now;
  };
  const show = (): void => {
    warm();
    cell.passes = 1 / (1000 * kilo());
  };
  const again = (): void => void (chip.alarm = Math.min(chip.alarm, socket.now() + seconds * LOOKS));
  add(
    new Reader(uid, heat, wires, (v) => {
      const square = (v[wires[0]]! - v[wires[1]]!) ** 2;
      if (Math.abs(square - memory[1]!) < STEADY * full * 0.1) return;
      warm();
      memory[1] = square;
      again();
    }),
  );
  chip.react = show;
  chip.ring = () => {
    show();
    // With a steady heater there is an end to it.
    if (Math.abs(memory[0]! - memory[1]!) > STEADY * 0.1 * full) again();
  };
  chip.mark = () => cell.passes.toPrecision(3);
  socket.follow(show);
}
