import { needKey, needsOf, needsOfAll, sameUse, type Kit, type Lesson, type Need } from '@coff/project';
import { useEffect, useMemo } from 'react';
import { entries } from 'virtual:catalogue';
import { useKits, useLessons } from '../content.ts';
import { useExamples } from '../examples.ts';
import { Button } from '../parts/Button.tsx';
import { Icon } from '../parts/Icon.tsx';
import { LessonCards } from '../parts/LessonCards.tsx';
import { useNeedName } from '../parts/Needs.tsx';
import { Thumb } from '../parts/Thumb.tsx';
import { loadItem, own, routeHash, useApp, useText } from '../store.ts';
import { T } from '../texts.ts';

export function KitsScreen({ id }: { id?: string }) {
  const text = useText();
  const kits = useKits();
  const examples = useExamples();
  const kit = kits.length === 1 ? kits[0] : kits.find((k) => k.id === id);
  const lessons = useLessons(kit?.lessons ?? []);
  if (kit) return lessons.length ? <KitPage kit={kit} lessons={lessons} alone={kits.length === 1} /> : null;
  return (
    <div className="page">
      <header className="page-head">
        <h1>{text(T.kits)}</h1>
      </header>
      <ul className="kits">{examples && kits.map((k) => <KitCard key={k.id} kit={k} ids={[...new Set(examples.flatMap((e) => (k.lessons.includes(e.id) ? e.parts : [])))]} />)}</ul>
    </div>
  );
}

/** `ids`: its board and parts, each once. */
function KitCard({ kit, ids }: { kit: Kit; ids: string[] }) {
  const text = useText();
  const board = ids.find((id) => entries.find((e) => e.id === id)?.kind === 'board');
  /** What the picture shows: the board, or what feeds a kit without one. */
  const face = board ?? ids[0];
  const parts = ids.filter((id) => id !== face);
  return (
    <li>
      <a href={routeHash({ screen: 'kits', id: kit.id })}>
        {face && <Thumb id={face} width={210} height={190} />}
        <strong>{text(kit.title)}</strong>
        <span>{text(kit.summary)}</span>
        <em>{`${kit.lessons.length} ${text(T.projectsWord)} · ${ids.length} ${text(T.partsWord)}`}</em>
        <div>
          {parts.map((id) => (
            <Thumb key={id} id={id} width={54} height={44} />
          ))}
        </div>
      </a>
    </li>
  );
}

const CABLE = 'usb-cable';
const WIRES = 'wires';

function KitPage({ kit, lessons, alone }: { kit: Kit; lessons: Lesson[]; alone: boolean }) {
  const text = useText();
  const nameOfNeed = useNeedName();
  const items = useApp((s) => s.items);
  const owned = useApp((s) => s.owned);
  const wanted = [...new Set(lessons.flatMap((l) => l.project.items.map((i) => i.item)))];
  useEffect(() => wanted.forEach((i) => void loadItem(i)), [wanted.join()]);
  const ready = wanted.every((i) => items.has(i));
  const box = useMemo(() => (ready ? needsOfAll(lessons.map((l) => l.project), items) : []), [ready, lessons, items]);
  const wires = Math.max(...lessons.map((l) => l.project.wires.length));
  const started = box.some((n) => owned.has(needKey(n)));

  const extras = [
    { key: WIRES, name: text(T.jumpers), count: wires },
    ...(wanted.some((id) => items.get(id)?.kind === 'board') ? [{ key: CABLE, name: text(T.usbCable), count: 1 }] : []),
  ];
  const have = (n: Need) => box.some((b) => owned.has(needKey(b)) && sameUse(b, n));
  const missingFor = (l: Lesson): string[] => [
    ...needsOf(l.project, items).filter((n) => !have(n)).map(nameOfNeed),
    ...extras.filter((e) => !owned.has(e.key)).map((e) => e.name),
  ];

  return (
    <div className="page kit">
      {!alone && <Button look="plain" icon="back" label={text(T.kits)} onClick={() => (location.hash = routeHash({ screen: 'kits' }))} />}
      <h1>{text(kit.title)}</h1>
      <p className="lead">{text(kit.summary)}</p>
      <h2>{text(T.inTheBox)}</h2>
      <p className="quiet">{text(T.inTheBoxText)}</p>
      <ul className="box">
        {box.map((n) => {
          const key = needKey(n);
          return (
            <li key={key}>
              <label>
                <input type="checkbox" checked={owned.has(key)} onChange={(e) => own(key, e.target.checked)} />
                <Thumb id={n.item} props={n.props} width={72} height={56} />
                <span>{nameOfNeed(n)}</span>
                <em>{n.count} ×</em>
              </label>
            </li>
          );
        })}
        {ready &&
          extras.map((e) => (
            <li key={e.key}>
              <label>
                <input type="checkbox" checked={owned.has(e.key)} onChange={(c) => own(e.key, c.target.checked)} />
                <span className="thumb">
                  <Icon name={e.key === WIRES ? 'wire' : 'plug'} size={26} />
                </span>
                <span>{e.name}</span>
                <em>{e.count} ×</em>
              </label>
            </li>
          ))}
      </ul>
      <h2>{text(T.projects)}</h2>
      <LessonCards
        lessons={lessons}
        note={(l) => {
          if (!started) return null;
          const missing = missingFor(l);
          return (
            <span className={missing.length ? 'missing' : 'complete'}>
              <Icon name={missing.length ? 'info' : 'good'} size={16} />
              {missing.length ? `${text(T.missing)}: ${missing.join('; ')}` : text(T.haveAll)}
            </span>
          );
        }}
      />
    </div>
  );
}
