/** Seconds from one radio to the other. In a quiet home it is about this much. */
export const ONE_WAY = 0.003;
/** Seconds for each byte on top: about a million bytes in a second, which a small board manages at best. */
const EACH = 1e-6;

/** Things on their way: each one arrives at its moment, in the order in which they were sent. */
export class Way<T> {
  /** Called when something is on its way, for somebody who sleeps until then. */
  heard: (() => void) | undefined;
  private list: { at: number; what: T }[] = [];
  private last = 0;

  send(now: number, what: T, bytes: number, far = ONE_WAY): void {
    this.last = Math.max(this.last, now + far) + bytes * EACH;
    this.list.push({ at: this.last, what });
    this.heard?.();
  }

  /** Moment at which the next one arrives. */
  get next(): number {
    return this.list[0]?.at ?? Infinity;
  }
  /** The next one that is there. It is taken away. */
  take(now: number): T | undefined {
    return this.list.length && this.list[0]!.at <= now ? this.list.shift()!.what : undefined;
  }

  /** Those that are there, without taking them. */
  here(now: number): T[] {
    return this.list.filter((x) => x.at <= now).map((x) => x.what);
  }

  /** Moment at which the last one arrives. */
  get end(): number {
    return this.list.at(-1)?.at ?? 0;
  }

  clear(): void {
    this.list = [];
  }
}

/** Hears everything that goes over a connection. */
export interface Tap {
  sent(from: Socket, bytes: string, now: number): void;
  shut(from: Socket, now: number): void;
}

/** One end of a connection that carries bytes: TCP. */
export class Socket {
  /** The other end. */
  other!: Socket;
  readonly host: Host;
  readonly ip: string;
  readonly port: number;
  /** Moment from which it can be used. */
  readonly since: number;
  /** For servers that do not wait until the program asks: called as soon as the other end does something. */
  heard: ((now: number) => void) | undefined;
  /** Called whenever somebody looks for bytes: the other end is a real server somewhere else, whose answer comes when it comes. */
  stir: ((now: number) => void) | undefined;
  /** What goes over it is locked. */
  lock: unknown;
  /** What became of it, when the other end was a server on the internet that could not be reached. */
  fate: 'refused' | 'late' | undefined;
  /** Somebody writes down what goes over the air. */
  tap: Tap | undefined;
  private readonly way = new Way<string>();
  /** Bytes that are here and that nobody has read. */
  private box = '';
  private closed = Infinity;
  private ends = Infinity;

  constructor(host: Host, ip: string, port: number, since: number) {
    this.host = host;
    this.ip = ip;
    this.port = port;
    this.since = since;
  }

  private look(now: number): void {
    this.stir?.(now);
    for (let b = this.way.take(now); b !== undefined; b = this.way.take(now)) this.box += b;
  }

  available(now: number): number {
    this.look(now);
    return this.box.length;
  }

  /** The bytes that are here, without taking them. */
  peek(now: number): string {
    this.look(now);
    return this.box;
  }

  read(now: number, count = Infinity): string {
    this.look(now);
    const out = this.box.slice(0, count);
    this.box = this.box.slice(out.length);
    return out;
  }

  /** Gives the number of bytes that left. */
  write(now: number, bytes: string): number {
    if (!this.open(now)) return 0;
    this.tap?.sent(this, bytes, now);
    this.other.way.send(now, bytes, bytes.length);
    this.other.heard?.(now);
    return bytes.length;
  }

  /** Both ends are there. */
  open(now: number): boolean {
    return now < this.closed && now < this.ends;
  }

  /** The other end has closed and everything it sent is here. */
  over(now: number): boolean {
    this.stir?.(now);
    return now >= this.ends;
  }
  /** The other end has closed, whether it is known here by now or not. */
  get left(): boolean {
    return this.ends < Infinity;
  }

  /** Moment at which everything that was sent to it is here. */
  get arrives(): number {
    return this.way.end;
  }

  /** The network is gone. The other end does not hear of it. */
  drop(now: number): void {
    this.closed = Math.min(this.closed, now);
  }

  close(now: number): void {
    if (this.closed < Infinity) return;
    this.closed = now;
    this.tap?.shut(this, now);
    // What is on its way still arrives first.
    this.other.ends = Math.min(this.other.ends, Math.max(now + ONE_WAY, this.other.way.end));
    this.other.heard?.(now);
  }
}

/** Waits at a port for others to connect. */
export class Server {
  readonly host: Host;
  readonly port: number;
  /** Set when the program does not have to ask for them. */
  readonly greet: ((socket: Socket, now: number) => void) | undefined;
  private readonly waiting: Socket[] = [];

  constructor(host: Host, port: number, greet?: (socket: Socket, now: number) => void) {
    this.host = host;
    this.port = port;
    this.greet = greet;
  }

  come(socket: Socket, now: number): void {
    if (this.greet) this.greet(socket, now);
    else this.waiting.push(socket);
  }

  /** The next one that waits. `spoken`: only one that has sent something. */
  accept(now: number, spoken = false): Socket | undefined {
    const i = this.waiting.findIndex((s) => s.since <= now && (!spoken || s.available(now) > 0));
    return i < 0 ? undefined : this.waiting.splice(i, 1)[0];
  }

  /** Somebody waits. */
  any(now: number): boolean {
    return this.waiting.some((s) => s.since <= now);
  }

  close(now: number): void {
    for (const s of this.waiting.splice(0)) s.close(now);
  }
}

/** One message of UDP. */
export interface Packet {
  bytes: string;
  ip: string;
  port: number;
}

/** The network that the lab plays answers with this number. */
const HOME_MAC = '5A:1C:0F:00:01:00';

/** A network that somebody opened. */
export class AccessPoint {
  readonly name: string;
  readonly password: string;
  readonly channel: number;
  /** Address of the one who opened it. */
  readonly gateway: string;
  /** The board that opened it. The network at home belongs to nobody on the desk. */
  readonly host: Host | undefined;
  readonly hidden: boolean;
  /** So many can join. */
  readonly most: number;
  /** This is only another name for that one. Who joins either of them is in both. */
  readonly like: AccessPoint | undefined;
  /** Its number, where it has one that no board stands for. */
  mac = HOME_MAC;
  /** Its name on the desk, where it stands there without being a board. */
  uid = '';
  readonly guests: Map<Host, string>;
  /** Who comes again gets the same address again. */
  private readonly leases: Map<string, string>;
  private readonly first: number;
  private open = true;

  constructor(name: string, password: string, { channel = 1, gateway = '192.168.4.1', host, hidden = false, most = 4, first = 2 }: { channel?: number; gateway?: string; host?: Host; hidden?: boolean; most?: number; first?: number } = {}, like?: AccessPoint) {
    this.like = like;
    this.guests = like?.guests ?? new Map();
    this.leases = like?.leases ?? new Map();
    this.name = name;
    this.password = password;
    this.channel = channel;
    this.gateway = gateway;
    this.host = host;
    this.hidden = hidden;
    this.most = most;
    this.first = like?.first ?? first;
  }

  get up(): boolean {
    return this.open;
  }
  /** The number of its radio. A board has one for the network of its own that is one higher. */
  get bssid(): string {
    const mac = this.host?.mac;
    return mac ? mac.slice(0, 15) + ((parseInt(mac.slice(15), 16) + 1) & 255).toString(16).padStart(2, '0').toUpperCase() : this.mac;
  }

  /** Takes somebody in and gives the address. */
  admit(guest: Host): string {
    const base = this.gateway.replace(/\d+$/, '');
    let ip = guest.fixed ?? this.leases.get(guest.mac);
    if (ip === undefined) {
      const taken = new Set([...this.leases.values(), ...this.guests.values()]);
      let n = this.first;
      while (taken.has(base + n) || base + n === this.gateway) n++;
      this.leases.set(guest.mac, (ip = base + n));
    }
    this.guests.set(guest, ip);
    return ip;
  }

  /** This one always gets this address. */
  reserve(guest: Host, ip: string): void {
    this.leases.set(guest.mac, ip);
  }

  close(): void {
    this.open = false;
    this.guests.clear();
  }
}

/** Where somebody stands with the network it wants to join. */
export type Standing = 'idle' | 'trying' | 'joined' | 'missing' | 'refused' | 'lost';
/** Why a network said no: the password, no room left, or a list of those who may join. */
export type Refusal = 'password' | 'full' | 'list';

/** Something that a device offers to others in its network: `_http`, `_tcp`, 80. */
export interface Service {
  name: string;
  kind: string;
  proto: string;
  port: number;
  texts: [key: string, value: string | undefined][];
}
/** Somebody with a radio: a board or the phone. */
export class Host {
  /** The board on the desk. The phone has none. */
  readonly uid: string;
  readonly mac: string;
  /** What the network calls it. */
  name: string;
  /** An address it wants to have instead of the one the network gives. */
  fixed: string | undefined;
  /** What the program wrote with that address: where the way out is, and who knows names. Empty when it named nobody. */
  ways: { gateway: string; names: string } | undefined;
  /** The network it is in, and its address there. */
  link: { to: AccessPoint; ip: string; since: number; /** Moment from which the access point cannot be heard any more. */ faint?: number | undefined } | undefined;
  /** The one that it lost last. */
  left: AccessPoint | undefined;
  /** The network it wants to be in. */
  wish: { name: string; password: string; ready: number; standing: Standing; took: number; /** Only this one of several with the same name. */ only?: AccessPoint | undefined; why?: Refusal | undefined } | undefined;
  /** Hears networks at 5 GHz as well. Small boards do not. */
  five = false;
  /** Takes the first one that it finds, channel by channel, even when another one with this name is stronger. So do programs for the ESP32 by themselves. */
  hasty = false;
  /** Tells the person something about the program of this board. */
  say: ((key: string, tr: string, en: string) => void) | undefined;
  /** Takes it back. */
  unsay: ((key: string) => void) | undefined;
  /** Called when it joined, or could not join, or lost its network. */
  told: ((how: Standing, now: number) => void) | undefined;
  /** Called when somebody came into its own network or left it. */
  visited: (() => void) | undefined;
  /** The network it opened itself. */
  own: AccessPoint | undefined;
  /** Its radio is at work, also without a network. */
  on = false;
  readonly servers = new Map<number, Server>();
  readonly ears = new Map<number, Way<Packet>>();
  /** Groups whose messages it wants to hear. */
  readonly groups = new Set<string>();
  /** The name before `.local`. */
  local: string | undefined;
  /** What it says under that name about itself. */
  readonly services: Service[] = [];
  /** It answers devices in its own network that ask for a name: `*` stands for all of them. */
  names: { name: string; ip: string } | undefined;
  readonly sockets = new Set<Socket>();

  constructor(uid: string, mac: string, name: string) {
    this.uid = uid;
    this.mac = mac;
    this.name = name;
  }

  /** Its address in this network. */
  at(net: AccessPoint): string | undefined {
    return net === this.own ? net.gateway : net.guests.get(this);
  }

  /** The networks it is in. */
  get networks(): AccessPoint[] {
    return [...(this.link ? [this.link.to] : []), ...(this.own ? [this.own] : [])];
  }
}

const waits = new WeakMap<Host, number>();
/** How long a board looks for its network this time, 0 to 1. Every board draws the same row of numbers: those that start together get their addresses in their order on the desk. */
export function patience(host: Host): number {
  const next = ((waits.get(host) ?? 1) * 48271) % 2147483647;
  waits.set(host, next);
  return next / 2147483647;
}
