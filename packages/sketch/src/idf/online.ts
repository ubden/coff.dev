import { clock, hostOf, inNetwork, Ip } from '../libraries/net-base.ts';
import type { Machine } from '../machine.ts';
import { appOf } from './mode.ts';
import { stackOf } from './netif.ts';

/** What the parts of ESP-IDF that talk over the network have in common. */

/** Whether the board is in a network and has an address there. Says why when it is not. */
export function online(m: Machine): boolean {
  if (!inNetwork(m)) return false;
  const host = hostOf(m);
  const { sta } = stackOf(m);
  // Joining a network comes first, the address a moment later.
  if (!appOf(m) || host.own || sta?.addresses[0]) return true;
  m.world.note('too early', 'Kart ağa girdi ama adresi daha gelmedi. IP_EVENT_STA_GOT_IP olayını bekle, örneğin xEventGroupWaitBits ile.', 'The board has joined the network, but its address has not come yet. Wait for the event IP_EVENT_STA_GOT_IP, for example with xEventGroupWaitBits.');
  return false;
}
/** The network has been gone for so long that the chip has given up its address and everything that was open. */
export const forgotten = (m: Machine): boolean => appOf(m) !== undefined && !hostOf(m).own && !stackOf(m).sta?.old[0];

/** A name as it stands in an address, and the number behind it. Undefined: nobody knows the name. */
export function lookUp(m: Machine, name: string): string | undefined {
  if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return Ip.of(name).toText();
  return m.world.net.resolve(hostOf(m), name, clock(m));
}

/**
 * Lets the task wait for something that comes over the network. `look` gives the value to go on with, `late` the one for the time that is over.
 * `next`: microseconds until it is worth another look. What arrives wakes the task up before that.
 */
export function hold(m: Machine, seconds: number, look: () => number | undefined, late: () => number, next: () => number = () => 1e6): number {
  const now = look();
  if (now !== undefined) return now;
  if (seconds <= 0) return late();
  const end = m.time + seconds * 1e6;
  m.wait = {
    until: end,
    test: () => look() ?? (m.time >= end ? late() : undefined),
    get each() {
      return Math.max(1, Math.min(1e6, next()));
    },
  };
  return 0;
}
/** Microseconds until a second of the circuit. */
export const till = (m: Machine, second: number): number => Math.max(1, (second - clock(m)) * 1e6 + 1);
