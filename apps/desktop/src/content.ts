import type { Fault } from '@coff/catalog';
import type { Kit, Lesson } from '@coff/project';
import { useEffect, useState } from 'react';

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
export const useLessons = (): Lesson[] => useOnce(() => inOrder(lessonFiles), []);
export const useKits = (): Kit[] => useOnce(() => inOrder(kitFiles), []);
