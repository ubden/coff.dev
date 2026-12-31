import { itemLights, limitOf, type Item } from '@coff/catalog';
import { supplyLight } from './faces.ts';
import { boardOfCable, hasContacts, isFlat, isPulse, isTwoWay, type AllHands, type Hands, type Items, type PinHand, type PinSource, type PinState, type Project, type Solved } from '@coff/project';

/** Volts from which a pin counts as 1 where the maker names no level. */
const HIGH_VOLTS = 2;

/** Slower than this the eye sees the light go on and off. */
const FLICKERS = 25;


/**
 * What the circuit does with power on, for the drawing. Everything is worked out, nothing is made up.
 * Lights follow `solved`, the numbers `mean`, which stays calm while a pin switches. `runs`: whether a board has power.
 */
export function powerSource(project: Project, items: Items, hands: AllHands, solved: Solved, mean = solved, runs: (board: string) => boolean = () => true): PinSource {
  const placed = new Map(project.items.map((p) => [p.uid, p]));
  const works = solved.settled && !solved.short;
  const read = (from: string, pin: string): PinState | undefined => {
    const uid = boardOfCable(from);
    const item = items.get(placed.get(uid)?.item ?? '');
    if (!item) return undefined;
    if (pin === 'closed') return { on: hasContacts(item) && solved.closed(uid).length > 0 };
    if (pin.startsWith('closed:')) return { on: isClosed(hands.get(uid), item, pin.slice(7)) };
    if (!works) return undefined;
    if (pin === 'power') return { on: item.kind === 'board' ? runs(uid) : isFed(item, uid, solved) };
    if (item.category === 'power') {
      const light = supplyLight(item, placed.get(uid)!, pin, mean);
      if (light) return light;
    }
    if (pin === 'lit' && !item.pins.some((x) => x.id === 'A')) return mixed(COLOURS.map((id) => brightness(solved.light(uid, id) ?? 0)));
    const amps = solved.light(uid, pin === 'lit' ? 'A' : pin);
    if (amps !== undefined) return { on: amps > LIT_AMPS, level: brightness(amps), ...voltsOf(mean.volts(uid, pin)) };
    const p = item.pins.find((x) => x.id === pin);
    const volts = solved.volts(uid, pin);
    const asked = item.kind === 'board' && !runs(uid) ? undefined : hands.get(uid)?.pins?.[pin];
    if (volts === undefined) {
      // Pins without a wire do what was asked of them, there is nothing to work out.
      if (item.kind !== 'board' || !runs(uid)) return undefined;
      const logic = limitOf(item, 'logicVolts', p ? { pin: p } : {})?.value;
      if (isPulse(asked)) return { on: asked.duty > 0, level: Math.sqrt(asked.duty), ...voltsOf(logic && logic * asked.duty) };
      if (isFlat(asked)) return { on: asked.volts > 1, level: Math.sqrt(asked.volts / (logic || 3.3)), volts: asked.volts };
      if (asked) return { on: asked === 'high' || asked === 'up', ...voltsOf(asked === 'low' || asked === 'down' ? 0 : logic) };
      return p?.kind === 'rail' && p.volts !== undefined ? { on: true, volts: p.volts } : undefined;
    }
    const least = p && (p.kind === 'io' || p.kind === 'input') ? limitOf(item, 'inputHighVoltsMin', { pin: p })?.value : undefined;
    const shown = mean.volts(uid, pin) ?? volts;
    // A pin that switches too fast to see is on, however low its mean is.
    const on = isPulse(asked) && asked.hertz > FLICKERS ? asked.duty > 0 : volts >= (least ?? HIGH_VOLTS);
    return { on, volts: Math.abs(shown) < 5e-4 ? 0 : shown };
  };
  return { kind: 'simulation', read, wire: (id) => (works ? mean.wire(id) : undefined), subscribe: () => () => undefined };
}

const LIT_AMPS = 1e-4;
const brightness = (amps: number): number => (amps > LIT_AMPS ? Math.min(1, Math.sqrt(amps / 0.01)) : 0);

/** The legs of a part with three lights in one lens, and what the eye makes of them together. */
const COLOURS = ['R', 'G', 'B'];
function mixed(levels: readonly number[]): PinState {
  const level = Math.max(...levels);
  return { on: level > 0, level, ...(level && { color: levels.reduce((color, l) => color * 256 + Math.round((l / level) * 255), 0) }) };
}

/** Whether a contact is closed or the button of a pin on a board is held down. `name`: place in the list of contacts, or the pin. */
function isClosed(hand: Hands | undefined, item: Item, name: string): boolean {
  if (item.kind === 'board') return !!hand?.pressed?.includes(name);
  const closed = hand?.closed ?? [];
  return isTwoWay(item) ? (closed.length > 0) === (name === '1') : closed.includes(Number(name));
}

const voltsOf = (volts: number | undefined): { volts?: number } => (volts === undefined ? {} : { volts });

/** Whether a part gets about the voltage it needs. */
export function isFed(item: Item, uid: string, solved: Solved): boolean {
  const volts = fedVolts(item, uid, solved);
  return volts !== undefined && volts > 1 && volts >= 0.75 * (limitOf(item, 'supplyVoltsMin')?.value ?? 0);
}

/** Voltage between plus and minus of a part. */
export function fedVolts(item: Item, uid: string, solved: Solved): number | undefined {
  const [plus, minus] = (['supply', 'ground'] as const).map((kind) => item.pins.flatMap((p) => (p.kind === kind ? (solved.volts(uid, p.id) ?? []) : []))[0]);
  return plus === undefined || minus === undefined ? undefined : plus - minus;
}

export const withHands = (hands: AllHands, uid: string, change: Partial<Hands>): AllHands => new Map(hands).set(uid, { ...hands.get(uid), ...change });

export function withPin(hands: AllHands, uid: string, pin: string, state: PinHand | undefined): AllHands {
  const { [pin]: _, ...rest } = hands.get(uid)?.pins ?? {};
  return withHands(hands, uid, { pins: state ? { ...rest, [pin]: state } : rest });
}

/** Speed of `analogWrite` on this pin when the program sets none. */
export const pulseHertz = (item: Item, pin: string): number => {
  const p = item.pins.find((x) => x.id === pin);
  return limitOf(item, 'pwmHertz', p ? { pin: p } : {})?.value ?? 1000;
};

/** The pin as a program names it. Where D1 is not pin 1, the core of the board knows the name D1. */
export const pinInProgram = (item: Item, pin: string): string => pin.replace(/^(arduino|sparkfun)\//.test(item.id) ? /^D(?=\d)/ : /^(GPIO|IO|GP)(?=\d)/, '');

export function withContact(hands: AllHands, uid: string, contact: number, closed: boolean): AllHands {
  const rest = (hands.get(uid)?.closed ?? []).filter((c) => c !== contact);
  return withHands(hands, uid, { closed: closed ? [...rest, contact] : rest });
}

/** Holds the button of a pin on a board down or lets go of it. */
export function withPressed(hands: AllHands, uid: string, pin: string, down: boolean): AllHands {
  const rest = (hands.get(uid)?.pressed ?? []).filter((p) => p !== pin);
  return withHands(hands, uid, { pressed: down ? [...rest, pin] : rest });
}

/** Pins of a board a person wants to switch: those with a wire, and those that a light on the board follows. */
export function pinsToSet(item: Item, wired: (pin: string) => boolean): string[] {
  const lamps = new Set(itemLights(item).flatMap(({ signal }) => (signal?.includes(':') ? [signal.slice(signal.indexOf(':') + 1)] : [])));
  const inner = (item.internal ?? []).filter((id) => lamps.has(id));
  return [...item.pins.filter((p) => p.kind === 'io' && (wired(p.id) || lamps.has(p.id))).map((p) => p.id), ...inner];
}
