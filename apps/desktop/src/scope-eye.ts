import { Catcher, Coupler, cut, mix, Strip, voltsAt, waveOf, type End, type Scope, type Trace } from '@coff/project';
import type { FastLines, FastLook, Message } from '@coff/sketch';

/** What the oscilloscope needs of a circuit at work. */
export interface Source {
  readonly time: number;
  /** Seconds in the circuit for each second on the wall. */
  readonly pace: number;
  readonly paused: boolean;
  setPaused(paused: boolean): void;
  readonly trace: Trace | undefined;
  reader(red: End, black: End | null): ((i: number) => number) | undefined;
  readonly messages: readonly Message[];
  readonly fast: Pick<FastLines, 'look' | 'last'>;
}

export interface Asked {
  channels: readonly { place: number; end: End }[];
  black: End | null;
  span: number;
  /** Pixels from left to right. */
  wide: number;
  scope: Scope;
  /** A wave without a trigger stands still on its rises. */
  guide?: { end: End; hertz: number } | undefined;
}

export interface Line extends Partial<Pick<FastLook, 'bus' | 'line' | 'climbs' | 'coarse'>> {
  of: number | 'math';
  strip: Strip;
  marks: FastLook['marks'];
}
export interface Picture {
  from: number;
  /** The moment that the trigger caught. */
  at?: number | undefined;
  lines: Line[];
}
export interface Look {
  picture: Picture | undefined;
  /** Pictures that came in between and are over already. They only leave a trace. */
  more: Picture[];
  /** The trigger has not seen anything for a while. */
  waits: boolean;
  /** The time stands still because of it. */
  caught: boolean;
}

/** Share of the screen in front of the trigger. */
export const LEAD_IN = 0.1;
const REST = 1 - LEAD_IN;
/** Below this many seconds on the wall a picture stands still, above it the line moves with the time. */
const STANDS = 0.6;
/** So many pictures leave a trace between two drawings. */
const MORE = 8;
/** Bits that an oscilloscope shows at once when nobody chose a time. */
const BITS = 40;
/** Seconds between two points of a fast line that a capacitor does not notice. */
const SMOOTH = 2e-6;

/** Finds the picture that an oscilloscope shows at a moment. Keeps what it has to remember from one look to the next. */
export class Eye {
  private readonly source: Source;
  private readonly couplers = new Map<string, { coupler: Coupler; seen: number }>();
  private catcher: Catcher | undefined;
  private rule = '';
  private scanned = 0;
  private stopped = false;
  private shown: { key: string; picture: Picture } | undefined;
  constructor(source: Source) {
    this.source = source;
  }

  /** What the recording and the fast lines say about a pin, against GND. */
  private raw(trace: Trace, end: End, from: number, to: number, fine: number): { strip: Strip; look?: FastLook | undefined } | undefined {
    const { source } = this;
    const read = source.reader(end, null);
    if (!read) return undefined;
    const look = source.messages.length ? source.fast.look(source.messages, end, from, to, fine, (time) => voltsAt(trace, read, time)) : undefined;
    return { strip: cut(trace, read, from, to, look?.over), look };
  }

  /** A channel with what its settings do to it. */
  private line(trace: Trace, { channels, black, scope, span, wide }: Asked, place: number, from: number, to: number, fine = span / wide, coupled = true): Line | undefined {
    const end = channels.find((c) => c.place === place)?.end;
    const red = end && this.raw(trace, end, from, to, fine);
    if (!red) return undefined;
    const under = black && this.raw(trace, black, from, to, fine);
    let strip = under ? mix(red.strip, under.strip, 'less') : red.strip;
    const { ac, turned } = scope.channels?.[place] ?? {};
    if (ac && coupled) strip = this.couplers.get(keyOf(end, black))?.coupler.behind(strip) ?? strip;
    if (turned) strip = new Strip(strip.times, strip.volts.map((v) => -v));
    const { marks = [], bus, line, climbs, coarse } = red.look ?? {};
    return { of: place, strip, marks, bus, line, ...(climbs !== undefined && { climbs }), ...(coarse && { coarse }) };
  }

  private picture(trace: Trace, asked: Asked, from: number, at?: number): Picture {
    const to = from + asked.span;
    const lines = asked.channels.flatMap((c) => this.line(trace, asked, c.place, from, to) ?? []);
    const { math } = asked.scope;
    const [a, b] = (math?.of ?? []).map((place) => lines.find((l) => l.of === place));
    if (math && a && b) lines.push({ of: 'math', strip: mix(a.strip, b.strip, math.does), marks: [] });
    return { from, at, lines };
  }

  /** The same moments with every single bit, also where the screen can only show a band: for values and files. `most`: bytes that are worth the work. */
  whole(asked: Asked, picture: Picture, most = Infinity): Picture {
    const { trace, messages } = this.source;
    const first = picture.lines.map((l) => l.coarse).find((m) => m);
    if (!first || !trace?.length || trace.time(0) > picture.from) return picture;
    // The circuit may have forgotten the messages of a picture that stands for long.
    const k = messages.indexOf(first);
    const to = picture.from + asked.span;
    let bytes = 0;
    for (let i = k; k >= 0 && i < messages.length && messages[i]!.at < to && bytes <= most; i++) bytes += messages[i]!.sent.length + messages[i]!.back.length;
    return k < 0 || bytes > most ? picture : this.picture(trace, { ...asked, wide: Infinity }, picture.from, picture.at);
  }

  /** The capacitors in front of the channels go on charging while nobody looks at them. */
  private charge(trace: Trace, asked: Asked): void {
    const { time } = this.source;
    const used = new Set<string>();
    for (const { place, end } of asked.channels) {
      if (!asked.scope.channels?.[place]?.ac) continue;
      const key = keyOf(end, asked.black);
      used.add(key);
      let c = this.couplers.get(key);
      if (!c || time < c.seen) this.couplers.set(key, (c = { coupler: new Coupler(), seen: time }));
      const line = this.line(trace, { ...asked, scope: {} }, place, c.seen, time, SMOOTH, false);
      if (line) c.coupler.follow(line.strip, line.strip.read, time);
      c.seen = time;
    }
    for (const key of this.couplers.keys()) if (!used.has(key)) this.couplers.delete(key);
  }

  /** The time that suits the last message on one of these lines. Undefined without one. */
  usual(channels: Asked['channels']): number | undefined {
    const m = this.said(channels, this.source.time);
    if (!m) return undefined;
    const bit = m.bus === 'lights' ? 1.25e-6 : m.slots ? 70e-6 : m.bus === 'dht' ? 1e-4 : 1 / (m.hertz ?? 1e5);
    const bits = (m.count + (m.bus === 'i2c' ? 1 : 0)) * (m.bus === 'i2c' ? 9 : 10);
    // Sound never ends: one number for each side is enough.
    return Math.max(8, Math.min(m.bus === 'i2s' ? 2 * (m.wide ?? 16) : BITS, bits)) * bit * 1.2;
  }

  /** The last message on one of these lines that began before a moment. */
  said(channels: Asked['channels'], before: number): Message | undefined {
    const { fast, messages } = this.source;
    let last: Message | undefined;
    if (messages.length) for (const { end } of channels) {
      const m = fast.last(messages, end, before);
      if (m && (!last || m.at > last.at)) last = m;
    }
    return last;
  }

  look(asked: Asked): Look {
    const { source } = this;
    const { trace, time: now } = source;
    const look: Look = { picture: undefined, more: [], waits: false, caught: false };
    if (!trace?.length) return { ...look, waits: !!asked.scope.trigger };
    if (!source.paused) this.charge(trace, asked);
    const { span, scope, guide } = asked;
    const rule = scope.trigger;
    const watched = rule && (asked.channels.find((c) => c.place === rule.place) ?? asked.channels[0]);
    const oldest = trace.time(0);
    // Everything up to here has the rest of its picture already.
    const due = now - REST * span;
    const long = Math.max(span * 20, source.pace);
    let from = now - span;
    let at: number | undefined;
    if (rule && watched) {
      const { ac, turned } = scope.channels?.[watched.place] ?? {};
      const key = JSON.stringify([watched, asked.black, rule, span, ac, turned]);
      // The time goes on again after a catch: wait for the next one.
      if (key !== this.rule || (this.stopped && !source.paused)) {
        this.rule = key;
        this.stopped = false;
        this.scanned = rule.mode === 'single' ? now : Math.max(oldest, due - long);
        // A new picture begins when the last one is complete, and no sooner.
        this.catcher = new Catcher({ ...rule, hold: Math.max(rule.hold ?? 0, REST * span) }, this.scanned);
        this.shown = undefined;
      }
      const c = this.catcher!;
      const found: number[] = [];
      if (due > this.scanned && !this.stopped) {
        const line = this.line(trace, asked, watched.place, this.scanned, due);
        for (let was = c.at; line; was = c.at) {
          const next = c.follow(line.strip, line.strip.read, due, found.length < 200);
          if (next === undefined || next === was) break;
          found.push(next);
          if (rule.mode === 'single') {
            this.stopped = true;
            queueMicrotask(() => source.setPaused(true));
            break;
          }
          if (found.length > 200) break;
        }
        this.scanned = due;
      }
      at = c.at;
      look.caught = this.stopped;
      look.waits = !this.stopped && (at === undefined || at < due - long);
      if (rule.mode === 'auto') {
        // Nothing comes: the line goes on by itself.
        if (look.waits) at = undefined;
      } else if (at === undefined) return look;
      if (scope.glow !== undefined) look.more = found.slice(0, -1).slice(-MORE).map((t) => this.picture(trace, asked, t - LEAD_IN * span, t));
      if (at !== undefined) from = at - LEAD_IN * span;
    } else {
      this.rule = '';
      const m = span <= STANDS * source.pace ? this.said(asked.channels, due) : undefined;
      const read = guide && source.reader(guide.end, asked.black);
      if (m && m.at > oldest) from = m.at - LEAD_IN * span;
      else if (guide && read && span * guide.hertz >= 1 && span <= STANDS * source.pace) {
        const wave = waveOf(trace, read, Math.max(from - 2.2 / guide.hertz, oldest), now);
        const start = wave?.rises.findLast((t) => t <= due);
        if (start !== undefined) from = start - LEAD_IN * span;
      }
    }
    const last = source.messages.at(-1);
    const key = JSON.stringify([from, span, asked.wide, asked.channels, asked.black, scope.channels?.map((c) => [c?.ac, c?.turned]), scope.math?.does, scope.math?.of, at === undefined && last && [last.n, last.count]]);
    // A picture that stands needs no new work. It stays also when the recording has forgotten that time.
    if (this.shown?.key !== key) this.shown = { key, picture: this.picture(trace, asked, from, at) };
    look.picture = this.shown.picture;
    return look;
  }
}

const keyOf = (end: End, black: End | null): string => [...end, ...(black ?? [])].join(' ');
