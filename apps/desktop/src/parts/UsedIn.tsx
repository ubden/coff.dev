import { useExamples } from '../examples.ts';
import { EMPTY, writeView } from '../lesson-pages.ts';
import { routeHash, useApp, useText } from '../store.ts';
import { EX } from '../texts-examples.ts';
import '../style-examples.css';

/** How many examples use a part, with the way to them. */
export function UsedIn({ id }: { id: string }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const count = useExamples()?.filter((e) => e.parts.includes(id)).length;
  if (!count) return null;
  return (
    <p className="lesson-about">
      <a href={routeHash({ screen: 'lessons', search: writeView({ ...EMPTY, part: id }) })}>{text(count === 1 ? EX.usedInOne : EX.usedIn).replace('{0}', new Intl.NumberFormat(lang).format(count))}</a>
    </p>
  );
}
