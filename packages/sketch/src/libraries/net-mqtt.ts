import { SERIAL_METHODS, takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { Seat } from '../net-seat.ts';
import { chars, clock, hostOf, inNetwork, Ip, poll, tell, until } from './net-base.ts';
import { bytesOf } from './net-client.ts';
import { wayOut } from './net-why.ts';

/** The numbers of state(). */
const [TIMEOUT, LOST, FAILED, OFF, ON] = [-4, -3, -2, -1, 0];

/** Sends and gets messages through a broker. */
class Mqtt {
  host = '';
  port = 1883;
  run: unknown;
  private state = OFF;
  private member: Seat | undefined;
  private patience = 15;
  private room = 256;
  /** Moments at which the program last looked for messages, and at which it joined. */
  private looked = 0;
  private long: { topic: string; words: string; kept: boolean } | undefined;

  server(host: string, port: number): void {
    [this.host, this.port] = [host, port];
  }

  connect(m: Machine, id: string, will?: { topic: string; words: string; kept: boolean }, user?: string, password?: string): number {
    const { net } = m.world;
    const host = hostOf(m);
    this.drop(m);
    if (!this.host) m.world.note('mqtt server', 'Önce hangi sunucu olduğunu söyle: client.setServer("broker.hivemq.com", 1883);', 'Say which server first: client.setServer("broker.hivemq.com", 1883);');
    if (!this.host || !inNetwork(m)) return (this.state = FAILED), 0;
    const near = net.near(host, this.host) || /\.local$/i.test(this.host);
    if (!near && !wayOut(m.world, host, 'mqtt', this.host)) {
      this.state = FAILED;
      return 0;
    }
    const hello = { id, user, password, will, keep: this.patience };
    if (!near && net.open(host) && net.far!.broker(this.host)) {
      const [seat, start] = [new Seat(net, host, this.host, hello, clock(m)), clock(m)];
      return poll(m, () => {
        const how = seat.state(clock(m));
        if (how === 'opening' && clock(m) < start + 15) return undefined;
        if (how !== 'on') {
          seat.leave(clock(m));
          this.state = how === 'opening' ? TIMEOUT : seat.code || FAILED;
          return 0;
        }
        this.member = seat;
        this.looked = clock(m);
        this.state = ON;
        return 1;
      });
    }
    m.world.note('mqtt here', `Mesajlar "${this.host}" sunucusuna gitmez: bu laboratuvar sunucunun yerine geçer ve mesajlar bu masada kalır. Telefonun MQTT sekmesinde görünürler.`, `The messages do not go to the server "${this.host}": this lab stands in for it and they stay on this desk. You see them on the phone under MQTT.`);
    return until(m, clock(m) + 0.05, () => {
      this.member = new Seat(net, host, this.host, hello, clock(m));
      this.member.patience = this.patience * 1.5;
      this.looked = clock(m);
      this.state = ON;
      return 1;
    });
  }
  private drop(m: Machine): void {
    this.member?.leave(clock(m));
    this.member = undefined;
  }
  leave(m: Machine): void {
    this.drop(m);
    this.state = OFF;
  }

  /** Still joined? The broker throws out who is silent for too long. */
  alive(m: Machine): boolean {
    const { member } = this;
    if (!member) return false;
    const on = member.state(clock(m)) === 'on';
    const gone = clock(m) - this.looked > member.patience;
    if (gone && on) m.world.note('mqtt loop', `Program ${this.patience} saniyeden uzun süre client.loop(); çağırmadı, sunucu bağlantıyı kesti. client.loop(); satırını loop() içine yaz ve uzun delay kullanma.`, `The program did not call client.loop(); for more than ${this.patience} seconds, so the server closed the connection. Write client.loop(); into loop() and use no long delay.`);
    const lost = gone || !hostOf(m).networks.length;
    if (lost) member.lose(clock(m));
    if (lost || !on) {
      this.member = undefined;
      this.state = LOST;
      return false;
    }
    return true;
  }

  loop(m: Machine): number {
    takes(m, 200, 20);
    if (!this.alive(m)) return 0;
    this.looked = clock(m);
    const post = this.member!.take(clock(m));
    if (!post) return 1;
    if (post.words.length + post.topic.length + 7 > this.room) m.world.note('mqtt long in', `${post.topic} mesajı ${this.room} bayta sığmadı ve atıldı. setup içine client.setBufferSize(1024); yaz.`, `The message of ${post.topic} does not fit into ${this.room} bytes and was thrown away. Write client.setBufferSize(1024); in setup.`);
    else tell(m, this.run, chars(post.topic), chars(post.words), post.words.length);
    return 1;
  }

  publish(m: Machine, topic: string, words: string, kept: number): number {
    takes(m, 500, 100);
    if (!this.alive(m)) {
      m.world.note('mqtt off', 'Bağlantı yokken mesaj gönderildi, mesaj kayboldu. Önce client.connected() ile bak.', 'A message was sent without a connection and is lost. Ask client.connected() first.');
      return 0;
    }
    if (7 + topic.length + words.length > this.room) {
      m.world.note('mqtt long', `Mesaj ${this.room} bayta sığmıyor, bu yüzden gönderilmedi. setup içine client.setBufferSize(1024); yaz.`, `The message does not fit into ${this.room} bytes, so it was not sent. Write client.setBufferSize(1024); in setup.`);
      return 0;
    }
    this.member!.publish({ topic, words, kept: kept > 0 }, clock(m));
    return 1;
  }
  subscribe(m: Machine, topic: string): number {
    if (!this.alive(m)) return 0;
    if (!this.run) m.world.note('mqtt callback', 'Gelen mesajlar için bir fonksiyon verilmedi: client.setCallback(gelen);', 'There is no function for messages that come in: client.setCallback(received);');
    this.member!.subscribe(topic, clock(m));
    return 1;
  }
  unsubscribe(m: Machine, topic: string): number {
    return Number(this.alive(m) && this.member!.unsubscribe(topic, clock(m)));
  }

  /** A long message, written piece by piece. */
  start(m: Machine, topic: string, kept: number): number {
    if (!this.alive(m)) return 0;
    this.long = { topic, words: '', kept: kept > 0 };
    return 1;
  }
  write(_m: Machine, bytes: string): number {
    if (this.long) this.long.words += bytes;
    return bytes.length;
  }
  finish(m: Machine): number {
    const { long } = this;
    this.long = undefined;
    if (!long || !this.alive(m)) return 0;
    this.member!.publish(long, clock(m));
    return 1;
  }
  number(m: Machine): number {
    this.alive(m);
    return this.state;
  }
  setRoom(n: number): number {
    this.room = n;
    return 1;
  }
  get size(): number {
    return this.room;
  }
  setPatience(seconds: number): void {
    this.patience = seconds;
  }
}

const self = (c: Mqtt): Ref => new Ref([c], 0);
const will = (topic: string, kept: number, words: string) => ({ topic, words, kept: kept > 0 });
const print = Object.fromEntries(Object.entries(SERIAL_METHODS).filter(([name]) => /^size_t (print|write)/.test(name)));
const CLASS: LibClass = {
  make: {
    '()': () => new Mqtt(),
    '(WiFiClient client)': () => new Mqtt(),
    '(text host, uint16_t port, WiFiClient client)': (_m: Machine, host: string, port: number) => {
      const c = new Mqtt();
      c.server(host, port);
      return c;
    },
    '(text host, uint16_t port, function run, WiFiClient client)': (_m: Machine, host: string, port: number, run: unknown) => {
      const c = new Mqtt();
      c.server(host, port);
      c.run = run;
      return c;
    },
  },
  methods: {
    ...print,
    'PubSubClient& setServer(text host, uint16_t port)': (_m: Machine, c: Mqtt, host: string, port: number) => (c.server(host, port), self(c)),
    'PubSubClient& setServer(IPAddress ip, uint16_t port)': (_m: Machine, c: Mqtt, ip: Ip, port: number) => (c.server(ip.toText(), port), self(c)),
    'PubSubClient& setServer(const uint8_t* ip, uint16_t port)': (_m: Machine, c: Mqtt, ip: Ref, port: number) => (c.server(ip.at.slice(ip.i, ip.i + 4).join('.'), port), self(c)),
    'PubSubClient& setCallback(function run)': (_m: Machine, c: Mqtt, run: unknown) => ((c.run = run), self(c)),
    'PubSubClient& setClient(WiFiClient client)': (_m: Machine, c: Mqtt) => self(c),
    'PubSubClient& setKeepAlive(uint16_t seconds)': (_m: Machine, c: Mqtt, seconds: number) => (c.setPatience(seconds), self(c)),
    'PubSubClient& setSocketTimeout(uint16_t seconds)': (_m: Machine, c: Mqtt) => self(c),
    'bool setBufferSize(uint16_t size)': (_m: Machine, c: Mqtt, n: number) => c.setRoom(n),
    'uint16_t getBufferSize()': (_m: Machine, c: Mqtt) => c.size,
    'bool connect(text id)': (m: Machine, c: Mqtt, id: string) => c.connect(m, id),
    'bool connect(text id, text user, text password)': (m: Machine, c: Mqtt, id: string, user: string, password: string) => c.connect(m, id, undefined, user, password),
    'bool connect(text id, text topic, uint8_t qos, bool kept, text words)': (m: Machine, c: Mqtt, id: string, topic: string, _q: number, kept: number, words: string) => c.connect(m, id, will(topic, kept, words)),
    'bool connect(text id, text user, text password, text topic, uint8_t qos, bool kept, text words)': (m: Machine, c: Mqtt, id: string, user: string, password: string, topic: string, _q: number, kept: number, words: string) => c.connect(m, id, will(topic, kept, words), user, password),
    'void disconnect()': (m: Machine, c: Mqtt) => c.leave(m),
    'bool publish(text topic, text words, bool kept = false)': (m: Machine, c: Mqtt, topic: string, words: string, kept: number) => c.publish(m, topic, words, kept),
    'bool publish(text topic, const uint8_t* words, unsigned int length, bool kept = false)': (m: Machine, c: Mqtt, topic: string, words: unknown, n: number, kept: number) => c.publish(m, topic, bytesOf(words, n), kept),
    'bool publish_P(text topic, text words, bool kept)': (m: Machine, c: Mqtt, topic: string, words: string, kept: number) => c.publish(m, topic, words, kept),
    'bool beginPublish(text topic, unsigned int length, bool kept)': (m: Machine, c: Mqtt, topic: string, _n: number, kept: number) => c.start(m, topic, kept),
    'int endPublish()': (m: Machine, c: Mqtt) => c.finish(m),
    'bool subscribe(text topic, uint8_t qos = 0)': (m: Machine, c: Mqtt, topic: string) => c.subscribe(m, topic),
    'bool unsubscribe(text topic)': (m: Machine, c: Mqtt, topic: string) => c.unsubscribe(m, topic),
    'bool loop()': (m: Machine, c: Mqtt) => c.loop(m),
    'bool connected()': (m: Machine, c: Mqtt) => (takes(m, 50, 5), c.alive(m)),
    'int state()': (m: Machine, c: Mqtt) => c.number(m),
  },
};
export const PUB_SUB: Library = {
  needs: ['WiFiClient.h'],
  classes: { PubSubClient: CLASS },
  constants: { MQTT_CONNECTION_TIMEOUT: TIMEOUT, MQTT_CONNECTION_LOST: LOST, MQTT_CONNECT_FAILED: FAILED, MQTT_DISCONNECTED: OFF, MQTT_CONNECTED: ON, MQTT_CONNECT_BAD_PROTOCOL: 1, MQTT_CONNECT_BAD_CLIENT_ID: 2, MQTT_CONNECT_UNAVAILABLE: 3, MQTT_CONNECT_BAD_CREDENTIALS: 4, MQTT_CONNECT_UNAUTHORIZED: 5, MQTT_MAX_PACKET_SIZE: 256, MQTT_KEEPALIVE: 15 },
};
