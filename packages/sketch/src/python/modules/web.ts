import { Exchange, type Trouble } from '../../net-ask.ts';
import { Seat } from '../../net-seat.ts';
import { wayOut } from '../../libraries/net-why.ts';
import { apply, data, decode, field, float, int, kind, LIBRARY, register, text, type Table } from '../native.ts';
import { call, wait, type Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { ASSERTION_ERROR, Bytes, Class, Dict, EXCEPTION, hinted, INDEX_ERROR, Instance, OS_ERROR, raise, VALUE_ERROR, type Native, type Value } from '../value.ts';
import { at, host, needsRadio, netOf, nowhere, online, PATIENCE, toBytes, toChars, unknown, unreachable } from './air.ts';
import { failed, familyOf } from './board.ts';
import { setClock } from './timer.ts';

/** Modules that use the network for one thing: web pages, messages over MQTT, the time. */

const FAMILIES = ['rp2040', 'esp32', 'esp8266'];
const json = (m: Runner, f: 'dumps' | 'loads', v: Value): Value => apply(m, LIBRARY.get('json')!.open(m).get(f) as Native, [v]);
const bytes = (chars: string): Bytes => new Bytes(toBytes(chars));
/** Text or bytes, as they go over the network. */
const chars = (v: Value): string => toChars(typeof v === 'string' ? new TextEncoder().encode(v) : data(v));

// ---- requests

class Response extends Instance {
  readonly status: number;
  readonly reason: string;
  readonly headers: Dict;
  readonly body: string;
  constructor(x: Exchange) {
    super(RESPONSE);
    this.status = x.reader.status;
    this.reason = /^\S+\s+\d+\s*(.*)$/.exec(x.reader.first ?? '')?.[1] ?? '';
    this.headers = new Dict(x.reader.headers.map(([k, v]) => [k, v] as const));
    this.body = x.reader.body;
  }
}
const RESPONSE: Class = kind('Response', undefined, {
  status_code: field((_: Runner, r: Response) => r.status),
  reason: field((_: Runner, r: Response) => bytes(r.reason)),
  headers: field((_: Runner, r: Response) => r.headers),
  encoding: 'utf-8',
  content: field((m: Runner, r: Response) => (m.take(r.body.length), bytes(r.body))),
  text: field((m: Runner, r: Response) => m.text(decode(toBytes(r.body)))),
  'json()': (m: Runner, r: Response) => {
    if (!/^\s*(?:[[{"\d-]|true|false|null)/.test(r.body)) m.world.note('not json', `Gelen cevap JSON değil, bu yüzden json() olmaz. Önce print(r.status_code, r.text) ile ne geldiğine bak.`, `The answer is no JSON, so json() cannot read it. Look at what came with print(r.status_code, r.text) first.`);
    return json(m, 'loads', decode(toBytes(r.body)));
  },
  'close()': () => null,
});

/** An answer that did not come, as the exception that a program would see. */
function give(m: Runner, x: Exchange, why: Trouble, address: string, waited: boolean): never {
  const { host: name, port } = x.to ?? { host: address, port: 80 };
  switch (why) {
    case 'offline':
      online(m);
      return nowhere(m);
    case 'internet':
    case 'name':
      unknown(m, name);
      return nowhere(m, name);
    case 'lost':
    case 'refused':
      return unreachable(m, why, netOf(m).resolve(host(m), name, at(m)) ?? name, port);
    case 'empty':
      return hinted(INDEX_ERROR, `${name} bağlantıyı kabul etti ama hiçbir şey söylemeden kapattı.`, `${name} took the connection but closed it without a word.`, 'list index out of range');
    case 'broken':
      return hinted(VALUE_ERROR, `${name} cevabına HTTP satırıyla başlamadı. O kartın programı önce "HTTP/1.0 200 OK\\r\\n\\r\\n" göndermeli.`, `The answer of ${name} does not begin with a line of HTTP. The program of that board has to send "HTTP/1.0 200 OK\\r\\n\\r\\n" first.`, 'invalid syntax for integer with base 10');
    default:
      return failed(m, 'ETIMEDOUT', `${name} bağlantıyı kabul etti ama cevap vermedi.${waited ? '' : ' Süre yazılmadığı için gerçek kart burada hep beklerdi: requests.get(url, timeout=5)'}`, `${name} took the connection but gave no answer.${waited ? '' : ' A real board would wait here for ever, because the program allows it: requests.get(url, timeout=5)'}`);
  }
}

function* ask(m: Runner, method: string, url: Value, body: Value, thing: Value, headers: Value, auth: Value, timeout: Value): Steps {
  let address = text(url);
  m.took(2000);
  m.take(400);
  if (!/^https?:\/\//i.test(address)) {
    const proto = /^([\w.+-]*):\/\//.exec(address)?.[1];
    hinted(VALUE_ERROR, `Adres http:// ile başlamalı: "http://${address.replace(/^[a-z]*:?\/*/i, '') || '192.168.1.20'}/"`, `The address has to start with http://: "http://${address.replace(/^[a-z]*:?\/*/i, '') || '192.168.1.20'}/"`, proto === undefined ? 'need more than 1 values to unpack' : `Unsupported protocol: ${proto}:`);
  }
  const all: [string, string][] = headers instanceof Dict ? [...headers.map.values()].map(([k, v]) => [text(k), text(v)]) : [];
  const own = (name: string) => all.some(([k]) => k.toLowerCase() === name);
  const login = m.items(auth);
  if (auth !== null && login?.length === 2) all.push(['Authorization', `Basic ${btoa(`${text(login[0])}:${text(login[1])}`)}`]);
  let words = '';
  if (thing !== null) {
    words = chars(json(m, 'dumps', thing));
    if (!own('content-type')) all.push(['Content-Type', 'application/json']);
  } else if (body !== null) {
    if (body instanceof Dict) hinted(OS_ERROR, 'data metin ya da bytes ister. Bir sözlük için json=... yaz: requests.post(url, json=veri)', 'data takes a text or bytes. For a dictionary write json=...: requests.post(url, json=data)', 'object with buffer protocol required');
    words = chars(body);
  }
  for (let turn = 0; ; turn++) {
    const net = netOf(m);
    const x = net.ask(host(m), { address, method: turn ? 'GET' : method, headers: all, body: turn ? '' : words, patience: timeout === null ? PATIENCE : float(timeout), lock: /^https:/i.test(address) ? { trust: 'any' } : undefined }, at(m));
    yield* wait(Infinity, () => (x.look(at(m)).done ? true : undefined), 1000);
    if (x.trouble) give(m, x, x.trouble, address, timeout !== null);
    const to = x.reader.header('Location');
    if (to && x.reader.status >= 301 && x.reader.status <= 308 && turn < 5) {
      address = /^http/i.test(to) ? to : `${x.to!.scheme}://${x.to!.host}:${x.to!.port}${to}`;
      continue;
    }
    m.take(x.reader.body.length);
    m.took(x.reader.body.length);
    return new Response(x);
  }
}
const REST = 'data=None, json=None, headers=None, stream=None, auth=None, timeout=None, parse_headers=True';
const verb = (name: string) =>
  function* (m: Runner, url: Value, body: Value, thing: Value, headers: Value, _stream: Value, auth: Value, timeout: Value): Steps {
    return yield* ask(m, name, url, body, thing, headers, auth, timeout);
  };
const REQUESTS: Table = {
  Response: RESPONSE,
  *[`request(method, url, ${REST})`](m: Runner, method: Value, url: Value, body: Value, thing: Value, headers: Value, _stream: Value, auth: Value, timeout: Value): Steps {
    return yield* ask(m, text(method), url, body, thing, headers, auth, timeout);
  },
  ...Object.fromEntries(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'].map((name) => [`${name.toLowerCase()}(url, ${REST})`, verb(name)])),
};
register(
  'requests urequests',
  (m) => {
    needsRadio(m, 'requests');
    return REQUESTS;
  },
  FAMILIES,
);

// ---- umqtt

class Client extends Instance {
  readonly id: string;
  readonly server: string;
  readonly keepalive: number;
  /** Whether it joins again by itself, as the client of umqtt.robust does. */
  readonly robust: boolean;
  run: Value = null;
  member: Seat | undefined;
  will: { topic: string; words: string; kept: boolean } | undefined;
  user: string | undefined;
  password: string | undefined;
  /** Moment of the last sign of life. */
  last = 0;
  constructor(cls: Class, id: string, server: string, keepalive: number, robust: boolean) {
    super(cls);
    this.id = id;
    this.server = server;
    this.keepalive = keepalive;
    this.robust = robust;
  }

  *join(m: Runner): Steps {
    if (!online(m)) nowhere(m);
    const [net, me] = [netOf(m), host(m)];
    const near = net.near(me, this.server) || /\.local$/i.test(this.server);
    if (!near && !wayOut(m.world, me, 'mqtt', this.server)) nowhere(m, this.server);
    const hello = { id: this.id, user: this.user, password: this.password, will: this.will, keep: this.keepalive };
    this.member?.leave(at(m));
    if (!near && net.open(me) && net.far!.broker(this.server)) {
      const seat = (this.member = new Seat(net, me, this.server, hello, at(m)));
      yield* wait(m.time + 15e6, () => (seat.state(at(m)) === 'opening' ? undefined : true), 1000);
      if (seat.state(at(m)) !== 'on') {
        this.member = undefined;
        if (seat.code) return raise(MQTT, seat.code);
        seat.leave(at(m));
        return raise(OS_ERROR, -1);
      }
      seat.patience = this.keepalive ? this.keepalive * 1.5 : Infinity;
      this.last = at(m);
      return 0;
    }
    m.world.note('mqtt here', `Mesajlar "${this.server}" sunucusuna gitmez: bu laboratuvar sunucunun yerine geçer ve mesajlar bu masada kalır. Telefonun MQTT sekmesinde görünürler.`, `The messages do not go to the server "${this.server}": this lab stands in for it and they stay on this desk. You see them on the phone under MQTT.`);
    yield* wait(m.time + 50_000);
    this.member = new Seat(net, me, this.server, hello, at(m));
    this.member.patience = this.keepalive ? this.keepalive * 1.5 : Infinity;
    this.last = at(m);
    return 0;
  }

  /** Still joined? The broker throws out who is silent for longer than it promised. */
  *here(m: Runner): Steps<Seat> {
    for (;;) {
      const { member } = this;
      if (member) {
        const on = member.state(at(m)) === 'on';
        const silent = at(m) - this.last > member.patience;
        if (silent && on) m.world.note('mqtt silent', `Program ${this.keepalive} saniyeden uzun süre sunucuya bir şey göndermedi, sunucu bağlantıyı kesti. Arada client.ping() çağır ya da keepalive sayısını büyüt.`, `The program sent nothing to the server for more than ${this.keepalive} seconds, so the server closed the connection. Call client.ping() in between or take a larger keepalive.`);
        const lost = silent || !host(m).networks.length;
        if (lost) member.lose(at(m));
        if (on && !lost) return member;
      } else m.world.note('mqtt connect', 'Önce client.connect() ile sunucuya bağlan.', 'Join the server first with client.connect().');
      if (!this.robust || !member) return raise(OS_ERROR, -1);
      yield* this.join(m);
    }
  }
}
const name = (v: Value): string => (typeof v === 'string' ? toChars(new TextEncoder().encode(v)) : toChars(data(v)));

/** Hands one message to the function of the program. */
function* hand(m: Runner, c: Client, blocks: boolean): Steps {
  const member = yield* c.here(m);
  m.took(300);
  const off = () => member.state(at(m)) !== 'on';
  if (blocks) yield* wait(Infinity, () => (member.waits(at(m)) || off() || !host(m).networks.length ? true : undefined), 1000);
  const post = member.take(at(m));
  if (!post) return blocks && off() ? raise(OS_ERROR, -1) : null;
  yield* call(c.run, bytes(post.topic), bytes(post.words));
  return null;
}
const mqtt = (robust: boolean): Class =>
  kind(
    'MQTTClient(client_id, server, port=0, user=None, password=None, keepalive=0, ssl=None, ssl_params=None)',
    (_: Runner, cls: Class, id: Value, server: Value, _port: Value, user: Value, password: Value, keepalive: Value) => {
      const c = new Client(cls, name(id), text(server), int(keepalive), robust);
      if (user !== null) c.user = name(user);
      if (password !== null) c.password = name(password);
      return c;
    },
    {
      cb: field((_: Runner, c: Client) => c.run, (_, c, v) => void (c.run = v)),
      ...(robust && { DELAY: 2, DEBUG: false }),
      *'connect(clean_session=True, timeout=None)'(m: Runner, c: Client): Steps {
        return yield* c.join(m);
      },
      ...(robust && {
        *'reconnect()'(m: Runner, c: Client): Steps {
          return yield* c.join(m);
        },
      }),
      'disconnect()': (m: Runner, c: Client) => {
        c.member?.leave(at(m));
        c.member = undefined;
      },
      *'ping()'(m: Runner, c: Client): Steps {
        (yield* c.here(m)).ping(at(m));
        c.last = at(m);
        return null;
      },
      'set_callback(f)': (_: Runner, c: Client, f: Value) => void (c.run = f),
      'set_last_will(topic, msg, retain=False, qos=0)': (m: Runner, c: Client, topic: Value, words: Value, kept: Value) => void (c.will = { topic: name(topic), words: name(words), kept: m.truth(kept) }),
      *'publish(topic, msg, retain=False, qos=0)'(m: Runner, c: Client, topic: Value, words: Value, kept: Value): Steps {
        const member = yield* c.here(m);
        m.took(500);
        c.last = at(m);
        member.publish({ topic: name(topic), words: name(words), kept: m.truth(kept) }, at(m));
        return null;
      },
      *'subscribe(topic, qos=0)'(m: Runner, c: Client, topic: Value): Steps {
        if (c.run === null) hinted(ASSERTION_ERROR, 'subscribe satırından önce gelen mesajların gideceği fonksiyonu ver: client.set_callback(gelen)', 'Give the function that gets the messages before subscribe: client.set_callback(received)', 'Subscribe callback is not set');
        const member = yield* c.here(m);
        yield* wait(m.time + 20_000);
        c.last = at(m);
        member.subscribe(name(topic), at(m));
        return null;
      },
      *'check_msg()'(m: Runner, c: Client): Steps {
        return yield* hand(m, c, false);
      },
      *'wait_msg()'(m: Runner, c: Client): Steps {
        return yield* hand(m, c, true);
      },
    },
  );
const MQTT = new Class('MQTTException', [EXCEPTION]);
for (const robust of [false, true])
  register(
    // Many programs carry a copy of the module with this second name.
    robust ? 'umqtt.robust' : 'umqtt.simple umqttsimple',
    (
      (table: Table) => (m) => {
        needsRadio(m, 'umqtt');
        return table;
      }
    )({ MQTTClient: mqtt(robust), MQTTException: MQTT }),
    FAMILIES,
  );

// ---- ntptime

const Y2K = 946_684_800;
/** Seconds since 1970 from the clock of the computer. A real board gets them from a server on the internet. */
function* askTime(m: Runner, server = 'pool.ntp.org'): Steps<number> {
  if (!online(m)) nowhere(m);
  const net = netOf(m);
  if (!wayOut(m.world, host(m), 'time', server)) failed(m, 'ETIMEDOUT', 'Saat sunucusuna ulaşılamadı: kart internete çıkan bir ağda değil.', 'The time server could not be reached: the board is in no network that leads to the internet.');
  m.world.note('time from', 'Saat burada internetten değil, bilgisayarının saatinden gelir. Gerçek kartta internetteki bir saat sunucusundan gelir.', 'The time here comes from the clock of your computer, not from the internet. On a real board it comes from a time server on the internet.');
  yield* wait(m.time + 50_000);
  return Math.floor(net.time(host(m), server, at(m) - 0.05));
}
register(
  'ntptime',
  (m) => {
    needsRadio(m, 'ntptime');
    return {
      host: 'pool.ntp.org',
      timeout: 1,
      *'time()'(r: Runner): Steps {
        return (yield* askTime(r)) - (familyOf(r) === 'rp2040' ? 0 : Y2K);
      },
      *'settime()'(r: Runner): Steps {
        setClock(r, yield* askTime(r));
        return null;
      },
    };
  },
  FAMILIES,
);
