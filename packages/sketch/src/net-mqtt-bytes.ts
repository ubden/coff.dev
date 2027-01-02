import type { Post } from './net-mqtt.ts';

/**
 * Messages of MQTT 3.1.1 as bytes, from the standard of OASIS. Here they are needed for the two places that see bytes: the
 * list of packets, and a broker on the internet.
 */

const short = (n: number): string => String.fromCharCode((n >> 8) & 255, n & 255);
const named = (text: string): string => short(text.length) + text;
/** One packet: kind and flags, the length in groups of seven bits, and the rest. */
function packet(kind: number, flags: number, rest: string): string {
  let size = '';
  let n = rest.length;
  do {
    const low = n % 128;
    n = Math.floor(n / 128);
    size += String.fromCharCode(n ? low | 128 : low);
  } while (n);
  return String.fromCharCode((kind << 4) | flags) + size + rest;
}

export interface Hello {
  id: string;
  user?: string | undefined;
  password?: string | undefined;
  will?: Post | undefined;
  /** Seconds without a word after which the broker lets go. */
  keep: number;
}
export const mqtt = {
  connect: ({ id, user, password, will, keep }: Hello): string =>
    packet(1, 0, `${named('MQTT')}\x04${String.fromCharCode(2 | (will ? 4 | (will.kept ? 32 : 0) : 0) | (password !== undefined ? 64 : 0) | (user !== undefined ? 128 : 0))}${short(keep)}${named(id)}${will ? named(will.topic) + named(will.words) : ''}${user === undefined ? '' : named(user)}${password === undefined ? '' : named(password)}`),
  welcome: (code = 0): string => packet(2, 0, `\0${String.fromCharCode(code)}`),
  /** With quality 0: sent once, and nobody confirms it. */
  publish: ({ topic, words, kept }: Post): string => packet(3, kept ? 1 : 0, named(topic) + words),
  subscribe: (n: number, topic: string): string => packet(8, 2, `${short(n)}${named(topic)}\0`),
  granted: (n: number): string => packet(9, 0, `${short(n)}\0`),
  unsubscribe: (n: number, topic: string): string => packet(10, 2, short(n) + named(topic)),
  ping: (): string => packet(12, 0, ''),
  bye: (): string => packet(14, 0, ''),
};

/** A packet that came in. `n` is its number, or the number of an answer. */
export interface Said {
  kind: number;
  n: number;
  post?: Post;
}
/** Longer messages than this are no longer something for a small board. */
const MOST = 256 * 1024;

/** Cuts a stream of bytes into packets. */
export class MqttReader {
  private box = '';
  /** Something came that is no MQTT, or that is far too long. */
  broken = false;

  add(bytes: string): Said[] {
    const out: Said[] = [];
    if (this.broken) return out;
    this.box += bytes;
    for (;;) {
      let [size, i, more] = [0, 1, true];
      for (; more && i < 5 && i < this.box.length; i++) {
        const b = this.box.charCodeAt(i);
        size += (b & 127) * 128 ** (i - 1);
        more = b > 127;
      }
      if (more) {
        this.broken = i >= 5;
        return out;
      }
      if (size > MOST) {
        this.broken = true;
        return out;
      }
      if (this.box.length < i + size) return out;
      const first = this.box.charCodeAt(0);
      const rest = this.box.slice(i, i + size);
      this.box = this.box.slice(i + size);
      const two = (at: number) => rest.charCodeAt(at) * 256 + rest.charCodeAt(at + 1);
      const kind = first >> 4;
      if (kind !== 3) {
        out.push({ kind, n: kind === 2 ? rest.charCodeAt(1) : rest.length > 1 ? two(0) : 0 });
        continue;
      }
      const end = 2 + two(0);
      // With a quality above 0 a number stands between the topic and the words.
      const numbered = (first & 6) > 0;
      if (!(end <= rest.length)) {
        this.broken = true;
        return out;
      }
      out.push({ kind, n: numbered ? two(end) : 0, post: { topic: rest.slice(2, end), words: rest.slice(end + (numbered ? 2 : 0)), kept: (first & 1) > 0 } });
    }
  }
}
