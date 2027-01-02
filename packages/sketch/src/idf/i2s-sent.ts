/** What a channel for sound has sent. An input on the same pin hears it, and the memory goes round when nothing new comes. */
export class Sent {
  private readonly parts: { from: number; bytes: Uint8Array }[] = [];
  /** Bytes that the whole memory holds, bytes of one moment, and moments in a second. */
  private readonly size: number;
  private readonly frame: number;
  private readonly rate: number;
  /** Whether the chip sends zeros when the program is late. Otherwise it sends its old memory again. */
  readonly clears: boolean;
  constructor(size: number, frame: number, rate: number, clears: boolean) {
    [this.size, this.frame, this.rate, this.clears] = [size, frame, rate, clears];
  }

  /** Bytes whose last one is heard at this second. */
  add(bytes: Uint8Array, until: number): void {
    const whole = bytes.slice(0, bytes.length - (bytes.length % this.frame));
    if (!whole.length) return;
    this.parts.push({ from: until - whole.length / this.frame / this.rate, bytes: whole });
    // A reader may be late by its own memory, and behind that lies what is sent again.
    let more = this.parts.reduce((n, p) => n + p.bytes.length, 0);
    while (more - this.parts[0]!.bytes.length > this.size * 3) more -= this.parts.shift()!.bytes.length;
  }

  private last(count: number): Uint8Array {
    const out = new Uint8Array(this.size);
    for (let at = this.size, i = count - 1; i >= 0 && at > 0; i--) {
      const { bytes } = this.parts[i]!;
      const piece = bytes.subarray(Math.max(0, bytes.length - at));
      out.set(piece, (at -= piece.length));
    }
    return out;
  }
  /** Whether a memory that goes round could be heard. */
  get loud(): boolean {
    return !this.clears && this.last(this.parts.length).some((b) => b);
  }

  /** So many moments of the line, from this second on. */
  heard(from: number, count: number): Uint8Array {
    const out = new Uint8Array(count * this.frame);
    for (let n = 0; n < count; ) {
      const time = from + n / this.rate + 1e-9;
      const next = this.parts.findIndex((p) => p.from + p.bytes.length / this.frame / this.rate > time);
      const part = next < 0 ? undefined : this.parts[next]!;
      if (part && part.from <= time) {
        const at = Math.floor((time - part.from) * this.rate + 1e-6) * this.frame;
        const piece = part.bytes.subarray(at, at + (count - n) * this.frame);
        out.set(piece, n * this.frame);
        n += Math.max(1, piece.length / this.frame);
        continue;
      }
      // Nothing new until the next piece: zeros, or what was sent last once more.
      const end = Math.min(count, part ? n + Math.max(1, Math.ceil((part.from - time) * this.rate)) : count);
      const before = this.parts[(next < 0 ? this.parts.length : next) - 1];
      if (before && !this.clears) {
        const ring = this.last(next < 0 ? this.parts.length : next);
        const since = Math.floor((time - before.from) * this.rate + 1e-6) * this.frame - before.bytes.length;
        for (let i = n * this.frame, k = since; i < end * this.frame; i++, k++) out[i] = ring[((k % this.size) + this.size) % this.size]!;
      }
      n = end;
    }
    return out;
  }
}
