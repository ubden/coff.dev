import { limitOf } from '@coff/catalog';
import { Device, type Tape, type Voice } from './device.ts';

/** Seconds of sound that are looked at together for the tone of the speaker. */
const LOOK = 0.01;
/** Seconds after which a line without new samples is silent. */
const QUIET = 0.004;
/** Seconds of sound that are kept for somebody who wants to hear it. */
const KEEP = 0.5;
/** Below this share of the loudest sound it counts as silence. */
const LEAST = 0.0005;
/** Resistance of its outputs, of the speaker that they are made for, and the share of the power that arrives there: MAX98357A, "Efficiency". */
const [OHMS, SPEAKER, ARRIVES] = [0.2, 8, 0.92];

/** Seconds of sound in which the highest and the lowest point are looked for, and those in which the turns are counted. */
const [WAVE, TURNS] = [0.025, 0.06];

/** The tone that stands for the last moments of a sound: its turns in a second, and how far a round wave of the same power reaches. Undefined while it is silent. */
export function toneOf(samples: Float32Array, rate: number): { hertz: number; reach: number } | undefined {
  let [low, high] = [Infinity, -Infinity];
  for (let i = Math.max(0, samples.length - Math.round(WAVE * rate)); i < samples.length; i++) [low, high] = [Math.min(low, samples[i]!), Math.max(high, samples[i]!)];
  const [middle, edge] = [(low + high) / 2, (high - low) * 0.15];
  if (!(high - low > 2 * LEAST)) return undefined;
  // Each place where it rises through the middle, the last one first. It lies between two samples.
  const rises: number[] = [];
  const few = samples.length - 1 - Math.round(LOOK * rate);
  let above = false;
  for (let i = samples.length - 1; i > 0; i--) {
    if (samples[i]! > middle + edge) above = true;
    if (!above || samples[i - 1]! > middle || samples[i]! <= middle) continue;
    // Only what has been well below before is a turn, and not a small wave on top of it.
    let k = i - 1;
    while (k > 0 && samples[k]! >= middle - edge && samples[k]! <= middle) k--;
    if (samples[k]! > middle) continue;
    rises.push(i - 1 + (middle - samples[i - 1]!) / (samples[i]! - samples[i - 1]!));
    above = false;
    const count = rises.length;
    // Where a melody goes on to another note, the older one does not count any more.
    if (count > 2 && Math.abs(((rises[count - 2]! - rises[count - 1]!) * (count - 2)) / (rises[0]! - rises[count - 2]!) - 1) > 0.35) {
      // A noise has no tone at all: all of its turns together are what comes closest.
      if (count > 3 || rises[count - 1]! < few) {
        rises.pop();
        break;
      }
    }
    if (rises[count - 1]! < few && count > 4) break;
  }
  const [last, first] = [rises[0], rises.at(-1)!];
  if (last === undefined || last === first) return undefined;
  // The voice is long over, and only its last turn is still there.
  const turn = (last - first) / (rises.length - 1);
  if (samples.length - last > 2.5 * turn) return undefined;
  let [sum, squares, n] = [0, 0, 0];
  for (let i = Math.ceil(first); i < last; i++) [sum, squares, n] = [sum + samples[i]!, squares + samples[i]! ** 2, n + 1];
  const reach = Math.sqrt(Math.max(0, 2 * (squares / n - (sum / n) ** 2)));
  return reach > LEAST ? { hertz: rate / turn, reach } : undefined;
}

/** Times the voltage for each choice of loudness at the pin GAIN: MAX98357A, table "Gain Selection". */
const gainOf = (volts: number | undefined, supply: number): number => (volts === undefined ? 9 : volts > supply * 0.9 ? 6 : volts < supply * 0.1 ? 12 : volts > supply / 2 ? 3 : 15);

/** An amplifier that takes numbers over I2S and moves a speaker: MAX98357A. */
export class I2sAmp extends Device {
  /** The tones of the next moments, each with the second from which on it is heard. */
  private tones: { at: number; hertz: number; volts: number }[] = [];
  /** The last samples, for the tone that they make together. */
  private wave = new Float32Array(0);
  /** The second up to which there are samples. */
  private until = -Infinity;
  private looked = 0;
  private now = 'new';
  /** The last of what it played, for people who want to hear it. */
  private tape: Tape[] = [];
  override tapes = (): { legs: readonly string[]; pieces: Tape[] } => ({ legs: this.jobs('speaker'), pieces: this.tape.splice(0) });

  override get voice(): Voice {
    return { clock: this.job('clock')!, word: this.job('word')!, hears: this.job('data')! };
  }

  override start(): void {
    this.tones = [];
    this.tape.length = 0;
    this.until = -Infinity;
    this.now = 'new';
    this.tone(0, 0);
  }

  /** Which side it plays. The voltage at its pin SD chooses it. Undefined: it is switched off. */
  private get plays(): 'left' | 'right' | 'both' | undefined {
    const pin = this.job('enable');
    const volts = pin === undefined ? undefined : this.site.volts(pin);
    if (volts === undefined) return 'both';
    return volts < 0.16 ? undefined : volts < 0.77 ? 'both' : volts < 1.4 ? 'right' : 'left';
  }

  override sing(left: Float32Array, right: Float32Array, rate: number, at: number): void {
    const { plays } = this;
    if (!plays) return;
    const supply = this.supply;
    const gain = this.job('gain');
    // 0 dBFS gives 2.1 dBV and the gain on top of it. Louder than the supply it cannot get.
    const most = 10 ** ((2.1 + gainOf(gain === undefined ? undefined : this.site.volts(gain), supply)) / 20) * Math.SQRT2;
    // A piece that begins earlier takes the place of what was to come.
    if (at < this.until - 1 / rate) {
      this.tones = this.tones.filter((t) => t.at < at);
      while (this.tape.length && this.tape.at(-1)!.at >= at) this.tape.pop();
      const last = this.tape.at(-1);
      if (last) last.samples = last.samples.slice(0, Math.max(0, Math.round((at - last.at) * last.rate)));
      this.until = -Infinity;
    }
    if (at > this.until + QUIET) {
      this.wave = new Float32Array(0);
      this.looked = at;
    }
    const samples = new Float32Array(left.length);
    const before = this.wave.length;
    const all = new Float32Array(before + left.length);
    all.set(this.wave);
    for (let i = 0; i < left.length; i++) {
      const volts = (plays === 'both' ? (left[i]! + right[i]!) / 2 : (plays === 'left' ? left : right)[i]!) * most;
      samples[i] = Math.max(-1, Math.min(1, volts / supply));
      const now = at + i / rate;
      all[before + i] = samples[i]!;
      if (now - this.looked < LOOK) continue;
      const tone = toneOf(all.subarray(Math.max(0, before + i + 1 - Math.round(TURNS * rate)), before + i + 1), rate);
      this.tones.push({ at: this.looked, hertz: tone?.hertz ?? 0, volts: (tone?.reach ?? 0) * supply });
      this.looked = now;
    }
    this.wave = all.slice(Math.max(0, all.length - Math.round(TURNS * rate)));
    this.until = at + left.length / rate;
    this.tape.push({ at, rate, samples });
    while (this.tape.length > 1 && this.tape[0]!.at < this.until - KEEP - 2) this.tape.shift();
  }

  override act(): void {
    const now = this.site.now();
    let next: (typeof this.tones)[number] | undefined;
    while (this.tones.length && this.tones[0]!.at <= now) next = this.tones.shift();
    if (now > this.until + QUIET || !this.plays) this.tone(0, 0);
    else if (next) this.tone(next.hertz, next.volts);
  }

  private get supply(): number {
    const pin = this.site.item.pins.find((p) => p.kind === 'supply')!.id;
    return Math.max(0.1, this.site.volts(pin) ?? limitOf(this.site.item, 'supplyVoltsMin')?.value ?? 3.3);
  }

  /** One tone stands for the sound of a short moment, so the circuit does not have to go through every sample. */
  private tone(hertz: number, volts: number): void {
    const [plus, minus] = this.jobs('speaker');
    if (!plus || !minus) return;
    // Small differences would only cost time.
    const [h, v] = [Number(hertz.toPrecision(3)), Number(volts.toPrecision(2))];
    const key = h && v ? `${h} ${v}` : '';
    if (key === this.now) return;
    this.now = key;
    // One output goes up while the other goes down. This square wave has the power of a round wave that reaches `v`.
    const reach = v / Math.SQRT2 / 2;
    const middle = this.supply / 2;
    for (const [pin, turned] of [[plus, 1], [minus, -1]] as const) this.site.swing(pin, key ? { shape: 'square', hertz: h, reach: reach * turned, middle, ohms: OHMS } : { shape: 'flat', hertz: 0, reach: 0, middle, ohms: OHMS });
    const rests = (limitOf(this.site.item, 'supplyMilliamps')?.value ?? 2.75) / 1000;
    this.site.load(rests + (key ? v ** 2 / 2 / SPEAKER / ARRIVES / this.supply : 0));
  }
}

/** The loudest sound that such a microphone can take, in decibels: INMP441, "Acoustic Overload Point". */
const LOUDEST = 120;
/** Decibels of a quiet room, where the scale of the surroundings begins. */
const CALM = 30;
/** Turns in a second of the sound that stands for every noise around it. */
const PITCH = 500;
/** Share of the loudest sound that such a microphone gives by itself: 61 dB below a sound of 94 dB. */
const HISS = 10 ** ((94 - 61 - LOUDEST) / 20);

/** A microphone that gives numbers over I2S (INMP441), or over a single line with the clock (PDM). */
export class I2sMic extends Device {
  override get voice(): Voice {
    const word = this.job('word');
    return { clock: this.job('clock')!, ...(word !== undefined && { word }), speaks: this.job('data')! };
  }

  /** Its pin L/R chooses the side. */
  override soundSide(): 'left' | 'right' {
    return this.high('side', false) ? 'right' : 'left';
  }

  override capture(count: number, rate: number, at: number): Float32Array {
    const loud = 10 ** ((CALM + (LOUDEST - CALM) * (this.site.sense('loudness') / 100) - LOUDEST) / 20);
    const first = Math.round(at * rate);
    return Float32Array.from({ length: count }, (_, i) => loud * Math.sin(2 * Math.PI * PITCH * ((first + i) / rate)) + HISS * noise(first + i));
  }
}

/** A number between -1.7 and 1.7 that looks like chance and is the same for the same moment. */
const noise = (n: number): number => {
  const x = Math.sin(n * 12.9898) * 43_758.5453;
  return 3.4 * (x - Math.floor(x)) - 1.7;
};
