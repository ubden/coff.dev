import type { World } from './machine.ts';
import type { Net } from './net.ts';

type Board = Pick<World, 'net' | 'uid'>;

/** Everything of this sort, by desk and board. There is one network for each desk, so that it tells the desks apart. */
const sorts: WeakMap<Net, Map<string, unknown>>[] = [];

/** This board is as new: it has kept nothing. */
export const wipe = (net: Net, uid: string): void => sorts.forEach((desks) => desks.get(net)?.delete(uid));

/** Something that a board keeps when its program changes or the power is gone, such as its files. */
export class Lasting<T> {
  private readonly desks = new WeakMap<Net, Map<string, T>>();

  constructor() {
    sorts.push(this.desks);
  }

  find = (net: Net, uid: string): T | undefined => this.desks.get(net)?.get(uid);

  of({ net, uid }: Board, make: () => T): T {
    let boards = this.desks.get(net);
    if (!boards) this.desks.set(net, (boards = new Map()));
    let kept = boards.get(uid);
    if (kept === undefined) boards.set(uid, (kept = make()));
    return kept;
  }
}

/** The boards of one desk go on with what they kept on another one. */
export function handOver(from: Net, to: Net): void {
  for (const desks of sorts) {
    const boards = desks.get(from);
    if (boards) desks.set(to, boards);
  }
}
