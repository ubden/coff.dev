import type { Item } from '@coff/catalog';
import { titleOf } from '@coff/catalog';
import { LEVELS } from '@coff/project';
import { entries } from 'virtual:catalogue';
import { useMemo } from 'react';
import { alike } from '../alike.ts';
import { useExamples } from '../examples.ts';
import { EMPTY, writeView } from '../lesson-pages.ts';
import { routeHash, useApp, useText } from '../store.ts';
import { D } from '../texts-desk.ts';
import { EX } from '../texts-examples.ts';
import { counted } from '../texts-share.ts';
import '../style-examples.css';
import '../style-desk.css';

const allOf = (id: string): string => routeHash({ screen: 'lessons', search: writeView({ ...EMPTY, part: id }) });

/** How many examples use a part, with the way to them. */
export function UsedIn({ id }: { id: string }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const count = useExamples()?.filter((e) => e.parts.includes(id)).length;
  if (!count) return null;
  return (
    <p className="lesson-about">
      <a href={allOf(id)}>{text(count === 1 ? EX.usedInOne : EX.usedIn).replace('{0}', new Intl.NumberFormat(lang).format(count))}</a>
    </p>
  );
}

/** So many of them fit below a part on the desk. */
const SHOWN = 5;

/** The examples that use a part by name, the easiest first, and the way to all of them. */
export function UsedHere({ id }: { id: string }) {
  const text = useText();
  const found = useExamples()?.filter((e) => e.parts.includes(id));
  if (!found?.length) return null;
  return (
    <details className="more-like">
      <summary>{text(counted(found.length, D.examples))}</summary>
      <ul className="links">
        {[...found]
          .sort((a, b) => LEVELS.indexOf(a.level) - LEVELS.indexOf(b.level))
          .slice(0, SHOWN)
          .map((e) => (
            <li key={e.id}>
              <a href={routeHash({ screen: 'lessons', id: e.id })}>{text(e.title)}</a>
            </li>
          ))}
      </ul>
      {found.length > SHOWN && (
        <p className="quiet">
          <a href={allOf(id)}>{text(D.allExamples)}</a>
        </p>
      )}
    </details>
  );
}

/** Other parts that do the same job, with the way to their pages. */
export function Alike({ item }: { item: Item }) {
  const text = useText();
  const found = useMemo(() => alike(item.id, entries), [item.id]);
  if (!found.length) return null;
  return (
    <details className="more-like">
      <summary>{text(item.kind === 'board' ? D.alikeBoards : D.alike)}</summary>
      <ul className="links">
        {found.map((e) => (
          <li key={e.id}>
            <a href={routeHash({ screen: 'item', id: e.id })}>{text(titleOf(e))}</a>
          </li>
        ))}
      </ul>
    </details>
  );
}
