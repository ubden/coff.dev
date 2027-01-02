import { toBytes } from '../../lex.ts';
import { int, text, type Table } from '../native.ts';
import type { Steps } from '../later.ts';
import type { Runner } from '../runner.ts';
import { hinted, VALUE_ERROR, type Value } from '../value.ts';
import { finished, start, type Tone } from './sound.ts';

/**
 * The module `speech`. Nobody can understand a beep, so the words stand in a note, and the speaker makes a
 * simple tone for each letter, about as long as the board would speak.
 */

/** Signs that the board takes at once: for words, which it has to turn into sounds first, and for sounds. */
const MOST_WORDS = 80;
const MOST = 255;
/** Stops at a text that is too long. A letter that is not English counts as two or three signs. */
function measure(words: string, most: number): void {
  const long = toBytes(words).length;
  if (long > most) hinted(VALUE_ERROR, `Kart bir seferde en çok ${most} harf söyler, burada ${long} harf var. Yazıyı parçalara böl.`, `The board says at most ${most} letters at once, and there are ${long} here. Cut the text into pieces.`, 'text too long');
}
const SPEED = 72;
/** Tones of the voice in hertz at pitch 1: a higher number of the program makes it lower. */
const VOICE = 7760;
/** Milliseconds of a letter at the speed 72. */
const LETTER = 65;
const VOWEL = /[aeiouyıöü]/i;
/** A sign that somebody waits at, and for how long, counted in letters. */
const PAUSES: Readonly<Record<string, number>> = { ' ': 1, '-': 2, ',': 4, '.': 6, '?': 6 };
/** In songs a number stands for the height of the note. */
const SUNG = /#(\d{1,3})/g;

function* speak(m: Runner, words: string, pitch: Value, speed: Value, pin: Value, sings: boolean): Steps {
  const low = Math.max(1, Math.min(255, int(pitch)));
  const long = (LETTER * Math.max(1, Math.min(255, int(speed)))) / SPEED;
  const said = words.replace(SUNG, '').trim();
  m.world.unsay?.('microbit speech');
  m.world.note('microbit speech', `Gerçek kart burada ${sings ? 'şunu söyler, şarkı gibi' : 'şunu söyler'}: "${said}". Simülatör konuşmaz, onun yerine basit sesler çıkarır.`, `Here the real board ${sings ? 'sings' : 'says'}: "${said}". The simulator does not speak. It makes simple tones instead.`);
  let height = low;
  const tones: Tone[] = [];
  for (const [part, number] of words.matchAll(/#(\d{1,3})|./gs)) {
    if (number) height = Math.max(1, Math.min(255, Number(number)));
    else if (part in PAUSES) tones.push({ us: PAUSES[part]! * long * 1000, at: () => undefined });
    else {
      const hertz = (VOICE / height) * (VOWEL.test(part) ? 1.1 : 0.85);
      tones.push({ us: long * 1000, at: () => ({ hertz, volume: VOWEL.test(part) ? 0.8 : 0.4 }) });
    }
  }
  let i = 0;
  start(m, 'audio', () => tones[i++], pin);
  return yield* finished(m, 'audio', true);
}

const HOW = 'pitch=64, speed=72, mouth=128, throat=128, debug=False, mode=1, volume=4, pin=...';
const spoken = (most: number, sings = false) =>
  function* (m: Runner, words: Value, pitch: Value, speed: Value, _mouth: Value, _throat: Value, _debug: Value, _mode: Value, _volume: Value, pin: Value): Steps {
    measure(text(words), most);
    return yield* speak(m, text(words), pitch, speed, pin, sings);
  };

export const SPEECH: Table = {
  'translate(words, /)': (m: Runner, words: Value) => {
    measure(text(words), MOST_WORDS);
    m.world.note('microbit translate', 'speech.translate burada kelimeleri ses işaretlerine çevirmez, aynı yazıyı geri verir. speech.say(...) ve speech.pronounce(...) bu yazıyla da çalışır.', 'speech.translate does not turn words into signs for sounds here, it gives back the same text. speech.say(...) and speech.pronounce(...) work with it as well.');
    return text(words);
  },
  [`say(words, *, ${HOW})`]: spoken(MOST_WORDS),
  [`pronounce(phonemes, *, ${HOW})`]: spoken(MOST),
  [`sing(phonemes, *, ${HOW})`]: spoken(MOST, true),
};
