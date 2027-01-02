import type { LibraryKind, Row } from './library-list.ts';

/** The modules of the MicroPython that the BBC micro:bit brings. It has no others, and a part is asked over its pins. */
export const SCHOOL_MODULES: Partial<Record<LibraryKind, Row[]>> = {
  light: [['neopixel', 'neopixel', 'Her LED ayrı renk alan ışık şeridi ve halka (WS2812B)', 'Strips and rings where each LED has its own color (WS2812B)']],
  time: [['time', 'time utime', 'Bekleme ve süre ölçme', 'Waiting and measuring time']],
  memory: [
    ['log', 'log', 'Ölçümleri karttaki bir tabloya yazar', 'Writes measurements into a table on the board'],
    ['os', 'os', 'Karttaki dosyalar', 'The files on the board'],
  ],
  pins: [
    ['microbit', 'microbit', 'Kartın üstündeki her şey: ışıklar, düğmeler, pinler, hareket, pusula ve mikrofon', 'Everything on the board: lights, buttons, pins, motion, compass and microphone'],
    ['machine', 'machine', 'Darbe uzunluğu ölçer, kartı yeniden başlatır', 'Measures the length of a pulse and starts the board again'],
    ['power', 'power', 'Kartı uyutur ve kapatır', 'Lets the board sleep and switches it off'],
  ],
  radio: [
    ['radio', 'radio', 'Başka micro:bit kartlarıyla kablosuz konuşur', 'Talks to other micro:bits without wires'],
    ['music', 'music', 'Nota ve melodi çalar', 'Plays notes and tunes'],
    ['audio', 'audio', 'Ses dalgalarını kendin yaparsın', 'Makes sounds from waves of your own'],
    ['speech', 'speech', 'İngilizce konuşma sesi', 'A voice that speaks English'],
  ],
  core: [
    ['random', 'random', 'Rastgele sayılar', 'Random numbers'],
    ['math', 'math', 'Kök, sinüs ve benzeri işlemler', 'Roots, sines and the like'],
    ['struct', 'struct ustruct', 'Sayılar ile baytlar arasında çevirme', 'Turns numbers into bytes and back'],
    ['collections', 'collections ucollections array', 'Sıralı sözlükler ve sıkı listeler', 'Dictionaries with an order and compact lists'],
    ['sys', 'sys gc micropython errno', 'Dilin ve belleğin ayarları', 'Settings of the language and its memory'],
  ],
};
