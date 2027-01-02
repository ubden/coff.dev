import { brandOf } from '@coff/catalog';
import type { Project } from '@coff/project';
import { useEffect, useMemo, useRef, useState } from 'react';
import { entries } from 'virtual:catalogue';
import { askAddress } from '../arrivals.ts';
import { openBoard } from '../board/door.ts';
import { notAProject } from '../code/compiled.ts';
import { hasFaults, hasKits, hasLessons } from '../content.ts';
import { CircuitThumb } from '../parts/CircuitThumb.tsx';
import { DeskView } from '../parts/DeskView.tsx';
import { OpenFolder } from '../parts/FolderBox.tsx';
import { Icon, type IconName } from '../parts/Icon.tsx';
import { Button } from '../parts/Button.tsx';
import { SampleSource } from '../sample.ts';
import { classCircuits, classFile, classTitle } from '../shared.ts';
import { forget, go, newProject, openFile, openProject, say, useApp, useItem, useText } from '../store.ts';
import { LOAD } from '../texts-load.ts';
import { counted, SHARE } from '../texts-share.ts';
import { T } from '../texts.ts';

const SHOWN = 'espressif/esp32-devkitc-v4';
/** Projects shown before the user asks for all of them. */
const FEW = 6;
const HERO: Project = { format: 1, name: '', items: [{ uid: 'hero', item: SHOWN, at: [0, 0], rot: 0 }], wires: [] };

export function HomeScreen() {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const recent = useApp((s) => s.recent);
  const items = useApp((s) => s.items);
  const [all, setAll] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const hero = useItem(SHOWN);
  const [live] = useState(() => new SampleSource());
  useEffect(() => live.show(HERO, items), [live, hero]);
  const [ofClass, setOfClass] = useState<string[]>([]);
  useEffect(() => void classCircuits().then(setOfClass), []);
  const take = async (f: File) => {
    if (!(await openFile(f))) say(notAProject(f.name) ?? T.badFile);
  };
  const when = useMemo(() => new Intl.DateTimeFormat(lang === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }), [lang]);
  const count = (kind: 'board' | 'part') => entries.filter((e) => e.kind === kind).length;

  const doors: { icon: IconName; title: string; note: string; open: () => void; main?: boolean }[] = [
    { icon: 'wire', title: text(T.doorDesk), note: text(T.doorDeskText), open: () => void newProject(), main: true },
    ...(hasLessons ? [{ icon: 'book' as const, title: text(T.doorLessons), note: text(T.doorLessonsText), open: () => go({ screen: 'lessons' }) }] : []),
    ...(hasKits ? [{ icon: 'box' as const, title: text(T.doorKits), note: text(T.doorKitsText), open: () => go({ screen: 'kits' }) }] : []),
    { icon: 'plug', title: text(LOAD.door), note: text(LOAD.doorText), open: () => openBoard({ what: 'look' }) },
    { icon: 'chip', title: text(T.doorParts), note: text(T.doorPartsText), open: () => go({ screen: 'parts' }) },
    ...(hasFaults ? [{ icon: 'bolt' as const, title: text(T.doorFaults), note: text(T.doorFaultsText), open: () => go({ screen: 'faults', query: '' }) }] : []),
  ];

  return (
    <div className="home">
      <section className="home-main">
        <h1>{text(T.question)}</h1>
        <p className="lead">{text(T.slogan)}</p>
        <div className="doors">
          {doors.map((d) => (
            <button key={d.title} type="button" className={`door ${d.main ? 'first' : ''}`} onClick={d.open}>
              <Icon name={d.icon} size={26} />
              <strong>{d.title}</strong>
              <span>{d.note}</span>
            </button>
          ))}
        </div>
        {ofClass.length > 0 && (
          <div className="class-circuits">
            <h2>{text(T.ofClass)}</h2>
            <p className="quiet">{text(T.ofClassText)}</p>
            <ul>
              {ofClass.map((name) => (
                <li key={name}>
                  <Button look="soft" icon="open" label={classTitle(name)} onClick={() => void classFile(name).then(take, () => say(T.badFile))} />
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="recent">
          <header>
            <h2>{recent.length ? text(T.recent) : ''}</h2>
            <Button look="soft" icon="open" label={text(T.doorOpen)} onClick={() => file.current?.click()} />
            <OpenFolder />
            <Button look="soft" icon="link" label={text(SHARE.fromAddress)} onClick={askAddress} />
            <input
              ref={file}
              type="file"
              accept=".coff,.json,.zip,.html,.coffchip"
              hidden
              onChange={(e) => {
                const [f] = e.target.files ?? [];
                e.target.value = '';
                if (f) void take(f);
              }}
            />
          </header>
          <ul>
            {(all ? recent : recent.slice(0, FEW)).map((r) => (
              <li key={r.id}>
                <button type="button" onClick={() => void openProject(r.project, r.id)}>
                  <CircuitThumb project={r.project} width={92} height={60} />
                  <strong>{r.project.name || text(T.untitled)}</strong>
                  <span>{`${when.format(r.changed)} · ${text(counted(r.project.items.length, SHARE.partsIn))}`}</span>
                </button>
                <Button look="plain" icon="trash" label={text(T.remove)} onClick={() => forget(r.id)} />
              </li>
            ))}
          </ul>
          {!all && recent.length > FEW && <Button look="soft" icon="plus" label={`${text(T.showAll)} (${recent.length})`} onClick={() => setAll(true)} />}
        </div>
      </section>
      <section className="home-board" aria-hidden="true">
        {hero && <DeskView project={HERO} items={items} picked={null} live={live} locked fitKey="hero" />}
        <p>
          {hero?.name} · {text(T.sample)}
        </p>
      </section>
      <footer>{`${count('board')} ${text(T.boardsWord)} · ${count('part')} ${text(T.partsWord)} · ${new Set(entries.flatMap((e) => brandOf(e) ?? [])).size} ${text(T.makes)}`}</footer>
    </div>
  );
}
