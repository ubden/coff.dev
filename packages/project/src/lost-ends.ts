import type { Text } from '@coff/catalog';
import type { End, Items, Project } from './project.ts';
import { nameOf } from './rules.ts';

/** A wire whose end stands at a pin that the part does not have. It joins nothing. */
export interface LostEnd {
  wire: string;
  end: End;
  text: Text;
}

/** Names that are not worth listing all: a Mega has 86 of them. */
const SHOWN = 24;

/** The wires that lead to a pin that is not there. Somebody wrote the file by hand, or the part has changed since. */
export function lostEnds(project: Project, items: Items): LostEnd[] {
  const placed = new Map(project.items.map((p) => [p.uid, p]));
  return project.wires.flatMap(({ id, from, to }) =>
    [from, to].flatMap((end) => {
      const part = placed.get(end[0]);
      const item = part && items.get(part.item);
      if (!item || item.pins.some((p) => p.id === end[1])) return [];
      const same = item.pins.find((p) => p.id.toLowerCase() === end[1].toLowerCase())?.id;
      const all = item.pins.map((p) => p.id);
      const list = `${all.slice(0, SHOWN).join(', ')}${all.length > SHOWN ? ' …' : ''}`;
      const name = nameOf(part, item);
      const text = {
        tr: `${id} kablosu hiçbir yere bağlı değil: ${name.tr} üstünde "${end[1]}" adında bir pin yok. ${same ? `"${same}" mi demek istedin?` : `Pinleri: ${list}`}`,
        en: `The wire ${id} leads nowhere: ${name.en} has no pin "${end[1]}". ${same ? `Did you mean "${same}"?` : `Its pins: ${list}`}`,
      };
      return [{ wire: id, end, text }];
    }),
  );
}
