import { Resume, type Steps } from '../later.ts';
import { data, field, float, func, int, kind, type Table } from '../native.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, Class, DONE, hinted, Instance, raise, Slice, TYPE_ERROR, VALUE_ERROR, type Value } from '../value.ts';
import { finished, plays, start, stop, type Source, type Tone } from './sound.ts';

/** The module `audio`: sounds that came with the board, sounds of one's own, and waves made of numbers. */

const WAVES = ['SINE', 'SAWTOOTH', 'TRIANGLE', 'SQUARE', 'NOISE'];
const NOISE = 4;
const EFFECTS = ['NONE', 'VIBRATO', 'TREMOLO', 'WARBLE'];
const SHAPES: Readonly<Record<number, string>> = { 1: 'LINEAR', 2: 'CURVE', 18: 'LOG' };

/** What a sound effect is made of, with the largest number for each. */
const PARTS = { freq_start: 9999, freq_end: 9999, duration: 9999, vol_start: 255, vol_end: 255, waveform: 9, fx: 9, shape: 99 } as const;
type Part = keyof typeof PARTS;
const NAMES = Object.keys(PARTS) as Part[];

class SoundEffect extends Instance {
  readonly v: Record<Part, number>;
  constructor(cls: Class, v: Record<Part, number>) {
    super(cls);
    this.v = v;
  }
}
const checked = (part: Part, v: Value): number => {
  const n = int(v);
  const most = PARTS[part];
  return n >= 0 && n <= most ? n : hinted(VALUE_ERROR, `${part} en çok ${most} olabilir ve sıfırdan küçük olamaz, ${n} verildi.`, `${part} can be ${most} at most and not below zero, but ${n} was given.`, `maximum value is ${most}`);
};
const EFFECT = kind(
  'SoundEffect(freq_start=500, freq_end=2500, duration=500, vol_start=255, vol_end=0, waveform=3, fx=0, shape=18)',
  (_: Runner, cls: Class, ...values: Value[]) => new SoundEffect(cls, Object.fromEntries(NAMES.map((name, i) => [name, checked(name, values[i])])) as Record<Part, number>),
  {
    ...Object.fromEntries(NAMES.map((name) => [name, field((_, e: SoundEffect) => e.v[name], (_, e: SoundEffect, v) => void (e.v[name] = checked(name, v)))])),
    ...Object.fromEntries(WAVES.map((name, i) => [`WAVEFORM_${name}`, i])),
    ...Object.fromEntries(EFFECTS.map((name, i) => [`FX_${name}`, i])),
    ...Object.fromEntries(Object.entries(SHAPES).map(([n, name]) => [`SHAPE_${name}`, Number(n)])),
    'copy()': (_: Runner, e: SoundEffect) => new SoundEffect(e.cls, { ...e.v }),
    '__repr__()': (_: Runner, e: SoundEffect) => `SoundEffect(${NAMES.map((name) => e.v[name]).join(', ')})`,
    '__str__()': (_: Runner, e: SoundEffect) => `SoundEffect(${NAMES.map((name) => `${name}=${told(name, e.v[name])}`).join(', ')})`,
  },
);
const told = (name: Part, v: number): string | number => (name === 'waveform' ? (WAVES[v] ? `WAVEFORM_${WAVES[v]}` : v) : name === 'fx' ? (EFFECTS[v] ? `FX_${EFFECTS[v]}` : v) : name === 'shape' ? (SHAPES[v] ? `SHAPE_${SHAPES[v]}` : v) : v);

/** So many times an effect such as a tremolo goes up and down in one sound. */
const WOBBLES = 12;
/** How far the sound has come from its first tone to its last one. */
const SHAPED: Readonly<Record<number, (share: number) => number>> = { 2: (s) => Math.sin((s * Math.PI) / 2), 18: (s) => Math.log10(1 + 9 * s) };

function toneOf({ v }: SoundEffect): Tone {
  const way = SHAPED[v.shape] ?? ((s: number) => s);
  return {
    us: Math.max(1, v.duration) * 1000,
    moves: true,
    at: (share) => {
      const wobble = Math.sin(2 * Math.PI * WOBBLES * share);
      let hertz = v.freq_start + (v.freq_end - v.freq_start) * way(share);
      let volume = (v.vol_start + (v.vol_end - v.vol_start) * share) / 255;
      if (v.fx === 1) hertz *= 1 + 0.06 * wobble;
      if (v.fx === 2) volume *= 0.7 + 0.3 * wobble;
      if (v.fx === 3 && wobble < 0) hertz *= 1.25;
      // Noise has no tone. It jumps about.
      if (v.waveform === NOISE) hertz = 200 + 4000 * ((Math.sin(share * 9973) + 1) / 2);
      return volume > 0 && hertz > 0 ? { hertz, volume } : undefined;
    },
  };
}

// ---- the sounds of the board

/** From one tone to another in so many milliseconds, and how loud: short calls in the mood that the name says. They are not the recordings of the board. */
type Call = readonly [from: number, to: number, ms: number, volume?: number];
const CALLS: Readonly<Record<string, readonly Call[]>> = {
  GIGGLE: [[700, 1100, 110], [800, 1250, 110], [900, 1400, 110], [1000, 1500, 110], [900, 1300, 120], [800, 1100, 140], [700, 900, 200]],
  HAPPY: [[520, 660, 180], [660, 790, 180], [790, 1050, 220], [1050, 1320, 320], [1320, 1320, 300, 0.6]],
  HELLO: [[440, 440, 160], [440, 880, 200], [880, 880, 160, 0.8], [880, 700, 180, 0.6]],
  MYSTERIOUS: [[300, 420, 700, 0.6], [420, 280, 800, 0.7], [280, 460, 900, 0.6], [460, 250, 1000, 0.5]],
  SAD: [[500, 440, 420], [440, 380, 420, 0.8], [380, 300, 600, 0.7], [300, 220, 700, 0.5]],
  SLIDE: [[250, 1600, 600], [1600, 300, 700, 0.8]],
  SOARING: [[300, 700, 900, 0.5], [700, 1300, 1200, 0.8], [1300, 1800, 1300, 0.6]],
  SPRING: [[300, 900, 130], [350, 1000, 130], [400, 1150, 130], [500, 1400, 160], [1400, 900, 250, 0.6]],
  TWINKLE: [[1500, 1500, 90], [2000, 2000, 90], [1700, 1700, 90], [2400, 2400, 90], [2000, 2000, 90], [2800, 2800, 200, 0.7]],
  YAWN: [[400, 750, 900, 0.6], [750, 200, 1400, 0.8]],
};
class BoardSound extends Instance {
  readonly name: string;
  constructor(cls: Class, name: string) {
    super(cls);
    this.name = name;
  }
}
export const SOUND = kind('Sound', undefined, { '__repr__()': (_: Runner, s: BoardSound) => `Sound('${s.name.toLowerCase()}')` });
for (const name of Object.keys(CALLS)) SOUND.attrs.set(name, new BoardSound(SOUND, name));
const callTone = ([from, to, ms, volume = 1]: Call): Tone => ({ us: ms * 1000, moves: from !== to, at: (share) => ({ hertz: from + (to - from) * share, volume }) });

// ---- waves made of numbers

/** Numbers in one frame, and how many of them are played in a second. */
const LENGTH = 32;
const RATE = 7812.5;
const MIDDLE = 128;
class AudioFrame extends Instance {
  readonly bytes = new Uint8Array(LENGTH).fill(MIDDLE);
}
const spot = (i: Value): number => {
  const at = int(i);
  // Not counted from the end, as a list does it.
  return at >= 0 && at < LENGTH ? at : hinted(VALUE_ERROR, `Bir AudioFrame içinde ${LENGTH} sayı var, numaraları 0 ile ${LENGTH - 1} arasındadır. ${at} yok.`, `An AudioFrame holds ${LENGTH} numbers, from 0 to ${LENGTH - 1}. There is no number ${at}.`, 'index out of bounds');
};
const mixed = (f: AudioFrame, v: Value, sign: number, into: AudioFrame): AudioFrame => {
  const other = bare(v);
  if (!(other instanceof AudioFrame)) return raise(TYPE_ERROR, 'not an AudioFrame');
  f.bytes.forEach((b, i) => (into.bytes[i] = Math.max(0, Math.min(255, b + sign * (other.bytes[i]! - MIDDLE)))));
  return into;
};
const scaled = (f: AudioFrame, by: number, into: AudioFrame): AudioFrame => {
  f.bytes.forEach((b, i) => (into.bytes[i] = Math.max(0, Math.min(255, Math.floor((b - MIDDLE) * by) + MIDDLE))));
  return into;
};
const FRAME: Class = kind('AudioFrame', (_: Runner, cls: Class) => new AudioFrame(cls), {
  '__len__()': () => LENGTH,
  '__getitem__(i)': (_: Runner, f: AudioFrame, i: Value) => (i instanceof Slice ? raise(TYPE_ERROR, 'slices are not supported') : f.bytes[spot(i)]!),
  '__setitem__(i, value)': (_: Runner, f: AudioFrame, i: Value, v: Value) => {
    const n = int(v);
    const at = spot(i);
    if (n < 0 || n > 255) hinted(VALUE_ERROR, `Bir AudioFrame içindeki sayılar 0 ile 255 arasındadır, ${n} verildi. 128 sessizliktir.`, `The numbers in an AudioFrame go from 0 to 255, but ${n} was given. 128 is silence.`, 'value out of range');
    f.bytes[at] = n;
  },
  'copyfrom(other, /)': (_: Runner, f: AudioFrame, v: Value) => f.bytes.set(data(bare(v) instanceof AudioFrame ? new Bytes((bare(v) as AudioFrame).bytes) : v).subarray(0, LENGTH)),
  '__add__(other)': (_: Runner, f: AudioFrame, v: Value) => mixed(f, v, 1, new AudioFrame(FRAME)),
  '__sub__(other)': (_: Runner, f: AudioFrame, v: Value) => mixed(f, v, -1, new AudioFrame(FRAME)),
  '__iadd__(other)': (_: Runner, f: AudioFrame, v: Value) => mixed(f, v, 1, f),
  '__isub__(other)': (_: Runner, f: AudioFrame, v: Value) => mixed(f, v, -1, f),
  '__mul__(by)': (_: Runner, f: AudioFrame, v: Value) => scaled(f, float(v), new AudioFrame(FRAME)),
  '__imul__(by)': (_: Runner, f: AudioFrame, v: Value) => scaled(f, float(v), f),
});

/** The tone of a wave: how often it comes up through its middle in a second. */
function heard(wave: Uint8Array): { hertz: number; volume: number } | undefined {
  const [low, high] = [Math.min(...wave), Math.max(...wave)];
  if (high - low < 4) return undefined;
  const middle = (low + high) / 2;
  const ups: number[] = [];
  for (let i = 1; i < wave.length; i++) if (wave[i - 1]! < middle && wave[i]! >= middle) ups.push(i - 1 + (middle - wave[i - 1]!) / (wave[i]! - wave[i - 1]!));
  const volume = (high - low) / 255;
  // One turn may be longer than a frame.
  return { hertz: ups.length > 1 ? ((ups.length - 1) * RATE) / (ups.at(-1)! - ups[0]!) : ups.length ? RATE / wave.length : RATE / (2 * wave.length), volume };
}
function frames(m: Runner, source: Value): Source {
  const it = m.soon(m.iterate(source));
  let past: Uint8Array | undefined;
  const fetch = func('next()', function* (): Steps {
    return yield new Resume(it);
  });
  return () => {
    const v = bare(m.now(fetch));
    if (v === DONE) return undefined;
    if (!(v instanceof AudioFrame)) return hinted(TYPE_ERROR, 'audio.play hazır bir ses (Sound.HAPPY), bir SoundEffect ya da AudioFrame listesi çalar. Notalar için music.play yaz.', 'audio.play plays a sound of the board (Sound.HAPPY), a SoundEffect or a list of AudioFrames. Write music.play for notes.', 'not an AudioFrame');
    const wave = new Uint8Array([...(past ?? []), ...v.bytes]);
    past = v.bytes.slice();
    const tone = heard(wave);
    return { us: (LENGTH / RATE) * 1e6, at: () => tone };
  };
}

function sourceOf(m: Runner, v: Value): Source {
  const o = bare(v);
  const items = o instanceof SoundEffect ? [o] : m.items(o);
  const list = o instanceof BoardSound ? CALLS[o.name]!.map(callTone) : items?.length && bare(items[0]) instanceof SoundEffect ? items.map((e) => (bare(e) instanceof SoundEffect ? toneOf(bare(e) as SoundEffect) : raise(TYPE_ERROR, 'not a SoundEffect'))) : undefined;
  if (!list) return frames(m, v);
  let i = 0;
  return () => list[i++];
}

export const AUDIO: Table = {
  *'play(source, wait=True, pin=..., return_pin=None)'(m: Runner, source: Value, waits: Value, pin: Value, back: Value): Steps {
    if (back !== null) m.world.note('microbit return pin', 'return_pin yalnız eski micro:bit V1 içindir. V2 onu dikkate almaz, hoparlörün öteki ucunu GND\'ye bağla.', 'return_pin is only for the older micro:bit V1. V2 takes no notice of it, so wire the other end of the speaker to GND.');
    start(m, 'audio', sourceOf(m, source), pin);
    return yield* finished(m, 'audio', m.truth(waits));
  },
  'stop()': (m: Runner) => stop(m, 'audio'),
  'is_playing()': (m: Runner) => plays(m, 'audio'),
  SoundEffect: EFFECT,
  AudioFrame: FRAME,
};
