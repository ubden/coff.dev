import { byFileName, type ProgramFile } from './files.ts';
import type { Placed, Project } from './project.ts';

// The circuit and the programs go back apart from each other: who takes back a wire does not lose what was written since. What is typed in
// the code window has its steps there, letter by letter, so the project only notes the other changes of a program: files, language, libraries.

/** One change: how all was, and how it became. */
export interface Step {
  before: Project;
  after: Project;
  /** Steps of the same group in a row are one. */
  group?: string;
}

export interface Track {
  past: Step[];
  future: Step[];
}

export type Lane = 'circuit' | 'program';

export interface Lanes extends Record<Lane, Track> {
  now: Project;
}

const DEPTH = 200;
/** What of a board is its program. */
const PROGRAM: readonly (keyof Placed)[] = ['code', 'files', 'language'];
/** What a board or a card wrote itself while the power was on. No step brings back what it was before. */
const MEMORY: readonly (keyof Placed)[] = ['kept'];

export const startLanes = (now: Project): Lanes => ({ now, circuit: { past: [], future: [] }, program: { past: [], future: [] } });

export const same = (a: unknown, b: unknown): boolean => a === b || (typeof a === 'object' && typeof b === 'object' && a !== null && b !== null && JSON.stringify(a) === JSON.stringify(b));

/** Whether two things are the same but for some of their fields. */
const sameBut = (a: object, b: object, but: readonly string[]): boolean =>
  a === b || [...new Set([...Object.keys(a), ...Object.keys(b)])].every((k) => but.includes(k) || same(a[k as keyof typeof a], b[k as keyof typeof b]));

/** The same but for the programs. */
export const sameCircuit = (a: Project, b: Project): boolean =>
  sameBut(a, b, ['items', 'libraries']) && a.items.length === b.items.length && a.items.every((p, i) => p.uid === b.items[i]!.uid && sameBut(p, b.items[i]!, [...PROGRAM, ...MEMORY]));

const samePrograms = (a: Project, b: Project): boolean => same(a.libraries, b.libraries) && a.items.every((p, i) => p === b.items[i] || PROGRAM.every((k) => same(p[k], b.items[i]?.[k])));

/** Notes a change. `typed`: it comes letter by letter out of an editor that has steps of its own. */
export function addStep(lanes: Lanes, next: Project, group = '', typed = false): Lanes {
  const { now } = lanes;
  if (next === now) return lanes;
  const lane: Lane = sameCircuit(now, next) ? 'program' : 'circuit';
  if (lane === 'program' && (typed || samePrograms(now, next))) return { ...lanes, now: next };
  const { past } = lanes[lane];
  const last = past.at(-1);
  const joins = group !== '' && last?.group === group && last.after === now;
  const step: Step = { before: joins ? last.before : now, after: next, ...(group && { group }) };
  return { ...lanes, now: next, [lane]: { past: [...(joins ? past.slice(0, -1) : past), step].slice(-DEPTH), future: [] } };
}

/** The pieces of a program: its text, its language, and each of its files. */
export function pieces(p: Placed | undefined): Map<string, unknown> {
  const all = new Map<string, unknown>(p?.files?.map((f) => [`/${f.name}`, f]));
  if (p?.code !== undefined) all.set('code', p.code);
  if (p?.language !== undefined) all.set('language', p.language);
  return all;
}

export const written = (all: ReadonlyMap<string, unknown>): Partial<Placed> => {
  const files = [...all].flatMap(([key, f]) => (key.startsWith('/') ? [f as ProgramFile] : [])).sort(byFileName);
  const [code, language] = [all.get('code'), all.get('language')];
  return { ...(code !== undefined && { code: code as string }), ...(files.length && { files }), ...(language !== undefined && { language: language as NonNullable<Placed['language']> }) };
};

/** The pieces of `all`, those that differ between `a` and `b` taken from `source`. `but`: some of them stay as they are. */
function mixed(all: Placed, a: Placed | undefined, b: Placed | undefined, source: Placed | undefined, but: (key: string, has: unknown) => boolean = () => false): Partial<Placed> {
  const [has, one, two, want] = [pieces(all), pieces(a), pieces(b), pieces(source)];
  for (const key of new Set([...one.keys(), ...two.keys()])) {
    if (same(one.get(key), two.get(key)) || but(key, has.get(key))) continue;
    if (want.has(key)) has.set(key, want.get(key));
    else has.delete(key);
  }
  return written(has);
}

const without = (p: Placed, fields: readonly (keyof Placed)[]): Placed => Object.fromEntries(Object.entries(p).filter(([k]) => !fields.includes(k as keyof Placed))) as unknown as Placed;
const only = (p: Placed, fields: readonly (keyof Placed)[]): Partial<Placed> => Object.fromEntries(Object.entries(p).filter(([k]) => fields.includes(k as keyof Placed)));

const byUid = (p: Project) => new Map(p.items.map((i) => [i.uid, i]));

/** The project after a step is walked from one of its ends to the other. */
function walked(now: Project, from: Project, to: Project, lane: Lane): Project {
  // A step of the circuit brings a program back only where nobody wrote on since.
  const sure = lane === 'program';
  const [here, was, will] = [byUid(now), byUid(from), byUid(to)];
  const frame = lane === 'program' ? now : to;
  const items = frame.items.map((p): Placed => {
    const mine = here.get(p.uid);
    // What was taken away comes back whole.
    if (!mine) return p;
    // A card that keeps what programs write on it has files of its own by now.
    const memory = p.keeps && mine.keeps ? [...MEMORY, 'stored' as const] : MEMORY;
    const old = pieces(was.get(p.uid));
    const words = mixed(mine, was.get(p.uid), will.get(p.uid), will.get(p.uid), (key, has) => !sure && !same(has, old.get(key)));
    return { ...without(p, [...PROGRAM, ...memory]), ...words, ...only(mine, memory) };
  });
  // How the oscilloscope is set belongs to no step.
  const { libraries: _, scope: __, ...rest } = frame;
  const libraries = same(from.libraries, to.libraries) || (!sure && !same(now.libraries, from.libraries)) ? now.libraries : to.libraries;
  return { ...rest, items, ...(libraries && { libraries }), ...(now.scope && { scope: now.scope }) };
}

/** One end of a step that is being left, with what was written since in the pieces that the step is about. So nothing is lost on the way back. */
function left(now: Project, end: Project, other: Project): Project {
  const [here, across] = [byUid(now), byUid(other)];
  const items = end.items.map((p): Placed => {
    const mine = here.get(p.uid);
    if (!mine) return p;
    // The step brought it, or takes it away. So it has to carry all that it has now.
    if (!across.has(p.uid)) return { ...without(p, [...PROGRAM, ...MEMORY]), ...only(mine, [...PROGRAM, ...MEMORY]) };
    return { ...without(p, PROGRAM), ...mixed(p, p, across.get(p.uid), mine) };
  });
  const { libraries, ...rest } = end;
  const kept = same(libraries, other.libraries) ? libraries : now.libraries;
  return { ...rest, items, ...(kept && { libraries: kept }) };
}

/** Goes back by so many steps of one lane. The steps are kept for the way forward, with all that was written since. */
export function goBack(lanes: Lanes, lane: Lane, times = 1): Lanes {
  for (; times > 0; times--) {
    const { past, future } = lanes[lane];
    const last = past.at(-1);
    if (!last) break;
    const now = walked(lanes.now, last.after, last.before, lane);
    lanes = { ...lanes, now, [lane]: { past: past.slice(0, -1), future: [{ before: last.before, after: left(lanes.now, last.after, last.before) }, ...future] } };
  }
  return lanes;
}

/** The same in the other direction. */
export function goOn(lanes: Lanes, lane: Lane, times = 1): Lanes {
  for (; times > 0; times--) {
    const { past, future } = lanes[lane];
    const [next, ...rest] = future;
    if (!next) break;
    const now = walked(lanes.now, next.before, next.after, lane);
    lanes = { ...lanes, now, [lane]: { past: [...past, { before: left(lanes.now, next.before, next.after), after: next.after }], future: rest } };
  }
  return lanes;
}

/** Changes that are no step at all, such as what a board saved while it ran. */
export const quietly = (lanes: Lanes, now: Project): Lanes => (now === lanes.now ? lanes : { ...lanes, now });
