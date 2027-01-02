import type { Text } from '@coff/catalog';
import { buildNets } from './nets.ts';
import type { Hands } from './bench.ts';
import { byFileName, kindOf, type ProgramFile } from './files.ts';
import type { ChipFiles } from './own-form.ts';
import { WIRE_COLORS, type End, type Items, type Project } from './project.ts';
import { checkProject } from './rules.ts';
import { readScene } from './scene.ts';

export interface LessonStep {
  title: Text;
  text: Text;
  /** Pins the step talks about; the drawing points at them. */
  pins?: End[];
}

/** From and up to this much, both included. */
export type Range = readonly [least: number, most: number];

/**
 * A moment at which the circuit of a lesson has to do what it promises: what a person did before it, how long it ran,
 * and what can be seen, heard and measured then. Pins and lights are written with the part they belong to: `uno.D9`, `strip.0`.
 */
export interface Check {
  /** What hands do to these parts from now on. An empty one lets go. */
  hold?: Record<string, Hands>;
  /** Date and time in the world from now on, `2027-03-14T09:30:00Z`: satellites and the internet tell it. Whoever has asked already goes on counting, so it belongs to the first check. */
  clock?: string;
  /** Typed into the serial window. */
  send?: string;
  /** Seconds that go by before anybody looks. */
  run: number;
  /** Looks as soon as the program has printed these texts, in this order. `run` is then the longest time to wait. */
  until?: string[];
  /** The program printed these texts since the last check, in this order. */
  said?: string | string[];
  /** It printed none of these. */
  unsaid?: string | string[];
  /** A board that is a keyboard has written these texts on the computer, or pressed these keys there since the last check: `Ctrl+C`, `Volume up`, in either language. */
  typed?: string | string[];
  /** Where a board that is a mouse has brought the pointer, and how often it clicked: `x`, `y`, `left`, `right`, `middle`, `wheel`. */
  pointer?: Partial<Record<'x' | 'y' | 'left' | 'right' | 'middle' | 'wheel', Range>>;
  /** A light is on, off, or has this color, `#ff0000`. For an LED the part alone is enough. */
  lit?: Record<string, boolean | string>;
  /** Against ground. The mean of the last moments, as with all these numbers. */
  volts?: Record<string, Range>;
  milliamps?: Record<string, Range>;
  /** How often in a second the voltage goes up and down, over the whole time since the last check. */
  hertz?: Record<string, Range>;
  /** What can be read off the edges at a pin with an oscilloscope: `START 0x27 W ACK 41 ACK STOP`, a part of it, or several parts in this order. */
  reads?: Record<string, string | string[]>;
  /** Microseconds in which an I2C or one-wire line climbs from 30 to 70 percent of its height. */
  climbs?: Record<string, Range>;
  /** Hours that a battery lasts when everything goes on as it did. */
  lasts?: Record<string, Range>;
  /** How a servo or step motor stands. */
  degrees?: Record<string, Range>;
  /** Turns of a motor in a minute. Less than nothing is the other way round. */
  rpm?: Record<string, Range>;
  /** The coil of a relay or a solenoid pulls, or has let go. */
  pulled?: Record<string, boolean>;
  /** The tone of a buzzer or speaker in Hz, or silence. */
  sounds?: Record<string, false | Range>;
  /** Stands on a display for text, or in the lines of one. */
  shows?: Record<string, string | string[]>;
  /** Does not stand there any more, or not yet. */
  hides?: Record<string, string | string[]>;
  /** Digits made of bars, `12:34`, or the picture on a field of lights, its rows from the top: `#` is lit, `.` is dark, and `R`, `G`, `Y` and so on ask for a color. */
  shown?: Record<string, string | string[]>;
  /** Percent of the dots of a display that are not the ground. */
  drawn?: Record<string, Range>;
  /** Displays with another picture than at the last check. */
  changed?: string[];
  /** Words from notes or warnings that belong to this moment, in either language: a wire that was pulled off on purpose, a part that burns out. All others are mistakes. */
  noted?: string | string[];
  /** The phone opens this address after joining the network, and `page` stands in the answer. */
  visit?: Visit;
  page?: string | string[];
  /** Packets that went over the WiFi of the desk since the last check: a kind such as `DNS`, or words of what the list of packets says, in either language. */
  packets?: string | string[];
  /** The phone uses Bluetooth LE: it connects to a device and stays connected in the steps after this one. */
  bluetooth?: Bluetooth;
  /** What stands in values of that device at the end, by their UUID: words, or a number as `[from, to]`. */
  values?: Record<string, string | Range>;
}

/** A page that the phone opens. Without a network it is in the one at home. */
export interface Visit {
  /** Without one the phone only joins the network. */
  address?: string;
  /** A network that a board opened. */
  network?: string;
  password?: string;
  method?: string;
  /** What a form sends, `name=Ada&age=9`. */
  body?: string;
}

/** A date and a time in Greenwich, `2027-03-14T09:30:00Z`. */
export const isMoment = (text: unknown): boolean => typeof text === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(text) && !Number.isNaN(Date.parse(text));

/** The name of a service or a value in Bluetooth LE: `2a19`, or the long form with 36 characters. */
export const isUuid = (name: string): boolean => /^(?:[\da-f]{4}|[\da-f]{8}|[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})$/i.test(name);

/** What the phone does with Bluetooth LE, in this order. */
export interface Bluetooth {
  /** Metres between the phone and the desk from now on. Without it 0.5. */
  away?: number;
  /** The phone calls out itself under the name `Phone`, so that boards hear how near it is. */
  beacon?: boolean;
  /** Ends the connection. */
  leave?: boolean;
  /** Connects to the device that calls out under this name. */
  connect?: string;
  /** UUIDs of values of which it wants to hear every change. */
  hear?: string | string[];
  /** Writes values, by their UUID: words, a number, or bytes such as `[1, 255]`. */
  write?: Record<string, string | number | number[]>;
}

/** What a lesson can be about, and how much somebody has to know before it. The list of the app can be filtered by both. */
export const TOPICS = ['light', 'sound', 'displays', 'sensors', 'motors', 'robots', 'wireless', 'power'] as const;
export type Topic = (typeof TOPICS)[number];
export const LEVELS = ['first', 'middle', 'advanced'] as const;
export type Level = (typeof LEVELS)[number];

/** A lesson: a finished circuit, steps that explain it and, if it has a board, a program to try. */
export interface Lesson {
  id: string;
  /** Position in the list. */
  order: number;
  title: Text;
  summary: Text;
  minutes: number;
  /** Only where the app would work out something else from the parts, the wires and the program. */
  topic?: Topic;
  level?: Level;
  /** The day it was added, `2027-01-15`. Lessons without one count as from the first day. */
  added?: string;
  /** The program is shown as blocks when the lesson is put on the desk. */
  view?: 'blocks';
  project: Project;
  steps: LessonStep[];
  /** What the program is written in: an Arduino sketch, unless it says `python` (MicroPython) or `assembly` (for an AVR chip). */
  language?: 'python' | 'assembly';
  /** The program with comments in both languages. Left out where there is no board to run it. */
  code?: Record<'tr' | 'en', string>;
  /** Further files of the program, the same ones in both languages. Libraries of its own stand in the project. */
  files?: Record<'tr' | 'en', ProgramFile[]>;
  /** The programs of its own chips with Turkish comments, by the name of the chip. Those in the project have English ones. */
  chips?: Record<string, string>;
  /** The programs of further boards with Turkish comments and texts, by the name of the board in the project. Those in the project have English ones. */
  others?: Record<string, string>;
  /** Questions to think about, with the answer. */
  questions: { ask: Text; answer: Text }[];
  /** What the finished circuit does, for the tests. One after the other, without switching off in between. */
  check?: Check[];
}

/** The chips of a lesson with comments in one of the languages. */
export const lessonChips = ({ project, chips }: Pick<Lesson, 'project' | 'chips'>, lang: 'tr' | 'en'): Record<string, ChipFiles> | undefined =>
  lang === 'en' || !chips ? project.chips : project.chips && Object.fromEntries(Object.entries(project.chips).map(([name, chip]) => [name, { ...chip, program: chips[name] ?? chip.program }]));

/** The circuit of a lesson with its chips and the programs of its further boards in one of the languages. */
export function lessonProject(lesson: Pick<Lesson, 'project' | 'chips' | 'others'>, lang: 'tr' | 'en'): Project {
  const { project, chips, others } = lesson;
  if (lang === 'en' || !(chips || others)) return project;
  return { ...project, ...(project.chips && { chips: lessonChips(lesson, lang)! }), ...(others && { items: project.items.map((i) => (others[i.uid] === undefined ? i : { ...i, code: others[i.uid]! })) }) };
}

const isDay = (day: string): boolean => /^\d{4}-\d\d-\d\d$/.test(day) && new Date(`${day}T00:00:00Z`).toJSON()?.slice(0, 10) === day;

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
  if (lesson.topic !== undefined && !TOPICS.includes(lesson.topic)) bad(`has the unknown topic "${lesson.topic}"`);
  if (lesson.level !== undefined && !LEVELS.includes(lesson.level)) bad(`has the unknown level "${lesson.level}"`);
  if (lesson.added !== undefined && !isDay(lesson.added)) bad(`was added on "${lesson.added}", which is no day like 2027-01-15`);
  if (lesson.view !== undefined && lesson.view !== 'blocks') bad(`has the unknown view "${String(lesson.view)}"`);
  const pin = ([uid, id]: End) => {
    const placed = lesson.project.items.find((i) => i.uid === uid);
    return placed && items.get(placed.item)?.pins.some((p) => p.id === id);
  };
  for (const i of lesson.project.items) if (!items.has(i.item)) bad(`the catalogue has no "${i.item}"`);
  try {
    if (lesson.project.scene) readScene(lesson.project.scene);
  } catch (e) {
    bad(`its scene cannot be read: ${(e as Error).message}`);
  }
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
  const uids = new Set(lesson.project.items.map((i) => i.uid));
  lesson.check?.forEach((c, i) => {
    if (!(c.run > 0 && c.run <= 60)) bad(`check ${i + 1} has to run for some seconds, 60 at most`);
    const named = [c.hold, c.lit, c.volts, c.milliamps, c.hertz, c.reads, c.climbs, c.lasts, c.degrees, c.rpm, c.pulled, c.sounds, c.shows, c.hides, c.shown, c.drawn].flatMap((o) => Object.keys(o ?? {})).concat(c.changed ?? []);
    if (c.clock !== undefined && !isMoment(c.clock)) bad(`check ${i + 1} has the clock "${c.clock}", which is no time such as "2027-03-14T09:30:00Z"`);
    // A phone that only joins a network looks at no page.
    const joins = c.visit?.network !== undefined && c.visit.address === undefined && c.page === undefined;
    if ((c.visit || c.page !== undefined) && !joins && !/^https?:\/\/\S+$/.test(c.visit?.address ?? '')) bad(`check ${i + 1} needs an address for the phone, such as "visit": {"address": "http://192.168.1.100/"}`);
    if (c.bluetooth?.away !== undefined && !(c.bluetooth.away > 0)) bad(`check ${i + 1} puts the phone ${c.bluetooth.away} metres away`);
    for (const uuid of [c.bluetooth?.hear ?? [], Object.keys(c.bluetooth?.write ?? {}), Object.keys(c.values ?? {})].flat()) if (!isUuid(uuid)) bad(`check ${i + 1} names the value "${uuid}", which is no UUID such as "2a19"`);
    for (const name of named) if (!uids.has(name.split('.')[0]!)) bad(`check ${i + 1} looks at "${name}", which is not on the desk`);
  });
  if (lesson.code) checkCode(lesson.code, lesson.language, bad, lesson.files);
  else if (lesson.language || lesson.project.items.some((i) => items.get(i.item)?.kind === 'board')) bad('has a board and needs a program for it');
  const own = lesson.project.chips ?? {};
  for (const name of new Set([...Object.keys(own), ...Object.keys(lesson.chips ?? {})]))
    if (!own[name] || strip(own[name].program) !== strip(lesson.chips?.[name] ?? '')) bad(`the chip "${name}" needs the same program in the project and, with Turkish comments, in "chips"`);
  for (const [uid, code] of Object.entries(lesson.others ?? {})) {
    const board = lesson.project.items.find((i) => i.uid === uid);
    if (!board?.code) bad(`"others" has a program for "${uid}", which has none in the project`);
    else if (strip(board.code, board.language === 'python') !== strip(code, board.language === 'python')) bad(`the programs of "${uid}" in the project and in "others" differ in more than comments and texts`);
  }
  if (problems.length) return problems;

  // Every loose part has to be connected, and nothing may be wrong with the wiring. A board can do something alone, and several boards talk without a wire.
  const nets = buildNets(lesson.project, items);
  if (lesson.project.items.length > 1 && lesson.project.items.some((i) => items.get(i.item)!.kind !== 'board')) for (const i of lesson.project.items) if (items.get(i.item)!.pins.length && !items.get(i.item)!.pins.some((p) => nets.of(i.uid, p.id))) bad(`"${i.uid}" is not connected`);
  for (const f of checkProject(lesson.project, items)) if (f.level !== 'info') bad(`the circuit has the warning "${f.rule}": ${f.text.en}`);
  return problems;
}

/** The same in assembly: a comment begins with ; or //, or stands between two others. A line stays a line. */
const stripAssembly = (code: string): string => code.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)'|\/\*[\s\S]*?\*\/|(?:;|\/\/).*$/gm, (s) => (s[0] === '"' ? '""' : s[0] === "'" ? s : '')).split('\n').map((l) => l.trim().replace(/\s+/g, ' ')).filter(Boolean).join('\n');
/** A program without its texts and comments. */
const strip = (code: string, python = false): string =>
  // In Python the spaces at the start of a line belong to the program, and a # inside a text is no comment, as // in an address is none in C++.
  python
    ? code.replace(/"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|#.*$/gm, (s) => (s[0] === '#' ? '' : '""')).split('\n').map((l) => l.trimEnd()).filter(Boolean).join('\n')
    : code.replace(/R"(\w*)\([\s\S]*?\)\1"|"(?:[^"\\]|\\.)*"|\/\/.*$/gm, (s) => (s[0] === '/' ? '' : '""')).replace(/\s+/g, ' ').trim();

function checkCode(program: Record<'tr' | 'en', string>, language: string | undefined, bad: (what: string) => void, files?: Lesson['files']): void {
  if (language && !['python', 'assembly'].includes(language)) bad(`has the unknown language "${language}"`);
  const [python, assembly] = [language === 'python', language === 'assembly'];
  for (const lang of ['tr', 'en'] as const) {
    const code = program[lang] ?? '';
    if (assembly) {
      if (!/^\s*(?:\w+:\s*)?r?jmp\b/im.test(code)) bad(`the ${lang} program needs a round that it stays in, with rjmp`);
    } else if (python ? !/^ *(?:while True:|pause\(\)|\w+\.(?:run|serve_forever)\()/m.test(code) || /\t|\bvoid\b/.test(code) : !/void setup\(\)[\s\S]*void loop\(\)|void app_main\((?:void)?\)/.test(code)) bad(python ? `the ${lang} program needs "while True:" (on a Raspberry Pi also "pause()", "app.run()" or "serve_forever()") and spaces instead of tabs` : `the ${lang} program needs setup() and loop(), or app_main() of ESP-IDF`);
  }
  const bare = (code: string) => (assembly ? stripAssembly(code) : strip(code, python));
  if (bare(program.tr) !== bare(program.en)) bad('the two programs differ in more than comments and texts');
  if (!files) return;
  const [tr, en] = [files.tr, files.en].map((list) => [...(list ?? [])].sort(byFileName)) as [ProgramFile[], ProgramFile[]];
  if (tr.map((f) => f.name).join('|') !== en.map((f) => f.name).join('|')) return bad('has other files in Turkish than in English');
  for (const [i, f] of tr.entries()) if (kindOf(f.name) !== 'other' && bare(f.text) !== bare(en[i]!.text)) bad(`${f.name} differs in more than comments and texts`);
}
