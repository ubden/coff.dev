import type { AllHands, Hands, Items, Project } from '@coff/project';
import { runsSketches } from '@coff/sketch';
import type { Run } from './run.ts';

// One board by itself: what the person does to it while the others go on.

export type Alone = Partial<Record<'stopped' | 'paused' | 'unplugged', boolean>>;

const FLAGS = ['stopped', 'paused', 'unplugged'] as const;
const flagged = (hand: Hands | undefined): boolean => !!hand && FLAGS.some((f) => hand[f]);

/** Stops, halts or unplugs boards, or lets them go on again. Where nothing changes the hands stay the same ones. */
export function withAlone(hands: AllHands, uids: readonly string[], change: Alone): AllHands {
  const next = new Map(hands);
  let other = false;
  for (const uid of uids) {
    const now = hands.get(uid) ?? {};
    if (FLAGS.every((f) => change[f] === undefined || change[f] === !!now[f])) continue;
    other = true;
    const { stopped, paused, unplugged, ...rest } = now;
    const all = { stopped, paused, unplugged, ...change };
    next.set(uid, { ...rest, ...Object.fromEntries(FLAGS.flatMap((f) => (all[f] ? [[f, true]] : []))) });
  }
  return other ? next : hands;
}

/** Everything runs again, and every plug is in. */
export const allTogether = (hands: AllHands): AllHands => withAlone(hands, [...hands].flatMap(([uid, hand]) => (flagged(hand) ? [uid] : [])), { stopped: false, paused: false, unplugged: false });

/** The boards whose plug is out. */
export const pulledOut = (hands: AllHands): string[] => [...hands].flatMap(([uid, hand]) => (hand.unplugged ? [uid] : [])).sort();

/** Boards that run programs, in the order in which they were put down. */
export const boardsOf = (project: Project, items: Items): string[] =>
  project.items.flatMap((p) => {
    const item = items.get(p.item);
    return item?.kind === 'board' && runsSketches(item) ? [p.uid] : [];
  });

/** unplugged: nobody feeds it since its plug is out. dark: the circuit gives it nothing. empty: no program. wrong: the program has a mistake or stopped at one. over: it came to its end. */
export type BoardState = 'unplugged' | 'dark' | 'empty' | 'wrong' | 'stopped' | 'paused' | 'over' | 'on';

export function stateOf(run: Run, uid: string): BoardState {
  const hand = run.hand(uid);
  if (!run.hasPower(uid)) return hand?.unplugged ? 'unplugged' : 'dark';
  const controller = run.controller(uid);
  if (controller?.problem || run.programs.get(uid)?.problem) return 'wrong';
  if (!controller) return 'empty';
  if (hand?.stopped) return 'stopped';
  if (hand?.paused || run.paused) return 'paused';
  return controller.machine.over ? 'over' : 'on';
}
