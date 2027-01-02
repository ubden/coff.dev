import type { Text } from '@coff/catalog';
import type { ACTS } from './texts-links-code.ts';
import { t } from './texts.ts';

/** Sentences for the blocks of the parts on the desk. `{}` stands for the part. */

/** What switches a thing on and off, in the words that suit it. */
export type Sort = 'light' | 'sound' | 'motor' | 'switch';

export const LEVELS: Record<Sort, { on: Text; off: Text }> = {
  light: { on: t('yansın', 'on'), off: t('sönsün', 'off') },
  sound: { on: t('ses çıkarsın', 'sound'), off: t('sussun', 'silent') },
  motor: { on: t('çalışsın', 'on'), off: t('dursun', 'off') },
  switch: { on: t('açılsın', 'on'), off: t('kapansın', 'off') },
};

type Says = Text | (Partial<Record<Sort, Text>> & { any: Text });
const WRITE: Says = { any: t('{} {level}', 'turn {level} {}'), sound: t('{} {level}', 'make {} {level}') };
const OVER: Says = { any: t('{} açıksa kapansın, kapalıysa açılsın', 'switch {} over'), light: t('{} yanıyorsa sönsün, sönükse yansın', 'switch {} over'), motor: t('{} çalışıyorsa dursun, duruyorsa çalışsın', 'switch {} over') };
const BY: Says = { any: t('{} {value} değerine göre açılsın ya da kapansın', 'turn {} on or off by {value}'), light: t('{} {value} değerine göre yansın ya da sönsün', 'turn {} on or off by {value}'), motor: t('{} {value} değerine göre çalışsın ya da dursun', 'turn {} on or off by {value}') };
const power = (most: string): Says => ({ any: t(`{} gücü {value} olsun (0-${most})`, `set the power of {} to {value} (0 to ${most})`), light: t(`{} parlaklığı {value} olsun (0-${most})`, `set the brightness of {} to {value} (0 to ${most})`) });
const MODE = t('{} pini {mode} olsun', 'use the pin of {} as {mode}');
const STATE = t('{} durumu', 'state of {}');
const reading = (most: string): Text => t(`{} ölçümü (0-${most})`, `reading of {} (0 to ${most})`);

/** The kinds that work with any pin, when a part hangs on it. Those that are not in here stay as they are. */
export const ON_PIN: Record<string, Says> = {
  'pin-write': WRITE,
  'pin-on': WRITE,
  'pin-toggle': OVER,
  'pin-over': OVER,
  'pin-write-value': BY,
  'pin-by': BY,
  'analog-write': power('255'),
  'power-set': power('65535'),
  'power-set-small': power('1023'),
  'power-speed': t('{}: {hz} Hz olsun', '{}: make it {hz} Hz'),
  'power-off': { any: t('{} artık güç almasın', 'give {} no more power'), sound: t('{} sussun', 'silence {}') },
  'pin-mode': MODE,
  'pin-again': MODE,
  'pin-read': STATE,
  'pin-state': STATE,
  // How far the numbers go depends on the board: `{most}`.
  'analog-read': reading('{most}'),
  measured: reading('65535'),
  'tone-for': t('{} {hz} Hz ses çalsın, {ms} ms sürsün', 'play {hz} Hz on {} for {ms} ms'),
  tone: t('{} {hz} Hz ses çalsın', 'play {hz} Hz on {}'),
  'tone-stop': t('{} sussun', 'silence {}'),
  'interrupt-on': t('{} pini {edge} {name} fonksiyonu çalışsın', 'run {name} when the pin of {} {edge}'),
  'pin-when': t('{} pini {edge} {name} fonksiyonu çalışsın', 'run {name} when the pin of {} {edge}'),
  'interrupt-off': t('{} pini artık izlenmesin', 'stop watching the pin of {}'),
  'pulse-in': t('{} pini kaç µs {level} kalıyor', 'how many µs the pin of {} stays {level}'),
  'pulse-of': t('{} pini kaç µs {level} kalıyor, en çok {most} µs bekle', 'how many µs the pin of {} stays {level}, wait {most} µs at most'),
  'draw-wipe': t('{}: resmi sil', 'wipe the picture of {}'),
  // A micro:bit
  'edge-write': WRITE,
  'edge-write-by': BY,
  'edge-power': power('1023'),
  'edge-read': STATE,
  'edge-measure': reading('1023'),
  'edge-pull': t('{} pini {pull} olsun', 'use the pin of {} as {pull}'),
  // A Raspberry Pi
  'gpio-write': WRITE,
  'gpio-write-by': BY,
  'gpio-use': MODE,
  'gpio-read': STATE,
  'gpio-pull': t('{} pini {pull} olsun', 'use the pin of {} as {pull}'),
  'gpio-when': t('{} pini {edge} {name} fonksiyonu çalışsın, {ms} ms içinde bir kez', 'run {name} when the pin of {} {edge}, once in {ms} ms'),
  'light-on': WRITE,
  'part-on': WRITE,
  'part-over': OVER,
  'part-by': BY,
  'part-power': { any: t('{} gücü {value} olsun (0-1)', 'set the power of {} to {value} (0 to 1)'), light: t('{} parlaklığı {value} olsun (0-1)', 'set the brightness of {} to {value} (0 to 1)') },
  'press-now': t('{} basılı', '{} is held down'),
  'press-run': t('{} {when} {name} fonksiyonu çalışsın', 'run {name} when {} {when}'),
  'press-do': t('{} {when} {what} çalışsın', 'when {} {when}: {what}'),
  'press-wait': t('{} {until} bekle', 'wait until {} {until}'),
  'servo-turned': t('{} {angle} dereceye dönsün', 'turn {} to {angle} degrees'),
  'knob-steps': t('{}: kaç adım döndü', '{}: how many steps it was turned'),
  'knob-value': t('{}: değeri', '{}: value'),
  'digits-put': t('{}: {number} sayısını göster', '{}: show the number {number}'),
  'digits-words': t('{}: {text} göster', '{}: show {text}'),
  'digits-time': t('{}: {a}:{b} göster', '{}: show {a}:{b}'),
  'digits-light': t('{}: parlaklığı {level} olsun (0-7)', '{}: set its brightness to {level} (0 to 7)'),
  'pulse-in-most': t('{} pini kaç µs {level} kalıyor, en çok {most} µs bekle', 'how many µs the pin of {} stays {level}, wait {most} µs at most'),
};
/** Lights that burn while their pin is LOW. */
export const DARK_AT: Record<string, Text> = {
  'edge-power': t('{} parlaklığı {value} olsun (0 en parlak, 1023 sönük)', 'set the brightness of {} to {value} (0 is brightest, 1023 is off)'),
  'analog-write': t('{} parlaklığı {value} olsun (0 en parlak, 255 sönük)', 'set the brightness of {} to {value} (0 is brightest, 255 is off)'),
  'power-set': t('{} parlaklığı {value} olsun (0 en parlak, 65535 sönük)', 'set the brightness of {} to {value} (0 is brightest, 65535 is off)'),
};

export interface Tell {
  say: Text;
  /** Where the numbers and words of its blanks stand in the lines of the action. Digits behind a name only tell two places of the same blank apart. */
  at?: RegExp;
  /** It is a block of its own, though another kind would fit too. */
  own?: true;
}
type Key = keyof typeof ACTS;

const place = (n: string) => `(?<${n}>-?\\d+)`;
const rgb = '(?<red>\\d+), (?<green>\\d+), (?<blue>\\d+)';
/** Sentences for what has no kind of its own yet. The first one whose places are all there counts; without one it is what the list behind @ says. */
export const TELLS: Partial<Record<Key, readonly Tell[]>> = {
  blink: [
    { say: t('{} bir kez yanıp sönsün, her biri {ms} ms', 'blink {} once, {ms} ms on and off'), at: /delay\((?<ms>\d+)\);\n[^\n]*\ndelay\((?<ms2>\d+)\)/ },
    // The sleep of a micro:bit counts milliseconds.
    { say: t('{} bir kez yanıp sönsün, her biri {ms} ms', 'blink {} once, {ms} ms on and off'), at: /^[^\n]*\nsleep\((?<ms>\d{2,})\)\n[^\n]*\nsleep\((?<ms2>\d{2,})\)/ },
    { say: t('{} bir kez yanıp sönsün, her biri {s} saniye', 'blink {} once, {s} seconds on and off'), at: /sleep\((?<s>[\d.]+)\)\n[^\n]*\n.*?sleep\((?<s2>[\d.]+)\)/ },
  ],
  beep: [{ say: t('{} {ms} ms ses çıkarsın', 'let {} sound for {ms} ms'), at: /delay\((?<ms>\d+)\)/ }],
  tone: [
    { say: t('{} {hz} Hz ses çalsın', 'play {hz} Hz on {}'), at: /freq\((?<hz>\d+)\)/ },
    { say: t('{} {note} notasını çalsın', 'play the note {note} on {}'), at: /play\((?<note>"\w+")\)/ },
  ],
  toneTime: [
    { say: t('{} {hz} Hz ses çalsın, {s} saniye sürsün', 'play {hz} Hz on {} for {s} seconds'), at: /freq\((?<hz>\d+)\)[^]*sleep\((?<s>[\d.]+)\)/ },
    { say: t('{} {hz} Hz ses çalsın, {ms} ms sürsün', 'play {hz} Hz on {} for {ms} ms'), at: /pitch\((?<hz>\d+), (?<ms>\d+)/ },
    { say: t('{} {note} notasını çalsın, {s} saniye sürsün', 'play the note {note} on {} for {s} seconds'), at: /play\((?<note>"\w+")\)[^]*sleep\((?<s>[\d.]+)\)/ },
  ],
  silence: [{ say: t('{} sussun', 'silence {}'), own: true }],
  color: [
    { say: t('{}: kırmızı {red}, yeşil {green}, mavi {blue} (0-255)', '{}: red {red}, green {green}, blue {blue} (0 to 255)'), at: new RegExp(`\\(${rgb}\\)`) },
    { say: t('{}: kırmızı {red}, yeşil {green}, mavi {blue} (0-255)', '{}: red {red}, green {green}, blue {blue} (0 to 255)'), at: /^analogWrite\(\w+, (?<red>255)\);\nanalogWrite\(\w+, (?<green>80)\);\nanalogWrite\(\w+, (?<blue>0)\);$/ },
    { say: t('{}: kırmızı {red}, yeşil {green}, mavi {blue} (0 en parlak, 255 sönük)', '{}: red {red}, green {green}, blue {blue} (0 is brightest, 255 is off)'), at: /^analogWrite\(\w+, (?<red>0)\);\nanalogWrite\(\w+, (?<green>175)\);\nanalogWrite\(\w+, (?<blue>255)\);$/ },
  ],
  pixel: [{ say: t('{}: {which}. ışık kırmızı {red}, yeşil {green}, mavi {blue} olsun (ilki 0)', '{}: light {which} red {red}, green {green}, blue {blue} (the first is 0)'), at: new RegExp(`[([](?<which>\\d+)[^]*?\\(${rgb}\\)`) }],
  dark: [{ say: t('{}: hepsi sönsün', '{}: switch all of them off') }],
  turnTo: [
    { say: t('{} {angle} dereceye dönsün', 'turn {} to {angle} degrees'), at: /, (?<angle>\d+)\)/ },
    // 20 ms from pulse to pulse: 26 of 1023 is one end, 128 the other.
    { say: t('{} {place} konumuna dönsün (26 bir uç, 77 orta, 128 öteki uç)', 'turn {} to {place} (26 is one end, 77 the middle, 128 the other end)'), at: /write_analog\((?<place>\d+)\)/, own: true },
  ],
  sweep: [{ say: t('{} yavaşça baştan sona dönsün', 'turn {} slowly from end to end') }],
  steps: [{ say: t('{} {steps} adım atsın', 'let {} take {steps} steps'), at: /(?:move|range)\((?<steps>\d+)\)/ }],
  stepsBack: [{ say: t('{} ters yöne {steps} adım atsın', 'let {} take {steps} steps the other way'), at: /(?:move\(-|range\()(?<steps>\d+)\)/ }],
  turn: [{ say: t('{} çeyrek tur dönsün', 'turn {} by a quarter') }],
  back: [{ say: t('{} ters yöne çeyrek tur dönsün', 'turn {} back by a quarter') }],
  forward: [
    { say: t('{} ileri dönsün, gücü {power} (0-255)', 'turn {} forwards with power {power} (0 to 255)'), at: /analogWrite\(\w+, (?<power>\d+)\)/ },
    { say: t('{} ileri dönsün, gücü {power} (0-65535)', 'turn {} forwards with power {power} (0 to 65535)'), at: /duty_u16\((?<power>\d+)\)/ },
    { say: t('{} ileri dönsün', 'turn {} forwards') },
  ],
  backward: [
    { say: t('{} geri dönsün, gücü {power} (0-255)', 'turn {} backwards with power {power} (0 to 255)'), at: /analogWrite\(\w+, (?<power>\d+)\)/ },
    { say: t('{} geri dönsün, gücü {power} (0-65535)', 'turn {} backwards with power {power} (0 to 65535)'), at: /duty_u16\((?<power>\d+)\)/ },
    { say: t('{} geri dönsün', 'turn {} backwards') },
  ],
  stop: [{ say: t('{} dursun', 'stop {}') }],
  near: [{ say: t('{} {cm} cm içinde bir şey görürse', 'if {} sees something within {cm} cm'), at: /< (?<cm>\d+)/ }],
  shaken: [{ say: t('{} sallanırsa', 'if {} is shaken') }],
  handUp: [{ say: t('{}: el yukarı giderse', 'if a hand moves up at {}') }],
  card: [{ say: t('{}: kart gelirse', 'if a card comes to {}') }],
  padTouched: [{ say: t('{}: {pad} numaralı uca dokunulursa', 'if pad {pad} of {} is touched'), at: /<< (?<pad>\d+)/ }],
  write: [
    { say: t('{}: {x}. sütun, {y}. satıra {what} yaz (ilki 0)', '{}: write {what} at column {x}, row {y} (the first is 0)'), at: /^\w+(?:\[\d+\])?\.(?:setCursor|move_to)\((?<x>\d), (?<y>\d)\);?\n\w+\.(?:print|putstr)\((?<what>"[^"]*")\)/ },
    { say: t('{}: {what} yaz', '{}: write {what}'), at: /(?<what>"[^"]*")/ },
  ],
  writeNumber: [{ say: t('{}: {what} sayısını göster', '{}: show the number {what}'), at: /(?:print|str|println)\((?<what>\d+)\)/ }],
  clear: [{ say: t('{} silinsin', 'clear {}') }],
  dot: [{ say: t('{}: x {x}, y {y} noktasını yak', '{}: light the dot at x {x}, y {y}'), at: /(?:drawPixel|pixel)\((?<x>\d+), (?<y>\d+)/ }],
  circle: [{ say: t('{}: daire çiz, ortası x {x}, y {y}, yarıçapı {r}', '{}: draw a circle around x {x}, y {y} with radius {r}'), at: /(?:Circle|Disc)\((?<x>\d+), (?<y>\d+), (?<r>\d+)/ }],
  send: [{ say: t('{}: {what} yolla', '{}: send {what}'), at: /(?<what>"[^"]*")/ }],
  give: [{ say: t('{}: {value} sayısını yolla', '{}: send the number {value}'), at: /number = (?<value>\d+)/ }],
  keep: [{ say: t('{}: {place}. yere {value} sayısını yaz', '{}: write the number {value} into place {place}'), at: new RegExp(`\\w\\(${place('place')}, ${place('value')}\\)`) }],
  outOn: [{ say: t('{}: {n} numaralı uç açılsın', '{}: switch its pin {n} on'), at: /\((?<n>\d+), HIGH/ }],
  outOff: [{ say: t('{}: {n} numaralı uç kapansın', '{}: switch its pin {n} off'), at: /\((?<n>\d+), LOW/ }],
  branch: [{ say: t('{}: {n} numaralı kol seçilsin', '{}: choose branch {n}'), at: /openChannel\((?<n>\d+)\)/ }],
  eight: [{ say: t('{}: sekiz çıkış {bits} olsun', '{}: set the eight outputs to {bits}'), at: /(?<bits>0b[01]+)/ }],
  halfVolts: [
    { say: t('{}: çıkış {level} olsun (0-4095)', '{}: set the output to {level} (0 to 4095)'), at: /(?<level>2048)/ },
    { say: t('{}: çıkış {level} olsun (0-255)', '{}: set the output to {level} (0 to 255)'), at: /(?<level>128)/ },
  ],
  middle: [{ say: t('{}: ayarı {level} olsun (0-255)', '{}: set it to {level} (0 to 255)'), at: /(?<level>128)/ }],
  sine: [{ say: t('{} saniyede {hz} dalga üretsin', 'let {} make {hz} waves a second'), at: /, (?<hz>1000)\)/ }],
  louder: [{ say: t('{} sesi biraz açılsın', 'make {} a little louder') }],
};

/** What a part gives, as the name of a value. */
export const GIVES: Partial<Record<Key, Tell>> = {
  angle: { say: t('{}: açı', '{}: angle') },
  percent: { say: t('{} ölçümü, yüzde olarak', 'reading of {} in percent') },
  distance: { say: t('{}: uzaklık (cm)', '{}: distance (cm)') },
  temperature: { say: t('{}: sıcaklık (°C)', '{}: temperature (°C)') },
  humidity: { say: t('{}: nem (%)', '{}: humidity (%)') },
  pressure: { say: t('{}: hava basıncı (hPa)', '{}: air pressure (hPa)') },
  light: { say: t('{}: ışık', '{}: light') },
  motion: { say: t('{}: ivme', '{}: acceleration') },
  hour: { say: t('{}: saat kaç', '{}: hour') },
  weight: { say: t('{}: ağırlık', '{}: weight') },
  position: { say: t('{}: ne kadar döndü', '{}: how far it was turned') },
  gas: { say: t('{}: gaz direnci (kirli havada düşer)', '{}: gas resistance (falls in bad air)') },
  co2: { say: t('{}: karbondioksit (ppm)', '{}: carbon dioxide (ppm)') },
  quality: { say: t('{}: hava kalitesi (1 temiz, 5 kirli)', '{}: air quality (1 clean, 5 bad)') },
  vocIndex: { say: t('{}: havadaki buhar (100 normal, 500 çok)', '{}: vapours in the air (100 normal, 500 a lot)') },
  vapour: { say: t('{}: havadaki buhar (TVOC)', '{}: vapours in the air (TVOC)') },
  dust: { say: t('{}: ince toz (PM2,5)', '{}: fine dust (PM2.5)') },
  farHeat: { say: t('{}: karşısındakinin sıcaklığı (°C)', '{}: warmth in front of it (°C)') },
  airHeat: { say: t('{}: kendi sıcaklığı (°C)', '{}: its own warmth (°C)') },
  uv: { say: t('{}: morötesi ışık', '{}: ultraviolet light') },
  redLight: { say: t('{}: kırmızı ışık', '{}: red light') },
  howNear: { say: t('{}: yakınlık (0 uzak, 255 dibinde)', '{}: nearness (0 far, 255 right in front)') },
  finger: { say: t('{}: parmaktan dönen ışık', '{}: light that comes back from a finger') },
  spin: { say: t('{}: dönme hızı', '{}: how fast it turns') },
  heading: { say: t('{}: baktığı yön (derece)', '{}: direction (degrees)') },
  turned: { say: t('{}: kaç derece döndü', '{}: degrees it was turned') },
  volts: { say: t('{}: {n} numaralı girişin gerilimi (V)', '{}: voltage on input {n} (V)'), at: /\((?<n>\d)\)/ },
  number: { say: t('{}: {n} numaralı girişin değeri', '{}: value of input {n}'), at: /\((?<n>\d)\)/ },
  current: { say: t('{}: akım (mA)', '{}: current (mA)') },
  voltage: { say: t('{}: gerilim (V)', '{}: voltage (V)') },
  power: { say: t('{}: güç (mW)', '{}: power (mW)') },
  readIn: { say: t('{}: {n} numaralı ucun durumu', '{}: state of its pin {n}'), at: /\((?<n>\d)\)/ },
  recall: { say: t('{}: {place}. yerdeki sayı', '{}: number in place {place}'), at: /\((?<place>\d+)\)/ },
  keys: { say: t('{}: basılan düğmeler', '{}: buttons that are pressed') },
};

/** A question with two answers: the one that the action means comes first. */
export const ASKS: Partial<Record<Key, { say: Text; yes: Text; no: Text }>> = {
  whenPressed: { say: t('{} {state}', 'if {} {state}'), yes: t('basılıysa', 'is pressed'), no: t('basılı değilse', 'is not pressed') },
  pressed: { say: t('{} {state}', '{} {state}'), yes: t('basılı', 'is pressed'), no: t('basılı değil', 'is not pressed') },
  whenSensed: { say: t('{} {state}', 'if {} {state}'), yes: t('bir şey algılarsa', 'senses something'), no: t('bir şey algılamazsa', 'senses nothing') },
  sensed: { say: t('{} {state}', '{} {state}'), yes: t('bir şey algılıyor', 'senses something'), no: t('bir şey algılamıyor', 'senses nothing') },
};

/** A switch that a magnet, a tilt or a slide moves. Nobody presses it. */
export const LATCH = /reed|magnetic|slide-switch|toggle|dip-switch|520d|grove-switch-p/;
export const LATCHED: typeof ASKS = {
  whenPressed: { say: t('{} {state}', 'if {} {state}'), yes: t('akımı geçiriyorsa', 'is closed'), no: t('akımı geçirmiyorsa', 'is open') },
  pressed: { say: t('{} {state}', '{} {state}'), yes: t('akımı geçiriyor', 'is closed'), no: t('akımı geçirmiyor', 'is open') },
};

/** A ready piece of program that comes in as one. Where it only works at the start of the program, it says so. */
export const READY = (title: Text, atStart: boolean): Text => (atStart ? t(`başlangıca hazır parça: ${title.tr}`, `ready piece for the start: ${title.en}`) : t(`hazır parça: ${title.tr}`, `ready piece: ${title.en}`));
export const LOOSE = (name: string, lang: 'tr' | 'en'): string => (lang === 'tr' ? `${name} (kablosu yok)` : `${name} (no wire)`);
