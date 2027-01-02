import { allProps, type Item, type Point, type PropValues } from '@coff/catalog';
import { fromBytes, toBytes } from './lex.ts';
import { writeMessage } from './net-http.ts';
import { AccessPoint, Host, Server, type Socket } from './net-way.ts';

/** The part of the catalogue that opens a network of its own. */
export const ROUTER = 'generic/wifi-router';

export type Band = '2.4' | '5';

/** What a person chose for an access point that stands on the desk. */
export interface PointWish {
  /** Its name on the desk. */
  uid: string;
  name: string;
  password: string;
  channel: number;
  bands: readonly Band[];
  internet: boolean;
  /** Who joins gets to the internet only after saying yes on a page. */
  portal: boolean;
  hidden: boolean;
  /** MAC addresses that may join. Empty: everybody. */
  only: readonly string[];
  /** So many metres are ten centimetres of the desk. */
  metres: number;
}

/** Reads the settings of a part. */
export function pointWish(uid: string, item: Item, props: PropValues | undefined): PointWish {
  const p = allProps(item, props);
  const text = (name: string) => String(p[name] ?? '');
  return {
    uid,
    // Programs carry such words as bytes.
    name: toBytes(text('name')),
    password: toBytes(text('password')),
    channel: Number(p['channel']) || 6,
    bands: text('band') === 'both' ? ['2.4', '5'] : [text('band') === '5' ? '5' : '2.4'],
    internet: p['internet'] !== 'no',
    portal: p['portal'] === 'yes',
    hidden: p['hidden'] === 'yes',
    // Something that is no address stays on the list and lets nobody in, so that a slip of the pen does not open the door.
    only: text('only').toUpperCase().replaceAll('-', ':').split(/[\s,;]+/).filter(Boolean),
    metres: Number(p['metres']) || 2,
  };
}

/** Megahertz in the middle of a channel. */
export const megahertz = (channel: number): number => (channel > 30 ? 5000 + 5 * channel : channel === 14 ? 2484 : 2407 + 5 * channel);
/** The channel of a router that sends at 5 GHz as well. */
export const FIVE = 36;

/**
 * What is left of the signal, in dBm. ITU-R P.1238 for a home: L = 20 log f + 28 log d - 28. A router sends with 100 mW at
 * most, which is 20 dBm, and a board with an antenna printed on it loses about as much again.
 */
export const signalAt = (channel: number, metres: number, walls = 0): number => (channel > 30 ? 3 : 0) - (20 * Math.log10(megahertz(channel)) + 28 * Math.log10(Math.max(0.1, metres)) - 28) - walls;

/** Below this a board does not hear a network at all, cannot join it, and loses it, in dBm. */
export const HEARS = -94;
export const JOINS = -90;
export const LOSES = -92;
/** Seconds without a sign of the access point after which a board gives up. The ESP32 waits for six. */
export const SILENCE = 6;

/** The page that stands in the way until somebody says yes. */
const PAGE = (name: string, done: boolean): string =>
  `<!doctype html><html lang="tr"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${name}</title><style>body{font:16px system-ui;margin:2em auto;max-width:22em;padding:0 1em}button{font:inherit;padding:.6em 1.2em}</style><h1>${name}</h1>${done ? '<p>Tamam, internet a&ccedil;&#305;ld&#305;.</p><p>Done, you are online now.</p>' : '<p>&#304;nternet i&ccedil;in kurallar&#305; kabul et.</p><p>Accept the rules to get online.</p><form method="post" action="/accept"><input type="hidden" name="accept" value="yes"><button>Kabul et / Accept</button></form>'}</html>`;
const safe = (text: string): string => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`).replace(/[^\x20-\x7e]/gu, (c) => `&#${c.codePointAt(0)};`);

/** An access point that stands on the desk. */
export class Router extends AccessPoint {
  readonly wish: PointWish;
  readonly at: Point;
  /** The box itself: somebody with an address in its own network, who answers there. */
  readonly box: Host;
  plugged = true;
  /** What the walls take, in dB. */
  walls = 0;
  /** Who has said yes on the page, by MAC address. */
  private readonly let = new Set<string>();

  constructor(wish: PointWish, at: Point, gateway: string, mac: string, like?: Router) {
    super(wish.name, wish.password, { channel: wish.bands.includes('2.4') ? wish.channel : FIVE, gateway, hidden: wish.hidden, most: 32, first: 100 }, like);
    this.wish = wish;
    this.at = at;
    this.mac = mac;
    this.uid = wish.uid;
    this.box = new Host(wish.uid, mac, 'router');
    if (wish.portal) this.box.servers.set(80, new Server(this.box, 80, (socket, now) => this.greet(socket, now)));
  }

  /** Everything around it, such as where it stands, may change without the network going away. */
  same(wish: PointWish): boolean {
    const plain = ({ metres: _, ...w }: PointWish) => JSON.stringify(w);
    return plain(wish) === plain(this.wish);
  }

  /** Whether the page still stands between this one and the internet. */
  holds(host: Host): boolean {
    return this.wish.portal && !this.let.has(host.mac);
  }

  forgetAll(): void {
    this.let.clear();
  }

  private greet(socket: Socket, now: number): void {
    let words = '';
    const hear = (from: number) => {
      const t = Math.max(from, socket.since, socket.arrives);
      words += socket.read(t);
      const first = /^([A-Z]+) (\S+) HTTP\/1\.\d\r\n([\s\S]*?)\r\n\r\n/.exec(words);
      if (!first) return words.length > 8192 ? socket.close(t) : undefined;
      const length = Number(/^content-length:\s*(\d+)/im.exec(first[3]!)?.[1] ?? 0);
      if (length > 8192 || words.length < first[0].length + length) return length > 8192 ? socket.close(t) : undefined;
      const host = /^host:\s*([^\s:]+)/im.exec(`${first[3]!}\r\n`)?.[1];
      const answer = (status: string, more: [string, string][], body: string) => {
        socket.write(t, writeMessage(`HTTP/1.1 ${status}`, [['Content-Type', 'text/html; charset=utf-8'], ...more, ['Content-Length', String(body.length)], ['Connection', 'close']], body));
        socket.close(t);
      };
      const yes = first[1] === 'POST' && first[2] === '/accept';
      if (yes) this.let.add(socket.other.host.mac);
      // Whoever wanted another page is sent to this one first.
      if (!yes && host !== undefined && host !== this.gateway) return answer('302 Found', [['Location', `http://${this.gateway}/`], ['Cache-Control', 'no-store']], '');
      answer('200 OK', [['Cache-Control', 'no-store']], PAGE(safe(fromBytes(this.name)), yes || !this.holds(socket.other.host)));
    };
    socket.heard = hear;
    hear(now);
  }

  /** Those who are with another box of the same house stay there. */
  override close(): void {
    const others = [...this.guests].filter(([h]) => h.link?.to !== this);
    super.close();
    for (const [h, ip] of others) this.guests.set(h, ip);
  }
}

/** The boxes on the desk. Keeps those that did not change, so that nobody loses the connection when one is moved. */
export function setRouters(old: readonly Router[], wishes: readonly { wish: PointWish; at: Point }[]): Router[] {
  const out: Router[] = [];
  for (const { wish, at } of wishes) {
    const was = old.find((r) => r.wish.uid === wish.uid && r.same(wish) && r.up);
    // Two with the same name and the same password belong to one network, as in a house with a box on each floor.
    const like = out.find((r) => r.name === wish.name && r.password === wish.password && r.like === undefined);
    if (was && (was.like === undefined ? !like : was.like === like)) {
      Object.assign(was, { at, wish });
      out.push(was);
      continue;
    }
    const nets = new Set([...out, ...old].filter((r) => r.wish.uid !== wish.uid).map((r) => r.gateway));
    let n = 1;
    while (nets.has(`192.168.${n}.1`)) n++;
    // The same box has the same number every time.
    let seed = 7;
    for (const c of wish.uid) seed = (seed * 31 + c.charCodeAt(0)) & 0xffff;
    const mac = `5A:1C:10:${[seed >> 8, seed & 255].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(':')}:00`;
    out.push(new Router(wish, at, like?.gateway ?? `192.168.${n}.1`, mac, like));
  }
  return out;
}
