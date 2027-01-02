import { Air } from './ble.ts';
import { fromBytes } from './lex.ts';
import { ntp } from './net-frames.ts';
import type { World } from './machine.ts';
import { Exchange, type Question } from './net-ask.ts';
import { readAddress } from './net-http.ts';
import { Broker } from './net-mqtt.ts';
import { HEARS, JOINS, LOSES, Router, setRouters, signalAt, SILENCE, type PointWish } from './net-points.ts';
import { closest } from './problem.ts';
import { AccessPoint, Host, ONE_WAY, Server, Socket, Way, type Packet, type Refusal, type Standing } from './net-way.ts';
import type { Far } from './net-far.ts';
import { rangeOf } from './net-range.ts';
import type { Talk, Watch } from './net-watch.ts';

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

/** How a board checks who it talks to over https: `any`: not at all, `given`: with the text of a certificate, `system`: as a computer does, `none`: it was given nothing to check with. */
export interface Lock {
  trust: 'any' | 'given' | 'system' | 'none';
  text?: string | undefined;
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
  /** Writes down what goes over it. */
  talk: Talk | undefined;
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
    if (this.gone) return;
    this.talk?.frame(false, data, binary, Math.max(now, this.since));
    this.inbox.send(Math.max(now, this.since), { data, binary }, data.length);
  }

  /** From the one who called to the hub. */
  say(data: string, binary: boolean, now: number): void {
    if (this.gone) return;
    this.talk?.frame(true, data, binary, Math.max(now, this.since));
    this.hub.hear(this, data, binary, now);
  }

  open(now: number): boolean {
    return now < this.ends;
  }

  /** The hub closes. */
  end(now: number): void {
    if (!this.gone) this.talk?.close(false, now);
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

/** Where the clock of this computer answers as a time server, and the names that lead there. */
const CLOCK = '198.18.254.2';
const CLOCKS = /(?:^|\.)(?:ntp|time|clock)[\w-]*\./i;

/** The network around the desk: an access point at home, the phone of the person, and the boards. */
export class Net {
  readonly home = new AccessPoint(HOME_NAME, HOME_PASSWORD, { channel: 6, gateway: '192.168.1.1', most: 32, first: 100 });
  readonly phone = new Host('', '5A:1C:0F:00:00:01', 'telefon');
  readonly broker = new Broker();
  /** Bluetooth LE of the same boards and the same phone. */
  readonly air = new Air();
  /** Seconds since 1970, as the clock of the computer has it. */
  clock: () => number = () => Date.now() / 1000;
  /** Seconds that the clock on the wall is ahead of the world time at a moment. */
  ahead: (seconds: number) => number = (seconds) => -new Date(seconds * 1000).getTimezoneOffset() * 60;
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
  /** Access points that stand on the desk. With one of them there the network at home that the lab brings is gone. */
  routers: readonly Router[] = [];
  /** Where a board stands, in millimetres. */
  where: (uid: string) => readonly [number, number] | undefined = () => undefined;
  /** The way to the real internet, when somebody has built one. It may be shut. */
  far: Far | undefined;
  /** Writes down what goes through the air. */
  watch: Watch | undefined;
  /** Others besides the phone that no board stands for, such as the browser of the computer. */
  readonly visitors = new Set<Host>();
  /** Moment at which something is due even when nobody asks. */
  private due = 0;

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
      host.say = (key, tr, en) => world.note(key, tr, en);
      host.unsay = (key) => world.unsay?.(key);
      host.hasty = family === 'esp32';
      // The small ones of Raspberry Pi only know 2.4 GHz. Of the chips of Espressif the C5 alone hears 5 GHz.
      const id = (world as { item?: { id: string } }).item?.id ?? '';
      host.five = family === 'linux' ? !/\/(?:zero|3-model-b$)/.test(id) : /esp32-?c5/.test(id);
    }
    return host;
  }

  /** Whether this board has switched its WiFi on. */
  isOn(world: World): boolean {
    const host = this.hosts.get(world);
    return !!host && (host.on || !!(host.link ?? host.own ?? host.wish));
  }

  /** Every board that has switched its radio on. */
  get boards(): Host[] {
    return [...this.hosts.values()];
  }

  // Networks

  /** The networks in the air. */
  points(): AccessPoint[] {
    const fixed = this.routers.length ? this.routers.filter((r) => r.plugged) : [this.home, ...[...this.others.values()].map((o) => o.point)];
    return [...fixed, ...this.boards.flatMap((h) => (h.own ? [h.own] : []))];
  }

  /** The network that somebody joins who did not choose one: the phone, and a computer that was set up before. */
  get usual(): AccessPoint {
    return this.routers.find((r) => !r.hidden && r.wish.internet && !r.wish.portal && !r.wish.only.length) ?? this.routers.find((r) => !r.hidden) ?? this.routers[0] ?? this.home;
  }

  /** Its name and password as a person writes them into a program. */
  get words(): { name: string; password: string } {
    return { name: fromBytes(this.usual.name), password: fromBytes(this.usual.password) };
  }

  /** Puts access points on the desk, or takes them away. */
  place(wishes: readonly { wish: PointWish; at: readonly [number, number] }[], now: number): void {
    if (!wishes.length && !this.routers.length) return;
    const old = this.routers;
    this.routers = setRouters(old, wishes.map(({ wish, at }) => ({ wish, at: [at[0], at[1]] })));
    for (const r of old) if (!this.routers.includes(r)) r.close();
    this.version++;
    this.tend(now);
  }

  /** How strong a network comes in where this one stands, in dBm. Nothing at all gives minus infinity. */
  signal(host: Host, point: AccessPoint): number {
    if (point.host) return -34;
    if (!(point instanceof Router)) return -52;
    const channel = this.channelFor(host, point);
    if (!point.plugged || channel === undefined) return -Infinity;
    const mine = host.uid ? this.where(host.uid) : undefined;
    // The phone lies next to the boards.
    const metres = mine ? (Math.hypot(mine[0] - point.at[0], mine[1] - point.at[1]) / 100) * point.wish.metres : 2;
    return signalAt(channel, metres, point.walls);
  }
  private readonly heard = new WeakMap<Host, number>();
  /** The same as a chip tells it. Of a router that has just lost its power it still knows the last number, until it notices. */
  told(host: Host, point: AccessPoint): number {
    const now = this.signal(host, point);
    if (now > -Infinity) this.heard.set(host, now);
    return now > -Infinity ? now : (this.heard.get(host) ?? HEARS);
  }
  /** The channel on which the two can talk. Undefined when one of them does not know the band of the other. */
  channelFor(host: Host, point: AccessPoint): number | undefined {
    if (!(point instanceof Router) || point.wish.bands.includes('2.4')) return point.channel;
    return host.five || !host.uid ? point.channel : undefined;
  }
  /** The networks that this one finds, the strongest first. */
  found(host: Host): { point: AccessPoint; rssi: number }[] {
    return this.points()
      .filter((p) => p.host !== host)
      .map((point) => ({ point, rssi: this.signal(host, point) }))
      .filter((x) => x.rssi >= HEARS)
      .sort((a, b) => b.rssi - a.rssi);
  }
  /** The access point with this name that somebody takes. */
  private pick(host: Host, name: string, only: AccessPoint | undefined): AccessPoint | undefined {
    const all = this.points().filter((p) => p.name === name && p.host !== host && (!only || p === only));
    if (!this.routers.length) return all[0];
    const near = all.map((p) => ({ p, rssi: this.signal(host, p) })).filter((x) => x.rssi >= JOINS);
    return near.sort((a, b) => (host.hasty ? a.p.channel - b.p.channel : 0) || b.rssi - a.rssi)[0]?.p;
  }

  /** The way out into the world, under whatever name. */
  atHome(point: AccessPoint | undefined): boolean {
    return !!point && (point === this.home || point.like === this.home);
  }

  /** Whether this one gets from its network into the world. `page`: a page stands in the way. */
  wayOut(host: Host): 'yes' | 'no' | 'page' {
    const { link } = host;
    if (!link || link.faint !== undefined) return 'no';
    if (!(link.to instanceof Router)) return this.atHome(link.to) ? 'yes' : 'no';
    return !link.to.wish.internet || this.astray(host) ? 'no' : link.to.holds(host) ? 'page' : 'yes';
  }
  /** What the program wrote about its address does not fit this router. Of the network that the lab brings along nobody knows better. */
  astray(host: Host): 'address' | 'gateway' | undefined {
    const { link, ways } = host;
    if (!link || !(link.to instanceof Router) || host.fixed === undefined) return undefined;
    if (!link.ip.startsWith(link.to.gateway.replace(/\d+$/, ''))) return 'address';
    return ways && ways.gateway !== link.to.gateway ? 'gateway' : undefined;
  }
  /** Nobody tells this board the address behind a name: it gave itself an address and said no server for names. */
  nameless(host: Host, name: string): boolean {
    const { link, ways } = host;
    if (!link || !ways || /^[\d.]+$/.test(name) || /\.local$/i.test(name) || name === 'localhost') return false;
    return !ways.names || (ways.names !== link.to.gateway && ways.names !== ways.gateway && rangeOf(ways.names) !== 'public');
  }
  /** The person has opened the way to the real internet, and this board stands in front of it. */
  open(host: Host): boolean {
    return !!this.far?.on && host.uid !== '' && this.wayOut(host) === 'yes';
  }

  /**
   * A program that was written for a real home names the network there. The lab takes that name as well, so that the program
   * runs as it is. A slip in a name that is known here stays one, and a network needs a password of eight letters or none.
   */
  private adopt(host: Host, name: string, password: string): void {
    if (!host.uid || this.routers.length || !name || (password && password.length < 8)) return;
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
  joins(host: Host, name: string, password: string, now: number, took: number, only?: AccessPoint): void {
    this.parts(host, now);
    this.adopt(host, name, password);
    host.wish = { name, password, took, ready: now + took, standing: 'trying', only };
  }

  /** Leaves the network it is in, and wants no other one. */
  parts(host: Host, now = 0): void {
    const { link } = host;
    link?.to.guests.delete(host);
    if (link) {
      this.watch?.left(host, link.to, link.ip, Math.max(now, link.since));
      this.version++;
      link.to.host?.visited?.();
    }
    host.link = host.wish = undefined;
  }

  standing(host: Host, now: number): Standing {
    this.tend(now);
    return host.link ? 'joined' : (host.wish?.standing ?? 'idle');
  }

  /** Lets everybody find or lose their network. What is done here has happened at its own moment. */
  tend(now: number): void {
    this.broker.look(now);
    for (const host of [this.phone, ...this.visitors, ...this.hosts.values()]) {
      const { wish, link } = host;
      const up = !!link && this.stands(link.to);
      if (link && up && this.routers.length) {
        const weak = this.signal(host, link.to) < LOSES;
        if (!weak) link.faint = undefined;
        else link.faint ??= now;
      }
      if (link && (!up || (link.faint !== undefined && now >= link.faint + SILENCE - 1e-9))) {
        link.to.guests.delete(host);
        // Nobody says goodbye to those at the other end.
        for (const s of host.sockets) s.drop(now);
        host.link = undefined;
        host.left = link.to;
        this.version++;
        if (wish) Object.assign(wish, { standing: 'lost', ready: now + wish.took });
        link.to.host?.visited?.();
        host.told?.('lost', now);
      }
      if (!wish || host.link || now < wish.ready) continue;
      const to = this.pick(host, wish.name, wish.only);
      const why = to && this.refusal(host, to, wish.password);
      if (to && !why) {
        host.link = { to, ip: to.admit(host), since: wish.ready };
        wish.standing = 'joined';
        this.version++;
        this.watch?.joined(host, to, host.link.ip, wish.ready);
        to.host?.visited?.();
      } else {
        wish.standing = to ? 'refused' : 'missing';
        wish.why = why;
        if (to) this.watch?.refused(host, to, why!, wish.ready);
        // It goes on trying, as the real ones do.
        while (wish.ready <= now) wish.ready += AGAIN;
      }
      host.told?.(wish.standing, now);
    }
    this.due = now + 0.25;
  }
  private refusal(host: Host, to: AccessPoint, password: string): Refusal | undefined {
    if (to instanceof Router && to.wish.only.length && !to.wish.only.includes(host.mac)) return 'list';
    if (to.password && to.password !== password) return 'password';
    return to.guests.size < to.most || to.guests.has(host) ? undefined : 'full';
  }
  /** The network is still there. That of the lab goes when an access point comes to the desk. */
  private stands(to: AccessPoint): boolean {
    return to.up && (to instanceof Router || to.host !== undefined || !this.routers.length);
  }
  /** Boards lose an access point also while nobody asks about it, and hear who comes into their own network. */
  pass(now: number): void {
    if (now < this.due) return;
    this.due = now + 0.25;
    if (this.routers.length || this.boards.some((h) => h.own)) this.tend(now);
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

  /** The address leads out of the desk, and there is no way there. */
  beyond(from: Host, ip: string): boolean {
    return this.outside(from, ip) && !this.open(from);
  }

  /** Who has this address, as seen from `from`, and the address that `from` has there. */
  route(from: Host, ip: string): { to: Host; mine: string } | undefined {
    if (ip === '127.0.0.1' || from.networks.some((n) => from.at(n) === ip)) return { to: from, mine: ip };
    for (const net of from.networks) {
      const mine = from.at(net);
      const base = net.gateway.replace(/\d+$/, '');
      // An address of another network leads nowhere.
      if (!mine?.startsWith(base) || !ip.startsWith(base)) continue;
      const box = net instanceof Router && ip === net.gateway ? net.box : undefined;
      const to = box ?? (net.host?.at(net) === ip ? net.host : [...net.guests].find(([, at]) => at === ip)?.[0]);
      // Somebody who went out of reach has not given the address back, but hears nothing.
      if (to && from.link?.faint === undefined && to.link?.faint === undefined) return { to, mine };
    }
    return undefined;
  }

  /** The address behind a name. Only names of the desk are known, unless the person has opened the way out. `instead`: the lab stands in for a server with such a name. */
  resolve(from: Host, name: string, now: number, instead?: string): string | undefined {
    this.tend(now);
    if (this.nameless(from, name)) return undefined;
    const ip = this.addressOf(from, name, now) ?? instead;
    if (this.watch && from.link && !/^[\d.]+$/.test(name) && name !== 'localhost') this.watch.asked(from, name, ip, now);
    return ip;
  }
  private addressOf(from: Host, name: string, now: number): string | undefined {
    if (/^\d+\.\d+\.\d+\.\d+$/.test(name)) return name;
    if (name === 'localhost') return '127.0.0.1';
    const local = /^([^.]+)\.local$/i.exec(name)?.[1]?.toLowerCase();
    if (!local) {
      // A board can answer for the names in its network, and leads everybody to itself.
      const own = from.link?.to.host?.names;
      if (own && (own.name === '*' || own.name === name.toLowerCase().replace(/^www\./, ''))) return own.ip;
      // A page that stands in the way answers for every name.
      if (from.link?.to instanceof Router && this.wayOut(from) === 'page') return from.link.to.gateway;
      if (!from.uid || this.wayOut(from) !== 'yes') return undefined;
      return !this.far?.on && CLOCKS.test(name) ? CLOCK : this.far?.address(name, from, now);
    }
    for (const net of from.networks) {
      for (const host of [...(net.host ? [net.host] : []), ...net.guests.keys()]) if (host.local?.toLowerCase() === local) return host.at(net);
    }
    return undefined;
  }

  /** Asks a time server. Nothing leaves the computer for that: the answer is the clock of the computer itself. */
  time(host: Host, server: string, now: number): number {
    const name = server || 'pool.ntp.org';
    const ip = /^[\d.]+$/.test(name) ? name : CLOCK;
    if (ip !== name) this.watch?.asked(host, name, ip, now);
    this.watch?.time(host, ip, now + 0.006);
    this.far?.note({ kind: 'NTP', host: name, port: 123, by: host.uid, at: now, how: 'done' });
    return this.clock();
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
  connect(from: Host, ip: string, port: number, now: number, lock?: Lock): Socket | 'lost' | 'refused' {
    this.tend(now);
    const here = this.route(from, ip);
    const out = !here && this.open(from) && (this.outside(from, ip) || this.far!.allows(ip, port));
    const way = out ? { to: this.far!.host, mine: from.link!.ip } : here;
    if (!way) {
      if (this.open(from)) this.far!.local(from, ip, port, now);
      this.watch?.nobody(from, ip, now);
      return 'lost';
    }
    const server = out ? this.far!.server(from, ip, port, lock, now) : lock ? undefined : way.to.servers.get(port);
    if (!out && lock) from.say?.('desk lock', 'Masadaki kartlar ve modem https konuşmaz, yalnız http konuşur. Adresi http:// ile yaz, WiFiClientSecure yerine WiFiClient kullan.', 'The boards and the router on the desk do not talk https, only http. Write the address with http://, and use WiFiClient in place of WiFiClientSecure.');
    if (!server) {
      if (!out) this.watch?.shutDoor(from, ip, port, now);
      return 'refused';
    }
    const mine = new Socket(from, way.mine, 49152 + ((this.version + from.sockets.size) % 16384), now + 2 * ONE_WAY);
    const theirs = new Socket(way.to, ip, port, now + ONE_WAY);
    mine.lock = lock;
    mine.other = theirs;
    theirs.other = mine;
    if (this.watch && ip !== '127.0.0.1') {
      this.watch.opened(mine, theirs, now, out && lock ? this.far!.nameOf(ip) : undefined);
    }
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
    this.watch?.message(from, fromPort, ip, port, bytes, now);
    const group = /^2(?:2[4-9]|3\d)\./.test(ip);
    if (!group && !ip.endsWith('.255')) {
      const way = this.route(from, ip);
      way?.to.ears.get(port)?.send(now, { bytes, ip: way.mine, port: fromPort }, bytes.length);
      if (way || !this.outside(from, ip) || this.wayOut(from) !== 'yes') return true;
      // A question to a time server, as many programs write it byte by byte. Anything else does not leave this way.
      if (port !== 123 || bytes.length !== 48 || (bytes.charCodeAt(0) & 7) !== 3) return this.far?.message(from, ip, port, now), true;
      const answer = ntp(bytes.slice(40), this.clock());
      from.ears.get(fromPort)?.send(now + 0.03, { bytes: answer, ip, port }, 48);
      this.watch?.heard(from, fromPort, ip, port, answer, now + 0.033);
      this.far?.note({ kind: 'NTP', host: this.far.nameOf(ip), port, by: from.uid, at: now, how: 'done' });
      return true;
    }
    for (const net of from.networks) {
      const mine = from.at(net)!;
      if (!group && ip !== '255.255.255.255' && !ip.startsWith(net.gateway.replace(/\d+$/, ''))) continue;
      for (const to of [...(net.host ? [net.host] : []), ...net.guests.keys()]) if (to !== from && from.link?.faint === undefined && to.link?.faint === undefined && (!group || to.groups.has(ip))) to.ears.get(port)?.send(now, { bytes, ip: mine, port: fromPort }, bytes.length);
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
    line.talk = this.watch?.talk(from, ip!, 49152 + ((this.version * 7) % 16384), a.port, now);
    line.talk?.upgrade(a.path, a.host, now + 2 * ONE_WAY);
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
export { readAddress, Reader, REASONS, writeAddress, writeMessage, type Address } from './net-http.ts';
export { webSocketFrame } from './net-frames.ts';
export { hmac256, sha1, sha256 } from './hash.ts';
export { AccessPoint, Host, type Standing } from './net-way.ts';
export { FIVE, HEARS, JOINS, LOSES, megahertz, Router, ROUTER, signalAt, type PointWish } from './net-points.ts';
export { FAR, Far, PUBLIC_BROKERS, reason as farReason, type Asked, type Carrier, type FarAnswer, type FarLine, type FarQuestion, type FarTrouble, type FarWait } from './net-far.ts';
export { plainHost, rangeOf, rangeOfHost, type Range } from './net-range.ts';
export { PACKETS, Watch, type End, type PacketKind, type Seen } from './net-watch.ts';
export type { Packet };
