import type { Text } from '@coff/catalog';
import type { Glow } from './device.ts';
import { LinePart, LOGIC } from './talk-line.ts';

/** What the two sides say to each other: a sign for the start, version, length, command, "please answer", a number of two bytes, check sum, a sign for the end. */
const [FIRST, VERSION, LENGTH, LAST] = [0x7e, 0xff, 0x06, 0xef];
/** Messages of the player that nobody asked for, and its answers. */
export const SAYS = { cardIn: 0x3a, cardOut: 0x3b, finished: 0x3d, online: 0x3f, error: 0x40, got: 0x41 } as const;
/** Reasons in an error message. */
const WRONG = { sleeping: 2, broken: 3, sum: 4, outside: 5, missing: 6, advert: 7 } as const;
/** Number of the memory card among the places where music can lie. */
const CARD = 2;

export interface Message {
  command: number;
  /** The other side wants to know that it arrived. */
  asks: boolean;
  value: number;
}

/** The ten bytes of a message. */
export function messageBytes({ command, asks, value }: Message): string {
  const inner = [VERSION, LENGTH, command, asks ? 1 : 0, (value >> 8) & 255, value & 255];
  const sum = -inner.reduce((a, b) => a + b, 0) & 0xffff;
  return String.fromCharCode(FIRST, ...inner, sum >> 8, sum & 255, LAST);
}

/**
 * Takes the next message out of a list of bytes. Undefined: more has to come first. `wrong`: the bytes were no message,
 * by the number of the reason. A message may leave out the check sum.
 */
export function readMessage(bytes: number[]): Message | { wrong: number } | undefined {
  while (bytes.length && bytes[0] !== FIRST) bytes.shift();
  if (bytes.length < 8) return undefined;
  const [, , , command, asks, high, low] = bytes as [number, number, number, number, number, number, number];
  const short = bytes[7] === LAST;
  if (!short && bytes.length < 10) return undefined;
  if (bytes[2] !== LENGTH || (!short && bytes[9] !== LAST)) {
    bytes.shift();
    return { wrong: WRONG.broken };
  }
  const all = bytes.splice(0, short ? 8 : 10);
  const sum = -all.slice(1, 7).reduce((a, b) => a + b, 0) & 0xffff;
  if (!short && sum !== all[7]! * 256 + all[8]!) return { wrong: WRONG.sum };
  return { command, asks: asks === 1, value: high * 256 + low };
}

interface Track {
  name: Text;
  /** Beats in a minute. */
  pace: number;
  /** Each note with its height and, after a colon, its length in beats. */
  notes: string;
}

/** Old tunes that belong to nobody, as examples of music. A real card holds recordings instead. */
const TRACKS: readonly Track[] = [
  { name: { tr: 'Do re mi', en: 'Do re mi' }, pace: 150, notes: 'C5 D5 E5 F5 G5 A5 B5 C6:2 B5 A5 G5 F5 E5 D5 C5:2' },
  { name: { tr: 'Daha dün annemizin', en: 'Twinkle, twinkle, little star' }, pace: 140, notes: 'C5 C5 G5 G5 A5 A5 G5:2 F5 F5 E5 E5 D5 D5 C5:2' },
  { name: { tr: 'Neşeye övgü', en: 'Ode to joy' }, pace: 140, notes: 'E5 E5 F5 G5 G5 F5 E5 D5 C5 C5 D5 E5 E5:1.5 D5:0.5 D5:2' },
  { name: { tr: 'Tembel çocuk', en: 'Frère Jacques' }, pace: 140, notes: 'C5 D5 E5 C5 C5 D5 E5 C5 E5 F5 G5:2 E5 F5 G5:2' },
  { name: { tr: 'Zil', en: 'Bell' }, pace: 60, notes: 'E5 C5:2' },
];
/** Half tones between each note and the A of the same height. */
const NAMES: Record<string, number> = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 };

/** One tone: when it ends, in seconds from the start, and how high it is. */
type Tone = readonly [until: number, hertz: number];
/** Share of a note at its end that is silent, so that two of the same can be told apart. */
const GAP = 0.08;
const melodies = TRACKS.map(({ pace, notes }): Tone[] => {
  let at = 0;
  return notes.split(' ').flatMap((note): Tone[] => {
    const [name, beats = '1'] = note.split(':') as [string, string?];
    const long = (Number(beats) * 60) / pace;
    const hertz = 440 * 2 ** ((NAMES[name[0]!]! + 12 * (Number(name[1]) - 4)) / 12);
    at += long;
    return [
      [at - long * GAP, Math.round(hertz)],
      [at, 0],
    ];
  });
});

/** What lies on the example card: numbers of the tracks above, by folder. */
const FOLDERS: Record<string, readonly number[]> = { '': [0, 1, 2, 3, 4], '1': [0, 1, 2], '2': [3, 4], MP3: [0, 1, 2, 3, 4], ADVERT: [4] };
/** Folders that have a number. */
const NUMBERED = Object.keys(FOLDERS).filter((name) => /^\d/.test(name));

/** Seconds from the power until it has read the card. Before that it hears no command. */
const WAKES = 1.5;
/** Seconds after which a press on a button is a long one, and between two steps of the volume while it is held. */
const [LONG, STEP] = [1, 0.2];
const LOUDEST = 30;

interface Place {
  folder: string;
  /** Counted from 0. */
  index: number;
}

/** A player for the files on a memory card: DFPlayer Mini. */
export class DfPlayer extends LinePart {
  private inbox: number[] = [];
  /** Second at which it is ready. */
  private ready = 0;
  private online = false;
  private asleep = false;
  private volume = LOUDEST;
  private tune = 0;
  private place: Place = { folder: '', index: 0 };
  private state: 'stopped' | 'playing' | 'paused' = 'stopped';
  /** Second at which the track began, or how far it got before the pause. */
  private began = 0;
  /** `mixed`: an order that jumps about and still plays every track once. */
  private repeats: 'one' | 'all' | 'mixed' | undefined;
  /** Where it goes on when the advert is over. */
  private broken: { place: Place; at: number } | undefined;
  private tone = -1;
  /** The number that a question asked for. */
  private reply: number | undefined;
  /** Buttons that are held down, by their job: since when, and when the volume changes next. */
  private readonly held = new Map<string, { since: number; next: number }>();

  override start(): void {
    this.ready = this.site.now() + WAKES;
    this.online = this.asleep = false;
    this.inbox = [];
    this.volume = LOUDEST;
    this.tune = 0;
    this.place = { folder: '', index: 0 };
    this.repeats = this.broken = undefined;
    this.held.clear();
    this.state = 'stopped';
    this.open(9600);
    this.swing(0);
    this.show();
  }

  /** What it does, in words for people. The music on its card is only an example. */
  get song(): { name: Text; number: number; state: 'stopped' | 'playing' | 'paused'; volume: number } {
    const { folder, index } = this.place;
    return { name: TRACKS[FOLDERS[folder]![index]!]!.name, number: index + 1, state: this.state, volume: this.volume };
  }

  override feel(): void {
    for (const job of ['previous', 'next', 'first', 'fifth']) this.button(job);
  }
  override edge(pin: string): void {
    for (const job of ['previous', 'next', 'first', 'fifth']) if (pin === this.job(job)) this.button(job);
  }

  /** A button between a pin and GND. A resistor inside holds the pin at 1 otherwise. */
  private button(job: string): void {
    const down = !this.high(job, true);
    const held = this.held.get(job);
    const now = this.site.now();
    if (down && !held) {
      this.held.set(job, { since: now, next: now + LONG });
      if (!this.online) return;
      if (job === 'first') this.play({ folder: '', index: 0 });
      if (job === 'fifth') this.play({ folder: '', index: 4 });
    } else if (!down && held) {
      this.held.delete(job);
      if (this.online && now - held.since < LONG && (job === 'next' || job === 'previous')) this.step(job === 'next' ? 1 : -1);
    }
  }

  override act(): void {
    const now = this.site.now();
    for (const c of this.heard()) this.inbox.push(c.charCodeAt(0));
    if (now < this.ready) this.inbox = [];
    else if (!this.online) {
      this.online = true;
      this.tell(SAYS.online, CARD);
    }
    for (let m = readMessage(this.inbox); m; m = readMessage(this.inbox)) {
      if ('wrong' in m) this.tell(SAYS.error, m.wrong);
      else this.obey(m);
    }
    for (const job of ['previous', 'next']) {
      const held = this.held.get(job);
      if (!held || now < held.next || !this.online) continue;
      held.next += STEP;
      this.loud(this.volume + (job === 'next' ? 1 : -1));
    }
    if (this.state === 'playing') this.sound(now);
  }

  private tell(command: number, value: number): void {
    this.say(messageBytes({ command, asks: false, value }));
  }

  /** The track that is chosen. */
  private get melody(): readonly Tone[] {
    return melodies[FOLDERS[this.place.folder]![this.place.index]!]!;
  }

  /** Plays the tone that belongs to this moment, or goes on after the last one. */
  private sound(now: number): void {
    const at = now - this.began;
    const i = this.melody.findIndex(([until]) => at < until);
    if (i < 0) return this.finish();
    if (i === this.tone) return;
    this.tone = i;
    this.swing(this.melody[i]![1]);
  }

  /** Moves the speaker. A tone of its own for each note stands for the music. */
  private swing(hertz: number): void {
    const [one, two] = this.jobs('speaker');
    if (!one || !two) return;
    const plus = this.site.item.pins.find((p) => p.kind === 'supply')!.id;
    const volts = ((this.site.volts(plus) ?? 0) * this.volume) / LOUDEST;
    const loud = hertz > 0 && volts > 0;
    this.site.drive(one, loud ? { duty: 0.5, hertz } : 'low', loud ? volts : undefined);
    this.site.drive(two, 'low');
  }

  private play(place: Place, at = 0): void {
    this.place = place;
    this.began = this.site.now() - at;
    this.tone = -1;
    this.state = 'playing';
    this.show();
    this.sound(this.site.now());
  }

  private halt(state: 'stopped' | 'paused'): void {
    if (this.state !== 'playing') return;
    // While it is paused, `began` keeps how far it got.
    this.began = this.site.now() - this.began;
    this.state = state;
    this.swing(0);
    this.show();
  }

  /** The pin BUSY is 0 and the light is on while it plays. */
  private show(): void {
    const busy = this.job('out');
    if (busy) this.site.drive(busy, this.state === 'playing' ? 'low' : 'high', LOGIC);
    this.version++;
  }

  override light(name: string): Glow | undefined {
    return name === 'led' ? { level: this.state === 'playing' ? 1 : 0 } : undefined;
  }

  private finish(): void {
    const { place, broken, repeats } = this;
    this.halt('stopped');
    if (broken) {
      this.broken = undefined;
      return this.play(broken.place, broken.at);
    }
    this.tell(SAYS.finished, place.index + 1);
    if (repeats === 'one') this.play(place);
    else if (repeats === 'all') this.step(1);
    else if (repeats === 'mixed') this.step(2);
  }

  /** The next track or the one before, in a circle. */
  private step(by: number): void {
    const { folder, index } = this.place;
    const { length } = FOLDERS[folder]!;
    this.play({ folder, index: (index + by + length) % length });
  }

  private loud(volume: number): void {
    this.volume = Math.max(0, Math.min(LOUDEST, volume));
    // The tone that sounds right now gets the new strength.
    this.tone = -1;
    this.version++;
  }

  /** Plays a file by its number, counted from 1. Undefined, or the reason why not. */
  private choose(folder: string, number: number, missing: number): number | undefined {
    if (!FOLDERS[folder] || number < 1 || number > FOLDERS[folder].length) return missing;
    this.repeats = this.broken = undefined;
    this.play({ folder, index: number - 1 });
    return undefined;
  }

  private obey({ command, asks, value }: Message): void {
    if (command === 0x0c) {
      if (asks) this.tell(SAYS.got, 0);
      return this.start();
    }
    // While it sleeps only the choice of a place for music wakes it.
    if (this.asleep && command !== 0x09 && command !== 0x0b) return this.tell(SAYS.error, WRONG.sleeping);
    this.reply = undefined;
    const wrong = this.does(command, value);
    if (wrong !== undefined) return this.tell(SAYS.error, wrong);
    if (asks) this.tell(SAYS.got, 0);
    if (this.reply !== undefined) this.tell(command, this.reply);
  }

  /** Gives the number of the reason when it cannot do that. */
  private does(command: number, value: number): number | undefined {
    const [high, low] = [value >> 8, value & 255];
    switch (command) {
      case 0x01:
      case 0x02:
        this.repeats = undefined;
        this.step(command === 1 ? 1 : -1);
        break;
      case 0x03:
        return this.choose('', value, WRONG.outside);
      case 0x04:
      case 0x05:
        this.loud(this.volume + (command === 4 ? 1 : -1));
        break;
      case 0x06:
        this.loud(value);
        break;
      case 0x07:
        this.tune = Math.min(5, value);
        break;
      case 0x08: {
        const wrong = this.choose('', value, WRONG.outside);
        if (wrong === undefined) this.repeats = 'one';
        return wrong;
      }
      case 0x09:
      case 0x0b:
        this.asleep = false;
        this.halt('stopped');
        break;
      case 0x0a:
        this.halt('stopped');
        this.asleep = true;
        break;
      case 0x0d:
        if (this.state !== 'playing') this.play(this.place, this.state === 'paused' ? this.began : 0);
        break;
      case 0x0e:
        this.halt('paused');
        break;
      case 0x0f:
        return this.choose(String(high), low, WRONG.missing);
      case 0x11:
        this.repeats = value ? 'all' : undefined;
        if (value) this.play({ folder: '', index: 0 });
        else this.halt('stopped');
        break;
      case 0x12:
        return this.choose('MP3', value, WRONG.missing);
      case 0x13:
        if (this.state !== 'playing') return WRONG.advert;
        if (value < 1 || value > FOLDERS['ADVERT']!.length) return WRONG.missing;
        this.broken ??= { place: this.place, at: this.site.now() - this.began };
        this.play({ folder: 'ADVERT', index: value - 1 });
        break;
      case 0x14:
        return this.choose(String(value >> 12), value & 0xfff, WRONG.missing);
      case 0x15:
        if (this.broken) {
          const { place, at } = this.broken;
          this.broken = undefined;
          this.play(place, at);
        }
        break;
      case 0x16:
        this.repeats = this.broken = undefined;
        this.halt('stopped');
        this.state = 'stopped';
        break;
      case 0x17: {
        const wrong = this.choose(String(value), 1, WRONG.missing);
        if (wrong === undefined) this.repeats = 'all';
        return wrong;
      }
      case 0x18:
        this.repeats = 'mixed';
        this.play({ folder: '', index: 0 });
        break;
      case 0x19:
        if (this.state === 'playing') this.repeats = value ? undefined : 'one';
        break;
      // The outputs for headphones and the strength of the amplifier change nothing that is heard here.
      case 0x10:
      case 0x1a:
        break;
      case 0x3f:
        this.reply = CARD;
        break;
      case 0x42:
        this.reply = CARD * 256 + ['stopped', 'playing', 'paused'].indexOf(this.state);
        break;
      case 0x43:
        this.reply = this.volume;
        break;
      case 0x44:
        this.reply = this.tune;
        break;
      // No USB stick is there.
      case 0x47:
      case 0x4b:
        this.reply = 0;
        break;
      case 0x48:
        this.reply = FOLDERS['']!.length;
        break;
      case 0x4c:
        this.reply = this.place.index + 1;
        break;
      case 0x4e:
        this.reply = FOLDERS[String(value)]?.length;
        return this.reply === undefined ? WRONG.missing : undefined;
      case 0x4f:
        this.reply = NUMBERED.length;
        break;
      default:
        return WRONG.broken;
    }
    return undefined;
  }
}
