import { data, int, type Table } from '../native.ts';
import type { Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { bare, Bytes, hinted, Tuple, TYPE_ERROR, typeOf, VALUE_ERROR, type Value } from '../value.ts';
import { routeSound } from './pins.ts';
import { finished, start, stop, type Source, type Tone } from './sound.ts';

/** The module `music`: melodies of notes such as 'c4:4', which is C in octave 4 for four ticks. */

interface Tempo {
  bpm: number;
  ticks: number;
  /** A note without them has those of the note before it. */
  octave: number;
  duration: number;
}
const FIRST: Tempo = { bpm: 120, ticks: 4, octave: 4, duration: 4 };
const tempo = (m: Runner): Tempo => m.keep('microbit tempo', () => ({ ...FIRST }));

/** Microseconds of one turn of the notes A to G in octave 4, and of the black keys above them. */
const PERIODS: Readonly<Record<string, number>> = { a: 2273, b: 2025, c: 3822, d: 3405, e: 3034, f: 2863, g: 2551, 'a#': 2145, 'c#': 3608, 'd#': 3214, 'f#': 2703, 'g#': 2408 };
/** A note with a flat is the black key above the note before it. */
const BEFORE: Readonly<Record<string, string>> = { a: 'g', b: 'a', c: 'b', d: 'c', e: 'd', f: 'e', g: 'f' };
/** At the end of each note it is silent for a moment, so that two equal ones sound like two. */
const GAP = 10;

const NOTE = /^([a-z])([#b]?)(\d?)(?::(\d{1,2}))?$/i;

/** Turns of a second. Undefined: no key of a piano. */
function hertzOf(letter: string, sign: string, octave: number): number | undefined {
  let name = letter;
  if (sign === 'b') {
    name = BEFORE[letter]!;
    if (name === 'b') octave--;
  }
  // E# and B# are the white keys above them.
  const key = sign ? (name === 'e' ? 'f' : name === 'b' ? 'c' : `${name}#`) : name;
  if (sign && name === 'b') octave++;
  const period = PERIODS[key];
  return period ? 1e6 / (octave >= 4 ? Math.floor(period / 2 ** (octave - 4)) : period * 2 ** (4 - octave)) : undefined;
}

/** One note: its tone and the short silence behind it. Undefined: this is no text, and the melody ends here. */
function note(m: Runner, v: Value): Tone | undefined {
  const t = tempo(m);
  const o = bare(v);
  const text = typeof o === 'string' ? o : o instanceof Bytes ? new TextDecoder().decode(data(o)) : undefined;
  if (text === undefined) {
    // The board writes this line itself, and the program goes on.
    m.print('TypeError: expecting a str for note\n');
    m.world.note('microbit note kind', 'Melodi yarıda kaldı, çünkü listede nota olmayan bir şey var. Her nota tırnak içinde yazılır: ["c4:4", "e", "g"]. Frekans çalmak için music.pitch(440, 500) yaz.', 'The melody has ended early, because something in the list is no note. Each note stands in quotes: ["c4:4", "e", "g"]. Write music.pitch(440, 500) to play a frequency.');
    return undefined;
  }
  const [, letter = '', sign = '', octave = '', length = ''] = NOTE.exec(text) ?? [];
  const name = letter.toLowerCase();
  if (octave) t.octave = Number(octave);
  if (length) t.duration = Number(length);
  const hertz = name in BEFORE ? hertzOf(name, sign, t.octave) : undefined;
  if (!hertz && name !== 'r') {
    m.world.note('microbit note', `"${text}" bir nota değil, yerine sessizlik çalar. Nota harfleri: c do, d re, e mi, f fa, g sol, a la, b si, r sus. Örnek: "g#4:2"`, `"${text}" is no note, so it stays silent there. The letters are c, d, e, f, g, a, b, and r for a rest. Example: "g#4:2"`);
  }
  const tick = Math.floor(Math.floor(60_000 / t.bpm) / t.ticks);
  const on = Math.max(GAP, tick * t.duration - GAP);
  const sounds = on / (on + GAP);
  return { us: (on + GAP) * 1000, at: (share) => (hertz && share < sounds ? { hertz, volume: 1 } : undefined) };
}

/** Plays notes one after the other. */
function melody(m: Runner, v: Value, loop: boolean): Source {
  const o = bare(v);
  const notes = typeof o === 'string' || o instanceof Bytes ? [o] : (m.items(o) ?? hinted(TYPE_ERROR, 'music.play bir nota, bir nota listesi ya da hazır bir melodi çalar: music.play(music.BIRTHDAY)', 'music.play plays a note, a list of notes or a built-in melody: music.play(music.BIRTHDAY)', `object '${typeOf(o).name}' isn't a tuple or list`));
  let i = 0;
  return () => {
    if (i >= notes.length) {
      if (!loop || !notes.length) return undefined;
      i = 0;
    }
    return note(m, notes[i++]);
  };
}

/**
 * The built-in melodies. The opening of the fifth symphony stands in the documents of the board. The others are written
 * down here from works that are free for everybody, or made up in the same spirit, so the board may play some notes differently.
 */
const MELODIES: Readonly<Record<string, string>> = {
  DADADADUM: 'r4:2 g g g eb:8 r:2 f f f d:8',
  ENTERTAINER: 'd4:1 d# e c5:2 e4:1 c5:2 e4:1 c5:7 c5:1 d d# e c d e:2 b4:1 d5:2 c:5',
  PRELUDE: 'c4:1 e g c5 e g4 c5 e c4 e g c5 e g4 c5 e c4 d a d5 f a4 d5 f c4 d a d5 f a4 d5 f b3 d4 g d5 f g4 d5 f b3 d4 g d5 f g4 d5 f c4 e g c5 e g4 c5 e c4 e g c5 e g4 c5 e',
  ODE: 'e4 e f g g f e d c c d e e:6 d:2 d:8 e:4 e f g g f e d c c d e d:6 c:2 c:8',
  NYAN: 'c5:2 e5 g5:1 e5 g5:2 a5:1 g5 e5 c5 d5:2 d5 c5:1 d5 e5 g5 e5:2 c5',
  RINGTONE: 'e5:1 g5 e5 g5 e5 g5 r:6 e5:1 g5 e5 g5 e5 g5 r:6',
  FUNK: 'e2:3 e2:1 g2:2 r a2:1 r a2 a#2 b2:2 d3 r:2 e2:3 e2:1 g2:2 r b2:1 a2 g2 a2 e2:4',
  BLUES: 'c2:2 e2 g2 a2 a#2 a2 g2 e2 c2 e2 g2 a2 a#2 a2 g2 e2 f2 a2 c3 d3 d#3 d3 c3 a2 c2 e2 g2 a2 a#2 a2 g2 e2 g2 b2 d3 f3 f2 a2 c3 d#3 c2 e2 g2 e2 c2:8',
  BIRTHDAY: 'c4:3 c:1 d:4 c f e:8 c:3 c:1 d:4 c g f:8 c:3 c:1 c5:4 a4 f e d:8 a#4:3 a#:1 a:4 f g f:8',
  WEDDING: 'c4:4 f:3 f:1 f:8 c:4 g:3 e:1 f:8 c:4 f:3 a:1 c5:4 a4:3 f:1 f:4 e:3 f:1 g:8',
  FUNERAL: 'c3:4 c:3 c:1 c:4 d#:3 d:1 d:3 c:1 c:3 b2:1 c3:8',
  PUNCHLINE: 'c4:2 g3:1 g3:1 g#3:2 g3:2 r:2 b3:2 c4:4',
  PYTHON: 'd5:2 b4:1 b4:2 b4:1 a#4:2 b4:1 g5:3 d5:2 d5:1 b4:2 c5:1 c5:2 c5:1 c5:2 d5:1 e5:6',
  BADDY: 'c3:2 r:1 c:1 f#:6 r:2 f:2 d#:2 c:2 b2:2 c3:8',
  CHASE: 'e4:1 f e d# e:2 a r c5:1 b4 a g# a:2 e5 r d5:1 c5 b4 a g# a b c5 b4:2 g# a:6',
  BA_DING: 'g5:1 c6:3',
  WAWAWAWAA: 'd4:3 r:1 c#4:3 r:1 c4:3 r:1 b3:8',
  JUMP_UP: 'c5:1 d e g c6:2',
  JUMP_DOWN: 'c6:1 g5 e d c:2',
  POWER_UP: 'c5:1 e g c6:2 g5:1 c6:4',
  POWER_DOWN: 'c6:1 g5 d# c:2 b4:1 c5:4',
};

const BUILT_IN: Table = Object.fromEntries(Object.entries(MELODIES).map(([name, notes]) => [name, new Tuple(notes.split(' '))]));

const LOW = 20;
const freq = (v: Value): number => {
  const hertz = int(v);
  return hertz >= 0 ? hertz : hinted(VALUE_ERROR, 'Frekans sıfırdan küçük olamaz. Duyulan sesler 20 ile 20000 arasındadır.', 'The frequency cannot be below zero. We hear sounds from 20 to 20000.', 'invalid pitch');
};

export const MUSIC: Table = {
  ...BUILT_IN,
  *'play(music, pin=..., wait=True, loop=False)'(m: Runner, v: Value, pin: Value, waits: Value, loop: Value): Steps {
    Object.assign(tempo(m), { octave: FIRST.octave, duration: FIRST.duration });
    if (v === BUILT_IN['NYAN']) m.world.note('microbit nyan', 'Gerçek kart NYAN için başka bir ezgi çalar. O ezginin sahibi bilinmediği için burada onun yerine kısa bir ezgi var.', 'The real board plays another tune for NYAN. Nobody knows who owns that one, so a short tune stands here in its place.');
    start(m, 'music', melody(m, v, m.truth(loop)), pin);
    return yield* finished(m, 'music', m.truth(waits));
  },
  *'pitch(frequency, duration=-1, pin=..., wait=True)'(m: Runner, v: Value, ms: Value, pin: Value, waits: Value): Steps {
    const hertz = freq(v);
    const long = int(ms);
    if (hertz && hertz < LOW) m.world.note('microbit low', `${hertz} Hz bir ses olarak duyulmaz, yalnız tıkırtı gibi gelir. Duyulan sesler 20 Hz ile başlar.`, `Nobody hears ${hertz} Hz as a tone, only as clicks. Tones begin at 20 Hz.`);
    let given = false;
    start(
      m,
      'music',
      () => {
        if (given) return undefined;
        given = true;
        return { us: long < 0 ? Infinity : Math.max(1, long) * 1000, at: () => (hertz ? { hertz, volume: 1 } : undefined) };
      },
      pin,
    );
    return yield* finished(m, 'music', long >= 0 && m.truth(waits));
  },
  'stop(pin=..., /)': (m: Runner, pin: Value) => {
    stop(m, 'music');
    routeSound(m, pin, 'music');
  },
  'reset()': (m: Runner) => void Object.assign(tempo(m), FIRST),
  'set_tempo(*, ticks=0, bpm=0)': (m: Runner, ticks: Value, bpm: Value) => {
    const t = tempo(m);
    const [a, b] = [int(ticks), int(bpm)];
    if (a < 0 || b < 0 || b > 60_000) hinted(VALUE_ERROR, 'Tempo için pozitif sayılar yaz, örneğin music.set_tempo(bpm=180).', 'Write positive numbers for the tempo, for example music.set_tempo(bpm=180).', 'invalid tempo');
    if (a) t.ticks = a;
    if (b) t.bpm = b;
  },
  'get_tempo()': (m: Runner) => new Tuple([tempo(m).bpm, tempo(m).ticks]),
};
