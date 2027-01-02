import type { Item, Text } from '@coff/catalog';
import { buildNets, checkProject, nameOf, swapBoard, type Finding, type Items, type Placed, type Project, type Swap } from '@coff/project';
import { boardOf, build, languageOf, pinsUsed, planOf, runsLinux, runsSketches, shelfOf, speaksPython, type Left, type Problem } from '@coff/sketch';
import { forChip } from './code/written.ts';
import { moveFiles, wholeOf } from './code/whole.ts';
import { moreOf } from './program.ts';

export interface SwapPlan extends Omit<Swap, 'pins'> {
  /** Pins that changed, with the part at the other end. */
  moves: { from: string; to: string; part?: Text }[];
  /** How many wires and pins kept their names. */
  same: number;
  /** Lines of the program that a person has to look at. */
  left: (Left & { file?: string })[];
  /** Why the program cannot run on the new board at all. `linux`: one of the two is a Raspberry Pi, and its programs are written in another way. `chip`: it is machine code for another chip. `school`: it is the Python of a micro:bit, or goes to one. */
  silent?: 'python' | 'sketch' | 'linux' | 'chip' | 'school';
  /** The program ran on the old board and stops here on the new one. */
  problem?: Problem;
  /** What is wrong with the circuit now and was not before. */
  fresh: Finding[];
}

/** Another board for this circuit: the wires, the program, and what a person still has to look at. */
export function planSwap(project: Project, items: Items, uid: string, to: Item, lang: 'tr' | 'en', resistor?: Item): SwapPlan {
  const old = project.items.find((i) => i.uid === uid)!;
  const from = items.get(old.item)!;
  const spoken = languageOf(from, old.language);
  const python = spoken === 'python' ? 'python' : undefined;
  const machine = forChip(spoken);
  const code = runsSketches(from) ? old.code : undefined;
  const silent = code === undefined ? undefined : runsLinux(from) !== runsLinux(to) ? 'linux' : !runsSketches(to) ? 'sketch' : machine && chipIn(from) !== chipIn(to) ? 'chip' : python && !speaksPython(to) ? 'python' : python && shelfOf(from, python) !== shelfOf(to, python) ? 'school' : undefined;
  const swap = swapBoard(project, items, uid, to, code === undefined || machine ? undefined : pinsUsed(wholeOf(code, { project, items, board: old, item: from, language: python ?? 'arduino' }).text, from, python), resistor);
  const all = new Map([...items, [to.id, to], ...(resistor ? [[resistor.id, resistor] as const] : [])]);

  let next = swap.project;
  let left: SwapPlan['left'] = [];
  let problem: Problem | undefined;
  // Machine code names the pins of the chip, and these are the same on both boards.
  if (code !== undefined && !silent && !machine) {
    const moved = moveFiles(old, from, to, swap.pins, lang, python);
    left = moved.left;
    const { files } = moved.placed;
    next = { ...next, items: next.items.map((i) => (i.uid === uid ? { ...i, code: moved.placed.code ?? '', ...(files && { files }) } : i)) };
    if (!build(code, from, python, moreOf(project, old)).problem) problem = build(moved.placed.code ?? '', to, python, moreOf(project, moved.placed)).problem;
  }

  // It would be read in the wrong language there, or with modules that do not exist.
  if (silent === 'linux' || silent === 'school') next = { ...next, items: next.items.map((i) => (i.uid === uid ? without(i) : i)) };

  const before = new Set(checkProject(project, items).map((f) => key(f, uid)));
  const fresh = checkProject(next, all).filter((f) => f.level !== 'info' && !before.has(key(f, uid)));
  const { pins, ...rest } = swap;
  const nets = buildNets(project, items);
  const partAt = (pin: string): Text | undefined => {
    const c = nets.of(uid, pin)?.contacts.find((x) => x.placed.uid !== uid && x.item.category !== 'breadboard');
    return c && nameOf(c.placed, c.item);
  };
  const changed = pins.filter(([a, b]) => a !== b);
  return {
    ...rest,
    project: next,
    moves: changed.map(([a, b]) => {
      const part = partAt(a);
      return { from: a, to: b, ...(part && { part }) };
    }),
    same: pins.length - changed.length,
    left,
    ...(silent && { silent }),
    ...(problem && { problem }),
    fresh,
  };
}

const chipIn = (item: Item) => planOf(boardOf(item)?.chip.model ?? '');

const without = ({ code: _, language: __, files: ___, ...rest }: Placed): Placed => rest;

/** The same trouble at the same part counts as one, whatever the pin of the board is called. */
const key = (f: Finding, board: string): string => [f.rule, ...(f.pins.some(([uid]) => uid !== board) ? f.pins.filter(([uid]) => uid !== board).flat() : [f.text.en])].join('|');
