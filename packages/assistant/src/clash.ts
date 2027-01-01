import type { End, Items, Placed, Project } from '@coff/project';
import { Called } from '@coff/project';
import { OWN, type Lang } from '@coff/catalog';
import type { Change } from './build.ts';
import type { ChipWish } from './chip.ts';
import { Wrong } from './wrong.ts';

/** Where one more wire does no harm. */
const SHARED = new Set(['ground', 'supply', 'rail']);

/** The wires at a pin, or at any pin of a part. */
const wiresAt = (project: Project, uid: string, pin?: string): string =>
  project.wires
    .filter((w) => [w.from, w.to].some((e) => e[0] === uid && (pin === undefined || e[1] === pin)))
    .map((w) => [w.from.join('.'), w.to.join('.')].sort().join('-'))
    .sort()
    .join();

/** What a chip of the project is made of, to see whether it is still the same. */
export const chipText = (project: Project, name: string): string | undefined => (project.chips && Object.hasOwn(project.chips, name) ? JSON.stringify(project.chips[name]) : undefined);

/** The program of a board with all its files, to see whether it is still the same. */
export const programOf = ({ code = '', files = [] }: Pick<Placed, 'code' | 'files'>): string => (files.length ? JSON.stringify([code, ...files.map((f) => [f.name, f.text])]) : code);

const settings = ({ at: _, rot: __, ...rest }: Placed): string => JSON.stringify(rest);

/**
 * The person goes on working while the model thinks. A change that would undo something of the person is refused, and the model has to look again.
 * `seen` is the circuit as the model knows it, `programs` holds what it read or wrote itself. What the change does not touch may be different.
 */
export function guard(wish: Change, seen: Project | undefined, now: Project, programs: ReadonlyMap<string, string>, items: Items, lang: Lang): void {
  const called = new Called(now, items, lang);
  const other = new Set<string>();
  const unread = new Set<string>();
  const place = (project: Project | undefined, uid: string) => project?.items.find((p) => p.uid === uid);

  for (const [word, given] of Object.entries(wish.parts ?? {})) {
    const uid = called.part(word);
    const is = uid === undefined ? undefined : place(now, uid);
    if (!is) continue;
    const { name, props, program, files, language, at, rot, seat } = typeof given === 'string' ? ({} as Exclude<typeof given, string>) : given;
    if ((program !== undefined || files !== undefined || language !== undefined) && (is.code?.trim() || is.files?.length) && programs.get(is.uid) !== programOf(is)) unread.add(is.uid);
    if (!seen) continue;
    const was = place(seen, is.uid);
    if (!was) other.add(`${is.uid} is new`);
    else if ((name !== undefined && was.name !== is.name) || Object.keys(props ?? {}).some((key) => was.props?.[key] !== is.props?.[key])) other.add(`the settings of ${is.uid}`);
    else if ((at ?? rot ?? seat) !== undefined && (was.at.join() !== is.at.join() || was.rot !== is.rot)) other.add(`the place of ${is.uid}`);
  }
  if (seen) {
    if (wish.name !== undefined && seen.name !== now.name) other.add('the name of the circuit');
    for (const word of wish.remove ?? []) {
      const is = place(now, called.part(word) ?? '');
      const was = is && place(seen, is.uid);
      if (is && (!was || settings(was) !== settings(is) || wiresAt(seen, is.uid) !== wiresAt(now, is.uid))) other.add(is.uid);
    }
    const pin = (word: string, harmless: boolean) => {
      const end: End | undefined = called.end(word);
      if (!end || (harmless && SHARED.has(called.itemOf(end[0])?.pins.find((p) => p.id === end[1])?.kind ?? ''))) return;
      if (wiresAt(seen, ...end) !== wiresAt(now, ...end)) other.add(`the wires at ${end.join('.')}`);
    };
    for (const [a, b] of wish.cut ?? []) [a, b].forEach((word) => pin(word, false));
    for (const [a, b] of wish.wires ?? []) [a, b].forEach((word) => pin(word, true));
  }

  const line = { tr: 'Sen bu arada masayı değiştirdin, yeniden bakıyor', en: 'You changed the desk meanwhile, so it looks again' };
  if (other.size) throw new Wrong(`Nothing was done. The person changed the desk since you last looked: ${[...other].join(', ')}. Read the circuit again, then work out a change that keeps what the person did.`, line);
  if (unread.size) throw new Wrong(`Nothing was done. The program of ${[...unread].join(', ')} is not the one you know. Read the circuit first, then keep what the person wrote.`, { tr: 'Önce masadaki programı okuyacak', en: 'It has to read the program on the desk first' });
}

/** The same for a chip of the project: its files can be the work of the person, and so can the wires at its parts. */
export function guardChip({ name, description, remove }: ChipWish, seen: Project | undefined, now: Project, programs: ReadonlyMap<string, string>, items: Items, lang: Lang): void {
  const is = chipText(now, name);
  if (is === undefined) return;
  // Other pins take wires off, as taking the parts away does.
  if (remove || description !== undefined) guard({ remove: now.items.filter((p) => p.item === OWN + name).map((p) => p.uid) }, seen, now, programs, items, lang);
  if (programs.get(OWN + name) !== is) throw new Wrong(`Nothing was done. The chip ${name} is not the one you know. Read the circuit first, then keep what the person wrote.`, { tr: 'Önce çipin dosyalarını okuyacak', en: 'It has to read the files of the chip first' });
}
