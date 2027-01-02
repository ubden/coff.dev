import { jobOf, limitOf, propOf, suppliesOf, type Item, type Text } from '@coff/catalog';
import { currentLimit, diodesOf, ledsOf } from './circuit.ts';
import { hasNames, lightKeys, tooMuch } from './lights.ts';
import { Equations } from './math.ts';
import { buildNets, buildPieces, pinKey, type Net } from './nets.ts';
import type { End, Items, Placed, Project } from './project.ts';

/**
 * `limited`: a supply that holds its current and lowers its voltage. `value` and `max` are the volts it gives and the ones it should.
 * `under` and `over`: an input of an amplifier is too near to ground or to the supply to be understood. `value` and `max` are its volts and where that begins.
 * `tripped`: a fuse that has got hot. `value` is what still flows, `max` what it holds.
 * `blown`: a fuse whose wire has melted. `value` is what flowed then, `max` what it is made for.
 * `weak`: a part whose supply is there but too low to work. `value` and `max` are the volts it gets and the ones it needs.
 * `cable`: a board takes more over its USB cable than the other end gives.
 * `pulse`: a light that is on for a part of the time gets too much in that part.
 */
export type Trouble = 'light' | 'pulse' | 'pin' | 'rail' | 'heat' | 'switch' | 'volts' | 'coil' | 'limited' | 'under' | 'over' | 'cable' | 'tripped' | 'blown' | 'weak';

const t = (tr: string, en: string): Text => ({ tr, en });
/** What is wrong and what to do. {0} is the pin, {1} and {2} are `value` and `max`. */
export const OVERLOAD: Record<Trouble, Text> = {
  light: t('LED yanar: içinden {1} mA geçiyor, en çok {2} mA dayanır. Önüne direnç koy ya da direnci büyüt.', 'The LED burns out: {1} mA flow through it, it survives {2} mA. Put a resistor in front of it or use a larger one.'),
  pulse: t('{0} ışığı sırası geldiğinde {1} mA alıyor, bu kadar kısa yanarken en çok {2} mA dayanır. Dirençleri büyüt.', 'Light {0} gets {1} mA when its turn comes; on for so short a time it survives {2} mA. Use larger resistors.'),
  pin: t('{0} pinine çok yük bindi: {1} mA, sınırı {2} mA.', 'Pin {0} carries too much: {1} mA, its limit is {2} mA.'),
  rail: t('{0} hattı yetmiyor: {1} mA isteniyor, en çok {2} mA verir.', 'The {0} line is too weak: {1} mA are needed, it gives {2} mA at most.'),
  heat: t('Fazla ısınıyor: {1} W, sınırı {2} W.', 'It gets too hot: {1} W, its limit is {2} W.'),
  switch: t('{0} bacağından {1} mA geçiyor, en çok {2} mA dayanır.', '{1} mA flow through leg {0}, it survives {2} mA.'),
  coil: t('Motor ısınır: {0} ucundan {1} mA geçiyor, bobini {2} mA için. Sürücünün akım ayarını düşür.', 'The motor gets hot: {1} mA flow through {0}, its coil is made for {2} mA. Turn the current of the driver down.'),
  volts: t('Gerilim fazla: {1} V geliyor, en çok {2} V ister.', 'Too many volts: it gets {1} V and takes {2} V at most.'),
  under: t('{0} bacağında {1} V var. Bu çip orada en az {2} V ister, daha azında sonucuna güvenilmez: gerçek devrede çıkışı ters davranabilir.', 'There are {1} V at {0}. This chip needs {2} V or more there; below that you cannot trust it: in a real circuit its output may do the opposite.'),
  over: t('{0} bacağında {1} V var. Bu çip orada en çok {2} V anlar, daha fazlasında sonucuna güvenilmez. Besleme gerilimini yükselt ya da girişi böl.', 'There are {1} V at {0}. This chip understands {2} V there at most; above that you cannot trust it. Raise the supply or divide the input.'),
  cable: t('Kart USB kablosundan {1} mA çekiyor, kaynağı en çok {2} mA verir. Çok akım isteyen parçayı ayrı bir pilden ya da adaptörden besle.', 'The board takes {1} mA over its USB cable, the other end gives {2} mA at most. Feed what needs that much from a battery or a supply of its own.'),
  tripped: t('Sigorta attı: {2} mA taşır, devre daha çoğunu istedi. Şimdi yalnız {1} mA geçiyor. Kısa devreyi gider ya da yükü azalt; gücü kesince soğur ve yeniden çalışır.', 'The fuse has tripped: it holds {2} mA, and the circuit wanted more. Only {1} mA flow now. Remove the short circuit or take some load away; without power it cools down and works again.'),
  blown: t('Sigorta attı: {2} mA’lik tel {1} mA ile eridi. Önce nedenini gider, sonra yeni bir sigorta tak.', 'The fuse has blown: its wire is made for {2} mA and melted at {1} mA. First remove the cause, then put in a new fuse.'),
  weak: t('Çalışmıyor: {0} ucuna {1} V geliyor, en az {2} V ister. Daha yüksek bir besleme bağla ya da beslemeye yük olan parçayı ayır.', 'It does not work: {0} gets {1} V and needs {2} V or more. Use a higher supply, or take the part away that pulls the supply down.'),
  limited: t('Akım sınırında: devre daha çok istiyor, bu yüzden {2} V yerine {1} V veriyor. Kısa devre yoksa sınırı büyüt.', 'At its current limit: the circuit wants more, so it gives {1} V instead of {2} V. If nothing is shorted, raise the limit.'),
};

export interface Overload {
  kind: Trouble;
  uid: string;
  /** Names of several pins with a plus between them where only their sum is too much. */
  pin?: string;
  value: number;
  max: number;
}

/** An overload in a sentence. */
export const overloadText = (o: Overload, lang: 'tr' | 'en'): string => {
  const round = (n: number) => (Math.abs(n) < 10 ? Math.round(n * 100) / 100 : Math.round(n)).toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
  return OVERLOAD[o.kind][lang].replace('{0}', o.pin ?? '').replace('{1}', round(o.value)).replace('{2}', round(o.max));
};

/** What flows in a circuit: at one moment or on average over a stretch of time. */
export interface Solved {
  /** False when no steady state was found; then nothing else is known. */
  settled: boolean;
  /** A supply that is shorted. Everything is off then. */
  short?: { uid: string; pin: string };
  /** Volts against ground; undefined where the pin hangs in the air. */
  volts(uid: string, pin: string): number | undefined;
  /** Amperes that flow into the item at this pin. */
  amps(uid: string, pin: string): number;
  /** The most amperes at this pin during that time, without the shortest peaks. */
  most(uid: string, pin: string): number;
  /** Amperes from the first end of a wire to the second. */
  wire(id: string): number;
  /** Amperes through one light of the item, by its name, by its plus leg or by its own minus leg. */
  light(uid: string, pin: string): number | undefined;
  /** Heat of an item. */
  watts(uid: string): number;
  /** Switched relay or closed contact. */
  closed(uid: string): readonly number[];
  overloads: Overload[];
  /** Items whose outputs are not worked out: chips and modules only count with the current they need. */
  skipped: string[];
}

/** So much above a limit still counts as reaching it. */
const TOLERATED = 1.02;

/** The mean of stretches of time of the same length, the latest one last. */
export function meanOf(list: readonly Solved[]): Solved {
  const last = list.at(-1)!;
  if (list.length < 2 || !last.settled || last.short) return last;
  const mean = (read: (s: Solved) => number | undefined): number | undefined => {
    const known = list.map(read).filter((x) => x !== undefined);
    return read(last) === undefined && known.length < list.length / 2 ? undefined : known.reduce((a, b) => a + b, 0) / known.length;
  };
  const worst = new Map<string, Overload>();
  // Capacitors that fill ask a supply for a lot, but only for a moment. That harms nothing.
  const lasts = (o: Overload) => (o.kind !== 'rail' && o.kind !== 'weak') || list.filter((s) => s.overloads.some((x) => x.kind === o.kind && x.uid === o.uid && x.pin === o.pin)).length >= list.length / 2;
  for (const one of list.flatMap((s) => s.overloads)) {
    // Nothing gets hot in the moment of one pulse: what counts is the mean.
    const o = one.kind === 'heat' ? { ...one, value: mean((s) => s.watts(one.uid))! } : one;
    if (o.kind === 'heat' && !(o.value > o.max * TOLERATED)) continue;
    const key = `${o.uid} ${o.kind} ${o.pin ?? ''}`;
    if (!(worst.get(key)?.value! >= o.value) && lasts(o)) worst.set(key, o);
  }
  return {
    ...last,
    volts: (uid, pin) => mean((s) => s.volts(uid, pin)),
    amps: (uid, pin) => mean((s) => s.amps(uid, pin))!,
    most: (uid, pin) => Math.max(...list.map((s) => s.most(uid, pin))),
    wire: (id) => mean((s) => s.wire(id))!,
    light: (uid, pin) => mean((s) => s.light(uid, pin)),
    watts: (uid) => mean((s) => s.watts(uid))!,
    overloads: [...worst.values()],
  };
}

/** Pins of a chip through which a load can draw its current: outputs, and legs that go either way. */
const CARRIES = new Set(['output', 'io', 'passive']);

/** Limits that the currents break. `warmth`: the heat of an item over a time in which it can get warm. */
export function overloadsOf(present: { placed: Placed; item: Item }[], solved: Solved, warmth: (uid: string) => number = solved.watts): Overload[] {
  const out: Overload[] = [];
  const check = (kind: Trouble, uid: string, value: number, max: number | undefined, pin?: string) => {
    if (max !== undefined && value > max * TOLERATED) out.push({ kind, uid, value, max, ...(pin === undefined ? {} : { pin }) });
  };
  for (const { placed, item } of present) {
    const { uid } = placed;
    const milliamps = (pin: string) => solved.most(uid, pin) * 1000;
    const lights = lightKeys(item);
    const burning = ledsOf(item).flatMap((pair, i) => {
      const pin = lights[i]!.find((p) => solved.light(uid, p) !== undefined);
      const much = pin === undefined ? undefined : tooMuch(item, placed, pair, milliamps(pin) / TOLERATED, Math.abs(solved.light(uid, pin)!) * 1000);
      return much ? [{ ...much, value: much.value * TOLERATED, uid, pin: pin! }] : [];
    });
    // Of many lights in rows and columns only the one that gets the most is worth a word.
    if (hasNames(item) && burning.length) out.push(burning.reduce((a, b) => (b.value / b.max > a.value / a.max ? b : a)));
    else out.push(...burning);
    const pairs = diodesOf(item);
    // A leg with several diodes carries the current of all of them. In a bridge every leg does, and its number holds for the whole.
    const alone = [...new Set(pairs.flat())].filter((id, _, all) => pairs.flat().filter((o) => o === id).length === 1 || all.every((o) => pairs.flat().filter((x) => x === o).length > 1));
    for (const id of alone) check('switch', uid, Math.abs(solved.amps(uid, id)) * 1000, limitOf(item, 'forwardMilliampsMax', placed)?.value, id);
    let together = 0;
    for (const p of item.pins) {
      const most = currentLimit({ placed, item, pin: p });
      if (most !== undefined && p.adjustable && 'prop' in p.adjustable) {
        const volts = propOf(item, placed.props, p.adjustable.prop) as number;
        const minus = item.pins.find((o) => o.kind === 'ground');
        const now = (solved.volts(uid, p.id) ?? 0) - ((minus && solved.volts(uid, minus.id)) ?? 0);
        if (Math.abs(solved.amps(uid, p.id)) * 1000 > most * 0.98 && now < volts * 0.98) out.push({ kind: 'limited', uid, value: now, max: volts, pin: p.id });
      } else if (p.kind === 'rail') check('rail', uid, milliamps(p.id), limitOf(item, 'railMilliampsMax', { pin: p })?.value, p.id);
      else if (item.kind === 'board' && p.kind === 'io') {
        const value = milliamps(p.id);
        together += value;
        check('pin', uid, value, limitOf(item, 'ioMilliampsMax', { pin: p })?.value ?? limitOf(item, 'ioMilliampsSafe', { pin: p })?.value, p.id);
      } else if (item.works && CARRIES.has(p.kind) && !p.functions?.includes('SINK')) check('pin', uid, milliamps(p.id), limitOf(item, 'ioMilliampsMax', { pin: p })?.value, p.id);
      // The screws for motors. Starting up takes more for a moment, which the drivers stand.
      if (item.kind === 'board' && p.kind === 'passive') check('switch', uid, Math.abs(solved.amps(uid, p.id)) * 1000, limitOf(item, 'switchMilliampsMax', { pin: p })?.value, p.id);
      if (item.works?.as === 'stepper' && item.works.pins?.coils?.includes(p.id)) check('coil', uid, milliamps(p.id), limitOf(item, 'supplyMilliamps', placed)?.value, p.id);
      if (p.functions?.includes('SINK') || (item.works?.as === 'thyristor' && p.id === item.works.pins?.anode) || (p.functions?.includes('BASE') && p.id === 'C')) check('switch', uid, milliamps(p.id), limitOf(item, 'switchMilliampsMax', placed)?.value, p.id);
    }
    const total = limitOf(item, 'ioMilliampsTotal', placed)?.value;
    if (total !== undefined && item.kind === 'part') for (const { pin, value } of throughSupply(item, uid, solved)) check('pin', uid, value, total, pin);
    // Hardly any board comes close, and this is asked many times a second.
    else if (total !== undefined && together > total) for (const { pin, value } of boardSums(item, uid, solved)) check('pin', uid, value, total, pin);
    if (item.works?.trips) {
      const [one, other] = item.pins.map((p) => solved.volts(uid, p.id));
      const amps = Math.abs(solved.amps(uid, item.pins[0]!.id));
      if (one !== undefined && other !== undefined && Math.abs(one - other) > 4 * amps * (propOf(item, placed.props, 'ohms') as number) + 0.01) out.push({ kind: 'tripped', uid, value: amps * 1000, max: item.works.trips.holds * 1000 });
    }
    const watts = wattsOf(item, uid, solved);
    if (watts !== undefined) check('heat', uid, warmth(uid), limitOf(item, 'powerWattsMax', placed)?.value);
    const top = limitOf(item, 'supplyVoltsMax', placed)?.value;
    const plus = item.kind === 'part' && item.category !== 'passive' ? (item.pins.find((p) => p.kind === 'supply') ?? (item.category === 'motor' ? item.pins[0] : undefined)) : undefined;
    const minus = plus && (item.pins.find((p) => p.kind === 'ground') ?? item.pins[1]);
    const [a, b] = [plus && solved.volts(uid, plus.id), minus && solved.volts(uid, minus.id)];
    if (a !== undefined && b !== undefined) check('volts', uid, Math.abs(a - b), top, plus!.id);
    out.push(...tooWeak(item, placed, solved));
    if (item.works?.reach && a !== undefined && b !== undefined && a - b >= (limitOf(item, 'supplyVoltsMin', placed)?.value ?? 1)) out.push(...misheard(item, uid, solved, a, b));
  }
  return out;
}

/** Below this share of its lowest supply a chip stands still. */
const STANDS = 0.85;
/** From here on a pin has a supply at all. */
const FED = 0.5;

/** A supply that is there but does not reach what the chip needs. Lights and motors only get weaker, they have no such line. */
function tooWeak(item: Item, placed: Placed, solved: Solved): Overload[] {
  if (item.kind !== 'part' || !item.works || item.works.spins || item.works.blinks) return [];
  const ground = item.pins.find((p) => p.kind === 'ground');
  const zero = ground && solved.volts(placed.uid, ground.id);
  if (zero === undefined) return [];
  return [...suppliesOf(item).needed, ...item.pins.filter((p) => (p.ownSupply && p.limits?.supplyVoltsMin) || (item.works?.as === 'relays' && jobOf(item.works!, 'power').includes(p.id)))].flatMap((p) => {
    const volts = (solved.volts(placed.uid, p.id) ?? zero) - zero;
    const least = limitOf(item, 'supplyVoltsMin', { ...placed, pin: p })?.value ?? 0;
    return volts > FED && volts < STANDS * least ? [{ kind: 'weak' as const, uid: placed.uid, pin: p.label ?? p.id, value: volts, max: least }] : [];
  });
}

/** Inputs that an amplifier does not understand. A comparator is still right while one of the two is where it should be. */
function misheard(item: Item, uid: string, solved: Solved, supply: number, ground: number): Overload[] {
  const { works } = item as { works: NonNullable<Item['works']> };
  const [low, high] = [ground + works.reach![0], supply - works.reach![1]];
  const wrong = (pin: string | undefined): Overload | undefined => {
    const volts = pin === undefined ? undefined : solved.volts(uid, pin);
    if (volts === undefined || (volts > low - 0.05 && volts < high + 0.05)) return undefined;
    return { kind: volts < low ? 'under' : 'over', uid, pin: pin!, value: volts - ground, max: (volts < low ? low : high) - ground };
  };
  const minus = jobOf(works, 'minus');
  return jobOf(works, 'plus').flatMap((pin, i) => {
    const found = wrong(pin);
    return found && (works.as === 'amplifiers' || wrong(minus[i])) ? [found] : [];
  });
}

/** What the outputs of a chip give together flows through its supply leg, what they take through its ground leg. Means, because lights that take turns never load a chip together. */
const throughSupply = (item: Item, uid: string, solved: Solved): { pin: string; value: number }[] =>
  item.pins.filter((p) => p.kind === 'supply' || p.kind === 'ground').map((p) => ({ pin: p.id, value: Math.abs(solved.amps(uid, p.id)) * 1000 }));

/** What the pins of a board give together, and what they take. */
function boardSums(item: Item, uid: string, solved: Solved): { pin: string; value: number }[] {
  const pins = item.pins.filter((p) => p.kind === 'io');
  return [1, -1].map((way) => {
    const loaded = pins.map((p) => ({ pin: p.id, value: solved.amps(uid, p.id) * way * 1000 })).filter(({ value }) => value > 1);
    return { pin: loaded.map((l) => l.pin).join(' + '), value: loaded.reduce((sum, l) => sum + l.value, 0) };
  });
}

/** Heat of a part whose currents are all known. */
export function wattsOf(item: Item, uid: string, solved: Solved): number | undefined {
  if (item.kind === 'board' || item.category === 'breadboard' || item.pins.some((p) => p.kind === 'rail' && !item.pins.some((o) => o.kind === 'supply'))) return undefined;
  if (item.pins.some((p) => Math.abs(solved.amps(uid, p.id)) >= 1e-9 && solved.volts(uid, p.id) === undefined)) return undefined;
  return solved.watts(uid);
}

/** Shares the current of a net among its wires. Wires side by side carry the same. */
export function wireAmps(project: Project, items: Items, nets: Net[], into: (uid: string, pin: string) => number): Solved['wire'] {
  let made: Map<string, number> | undefined;
  return (id) => {
    made ??= share();
    return made.get(id) ?? 0;
  };
  function share(): Map<string, number> {
    const pieces = buildPieces(project, items);
    const out = new Map<string, number>();
    const all = buildNets(project, items);
    const byNet = new Map<Net, { id: string; ends: [End, End] }[]>();
    for (const w of project.wires) {
      const net = all.of(...w.from);
      if (net) byNet.set(net, [...(byNet.get(net) ?? []), { id: w.id, ends: [w.from, w.to] }]);
    }
    for (const net of nets) {
      const wires = byNet.get(net);
      if (!wires) continue;
      const spots = new Map<string, number>();
      const spot = ([uid, pin]: End): number => {
        const piece = pieces.of(uid, pin);
        const key = piece ? `#${piece.id}` : pinKey(uid, pin);
        if (!spots.has(key)) spots.set(key, spots.size);
        return spots.get(key)!;
      };
      const ends = wires.map((w) => w.ends.map(spot) as [number, number]);
      const wants: number[] = [];
      for (const c of net.contacts) {
        const amps = into(c.placed.uid, c.pin.id);
        if (amps) {
          const at = spot([c.placed.uid, c.pin.id]);
          wants[at] = (wants[at] ?? 0) + amps;
        }
      }
      const n = spots.size;
      const m = new Equations(n);
      ends.forEach(([a, b]) => {
        if (a === b) return;
        m.row(a)[a]!++;
        m.row(b)[b]!++;
        m.row(a)[b]!--;
        m.row(b)[a]!--;
      });
      for (let i = 0; i < n; i++) m.row(i)[n] = -(wants[i] ?? 0);
      // The first spot is the zero.
      m.row(0).fill(0);
      m.row(0)[0] = 1;
      const x = new Float64Array(n);
      const fine = m.solve(x);
      wires.forEach((w, i) => out.set(w.id, fine ? x[ends[i]![0]]! - x[ends[i]![1]]! : 0));
    }
    return out;
  }
}
