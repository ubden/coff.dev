import { itemHands, type HandPlace, type HandSpot, type Item, type Point, type PropValues, type SenseName } from '@coff/catalog';
import { hasContacts, isTwoWay } from './bench.ts';

/** A place on an item that a hand can hold, and what happens then. */
export interface Grip extends HandPlace {
  does: 'press' | 'flip' | 'turn' | 'stick' | 'feel' | 'touch' | 'finger' | 'reset';
  /** Place in the list of contacts. */
  contact?: number;
  /** Pin of a board that a button or a lever on it connects to ground, or to the supply when it is `high`. With `touch` the pin that feels the finger. */
  pin?: string;
  sense?: SenseName;
  /** What the sense is while the finger is there, 1 unless it says so. */
  level?: number;
}

/** What a hand can do on the drawing of an item, topmost first. A plain button is one place as a whole. */
export function itemGrips(item: Item, props: PropValues = {}): Grip[] {
  const places = itemHands(item, props);
  if (!places.length && hasContacts(item) && (item.contacts!.length === 1 || isTwoWay(item))) places.push({ hand: isTwoWay(item) ? 'flip' : 'press:0', at: [item.size[0] / 2, item.size[1] / 2], size: item.size, rot: 0 });
  return places.map((p) => ({ ...p, ...readHand(p.hand) }));
}

function readHand(hand: HandSpot): Pick<Grip, 'does' | 'contact' | 'pin' | 'sense' | 'level'> {
  const [does, what] = hand.split(/:(.*)/s) as [Grip['does'], string | undefined];
  if (does === 'press') return /^\d+$/.test(what!) ? { does, contact: Number(what) } : { does, pin: what! };
  if (does === 'flip') return what === undefined || /^\d+$/.test(what) ? { does, contact: Number(what ?? 1) } : { does, pin: what };
  if (does === 'touch') return { does, pin: what! };
  const [sense, level] = what?.split('=') ?? [];
  return sense === undefined ? { does } : { does, sense: sense as SenseName, ...(level !== undefined && { level: Number(level) }) };
}

/** Where a point of the item lies on the grip: 0 to 1 from its left and from its top. */
export function onGrip({ at, size, rot }: Pick<Grip, 'at' | 'size' | 'rot'>, [x, y]: Point): Point {
  const a = (rot * Math.PI) / 180;
  const [c, s, dx, dy] = [Math.cos(a), Math.sin(a), x - at[0], y - at[1]];
  return [(dx * c + dy * s) / size[0] + 0.5, (dy * c - dx * s) / size[1] + 0.5];
}

/** The grip at a point of the item. Small knobs and levers can also be missed by `slack` millimetres. */
export function gripAt(grips: readonly Grip[], at: Point, slack = 0): Grip | undefined {
  const misses = (g: Grip): number => {
    const [x, y] = onGrip(g, at);
    return Math.max(Math.abs(x - 0.5) * g.size[0] - g.size[0] / 2, Math.abs(y - 0.5) * g.size[1] - g.size[1] / 2);
  };
  return grips.find((g) => misses(g) <= 0) ?? grips.filter((g) => (g.does === 'turn' || g.does === 'flip') && misses(g) <= slack).sort((a, b) => misses(a) - misses(b))[0];
}

/** Contacts that a person presses, by their place in the list. Those that a turning shaft moves are not among them. */
export function pressed(item: Item): number[] {
  const turned = item.works?.as === 'encoder' ? Object.values(item.works.pins ?? {}).flat() : [];
  return (item.contacts ?? []).flatMap(([a], i) => (turned.includes(a) ? [] : [i]));
}

/**
 * Pins that buttons on a board connect to ground, and whether a resistor next to them pulls them up. With `high` it is
 * the other way round. `stays`: the lever of a switch, which a hand pushes to one end or to the other.
 */
export const buttonsOf = (item: Item): { pin: string; pulled: boolean; high: boolean; stays?: true }[] =>
  itemGrips(item).flatMap(({ does, pin, pulled = false, high = false }) => ((does !== 'press' && does !== 'flip') || pin === undefined ? [] : [{ pin, pulled, high, ...(does === 'flip' && { stays: true as const }) }]));

/** Gold pads on a board that a finger can touch, and whether a resistor next to them pulls them up. */
export const padsOf = (item: Item): { pin: string; pulled: boolean }[] => itemGrips(item).flatMap(({ does, pin, pulled = false }) => (does === 'touch' ? [{ pin: pin!, pulled }] : []));

/** Pins of a board that stop its program at 0 and start it from the beginning when they are let go. */
export const resetsOf = (item: Item): string[] => (item.kind === 'board' ? item.pins.flatMap((p) => (p.kind === 'control' && /^(ICSP_)?(N?RST|RESET|EN|RUN|3V3_EN)(_?\d)?$/i.test(p.id) ? [p.id] : [])) : []);

/** What a key of the keyboard can press on an item. Two places for the same contact are one button. */
export const keysOf = (item: Item, props: PropValues = {}): Grip[] => itemGrips(item, props).filter((g, i, all) => /^(?:press|flip|feel|touch)$/.test(g.does) && all.findIndex((x) => x.hand === g.hand) === i);

/** The name of a key, the same for `a` and `A`. */
export const keyName = (key: string): string => (key.length === 1 ? key.toLowerCase() : key);
