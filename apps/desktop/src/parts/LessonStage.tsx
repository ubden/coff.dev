import type { Target } from '@coff/canvas';
import { hasContacts, lessonProject, type AllHands, type Drive, type End, type Items, type Lesson, type Project } from '@coff/project';
import { fitRobot, type Fit } from '@coff/robot';
import { boardOf, speaksChip, speaksPython } from '@coff/sketch';
import type { Ground, Taken } from '@coff/world3d';
import { useEffect, useMemo, useRef, useState } from 'react';
import { holdWith } from '../grasp.ts';
import { useItemsFor } from '../own-chips.ts';
import { loadItem, useApp, useText } from '../store.ts';
import { R } from '../texts-robot.ts';
import { S } from '../texts-scene.ts';
import { W } from '../texts-worlds.ts';
import { T } from '../texts.ts';
import { useRun } from '../use-run.ts';
import { Monitor } from './CodePane.tsx';
import { DeskView } from './DeskView.tsx';
import { Icon } from './Icon.tsx';
import { OwnWorldView, useOwnWorld } from './OwnWorld.tsx';
import { PowerPanel } from './Power.tsx';
import { changed, RobotView } from './RobotView.tsx';
import { SceneView, useScene } from './SceneView.tsx';
import { SoundSwitch } from './SoundSwitch.tsx';

function withProgram({ code, files, language }: Lesson, project: Project, lang: 'tr' | 'en', items: Items): Project {
  const board = project.items.find((i) => items.get(i.item)?.kind === 'board');
  const item = board && items.get(board.item);
  if (!code || (language && !(item && (language === 'assembly' ? speaksChip(boardOf(item)) : speaksPython(item))))) return project;
  return { ...project, items: project.items.map((i) => (i === board ? { ...i, code: code[lang], ...(files && { files: files[lang] }), ...(language && { language }) } : i)) };
}

const NONE: readonly Target[] = [];

interface LessonProject {
  items: Items;
  ready: boolean;
  /** The circuit with the program on its board, and what the person moved on the floor of the robot. */
  project: Project;
  fit: Fit | undefined;
  setDrive: (drive: Drive) => void;
}

/** The circuit of a lesson, once its parts are loaded. */
export function useLessonProject(lesson: Lesson): LessonProject {
  const lang = useApp((s) => s.lang);
  // Its own chips and its further boards have their words in the language of the app too.
  const plain = useMemo(() => lessonProject(lesson, lang), [lesson, lang]);
  const items = useItemsFor(plain);
  const wanted = [...new Set(lesson.project.items.map((i) => i.item))];
  useEffect(() => wanted.forEach((i) => void loadItem(i)), [lesson]);
  const ready = wanted.every((i) => items.has(i));
  const [drive, setDrive] = useState<Drive>();
  const project = useMemo(() => ({ ...withProgram(lesson, plain, lang, items), ...(drive && { drive }) }), [lesson, lang, ready, drive]);
  const fit = useMemo(() => (ready && project.drive ? fitRobot(project, items) : undefined), [ready, project, items]);
  return { items, ready, project, fit, setDrive };
}

/** The drawing of a lesson with its switch. `live` starts at once, robots on their floor. */
export function LessonStage({ lesson, items, ready, project, fit, setDrive, pointed, flashed = NONE, live = false }: LessonProject & { lesson: Lesson; pointed: End[]; /** What a sentence speaks about. */ flashed?: readonly Target[]; live?: boolean }) {
  const text = useText();
  const { code } = lesson;
  const [riding, setRiding] = useState(live);
  // The drawing is where the marks are.
  useEffect(() => void (flashed.length && setRiding(false)), [flashed]);
  const [taken, setTaken] = useState<Taken | null>(null);
  const floor = useRef<Ground>(null);
  const [on, setOn] = useState(live);
  const [hands, setHands] = useState<AllHands>(new Map());
  const [picked, setPicked] = useState<Target | null>(null);
  const { run, rest } = useRun(lesson.id, on && ready, project, items, hands);
  // Nothing of the place is changed here. That is for the desk.
  const scene = useScene(project, items, run, () => undefined, ready);
  const own = useOwnWorld(project, items, run, () => undefined, ready && riding);
  const world = project.drive?.world;
  const board = run && project.items.find((i) => run.programs.has(i.uid))?.uid;
  const controller = board && run ? run.controller(board) : undefined;
  const hints = [...(code && run && !controller ? [text(T.powerLessonCode)] : []), ...(project.items.some((i) => items.has(i.item) && hasContacts(items.get(i.item)!)) ? [text(T.powerLesson)] : [])];
  return (
    <section className={`item-drawing ${run ? 'running' : ''}`}>
      {ready && fit && !world && riding && (
        <div className="ride">
          <RobotView {...{ project, items, fit, run, taken, setTaken, floor }} facts picked={picked} inking={false} setInking={() => undefined} setDrive={(change) => setDrive(changed(project.drive, change))} onPick={setPicked} />
        </div>
      )}
      {scene && riding && (
        <div className="ride">
          <SceneView {...scene} facts picked={picked} onPick={setPicked} onHold={holdWith(run, items, hands, setHands)} />
        </div>
      )}
      {own && (
        <div className="ride">
          <OwnWorldView {...own} />
        </div>
      )}
      {ready && !((fit || scene || world) && riding) && <DeskView cables project={project} items={items} picked={picked} pointed={pointed} flashed={flashed} live={run?.source ?? rest} onHold={holdWith(run, items, hands, setHands)} locked top={56} fitKey={`${lesson.id}${on}`} />}
      {ready && (
        <div className="corner">
          {(fit || scene || world) && (
            <div className="switch" role="group">
              {[false, true].map((to) => (
                <button key={`${to}`} type="button" aria-pressed={riding === to} onClick={() => setRiding(to)}>
                  {text(!to ? T.flat : world ? W.short : scene ? S.scene : R.robot)}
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
          <PowerPanel hands={hands} setHands={setHands} solved={run.solved} run={run} metering={false} locked project={project} items={items} onPick={setPicked} />
          {controller && board && run && (/Serial\.|print\(/.test(run.programs.get(board)!.source) || !!run.programs.get(board)?.program?.values().length) && <Monitor controller={controller} run={run} project={project} items={items} variables={run.programs.get(board)} language={run.programs.get(board)!.language} />}
          {hints.length > 0 && <p className="quiet">{hints.join(' ')}</p>}
        </div>
      )}
    </section>
  );
}
