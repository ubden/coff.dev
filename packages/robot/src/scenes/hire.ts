import { itemLights, itemScreens, jobOf, type Item, type SenseName, type Text } from '@coff/catalog';
import { hasContacts, isKnob, isRelay, itemGrips, type Hired, type Items, type Placed, type Project, type Scene } from '@coff/project';
import type { Mount } from './pieces.ts';

/** What a part can do in a place. */
export type Skill =
  /** Goes to an angle. */
  | 'servo'
  /** Turns slowly and strongly: a motor with gears, a step motor, a servo that turns without end. */
  | 'motor'
  /** Turns quickly and has little strength. */
  | 'fan'
  | 'pump'
  | 'relay'
  /** A rod that a coil pulls in. */
  | 'coil'
  | 'light'
  /** Shows words, numbers or pictures. */
  | 'screen'
  | 'sound'
  | 'button'
  | 'keypad'
  | 'knob'
  /** Notices a magnet. */
  | 'reed'
  /** Gives the current that the light makes. */
  | 'solar'
  | SenseName;

export type Tone = 'red' | 'yellow' | 'green' | 'blue' | 'white';

/** Something to do in a place, for which a part of the circuit is wanted. */
export interface Job {
  id: string;
  name: Text;
  /** Who can do it, the best first. */
  takes: readonly Skill[];
  at: Mount;
  /** A light of this color is wanted. */
  tone?: Tone;
  /** It lies in water, where a sensor for the air would break. */
  wet?: true;
}

/** A job in few words. */
export const job = (id: string, tr: string, en: string, takes: readonly Skill[], at: Mount['at'], faces: Mount['faces'], more: Partial<Mount> & { tone?: Tone; wet?: true } = {}): Job => {
  const { tone, wet, ...mount } = more;
  return { id, name: { tr, en }, takes, at: { at, faces, ...mount }, ...(tone && { tone }), ...(wet && { wet }) };
};

/** A part, and one of the things that it can do. */
export interface Worker extends Hired {
  item: Item;
  skill: Skill;
  tone?: Tone;
  /** It already switches something in the circuit itself. */
  busy?: true;
}

/** All jobs of a place, and who does them. */
export type Crew = ReadonlyMap<string, Worker>;

/** More lights than this are a display or a strip, and no lamps that stand for themselves. */
const LAMPS = 4;
/** A motor that is quicker than this has no gears. */
const QUICKEST = 1000;
const MAGNETS: ReadonlySet<SenseName> = new Set<SenseName>(['field']);
/** Nothing that a place could know about. */
const OWN: ReadonlySet<string> = new Set(['load', 'amps', 'notches', 'keys', 'pads', 'remote', 'gesture', 'across', 'along', 'pulse', 'oxygen', 'sky', 'latitude', 'longitude']);

const isPump = (item: Item): boolean => item.category === 'motor' && !!item.aliases?.includes('water pump');
export const isMagnetic = (item: Item): boolean => hasContacts(item) && !!item.aliases?.some((a) => /\b(reed|magnet)/i.test(a));

/** The name of a color that a light shines in. Undefined for one that can have any. */
function toneOf(color: string): Tone | undefined {
  const [r, g, b] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16)) as [number, number, number];
  const most = Math.max(r, g, b);
  if (Math.min(r, g, b) > 0.75 * most) return 'white';
  if (b === most) return 'blue';
  if (g === most) return 'green';
  return g > 0.55 * most ? 'yellow' : 'red';
}

/** The lamps of a part that a person looks at, without the small ones that only tell that it has power. */
export const lampsOf = (item: Item, props: Placed['props']): ReturnType<typeof itemLights> =>
  item.category === 'led' || item.category === 'module' || item.category === 'display' ? itemLights(item, props).filter((l) => l.r >= 1.4 && l.signal && l.signal !== 'power' && !l.to) : [];

/** Each thing that this part could do in a place. */
export function skillsOf({ uid, props }: Placed, item: Item): Worker[] {
  const all: Worker[] = [];
  const can = (skill: Skill, more: Partial<Worker> = {}) => all.push({ uid, item, skill, ...more });
  const { works, category } = item;
  if (item.kind === 'board' || category === 'breadboard') return all;
  if (isPump(item)) can('pump');
  else if (works?.as === 'servo') can('servo');
  else if (works?.as === 'stepper' || works?.as === 'servo-endless') can('motor');
  else if (works?.as === 'motor') can((works.spins?.at(-1)?.[1] ?? Infinity) <= QUICKEST ? 'motor' : 'fan');
  else if (works?.as === 'solenoid') can('coil');
  else if (works?.as === 'solar') can('solar');
  else if (category === 'sound' && !/amplifiers|dfplayer/.test(works?.as ?? '')) can('sound');
  const relays = relaysOf(item);
  relays.forEach((_, no) => can('relay', relays.length > 1 ? { no } : {}));
  const lamps = lampsOf(item, props);
  if (lamps.length > LAMPS) can(works?.as === 'ws2812' || works?.as === 'apa102' ? 'light' : 'screen');
  else if (!relays.length) lamps.forEach(({ color }, no) => can('light', { ...(lamps.length > 1 && { no }), ...withTone(works?.as === 'ws2812' || works?.as === 'apa102' || (category === 'led' && item.pins.length > 3) ? undefined : toneOf(color)) }));
  if (itemScreens(item, props).length || (category === 'display' && !lamps.length)) can('screen');
  if (isMagnetic(item)) can('reed');
  else if (isKnob(item)) can('knob');
  else if (hasContacts(item) && category === 'switch') {
    const pressed = itemGrips(item, props).filter((g) => g.does === 'press' && g.contact !== undefined);
    if (pressed.length >= 8) can('keypad');
    else pressed.forEach((g) => can('button', pressed.length > 1 ? { no: g.contact! } : {}));
  }
  for (const { id } of item.senses ?? []) if (!OWN.has(id)) can(MAGNETS.has(id) ? 'reed' : id);
  const varies = item.varies?.steps;
  if (varies?.some((s) => s.lux !== undefined)) can('lux');
  else if (varies?.some((s) => warmthOf(s.label.en) !== undefined)) can('celsius');
  return all;
}
/** The temperature in the words of a step: "25 °C". */
export const warmthOf = (label: string): number | undefined => {
  const found = /(-?\d+) ?°C/.exec(label)?.[1];
  return found === undefined ? undefined : Number(found);
};

/** Where a part whose resistance follows the warmth stands between its steps. */
export function shareOfWarmth(steps: readonly { label: { en: string } }[], celsius: number): number {
  const known = steps.map((s) => warmthOf(s.label.en) ?? 0);
  let i = 0;
  while (i < known.length - 2 && celsius > known[i + 1]!) i++;
  return Math.max(0, Math.min(1, (i + (celsius - known[i]!) / (known[i + 1]! - known[i]!)) / (known.length - 1)));
}

const withTone = (tone: Tone | undefined): { tone?: Tone } => (tone ? { tone } : {});

/** The pins that each relay of a part joins: the common one, and those that it goes to. */
function relaysOf(item: Item): { root: string; ways: readonly string[] }[] {
  const { works, contacts } = item;
  if (works?.as === 'relays') return jobOf(works, 'common').map((root, i) => ({ root, ways: ['rest', 'way'].map((job) => jobOf(works, job)[i]!) }));
  return isRelay(item) ? [{ root: contacts![0]![0], ways: contacts!.map(([, b]) => b) }] : [];
}

/** Relays whose contacts already lead to something in the circuit: what they switch does the job itself. */
function busy(project: Project, { uid, item }: Worker, no = 0): boolean {
  const { root, ways } = relaysOf(item)[no]!;
  const used = (pin: string) => project.wires.some((w) => [w.from, w.to].some((e) => e[0] === uid && e[1] === pin));
  return used(root) && ways.some(used);
}

/** Everybody in the circuit who could do something in a place. */
export function workersOf(project: Project, items: Items): Worker[] {
  return project.items.flatMap((placed) => {
    const item = items.get(placed.item);
    if (!item) return [];
    return skillsOf(placed, item).map((w) => (w.skill === 'relay' && busy(project, w, w.no) ? { ...w, busy: true as const } : w));
  });
}

const same = (a: Hired, b: Hired): boolean => a.uid === b.uid && (a.no ?? 0) === (b.no ?? 0);
/** How well a part is suited: a small number is good. A relay switches a lamp only when no heater, fan or pump wants it. */
const farOf = (job: Job, w: Worker): number => (w.skill === 'relay' && job.takes[0] === 'light' ? 9 : job.takes.indexOf(w.skill));
/** A lamp that can have any color does for each of them. */
const suits = (job: Job, w: Worker): boolean => job.takes.includes(w.skill) && !(w.skill === 'light' && job.tone && w.tone && w.tone !== 'white' && w.tone !== job.tone) && !(job.wet && w.item.senses?.some((s) => s.id === 'humidity'));

/** Gives the jobs of a place to the parts of a circuit: first those that the person gave away, then the rest by what the parts can do. */
export function hire(jobs: readonly Job[], workers: readonly Worker[], given: Scene['jobs'] = {}): Crew {
  const crew = new Map<string, Worker>();
  const taken: Hired[] = [];
  const put = (job: Job, w: Worker, flipped?: true) => {
    crew.set(job.id, flipped ? { ...w, flipped } : w);
    taken.push(w);
  };
  for (const job of jobs) {
    const wish = given[job.id];
    const w = wish && workers.filter((w) => same(w, wish) && job.takes.includes(w.skill)).sort((a, b) => job.takes.indexOf(a.skill) - job.takes.indexOf(b.skill))[0];
    if (w) put(job, w, wish.flipped);
  }
  const open = jobs.filter((job) => given[job.id] !== null && !crew.has(job.id));
  const pairs = open.flatMap((job, i) => workers.flatMap((w, k) => (w.busy || !suits(job, w) ? [] : [{ job, w, far: farOf(job, w), i, k }])));
  pairs.sort((a, b) => a.far - b.far || a.i - b.i || a.k - b.k);
  for (const { job, w } of pairs) if (!crew.has(job.id) && !taken.some((t) => same(t, w))) put(job, w);
  return crew;
}

/** The supply and the ground of a motor, or the two legs of anything else with two. */
export const endsOf = ({ item }: Worker): readonly [plus: string, minus: string] | undefined => {
  const of = (job: string) => item.works && jobOf(item.works, job)[0];
  const plus = of('plus') ?? item.pins.find((p) => p.id === '+')?.id;
  const minus = of('minus') ?? item.pins.find((p) => p.id === '-')?.id;
  return plus !== undefined && minus !== undefined ? [plus, minus] : undefined;
};
