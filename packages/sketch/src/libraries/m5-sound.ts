import { background, forget, pulse, takes } from '../core.ts';
import { BitMicrophone } from '../devices/motion-mpu6886.ts';
import type { Functions, LibClass } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { isNum, type Type } from '../types.ts';
import type { Inside } from './m5-boards.ts';

/** What one of the eight voices plays. */
interface Tune {
  hertz: number;
  /** Moments in microseconds. */
  from: number;
  until: number;
}
/** The sound that runs, and the one that waits behind it. */
type Voice = Tune[];
const ALL = -1;
const FOR_EVER = 4294967295;

/** Settings that a program reads with `config()`, changes and gives back: type, name and what stands there at the start. */
type Settings = readonly (readonly [type: string, name: string, start: number])[];
const SPEAKER_SETTINGS: Settings = [
  ['int', 'pin_data_out', -1], ['int', 'pin_bck', -1], ['int', 'pin_mck', -1], ['int', 'pin_ws', -1], ['uint32_t', 'sample_rate', 48_000], ['bool', 'stereo', 0], ['bool', 'buzzer', 0], ['bool', 'use_dac', 0], ['uint8_t', 'dac_zero_level', 0], ['uint8_t', 'magnification', 16],
  ['size_t', 'dma_buf_len', 256], ['size_t', 'dma_buf_count', 8], ['uint8_t', 'task_priority', 2], ['uint8_t', 'task_pinned_core', 255], ['int', 'i2s_port', 0],
];
const MIC_SETTINGS: Settings = [
  ['int', 'pin_data_in', -1], ['int', 'pin_bck', -1], ['int', 'pin_mck', -1], ['int', 'pin_ws', -1], ['uint32_t', 'sample_rate', 16_000], ['int', 'input_channel', 0], ['uint8_t', 'left_channel', 0], ['uint8_t', 'stereo', 0], ['uint8_t', 'over_sampling', 2], ['uint8_t', 'magnification', 16], ['uint8_t', 'noise_filter_level', 0], ['bool', 'use_adc', 0],
  ['size_t', 'dma_buf_len', 128], ['size_t', 'dma_buf_count', 8], ['uint8_t', 'task_priority', 2], ['uint8_t', 'task_pinned_core', 255], ['int', 'i2s_port', 0],
];
const started = (list: Settings, own: Record<string, number>): number[] => list.map(([, name, start]) => own[name] ?? start);
const part = (list: Settings, values: readonly number[], name: string): number => values[list.findIndex((s) => s[1] === name)]!;
const struct = (name: string, list: Settings): string => `struct ${name} { ${list.map(([type, field, v]) => `${type} ${field} = ${v};`).join(' ')} };`;
export const SOUND_CODE = `${struct('speaker_config_t', SPEAKER_SETTINGS)}\n${struct('mic_config_t', MIC_SETTINGS)}`;

/** M5.Speaker. The library mixes sounds on its own while the program goes on. Here the newest tone is the one that is heard. */
export class Speaker {
  private running = false;
  private place: number | undefined;
  /** What the pin does at the moment. */
  private shown = '';
  private readonly voices: Voice[] = Array.from({ length: 8 }, () => []);
  volume = 64;
  readonly each = new Uint8Array(8).fill(255);
  settings = started(SPEAKER_SETTINGS, {});

  setup(inside: Inside | undefined): void {
    const pin = inside?.sound;
    // Pin 25 of the first ESP32 gives a voltage for the speaker of the Core Basic. The others have a buzzer.
    if (pin !== undefined) this.settings = started(SPEAKER_SETTINGS, pin === 25 ? { pin_data_out: pin, use_dac: 1, magnification: 8, sample_rate: 96_000 } : { pin_data_out: pin, buzzer: 1, magnification: 48 });
  }
  private set(name: string): number {
    return part(SPEAKER_SETTINGS, this.settings, name);
  }

  get enabled(): boolean {
    return this.set('pin_data_out') >= 0;
  }
  /** The pin that makes the sound, and how loud it is there. */
  private get sound(): readonly [pin: number, gain: number] | undefined {
    const [pin, much] = [this.set('pin_data_out'), this.set('magnification')];
    return pin < 0 ? undefined : this.set('buzzer') ? [pin, much / 16] : this.set('use_dac') ? [pin, much / 8] : undefined;
  }

  begin(m: Machine): number {
    takes(m, 500);
    if (!this.enabled) {
      m.world.note('m5 speaker', 'Bu kartta hoparlör yok, bu yüzden M5.Speaker ses çıkarmaz.', 'This board has no speaker, so M5.Speaker makes no sound.');
      return 0;
    }
    if (!this.sound) m.world.note('m5 speaker i2s', 'M5.Speaker burada I2S ile bağlı bir hoparlörden ses çıkarmaz. Böyle bir hoparlör için ESP_I2S.h kütüphanesini kullan. Buzzer için cfg.buzzer = true; yaz.', 'M5.Speaker makes no sound here on a speaker that is connected with I2S. For such a speaker use the library ESP_I2S.h. For a buzzer write cfg.buzzer = true;');
    this.running = true;
    return 1;
  }
  end(m: Machine): void {
    this.stop(m, ALL);
    this.running = false;
  }
  get on(): boolean {
    return this.running;
  }

  /** Starts a sound, or lets it wait behind the one that runs in the same voice. */
  play(m: Machine, hertz: number, ms: number, voice: number, cut: boolean): number {
    takes(m, 20);
    if ((!this.running && !this.begin(m)) || !(hertz > 0)) return 0;
    this.look(m);
    let n = voice;
    if (n < 0) n = this.voices.findLastIndex((v) => !v[0]);
    if (n < 0) n = 0;
    const slot = this.voices[n & 7]!;
    if (cut) slot.length = 0;
    // The program waits while both places are taken.
    if (slot.length > 1) m.time = Math.max(m.time, Math.min(slot.shift()!.until, m.time + 1e7));
    const from = Math.max(m.time, Math.min(slot[0]?.until ?? 0, FOR_EVER * 1000));
    slot.push({ hertz, from, until: ms >= FOR_EVER ? Infinity : from + ms * 1000 });
    this.place ??= background(m, () => this.look(m));
    this.look(m);
    return 1;
  }

  stop(m: Machine, voice: number): void {
    takes(m, 10);
    for (const [i, v] of this.voices.entries()) if (voice < 0 || i === voice) v.length = 0;
    this.look(m);
  }

  /** How many sounds run or wait in a voice, or in how many voices something runs. */
  count(m: Machine, voice: number): number {
    takes(m, 1);
    this.look(m);
    return voice < 0 ? this.voices.filter((v) => v[0]).length : (this.voices[voice]?.filter(Boolean).length ?? 0);
  }

  /** Moves on to the sound that comes next, and gives the pin what it has to do. */
  look(m: Machine): void {
    const { sound } = this;
    if (!sound) return;
    for (const v of this.voices) while (v[0] && v[0].until <= m.time) v.shift();
    const loud = this.voices.reduce<{ tune: Tune; voice: number } | undefined>((best, [tune], voice) => (tune && (!best || tune.from >= best.tune.from) ? { tune, voice } : best), undefined);
    const [pin, gain] = sound;
    // A sound becomes louder with the square of both numbers (Speaker_Class.inl).
    const strength = loud ? Math.min(1, gain * (this.volume / 255) ** 2 * (this.each[loud.voice]! / 255) ** 2) : 0;
    const now = loud && strength ? `${loud.tune.hertz} ${strength}` : '';
    if (now !== this.shown) pulse(m, pin, Math.asin(strength) / Math.PI, loud?.tune.hertz);
    this.shown = now;
    if (loud) return;
    forget(m, this.place);
    this.place = undefined;
  }

  /** A recorded sound: its height is counted from how often the wave goes up through the middle. */
  recorded(m: Machine, wave: readonly number[], rate: number, repeat: number, voice: number, cut: boolean): number {
    if (!wave.length || rate <= 0) return 0;
    const middle = (Math.max(...wave) + Math.min(...wave)) / 2;
    let rises = 0;
    for (let i = 1; i < wave.length; i++) if (wave[i - 1]! <= middle && wave[i]! > middle) rises++;
    m.world.note('m5 recorded', 'Kayıtlı bir ses burada tek bir ton olarak duyulur. Süresi doğrudur, sesin rengi gerçek karttaki gibi değildir.', 'A recorded sound is heard as one single tone here. Its length is right, but it does not sound as on the real board.');
    const seconds = wave.length / rate;
    return this.play(m, Math.max(1, rises) / seconds, repeat >= FOR_EVER ? FOR_EVER : seconds * 1000 * Math.max(1, repeat), voice, cut);
  }
}

/** Numbers of a list in the program, whatever type they have. At most ten seconds of a sound are looked at. */
const numbers = (r: unknown, count: number): number[] => (r instanceof Ref ? Array.from({ length: Math.max(0, Math.min(count, r.at.length - r.i, 441_000)) }, (_, i) => Number(r.at[r.i + i] ?? 0)) : []);

const playRaw = (m: Machine, s: Speaker, data: Ref, type: Type, count: number, rate: number, stereo: number, repeat: number, voice: number, cut: number): number => {
  if (type.k !== 'ptr' || !isNum(type.to)) return 0;
  const wave = numbers(data, count);
  return s.recorded(m, stereo ? wave.filter((_, i) => !(i & 1)) : wave, rate, repeat, voice, !!cut);
};

/** A WAV file in the memory: "RIFF", then parts with a name and a length each. */
function playWav(m: Machine, s: Speaker, data: Ref, length: number, repeat: number, voice: number, cut: number): number {
  const bytes = numbers(data, length);
  const word = (i: number, n: number): number => Array.from({ length: n }, (_, k) => (bytes[i + k] ?? 0) * 256 ** k).reduce((a, b) => a + b, 0);
  const name = (i: number): string => String.fromCharCode(...bytes.slice(i, i + 4));
  if (name(0) !== 'RIFF' || name(8) !== 'WAVE') return 0;
  let format: { channels: number; rate: number; size: number } | undefined;
  for (let i = 12; i + 8 <= bytes.length; i += 8 + word(i + 4, 4) + (word(i + 4, 4) & 1)) {
    if (name(i) === 'fmt ') format = { channels: word(i + 10, 2), rate: word(i + 12, 4), size: word(i + 22, 2) / 8 };
    if (name(i) !== 'data' || !format?.channels || !format.size) continue;
    const step = format.channels * format.size;
    const count = Math.floor(Math.min(word(i + 4, 4), bytes.length - i - 8) / step);
    const wave = Array.from({ length: count }, (_, k) => (format!.size === 1 ? bytes[i + 8 + k * step]! : (word(i + 8 + k * step, 2) << 16) >> 16));
    return s.recorded(m, wave, format.rate, repeat, voice, !!cut);
  }
  return 0;
}

const speakerMethods: Functions = {
  'speaker_config_t config()': (_m: Machine, s: Speaker) => [...s.settings],
  'void config(speaker_config_t settings)': (_m: Machine, s: Speaker, settings: number[]) => void (s.settings = [...settings]),
  'bool begin()': (m: Machine, s: Speaker) => s.begin(m),
  'void end()': (m: Machine, s: Speaker) => s.end(m),
  'bool isRunning()': (_m: Machine, s: Speaker) => Number(s.on),
  'bool isEnabled()': (_m: Machine, s: Speaker) => Number(s.enabled),
  'bool tone(float hertz, uint32_t ms = 4294967295, int channel = -1, bool stop_current = true)': (m: Machine, s: Speaker, hertz: number, ms: number, voice: number, cut: number) => s.play(m, hertz, ms, voice, !!cut),
  'bool isPlaying()': (m: Machine, s: Speaker) => Number(s.count(m, ALL) > 0),
  'size_t isPlaying(uint8_t channel)': (m: Machine, s: Speaker, voice: number) => s.count(m, voice),
  'size_t getPlayingChannels()': (m: Machine, s: Speaker) => s.count(m, ALL),
  'void stop()': (m: Machine, s: Speaker) => s.stop(m, ALL),
  'void stop(uint8_t channel)': (m: Machine, s: Speaker, voice: number) => s.stop(m, voice),
  'void setVolume(uint8_t volume)': (m: Machine, s: Speaker, v: number) => ((s.volume = v), s.look(m)),
  'uint8_t getVolume()': (_m: Machine, s: Speaker) => s.volume,
  'void setAllChannelVolume(uint8_t volume)': (m: Machine, s: Speaker, v: number) => (s.each.fill(v), s.look(m)),
  'void setChannelVolume(uint8_t channel, uint8_t volume)': (m: Machine, s: Speaker, voice: number, v: number) => ((s.each[voice] = v), s.look(m)),
  'uint8_t getChannelVolume(uint8_t channel)': (_m: Machine, s: Speaker, voice: number) => s.each[voice] ?? 0,
  ...Object.fromEntries(['playRaw', 'playRAW'].map((name) => [`bool ${name}(any data, size_t count, uint32_t rate = 44100, bool stereo = false, uint32_t repeat = 1, int channel = -1, bool stop_current = false)`, playRaw])),
  'bool playWav(const uint8_t* data, size_t length = 4294967295, uint32_t repeat = 1, int channel = -1, bool stop_current = false)': playWav,
};
export const SPEAKER: LibClass = { make: { '()': () => new Speaker() }, methods: speakerMethods };
/** M5.Buzzer: the buzzer alone, as far as a board has one. */
export const BUZZER: LibClass = {
  make: { '()': () => new Speaker() },
  methods: Object.fromEntries(Object.entries(speakerMethods).filter(([text]) => /(begin|end|isEnabled|isPlaying|stop|setVolume|getVolume)\(\)|setVolume|tone/.test(text))),
};

/** M5.Mic. What is heard is how loud it is around the board, as a hiss of that strength. */
export class Mic {
  private inside: Inside | undefined;
  private running = false;
  settings = started(MIC_SETTINGS, {});
  /** Moments at which the lists are full. */
  private readonly due: number[] = [];

  setup(inside: Inside | undefined): void {
    this.inside = inside;
    if (inside?.ear) this.settings = started(MIC_SETTINGS, inside.ear === 'base' ? { pin_data_in: 34, use_adc: 1, over_sampling: 4 } : { pin_data_in: 34, pin_ws: 0 });
  }
  private set(name: string): number {
    return part(MIC_SETTINGS, this.settings, name);
  }
  set rate(hertz: number) {
    this.settings[MIC_SETTINGS.findIndex((s) => s[1] === 'sample_rate')] = hertz;
  }
  get enabled(): boolean {
    return this.set('pin_data_in') >= 0;
  }
  get on(): boolean {
    return this.running;
  }
  begin(m: Machine): number {
    takes(m, 500);
    if (!this.enabled) m.world.note('m5 mic', 'Bu kartta mikrofon yok, bu yüzden M5.Mic bir şey duymaz.', 'This board has no microphone, so M5.Mic hears nothing.');
    else if (!this.inside?.ear) m.world.note('m5 mic i2s', 'M5.Mic burada karta kabloyla bağlanan bir mikrofonu duymaz. Böyle bir mikrofon için ESP_I2S.h kütüphanesini kullan.', 'M5.Mic does not hear a microphone here that is connected to the board with wires. For such a microphone use the library ESP_I2S.h.');
    else if (this.inside.ear === 'base') m.world.note('m5 mic', 'Bu kartın içinde mikrofon yok: o, M5GO kutusunun alt parçasındadır. M5.Mic burada sessizlik duyar.', 'There is no microphone inside of this board: it is in the bottom part of the M5GO. M5.Mic hears silence here.');
    this.running = this.enabled;
    return Number(this.enabled);
  }
  end(): void {
    this.running = false;
    this.due.length = 0;
  }

  /** Lists that are still being filled, two at most. */
  busy(m: Machine): number {
    while (this.due.length && this.due[0]! <= m.time) this.due.shift();
    return this.due.length;
  }

  record(m: Machine, r: Ref, type: Type, count: number, rate: number): number {
    if (!this.running && !this.begin(m)) return 0;
    // The program waits while two lists are open.
    if (this.busy(m) > 1) m.time = this.due.shift()!;
    if (rate) this.rate = rate;
    const from = this.due.at(-1) ?? m.time;
    this.due.push(from + (count * 1e6) / (this.set('sample_rate') || 16_000));
    takes(m, 20);
    const ear = this.ear(m);
    const wide = type.k === 'ptr' && isNum(type.to) && type.to.size === 1 ? 1 : 256;
    const most = ((ear?.loudness ?? 0) * 100 + 0.5) * (this.set('magnification') / 16);
    for (let i = 0; i < count && r.i + i < r.at.length; i++) {
      const v = Math.max(-127, Math.min(127, (m.world.chance() * 2 - 1) * most));
      r.at[r.i + i] = wide === 1 ? Math.round(128 + v) : Math.round(v * wide);
    }
    return 1;
  }
  private ear(m: Machine): BitMicrophone | undefined {
    for (const n of m.world.chip.pins.keys()) for (const { device } of m.world.bus.at(n)) if (device instanceof BitMicrophone) return device;
    return undefined;
  }
}

const stereo = (m: Machine, mic: Mic, r: Ref, t: Type, count: number, rate: number): number => mic.record(m, r, t, count, rate);
export const MIC: LibClass = {
  make: { '()': () => new Mic() },
  methods: {
    'mic_config_t config()': (_m: Machine, mic: Mic) => [...mic.settings],
    'void config(mic_config_t settings)': (_m: Machine, mic: Mic, settings: number[]) => void (mic.settings = [...settings]),
    'bool begin()': (m: Machine, mic: Mic) => mic.begin(m),
    'void end()': (_m: Machine, mic: Mic) => mic.end(),
    'bool isRunning()': (_m: Machine, mic: Mic) => Number(mic.on),
    'bool isEnabled()': (_m: Machine, mic: Mic) => Number(mic.enabled),
    'size_t isRecording()': (m: Machine, mic: Mic) => (takes(m, 1), mic.busy(m)),
    'void setSampleRate(uint32_t rate)': (_m: Machine, mic: Mic, rate: number) => void (mic.rate = rate),
    'bool record(any data, size_t count)': (m: Machine, mic: Mic, r: Ref, t: Type, count: number) => mic.record(m, r, t, count, 0),
    'bool record(any data, size_t count, uint32_t rate, bool stereo = false)': stereo,
  },
};
