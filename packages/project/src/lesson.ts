import type { Text } from '@coff/catalog';
import { buildNets } from './nets.ts';
import { WIRE_COLORS, type End, type Items, type Project } from './project.ts';
import { checkProject } from './rules.ts';

export interface LessonStep {
  title: Text;
  text: Text;
  /** Pins the step talks about; the drawing points at them. */
  pins?: End[];
}

/** A lesson: a finished circuit, steps that explain it and, if it has a board, a program to try. */
export interface Lesson {
  id: string;
  /** Position in the list. */
  order: number;
  title: Text;
  summary: Text;
  minutes: number;
  project: Project;
  steps: LessonStep[];
  /** What the program is written in: an Arduino sketch, unless it says `python` (MicroPython). */
  language?: 'python';
  /** The program with comments in both languages. Left out where there is no board to run it. */
  code?: Record<'tr' | 'en', string>;
  /** Questions to think about, with the answer. */
  questions: { ask: Text; answer: Text }[];
}

/** Checks a lesson. The circuit has to be free of any warning. */
export function validateLesson(lesson: Lesson, items: Items): string[] {
  const problems: string[] = [];
  const bad = (what: string) => problems.push(`${lesson.id}: ${what}`);
  const text = (where: string, t: Text | undefined) => {
    if (!t?.tr?.trim() || !t?.en?.trim()) bad(`${where} needs a Turkish and an English text`);
  };
  text('title', lesson.title);
  text('summary', lesson.summary);
  if (!(lesson.minutes > 0)) bad('minutes are missing');
  const pin = ([uid, id]: End) => {
    const placed = lesson.project.items.find((i) => i.uid === uid);
    return placed && items.get(placed.item)?.pins.some((p) => p.id === id);
  };
  for (const i of lesson.project.items) if (!items.has(i.item)) bad(`the catalogue has no "${i.item}"`);
  for (const w of lesson.project.wires) if (!WIRE_COLORS.includes(w.color)) bad(`wire ${w.id} has the unknown colour "${w.color}"`);
  for (const w of lesson.project.wires) for (const e of [w.from, w.to]) if (!pin(e)) bad(`wire ${w.id} ends at the unknown pin ${e.join(' ')}`);
  if (!lesson.steps.length) bad('has no steps');
  lesson.steps.forEach((s, i) => {
    text(`title of step ${i + 1}`, s.title);
    text(`step ${i + 1}`, s.text);
    for (const e of s.pins ?? []) if (!pin(e)) bad(`step ${i + 1} points at the unknown pin ${e.join(' ')}`);
  });
  lesson.questions.forEach((q, i) => {
    text(`question ${i + 1}`, q.ask);
    text(`answer ${i + 1}`, q.answer);
  });
  if (lesson.code) checkCode(lesson.code, lesson.language, bad);
  else if (lesson.language || lesson.project.items.some((i) => items.get(i.item)?.kind === 'board')) bad('has a board and needs a program for it');
  if (problems.length) return problems;

  // Every loose part has to be connected, and nothing may be wrong with the wiring.
  const nets = buildNets(lesson.project, items);
  for (const i of lesson.project.items) if (!items.get(i.item)!.pins.some((p) => nets.of(i.uid, p.id))) bad(`"${i.uid}" is not connected`);
  for (const f of checkProject(lesson.project, items)) if (f.level !== 'info') bad(`the circuit has the warning "${f.rule}": ${f.text.en}`);
  return problems;
}

function checkCode(program: Record<'tr' | 'en', string>, language: string | undefined, bad: (what: string) => void): void {
  if (language && language !== 'python') bad(`has the unknown language "${language}"`);
  const python = language === 'python';
  for (const lang of ['tr', 'en'] as const) {
    const code = program[lang] ?? '';
    if (python ? !/^while True:/m.test(code) || /\t|\bvoid\b/.test(code) : !/void setup\(\)[\s\S]*void loop\(\)/.test(code)) bad(python ? `the ${lang} program needs "while True:" and spaces instead of tabs` : `the ${lang} program needs setup() and loop()`);
  }
  // In Python the spaces at the start of a line belong to the program, and a # inside a text is no comment, as // in an address is none in C++.
  const strip = (code: string) =>
    python
      ? code.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|#.*$/gm, (s) => (s[0] === '#' ? '' : '""')).split('\n').map((l) => l.trimEnd()).filter(Boolean).join('\n')
      : code.replace(/R"(\w*)\([\s\S]*?\)\1"|"(?:[^"\\]|\\.)*"|\/\/.*$/gm, (s) => (s[0] === '/' ? '' : '""')).replace(/\s+/g, ' ').trim();
  if (strip(program.tr) !== strip(program.en)) bad('the two programs differ in more than comments and texts');
}
