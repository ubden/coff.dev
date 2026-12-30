import { allProps, type PropValues, type Text } from '@coff/catalog';
import type { Lesson } from './lesson.ts';
import type { Items, Project } from './project.ts';

/** One line of a shopping list. */
export interface Need {
  item: string;
  /** Value, colour and the like. The same part with another value is another line. */
  props: PropValues;
  count: number;
}

/** Tells apart what you would take out of two different bags. */
export const needKey = (n: Pick<Need, 'item' | 'props'>): string => [n.item, ...Object.keys(n.props).sort().map((k) => `${k}=${n.props[k]}`)].join('|');

/** The one can stand in for the other: the same part with the same values. A colour changes nothing. */
export const sameUse = (a: Need, b: Need): boolean => {
  const values = (n: Need) => needKey({ item: n.item, props: Object.fromEntries(Object.entries(n.props).filter(([, v]) => typeof v === 'number')) });
  return values(a) === values(b);
};

/** What a circuit is made of, counted. Wires are not in it. */
export function needsOf(project: Project, items: Items): Need[] {
  const all = new Map<string, Need>();
  for (const { item, props: values } of project.items) {
    const known = items.get(item);
    const need = { item, props: known ? allProps(known, values) : {}, count: 1 };
    const same = all.get(needKey(need));
    if (same) same.count++;
    else all.set(needKey(need), need);
  }
  return [...all.values()];
}

/** What is needed to build these circuits one after the other: of each part the most that one of them uses. */
export function needsOfAll(projects: Project[], items: Items): Need[] {
  const all = new Map<string, Need>();
  for (const project of projects)
    for (const need of needsOf(project, items)) {
      const same = all.get(needKey(need));
      if (same) same.count = Math.max(same.count, need.count);
      else all.set(needKey(need), need);
    }
  return [...all.values()];
}

/** Lessons that build on one box of parts. The contents of the box follow from the lessons. */
export interface Kit {
  id: string;
  /** Position in the list. */
  order: number;
  title: Text;
  summary: Text;
  /** Lessons in the order to do them. */
  lessons: string[];
}

export function validateKit(kit: Kit, lessons: Lesson[], items: Items): string[] {
  const problems: string[] = [];
  const bad = (what: string) => problems.push(`${kit.id}: ${what}`);
  for (const [where, t] of [['title', kit.title], ['summary', kit.summary]] as const) if (!t?.tr?.trim() || !t?.en?.trim()) bad(`${where} needs a Turkish and an English text`);
  if (!kit.lessons?.length) bad('has no lessons');
  if (new Set(kit.lessons).size !== kit.lessons?.length) bad('names a lesson twice');
  const boards = new Set<string>();
  for (const id of kit.lessons ?? []) {
    const lesson = lessons.find((l) => l.id === id);
    if (!lesson) bad(`there is no lesson "${id}"`);
    for (const i of lesson?.project.items ?? []) if (items.get(i.item)?.kind === 'board') boards.add(i.item);
  }
  // A box holds one board. Lessons for another board belong into another kit.
  if (boards.size > 1) bad(`needs more than one board: ${[...boards].join(', ')}`);
  return problems;
}
