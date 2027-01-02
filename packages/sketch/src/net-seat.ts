import type { FarMember } from './net-far.ts';
import { mqtt, type Hello } from './net-mqtt-bytes.ts';
import type { Member, Post } from './net-mqtt.ts';
import type { Net } from './net.ts';
import type { Host } from './net-way.ts';
import { ONE_WAY, Way } from './net-way.ts';
import type { Talk } from './net-watch.ts';
import { fromBytes } from './lex.ts';

/** An address for a broker that has only a name. It lies in a range that no server has. */
const STAND_IN = '198.18.254.1';

/** The place of a board at a broker: the one that the lab plays, or a real one when the person has opened the way. */
export class Seat {
  private silence = 22.5;
  private readonly net: Net;
  private readonly host: Host;
  private readonly member: Member | undefined;
  private readonly far: FarMember | undefined;
  private readonly inbox = new Way<Post>();
  private readonly talk: Talk | undefined;
  private told = 0;

  constructor(net: Net, host: Host, server: string, hello: Hello, now: number) {
    this.net = net;
    this.host = host;
    const ip = /^[\d.]+$/.test(server) ? server : net.resolve(host, server, now, STAND_IN)!;
    this.talk = net.watch?.talk(host, ip, 49152 + (Math.floor(now * 1000) % 16384), 1883, now);
    this.say(true, mqtt.connect(hello), now, `"${hello.id}" adıyla sunucuya giriyor.`, `Joins the broker as "${hello.id}".`);
    if (net.open(host) && net.far!.broker(server)) this.far = net.far!.join(host, server, hello, now);
    else {
      this.member = net.broker.join(host.uid, hello.id, now);
      this.member.will = hello.will;
      this.say(false, mqtt.welcome(), now + 2 * ONE_WAY, 'Sunucu kabul etti.', 'The broker said yes.');
    }
  }
  /** Seconds of silence after which the broker believes that the board is gone. */
  get patience(): number {
    return this.silence;
  }
  set patience(seconds: number) {
    this.silence = seconds;
    // A board that starts again or is taken away is lost without this seat hearing of it.
    if (this.member) this.member.patience = seconds;
  }
  private say(up: boolean, bytes: string, now: number, tr: string, en: string): void {
    this.talk?.tell(up, 'MQTT', bytes, now, tr, en);
  }

  /** Still at the table? Takes in what came. */
  state(now: number): 'opening' | 'on' | 'off' {
    const { far, member } = this;
    if (!far) {
      this.net.broker.look(now);
      return member!.on ? 'on' : 'off';
    }
    const was = far.state;
    for (const post of far.look(now)) this.inbox.send(now, post, 0, 0);
    if (was === 'opening' && far.state === 'on') this.say(false, mqtt.welcome(), now, 'Sunucu kabul etti.', 'The broker said yes.');
    return far.state;
  }
  /** The number with which a broker on the internet said no. */
  get code(): number {
    return this.far?.code ?? 0;
  }

  /** The next message, if one is there. */
  take(now: number): Post | undefined {
    this.state(now);
    const post = (this.member?.inbox ?? this.inbox).take(now);
    if (post) this.say(false, mqtt.publish(post), now, `${fromBytes(post.topic)}: ${fromBytes(post.words).slice(0, 60)}`, `${fromBytes(post.topic)}: ${fromBytes(post.words).slice(0, 60)}`);
    return post;
  }
  waits(now: number): boolean {
    this.state(now);
    return (this.member?.inbox ?? this.inbox).here(now).length > 0;
  }
  /** Calls `run` as soon as a message is on its way. */
  set heard(run: () => void) {
    (this.member?.inbox ?? this.inbox).heard = run;
  }
  /** Until when nothing will come. A real broker has to be asked from time to time. */
  quiet(now: number): number {
    this.state(now);
    return Math.min((this.member?.inbox ?? this.inbox).next, this.far ? now + 0.05 : Infinity);
  }

  /** Each of them counts as a sign of life. */
  publish(post: Post, now: number): void {
    this.say(true, mqtt.publish(post), now, `${fromBytes(post.topic)}: ${fromBytes(post.words).slice(0, 60)}`, `${fromBytes(post.topic)}: ${fromBytes(post.words).slice(0, 60)}`);
    if (!this.far) this.net.broker.post(this.host.uid, post, now);
    else if (!this.far.publish(post, now)) this.host.say?.('mqtt many', 'Program herkese açık sunucuya çok sık mesaj gönderiyor; fazlası gönderilmedi. Saniyede en çok 5 mesaj geçer. Araya bekleme koy.', 'The program sends to a public broker too often; the rest was left out. At most 5 messages in a second pass. Put a wait in between.');
  }
  subscribe(topic: string, now: number): void {
    this.say(true, mqtt.subscribe(++this.told, topic), now, `${fromBytes(topic)} konusunu dinlemek istiyor.`, `Wants to hear the topic ${fromBytes(topic)}.`);
    this.say(false, mqtt.granted(this.told), now + 2 * ONE_WAY, 'Olur, gelen mesajları yollarım.', 'Fine, I will pass the messages on.');
    if (this.far) this.far.subscribe(topic, now);
    else this.net.broker.wish(this.member!, topic, now);
  }
  unsubscribe(topic: string, now: number): boolean {
    this.say(true, mqtt.unsubscribe(++this.told, topic), now, `${fromBytes(topic)} konusunu artık dinlemiyor.`, `No longer wants to hear ${fromBytes(topic)}.`);
    if (!this.far) return this.member!.wishes.delete(topic);
    this.far.unsubscribe(topic, now);
    return true;
  }
  ping(now: number): void {
    this.say(true, mqtt.ping(), now, 'Ben hâlâ buradayım.', 'I am still here.');
  }

  /** Says goodbye. */
  leave(now: number): void {
    this.say(true, mqtt.bye(), now, 'Hoşça kal.', 'Goodbye.');
    this.talk?.close(true, now);
    this.far?.close();
    if (this.member?.on) this.net.broker.leave(this.member);
  }
  /** Gone without a word. */
  lose(now: number): void {
    this.far?.close();
    if (!this.member) return;
    this.net.broker.lose(this.member, now);
  }
}
