import type { Item } from '@coff/catalog';
import type { Overload } from '@coff/project';

/** Small parts that break open when they get too hot, and fuses, which are there for it. Boards, motors and modules only warn. */
export const canBurn = (item: Item): boolean => item.works?.melts !== undefined || (item.kind === 'part' && !item.works && ['led', 'passive', 'semiconductor'].includes(item.category));

/**
 * Seconds until a part breaks. No datasheet tells that number: it takes a real one seconds or minutes, and here it is
 * quick enough to be watched. A little too much is survived, as in reality.
 */
export function lifeOf({ kind, value, max }: Overload): number | undefined {
  // The time that a fuse takes is known and already over.
  if (kind === 'blown') return 1e-9;
  const times = value / max;
  if (kind === 'light' && times > 1.3) return Math.max(0.6, 2.5 / (times - 1));
  if (kind === 'heat' && times > 1.6) return Math.max(1, 5 / (times - 1));
  return undefined;
}

/** How worn the parts are that carry too much right now. */
export class Wear {
  private readonly worn = new Map<string, number>();

  /** Something gets hotter: the time has to go on. */
  get busy(): boolean {
    return this.worn.size > 0;
  }

  /** What broke in these seconds. A part whose load is gone cools down. */
  step(overloads: readonly Overload[], seconds: number, burns: (uid: string) => boolean): Overload[] {
    const worst = new Map<string, { share: number; overload: Overload }>();
    for (const overload of overloads) {
      const life = burns(overload.uid) ? lifeOf(overload) : undefined;
      if (life && seconds / life >= (worst.get(overload.uid)?.share ?? 0)) worst.set(overload.uid, { share: seconds / life, overload });
    }
    for (const uid of this.worn.keys()) if (!worst.has(uid)) this.worn.delete(uid);
    const broken: Overload[] = [];
    for (const [uid, { share, overload }] of worst) {
      const now = (this.worn.get(uid) ?? 0) + share;
      if (now < 1) this.worn.set(uid, now);
      else {
        this.worn.delete(uid);
        broken.push(overload);
      }
    }
    return broken;
  }
}
