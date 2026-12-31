import type { Fault } from '@coff/catalog';
import type { Kit, Lesson } from '@coff/project';
import { useEffect, useState } from 'react';
import type { Block } from './code/types.ts';

const faultFile = Object.values(import.meta.glob<{ default: Fault[] }>('../../../content/faults.json'))[0];
const lessonFiles = import.meta.glob<{ default: Lesson }>('../../../content/lessons/*.json');

const kitFiles = import.meta.glob<{ default: Kit }>('../../../content/kits/*.json');

export const hasFaults = faultFile !== undefined;
export const hasLessons = Object.keys(lessonFiles).length > 0;
export const hasKits = Object.keys(kitFiles).length > 0;

function useOnce<T>(load: () => Promise<T>, start: T): T {
  const [value, setValue] = useState(start);
  useEffect(() => {
    let gone = false;
    void load().then((v) => !gone && setValue(v));
    return () => {
      gone = true;
    };
  }, []);
  return value;
}

export const useFaults = (): Fault[] => useOnce(async () => (await faultFile?.())?.default ?? [], []);
const inOrder = async <T extends { order: number }>(files: Record<string, () => Promise<{ default: T }>>): Promise<T[]> => (await Promise.all(Object.values(files).map((f) => f()))).map((m) => m.default).sort((a, b) => a.order - b.order);
export const useKits = (): Kit[] => useOnce(() => inOrder(kitFiles), []);

const opened = new Map<string, Lesson>();
export async function loadLesson(id: string): Promise<Lesson | undefined> {
  const lesson = opened.get(id) ?? (await lessonFiles[`../../../content/lessons/${id}.json`]?.())?.default;
  if (lesson) opened.set(id, lesson);
  return lesson;
}

/** One lesson. It is there at once if it was open before. */
export function useLesson(id: string | undefined): Lesson | undefined {
  const [lesson, setLesson] = useState(() => (id === undefined ? undefined : opened.get(id)));
  useEffect(() => {
    let gone = false;
    if (id !== undefined) void loadLesson(id).then((l) => !gone && setLesson(l));
    return () => {
      gone = true;
    };
  }, [id]);
  return lesson?.id === id ? lesson : undefined;
}

/** Some lessons whole, once all of them are there. Nobody loads all: what a list shows of them is in examples.ts. */
export function useLessons(ids: readonly string[]): Lesson[] {
  const [lessons, setLessons] = useState<Lesson[]>([]);
  useEffect(() => {
    let gone = false;
    void Promise.all(ids.map(loadLesson)).then((all) => !gone && setLessons(all.filter((l) => l !== undefined)));
    return () => {
      gone = true;
    };
  }, [ids.join()]);
  return lessons;
}
export const useBlocks = (): Block[] => useOnce(async () => (await import('./code/all-blocks.ts')).all, []);
