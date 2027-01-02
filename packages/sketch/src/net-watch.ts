import { fromBytes } from './lex.ts';
import { arp, checksum, dataFrame, dhcp, dns, EVERYBODY, ip as ipPacket, macBytes, NOBODY, ntp, pcap, RULE, ruleFrame, rules, SEGMENT, TCP, tcp, tls, udp, webSocketFrame } from './net-frames.ts';
import { sha1 } from './hash.ts';
import { ONE_WAY, type AccessPoint, type Host, type Refusal, type Socket, type Tap } from './net-way.ts';

/** What a packet is, as far as somebody who looks at it can tell. */
export const PACKETS = ['WiFi', 'ARP', 'DHCP', 'DNS', 'mDNS', 'NTP', 'TCP', 'UDP', 'HTTP', 'HTTPS', 'WebSocket', 'MQTT', 'ESP-NOW'] as const;
export type PacketKind = (typeof PACKETS)[number];

/** One end of a packet. */
export interface End {
  mac: string;
  /** Empty for a message that knows no addresses of this kind. */
  ip: string;
  /** What it is called in the network. Empty: everybody. */
  name: string;
  /** The board or the access point on the desk. */
  uid: string;
}
/** A packet that went through the air. */
export interface Seen {
  /** Counts up from 1. */
  n: number;
  /** Second of the circuit. */
  at: number;
  kind: PacketKind;
  from: End;
  to: End;
  /** Bytes of the whole frame. */
  size: number;
  /** What it says in simple words. */
  say: () => readonly [tr: string, en: string];
  /** The frame byte by byte. */
  pack: () => string;
}

/** So many packets are kept, and so many bytes of them. The oldest go first. */
const MOST = 3000;
const ROOM = 4 * 1024 * 1024;
/** Bytes around a packet: the frame, what stands before it, and the addresses. */
const AROUND = 24 + 8 + 20;
const group = (ip: string): boolean => /^2(?:2[4-9]|3\d)\./.test(ip);
const everybody = (ip: string): boolean => ip.endsWith('.255');
/** RFC 1112: a group has a number that is made from its address. */
const groupMac = (ip: string): string => {
  const [, b, c, d] = ip.split('.').map(Number) as [number, number, number, number];
  return ['01', '00', '5E', ...[b & 127, c, d].map((x) => x.toString(16).padStart(2, '0').toUpperCase())].join(':');
};
const ALL: End = { mac: EVERYBODY, ip: '', name: '', uid: '' };
/** The first letters of a message, when it is made of letters. */
const quote = (bytes: string): string | undefined => {
  const words = fromBytes(bytes);
  if (/[\x00-\x08\x0e-\x1f\ufffd]/.test(words)) return undefined;
  const line = words.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
};
const content = (bytes: string): readonly [string, string] => {
  const words = quote(bytes);
  return words ? [`"${words}" (${bytes.length} bayt)`, `"${words}" (${bytes.length} bytes)`] : [`${bytes.length} bayt veri`, `${bytes.length} bytes of data`];
};

const sayTime = (seconds: number): readonly [string, string] => {
  const t = new Date(seconds * 1000).toISOString();
  return [`Saat ${t.slice(11, 19)}, tarih ${t.slice(0, 10)} (dünya saati, UTC).`, `It is ${t.slice(11, 19)} on ${t.slice(0, 10)} (UTC).`];
};

/** Writes the packets of one network down, so that a person can look at them or save them. */
export class Watch {
  /** Goes up with every packet. */
  version = 0;
  readonly list: Seen[] = [];
  private count = 0;
  private room = 0;
  /** What a clock on the wall showed when the circuit began. */
  private start: number | undefined;
  private readonly clock: () => number;
  private number = 0;
  /** Which addresses each one knows by now. */
  private readonly known = new Map<Host, Map<string, string>>();
  private readonly talks = new WeakMap<Socket, Talk>();

  constructor(clock: () => number) {
    this.clock = clock;
  }

  clear(): void {
    this.list.length = 0;
    this.room = 0;
    this.version++;
  }

  /** The file that Wireshark and others open. */
  file(list: readonly Seen[] = this.list): Uint8Array<ArrayBuffer> {
    return pcap(list.map((s) => ({ at: (this.start ?? 0) + s.at, bytes: s.pack() })));
  }

  private add(at: number, kind: PacketKind, from: End, to: End, size: number, say: Seen['say'], pack: (n: number) => string): void {
    this.start ??= this.clock() - at;
    const n = ++this.count;
    const seen: Seen = { n, at, kind, from, to, size, say, pack: () => pack(n) };
    // Something is often written down a little after it has happened.
    let i = this.list.length;
    while (i > 0 && this.list[i - 1]!.at > at) i--;
    this.list.splice(i, 0, seen);
    this.room += size;
    while (this.list.length > MOST || this.room > ROOM) this.room -= this.list.shift()!.size;
    this.version++;
  }

  private end(host: Host, net: AccessPoint, ip = host.at(net) ?? ''): End {
    return { mac: host.mac, ip, name: host.name, uid: host.uid };
  }
  /** The access point itself. */
  private box(net: AccessPoint): End {
    return { mac: net.bssid, ip: net.gateway, name: fromBytes(net.name), uid: net.host?.uid ?? net.uid };
  }
  private rule(at: number, kind: number, from: End, to: End, net: AccessPoint | undefined, body: string, tr: string, en: string): void {
    const bssid = net?.bssid ?? EVERYBODY;
    this.add(at, kind === RULE.action ? 'ESP-NOW' : 'WiFi', from, to, 24 + body.length, () => [tr, en], (n) => ruleFrame(kind, to.mac, from.mac, bssid, n, body));
  }
  /** A packet of IP between two that are in the network `net`. */
  private packet(at: number, kind: PacketKind, net: AccessPoint, from: End, to: End, proto: 6 | 17, body: () => string, size: number, say: Seen['say'], part?: { at: number; more: boolean; of: number }): void {
    const up = from.mac !== net.bssid;
    const number = part?.of ?? (this.number = (this.number + 1) & 0xffff);
    this.add(at, kind, from, to, AROUND + size, say, (n) => dataFrame(up, net.bssid, from.mac, to.mac, n, 0x0800, ipPacket(number, proto, from.ip, to.ip, body(), part)));
  }
  private datagram(at: number, kind: PacketKind, net: AccessPoint, from: End, fromPort: number, to: End, toPort: number, bytes: string, say: Seen['say']): void {
    const size = 8 + bytes.length;
    const whole = () => udp(from.ip, fromPort, to.ip, toPort, bytes);
    if (size <= 1480) return this.packet(at, kind, net, from, to, 17, whole, size, say);
    // Too long for one packet: it travels in pieces.
    const of = (this.number = (this.number + 1) & 0xffff);
    for (let i = 0; i < size; i += 1480) {
      const end = Math.min(size, i + 1480);
      this.packet(at + i * 1e-6, kind, net, from, to, 17, () => whole().slice(i, end), end - i, i ? () => ['uzun mesajın devamı', 'the rest of a long message'] : say, { at: i, more: end < size, of });
    }
  }

  // Joining and leaving

  /** Looked for networks, and heard these. */
  scanned(host: Host, found: readonly AccessPoint[], at: number): void {
    const me = { mac: host.mac, ip: '', name: host.name, uid: host.uid };
    this.rule(at, RULE.askNames, me, ALL, undefined, rules.askNames(), 'Burada hangi ağlar var?', 'Which networks are here?');
    found.forEach((p, i) => {
      const name = p.hidden ? '' : p.name;
      this.rule(at + (i + 1) * 0.002, RULE.tellName, this.box(p), me, p, rules.tellName(name, p.channel, !!p.password), name ? `Ben "${fromBytes(name)}" ağıyım, kanal ${p.channel}.` : `Adını söylemeyen bir ağ, kanal ${p.channel}.`, name ? `I am the network "${fromBytes(name)}" on channel ${p.channel}.` : `A network that hides its name, on channel ${p.channel}.`);
    });
  }
  private knock(host: Host, net: AccessPoint, at: number, may = true): { me: End; box: End } {
    const [me, box] = [{ mac: host.mac, ip: '', name: host.name, uid: host.uid }, this.box(net)];
    const name = fromBytes(net.name);
    this.rule(at, RULE.prove, me, box, net, rules.prove(1), `"${name}" ağına girmek istiyor.`, `Wants to join the network "${name}".`);
    this.rule(at + 0.002, RULE.prove, box, me, net, rules.prove(2, may ? 0 : 1), may ? 'Olur, devam et.' : 'Bu MAC adresi listede yok, alınmadı (1).', may ? 'Fine, go on.' : 'This MAC address is not on the list, not taken in (1).');
    return { me, box };
  }
  joined(host: Host, net: AccessPoint, ip: string, at: number): void {
    const begin = Math.max(0, at - 0.12);
    const { me, box } = this.knock(host, net, begin);
    const locked = !!net.password;
    this.rule(begin + 0.004, RULE.askJoin, me, box, net, rules.askJoin(net.name, locked), 'Ağa katılma isteği.', 'Asks to be taken in.');
    this.rule(begin + 0.006, RULE.mayJoin, box, me, net, rules.mayJoin(locked, 0), locked ? 'Kabul edildi. Parola da doğru çıktı.' : 'Kabul edildi. Ağ parolasız.', locked ? 'Taken in. The password was right as well.' : 'Taken in. The network has no password.');
    this.known.set(host, new Map());
    if (host.fixed) return;
    const chance = (checksum(macBytes(host.mac)) << 16) | (this.count & 0xffff);
    const [nobody, all] = [{ ...me, ip: '0.0.0.0' }, { ...ALL, ip: '255.255.255.255' }];
    const step = (i: number, kind: 1 | 2 | 3 | 5, tr: string, en: string) => {
      const up = kind === 1 || kind === 3;
      this.datagram(begin + 0.03 + i * 0.02, 'DHCP', net, up ? nobody : box, up ? 68 : 67, up ? all : { ...me, ip }, up ? 67 : 68, dhcp(kind, chance, host.mac, ip, net.gateway, host.name), () => [tr, en]);
    };
    step(0, 1, 'Bana adres verecek biri var mı?', 'Is there somebody who gives me an address?');
    step(1, 2, `${ip} senin olabilir.`, `You could have ${ip}.`);
    step(2, 3, `${ip} adresini istiyorum.`, `I would like ${ip}.`);
    step(3, 5, `${ip} artık senin. Dışarı çıkış ve ad sorma adresi: ${net.gateway}`, `${ip} is yours. The way out and the one to ask for names is ${net.gateway}`);
  }
  refused(host: Host, net: AccessPoint, why: Refusal, at: number): void {
    const { me, box } = this.knock(host, net, Math.max(0, at - 0.05), why !== 'list');
    if (why === 'password') this.rule(at, RULE.leave, box, me, net, rules.leave(15), 'Parola yanlış, ağa alınmadı (neden 15).', 'The password is wrong, so it is not taken in (reason 15).');
    else if (why === 'full') this.rule(at, RULE.mayJoin, box, me, net, rules.mayJoin(!!net.password, 17), 'Ağda yer yok, alınmadı (17).', 'No room left, not taken in (17).');
  }
  left(host: Host, net: AccessPoint, ip: string, at: number): void {
    this.known.delete(host);
    this.rule(at, RULE.leave, this.end(host, net, ip), this.box(net), net, rules.leave(8), 'Ağdan çıkıyorum (neden 8).', 'I am leaving the network (reason 8).');
  }

  // Addresses

  private at(net: AccessPoint, ip: string): Host | undefined {
    return [...net.guests.keys(), net.host].find((h) => h?.at(net) === ip);
  }
  /** Who stands behind an address: somebody in the same network, or the access point, which passes it on. */
  private other(from: Host, net: AccessPoint, ip: string): End {
    const box = this.box(net);
    if (ip === net.gateway) return box;
    const there = this.at(net, ip);
    return there && there !== from ? this.end(there, net, ip) : { ...box, ip, name: '', uid: '' };
  }
  /** The network over which somebody reaches this address. */
  private net(host: Host, ip: string): AccessPoint | undefined {
    return host.networks.find((n) => ip.startsWith(n.gateway.replace(/\d+$/, ''))) ?? host.networks[0];
  }
  /** What somebody knows by now. */
  private book(of: Host): Map<string, string> {
    let known = this.known.get(of);
    if (!known) this.known.set(of, (known = new Map()));
    return known;
  }
  /** Before the first packet to an address everybody has to ask whose it is. Gives the moment from which that packet may go. */
  private ask(from: Host, net: AccessPoint, ip: string, at: number, silent = false): number {
    const near = ip.startsWith(net.gateway.replace(/\d+$/, '')) ? ip : net.gateway;
    const known = this.book(from);
    if (known.has(near)) return at;
    const [me, to] = [this.end(from, net), this.other(from, net, near)];
    const row = (t: number, answer: boolean, a: End, b: End, tr: string, en: string) => {
      const up = a.mac !== net.bssid;
      this.add(t, 'ARP', a, answer ? b : ALL, 24 + 8 + 28, () => [tr, en], (n) => dataFrame(up, net.bssid, a.mac, answer ? b.mac : EVERYBODY, n, 0x0806, arp(answer, a.mac, a.ip, answer ? b.mac : NOBODY, b.ip)));
    };
    row(at, false, me, { ...to, ip: near }, `${near} kimin? ${me.ip} soruyor.`, `Who has ${near}? ${me.ip} asks.`);
    if (silent) return at;
    known.set(near, to.mac);
    // Who is asked learns from the question who asks.
    const there = this.at(net, near);
    if (there) this.book(there).set(me.ip, me.mac);
    row(at + 0.0005, true, { ...to, ip: near }, me, `${near} benim, numaram ${to.mac}.`, `${near} is me, my number is ${to.mac}.`);
    return at + 0.001;
  }
  /** Somebody asked where a name leads. */
  asked(from: Host, name: string, ip: string | undefined, at: number): void {
    const net = from.link?.to ?? from.own;
    if (!net) return;
    // The program goes on once the answer is there, so the question was a little before.
    const now = Math.max(0, at - ONE_WAY - 0.001);
    const me = this.end(from, net);
    const n = (this.number = (this.number + 1) & 0xffff);
    if (/\.local$/i.test(name)) {
      const all = { ...ALL, ip: '224.0.0.251', mac: groupMac('224.0.0.251') };
      this.datagram(now, 'mDNS', net, me, 5353, all, 5353, dns(n, name, undefined, true), () => [`${name} kim? Herkese soruyor.`, `Who is ${name}? It asks everybody.`]);
      if (ip) this.datagram(now + ONE_WAY, 'mDNS', net, this.other(from, this.net(from, ip) ?? net, ip), 5353, all, 5353, dns(n, name, ip, true), () => [`${name} benim: ${ip}`, `${name} is me: ${ip}`]);
      return;
    }
    if (net === from.own) return;
    this.ask(from, net, net.gateway, now);
    // The program may have chosen another server for names. The way there leads over the router.
    const box = from.ways?.names ? { ...this.box(net), ip: from.ways.names } : this.box(net);
    this.datagram(now + 0.001, 'DNS', net, me, 49152 + (n % 16384), box, 53, dns(n, name, undefined, false), () => [`${name} hangi adreste?`, `Where is ${name}?`]);
    this.datagram(now + 0.001 + ONE_WAY, 'DNS', net, box, 53, me, 49152 + (n % 16384), dns(n, name, ip ?? 'none', false), () => (ip ? [`${name} adresi ${ip}`, `${name} is at ${ip}`] : [`${name} bulunamadı.`, `${name} was not found.`]));
  }

  // Messages of UDP

  message(from: Host, fromPort: number, ip: string, port: number, bytes: string, now: number): void {
    if (ip === '127.0.0.1') return;
    const net = this.net(from, ip);
    if (!net || from.at(net) === ip) return;
    const many = group(ip) || everybody(ip);
    const near = ip.startsWith(net.gateway.replace(/\d+$/, ''));
    // Nobody answers the question, so the message itself never goes.
    if (!many && near && ip !== net.gateway && !this.at(net, ip)) return void this.ask(from, net, ip, now, true);
    const when = many ? now : this.ask(from, net, ip, now);
    const to = many ? { ...ALL, ip, mac: group(ip) ? groupMac(ip) : EVERYBODY } : this.other(from, net, ip);
    const kind: PacketKind = port === 53 || fromPort === 53 ? 'DNS' : port === 5353 ? 'mDNS' : port === 123 || fromPort === 123 ? 'NTP' : 'UDP';
    this.datagram(when, kind, net, this.end(from, net), fromPort, to, port, bytes, () => (kind === 'NTP' ? ['Saat kaç?', 'What time is it?'] : content(bytes)));
  }
  /** The same, from somebody on the internet. */
  heard(to: Host, toPort: number, ip: string, port: number, bytes: string, now: number): void {
    const net = to.link?.to;
    if (net) this.datagram(now, port === 123 ? 'NTP' : 'UDP', net, this.other(to, net, ip), port, this.end(to, net), toPort, bytes, () => (port === 123 ? sayTime(this.clock()) : content(bytes)));
  }
  /** Somebody asked a server for the time. */
  time(from: Host, server: string, now: number): void {
    const net = from.link?.to;
    if (!net) return;
    const clock = (t: number) => (this.start ?? this.clock() - now) + t;
    const [me, far] = [this.end(from, net), this.other(from, net, server)];
    this.datagram(now, 'NTP', net, me, 123, far, 123, ntp(clock(now)), () => ['Saat kaç?', 'What time is it?']);
    this.datagram(now + 0.04, 'NTP', net, far, 123, me, 123, ntp(clock(now), clock(now + 0.02)), () => sayTime(clock(now)));
  }

  // Connections

  /** A connection that somebody opens. `lock`: what goes over it is locked, and this is the name of the server. */
  talk(from: Host, ip: string, fromPort: number, port: number, now: number, lock?: string): Talk | undefined {
    const net = this.net(from, ip);
    if (!net || ip === '127.0.0.1' || from.at(net) === ip) return undefined;
    this.ask(from, net, ip, now);
    return new Talk((...row) => this.packet(row[0], row[1], net, ...row[2]), this.end(from, net), fromPort, this.other(from, net, ip), port, now, lock);
  }
  opened(mine: Socket, theirs: Socket, now: number, lock?: string): void {
    const talk = this.talk(mine.host, theirs.ip, mine.port, theirs.port, now, lock);
    if (!talk) return;
    this.talks.set(mine, talk);
    this.talks.set(theirs, talk);
    const tap: Tap = { sent: (from, bytes, t) => talk.send(from === mine, bytes, Math.max(t, talk.since)), shut: (from, t) => talk.close(from === mine, Math.max(t, talk.since)) };
    mine.tap = theirs.tap = tap;
  }
  /** Somebody is there, but nobody waits at this port. */
  shutDoor(from: Host, ip: string, port: number, now: number): void {
    const net = this.net(from, ip);
    if (!net || ip === '127.0.0.1' || from.at(net) === ip) return;
    this.ask(from, net, ip, now);
    const [me, to, mine, seq] = [this.end(from, net), this.other(from, net, ip), 49152 + (this.count % 16384), this.count * 64000];
    this.packet(now + 0.001, 'TCP', net, me, to, 6, () => tcp(me.ip, mine, ip, port, seq, 0, TCP.syn, ''), 24, () => [`${port} numaralı kapıya bağlanmak istiyor.`, `Wants to connect to port ${port}.`]);
    this.packet(now + 0.001 + ONE_WAY, 'TCP', net, to, me, 6, () => tcp(ip, port, me.ip, mine, 0, seq + 1, TCP.rst | TCP.ack, ''), 20, () => [`${port} numaralı kapıda dinleyen yok.`, `Nobody listens at port ${port}.`]);
  }
  /** Nobody has this address. */
  nobody(from: Host, ip: string, now: number): void {
    const net = this.net(from, ip);
    if (!net) return;
    if (ip.startsWith(net.gateway.replace(/\d+$/, ''))) return void this.ask(from, net, ip, now, true);
    this.ask(from, net, ip, now);
    const [me, to] = [this.end(from, net), this.other(from, net, ip)];
    this.packet(now + 0.001, 'TCP', net, me, to, 6, () => tcp(me.ip, 49152, ip, 80, 1, 0, TCP.syn, ''), 24, () => [`${ip} adresine bağlanmak istiyor. Cevap gelmedi.`, `Wants to connect to ${ip}. No answer came.`]);
  }

  // Board to board without a network

  espNow(from: { mac: string; uid: string; name: string }, to: { mac: string; uid: string; name: string } | undefined, body: string, now: number): void {
    const [me, them] = [{ ...from, ip: '' }, to ? { ...to, ip: '' } : ALL];
    const frame = rules.espNow((this.count * 2654435761) >>> 0, body);
    this.add(now, 'ESP-NOW', me, them, 24 + frame.length, () => content(body), (n) => ruleFrame(RULE.action, them.mac, me.mac, EVERYBODY, n, frame));
  }
}

type Row = [at: number, kind: PacketKind, rest: [from: End, to: End, proto: 6 | 17, body: () => string, size: number, say: Seen['say']]];

/** One connection of TCP as it goes through the air: every packet with its place in the stream. */
export class Talk {
  /** Moment from which bytes may go. */
  readonly since: number;
  private readonly write: (...row: Row) => void;
  private readonly ends: readonly [End, End];
  private readonly ports: readonly [number, number];
  /** Number of the next byte of each side. */
  private readonly seq: [number, number];
  /** Whether a side has got something for which it has not said thank you. */
  private readonly owes: [number, number] = [-1, -1];
  private readonly shut: [boolean, boolean] = [false, false];
  private readonly lock: string | undefined;
  /** Moment of the last packet. None goes before one that was written down earlier, so that the numbers fit. */
  private last = 0;
  /** What both ends talk, once somebody has said so. */
  speech: PacketKind;

  constructor(write: (...row: Row) => void, from: End, fromPort: number, to: End, port: number, now: number, lock: string | undefined) {
    this.write = write;
    this.ends = [from, to];
    this.ports = [fromPort, port];
    this.lock = lock;
    this.speech = 'TCP';
    const start = (Math.floor(now * 250_000) * 64 + fromPort) >>> 0;
    this.seq = [start, (start ^ 0x5bd1e995) >>> 0];
    this.row(0, now + 0.001, TCP.syn, '', 'TCP', () => [`${port} numaralı kapıya bağlanmak istiyor.`, `Wants to connect to port ${port}.`]);
    this.row(1, now + 0.001 + ONE_WAY, TCP.syn | TCP.ack, '', 'TCP', () => ['Olur, bağlanalım.', 'Fine, let us connect.']);
    this.row(0, now + 0.0015 + ONE_WAY, TCP.ack, '', 'TCP', () => ['Bağlandık.', 'We are connected.']);
    this.since = now + 2 * ONE_WAY;
    if (lock === undefined) return;
    this.speech = 'HTTPS';
    this.bytes(0, this.since - 0.0005, tls.hello(lock, 'coff'), () => [`"${lock}" ile kilitli konuşmak istiyorum (TLS).`, `I want to talk with "${lock}" behind a lock (TLS).`]);
    this.bytes(1, this.since - 0.0002, tls.answer('coff'), () => ['Kimliğim (sertifika) burada, kilidi kuralım.', 'Here is who I am (a certificate), let us set up the lock.']);
  }

  private row(side: 0 | 1, moment: number, flags: number, body: string, kind: PacketKind, say: Seen['say']): void {
    const at = (this.last = Math.max(this.last, moment));
    const [from, to] = [this.ends[side], this.ends[side ? 0 : 1]];
    const [mine, theirs] = [this.ports[side], this.ports[side ? 0 : 1]];
    const [seq, ack] = [this.seq[side], flags & TCP.ack ? this.seq[side ? 0 : 1] : 0];
    this.write(at, kind, [from, to, 6, () => tcp(from.ip, mine, to.ip, theirs, seq, ack, flags, body), 20 + (flags & TCP.syn ? 4 : 0) + body.length, say]);
    this.seq[side] = (seq + body.length + (flags & (TCP.syn | TCP.fin) ? 1 : 0)) >>> 0;
    this.owes[side] = -1;
  }
  /** Says that everything has come, when there is nothing else to say. */
  private thank(side: 0 | 1, at: number): void {
    if (this.owes[side] < 0) return;
    this.row(side, Math.min(at, this.owes[side] + 0.01), TCP.ack, '', 'TCP', () => ['Aldım.', 'Got it.']);
  }
  private bytes(side: 0 | 1, at: number, body: string, say: Seen['say']): void {
    const other = side ? 0 : 1;
    for (let i = 0; i < body.length; i += SEGMENT) {
      const part = body.slice(i, i + SEGMENT);
      const t = at + i * 1e-6;
      // Two packets in the same direction: the other one thanks in between.
      this.thank(other, t);
      this.row(side, t, i + SEGMENT < body.length ? TCP.ack : TCP.ack | TCP.push, part, this.speech, i ? () => [`devamı, ${part.length} bayt`, `the rest, ${part.length} bytes`] : say);
      this.owes[other] = t + ONE_WAY;
    }
  }

  /** `up`: from the one who called. */
  send(up: boolean, bytes: string, at: number): void {
    const side = up ? 0 : 1;
    if (this.shut[side]) return;
    if (this.lock !== undefined) return this.bytes(side, at, tls.locked(bytes.length), () => [`kilitli veri, ${bytes.length} bayt. İçi okunamaz.`, `locked data, ${bytes.length} bytes. Nobody can read it.`]);
    const http = /^(?:([A-Z]{3,7}) (\S+) HTTP\/1\.|HTTP\/1\.\d (\d+) ?([^\r\n]*))/.exec(bytes);
    if (http) this.speech = 'HTTP';
    this.bytes(side, at, bytes, () => {
      if (!http) return content(bytes);
      const body = bytes.slice(bytes.indexOf('\r\n\r\n') + 4).length;
      const [tr, en] = body ? [`, ${body} bayt`, `, ${body} bytes`] : ['', ''];
      return http[1] ? [http[1] === 'GET' ? `${http[2]} sayfasını istiyor (GET).` : `${http[2]} adresine gönderiyor (${http[1]}${tr}).`, http[1] === 'GET' ? `Asks for ${http[2]} (GET).` : `Sends to ${http[2]} (${http[1]}${en}).`] : [`Cevap: ${http[3]} ${http[4]}${tr}`, `Answer: ${http[3]} ${http[4]}${en}`];
    });
  }
  /** Bytes of which somebody knows what they mean. */
  tell(up: boolean, kind: PacketKind, bytes: string, at: number, tr: string, en: string): void {
    this.speech = kind;
    if (!this.shut[up ? 0 : 1]) this.bytes(up ? 0 : 1, Math.max(at, this.since), bytes, () => [tr, en]);
  }
  /** A WebSocket begins as a request for a page. */
  upgrade(path: string, host: string, at: number): void {
    const key = btoa(`coff${String(this.ports[0]).padStart(12, '0')}`);
    const accept = btoa(String.fromCharCode(...sha1(Uint8Array.from(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`, (c) => c.charCodeAt(0)))));
    this.tell(true, 'HTTP', `GET ${path} HTTP/1.1\r\nHost: ${host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\n\r\n`, at, 'Bu kapıdan WebSocket ile konuşalım mı?', 'Shall we talk over a WebSocket here?');
    this.tell(false, 'HTTP', `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`, at + ONE_WAY, 'Olur, WebSocket açık.', 'Fine, the WebSocket is open.');
  }
  frame(up: boolean, data: string, binary: boolean, at: number): void {
    this.tell(up, 'WebSocket', webSocketFrame(data, binary, up), at, ...content(data));
  }
  close(up: boolean, at: number): void {
    const side = up ? 0 : 1;
    if (this.shut[side]) return;
    this.shut[side] = true;
    this.row(side, at, TCP.fin | TCP.ack, '', 'TCP', () => ['Benim sözüm bitti.', 'I have nothing more to say.']);
    const other = side ? 0 : 1;
    if (this.shut[other]) this.row(other, at + ONE_WAY, TCP.ack, '', 'TCP', () => ['Görüşürüz.', 'Goodbye.']);
    else this.owes[other] = at + ONE_WAY;
  }
}
