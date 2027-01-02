import type { Lesson } from '@coff/project';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useLesson } from '../content.ts';
import { pictureOf, pictureThere } from '../robot-pictures.ts';
import { routeHash, useApp, useText } from '../store.ts';
import { T } from '../texts.ts';
import { CircuitPicture, useNear, useParts } from './CircuitThumb.tsx';
import '../style-examples.css';

type Shown = Pick<Lesson, 'id' | 'title' | 'summary' | 'minutes'>;

interface Props<L extends Shown> {
  lessons: readonly L[];
  /** Adds a line below the summary. */
  note?: (lesson: L) => ReactNode;
  /** Stands after the minutes. */
  also?: (lesson: L) => string;
  /** Where the order means something, as in a kit. */
  numbered?: boolean;
}

/** Lessons with a picture: the robot on its floor, the everyday place, or the parts that matter. */
export function LessonCards<L extends Shown>({ lessons, note, also, numbered = true }: Props<L>) {
  return (
    <ol className={numbered ? 'cards' : 'cards plain'}>
      {lessons.map((l) => (
        <LessonCard key={l.id} lesson={l} below={note?.(l)} also={also?.(l)} />
      ))}
    </ol>
  );
}

function LessonCard({ lesson: { id, title, summary, minutes }, below, also }: { lesson: Shown; below: ReactNode; also: string | undefined }) {
  const text = useText();
  const [over, setOver] = useState(false);
  return (
    <li>
      <a href={routeHash({ screen: 'lessons', id })} onPointerEnter={(e) => setOver(e.pointerType === 'mouse')} onPointerLeave={() => setOver(false)} onFocus={(e) => setOver(e.target.matches(':focus-visible'))} onBlur={() => setOver(false)}>
        <LessonPicture id={id} whole={over} />
        <strong>{text(title)}</strong>
        <span>{text(summary)}</span>
        {below}
        <em>
          {`${minutes} ${text(T.minutes)}`}
          {also && (
            <>
              <i aria-hidden="true">·</i>
              {also}
            </>
          )}
        </em>
      </a>
    </li>
  );
}

const HEIGHT = 182;

/** `whole`: the drawing of the whole circuit in place of what makes somebody curious. */
function LessonPicture({ id, whole }: { id: string; whole: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const near = useNear(box);
  const seen = useRef(false);
  seen.current ||= near;
  const lesson = useLesson(seen.current ? id : undefined);
  const items = useParts(lesson?.project);
  const look = useApp((s) => s.look);

  // The scene of a robot or a place takes much longer than a drawing, so that one is there first.
  const moves = !!(lesson?.project.drive || lesson?.project.scene);
  const [robot, setRobot] = useState(() => pictureThere(id, look));
  const looking = useRef(near);
  looking.current = near;
  useEffect(() => {
    const known = pictureThere(id, look);
    if (known) return setRobot(known);
    if (!moves || !items || !near) return;
    let gone = false;
    void pictureOf(id, look, lesson!.project, items, () => !gone && looking.current).then((url) => !gone && url && setRobot(url));
    return () => {
      gone = true;
    };
  }, [id, look, moves, near, items !== undefined]);

  const asked = useRef(false);
  asked.current ||= whole;
  return (
    <div ref={box} className={whole ? 'lesson-picture whole' : 'lesson-picture'} aria-hidden="true">
      {lesson && (moves || asked.current) && <CircuitPicture project={lesson.project} items={items} height={HEIGHT - 32} />}
      <div className="front">
        {robot ? <img src={robot} alt="" /> : lesson && !moves && <CircuitPicture project={lesson.project} items={items} height={HEIGHT} close />}
      </div>
    </div>
  );
}
