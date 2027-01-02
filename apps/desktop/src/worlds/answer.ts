import type { Text } from '@coff/catalog';
import type { Toy, ToyFloor } from '@coff/world3d';
import { W } from '../texts-worlds.ts';
import { LINES_BEFORE } from './cell.ts';

// The program of a world comes from anywhere, and it may say anything. Here it is made sure that an answer is one.

export const WORLD_ROOM = { toys: 300, words: 80, lines: 50, far: 100_000, size: 20_000 } as const;

const COLORS: Record<string, string> = {
  white: '#f4f1e8', black: '#1d2022', grey: '#9aa3a7', gray: '#9aa3a7', red: '#d9382c', orange: '#ef8a2b', yellow: '#f3c431', green: '#3fa45b', blue: '#2f7fd1', purple: '#8a5cc2',
  pink: '#e583a8', brown: '#8a5a33', wood: '#c69a63', sand: '#e3cf9c', water: '#4fb3d9', sky: '#bfe3f2', grass: '#6ea552', metal: '#b4bcc1', gold: '#d9a93a',
};

/** What is wrong with the program, in words and with the line where it happened. */
export interface Trouble {
  text: Text;
  line?: number;
}

/** What a program has said after one step. */
export interface Answer {
  no: number;
  floor?: ToyFloor;
  toys: Toy[];
  gone: number[];
  /** Part, name of the sense, value. */
  senses: [uid: string, sense: string, value: number][];
  says: string[];
}

class Wrong extends Error {
  readonly text: Text;
  constructor(text: Text) {
    super(text.en);
    this.text = text;
  }
}

/** Puts words into the places of a text, one after the other. */
export const filled = (text: Text, words: readonly string[]): Text => {
  const fill = (s: string) => words.reduce((t, w) => t.replace('{}', () => w), s);
  return { tr: fill(text.tr), en: fill(text.en) };
};

/** Sentences for what the program itself reports. Anything else counts as a mistake of its own. */
const WHY = ['own', 'slow', 'noWorker', 'big', 'noSetup', 'noWait', 'without', 'noField', 'noPart', 'noBoard', 'noPin', 'noSense', 'otherSense'] as const;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const list = (v: unknown, most: number): unknown[] => (Array.isArray(v) && v.length <= most ? v : broken());
const broken = (): never => {
  throw new Wrong(W.broken);
};
const short = (v: unknown, most: number): string => (typeof v === 'string' || typeof v === 'number' ? String(v) : broken()).replace(/[\u0000-\u001f]+/g, ' ').slice(0, most);

function numberOf(from: Record<string, unknown>, kind: string, name: string, low: number, high: number): number {
  const v = from[name];
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new Wrong(filled(W.noNumber, [kind, name].map((w) => w.slice(0, WORLD_ROOM.words))));
  return Math.max(low, Math.min(high, v));
}

function colorOf(v: unknown): string {
  const word = typeof v === 'string' ? v.trim().toLowerCase() : '';
  if (/^#[0-9a-f]{6}$/.test(word)) return word;
  if (/^#[0-9a-f]{3}$/.test(word)) return `#${[...word.slice(1)].map((c) => c + c).join('')}`;
  if (Object.hasOwn(COLORS, word)) return COLORS[word]!;
  throw new Wrong(filled(W.noColor, [String(v).slice(0, WORLD_ROOM.words)]));
}

function readToy(data: unknown): Toy {
  const [id, kind, from] = list(data, 3);
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || !isRecord(from) || (kind !== 'box' && kind !== 'ball' && kind !== 'can' && kind !== 'label')) return broken();
  const { far, size: most } = WORLD_ROOM;
  const num = (name: string, low: number = -far, high: number = far) => numberOf(from, kind, name, low, high);
  const wide = (name: string) => num(name, 0.1, most);
  const size: Toy['size'] = kind === 'box' ? [wide('width'), wide('depth'), wide('height')] : kind === 'can' ? [wide('size'), wide('size'), wide('height')] : [wide('size'), wide('size'), wide('size')];
  return { id, kind, x: num('x'), y: num('y'), z: num('z'), turned: num('turned') % 360, tilted: num('tilted') % 360, color: colorOf(from.color), glow: num('glow', 0, 1), seen: from.seen !== false, size, text: kind === 'label' ? short(from.text ?? '', WORLD_ROOM.words) : '' };
}

/** Reads what a program has sent. Never throws. */
export function readAnswer(words: string): Answer | Trouble {
  try {
    const data: unknown = JSON.parse(words);
    if (!isRecord(data)) return broken();
    if (data.why !== undefined) {
      const why = WHY.find((w) => w === data.why) ?? 'own';
      const line = list(data.lines, 20).map(Number).find((l) => Number.isSafeInteger(l) && l > LINES_BEFORE);
      return { text: filled(W[why], list(data.words, 8).map((w) => short(w, 200))), ...(line !== undefined && { line: line - LINES_BEFORE }) };
    }
    const { no, floor } = data;
    if (typeof no !== 'number' || !Number.isSafeInteger(no)) return broken();
    const [width, depth, color] = floor === undefined ? [] : list(floor, 3);
    const answer: Answer = {
      no,
      toys: list(data.toys, WORLD_ROOM.toys * 4).map(readToy),
      gone: list(data.gone, 1e5).map((id) => (typeof id === 'number' ? id : broken())),
      senses: list(data.senses, 2000).map((s) => {
        const [uid, sense, value] = list(s, 3);
        if (typeof value !== 'number' || !Number.isFinite(value)) throw new Wrong(filled(W.noNumber, ['world.sense', short(sense, WORLD_ROOM.words)]));
        return [short(uid, 200), short(sense, 40), value];
      }),
      says: list(data.says, 20).map((s) => short(s, 200)),
    };
    if (floor !== undefined) answer.floor = { width: numberOf({ width }, 'world.size', 'width', 50, WORLD_ROOM.size), depth: numberOf({ depth }, 'world.size', 'depth', 50, WORLD_ROOM.size), color: colorOf(color) };
    return answer;
  } catch (e) {
    return { text: e instanceof Wrong ? e.text : W.broken };
  }
}
