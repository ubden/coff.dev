import { needsOf, type Lesson } from '@coff/project';
import { useEffect, useState } from 'react';
import { useKits, useLessons } from '../content.ts';
import { Button, CopyButton } from '../parts/Button.tsx';
import { DeskView } from '../parts/DeskView.tsx';
import { LessonCards } from '../parts/LessonCards.tsx';
import { useNeedName } from '../parts/Needs.tsx';
import { loadItem, openProject, routeHash, useApp, useText } from '../store.ts';
import { T } from '../texts.ts';

export function LessonsScreen({ id }: { id?: string }) {
  const text = useText();
  const lessons = useLessons();
  const kits = useKits();
  const lesson = lessons.find((l) => l.id === id);
  if (id && lesson) return <LessonPage key={id} lesson={lesson} />;
  const groups = kits.map((k) => ({ id: k.id, title: k.title, lessons: k.lessons.flatMap((x) => lessons.find((l) => l.id === x) ?? []) }));
  const rest = lessons.filter((l) => !groups.some((g) => g.lessons.includes(l)));
  if (kits.length && rest.length) groups.push({ id: 'rest', title: T.otherLessons, lessons: rest });
  return (
    <div className="page wide">
      <header className="page-head">
        <h1>{text(T.lessons)}</h1>
      </header>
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
  const items = useApp((s) => s.items);
  const [step, setStep] = useState(0);
  const wanted = [...new Set(lesson.project.items.map((i) => i.item))];
  useEffect(() => wanted.forEach((i) => void loadItem(i)), [lesson]);
  const ready = wanted.every((i) => items.has(i));
  const nameOfNeed = useNeedName();
  return (
    <div className="item lesson">
      <section className="item-drawing">{ready && <DeskView project={lesson.project} items={items} picked={null} pointed={lesson.steps[step]?.pins ?? []} locked fitKey={lesson.id} />}</section>
      <section className="item-text">
        <Button look="plain" icon="back" label={text(T.lessons)} onClick={() => (location.hash = routeHash({ screen: 'lessons' }))} />
        <h1>{text(lesson.title)}</h1>
        <p className="lead">{text(lesson.summary)}</p>
        <div className="actions">
          <Button look="main" icon="wire" label={text(T.startLesson)} onClick={() => void openProject({ ...structuredClone(lesson.project), name: text(lesson.title) })} />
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
              <button type="button" aria-expanded={i === step} onClick={() => setStep(i)}>
                {text(s.title)}
              </button>
              {i === step && <p>{text(s.text)}</p>}
            </li>
          ))}
        </ol>
        <h2>{text(T.code)}</h2>
        <p className="quiet">{text(lesson.language === 'python' ? T.codeNotePython : T.codeNote)}</p>
        <pre className="code">
          <code>{lesson.code[lang]}</code>
        </pre>
        <CopyButton label={text(T.copyCode)} words={() => lesson.code[lang]} />
        {lesson.questions.map((q) => (
          <details key={q.ask.en} className="question">
            <summary>{text(q.ask)}</summary>
            <p>{text(q.answer)}</p>
          </details>
        ))}
      </section>
    </div>
  );
}
