import { Reader, writeMessage } from './net-http.ts';
import { mqtt, MqttReader, type Hello } from './net-mqtt-bytes.ts';
import type { Post } from './net-mqtt.ts';
import { plainHost, rangeOf, rangeOfHost } from './net-range.ts';
import { Host, Server, type Socket } from './net-way.ts';
import type { Lock } from './net.ts';

/**
 * The way from the desk into the real internet. It is shut until the person opens it for this project, and even then only
 * requests for web pages and messages of MQTT pass: this file looks at each one before something else carries it out.
 */

/**
 * Why nothing came back. `shut`: the person has not opened the way. `local`: the address leads into the home network or to this
 * computer. `many`: too many requests in a short time. `moved`: the server sends on to another address that cannot be looked at.
 * `page`: a browser may not read the answer, or may not ask at all. `plain`: a safe page may not ask over http.
 * `lock`: this computer does not trust the certificate of the server.
 */
export type FarTrouble = 'shut' | 'local' | 'many' | 'moved' | 'page' | 'plain' | 'large' | 'late' | 'failed' | 'lock' | 'door' | 'speech';

export interface FarQuestion {
  secure: boolean;
  /** A name or an address, written plainly. */
  host: string;
  port: number;
  method: string;
  /** With the slash in front. */
  path: string;
  headers: readonly (readonly [string, string])[];
  /** Bytes. */
  body: string;
  /** The person has allowed this very address by hand although it lies in the home network. */
  byHand: boolean;
}
export interface FarAnswer {
  status: number;
  reason: string;
  headers: readonly (readonly [string, string])[];
  body: string;
}
/** A question that is on its way. The circuit looks at it from time to time. */
export interface FarWait {
  answer?: FarAnswer | undefined;
  trouble?: FarTrouble | undefined;
  stop(): void;
}
/** A WebSocket to a broker. */
export interface FarLine {
  state: 'opening' | 'open' | 'shut';
  /** Bytes that came and that nobody has taken. */
  readonly inbox: string[];
  send(bytes: string): void;
  close(): void;
}
/** What really carries something out of this computer. In tests a pretended one stands here. */
export interface Carrier {
  ask(question: FarQuestion): FarWait;
  dial(address: string): FarLine;
}

/** One line in the list of addresses that programs have asked for. */
export interface Asked {
  kind: 'HTTP' | 'HTTPS' | 'MQTT' | 'NTP' | 'DNS' | 'UDP';
  host: string;
  port: number;
  /** The board whose program asked. */
  by: string;
  count: number;
  /** Second of the circuit at which it was the last time. */
  at: number;
  how: 'waits' | 'done' | 'refused' | 'failed';
  why?: FarTrouble | undefined;
  status?: number | undefined;
}

export const FAR = { body: 64 * 1024, answer: 1024 * 1024, atOnce: 4, minute: 60, list: 200, seconds: 20 } as const;

/** Brokers that everybody may use, and where each one takes WebSockets, from the pages of their makers. */
const BROKERS: Record<string, string> = {
  'broker.hivemq.com': 'wss://broker.hivemq.com:8884/mqtt',
  'broker.emqx.io': 'wss://broker.emqx.io:8084/mqtt',
  'test.mosquitto.org': 'wss://test.mosquitto.org:8081/mqtt',
};
export const PUBLIC_BROKERS: readonly string[] = Object.keys(BROKERS);

/** Headers that belong to the one who carries the question, or that would say more than the program did. */
const OWN_HEADERS = /^(?:host|connection|content-length|transfer-encoding|accept-encoding|cookie2?|origin|referer|te|trailer|upgrade|expect|keep-alive|proxy-.*|sec-.*)$/i;
/** In answers the length is counted anew, and the body is plain by then. */
const DROPPED = /^(?:connection|content-length|content-encoding|transfer-encoding|keep-alive|trailer|upgrade|alt-svc|set-cookie2?)$/i;
const CERTIFICATE = /-----BEGIN CERTIFICATE-----[\sA-Za-z0-9+/=]{100,}-----END CERTIFICATE-----/;

export class Far {
  /** Open for this project. Only the person changes that. */
  on = false;
  /** Goes up when the list changes. */
  version = 0;
  readonly asked: Asked[] = [];
  /** Addresses in the home network that the person has allowed by hand, such as 192.168.1.50:80. */
  readonly byHand = new Set<string>();
  /** Everybody behind the router at once. */
  readonly host = new Host('', '5A:1C:0F:00:01:00', 'internet');
  /** What boards were told about a way that is shut, and how to take it back. */
  private readonly told = new Map<string, () => void>();
  private readonly carrier: Carrier;
  /** Names get an address from a range that no server has: what the real one is cannot be seen from here. */
  private readonly names = new Map<string, string>();
  private readonly addresses = new Map<string, string>();
  private readonly moments: number[] = [];
  private readonly waits = new Set<FarWait>();
  private readonly clock: () => number;

  constructor(carrier: Carrier, clock: () => number = () => Date.now()) {
    this.carrier = carrier;
    this.clock = clock;
  }

  /** Shuts the way and forgets everything: another project is on the desk, and nobody has allowed it anything. */
  forget(): void {
    this.on = false;
    for (const w of this.waits) w.stop();
    this.waits.clear();
    this.asked.length = 0;
    this.byHand.clear();
    this.names.clear();
    this.addresses.clear();
    this.told.clear();
    this.version++;
  }

  /** The person has opened a way, so nobody has to read any longer that it is shut. */
  opened(): void {
    for (const back of this.told.values()) back();
    this.told.clear();
    this.version++;
  }
  /** Tells a board about a shut way. */
  hint(from: Host, key: string, tr: string, en: string): void {
    from.say?.(key, tr, en);
    this.told.set(`${from.uid} ${key}`, () => from.unsay?.(key));
  }

  /** Writes down that somebody asked for an address. The same one again only counts up. */
  note(entry: Omit<Asked, 'count'>): Asked {
    const same = this.asked.find((a) => a.host === entry.host && a.port === entry.port && a.kind === entry.kind && a.by === entry.by);
    this.version++;
    if (same) return Object.assign(same, { why: undefined, status: undefined }, entry, { count: same.count + 1 });
    const one = { ...entry, count: 1 };
    this.asked.push(one);
    if (this.asked.length > FAR.list) this.asked.shift();
    return one;
  }

  /** An address for a name on the internet. Undefined when the way is shut or the name leads somewhere else. */
  address(name: string, from: Host, now: number): string | undefined {
    const host = plainHost(name);
    if (!host) return undefined;
    const old = this.names.get(host);
    if (this.on && old) return old;
    const local = rangeOfHost(host) !== 'public' && ![...this.byHand].some((a) => a.startsWith(`${host}:`));
    if (!this.on || local) {
      this.note({ kind: 'DNS', host, port: 53, by: from.uid, at: now, how: 'refused', why: this.on ? 'local' : 'shut' });
      if (this.on) this.tell(from, 'local', host);
      return undefined;
    }
    if (rangeOf(host)) return host;
    const n = this.names.size + 1;
    const ip = `198.18.${(n >> 8) & 255}.${n & 255}`;
    this.names.set(host, ip);
    this.addresses.set(ip, host);
    return ip;
  }
  /** The name for which this address was given out. */
  nameOf(ip: string): string {
    return this.addresses.get(ip) ?? ip;
  }
  /** This address does not stand for the real one. */
  isPretended = (ip: string): boolean => this.addresses.has(ip);
  allows(host: string, port: number): boolean {
    return this.byHand.has(`${this.nameOf(host)}:${port}`);
  }
  /** Somebody asked for an address in the home network that nobody on the desk has. */
  local(from: Host, ip: string, port: number, now: number): void {
    if (rangeOf(ip) !== 'local') return;
    this.note({ kind: port === 443 ? 'HTTPS' : 'HTTP', host: ip, port, by: from.uid, at: now, how: 'refused', why: 'local' });
    this.tell(from, 'local', `${ip}:${port}`);
  }

  /** A single message of UDP. None of them leaves the computer. */
  message(from: Host, ip: string, port: number, now: number): void {
    const host = this.nameOf(ip);
    const why = this.on ? 'speech' : 'shut';
    this.note({ kind: 'UDP', host, port, by: from.uid, at: now, how: 'refused', why });
    this.tell(from, why, host, port);
  }

  /** Why nothing may go there. Undefined when it may. */
  private stops(host: string, port: number): FarTrouble | undefined {
    if (!this.on) return 'shut';
    if (this.byHand.has(`${host}:${port}`)) return undefined;
    if (rangeOfHost(host) !== 'public') return 'local';
    // Below are mail, printers and files of others, and no pages.
    return port === 80 || port === 443 || (port >= 1024 && port < 65536) ? undefined : 'door';
  }
  private tooMany(): boolean {
    const now = this.clock();
    while (this.moments.length && this.moments[0]! < now - 60_000) this.moments.shift();
    for (const w of this.waits) if (w.answer || w.trouble) this.waits.delete(w);
    return this.moments.length >= FAR.minute || this.waits.size >= FAR.atOnce;
  }

  /** Somebody on the desk calls a server on the internet. Undefined when that goes nowhere. */
  server(from: Host, ip: string, port: number, lock: Lock | undefined, now: number): Server | undefined {
    const host = this.nameOf(ip);
    const kind = lock ? 'HTTPS' : 'HTTP';
    const refused = (why: FarTrouble): undefined => {
      this.note({ kind, host, port, by: from.uid, at: now, how: 'refused', why });
      this.tell(from, why, host, port);
    };
    const why = this.stops(host, port);
    if (why) return refused(why);
    if (lock && !this.trusts(from, lock, host)) return undefined;
    return new Server(this.host, port, (socket, start) => this.greet(from, host, port, socket, start));
  }

  /** Whether the board would let this server in, by what its program gave it to check with. */
  private trusts(from: Host, lock: Lock, host: string): boolean {
    if (lock.trust === 'none') {
      from.say?.('no trust', `Kart ${host} sunucusuna güvenip güvenmeyeceğini bilmiyor, bu yüzden bağlanmadı. Gerçek kart da bağlanmaz. Sınamak için client.setInsecure(); yaz; gerçek bir işte sunucunun kök sertifikasını client.setCACert(sertifika); ile ver.`, `The board does not know whether it can trust the server ${host}, so it did not connect. A real board does not either. Write client.setInsecure(); to try it; for real work give it the root certificate of the server with client.setCACert(certificate);`);
      return false;
    }
    if (lock.trust === 'given' && !CERTIFICATE.test(lock.text ?? '')) {
      from.say?.('bad certificate', 'setCACert içindeki metin sertifika değil: "-----BEGIN CERTIFICATE-----" ile başlamalı, "-----END CERTIFICATE-----" ile bitmeli, aradaki satırlar eksiksiz olmalı. Kart bağlanmadı.', 'The text in setCACert is no certificate: it has to begin with "-----BEGIN CERTIFICATE-----" and end with "-----END CERTIFICATE-----", with all lines in between. The board did not connect.');
      return false;
    }
    if (lock.trust === 'given') from.say?.('certificate', `Burada ${host} sunucusunun sertifikasına senin metnin değil, bilgisayarın bakar. Gerçek kartta yalnız o sunucunun kök sertifikası işe yarar; yanlışsa kart bağlanmaz.`, `Here your computer checks the certificate of ${host}, not your text. On a real board only the root certificate of that server works; with a wrong one the board does not connect.`);
    if (lock.trust === 'any') from.say?.('insecure', `Kart, ${host} gerçekten o mu diye bakmadan bağlandı: sertifika denetlenmiyor. Sınamak için iyidir; parola ya da kişisel bilgi gönderecek bir programda kök sertifikayı ver (setCACert).`, `The board did not check whether this really is ${host}: it looks at no certificate. That is fine for a try; a program that sends a password or anything personal needs the root certificate (setCACert).`);
    return true;
  }

  private greet(from: Host, host: string, port: number, socket: Socket, start: number): void {
    const reader = new Reader(false);
    const mine = socket.other;
    // Some programs put the lock on after they have connected.
    const kind = () => (mine.lock ? 'HTTPS' : 'HTTP');
    let words = '';
    let wait: FarWait | undefined;
    let entry: Asked | undefined;
    const fail = (why: FarTrouble, now: number) => {
      entry = this.note({ kind: kind(), host, port, by: from.uid, at: now, how: why === 'failed' || why === 'late' || why === 'moved' || why === 'page' || why === 'plain' || why === 'large' || why === 'lock' ? 'failed' : 'refused', why });
      this.tell(from, why, host, port);
      mine.fate = why === 'late' ? 'late' : 'refused';
      socket.heard = undefined;
      socket.close(now);
    };
    const answer = (now: number, status: string, headers: readonly (readonly [string, string])[], body: string, bare = false) => {
      socket.heard = undefined;
      socket.write(now, writeMessage(`HTTP/1.1 ${status}`, [...headers, ['Content-Length', String(body.length)], ['Connection', 'close']], bare ? '' : body));
      socket.close(now);
    };
    const hear = (from_: number) => {
      const now = Math.max(from_, socket.arrives);
      const bytes = socket.read(now);
      if (wait) {
        // Whoever asked does not want the answer any more.
        if (socket.left) (wait.stop(), (wait = mine.stir = socket.heard = undefined));
        return;
      }
      // The first line says whether this is a request for a page.
      words = (words + bytes).slice(0, 8192);
      if (words && (!/^[A-Z]{1,7}(?: |$)/.test(words) || (words.includes('\n') ? !/^\S+ \S+ HTTP\/1\.[01]\r?\n/.test(words) : words.length > 8000))) return fail('speech', now);
      reader.add(bytes);
      if (reader.body.length > FAR.body) return fail('large', now);
      if (!reader.done) return;
      const [, method, path] = /^([A-Z]{3,7}) (\/\S*) HTTP\/1\.[01]$/.exec(reader.first ?? '') ?? [];
      if (!method || path!.length > 4096 || method === 'CONNECT' || method === 'TRACE') return fail('speech', now);
      if (!mine.lock && port === 443) from.say?.('plain 443', 'Program 443 numaralı kapıya kilitsiz bağlandı, sunucu bunu kabul etmez (400). https için WiFiClientSecure kullan.', 'The program went to port 443 without a lock, which the server does not take (400). Use WiFiClientSecure for https.');
      if (!mine.lock && port === 443) return answer(now, '400 Bad Request', [['Content-Type', 'text/plain']], 'This port wants https.');
      const why = this.stops(host, port) ?? (this.tooMany() ? 'many' : undefined);
      if (why) return fail(why, now);
      this.moments.push(this.clock());
      entry = this.note({ kind: kind(), host, port, by: from.uid, at: now, how: 'waits' });
      this.waits.add((wait = this.carrier.ask({ secure: mine.lock !== undefined, host, port, method, path: path!, headers: reader.headers.filter(([k, v]) => /^[\w!#$%&'*+.^`|~-]{1,100}$/.test(k) && v.length < 4096 && !OWN_HEADERS.test(k)).slice(0, 50), body: reader.body, byHand: this.byHand.has(`${host}:${port}`) })));
      mine.stir = (t) => {
        if (!wait?.answer && !wait?.trouble) return;
        const { answer: got, trouble } = wait;
        mine.stir = wait = undefined;
        if (trouble || !got) return fail(trouble ?? 'failed', t);
        if (got.body.length > FAR.answer) return fail('large', t);
        Object.assign(entry!, { how: 'done', status: got.status, at: t });
        this.version++;
        answer(t, `${got.status} ${got.reason}`.trim(), got.headers.filter(([k]) => !DROPPED.test(k)), got.body, method === 'HEAD');
      };
    };
    socket.heard = hear;
    hear(start);
  }

  /** Says once why nothing came. */
  private tell(from: Host, why: FarTrouble, host: string, port = 0): void {
    const [tr, en] = reason(why, host, port);
    if (why === 'local') this.hint(from, `far ${why} ${host}`, tr, en);
    else from.say?.(`far ${why} ${host}`, tr, en);
  }

  // Messages over MQTT

  /** The place where a public broker takes WebSockets. Undefined: the lab stands in for this one. */
  broker(name: string): string | undefined {
    return this.on ? BROKERS[plainHost(name) ?? ''] : undefined;
  }
  join(from: Host, name: string, hello: Hello, now: number): FarMember {
    const host = plainHost(name)!;
    const entry = this.note({ kind: 'MQTT', host, port: 1883, by: from.uid, at: now, how: 'waits' });
    from.say?.('mqtt far', `Mesajlar gerçekten "${host}" sunucusuna gidiyor. Orada herkes her mesajı okuyabilir: kişisel bir şey gönderme ve konu adını kimsenin bulamayacağı gibi seç.`, `The messages really go to the server "${host}". Everybody can read every message there: send nothing personal, and choose a topic that nobody guesses.`);
    return new FarMember(this.carrier.dial(BROKERS[host]!), hello, this, entry);
  }
}

/** A board at a broker on the internet. */
export class FarMember {
  state: 'opening' | 'on' | 'off' = 'opening';
  /** The number with which the broker said no, see the standard. */
  code = 0;
  private readonly line: FarLine;
  private readonly reader = new MqttReader();
  private readonly hello: Hello;
  private greeted = false;
  private number = 0;
  private last = 0;
  private readonly far: Far;
  private readonly entry: Asked;
  private readonly moments: number[] = [];

  constructor(line: FarLine, hello: Hello, far: Far, entry: Asked) {
    this.line = line;
    this.hello = hello;
    this.far = far;
    this.entry = entry;
  }

  /** Takes what came, and gives the messages in it. */
  look(now: number): Post[] {
    const out: Post[] = [];
    if (this.state === 'off') return out;
    if (!this.far.on) return this.close(), out;
    if (this.line.state === 'open' && !this.greeted) {
      this.greeted = true;
      this.line.send(mqtt.connect(this.hello));
      this.last = now;
    }
    for (const bytes of this.line.inbox.splice(0))
      for (const { kind, n, post } of this.reader.add(bytes)) {
        if (kind === 2) {
          this.code = n;
          this.state = n ? 'off' : 'on';
          this.entry.how = n ? 'failed' : 'done';
          this.far.version++;
        } else if (post) out.push(post);
      }
    if (this.line.state === 'shut' || this.reader.broken) {
      if (this.state === 'opening') Object.assign(this.entry, { how: 'failed', why: 'failed' });
      this.close();
    }
    // The broker wants a sign of life now and then.
    if (this.state === 'on' && this.hello.keep && now - this.last > this.hello.keep / 2) this.send(mqtt.ping(), now);
    return out;
  }
  private send(bytes: string, now: number): void {
    this.last = now;
    if (this.state === 'on') this.line.send(bytes);
  }
  /** False when the program sends faster than a public server should have to bear. */
  publish(post: Post, now: number): boolean {
    while (this.moments.length && this.moments[0]! < now - 10) this.moments.shift();
    if (this.moments.length >= 50 || post.words.length > FAR.body) return false;
    this.moments.push(now);
    this.send(mqtt.publish(post), now);
    return true;
  }
  subscribe(topic: string, now: number): void {
    this.send(mqtt.subscribe((this.number = (this.number % 65535) + 1), topic), now);
  }
  unsubscribe(topic: string, now: number): void {
    this.send(mqtt.unsubscribe((this.number = (this.number % 65535) + 1), topic), now);
  }
  close(): void {
    if (this.state === 'on') this.line.send(mqtt.bye());
    this.state = 'off';
    this.line.close();
    this.far.version++;
  }
}

/** Every reason in words, and what to do about it. */
export function reason(why: FarTrouble, host: string, port = 0): [tr: string, en: string] {
  const at = port && port !== 80 && port !== 443 ? `${host}:${port}` : host;
  switch (why) {
    case 'shut':
      return [`"${at}" internette. Bu proje için internet kapalı, istek dışarı çıkmadı. Açmak istersen Ağ penceresinde "İnternet" düğmesine bas.`, `"${at}" is on the internet, which is shut for this project, so the request did not leave. To open it press "Internet" in the Network window.`];
    case 'local':
      return [`"${at}" evindeki bir adrese gider, bu yüzden istek dışarı çıkmadı. Kendi cihazınsa Ağ penceresindeki listeden bu adrese izin ver.`, `"${at}" leads to an address in your home, so the request did not leave. If it is a device of yours, allow this address in the list of the Network window.`];
    case 'many':
      return [`Program çok sık istek gönderiyor, "${at}" isteği bekletildi. Dakikada en çok ${FAR.minute} istek gider. Araya delay(5000); gibi bir bekleme koy.`, `The program asks too often, so the request to "${at}" was held back. At most ${FAR.minute} requests go out in a minute. Put a wait such as delay(5000); in between.`];
    case 'moved':
      return [`"${at}" başka bir adrese yönlendiriyor. Nereye gittiği burada görülemediği için istek durduruldu. Programa son adresi yaz.`, `"${at}" sends on to another address. Where that leads cannot be seen here, so the request was stopped. Write the final address into the program.`];
    case 'page':
      return [`"${at}" cevabı okunamadı. Tarayıcı, başka sitelerin cevabını ancak o site izin verirse gösterir (CORS); sunucu kapalı ya da sertifikası bozuk da olabilir. Gerçek kartta bu sınır yoktur.`, `The answer of "${at}" cannot be read. A browser only shows the answer of another site when that site allows it (CORS); the server may also be down or have a bad certificate. A real board has no such limit.`];
    case 'plain':
      return [`Bu sayfa https ile açıldığı için tarayıcı http adresine ("${at}") gitmez. Adres https ile de açılıyorsa onu yaz, ya da kurulan programı kullan.`, `This page was opened with https, so the browser does not go to an http address ("${at}"). Write https if the server has it, or use the installed program.`];
    case 'large':
      return [`"${at}" ile giden ya da gelen veri çok büyük. Gönderilen en çok ${FAR.body / 1024} KB, gelen en çok ${FAR.answer / 1024} KB olabilir; gerçek kartın belleği daha da küçüktür.`, `Too much goes to or comes from "${at}". At most ${FAR.body / 1024} KB may go out and ${FAR.answer / 1024} KB come back; the memory of a real board is smaller still.`];
    case 'late':
      return [`"${at}" ${FAR.seconds} saniyede cevap vermedi.`, `"${at}" gave no answer within ${FAR.seconds} seconds.`];
    case 'lock':
      return [`"${at}" sunucusunun sertifikası güvenilir değil: süresi geçmiş, başka bir ada ait ya da sunucu onu kendisi yazmış. Bağlantı kurulmadı, tarayıcılar da burada uyarı verir.`, `The certificate of "${at}" cannot be trusted: it is out of date, belongs to another name, or the server wrote it itself. No connection was made, and browsers warn here too.`];
    case 'door':
      return [`${port} numaralı kapıya istek gitmez. İnternette yalnız 80, 443 ve 1024 ile sonrası kullanılabilir.`, `No request goes to port ${port}. On the internet only 80, 443 and the ports from 1024 on can be used.`];
    case 'speech':
      return [`"${at}" adresine giden bir web isteği değil. Bu laboratuvar internete yalnız HTTP ve HTTPS isteklerini ve MQTT mesajlarını geçirir.`, `What goes to "${at}" is no web request. This lab only lets requests of HTTP and HTTPS and messages of MQTT out to the internet.`];
    default:
      return [`"${at}" adresine ulaşılamadı. Adres doğru mu, bilgisayarın internete bağlı mı?`, `"${at}" could not be reached. Is the address right, and is your computer online?`];
  }
}
