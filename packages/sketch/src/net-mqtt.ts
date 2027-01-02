import { Way } from './net-way.ts';

/** A message with its topic. */
export interface Post {
  topic: string;
  /** Bytes. */
  words: string;
  /** Kept for those who come later. */
  kept: boolean;
  /** How sure it has to be that it arrives: 0, 1 or 2. */
  quality?: number | undefined;
}

/** The last message of a topic, as the phone shows it. */
export interface Topic extends Post {
  /** Second of the circuit at which it came. */
  at: number;
  /** Who sent it. */
  from: string;
  count: number;
}

/** Whether a topic fits a wish such as `home/+/lamp` or `home/#`. */
export function fitsTopic(topic: string, wish: string): boolean {
  const [t, w] = [topic.split('/'), wish.split('/')];
  for (let i = 0; i < w.length; i++) {
    if (w[i] === '#') return true;
    if (i >= t.length || (w[i] !== '+' && w[i] !== t[i])) return false;
  }
  return t.length === w.length;
}

/** Somebody who talks to the broker. */
export class Member {
  readonly id: string;
  /** Name of the board on the desk, or empty for the phone. */
  readonly uid: string;
  readonly wishes = new Set<string>();
  readonly inbox = new Way<Post>();
  /** What the broker says for it when it goes without a word. */
  will: Post | undefined;
  /** Seconds after which the broker believes that it is gone. */
  patience = 22.5;
  on = true;

  constructor(uid: string, id: string) {
    this.uid = uid;
    this.id = id;
  }
}

/** The place in the middle through which all messages of MQTT go. */
export class Broker {
  readonly topics = new Map<string, Topic>();
  readonly members = new Set<Member>();
  private readonly wills: { post: Post; from: string; at: number }[] = [];
  /** Goes up with every message. */
  version = 0;

  join(uid: string, id: string, now: number): Member {
    this.look(now);
    // The same name twice: the older one has to go. That is how real brokers do it as well.
    for (const m of this.members) if (m.id === id) this.leave(m);
    const member = new Member(uid, id);
    this.members.add(member);
    this.version++;
    return member;
  }

  /** It says goodbye, so nobody hears its last words. */
  leave(m: Member): void {
    m.on = false;
    this.members.delete(m);
    this.version++;
  }

  /** It is gone without a word. */
  lose(m: Member, now: number): void {
    if (!m.on) return;
    this.leave(m);
    if (m.will) this.wills.push({ post: m.will, from: m.uid, at: now + m.patience });
  }

  wish(m: Member, topic: string, now: number): void {
    m.wishes.add(topic);
    this.version++;
    for (const t of this.topics.values()) if (t.kept && fitsTopic(t.topic, topic)) m.inbox.send(now, { topic: t.topic, words: t.words, kept: true, quality: t.quality }, t.words.length, 0.01);
  }

  post(from: string, p: Post, now: number): void {
    // An empty message that is kept takes the old one away.
    const old = this.topics.get(p.topic);
    const kept = p.kept ? p.words.length > 0 : false;
    this.topics.set(p.topic, { ...p, kept, at: now, from, count: (old?.count ?? 0) + 1 });
    this.version++;
    // To the broker and from there to each one who wants it.
    for (const m of this.members) if ([...m.wishes].some((w) => fitsTopic(p.topic, w))) m.inbox.send(now, { ...p, kept: false }, p.words.length, 0.01);
  }

  /** Says what is due. */
  look(now: number): void {
    for (const w of this.wills.filter((x) => x.at <= now)) {
      this.wills.splice(this.wills.indexOf(w), 1);
      this.post(w.from, w.post, w.at);
    }
  }
}
