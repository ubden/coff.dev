import { isOwn, type Text } from '@coff/catalog';
import type { Lesson, Level, Topic } from '@coff/project';

/** What the list has to know of a lesson. A thousand of these are there at once, a thousand whole lessons are not. */
export interface Example {
  id: string;
  order: number;
  title: Text;
  summary: Text;
  minutes: number;
  /** As the file states them. Most files leave it to `listed` in find-lessons.ts. */
  topic?: Topic;
  level?: Level;
  added?: string;
  /** Left out where there is no program. */
  language?: 'arduino' | 'python' | 'assembly';
  /** The floor its robot moves on. */
  place?: string;
  /** Every board and part once. */
  parts: string[];
  wires: number;
  /** Lines of the program without comments and empty ones. */
  lines: number;
  libraries: string[];
}

/** Runs while the program is built, so that nobody has to load all lessons to see their names. */
export function exampleOf({ id, order, title, summary, minutes, topic, level, added, language, code, files, project }: Lesson): Example {
  const program = [code?.en ?? '', ...(files?.en ?? []).map((f) => f.text)].join('\n');
  const note = language === 'python' ? /^\s*#/ : language === 'assembly' ? /^\s*(?:;|\/\/)/ : /^\s*\/\//;
  const lines = program.split('\n').filter((l) => /\w/.test(l) && !note.test(l)).length;
  // What it brings along itself is no library that anybody knows.
  const own = new Set([...(files?.en ?? []), ...(project.libraries ?? []).flatMap((l) => l.files)].map((f) => f.name.split('/').at(-1)!.replace(/\.py$/, '')));
  const libraries = [...program.matchAll(/^\s*(?:#include\s*[<"]([^>"]+)|(?:import|from)\s+(\w+))/gm)].map((m) => (m[1] ?? m[2])!);
  return {
    id,
    order,
    title,
    summary,
    minutes,
    ...(topic && { topic }),
    ...(level && { level }),
    ...(added && { added }),
    ...(code && { language: language ?? 'arduino' }),
    ...(project.drive && { place: project.drive.place }),
    parts: [...new Set(project.items.map((i) => i.item).filter((i) => !isOwn(i)))],
    wires: project.wires.length,
    lines,
    libraries: [...new Set(libraries)].filter((l) => !own.has(l)),
  };
}
