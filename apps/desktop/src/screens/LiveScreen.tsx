import type { Lesson } from '@coff/project';
import { useLessons } from '../content.ts';
import { Icon } from '../parts/Icon.tsx';
import { LessonStage, useLessonProject } from '../parts/LessonStage.tsx';
import { routeHash, useText } from '../store.ts';
import '../style-live.css';
import { LIVE } from '../texts-live.ts';

/** A lesson that runs by itself without the frame of the program, for a window inside of another page. */
export function LiveScreen({ id }: { id: string }) {
  const lesson = useLessons().find((l) => l.id === id);
  return lesson ? <Live lesson={lesson} /> : null;
}

function Live({ lesson }: { lesson: Lesson }) {
  const text = useText();
  return (
    <div className="live">
      <LessonStage lesson={lesson} {...useLessonProject(lesson)} pointed={[]} live />
      <a className="live-open" href={routeHash({ screen: 'lessons', id: lesson.id })} target="_top">
        <Icon name="book" />
        {text(LIVE.open)}
      </a>
    </div>
  );
}
