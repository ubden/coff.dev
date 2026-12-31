import { brandOf, fold, titleOf, type Text } from '@coff/catalog';
import type { Lesson } from '@coff/project';
import type { Entry } from 'virtual:catalogue';
import { t } from './texts.ts';

/** What a lesson runs on. Boards that run the same programs belong together. */
export type Brain = 'none' | 'avr' | 'esp' | 'pico' | 'other';
export const BRAINS: Record<Brain, Text> = {
  none: t('Kartsız', 'No board'),
  avr: t('Arduino Uno ve Nano', 'Arduino Uno and Nano'),
  esp: t('ESP32', 'ESP32'),
  pico: t('Raspberry Pi Pico', 'Raspberry Pi Pico'),
  other: t('Öbür kartlar', 'Other boards'),
};
export const ORDER = Object.keys(BRAINS) as Brain[];

export interface Wanted {
  query: string;
  brain: Brain | null;
  robots: boolean;
}

export function brainOf(lesson: Lesson, entries: ReadonlyMap<string, Entry>): Brain {
  const board = lesson.project.items.map((i) => entries.get(i.item)).find((e) => e?.kind === 'board');
  if (!board) return 'none';
  const chip = board.chip ?? '';
  return /^ESP/.test(chip) ? 'esp' : /^RP2/.test(chip) ? 'pico' : /^ATmega/i.test(chip) ? 'avr' : 'other';
}

export const isRobot = (lesson: Lesson): boolean => !!lesson.project.drive;

/** Lessons that hold every typed word in their title, their summary, the names of their parts or the libraries of their program. */
export function findLessons(lessons: readonly Lesson[], { query, brain, robots }: Wanted, entries: ReadonlyMap<string, Entry>, lang: 'tr' | 'en'): Lesson[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return lessons.filter((l) => {
    if (brain && brainOf(l, entries) !== brain) return false;
    if (robots && !isRobot(l)) return false;
    if (!words.length) return true;
    const parts = [...new Set(l.project.items.map((i) => i.item))].map((id) => {
      const e = entries.get(id);
      return e ? `${brandOf(e)} ${e.name} ${titleOf(e)[lang]} ${(e.aliases ?? []).join(' ')}` : id;
    });
    const libraries = [...(l.code?.[lang] ?? '').matchAll(/^\s*(?:#include\s*[<"]([^>"]+)|(?:import|from)\s+(\w+))/gm)].map((m) => m[1] ?? m[2]);
    const all = fold([l.title[lang], l.summary[lang], ...parts, ...libraries, l.language === 'python' ? 'MicroPython' : ''].join(' '));
    return words.every((w) => all.includes(w));
  });
}
