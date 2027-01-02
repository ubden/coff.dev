import type { CardFile, Placed, Project } from '@coff/project';
import type { Saved } from '@coff/sketch';

// What boards and cards saved while they ran, compared with what the project has of them.

/** The time of a clock that only went on is no news: it is worked out from the time of the computer when the project opens. */
function sameClock(a: string | undefined, b: string | undefined): boolean {
  try {
    const [x, y] = [a, b].map((words) => JSON.parse(words ?? '') as { seconds: number; at: number });
    const { seconds: s, at: m, ...one } = x!;
    const { seconds: t, at: n, ...two } = y!;
    return Math.abs(s - m - (t - n)) < 2 && JSON.stringify(one) === JSON.stringify(two);
  } catch {
    return false;
  }
}

const sameFile = (a: CardFile, b: CardFile): boolean => a.name === b.name && ((a.text === b.text && a.data === b.data) || (a.name === 'clock.json' && sameClock(a.text, b.text)));
const sameFiles = (a: readonly CardFile[] = [], b: readonly CardFile[] = []): boolean => a.length === b.length && a.every((f) => b.some((g) => sameFile(f, g)));

/** The project with what was saved by now. The same project when nothing is new. */
export function withSaved(project: Project, savedBy: (uid: string) => Saved | undefined): Project {
  let other = false;
  const items = project.items.map((placed): Placed => {
    const saved = placed.keeps && savedBy(placed.uid);
    if (!saved) return placed;
    // A card has its files where a person can put some of their own.
    const key = saved.stored ? 'stored' : 'kept';
    if (sameFiles(placed[key], saved[key])) return placed;
    other = true;
    const { [key]: _, ...rest } = placed;
    return saved[key]?.length || key === 'stored' ? { ...rest, [key]: saved[key]! } : rest;
  });
  return other ? { ...project, items } : project;
}
