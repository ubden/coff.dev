import type { Target } from '@coff/canvas';
import { speaksPython } from '@coff/sketch';
import { hasContacts, needsOf, type AllHands, type Drive, type Items, type Lesson, type Project } from '@coff/project';
import { fitRobot } from '@coff/robot';
import type { Floor, Taken } from '@coff/world3d';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useKits, useLessons } from '../content.ts';
import { holdWith } from '../grasp.ts';
import { highlight } from '../highlight.ts';
import { Button, CopyButton } from '../parts/Button.tsx';
import { Monitor } from '../parts/CodePane.tsx';
import { DeskView } from '../parts/DeskView.tsx';
import { Ink } from '../parts/Editor.tsx';
import { Icon } from '../parts/Icon.tsx';
import { LessonCards } from '../parts/LessonCards.tsx';
import { useNeedName } from '../parts/Needs.tsx';
import { PowerPanel } from '../parts/Power.tsx';
import { changed, RobotView } from '../parts/RobotView.tsx';
import { SoundSwitch } from '../parts/SoundSwitch.tsx';
import { loadItem, openProject, routeHash, useApp, useText, wantSwap } from '../store.ts';
import { SWAP } from '../texts-swap.ts';
import { T } from '../texts.ts';
import { R } from '../texts-robot.ts';
import { useRun } from '../use-run.ts';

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

function withProgram(lesson: Lesson, lang: 'tr' | 'en', items: Items): Project {
  const { project, code, language } = lesson;
  const board = project.items.find((i) => items.get(i.item)?.kind === 'board');
  if (!code || (language && !(board && speaksPython(items.get(board.item)!)))) return project;
  return { ...project, items: project.items.map((i) => (i === board ? { ...i, code: code[lang], ...(language && { language }) } : i)) };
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
  const { code } = lesson;
  /** What the person moved on the floor of the robot. */
  const [drive, setDrive] = useState<Drive>();
  /** The circuit with the program on its board. */
  const project = useMemo(() => ({ ...withProgram(lesson, lang, items), ...(drive && { drive }) }), [lesson, lang, ready, drive]);
  const fit = useMemo(() => (ready && project.drive ? fitRobot(project, items) : undefined), [ready, project, items]);
  const [riding, setRiding] = useState(false);
  const [taken, setTaken] = useState<Taken | null>(null);
  const floor = useRef<Floor>(null);
  const [on, setOn] = useState(false);
  const [hands, setHands] = useState<AllHands>(new Map());
  const [picked, setPicked] = useState<Target | null>(null);
  const { run, rest } = useRun(lesson.id, on && ready, project, items, hands);
  const board = run && project.items.find((i) => run.programs.has(i.uid))?.uid;
  const controller = board && run ? run.controller(board) : undefined;
  const hints = [...(code && run && !controller ? [text(T.powerLessonCode)] : []), ...(project.items.some((i) => items.has(i.item) && hasContacts(items.get(i.item)!)) ? [text(T.powerLesson)] : [])];
  return (
    <div className="item lesson">
      <section className={`item-drawing ${run ? 'running' : ''}`}>
        {ready && fit && riding && (
          <div className="ride">
            <RobotView {...{ project, items, fit, run, taken, setTaken, floor }} facts inking={false} setInking={() => undefined} setDrive={(change) => setDrive(changed(project.drive, change))} onPick={(uid) => setPicked(uid === null ? null : { type: 'item', uid })} />
          </div>
        )}
        {ready && !(fit && riding) && <DeskView project={project} items={items} picked={picked} pointed={lesson.steps[step]?.pins ?? []} live={run?.source ?? rest} onHold={holdWith(run, items, hands, setHands)} locked top={56} fitKey={`${lesson.id}${on}`} />}
        {ready && (
          <div className="corner">
            {fit && (
              <div className="switch" role="group">
                {[false, true].map((to) => (
                  <button key={`${to}`} type="button" aria-pressed={riding === to} onClick={() => setRiding(to)}>
                    {text(to ? R.robot : T.flat)}
                  </button>
                ))}
              </div>
            )}
            <SoundSwitch run={run} />
            <button type="button" className="toggle" aria-pressed={on} title={text(T.powerHintLesson)} onClick={() => (setOn(!on), setPicked(null))}>
              <Icon name="bolt" />
              {text(T.powerOn)}
            </button>
          </div>
        )}
        {run && (
          <div className="lesson-power">
            <PowerPanel hands={hands} setHands={setHands} solved={run.solved} run={run} metering={false} project={project} items={items} onPick={setPicked} />
            {controller && board && run && (/Serial\.|print\(/.test(run.programs.get(board)!.source) || !!run.programs.get(board)?.program?.values().length) && <Monitor controller={controller} variables={run.programs.get(board)} language={run.programs.get(board)!.language} />}
            {hints.length > 0 && <p className="quiet">{hints.join(' ')}</p>}
          </div>
        )}
      </section>
      <section className="item-text">
        <Button look="plain" icon="back" label={text(T.lessons)} onClick={() => (location.hash = routeHash({ screen: 'lessons' }))} />
        <h1>{text(lesson.title)}</h1>
        <p className="lead">{text(lesson.summary)}</p>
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
              <button type="button" aria-expanded={i === step} onClick={() => setStep(i)}>
                {text(s.title)}
              </button>
              {i === step && <p>{text(s.text)}</p>}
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
            <p>{text(q.answer)}</p>
          </details>
        ))}
      </section>
    </div>
  );
}
