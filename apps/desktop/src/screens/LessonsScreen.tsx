import type { Target } from '@coff/canvas';
import { needsOf, type Lesson } from '@coff/project';
import { useDeferredValue, useMemo, useState } from 'react';
import { entries } from 'virtual:catalogue';
import { useKits, useLessons } from '../content.ts';
import { BRAINS, brainOf, findLessons, isRobot, ORDER, type Brain } from '../find-lessons.ts';
import { highlight } from '../highlight.ts';
import { Button, CopyButton } from '../parts/Button.tsx';
import { Ink } from '../parts/Editor.tsx';
import { Linked, LinkScope } from '../parts/Linked.tsx';
import { LessonCards } from '../parts/LessonCards.tsx';
import { LessonStage, useLessonProject } from '../parts/LessonStage.tsx';
import { useNeedName } from '../parts/Needs.tsx';
import { SearchField } from '../parts/Shelf.tsx';
import { openProject, routeHash, useApp, useText, wantSwap } from '../store.ts';
import { SWAP } from '../texts-swap.ts';
import { T } from '../texts.ts';

const known = new Map(entries.map((e) => [e.id, e]));

export function LessonsScreen({ id }: { id?: string }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const lessons = useLessons();
  const kits = useKits();
  // They stay while a lesson is open, so that the way back leads to the same list.
  const [query, setQuery] = useState('');
  const [brain, setBrain] = useState<Brain | null>(null);
  const [robots, setRobots] = useState(false);
  const later = useDeferredValue(query);
  const found = useMemo(() => findLessons(lessons, { query: later, brain, robots }, known, lang), [lessons, later, brain, robots, lang]);
  const used = useMemo(() => ORDER.filter((b) => lessons.some((l) => brainOf(l, known) === b)), [lessons]);
  const lesson = lessons.find((l) => l.id === id);
  if (id && lesson) return <LessonPage key={id} lesson={lesson} />;
  const groups = kits.map((k) => ({ id: k.id, title: k.title, lessons: k.lessons.flatMap((x) => found.find((l) => l.id === x) ?? []) })).filter((g) => g.lessons.length);
  const rest = found.filter((l) => !groups.some((g) => g.lessons.includes(l)));
  if (kits.length && rest.length) groups.push({ id: 'rest', title: T.otherLessons, lessons: rest });
  return (
    <div className="page wide">
      <header className="page-head">
        <h1>{text(T.lessons)}</h1>
        <SearchField value={query} onChange={setQuery} label={text(T.searchLessons)} />
      </header>
      <div className="chips">
        {[null, ...used].map((b) => (
          <button key={b ?? 'all'} type="button" className="chip" aria-pressed={brain === b} onClick={() => setBrain(b)}>
            {text(b ? BRAINS[b] : T.all)}
          </button>
        ))}
        {lessons.some(isRobot) && (
          <button type="button" className="chip apart" aria-pressed={robots} onClick={() => setRobots(!robots)}>
            {text(T.robotsOnly)}
          </button>
        )}
      </div>
      {lessons.length > 0 && <p className="quiet list-head">{`${found.length} / ${lessons.length}`}</p>}
      {lessons.length > 0 && !found.length && <p className="quiet">{text(T.nothingFound)}</p>}
      {groups.map((g) => (
        <section key={g.id} className="lesson-group">
          <h2>{text(g.title)}</h2>
          <LessonCards lessons={g.lessons} />
        </section>
      ))}
    </div>
  );
}

function LessonPage({ lesson }: { lesson: Lesson }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const [step, setStep] = useState(0);
  const [flashed, setFlashed] = useState<Target[]>([]);
  const { items, ready, project, fit, setDrive } = useLessonProject(lesson);
  const nameOfNeed = useNeedName();
  const { code } = lesson;
  return (
    <LinkScope project={project} items={items} onShow={setFlashed}>
      <div className="item lesson">
        <LessonStage {...{ lesson, items, ready, project, fit, setDrive }} pointed={lesson.steps[step]?.pins ?? []} flashed={flashed} />
        <section className="item-text">
          <Button look="plain" icon="back" label={text(T.lessons)} onClick={() => (location.hash = routeHash({ screen: 'lessons' }))} />
          <h1>{text(lesson.title)}</h1>
          <p className="lead">
            <Linked words={lesson.summary} />
          </p>
          <div className="actions">
            <Button look="main" icon="wire" label={text(T.startLesson)} onClick={() => void openProject({ ...structuredClone(project), name: text(lesson.title) })} />
            {code && <Button icon="swap" label={text(SWAP.lesson)} onClick={() => (wantSwap(), void openProject({ ...structuredClone(project), name: text(lesson.title) }))} />}
          </div>
          {ready && (
            <p className="need-line">
              <strong>{text(T.needs)}: </strong>
              {[...needsOf(lesson.project, items).map((n) => (n.count > 1 ? `${n.count} × ` : '') + nameOfNeed(n)), `${lesson.project.wires.length} ${text(T.wires)}`].join('; ')}
            </p>
          )}
          <ol className="steps">
            {lesson.steps.map((s, i) => (
              <li key={s.title.en}>
                <button type="button" aria-expanded={i === step} onClick={() => (setStep(i), setFlashed([]))}>
                  {text(s.title)}
                </button>
                {i === step && (
                  <p>
                    <Linked words={s.text} ends={s.pins ?? []} />
                  </p>
                )}
              </li>
            ))}
          </ol>
          {code && (
            <>
              <h2>{text(T.code)}</h2>
              <p className="quiet">{text(lesson.language === 'python' ? T.codeNotePython : T.codeNote)}</p>
              <pre className="code">
                <code>
                  <Ink pieces={highlight(code[lang], lesson.language === 'python')} />
                </code>
              </pre>
              <CopyButton label={text(T.copyCode)} words={() => code[lang]} />
            </>
          )}
          {lesson.questions.map((q) => (
            <details key={q.ask.en} className="question">
              <summary>{text(q.ask)}</summary>
              <p>
                <Linked words={q.answer} />
              </p>
            </details>
          ))}
        </section>
      </div>
    </LinkScope>
  );
}
