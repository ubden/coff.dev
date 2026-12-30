import type { SenseName } from '@coff/catalog';
import type { Glow } from './device.ts';
import { LinePart } from './talk-line.ts';

/** The time that the satellites tell. Tests set another one. */
export const satellites = { now: (): number => Date.now() };

/**
 * Seconds under the open sky until it knows where it is. The data sheet names 27 seconds for a cold start and
 * one second when it still knows the satellites, which the small cell on the board is for. It always starts with
 * that knowledge here, because half a minute of waiting is long for a lesson.
 */
const FINDS = 2.5;
/** Seconds until it knows the time. One satellite is enough for that. */
const TIME = 1.2;
/** Seconds of the light, once a second. */
const FLASH = 0.1;
/** Amperes while it looks for satellites and while it knows its place. */
const [LOOKS, KNOWS] = [0.047, 0.039];
/** Metres for one degree to the north, on a round earth. */
const DEGREE = 111_195;
/** Metres between the sea and the smooth body that satellites count from: a value for Ankara. The chip has a map of it. */
const SEA = 36;

/** An example of a sky, not the one above you right now: number, height and direction in degrees, strength. */
const SKY = [
  [5, 62, 58, 44],
  [13, 71, 210, 46],
  [15, 48, 262, 41],
  [2, 35, 124, 38],
  [24, 28, 305, 36],
  [18, 24, 81, 33],
  [29, 19, 336, 30],
  [30, 15, 168, 28],
  [11, 9, 226, 24],
] as const;
/** How exact the place is with 4 satellites and more: over all, on the map and in height. */
const EXACT = [
  [4.1, 2.6, 3.2],
  [3.0, 1.8, 2.4],
  [2.4, 1.4, 1.9],
  [2.1, 1.2, 1.7],
  [1.9, 1.05, 1.6],
  [1.8, 0.95, 1.5],
] as const;

const two = (n: number): string => String(n).padStart(2, '0');

/** Puts the sign for the start, the check sum and the end around a sentence. */
export function sentence(words: string): string {
  let sum = 0;
  for (let i = 0; i < words.length; i++) sum ^= words.charCodeAt(i);
  return `$${words}*${sum.toString(16).toUpperCase().padStart(2, '0')}\r\n`;
}

/** Degrees as these receivers write them: degrees and minutes in one number, then the side of the earth. */
function place(degrees: number, wide: number, [plus, minus]: readonly [string, string]): string {
  const all = Math.round(Math.abs(degrees) * 6e6);
  const [whole, minutes] = [Math.floor(all / 6e6), (all % 6e6) / 1e5];
  return `${String(whole).padStart(wide, '0')}${minutes.toFixed(5).padStart(8, '0')},${degrees < 0 ? minus : plus}`;
}

/** A receiver for satellites that writes down its place, its speed and the time once a second: NEO-6M. */
export class Gps extends LinePart {
  /** Second at which the power came, and the time in the world at that moment. */
  private from = 0;
  private world = 0;
  private next = 0;
  /** Second since which it sees the sky. */
  private seen: number | undefined;
  /** It has heard the time. From then on it counts by itself. */
  private knowsTime = false;
  private fixed = false;
  private lit = false;
  /** Metres it has moved to the north and to the east since the person chose the place. */
  private moved: [number, number] = [0, 0];
  private chosen = '';

  override start(): void {
    this.from = this.site.now();
    this.world = satellites.now();
    // It speaks when a new second begins.
    this.next = this.from + (1000 - (this.world % 1000)) / 1000;
    this.seen = undefined;
    this.knowsTime = this.fixed = this.lit = false;
    this.moved = [0, 0];
    this.open(9600);
    this.site.load(LOOKS);
    this.say(sentence('GPTXT,01,01,02,u-blox ag - www.u-blox.com'));
  }

  override act(): void {
    const now = this.site.now();
    // Settings that a program sends to it change nothing.
    this.heard();
    const sky = this.site.sense('sky') > 0;
    this.seen = sky ? (this.seen ?? now) : undefined;
    if (now >= this.next) {
      this.report(this.next);
      this.next++;
    }
    const lit = this.light('led')!.level > 0;
    if (lit !== this.lit) {
      this.lit = lit;
      this.version++;
    }
  }

  override light(name: string): Glow | undefined {
    if (name !== 'led') return undefined;
    // The light flashes at the start of each second.
    return { level: this.fixed && this.site.now() - (this.next - 1) < FLASH ? 1 : 0 };
  }

  /** The values the person set, after the way it has gone with this speed. */
  private where(): { latitude: number; longitude: number; speed: number; course: number; altitude: number } {
    const sense = (id: SenseName) => this.site.sense(id);
    const [latitude, longitude, speed, course] = [sense('latitude'), sense('longitude'), sense('speed'), sense('course')];
    const chosen = `${latitude} ${longitude}`;
    if (chosen !== this.chosen) this.moved = [0, 0];
    this.chosen = chosen;
    const [north, east] = this.moved;
    const narrow = Math.max(0.01, Math.cos((latitude * Math.PI) / 180));
    const [turn, metres] = [(course * Math.PI) / 180, speed / 3.6];
    this.moved = [north + metres * Math.cos(turn), east + metres * Math.sin(turn)];
    return { latitude: Math.max(-90, Math.min(90, latitude + north / DEGREE)), longitude: ((longitude + east / DEGREE / narrow + 540) % 360) - 180, speed, course, altitude: sense('altitude') };
  }

  /** Everything it knows, in the sentences that every receiver writes. */
  private report(at: number): void {
    const seen = this.seen === undefined ? 0 : at - this.seen;
    if (seen > TIME) this.knowsTime = true;
    const used = seen > FINDS ? Math.min(SKY.length, 2 + Math.floor(seen)) : 0;
    this.fixed = used >= 4;
    this.site.load(this.fixed ? KNOWS : LOOKS);

    const time = new Date(this.world + Math.round((at - this.from) * 1000));
    const [clock, date] = this.knowsTime ? [`${two(time.getUTCHours())}${two(time.getUTCMinutes())}${two(time.getUTCSeconds())}.00`, `${two(time.getUTCDate())}${two(time.getUTCMonth() + 1)}${two(time.getUTCFullYear() % 100)}`] : ['', ''];
    const { latitude, longitude, speed, course, altitude } = this.where();
    const [here, state, sort] = this.fixed ? [`${place(latitude, 2, ['N', 'S'])},${place(longitude, 3, ['E', 'W'])}`, 'A', 'A'] : [',,,', 'V', 'N'];
    const knots = this.fixed ? (speed / 1.852).toFixed(3) : '';
    // While it stands still there is no direction.
    const way = this.fixed && speed > 0.5 ? course.toFixed(2) : '';
    const [all, flat, high] = this.fixed ? EXACT[Math.min(EXACT.length - 1, used - 4)]! : [99.99, 99.99, 99.99];
    const inView = seen > 0.5 ? SKY.slice(0, Math.min(SKY.length, 3 + Math.floor(seen))) : [];

    const out = [
      `GPRMC,${clock},${state},${here},${knots},${way},${date},,,${sort}`,
      this.fixed ? `GPVTG,${way},T,,M,${knots},N,${speed.toFixed(3)},K,A` : 'GPVTG,,,,,,,,,N',
      this.fixed ? `GPGGA,${clock},${here},1,${two(used)},${flat.toFixed(2)},${altitude.toFixed(1)},M,${SEA.toFixed(1)},M,,` : `GPGGA,${clock},,,,,0,00,99.99,,,,,,`,
      `GPGSA,A,${this.fixed ? 3 : 1},${Array.from({ length: 12 }, (_, i) => (i < used ? two(SKY[i]![0]) : '')).join(',')},${[all, flat, high].map((n) => n.toFixed(2)).join(',')}`,
    ];
    const pages = Math.max(1, Math.ceil(inView.length / 4));
    for (let page = 0; page < pages; page++) {
      const four = inView.slice(page * 4, page * 4 + 4).map(([number, height, direction, strength], i) => `,${two(number)},${two(height)},${String(direction).padStart(3, '0')},${page * 4 + i < used ? strength : ''}`);
      out.push(`GPGSV,${pages},${page + 1},${two(inView.length)}${four.join('')}`);
    }
    out.push(`GPGLL,${here},${clock},${state},${sort}`);
    this.say(out.map(sentence).join(''));
  }
}
