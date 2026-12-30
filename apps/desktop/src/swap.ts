import type { Item, Text } from '@coff/catalog';
import { buildNets, checkProject, nameOf, swapBoard, type Finding, type Items, type Project, type Swap } from '@coff/project';
import { build, moveProgram, pinsUsed, runsSketches, speaksPython, type Left, type Problem } from '@coff/sketch';

export interface SwapPlan extends Omit<Swap, 'pins'> {
  /** Pins that changed, with the part at the other end. */
  moves: { from: string; to: string; part?: Text }[];
  /** How many wires and pins kept their names. */
  same: number;
  /** Lines of the program that a person has to look at. */
  left: Left[];
  /** Why the program cannot run on the new board at all. */
  silent?: 'python' | 'sketch';
  /** The program ran on the old board and stops here on the new one. */
  problem?: Problem;
  /** What is wrong with the circuit now and was not before. */
  fresh: Finding[];
}

/** Another board for this circuit: the wires, the program, and what a person still has to look at. */
export function planSwap(project: Project, items: Items, uid: string, to: Item, lang: 'tr' | 'en', resistor?: Item): SwapPlan {
  const old = project.items.find((i) => i.uid === uid)!;
  const from = items.get(old.item)!;
  const python = old.language === 'python' ? 'python' : undefined;
  const code = runsSketches(from) ? old.code : undefined;
  const silent = code === undefined ? undefined : !runsSketches(to) ? 'sketch' : python && !speaksPython(to) ? 'python' : undefined;
  const swap = swapBoard(project, items, uid, to, code === undefined ? undefined : pinsUsed(code, from, python), resistor);
  const all = new Map([...items, [to.id, to], ...(resistor ? [[resistor.id, resistor] as const] : [])]);

  let next = swap.project;
  let left: Left[] = [];
  let problem: Problem | undefined;
  if (code !== undefined && !silent) {
    const moved = moveProgram(code, from, to, swap.pins, lang, python);
    left = moved.left;
    next = { ...next, items: next.items.map((i) => (i.uid === uid ? { ...i, code: moved.code } : i)) };
    if (!build(code, from, python).problem) problem = build(moved.code, to, python).problem;
  }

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

/** The same trouble at the same part counts as one, whatever the pin of the board is called. */
const key = (f: Finding, board: string): string => [f.rule, ...(f.pins.some(([uid]) => uid !== board) ? f.pins.filter(([uid]) => uid !== board).flat() : [f.text.en])].join('|');
