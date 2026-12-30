import type { Fault } from '@coff/catalog';
import type { Lesson } from '@coff/project';
import { useEffect, useState } from 'react';

const faultFile = Object.values(import.meta.glob<{ default: Fault[] }>('../../../content/faults.json'))[0];
const lessonFiles = import.meta.glob<{ default: Lesson }>('../../../content/lessons/*.json');

export const hasFaults = faultFile !== undefined;
export const hasLessons = Object.keys(lessonFiles).length > 0;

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
export const useLessons = (): Lesson[] => useOnce(async () => (await Promise.all(Object.values(lessonFiles).map((f) => f()))).map((m) => m.default).sort((a, b) => a.order - b.order), []);
