import type { Sound } from '@coff/project';

/** A square wave is far louder to the ear than its size suggests. */
const LOUDEST = 0.14;
/** Seconds in which a tone fades in and out, so that it does not crackle. */
const SOFT = 0.004;

interface Voice {
  tone: OscillatorNode;
  gain: GainNode;
}

/** Loudness grows slower than the way the cone of a speaker moves. */
export const gainOf = ({ hertz = 0, volume }: Sound): number => (hertz > 0 && hertz < 16_000 ? LOUDEST * Math.min(1, volume) ** 0.6 : 0);

/** Plays what the buzzers and speakers of a circuit do, on the speakers of this computer. */
export class Loudspeaker {
  private context: AudioContext | undefined;
  private out: AudioNode | undefined;
  private readonly voices = new Map<string, Voice>();

  /** Makes everything sound as in this list. Parts that are not in it fall silent. */
  play(sounds: ReadonlyMap<string, Sound>): void {
    if (!sounds.size && !this.voices.size) return;
    const [context] = this.open();
    // Nothing may be played before the first click on the page.
    if (context.state === 'suspended') void context.resume();
    const now = context.currentTime;
    for (const [uid, sound] of sounds) {
      if (sound.hertz === undefined) this.click(sound.volume);
      else {
        const { tone, gain } = this.voice(uid);
        tone.frequency.setValueAtTime(Math.min(20_000, sound.hertz), now);
        gain.gain.setTargetAtTime(gainOf(sound), now, SOFT);
      }
    }
    for (const [uid, { tone, gain }] of this.voices) {
      if (sounds.get(uid)?.hertz !== undefined) continue;
      gain.gain.setTargetAtTime(0, now, SOFT);
      tone.stop(now + SOFT * 8);
      this.voices.delete(uid);
    }
  }

  silence(): void {
    this.play(new Map());
  }

  close(): void {
    this.voices.clear();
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
