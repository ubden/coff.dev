import type { Sound } from '@coff/project';
import type { Tape } from '@coff/sketch';

/** A square wave is far louder to the ear than its size suggests. */
const LOUDEST = 0.14;
/** Seconds in which a tone fades in and out, so that it does not crackle. */
const SOFT = 0.004;

/** Times the samples of an amplifier, so that music is about as loud as a tone. */
const MUSIC = 0.35;
/** Seconds of music that lie ready. Less would leave holes whenever the computer is busy for a moment. */
const LEAD = 0.1;

/** What a part sounds like: a tone, a click, or the very samples that a program plays on it. */
export interface Heard extends Sound {
  tapes?: readonly Tape[];
}

interface Voice {
  tone: OscillatorNode;
  gain: GainNode;
}

/** Loudness grows slower than the way the cone of a speaker moves. */
export const gainOf = ({ hertz = 0, volume }: Sound): number => (hertz > 0 && hertz < 16_000 ? LOUDEST * Math.min(1, volume) ** 0.6 : 0);

/** Pieces of sound in the beat of another clock, one behind the other without a seam. */
export class Strip {
  private before = 0;
  /** Where the next sample lies, counted from the first one of the next piece. */
  private place = 0;
  private end = NaN;

  /** Seconds of silence in front of this piece. */
  gap({ at, rate, samples }: Tape): number {
    const gap = at - this.end;
    this.end = at + samples.length / rate;
    return gap > 1.5 / rate ? gap : 0;
  }

  turn({ rate, samples }: Tape, to: number): Float32Array {
    const step = rate / to;
    const out = new Float32Array(Math.max(0, Math.ceil((samples.length - 1 - this.place) / step)));
    for (let i = 0; i < out.length; i++, this.place += step) {
      const n = Math.floor(this.place);
      const a = n < 0 ? this.before : samples[n]!;
      out[i] = a + (samples[n + 1]! - a) * (this.place - n);
    }
    this.place -= samples.length;
    this.before = samples.at(-1) ?? this.before;
    return out;
  }
}

interface Deck {
  strip: Strip;
  gain: GainNode;
  /** When the next piece begins, on the clock of the speakers. */
  next: number;
}

/** Plays what the buzzers and speakers of a circuit do, on the speakers of this computer. */
export class Loudspeaker {
  private context: AudioContext | undefined;
  private out: AudioNode | undefined;
  private readonly voices = new Map<string, Voice>();
  private readonly decks = new Map<string, Deck>();

  /** Makes everything sound as in this list. Parts that are not in it fall silent. */
  play(sounds: ReadonlyMap<string, Heard>): void {
    // An amplifier that has not played yet needs nothing.
    const news = [...sounds].filter(([uid, { tapes }]) => !tapes || tapes.length || this.decks.has(uid));
    if (!news.length && !this.voices.size && !this.decks.size) return;
    const [context] = this.open();
    // Nothing may be played before the first click on the page.
    if (context.state === 'suspended') void context.resume();
    const now = context.currentTime;
    for (const [uid, sound] of news) {
      if (sound.tapes) this.tape(uid, sound.tapes);
      else if (sound.hertz === undefined) this.click(sound.volume);
      else {
        const { tone, gain } = this.voice(uid);
        tone.frequency.setValueAtTime(Math.min(20_000, sound.hertz), now);
        gain.gain.setTargetAtTime(gainOf(sound), now, SOFT);
      }
    }
    for (const [uid, { tone, gain }] of this.voices) {
      const sound = sounds.get(uid);
      if (sound?.hertz !== undefined && !sound.tapes) continue;
      gain.gain.setTargetAtTime(0, now, SOFT);
      tone.stop(now + SOFT * 8);
      this.voices.delete(uid);
    }
    for (const [uid, { gain }] of this.decks) {
      if (sounds.get(uid)?.tapes) continue;
      gain.gain.setTargetAtTime(0, now, SOFT);
      setTimeout(() => gain.disconnect(), 100);
      this.decks.delete(uid);
    }
  }

  silence(): void {
    this.play(new Map());
  }

  close(): void {
    this.voices.clear();
    this.decks.clear();
    void this.context?.close();
    this.context = undefined;
  }

  private open(): [AudioContext, AudioNode] {
    if (!this.context) {
      this.context = new AudioContext({ latencyHint: 'interactive' });
      // A small plate hardly gives off the sharpest overtones of its square wave.
      const dull = this.context.createBiquadFilter();
      dull.type = 'lowpass';
      dull.frequency.value = 7000;
      dull.connect(this.context.destination);
      this.out = dull;
    }
    return [this.context, this.out!];
  }

  /** Puts pieces of sound behind the ones that still play. */
  private tape(uid: string, tapes: readonly Tape[]): void {
    const [context] = this.open();
    // What was played before the first click on the page does not come later.
    if (context.state === 'suspended') return;
    let deck = this.decks.get(uid);
    if (!deck) {
      deck = { strip: new Strip(), gain: context.createGain(), next: 0 };
      deck.gain.gain.value = MUSIC;
      // Music keeps its high tones, other than the plate of a buzzer.
      deck.gain.connect(context.destination);
      this.decks.set(uid, deck);
    }
    const { strip, gain } = deck;
    let ready: Float32Array[] = [];
    const flush = (): void => {
      const length = ready.reduce((sum, r) => sum + r.length, 0);
      if (!length) return;
      const buffer = context.createBuffer(1, length, context.sampleRate);
      let at = 0;
      for (const r of ready) {
        buffer.getChannelData(0).set(r, at);
        at += r.length;
      }
      ready = [];
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      const now = context.currentTime;
      if (deck.next < now || deck.next > now + 1) deck.next = now + LEAD;
      source.start(deck.next);
      deck.next += length / context.sampleRate;
    };
    for (const tape of tapes) {
      const gap = strip.gap(tape);
      if (gap) {
        flush();
        deck.next += gap;
      }
      ready.push(strip.turn(tape, context.sampleRate));
    }
    flush();
  }

  private voice(uid: string): Voice {
    let voice = this.voices.get(uid);
    if (!voice) {
      const [context, out] = this.open();
      voice = { tone: context.createOscillator(), gain: context.createGain() };
      voice.tone.type = 'square';
      voice.gain.gain.value = 0;
      voice.tone.connect(voice.gain).connect(out);
      voice.tone.start();
      this.voices.set(uid, voice);
    }
    return voice;
  }

  /** The plate jumps from one side to the other once. */
  private click(volume: number): void {
    const [context, out] = this.open();
    const length = Math.round(context.sampleRate * 0.004);
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const samples = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) samples[i] = LOUDEST * volume * Math.exp(-i / (length / 5));
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(out);
    source.start();
  }
}
