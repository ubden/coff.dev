import { charsText } from '../compile.ts';
import { takes } from '../core.ts';
import { chars, clock, hostOf } from '../libraries/net-base.ts';
import { wayOut } from '../libraries/net-why.ts';
import { bytesOf } from '../libraries/radio-bytes.ts';
import type { Library } from '../library.ts';
import { FnRef, Ref, type Machine } from '../machine.ts';
import { fitsTopic, type Post } from '../net-mqtt.ts';
import { Seat } from '../net-seat.ts';
import { ONE_WAY } from '../net-way.ts';
import { crew } from '../tasks.ts';
import type { Type } from '../types.ts';
import { openOf } from './descriptors.ts';
import { dial, lockless, nameless, plug, silent, turnedDown, type Call, type Fault } from './dial.ts';
import { whyNumber, whyWords } from './errno.ts';
import { fields, handleOf, log, put, thingOf, wake } from './kit.ts';
import { ERRORS } from './mode.ts';
import { forgotten, online, till } from './online.ts';

/** mqtt_client.h: a task of its own talks to the broker and tells the program what happens. */

const TAG = 'mqtt_client';
const BASE = chars('MQTT_EVENTS');
const { ESP_OK: OK, ESP_FAIL: FAIL, ESP_ERR_INVALID_ARG: WRONG } = ERRORS;
const [ANY, ERROR, CONNECTED, DISCONNECTED, SUBSCRIBED, UNSUBSCRIBED, PUBLISHED, DATA, BEFORE, DELETED, USER] = [-1, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9];
/** Kinds of errors. */
const [TRANSPORT, REFUSED] = [1, 2];
const REASONS = ['', 'bad protocol', 'Unknow reason', 'server unavailable', 'bad username or password', 'not authorized'];
const SCHEMES = ['', 'mqtt', 'mqtts', 'ws', 'wss'];
const PORTS: Record<string, number> = { mqtt: 1883, mqtts: 8883, ws: 80, wss: 443 };
/** Values that count when the settings say nothing: seconds until the next try, for an answer and between signs of life, bytes of the buffer. */
const USUAL = { again: 10, answer: 10, alive: 120, room: 1024, prio: 5, stack: 6144 };
/** Seconds until an answer that nobody waits for any more is forgotten, and until a message is sent once more. */
const [STALE, REPEAT] = [30, 1];

/** The settings, in the order of the struct. */
const SETTINGS = {
  broker: { address: 'const char *uri; const char *hostname; esp_mqtt_transport_t transport; const char *path; uint32_t port', verification: 'bool use_global_ca_store; __mqtt_attach_t crt_bundle_attach; const char *certificate; size_t certificate_len; const void *psk_hint_key; bool skip_cert_common_name_check; const char **alpn_protos; const char *common_name' },
  credentials: { '': 'const char *username; const char *client_id; bool set_null_client_id', authentication: 'const char *password; const char *certificate; size_t certificate_len; const char *key; size_t key_len; const char *key_password; int key_password_len; bool use_secure_element; void *ds_data' },
  session: { last_will: 'const char *topic; const char *msg; int msg_len; int qos; int retain', '': 'bool disable_clean_session; int keepalive; bool disable_keepalive; esp_mqtt_protocol_ver_t protocol_ver; int message_retransmit_timeout' },
  network: { '': 'int reconnect_timeout_ms; int timeout_ms; int refresh_connection_after_ms; bool disable_auto_reconnect; void *transport; void *if_name' },
  task: { '': 'int priority; int stack_size' },
  buffer: { '': 'int size; int out_size' },
  outbox: { '': 'uint64_t limit' },
};
const fieldNames = (text: string): string[] => text.split(';').map((f) => /\w+$/.exec(f)![0]);
/** All settings by their full names, such as broker.address.uri. */
function settings(config: unknown): Map<string, unknown> {
  const out = new Map<string, unknown>();
  Object.entries(SETTINGS).forEach(([group, parts], g) => {
    const list = fields(config)[g] as unknown[];
    let at = 0;
    for (const [part, text] of Object.entries(parts)) {
      const inner = part ? (list[at++] as unknown[]) : undefined;
      fieldNames(text).forEach((name, i) => out.set([group, part, name].filter(Boolean).join('.'), inner ? inner[i] : list[at + i]));
      if (!inner) at += fieldNames(text).length;
    }
  });
  return out;
}
const STRUCT = `struct esp_mqtt_client_config_t { ${Object.entries(SETTINGS).map(([group, parts]) => `struct ${group === 'outbox' ? 'outbox_config' : group}_t { ${Object.entries(parts).map(([part, text]) => (part ? `struct ${part}_t { ${text}; } ${part};` : `${text};`)).join(' ')} } ${group};`).join(' ')} };`;

interface Handler {
  id: number;
  run: FnRef;
  arg: unknown;
}
/** Something that the broker still has to confirm. */
interface Item {
  id: number;
  event: number;
  /** Sends it, and says after how many ways there and back the answer comes. */
  send: () => number;
  /** Kinds of quality that the broker gives, for a topic. */
  granted?: number[];
  bytes: number;
  /** Seconds: when it came into the box, when it was sent, and when the answer is here. */
  at: number;
  sent: number | undefined;
  due: number | undefined;
}
/** The fields of the event that change. */
type Told = Partial<{ event_id: number; data: unknown; data_len: number; total_data_len: number; current_data_offset: number; topic: unknown; topic_len: number; msg_id: number; retain: number; qos: number }>;
const EVENT = ['event_id', 'client', 'data', 'data_len', 'total_data_len', 'current_data_offset', 'topic', 'topic_len', 'msg_id', 'session_present', 'error_handle', 'retain', 'qos', 'dup', 'protocol_ver'];

class Client {
  scheme = '';
  host = '';
  port = 0;
  id = '';
  user: string | undefined;
  password: string | undefined;
  will: Post | undefined;
  trusts = false;
  alive = USUAL.alive;
  answer = USUAL.answer;
  pause = USUAL.again;
  again = true;
  renew = 0;
  repeat = REPEAT;
  limit = 0;
  buffer: number[] = [];

  state: 'new' | 'on' | 'wait' | 'off' = 'new';
  run = false;
  over = false;
  /** The program wants to leave, or wants another try. */
  parts = false;
  wants = false;
  task: unknown;
  /** The task of the client is at work, and others have to wait. So they do while it connects. */
  busy = false;
  joining = false;
  seat: Seat | undefined;
  socket: number | undefined;
  box: Item[] = [];
  /** Messages without a confirmation that are still in the cable. */
  stuck: Post[] = [];
  wishes = new Map<string, number>();
  own: unknown[][] = [];
  handlers: Handler[] = [];
  rest: Handler[] = [];
  /** Second at which there is something to do again. */
  next = Infinity;
  /** The broker has an address of this network. */
  private near = false;
  private since = 0;
  private number = 0;
  /** Moment of the last sign of life, and whether one is still open. */
  private beat = 0;
  private asked = false;
  readonly faults: unknown[] = [0, 0, 0, 0, 0, 0];
  readonly event: unknown[] = EVENT.map(() => 0);
  private steps: Iterator<Told | undefined> | undefined;

  /** The next thing to tell. Undefined: nothing yet. Null: the client has stopped. */
  step(m: Machine): Told | undefined | null {
    this.steps ??= this.life(m);
    const { done, value } = this.steps.next();
    return done ? ((this.steps = undefined), null) : (value as Told | undefined);
  }
  /** Whether what is sent now gets to the broker. */
  reach(m: Machine): boolean {
    const host = hostOf(m);
    return this.near ? host.networks.length > 0 && host.link?.faint === undefined : m.world.net.wayOut(host) === 'yes';
  }

  private *life(m: Machine): Generator<Told | undefined, void> {
    const now = (): number => clock(m);
    while (!this.over) {
      this.wants = this.parts = false;
      yield { event_id: BEFORE, msg_id: 0 };
      if (!(this.scheme in PORTS)) {
        log(m, 1, TAG, this.scheme ? `Not support this mqtt scheme ${this.scheme}` : 'No scheme found');
        log(m, 1, TAG, 'Failed to create transport list');
        m.world.note('mqtt scheme', 'Adresin başında mqtt:// ya da mqtts:// olmalı: .broker.address.uri = "mqtt://broker.hivemq.com"', 'The address has to start with mqtt:// or mqtts://: .broker.address.uri = "mqtt://broker.hivemq.com"');
        break;
      }
      this.port ||= PORTS[this.scheme]!;
      const joined = yield* this.join(m);
      if (joined) yield* this.talk(m);
      if (this.over) break;
      // Away from the broker: after a while comes the next try.
      while (!this.over && !(this.again ? now() - this.since > this.pause || this.wants : this.wants)) {
        this.next = this.again ? this.since + this.pause + 1e-3 : Infinity;
        yield* this.news(m);
        yield undefined;
      }
    }
    if (this.seat) this.hangUp(m);
    this.box = [];
    this.run = false;
    this.state = 'off';
  }
  /** What the program itself has put in, and messages that nobody confirmed for too long. */
  private *news(m: Machine): Generator<Told | undefined, void> {
    for (let e; (e = this.own.shift()); ) yield Object.fromEntries(EVENT.map((name, i) => [name, e[i]])) as Told;
    this.box = this.box.filter((i) => i.at > clock(m) - STALE);
  }

  private call(m: Machine): Call {
    const host = hostOf(m);
    const { net } = m.world;
    const secure = /s$/.test(this.scheme) && this.scheme !== 'ws';
    if (!online(m)) return dial(m, this.host, this.port, secure ? { trust: this.trusts ? 'system' : 'none' } : undefined, this.answer);
    // A broker on the desk or out there: this lab stands in for both.
    const near = (this.near = net.near(host, this.host) || /\.local$/i.test(this.host));
    if (!near && !wayOut(m.world, host, 'mqtt', this.host)) return nameless(m, this.host, secure, 0.03);
    if (secure && !this.trusts) return lockless(m, this.host, '.broker.verification.crt_bundle_attach', '.broker.verification.certificate');
    const far = !near && net.open(host) && net.far!.broker(this.host) !== undefined;
    if (!far) m.world.note('mqtt here', `Mesajlar "${this.host}" sunucusuna gitmez: bu laboratuvar sunucunun yerine geçer ve mesajlar bu masada kalır. Telefonun MQTT sekmesinde görünürler.`, `The messages do not go to the server "${this.host}": this lab stands in for it and they stay on this desk. You see them on the phone under MQTT.`);
    this.socket = plug(m);
    if (this.socket === undefined) return silent(m, 0, secure, 0);
    this.seat = new Seat(net, host, this.host, { id: this.id, user: this.user, password: this.password, will: this.will, keep: this.alive }, clock(m));
    this.seat.patience = this.alive ? this.alive * 1.5 : Infinity;
    this.seat.heard = () => wake(m);
    return { at: clock(m) + 4 * ONE_WAY };
  }
  /** True when the broker has let it in. */
  private *join(m: Machine): Generator<Told | undefined, boolean> {
    const from = clock(m);
    this.joining = true;
    const call = this.call(m);
    const wait = function* (this: Client, until: number) {
      for (this.next = until; clock(m) < until; this.next = until) yield undefined;
    };
    yield* wait.call(this, call.at);
    const { seat } = this;
    if (!seat) return yield* this.fails(m, call);
    for (;;) {
      const how = seat.state(clock(m));
      if (how === 'on') break;
      const late = clock(m) >= from + this.answer;
      if (how === 'opening' && !late) {
        this.next = clock(m) + 0.02;
        yield undefined;
        continue;
      }
      const { code } = seat;
      const fault = code ? undefined : late ? silent(m, this.socket!, false, 0) : turnedDown(m, this.socket!, false, 0);
      this.hangUp(m);
      if (fault) return yield* this.fails(m, fault);
      log(m, 2, TAG, `Connection refused, ${REASONS[code] ?? REASONS[2]}`);
      this.faults.splice(0, 6, 0, 0, 0, REFUSED, code, 0);
      yield { event_id: ERROR, msg_id: 0 };
      log(m, 1, TAG, 'MQTT connect failed');
      yield* this.leaves(m);
      return false;
    }
    this.joining = false;
    this.state = 'on';
    this.beat = clock(m);
    this.asked = false;
    yield { event_id: CONNECTED, msg_id: 0 };
    return true;
  }
  private *fails(m: Machine, call: Call): Generator<Told | undefined, false> {
    call.tells!();
    log(m, 1, TAG, 'Error transport connect');
    yield* this.breaks(call.fault!);
    yield* this.leaves(m);
    return false;
  }
  private *breaks([error, code, flags, number]: Fault): Generator<Told | undefined, void> {
    this.faults.splice(0, 6, error, code, flags, TRANSPORT, 0, number);
    yield { event_id: ERROR, msg_id: 0 };
  }
  /** The connection is over, and the next one comes later. */
  private *leaves(m: Machine): Generator<Told | undefined, void> {
    if (this.seat) this.hangUp(m);
    this.since = clock(m);
    this.joining = false;
    this.state = 'wait';
    yield { event_id: DISCONNECTED, msg_id: 0 };
  }
  /** Without a goodbye, the broker speaks the last words: as soon as the line is cut, or when it has heard nothing for too long. */
  private hangUp(m: Machine, politely = false): void {
    const { seat } = this;
    if (politely && this.reach(m)) seat?.leave(clock(m));
    else if (seat) {
      if (this.reach(m)) seat.patience = ONE_WAY;
      else if (this.alive) seat.patience = Math.max(0, this.beat + this.alive * 1.5 - clock(m));
      seat.lose(clock(m));
    }
    if (this.socket !== undefined) openOf(m).delete(this.socket);
    this.seat = this.socket = undefined;
    this.stuck = [];
    this.wishes.clear();
    for (const item of this.box) item.sent = item.due = undefined;
  }
  bye(m: Machine): void {
    this.hangUp(m, true);
  }

  private *talk(m: Machine): Generator<Told | undefined, void> {
    const from = clock(m);
    for (;;) {
      const now = clock(m);
      const seat = this.seat;
      if (this.over || !seat) return;
      yield* this.news(m);
      if (this.parts) {
        this.hangUp(m, true);
        return yield* this.leaves(m);
      }
      if (forgotten(m) || seat.state(now) !== 'on') {
        const gone = forgotten(m);
        const number = gone ? whyNumber('ECONNABORTED') : whyNumber('ENOTCONN');
        if (gone) log(m, 1, 'transport_base', `poll_read select error ${number}, errno = ${whyWords(number)}, fd = ${this.socket}`);
        else log(m, 1, TAG, 'esp_mqtt_handle_transport_read_error: transport_read(): EOF');
        log(m, 1, TAG, `esp_mqtt_handle_transport_read_error: transport_read() error: errno=${number}`);
        if (!gone) m.world.note('mqtt twin', `Sunucu bağlantıyı kesti: "${this.id}" adıyla başka bir istemci girdi. Her kartın .credentials.client_id adı farklı olmalı.`, `The broker closed the connection: another client has joined with the name "${this.id}". Every board needs its own .credentials.client_id.`);
        yield* this.breaks([0, 0, 0, number]);
        log(m, 1, TAG, 'mqtt_process_receive: mqtt_message_receive() returned -2');
        return yield* this.leaves(m);
      }
      this.flush(m);
      const done = this.box.find((i) => i.due !== undefined && i.due <= now);
      if (done) {
        this.box.splice(this.box.indexOf(done), 1);
        const { granted } = done;
        if (granted) this.faults.fill(0);
        yield { event_id: done.event, msg_id: done.id, ...(granted && { data: new Ref(granted, 0), data_len: granted.length, total_data_len: granted.length, current_data_offset: 0 }) };
        continue;
      }
      const post = this.reach(m) ? seat.take(now) : undefined;
      if (post) {
        if (yield* this.hears(m, post)) continue;
        return yield* this.leaves(m);
      }
      const { alive } = this;
      if (alive && !this.asked && now >= this.beat + alive / 2) this.asked = true;
      if (this.asked) {
        if (this.reach(m)) {
          seat.ping(now);
          this.beat = now;
          this.asked = false;
        } else if (now >= this.beat + alive) {
          log(m, 1, TAG, 'No PING_RESP, disconnected');
          return yield* this.leaves(m);
        }
      }
      if (this.renew && now >= from + this.renew) {
        yield* this.leaves(m);
        this.wants = true;
        return;
      }
      this.next = Math.min(now + 1, ...this.box.map((i) => i.due ?? Infinity), seat.quiet(now), ...(this.renew ? [from + this.renew] : []));
      yield undefined;
    }
  }
  /** Sends what has not gone out yet. */
  flush(m: Machine): void {
    if (this.state !== 'on' || !this.seat || !this.reach(m)) return;
    const now = clock(m);
    for (const post of this.stuck.splice(0)) this.seat.publish(post, now);
    for (const item of [...this.box])
      if (item.sent === undefined) {
        item.due = now + 2 * ONE_WAY * item.send();
        item.sent = now;
      }
  }
  /** A message. What is longer than the buffer comes in pieces. False: not even its topic fits. */
  private *hears(m: Machine, post: Post): Generator<Told | undefined, boolean> {
    const { topic, words, kept } = post;
    const quality = Math.min(post.quality ?? 0, Math.max(0, ...[...this.wishes].filter(([w]) => fitsTopic(topic, w)).map(([, q]) => q)));
    const { buffer } = this;
    const inner = 2 + topic.length + (quality ? 2 : 0) + words.length;
    const head = 1 + (inner < 128 ? 1 : inner < 16384 ? 2 : 3);
    const at = head + 2 + topic.length + (quality ? 2 : 0);
    takes(m, 2000 + words.length * 4, 200 + words.length * 0.05);
    if (at > buffer.length) {
      log(m, 1, TAG, 'mqtt_message_receive: message is too big, insufficient buffer size');
      m.world.note('mqtt topic', `"${topic}" konusunun adı ${buffer.length} baytlık kutuya sığmadı. Ayara .buffer.size = 2048 gibi daha büyük bir sayı yaz.`, `The name of the topic "${topic}" does not fit into the buffer of ${buffer.length} bytes. Write a bigger number into the settings, such as .buffer.size = 2048.`);
      yield* this.breaks([0, 0, 0, 0]);
      log(m, 1, TAG, 'mqtt_process_receive: mqtt_message_receive() returned -2');
      return false;
    }
    const lay = (text: string, to: number): void => void Array.from(text, (c, i) => (buffer[to + i] = c.charCodeAt(0)));
    const id = quality ? (this.number = (this.number % 65535) + 1) : 0;
    lay(topic, head + 2);
    if (quality) lay(String.fromCharCode(id >> 8, id & 255), at - 2);
    const first = words.slice(0, buffer.length - at);
    lay(first, at);
    const same = { event_id: DATA, msg_id: id, total_data_len: words.length, retain: Number(kept), qos: quality };
    yield { ...same, topic: new Ref(buffer, head + 2), topic_len: topic.length, data: first ? new Ref(buffer, at) : 0, data_len: first.length, current_data_offset: 0 };
    for (let from = first.length; from < words.length; from += buffer.length) {
      const piece = words.slice(from, from + buffer.length);
      lay(piece, 0);
      yield { ...same, topic: 0, topic_len: 0, data: new Ref(buffer, 0), data_len: piece.length, current_data_offset: from };
    }
    return true;
  }
  /** A number for something that has to be confirmed. */
  fresh(m: Machine): number {
    for (;;) {
      const n = Math.floor(m.world.chance() * 65535);
      if (n && !this.box.some((i) => i.id === n)) return n;
    }
  }
  get boxed(): number {
    return this.box.reduce((sum, i) => sum + i.bytes, 0);
  }
}
/** The name that a client gets when the program gives none. */
const nameOf = (m: Machine): string => {
  const [a, b, c] = hostOf(m).mac.split(':').slice(3) as [string, string, string];
  return `ESP32_${a.toLowerCase()}${b.toUpperCase()}${c.toUpperCase()}`;
};
function aim(m: Machine, c: Client, uri: string): number {
  const p = /^([a-z][a-z\d+.-]*):\/\/(?:([^@/?#]*)@)?([^:/?#\s]+)(?::(\d+))?(?:[/?]\S*)?$/i.exec(uri);
  if (!p) {
    log(m, 1, TAG, `Error parse uri = ${uri}`);
    m.world.note('mqtt uri', `Adres okunamadı: "${uri}". Şöyle olmalı: mqtt://broker.hivemq.com ya da mqtt://192.168.1.20:1883`, `The address cannot be read: "${uri}". It has to look like mqtt://broker.hivemq.com or mqtt://192.168.1.20:1883`);
    return FAIL;
  }
  const [, scheme, who, host, port] = p;
  Object.assign(c, { scheme: scheme!.toLowerCase(), host, ...(port && { port: Number(port) }) });
  if (who) [c.user, c.password] = [who.split(':')[0], who.includes(':') ? who.slice(who.indexOf(':') + 1) : c.password];
  return OK;
}
function set(m: Machine, c: Client, config: unknown): number {
  if (!(config instanceof Ref)) return WRONG;
  const all = settings(config);
  const text = (name: string): string | undefined => (all.get(name) instanceof Ref ? charsText(m, all.get(name)) : undefined);
  const number = (name: string): number => (all.get(name) as number) || 0;
  c.buffer = Array<number>(number('buffer.size') > 0 ? number('buffer.size') : USUAL.room).fill(0);
  c.port = number('broker.address.port') || c.port;
  c.host = text('broker.address.hostname') ?? c.host;
  c.user = text('credentials.username') ?? c.user;
  c.password = text('credentials.authentication.password') ?? c.password;
  c.id = number('credentials.set_null_client_id') ? c.id : (text('credentials.client_id') ?? (c.id || nameOf(m)));
  const [topic, msg, length] = [text('session.last_will.topic'), all.get('session.last_will.msg'), number('session.last_will.msg_len')];
  const words = msg instanceof Ref ? (length ? String.fromCharCode(...(msg.at.slice(msg.i, msg.i + length) as number[])) : charsText(m, msg)) : '';
  if (topic !== undefined) c.will = { topic, words, kept: number('session.last_will.retain') > 0, quality: number('session.last_will.qos') };
  c.alive = number('session.disable_keepalive') ? 0 : number('session.keepalive') || c.alive || USUAL.alive;
  if (number('session.protocol_ver') === 3) {
    log(m, 1, TAG, 'Please first enable MQTT_PROTOCOL_5 feature in menuconfig');
    m.world.note('mqtt five', 'MQTT 5 burada yok. Ayardan .session.protocol_ver satırını sil: istemci 3.1.1 ile konuşur, sunucular onu da anlar.', 'MQTT 5 is not here. Take .session.protocol_ver out of the settings: the client then talks 3.1.1, which brokers understand as well.');
    return ERRORS.ESP_ERR_NO_MEM;
  }
  c.answer = (number('network.timeout_ms') > 0 ? number('network.timeout_ms') : USUAL.answer * 1000) / 1000;
  c.renew = number('network.refresh_connection_after_ms') / 1000 || c.renew;
  c.again = !number('network.disable_auto_reconnect');
  c.pause = number('network.reconnect_timeout_ms') / 1000 || USUAL.again;
  c.repeat = number('session.message_retransmit_timeout') / 1000 || REPEAT;
  c.limit = number('outbox.limit');
  const secured = ['broker.verification.use_global_ca_store', 'broker.verification.certificate', 'broker.verification.psk_hint_key'].some((name) => !!all.get(name));
  c.trusts = secured || !!all.get('broker.verification.crt_bundle_attach');
  const transport = number('broker.address.transport');
  if (transport) c.scheme = SCHEMES[transport] ?? '';
  const uri = text('broker.address.uri');
  if (uri !== undefined && aim(m, c, uri)) return FAIL;
  const safe = /^(mqtts|wss)$/.test(c.scheme);
  let e = OK;
  if (!safe && (secured || !!all.get('credentials.authentication.certificate') || !!all.get('broker.verification.alpn_protos'))) {
    log(m, 2, TAG, uri === undefined ? `SSL related configs set, but the transport protocol is a non-SSL scheme, transport = ${transport}` : `SSL related configs set, but the URI scheme specifies a non-SSL scheme, scheme = ${c.scheme}`);
    m.world.note('mqtt lock', 'Ayarda bir sertifika var, ama adres kilitsiz. mqtt:// yerine mqtts:// yaz ya da sertifikayı çıkar. Gerçek kart da bu ayarla istemciyi kurmaz.', 'There is a certificate in the settings, but the address has no lock. Write mqtts:// instead of mqtt://, or take the certificate out. A real board does not set up the client with these settings either.');
    e = WRONG;
  }
  if (uri !== undefined && transport) {
    log(m, 2, TAG, `Transport config set, but overridden by scheme from URI: transport = ${transport}, uri scheme = ${c.scheme}`);
    m.world.note('mqtt twice', 'Ayarda hem .broker.address.uri hem .broker.address.transport var. Yalnız birini yaz. Gerçek kart da bu ayarla istemciyi kurmaz.', 'The settings have both .broker.address.uri and .broker.address.transport. Write only one of them. A real board does not set up the client with these settings either.');
    e = WRONG;
  }
  return e;
}

/** A handle that is NULL gets the line and the number of the real one. */
const given = (m: Machine, h: unknown, error: number): Client | number => {
  const c = thingOf(h, Client);
  if (c) return c;
  log(m, 1, TAG, 'Client was not initialized');
  m.world.note('mqtt none', 'MQTT istemcisi yok (NULL): esp_mqtt_client_init(&mqtt_cfg); çağrısının sonucunu kullan.', 'There is no MQTT client (NULL): use what esp_mqtt_client_init(&mqtt_cfg); gives.');
  return error;
};
const of = <V extends unknown[]>(error: number, run: (m: Machine, c: Client, ...values: V) => number) => (m: Machine, h: unknown, ...values: V): number => {
  takes(m, 300, 60);
  const c = given(m, h, error);
  return typeof c === 'number' ? c : run(m, c, ...values);
};
/** Waits while the task of the client is at work, as the lock in the real one makes others wait. */
function alone(m: Machine, c: Client, act: () => number): number {
  if (!c.busy || crew(m).now === c.task) return act();
  m.wait = { until: Infinity, each: 1000, test: () => (c.busy ? undefined : act()) };
  return 0;
}

/** Puts something into the box of those that want an answer. */
function box(m: Machine, c: Client, event: number, bytes: number, send: () => number, granted?: number[]): Item {
  const item: Item = { id: c.fresh(m), event, send, bytes, at: clock(m), sent: undefined, due: undefined, ...(granted && { granted }) };
  c.box.push(item);
  return item;
}
/** Sends what waits, and lets the task of the client know. */
const off = (m: Machine, c: Client): void => {
  c.flush(m);
  wake(m);
};
const notYet = (m: Machine): number => {
  log(m, 1, TAG, 'Client has not connected');
  m.world.note('mqtt early', 'Sunucuya daha bağlanılmadı. Konulara MQTT_EVENT_CONNECTED olayı gelince abone ol.', 'The client is not connected yet. Subscribe when the event MQTT_EVENT_CONNECTED comes.');
  return -1;
};
function subscribe(m: Machine, c: Client, wishes: [topic: string, quality: number][]): number {
  if (c.limit && c.boxed > c.limit) return -2;
  if (c.state !== 'on') return notYet(m);
  return alone(m, c, () => {
    const size = wishes.reduce((sum, [topic]) => sum + topic.length + 3, 4);
    const item = box(m, c, SUBSCRIBED, size, () => {
      for (const [topic, quality] of wishes) {
        c.wishes.set(topic, quality);
        c.seat!.subscribe(topic, clock(m));
      }
      return 1;
    }, wishes.map(([, q]) => q));
    off(m, c);
    return item.id;
  });
}
function publish(m: Machine, c: Client, topic: string, data: unknown, t: Type, len: number, quality: number, kept: number, store: boolean | undefined): number {
  const words = !(data instanceof Ref) ? '' : len > 0 ? String.fromCharCode(...bytesOf(m, data, t, len)) : charsText(m, data);
  takes(m, 1000 + words.length * 8, 150 + words.length * 0.1);
  return alone(m, c, () => {
    if (c.limit && (quality > 0 || store !== undefined) && words.length + c.boxed > c.limit) return -2;
    const post: Post = { topic, words, kept: kept > 0, quality };
    const on = c.state === 'on';
    if (quality > 0 || store) {
      const send = (): number => (c.seat!.publish(post, clock(m)), Math.max(1, quality));
      const item = box(m, c, PUBLISHED, words.length + topic.length + 6, quality ? send : () => (send(), c.box.splice(c.box.indexOf(item), 1), 1));
      // enqueue() leaves the sending to the task of the client.
      if (store === undefined) off(m, c);
      return quality ? item.id : 0;
    }
    if (store === false) return -1;
    if (on) {
      if (c.reach(m)) c.seat!.publish(post, clock(m));
      else c.stuck.push(post);
      return 0;
    }
    log(m, 2, TAG, 'Publish: Losing qos0 data when client not connected');
    m.world.note('mqtt off', 'Bağlantı yokken mesaj gönderildi, mesaj kayboldu. Göndermeye MQTT_EVENT_CONNECTED olayından sonra başla.', 'A message was sent without a connection and is lost. Start to send after the event MQTT_EVENT_CONNECTED.');
    return -1;
  });
}

/** Waits for the next thing to tell, and writes it into the event of the program. 0: the client has stopped. */
function next(m: Machine, h: unknown, to: Ref): number {
  const c = thingOf(h, Client)!;
  c.task = crew(m).now;
  takes(m, 200, 40);
  const look = (): number | undefined => {
    const told = c.step(m);
    c.busy = !!told || c.joining;
    if (told === undefined) return undefined;
    if (told === null) return wake(m), 0;
    // One of the program itself is a struct of its own. In those of the client, what does not change stays as it was.
    const event = told.event_id === USER ? [] : Object.assign(c.event, { 1: h, 10: new Ref([c.faults], 0), 14: 2 });
    for (const [name, value] of Object.entries(told)) event[EVENT.indexOf(name)] = value;
    fields(to).splice(0, EVENT.length, ...event);
    c.rest = c.handlers.filter((x) => x.id === ANY || x.id === told.event_id);
    return 1;
  };
  const now = look();
  if (now !== undefined) return now;
  m.wait = {
    until: Infinity,
    test: look,
    get each() {
      return Math.max(1, Math.min(1e6, till(m, c.next)));
    },
  };
  return 0;
}

const topicsAt = (m: Machine, list: Ref, count: number): [string, number][] => Array.from({ length: count }, (_, i) => (list.at[list.i + i] as [unknown, number]) ?? [0, 0]).map(([topic, q]) => [charsText(m, topic), q]);
const one = (m: Machine, c: Client, topic: string, quality: number): number => subscribe(m, c, [[topic, quality]]);
const many = (m: Machine, c: Client, list: Ref, count: number): number => subscribe(m, c, topicsAt(m, list, count));
export const MQTT: Library = {
  functions: {
    'esp_mqtt_client_handle_t esp_mqtt_client_init(const esp_mqtt_client_config_t* config)': (m: Machine, config: unknown) => {
      takes(m, 4000, 900);
      const c = new Client();
      return set(m, c, config) === OK ? handleOf(c) : 0;
    },
    'int __mqtt_next(esp_mqtt_client_handle_t client, esp_mqtt_event_t* to)': next,
    'int __mqtt_who(esp_mqtt_client_handle_t client, __mqtt_call_t* to)': (_m: Machine, h: unknown, to: Ref) => {
      const who = thingOf(h, Client)!.rest.shift();
      if (who) fields(to).splice(0, 2, who.run, who.arg);
      return Number(who !== undefined);
    },
    'int __mqtt_start(esp_mqtt_client_handle_t client)': of(WRONG, (m, c) => {
      if (c.run) return log(m, 1, TAG, 'Client has started'), FAIL;
      c.run = true;
      c.over = false;
      c.state = 'new';
      return OK;
    }),
    'esp_err_t esp_mqtt_client_set_uri(esp_mqtt_client_handle_t client, text uri)': of(WRONG, aim),
    'esp_err_t esp_mqtt_set_config(esp_mqtt_client_handle_t client, const esp_mqtt_client_config_t* config)': of(WRONG, set),
    'esp_err_t esp_mqtt_client_reconnect(esp_mqtt_client_handle_t client)': of(WRONG, (m, c) => {
      log(m, 3, TAG, 'Client force reconnect requested');
      if (c.state !== 'wait') return FAIL;
      c.wants = true;
      wake(m);
      return OK;
    }),
    'esp_err_t esp_mqtt_client_disconnect(esp_mqtt_client_handle_t client)': of(WRONG, (m, c) => {
      log(m, 3, TAG, 'Client asked to disconnect');
      c.parts = true;
      wake(m);
      return OK;
    }),
    'esp_err_t esp_mqtt_client_stop(esp_mqtt_client_handle_t client)': of(WRONG, (m, c) =>
      alone(m, c, () => {
        if (!c.run) return log(m, 2, TAG, 'Client asked to stop, but was not started'), FAIL;
        if (crew(m).now === c.task) {
          log(m, 1, TAG, 'Client cannot be stopped from MQTT task');
          m.world.note('mqtt stop', 'esp_mqtt_client_stop olay fonksiyonunun içinden çağrılamaz. Başka bir görevden çağır, örneğin app_main içinden.', 'esp_mqtt_client_stop cannot be called inside of the event handler. Call it in another task, for example in app_main.');
          return FAIL;
        }
        if (c.state === 'on') c.bye(m);
        c.over = true;
        c.state = 'off';
        wake(m);
        m.wait = { until: Infinity, each: 1000, test: () => (c.run ? undefined : OK) };
        return OK;
      }),
    ),
    'int esp_mqtt_client_subscribe(esp_mqtt_client_handle_t client, text topic, int qos)': of(-1, one),
    'int esp_mqtt_client_subscribe_single(esp_mqtt_client_handle_t client, text topic, int qos)': of(-1, one),
    'int esp_mqtt_client_subscribe(esp_mqtt_client_handle_t client, const esp_mqtt_topic_t* topics, int count)': of(-1, many),
    'int esp_mqtt_client_subscribe_multiple(esp_mqtt_client_handle_t client, const esp_mqtt_topic_t* topics, int count)': of(-1, many),
    'int esp_mqtt_client_unsubscribe(esp_mqtt_client_handle_t client, text topic)': of(-1, (m, c, topic: string) => {
      if (c.state !== 'on') return notYet(m);
      return alone(m, c, () => {
        const item = box(m, c, UNSUBSCRIBED, topic.length + 6, () => {
          c.wishes.delete(topic);
          c.seat!.unsubscribe(topic, clock(m));
          return 1;
        });
        off(m, c);
        return item.id;
      });
    }),
    'int esp_mqtt_client_publish(esp_mqtt_client_handle_t client, text topic, any data, int len, int qos, int retain)': of(-1, (m, c, topic: string, data: unknown, t: Type, len: number, qos: number, retain: number) => publish(m, c, topic, data, t, len, qos, retain, undefined)),
    'int esp_mqtt_client_enqueue(esp_mqtt_client_handle_t client, text topic, any data, int len, int qos, int retain, bool store)': of(-1, (m, c, topic: string, data: unknown, t: Type, len: number, qos: number, retain: number, store: number) => publish(m, c, topic, data, t, len, qos, retain, store > 0)),
    'esp_err_t esp_mqtt_client_register_event(esp_mqtt_client_handle_t client, esp_mqtt_event_id_t event, esp_event_handler_t run, void* arg)': of(WRONG, (_m, c, id: number, run: unknown, arg: unknown) => {
      if (!(run instanceof FnRef)) return WRONG;
      c.handlers = [...c.handlers.filter((x) => x.id !== id || x.run.fn !== run.fn), { id, run, arg }];
      return OK;
    }),
    'esp_err_t esp_mqtt_client_unregister_event(esp_mqtt_client_handle_t client, esp_mqtt_event_id_t event, esp_event_handler_t run)': of(WRONG, (_m, c, id: number, run: unknown) => {
      c.handlers = c.handlers.filter((x) => x.id !== id || !(run instanceof FnRef) || x.run.fn !== run.fn);
      return OK;
    }),
    'int esp_mqtt_client_get_outbox_size(esp_mqtt_client_handle_t client)': (_m: Machine, h: unknown) => thingOf(h, Client)?.boxed ?? 0,
    'esp_err_t esp_mqtt_dispatch_custom_event(esp_mqtt_client_handle_t client, esp_mqtt_event_t* event)': of(WRONG, (_m, c, event: Ref) => {
      // The queue of the client has room for one.
      if (c.own.length) return ERRORS.ESP_ERR_TIMEOUT;
      c.own.push([USER, ...fields(event).slice(1)]);
      return OK;
    }),
    'bool __mqtt_runs(esp_mqtt_client_handle_t client)': (_m: Machine, h: unknown) => Number(thingOf(h, Client)?.run ?? false),
    'void __mqtt_forget(esp_mqtt_client_handle_t client)': (_m: Machine, h: unknown) => put(h, 0),
  },
  constants: {
    MQTT_EVENT_ANY: ANY,
    MQTT_EVENT_ERROR: ERROR,
    MQTT_EVENT_CONNECTED: CONNECTED,
    MQTT_EVENT_DISCONNECTED: DISCONNECTED,
    MQTT_EVENT_SUBSCRIBED: SUBSCRIBED,
    MQTT_EVENT_UNSUBSCRIBED: UNSUBSCRIBED,
    MQTT_EVENT_PUBLISHED: PUBLISHED,
    MQTT_EVENT_DATA: DATA,
    MQTT_EVENT_BEFORE_CONNECT: BEFORE,
    MQTT_EVENT_DELETED: DELETED,
    MQTT_USER_EVENT: USER,
    ...Object.fromEntries(['ACCEPTED', 'REFUSE_PROTOCOL', 'REFUSE_ID_REJECTED', 'REFUSE_SERVER_UNAVAILABLE', 'REFUSE_BAD_USERNAME', 'REFUSE_NOT_AUTHORIZED'].map((name, i) => [`MQTT_CONNECTION_${name}`, i])),
    MQTT_ERROR_TYPE_NONE: 0,
    MQTT_ERROR_TYPE_TCP_TRANSPORT: TRANSPORT,
    MQTT_ERROR_TYPE_ESP_TLS: TRANSPORT,
    MQTT_ERROR_TYPE_CONNECTION_REFUSED: REFUSED,
    MQTT_ERROR_TYPE_SUBSCRIBE_FAILED: 3,
    ...Object.fromEntries(['UNKNOWN', 'OVER_TCP', 'OVER_SSL', 'OVER_WS', 'OVER_WSS'].map((name, i) => [`MQTT_TRANSPORT_${name}`, i])),
    ...Object.fromEntries(['UNDEFINED', 'V_3_1', 'V_3_1_1', 'V_5'].map((name, i) => [`MQTT_PROTOCOL_${name}`, i])),
  },
  objects: { MQTT_EVENTS: ['esp_event_base_t', () => BASE] },
  code: `typedef int esp_mqtt_event_id_t;
typedef int esp_mqtt_connect_return_code_t;
typedef int esp_mqtt_error_type_t;
typedef int esp_mqtt_transport_t;
typedef int esp_mqtt_protocol_ver_t;
typedef esp_err_t (*__mqtt_attach_t)(void *conf);
struct esp_mqtt_client { int __it; };
typedef struct esp_mqtt_client *esp_mqtt_client_handle_t;
struct esp_mqtt_error_codes_t { esp_err_t esp_tls_last_esp_err; int esp_tls_stack_err; int esp_tls_cert_verify_flags; esp_mqtt_error_type_t error_type; esp_mqtt_connect_return_code_t connect_return_code; int esp_transport_sock_errno; };
struct esp_mqtt_event_t { esp_mqtt_event_id_t event_id; esp_mqtt_client_handle_t client; char *data; int data_len; int total_data_len; int current_data_offset; char *topic; int topic_len; int msg_id; int session_present; esp_mqtt_error_codes_t *error_handle; bool retain; int qos; bool dup; esp_mqtt_protocol_ver_t protocol_ver; };
typedef esp_mqtt_event_t *esp_mqtt_event_handle_t;
struct esp_mqtt_topic_t { const char *filter; int qos; };
struct __mqtt_call_t { esp_event_handler_t run; void *arg; };
${STRUCT}
void __mqtt_run(void *pv) {
  esp_mqtt_client_handle_t client = (esp_mqtt_client_handle_t)pv;
  esp_mqtt_event_t event;
  __mqtt_call_t call;
  while (__mqtt_next(client, &event))
    while (__mqtt_who(client, &call)) call.run(call.arg, MQTT_EVENTS, event.event_id, &event);
  vTaskDelete(NULL);
}
esp_err_t esp_mqtt_client_start(esp_mqtt_client_handle_t client) {
  esp_err_t e = __mqtt_start(client);
  if (e == ESP_OK) xTaskCreate(__mqtt_run, "mqtt_task", ${USUAL.stack}, client, ${USUAL.prio}, NULL);
  return e;
}
esp_err_t esp_mqtt_client_destroy(esp_mqtt_client_handle_t client) {
  if (client == NULL) return ESP_ERR_INVALID_ARG;
  if (__mqtt_runs(client)) esp_mqtt_client_stop(client);
  __mqtt_forget(client);
  return ESP_OK;
}`,
  needs: ['esp_err.h', 'esp_event.h', 'esp_tls.h'],
};
