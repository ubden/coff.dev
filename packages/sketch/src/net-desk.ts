import { toDesk, type Bench } from '@coff/project';
import type { Net } from './net.ts';
import { pointWish, ROUTER } from './net-points.ts';

/** Takes the access points of a desk into the network, and where everything stands. */
export function placeRouters(net: Net, bench: Bench): void {
  const { items, project } = bench;
  const middle = (uid: string) => {
    const placed = project.items.find((p) => p.uid === uid);
    const item = placed && items.get(placed.item);
    return item && toDesk(placed, item, [item.size[0] / 2, item.size[1] / 2]);
  };
  const spots = new Map<string, ReturnType<typeof middle>>();
  net.where = (uid) => {
    if (!spots.has(uid)) spots.set(uid, middle(uid));
    return spots.get(uid);
  };
  const wishes = project.items.flatMap((p) => {
    const item = p.item === ROUTER ? items.get(p.item) : undefined;
    return item ? [{ wish: pointWish(p.uid, item, p.props), at: net.where(p.uid)! }] : [];
  });
  net.place(wishes, bench.time);
  tendRouters(net, bench);
}

/** What a person does to an access point while everything runs: pulls its plug, or puts walls around it. */
export function tendRouters(net: Net, bench: Bench): void {
  for (const r of net.routers) {
    const plugged = bench.sense(r.uid, 'unplugged') < 0.5;
    r.walls = bench.sense(r.uid, 'walls');
    if (plugged === r.plugged) continue;
    r.plugged = plugged;
    // Without power it forgets who has said yes on its page, and nobody hears it any more.
    if (!plugged) r.forgetAll();
    net.version++;
  }
  net.pass(bench.time);
}
