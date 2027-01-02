import type { Items, Placed, Project } from '@coff/project';
import type { Run } from '../run.ts';
import { whyOff, withFeed } from '../sources.ts';
import { edit, useText } from '../store.ts';
import { B } from '../texts-boards.ts';
import { FEED } from '../texts-feed.ts';
import { useNumber } from './numbers.ts';

/** What this board waits for, when the power is on and nothing arrives at it. */
export function useWhyOff(project: Project, items: Items, run: Run | null, placed: Placed): string | undefined {
  const text = useText();
  const number = useNumber();
  if (!run || run.hasPower(placed.uid) || run.solved.short) return undefined;
  if (run.hand(placed.uid)?.unplugged) return text(B.out);
  const off = whyOff(project, items, placed, (pin) => run.solved.volts(placed.uid, pin));
  if (off.why !== 'weak') return text(off.why === 'nothing' ? FEED.offNothing : FEED.offNoCable);
  return text(FEED.offWeak).replace('{0}', off.pin).replace('{1}', number(Math.round(off.volts * 10) / 10)).replace('{2}', number(off.least));
}

/** Gives a board the USB cable that it lacks, or puts the one back that was pulled out. */
export const plugIn = (project: Project, uid: string, run: Run | null): void => (run?.hand(uid)?.unplugged ? run.alone([uid], { unplugged: false }) : edit(withFeed(project, uid, project.drive ? 'bank' : 'computer')));
