import type { Lesson } from '@coff/project';
import type { ReactNode } from 'react';
import { routeHash, useText } from '../store.ts';
import { T } from '../texts.ts';
import { CircuitThumb } from './CircuitThumb.tsx';

/** Lessons with a picture of their circuit. `note` adds a line below the summary. */
export function LessonCards({ lessons, note }: { lessons: Lesson[]; note?: (lesson: Lesson) => ReactNode }) {
  const text = useText();
  return (
    <ol className="cards">
      {lessons.map((l) => (
        <li key={l.id}>
          <a href={routeHash({ screen: 'lessons', id: l.id })}>
            <CircuitThumb project={l.project} width={330} height={150} />
            <strong>{text(l.title)}</strong>
            <span>{text(l.summary)}</span>
            {note?.(l)}
            <em>{`${l.minutes} ${text(T.minutes)}`}</em>
          </a>
        </li>
      ))}
    </ol>
  );
}
