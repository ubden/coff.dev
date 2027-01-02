import { itemLights, limitOf, type Item } from '@coff/catalog';
import { supplyLight } from './faces.ts';
import { boardOfCable, hasContacts, isFed, isFlat, isHigh, isPulse, isTwoWay, litFrom, readLight, type AllHands, type Hands, type Items, type PinHand, type PinSource, type PinState, type Project, type Solved } from '@coff/project';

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
    if (item.works?.as === 'solenoid' && pin === 'closed:0') return { on: solved.closed(uid).length > 0 };
    if (pin.startsWith('closed:')) return { on: isClosed(hands.get(uid), item, pin.slice(7)) };
    if (!works) return undefined;
    if (pin === 'power') return { on: item.kind === 'board' ? runs(uid) : isFed(item, uid, solved) };
    if (item.category === 'power') {
      const light = supplyLight(item, placed.get(uid)!, pin, mean);
      if (light) return light;
    }
    const one = pin === 'lit' && item.pins.some((x) => x.id === 'A') ? 'A' : pin;
    const light = readLight((key) => solved.light(uid, key), one);
    const least = Math.min(LIT_AMPS, litFrom(item));
    if (light?.parts || one === 'lit') return mixed((light?.parts ?? [0]).map((amps) => brightness(amps, least)));
    if (light) return { on: light.amps > least, level: brightness(light.amps, least), ...voltsOf(mean.volts(uid, pin)) };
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
    const shown = mean.volts(uid, pin) ?? volts;
    // A pin that switches too fast to see is on, however low its mean is.
    const fast = isPulse(asked) && asked.hertz > FLICKERS;
    const on = fast ? asked.duty > 0 : isHigh(item, pin, volts);
    return { on, ...(fast && { level: Math.sqrt(asked.duty) }), volts: Math.abs(shown) < 5e-4 ? 0 : shown };
  };
  return { kind: 'simulation', read, wire: (id) => (works ? mean.wire(id) : undefined), subscribe: () => () => undefined };
}

const LIT_AMPS = 1e-4;
const brightness = (amps: number, least: number): number => (amps > least ? Math.min(1, Math.sqrt(amps / 0.01)) : 0);

/** What the eye makes of two or three colors in one lens. */
function mixed(levels: readonly number[]): PinState {
  const level = Math.max(...levels);
  return { on: level > 0, level, ...(level && { color: levels.reduce((color, l) => color * 256 + Math.round((l / level) * 255), 0) }) };
}

/** Whether a contact is closed, or the button or the pad of a pin on a board is held. `name`: place in the list of contacts, or the pin. */
function isClosed(hand: Hands | undefined, item: Item, name: string): boolean {
  if (item.kind === 'board') return !!hand?.pressed?.includes(name) || !!hand?.touched?.includes(name);
  const closed = hand?.closed ?? [];
  return isTwoWay(item) ? (closed.length > 0) === (name === '1') : closed.includes(Number(name));
}

const voltsOf = (volts: number | undefined): { volts?: number } => (volts === undefined ? {} : { volts });

/** Fields of a touch sensor with a finger on them. */
export const fieldsOf = (mine: Hands | undefined, sense: string): readonly number[] => (mine?.fingers?.length ? mine.fingers : mine?.sense?.[sense] ? [mine.sense[sense]] : []);
/** Puts a finger on a field or takes it away. The others stay. */
export function withField(hands: AllHands, uid: string, sense: string, field: number, down: boolean): AllHands {
  const mine = hands.get(uid);
  const fingers = [...fieldsOf(mine, sense).filter((f) => f !== field), ...(down ? [field] : [])];
  return withHands(hands, uid, { fingers, sense: { ...mine?.sense, [sense]: fingers.at(-1) ?? 0 } });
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

/** Lays a finger on a pad of a board that feels one, or takes it away. */
export function withTouched(hands: AllHands, uid: string, pin: string, there: boolean): AllHands {
  const rest = (hands.get(uid)?.touched ?? []).filter((p) => p !== pin);
  return withHands(hands, uid, { touched: there ? [...rest, pin] : rest });
}

/** Pins of a board a person wants to switch: those with a wire, and those that a light on the board follows. */
export function pinsToSet(item: Item, wired: (pin: string) => boolean): string[] {
  const lamps = new Set(itemLights(item).flatMap(({ signal }) => (signal?.includes(':') ? [signal.slice(signal.indexOf(':') + 1)] : [])));
  const inner = (item.internal ?? []).filter((id) => lamps.has(id));
  return [...item.pins.filter((p) => p.kind === 'io' && (wired(p.id) || lamps.has(p.id))).map((p) => p.id), ...inner];
}
