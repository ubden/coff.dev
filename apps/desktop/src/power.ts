import { itemLights, limitOf, type Item } from '@coff/catalog';
import { hasContacts, isTwoWay, type Hands, type Items, type PinSource, type PinState, type Placed, type Project, type Solved } from '@coff/project';

export type AllHands = ReadonlyMap<string, Hands>;

/** Volts from which a pin counts as 1 where the maker names no level. */
const HIGH_VOLTS = 2;

/** What the circuit does with power on, for the drawing. Everything is worked out, nothing is made up. */
export function powerSource(project: Project, items: Items, hands: AllHands, solved: Solved): PinSource {
  const placed = new Map(project.items.map((p) => [p.uid, p]));
  const on = solved.settled && !solved.short;
  const read = (uid: string, pin: string): PinState | undefined => {
    const item = items.get(placed.get(uid)?.item ?? '');
    if (!item) return undefined;
    if (pin === 'closed') return { on: hasContacts(item) && solved.closed(uid).length > 0 };
    if (!on) return undefined;
    if (pin === 'power') return { on: item.kind === 'board' || isFed(item, uid, solved) };
    const amps = solved.light(uid, pin === 'lit' ? 'A' : pin);
    if (amps !== undefined) return { on: amps > 1e-4, level: Math.min(1, Math.sqrt(Math.max(0, amps) / 0.01)), ...voltsOf(solved.volts(uid, pin)) };
    const p = item.pins.find((x) => x.id === pin);
    const volts = solved.volts(uid, pin);
    if (volts === undefined) {
      // Pins without a wire do what was asked of them, there is nothing to work out.
      if (item.kind !== 'board') return undefined;
      const asked = hands.get(uid)?.pins?.[pin];
      const logic = limitOf(item, 'logicVolts', p ? { pin: p } : {})?.value;
      if (asked) return { on: asked !== 'low', ...voltsOf(asked === 'low' ? 0 : logic) };
      return p?.kind === 'rail' && p.volts !== undefined ? { on: true, volts: p.volts } : undefined;
    }
    const least = p && (p.kind === 'io' || p.kind === 'input') ? limitOf(item, 'inputHighVoltsMin', { pin: p })?.value : undefined;
    return { on: volts >= (least ?? HIGH_VOLTS), volts: Math.abs(volts) < 5e-4 ? 0 : volts };
  };
  return { kind: 'simulation', read, wire: (id) => (on ? solved.wire(id) : undefined), subscribe: () => () => undefined };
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

export function withPin(hands: AllHands, uid: string, pin: string, state: 'high' | 'low' | 'up' | undefined): AllHands {
  const { [pin]: _, ...rest } = hands.get(uid)?.pins ?? {};
  return withHands(hands, uid, { pins: state ? { ...rest, [pin]: state } : rest });
}

export function withContact(hands: AllHands, uid: string, contact: number, closed: boolean): AllHands {
  const rest = (hands.get(uid)?.closed ?? []).filter((c) => c !== contact);
  return withHands(hands, uid, { closed: closed ? [...rest, contact] : rest });
}

/** What a click on a part in the drawing does: a button or a switch changes over. */
export function clicked(hands: AllHands, placed: Placed, item: Item): AllHands {
  if (!hasContacts(item) || (item.contacts!.length > 1 && !isTwoWay(item))) return hands;
  const contact = isTwoWay(item) ? 1 : 0;
  return withContact(hands, placed.uid, contact, !hands.get(placed.uid)?.closed?.includes(contact));
}

/** Pins of a board a person wants to switch: those with a wire, and those that a light on the board follows. */
export function pinsToSet(item: Item, wired: (pin: string) => boolean): string[] {
  const lamps = new Set(itemLights(item).flatMap(({ signal }) => (signal?.includes(':') ? [signal.slice(signal.indexOf(':') + 1)] : [])));
  const inner = (item.internal ?? []).filter((id) => lamps.has(id));
  return [...item.pins.filter((p) => p.kind === 'io' && (wired(p.id) || lamps.has(p.id))).map((p) => p.id), ...inner];
}
