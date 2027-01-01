import { nameOf, type Items, type Project } from '@coff/project';
import type { Text } from '@coff/catalog';

/** What people read for each thing on the desk. Two of the same name get a number, in the order in which they came. */
export function namesOf(project: Project, items: Items, text: (t: Text) => string): Map<string, string> {
  const known = project.items.flatMap((p) => (items.has(p.item) ? [[p.uid, text(nameOf(p, items.get(p.item)!))] as const] : []));
  return new Map(
    known.map(([uid, name], i) => {
      const same = (list: typeof known) => list.filter(([, other]) => other === name).length;
      return [uid, same(known) > 1 ? `${name} (${same(known.slice(0, i + 1))})` : name];
    }),
  );
}
