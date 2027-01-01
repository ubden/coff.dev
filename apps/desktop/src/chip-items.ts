import { isRead, OWN, readPicture, type Item, type Lang } from '@coff/catalog';
import type { Items, Project } from '@coff/project';
import { withChips } from '@coff/sketch';

// The chips that a project brings along lie on the desk like the parts of the catalogue. A picture of one's own has to be
// read by the browser first, because a canvas can only draw what is there.

/** The picture that a chip is drawn with. */
export const pictureOf = (item: Item): string | undefined => item.drawing.flatMap((s) => (s.use === 'picture' && 'href' in s ? [s.href as string] : []))[0];

/** The names of its pins in a line. Free legs have none. */
export const pinWords = (item: Item): string => item.pins.filter((p) => p.kind !== 'nc').map((p) => p.id).join(', ');

/** Pictures that were read, or that cannot be read. */
const done = new Set<string>();

const waiting = (all: Items, { chips }: Pick<Project, 'chips'>): [id: string, href: string][] =>
  Object.keys(chips ?? {}).flatMap((name) => {
    const item = all.get(OWN + name);
    const href = item && pictureOf(item);
    return href && !isRead(href) && !done.has(href) ? [[item.id, href] as [string, string]] : [];
  });

/** Reads the pictures of all chips of a project. */
export const picturesRead = (items: Items, project: Pick<Project, 'chips'>): Promise<unknown> => Promise.all(waiting(withChips(items, project), project).map(([, href]) => readPicture(href).then(() => done.add(href))));

const without = new WeakMap<Items, Items>();

/** Everything that can lie in this project. Chips whose picture is still being read come a moment later, then `again` is called. */
export function itemsFor(items: Items, project: Pick<Project, 'chips'>, lang: Lang, again: () => void): Items {
  const all = withChips(items, project, lang);
  const late = project.chips ? waiting(all, project) : [];
  if (!late.length) return all;
  let some = without.get(all);
  if (!some) {
    void picturesRead(items, project).then(again);
    const next = new Map(all);
    for (const [id] of late) next.delete(id);
    without.set(all, (some = next));
  }
  return some;
}
