import { Air } from './ble.ts';
import type { World } from './machine.ts';
import { Exchange, type Question } from './net-ask.ts';
import { readAddress } from './net-http.ts';
import { Broker } from './net-mqtt.ts';
import { closest } from './problem.ts';
import { AccessPoint, Host, ONE_WAY, Server, Socket, Way, type Packet, type Standing } from './net-way.ts';

/** The network at home that this lab plays. It cannot know the real one. */
export const HOME_NAME = 'Coff-WiFi';
export const HOME_PASSWORD = 'coffcoff';

/** Seconds between two tries to join a network that was not there. */
const AGAIN = 3;

/** A board or phone on which somebody waits for others that talk over a WebSocket. */
export interface Hub {
  /** Only for this path, such as /ws. Undefined: for any. */
  path?: string | undefined;
  open(line: Line, now: number): void;
  hear(line: Line, data: string, binary: boolean, now: number): void;
  shut(line: Line, now: number): void;
}

/** What goes over a WebSocket. */
export interface Frame {
  data: string;
  binary: boolean;
}

/** A WebSocket between somebody who called and a hub. Messages stay whole here. */
export class Line {
  readonly hub: Hub;
  readonly path: string;
  /** Address of the one who called. */
  readonly ip: string;
  /** Messages for the one who called. */
  readonly inbox = new Way<Frame>();
  /** Moment from which the one who called knows that it is open. */
  readonly since: number;
  private ends = Infinity;
  private gone = false;

  constructor(hub: Hub, path: string, ip: string, now: number) {
    this.hub = hub;
    this.path = path;
    this.ip = ip;
    this.since = now + 4 * ONE_WAY;
  }

  /** From the hub to the one who called. */
  tell(data: string, binary: boolean, now: number): void {
    if (!this.gone) this.inbox.send(Math.max(now, this.since), { data, binary }, data.length);
  }

  /** From the one who called to the hub. */
  say(data: string, binary: boolean, now: number): void {
    if (!this.gone) this.hub.hear(this, data, binary, now);
  }

  open(now: number): boolean {
    return now < this.ends;
  }

  /** The hub closes. */
  end(now: number): void {
    this.gone = true;
    this.ends = Math.min(this.ends, now + ONE_WAY);
  }

  /** The one who called closes. */
  leave(now: number): void {
    if (this.gone) return;
    this.end(now);
    this.hub.shut(this, now);
  }
}

/** The clock of the circuit as this board sees it, in seconds. */
export const clockOf = (world: World): number => (world as { at?: number }).at ?? 0;

/** The network around the desk: an access point at home, the phone of the person, and the boards. */
export class Net {
  readonly home = new AccessPoint(HOME_NAME, HOME_PASSWORD, { channel: 6, gateway: '192.168.1.1', most: 32, first: 100 });
  readonly phone = new Host('', '5A:1C:0F:00:00:01', 'telefon');
  readonly broker = new Broker();
  /** Bluetooth LE of the same boards and the same phone. */
  readonly air = new Air();
  /** Seconds since 1970, as the clock of the computer has it. */
  clock: () => number = () => Date.now() / 1000;
  /** Whether another board on the desk is about to open a network with this name. */
  opening: (name: string, host: Host) => boolean = () => false;
  /** Names from programs under which the network at home answers as well, and who asked for them. */
  private readonly others = new Map<string, { point: AccessPoint; by: Host }>();
  private readonly hosts = new Map<World, Host>();
  /** Who waits for WebSockets, by board and port. */
  private readonly hubs = new Map<Host, Map<number, Hub[]>>();
  private readonly lines = new Map<Host, Set<Line>>();
  /** Goes up when something comes or goes: networks, pages, names. */
  version = 0;

  constructor() {
    // Boards get the same addresses whether or not the phone was there before them.
    this.home.reserve(this.phone, '192.168.1.50');
  }

  /** The radio of a board. */
  host(world: World): Host {
    let host = this.hosts.get(world);
    if (!host) {
      // The same board has the same number every time.
      let n = 0;
      for (const c of world.uid) n = (n * 31 + c.charCodeAt(0)) & 0xffffff;
      const mac = `24:6F:28:${[16, 8, 0].map((s) => ((n >> s) & 255).toString(16).padStart(2, '0').toUpperCase()).join(':')}`;
      const { family } = world.chip;
      this.hosts.set(world, (host = new Host(world.uid, mac, `${family === 'esp8266' ? 'ESP' : family === 'esp32' ? 'esp32' : 'board'}-${mac.slice(9).replaceAll(':', '')}`)));
    }
    return host;
  }

  /** Whether this board has switched its WiFi on. */
  isOn(world: World): boolean {
    const host = this.hosts.get(world);
    return !!(host && (host.link ?? host.own ?? host.wish));
  }

  /** Every board that has switched its radio on. */
  get boards(): Host[] {
    return [...this.hosts.values()];
  }

  // Networks

  /** The networks in the air. */
  points(): AccessPoint[] {
    return [this.home, ...[...this.others.values()].map((o) => o.point), ...this.boards.flatMap((h) => (h.own ? [h.own] : []))];
  }

  /** The way out into the world, under whatever name. */
  atHome(point: AccessPoint | undefined): boolean {
    return !!point && (point === this.home || point.like === this.home);
  }

  /**
   * A program that was written for a real home names the network there. The lab takes that name as well, so that the program
   * runs as it is. A slip in a name that is known here stays one, and a network needs a password of eight letters or none.
   */
  private adopt(host: Host, name: string, password: string): void {
    if (host === this.phone || !name || (password && password.length < 8)) return;
    const known = this.others.get(name);
    if (known ? known.by !== host || known.point.password === password : this.points().some((p) => p.name === name)) return;
    if (closest(name, this.points().map((p) => p.name)) || this.opening(name, host)) return;
    const { channel, gateway, most } = this.home;
    this.others.set(name, { point: new AccessPoint(name, password, { channel, gateway, most }, this.home), by: host });
    this.version++;
  }

  /** A board opens a network of its own. */
  opens(host: Host, point: AccessPoint, now: number): void {
    this.shuts(host, now);
    host.own = point;
    this.version++;
    this.tend(now);
  }

  /** The network of a board is gone. Everybody in it notices at once. */
  shuts(host: Host, now: number): void {
    if (!host.own) return;
    host.own.close();
    host.own = undefined;
    this.version++;
    this.tend(now);
  }

  /** Somebody wants to join a network. `took`: seconds until it knows how that ends. */
  joins(host: Host, name: string, password: string, now: number, took: number): void {
    this.parts(host);
    this.adopt(host, name, password);
    host.wish = { name, password, took, ready: now + took, standing: 'trying' };
  }

  /** Leaves the network it is in, and wants no other one. */
  parts(host: Host): void {
    host.link?.to.guests.delete(host);
    if (host.link) this.version++;
    host.link = host.wish = undefined;
  }

  standing(host: Host, now: number): Standing {
    this.tend(now);
    return host.link ? 'joined' : (host.wish?.standing ?? 'idle');
  }

  /** Lets everybody find or lose their network. What is done here has happened at its own moment. */
  tend(now: number): void {
    this.broker.look(now);
    for (const host of [this.phone, ...this.hosts.values()]) {
      const { wish } = host;
      if (host.link && !host.link.to.up) {
        host.link = undefined;
        this.version++;
        if (wish) Object.assign(wish, { standing: 'lost', ready: now + wish.took });
        host.told?.('lost', now);
      }
      if (!wish || host.link || now < wish.ready) continue;
      const to = this.points().find((p) => p.name === wish.name && p.host !== host);
      if (to && (!to.password || to.password === wish.password) && to.guests.size < to.most) {
        host.link = { to, ip: to.admit(host), since: wish.ready };
        wish.standing = 'joined';
        this.version++;
      } else {
        wish.standing = to ? 'refused' : 'missing';
        // It goes on trying, as the real ones do.
        while (wish.ready <= now) wish.ready += AGAIN;
      }
      host.told?.(wish.standing, now);
    }
  }

  // Addresses

  /** The address belongs to a network that this one is in. */
  near(from: Host, ip: string): boolean {
    return ip === '127.0.0.1' || from.networks.some((n) => ip.startsWith(n.gateway.replace(/\d+$/, '')));
  }

  /** The address leads out of the desk. Those that begin like these are only used inside of networks. */
  outside(from: Host, ip: string): boolean {
    return !this.near(from, ip) && !/^(?:10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(ip);
  }

  /** Who has this address, as seen from `from`, and the address that `from` has there. */
  route(from: Host, ip: string): { to: Host; mine: string } | undefined {
    if (ip === '127.0.0.1' || from.networks.some((n) => from.at(n) === ip)) return { to: from, mine: ip };
    for (const net of from.networks) {
      const mine = from.at(net);
      const base = net.gateway.replace(/\d+$/, '');
      // An address of another network leads nowhere.
      if (!mine?.startsWith(base) || !ip.startsWith(base)) continue;
      const to = net.host?.at(net) === ip ? net.host : [...net.guests].find(([, at]) => at === ip)?.[0];
      if (to) return { to, mine };
    }
    return undefined;
  }

  /** The address behind a name. Only names of the desk are known: there is no internet here. */
  resolve(from: Host, name: string, now: number): string | undefined {
    this.tend(now);
    if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return name;
    if (name === 'localhost') return '127.0.0.1';
    const local = /^([^.]+)\.local$/i.exec(name)?.[1]?.toLowerCase();
    if (!local) {
      // A board can answer for the names in its network, and leads everybody to itself.
      const own = from.link?.to.host?.names;
      return own && (own.name === '*' || own.name === name.toLowerCase().replace(/^www\./, '')) ? own.ip : undefined;
    }
    for (const net of from.networks) {
      for (const host of [...(net.host ? [net.host] : []), ...net.guests.keys()]) if (host.local?.toLowerCase() === local) return host.at(net);
    }
    return undefined;
  }

  // Connections

  listen(host: Host, port: number, greet?: (socket: Socket, now: number) => void): Server {
    const server = new Server(host, port, greet);
    host.servers.set(port, server);
    this.version++;
    return server;
  }

  deaf(server: Server, now: number): void {
    server.close(now);
    if (server.host.servers.get(server.port) === server) server.host.servers.delete(server.port);
    this.version++;
  }

  /** Connects two. `lost`: nobody has this address. `refused`: somebody has it, but does not wait at this port. */
  connect(from: Host, ip: string, port: number, now: number): Socket | 'lost' | 'refused' {
    this.tend(now);
    const way = this.route(from, ip);
    if (!way) return 'lost';
    const server = way.to.servers.get(port);
    if (!server) return 'refused';
    const mine = new Socket(from, way.mine, 49152 + ((this.version + from.sockets.size) % 16384), now + 2 * ONE_WAY);
    const theirs = new Socket(way.to, ip, port, now + ONE_WAY);
    mine.other = theirs;
    theirs.other = mine;
    from.sockets.add(mine);
    way.to.sockets.add(theirs);
    // Nobody counts connections that are long over.
    for (const h of [from, way.to]) for (const s of h.sockets) if (h.sockets.size > 64 && !s.open(now)) h.sockets.delete(s);
    server.come(theirs, now);
    return mine;
  }

  /** A place where messages of UDP arrive. */
  ear(): Way<Packet> {
    return new Way();
  }

  /** Sends a message of UDP. False when it has nowhere to go. Nobody says whether it arrives. */
  send(from: Host, fromPort: number, ip: string, port: number, bytes: string, now: number): boolean {
    this.tend(now);
    if (!from.networks.length) return false;
    const group = /^2(?:2[4-9]|3\d)\./.test(ip);
    if (!group && !ip.endsWith('.255')) {
      const way = this.route(from, ip);
      way?.to.ears.get(port)?.send(now, { bytes, ip: way.mine, port: fromPort }, bytes.length);
      return true;
    }
    for (const net of from.networks) {
      const mine = from.at(net)!;
      if (!group && ip !== '255.255.255.255' && !ip.startsWith(net.gateway.replace(/\d+$/, ''))) continue;
      for (const to of [...(net.host ? [net.host] : []), ...net.guests.keys()]) if (to !== from && (!group || to.groups.has(ip))) to.ears.get(port)?.send(now, { bytes, ip: mine, port: fromPort }, bytes.length);
    }
    return true;
  }

  /** Asks a web server for a page. Look at the answer from time to time. */
  ask(from: Host, question: Question, now: number): Exchange {
    return new Exchange(this, from, question, now);
  }

  // WebSockets

  hub(host: Host, port: number, hub: Hub): void {
    let ports = this.hubs.get(host);
    if (!ports) this.hubs.set(host, (ports = new Map()));
    ports.set(port, [...(ports.get(port) ?? []).filter((h) => h.path !== hub.path), hub]);
    this.version++;
  }

  noHub(host: Host, hub: Hub): void {
    for (const [port, list] of this.hubs.get(host) ?? []) this.hubs.get(host)!.set(port, list.filter((h) => h !== hub));
  }

  /** Calls a hub. Undefined when nobody waits there. */
  dial(from: Host, address: string, now: number): Line | undefined {
    const a = readAddress(address);
    const ip = a && a.scheme === 'ws' ? this.resolve(from, a.host, now) : undefined;
    const way = ip === undefined ? undefined : this.route(from, ip);
    if (!a || !way) return undefined;
    const path = a.path.replace(/\?.*$/, '');
    const hub = this.hubs.get(way.to)?.get(a.port)?.find((h) => h.path === undefined || h.path === path);
    if (!hub) return undefined;
    const line = new Line(hub, a.path, way.mine, now);
    for (const h of [from, way.to]) {
      let mine = this.lines.get(h);
      if (!mine) this.lines.set(h, (mine = new Set()));
      mine.add(line);
    }
    hub.open(line, now);
    return line;
  }

  // Pages

  /** The addresses at which somebody can ask the boards for pages, as `from` would write them. */
  pages(from: Host, now: number): { uid: string; address: string }[] {
    this.tend(now);
    const out: { uid: string; address: string }[] = [];
    for (const net of from.networks) {
      for (const host of [...(net.host ? [net.host] : []), ...net.guests.keys()]) {
        if (host === from) continue;
        const ports = [...host.servers.keys()].filter((p) => !this.hubs.get(host)?.has(p) || p === 80);
        for (const port of ports) for (const name of [host.at(net), host.local && `${host.local}.local`]) if (name) out.push({ uid: host.uid, address: `http://${name}${port === 80 ? '' : `:${port}`}/` });
      }
    }
    return out;
  }

  /** The program of a board starts again or is gone: nothing of what it opened is there any more. */
  forget(world: World): void {
    const now = clockOf(world);
    this.air.forget(world, now);
    const host = this.hosts.get(world);
    if (!host) return;
    for (const s of host.sockets) s.close(now);
    for (const line of this.lines.get(host) ?? []) line.end(now);
    for (const m of this.broker.members) if (m.uid === host.uid) this.broker.lose(m, now);
    this.parts(host);
    this.hubs.delete(host);
    this.lines.delete(host);
    this.hosts.delete(world);
    this.version++;
    this.shuts(host, now);
  }
}

export { fitsTopic, type Broker, type Member, type Post, type Topic } from './net-mqtt.ts';
export { Exchange, type Question, type Trouble } from './net-ask.ts';
export { readAddress, writeAddress, type Address } from './net-http.ts';
export { AccessPoint, Host, type Standing } from './net-way.ts';
export type { Packet };
