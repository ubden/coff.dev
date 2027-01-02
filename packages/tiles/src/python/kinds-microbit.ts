import { any, choices, more, never, number, pick, pickOr, printed, words } from '../kind.ts';
import type { Blank, Can, Choice, Kind } from '../types.ts';
import { job, LEVEL, lines, own, text, values } from './kind.ts';

/** The BBC micro:bit: everything that its module `microbit` and the modules beside it can do. All of it is on the board, so there is nothing to make first. */

/** `HEART: kalp | heart` becomes `Image.HEART`. */
const of = (module: string, list: string): Choice[] => choices(...list.trim().split(/\s*\n\s*/)).map((c) => ({ ...c, code: `${module}.${c.code as string}` }));
/** A word in quotes, of either kind. */
const quoted = (...list: string[]): Choice[] => choices(...list).map((c) => ({ ...c, code: `"${c.code as string}"`, also: [`'${c.code as string}'`] }));

const picture: Blank = {
  is: 'choice',
  of: [
    ...of('Image', `
      HEART: kalp | a heart
      HEART_SMALL: küçük kalp | a small heart
      HAPPY: mutlu yüz | a happy face
      SMILE: gülümseme | a smile
      SAD: üzgün yüz | a sad face
      CONFUSED: şaşkın yüz | a confused face
      ANGRY: kızgın yüz | an angry face
      ASLEEP: uyuyan yüz | a sleeping face
      SURPRISED: şaşıran yüz | a surprised face
      SILLY: dil çıkaran yüz | a silly face
      FABULOUS: gözlüklü yüz | a face with glasses
      MEH: umursamayan yüz | a face that does not care
      YES: tamam işareti | a tick
      NO: çarpı | a cross
      ARROW_N: yukarı ok | an arrow up
      ARROW_NE: sağ yukarı ok | an arrow up to the right
      ARROW_E: sağa ok | an arrow to the right
      ARROW_SE: sağ aşağı ok | an arrow down to the right
      ARROW_S: aşağı ok | an arrow down
      ARROW_SW: sol aşağı ok | an arrow down to the left
      ARROW_W: sola ok | an arrow to the left
      ARROW_NW: sol yukarı ok | an arrow up to the left
      TRIANGLE: üçgen | a triangle
      TRIANGLE_LEFT: köşeli üçgen | a triangle in the corner
      CHESSBOARD: satranç tahtası | a chessboard
      DIAMOND: baklava | a diamond
      DIAMOND_SMALL: küçük baklava | a small diamond
      SQUARE: kare | a square
      SQUARE_SMALL: küçük kare | a small square
      TARGET: hedef | a target
      RABBIT: tavşan | a rabbit
      COW: inek | a cow
      DUCK: ördek | a duck
      TORTOISE: kaplumbağa | a tortoise
      BUTTERFLY: kelebek | a butterfly
      SNAKE: yılan | a snake
      SCISSORS: makas | scissors
      GIRAFFE: zürafa | a giraffe
      STICKFIGURE: çöp adam | a stick figure
      GHOST: hayalet | a ghost
      SKULL: kurukafa | a skull
      SWORD: kılıç | a sword
      PITCHFORK: yaba | a pitchfork
      HOUSE: ev | a house
      TSHIRT: tişört | a T-shirt
      ROLLERSKATE: paten | a roller skate
      UMBRELLA: şemsiye | an umbrella
      XMAS: yılbaşı ağacı | a Christmas tree
      PACMAN: açık ağız | an open mouth
      MUSIC_CROTCHET: dörtlük nota | a crotchet
      MUSIC_QUAVER: sekizlik nota | a quaver
      MUSIC_QUAVERS: iki sekizlik nota | two quavers`),
    ...Array.from({ length: 12 }, (_, i): Choice => ({ code: `Image.CLOCK${i + 1}`, say: { tr: `saat ${i + 1}`, en: `${i + 1} o'clock` } })),
    ...of('Image', `
      ALL_CLOCKS: dönen saat | a clock that turns
      ALL_ARROWS: dönen ok | an arrow that turns`),
  ],
};
const tune: Blank = {
  is: 'choice',
  of: of('music', `
    BIRTHDAY: Mutlu yıllar | Happy birthday
    NYAN: uçan kedi | the flying cat
    POWER_UP: güçlendin | power up
    POWER_DOWN: gücün bitti | power down
    JUMP_UP: yukarı zıpla | jump up
    JUMP_DOWN: aşağı zıpla | jump down
    BA_DING: para geldi | a coin
    WAWAWAWAA: kaybettin | you lost
    BADDY: kötü adam | the bad one
    CHASE: kovalamaca | a chase
    RINGTONE: telefon | a phone
    ENTERTAINER: piyanist | the entertainer
    ODE: neşeye övgü | ode to joy
    PRELUDE: prelüd | a prelude
    DADADADUM: da da da dam | da da da dum
    FUNK: funk | funk
    BLUES: blues | blues
    PYTHON: marş | a march
    PUNCHLINE: şaka bitti | the end of a joke
    WEDDING: düğün | a wedding
    FUNERAL: cenaze | a funeral`),
};
const sound: Blank = {
  is: 'choice',
  of: of('Sound', `
    GIGGLE: kıkırdama | a giggle
    HAPPY: mutlu | happy
    HELLO: selam | hello
    MYSTERIOUS: gizemli | mysterious
    SAD: üzgün | sad
    SLIDE: kayma | a slide
    SOARING: süzülme | soaring
    SPRING: yay | a spring
    TWINKLE: parıltı | a twinkle
    YAWN: esneme | a yawn`),
};
const button = pick('button_a: A | A', 'button_b: B | B');
const gesture: Blank = { is: 'choice', of: quoted('shake: sallama | a shake', 'up: logo yukarı | logo up', 'down: logo aşağı | logo down', 'left: sola yatırma | a tilt to the left', 'right: sağa yatırma | a tilt to the right', 'face up: yüzü yukarı | face up', 'face down: yüzüstü | face down', 'freefall: düşme | a fall', '3g: hafif çarpma | a light knock', '6g: çarpma | a knock', '8g: sert çarpma | a hard knock') };
const heard = pick('SoundEvent.LOUD: gürültü | a loud sound', 'SoundEvent.QUIET: sessizlik | silence');
const pin = (can: Can, first = 'pin0'): Blank => ({ is: 'value', of: 'any', pin: can, first });
const touched = pickOr('pin_logo: logoya | the logo', 'pin0: P0 pinine | pin P0', 'pin1: P1 pinine | pin P1', 'pin2: P2 pinine | pin P2');
const at = { x: number('2'), y: number('2') };
const DOTS = { tr: '"09090:99999:99999:09990:00900"', en: '"09090:99999:99999:09990:00900"' };
const dots: Blank = { is: 'typed', as: 'text', first: DOTS };
const MUSIC = { from: 'music' };
const RADIO = { from: 'radio' };
// The radio sleeps until somebody switches it on.
const AWAKE = { ...RADIO, needs: { setup: 'radio.on()' } };
const AUDIO = { from: 'audio' };

export const MICROBIT_KINDS: readonly Kind[] = [
  // ---- The 25 lights
  ...lines('parts', 'microbit', [
    ['show-dots', 'display.show(Image($dots))', 'bu resmi göster: {dots}', 'show this picture: {dots}', { dots }],
    ['show-picture', 'display.show($picture)', 'ekranda {picture} göster', 'show {picture}', { picture }],
    ['show-text', 'display.scroll($text)', 'ekranda {text} yazısını kaydır', 'let {text} run across the lights', { text: { is: 'value', of: 'any', first: text.is === 'typed' ? text.first : '' } }],
    ['show', 'display.show($what)', 'ekranda {what} göster', 'show {what} on the lights', { what: any('7') }],
    ['show-slow', 'display.show($what, delay=$ms)', 'ekranda {what} göster, her biri {ms} ms kalsın', 'show {what} on the lights, each for {ms} ms', { what: any('Image.ALL_CLOCKS'), ms: number('200') }, more],
    ['show-round', ['display.show($what, delay=$ms, loop=True, wait=False)', 'display.show($what, delay=$ms, wait=False, loop=True)'], 'ekranda {what} hep dönsün, her biri {ms} ms; program sürsün', 'keep showing {what}, each for {ms} ms, and go on with the program', { what: any('Image.ALL_CLOCKS'), ms: number('200') }, more],
    ['show-text-slow', 'display.scroll($text, delay=$ms)', 'ekranda {text} yazısını kaydır, her adım {ms} ms', 'let {text} run across the lights, {ms} ms for each step', { text: printed('Merhaba', 'Hello'), ms: number('80') }, more],
    ['show-text-on', 'display.scroll($text, wait=False)', 'ekranda {text} yazısını kaydır, program sürsün', 'let {text} run across the lights and go on with the program', { text: printed('Merhaba', 'Hello') }, more],
    ['lights-off', 'display.clear()', 'ekranı söndür', 'switch all lights off'],
    ['light-set', 'display.set_pixel($x, $y, $level)', '{x}. sütun, {y}. satırdaki ışığın parlaklığı {level} olsun (0-9)', 'set the light in column {x}, row {y} to {level} (0 to 9)', { ...at, level: number('9') }],
    ['lights-can', 'display.$how()', 'ekran {how}', '{how} the lights', { how: pick('off: kapansın, pinleri boşalsın | let go of', 'on: yeniden açılsın | take back') }, more],
  ]),
  ...values('parts', 'microbit', [
    ['a-picture', '$picture', 'resim: {picture}', 'the picture of {picture}', { picture }, more],
    ['a-picture-own', 'Image($dots)', 'kendi resmim: {dots}', 'my picture: {dots}', { dots }, more],
    ['light-get', 'display.get_pixel($x, $y)', '{x}. sütun, {y}. satırdaki ışığın parlaklığı (0-9)', 'brightness of the light in column {x}, row {y} (0 to 9)', at, { gives: 'number', ...more }],
    ['light-around', 'display.read_light_level()', 'ortamın ışığı (0-255)', 'light around the board (0 to 255)', undefined, { gives: 'number' }],
    ['lights-are', 'display.is_on()', 'ekran açık', 'the lights are in use', undefined, { gives: 'truth', ...never }],
    ['picture-moved', '$picture.$way($by)', '{picture}, {by} ışık {way} kaymış', '{picture}, moved {way} by {by}', { picture: any('Image.HEART'), way: pick('shift_left: sola | to the left', 'shift_right: sağa | to the right', 'shift_up: yukarı | up', 'shift_down: aşağı | down'), by: number('1') }, never],
    ['picture-turned', '$picture.invert()', '{picture}, yanan sönen yer değiştirmiş', '{picture} with dark and light exchanged', { picture: any('Image.HEART') }, more],

    // ---- Buttons and touch
    ['button-down', '$button.is_pressed()', '{button} düğmesi basılı', 'button {button} is held down', { button }, { gives: 'truth' }],
    ['button-pressed', '$button.was_pressed()', '{button} düğmesine basıldı', 'button {button} was pressed', { button }, { gives: 'truth' }],
    ['button-times', '$button.get_presses()', '{button} düğmesine kaç kez basıldı', 'how many times button {button} was pressed', { button }, { gives: 'number' }],
    ['touch-now', '$touched.is_touched()', '{touched} dokunuluyor', '{touched} is touched', { touched }, { gives: 'truth' }],
    ['touch-was', '$touched.was_touched()', '{touched} dokunuldu', '{touched} was touched', { touched }, { gives: 'truth', ...more }],
    ['touch-times', '$touched.get_touches()', '{touched} kaç kez dokunuldu', 'how many times {touched} was touched', { touched }, { gives: 'number', ...more }],

    // ---- What the board feels
    ['tilt', 'accelerometer.$way()', 'eğim, {way}', 'tilt {way}', { way: pick('get_x: sola - sağa + | to the left - to the right +', 'get_y: öne - geriye + | forward - back +', 'get_z: yüzü yukarı - aşağı + | face up - face down +') }, { gives: 'number' }],
    ['push', 'accelerometer.get_strength()', 'sarsıntının gücü (1000 dururken)', 'strength of the push (1000 at rest)', undefined, { gives: 'number', ...more }],
    ['moved', 'accelerometer.was_gesture($gesture)', 'kart bunu duydu: {gesture}', 'the board felt {gesture}', { gesture }, { gives: 'truth' }],
    ['moves', 'accelerometer.is_gesture($gesture)', 'kart şu anda bunu duyuyor: {gesture}', 'the board feels {gesture} right now', { gesture }, { gives: 'truth', ...more }],
    ['move-now', 'accelerometer.current_gesture()', 'kartın şu anda duyduğu hareket', 'movement that the board feels now', undefined, { gives: 'text', ...more }],
    ['tilt-all', 'accelerometer.get_values()', 'üç yöndeki eğim birlikte', 'tilt in all three directions', undefined, more],
    ['compass', 'compass.heading()', 'pusula yönü (0 kuzey, 90 doğu)', 'compass direction (0 north, 90 east)', undefined, { gives: 'number' }],
    ['compass-ready', 'compass.is_calibrated()', 'pusula ayarlı', 'the compass is set', undefined, { gives: 'truth', ...more }],
    ['magnet', 'compass.get_field_strength()', 'mıknatısın gücü (nT)', 'strength of the magnet (nT)', undefined, { gives: 'number', ...more }],
    ['warmth', 'temperature()', 'sıcaklık (°C)', 'temperature (°C)', undefined, { gives: 'number' }],
    ['loudness', 'microphone.sound_level()', 'ortamın sesi (0-255)', 'sound around the board (0 to 255)', undefined, { gives: 'number' }],
    ['was-heard', 'microphone.was_event($heard)', '{heard} duyuldu', 'the board heard {heard}', { heard }, { gives: 'truth' }],
    ['is-heard', 'microphone.is_event($heard)', '{heard} var', 'there is {heard} now', { heard }, { gives: 'truth', ...more }],
  ]),
  ...lines('parts', 'microbit', [
    ['compass-set', 'compass.calibrate()', 'pusulayı ayarla (kartı her yöne yatır)', 'set the compass (tilt the board in every direction)', undefined, more],
    ['heard-at', 'microphone.set_threshold($heard, $level)', '{level} düzeyinden sonrası {heard} sayılsın (0-255)', 'let {heard} begin at {level} (0 to 255)', { heard, level: number('128') }, more],

    // ---- Sound
    ['tune', 'music.play($tune)', '{tune} ezgisini çal', 'play the tune {tune}', { tune }, MUSIC],
    ['tune-on', 'music.play($tune, wait=False)', '{tune} ezgisini çal, program sürsün', 'play the tune {tune} and go on with the program', { tune }, { ...MUSIC, ...more }],
    ['notes', 'music.play($notes)', 'şu notaları çal: {notes}', 'play the notes {notes}', { notes: any('["c4:4", "e4", "g4"]') }, { ...MUSIC, ...more }],
    ['note-for', 'music.pitch($hz, $ms)', '{hz} Hz ses çal, {ms} ms sürsün', 'play {hz} Hz for {ms} ms', { hz: { is: 'value', of: 'number', first: '440', look: 'tone' }, ms: number('200') }, MUSIC],
    ['note-on', ['music.pitch($hz)', 'music.pitch($hz, wait=False)'], '{hz} Hz ses başlat', 'start a tone of {hz} Hz', { hz: { is: 'value', of: 'number', first: '440', look: 'tone' } }, { ...MUSIC, ...more }],
    ['sound-stop', 'music.stop()', 'sesi kes', 'stop the sound', undefined, MUSIC],
    ['tempo', 'music.set_tempo(bpm=$bpm)', 'dakikada {bpm} vuruş olsun', 'play {bpm} beats in a minute', { bpm: number('120') }, { ...MUSIC, ...more }],
    ['sound-play', 'audio.play($sound)', '{sound} sesini çal', 'play the sound {sound}', { sound }, AUDIO],
    ['speak', 'speech.say($text)', '{text} sözünü söyle', 'say {text}', { text: words('Hello', 'Hello') }, { from: 'speech', ...more }],
    ['loud', 'set_volume($level)', 'sesin yüksekliği {level} olsun (0-255)', 'set the volume to {level} (0 to 255)', { level: number('128') }, more],
    ['speaker', 'speaker.$how()', 'kartın hoparlörü {how}', '{how} the speaker of the board', { how: pick('off: sussun | switch off', 'on: çalsın | switch on') }, more],

    // ---- Radio
    ['radio-power', 'radio.$how()', 'radyoyu {how}', 'switch the radio {how}', { how: pick('on: aç | on', 'off: kapat | off') }, RADIO],
    ['radio-group', 'radio.config(group=$group)', 'radyo grubu {group} olsun (0-255)', 'use radio group {group} (0 to 255)', { group: number('7') }, RADIO],
    ['radio-tell', 'radio.send($text)', 'radyodan {text} yolla', 'send {text} by radio', { text: words('selam', 'hello') }, AWAKE],

    // ---- Keeping what was measured
    ['log-names', 'log.set_labels($$names)', 'kaydın sütunları: {names}', 'columns of the log: {names}', { names: { is: 'values', first: { tr: '"isi"', en: '"heat"' } } }, { from: 'log', ...more }],
    ['log-add', 'log.add($what)', 'kayda {what} ekle', 'add {what} to the log', { what: any({ tr: '{"isi": temperature()}', en: '{"heat": temperature()}' }) }, { from: 'log', ...more }],
    ['log-clear', 'log.delete()', 'kaydı sil', 'empty the log', undefined, { from: 'log', ...more }],
    ['strip-at', ['$name = NeoPixel($pin, $count)', '$name = neopixel.NeoPixel($pin, $count)'], '{name}: {pin} pininde {count} renkli ışık', '{name}: {count} colour lights on pin {pin}', { name: own('isiklar', 'lights'), pin: pin('digital'), count: number('8') }, { from: 'neopixel.NeoPixel' }],
  ]),
  ...values('parts', 'microbit', [['radio-heard', 'radio.receive()', 'radyodan gelen söz (yoksa “yok”)', 'words that came by radio (or nothing)', undefined, { ...AWAKE, gives: 'text' }]]),

  // ---- Pins
  ...lines('pins', 'microbit', [
    ['edge-write', '$pin.write_digital($level)', '{pin} pinini {level} yap', 'set pin {pin} {level}', { pin: pin('digital'), level: LEVEL }],
    ['edge-write-by', '$pin.write_digital($value)', '{pin} pinini {value} değerine göre aç ya da kapat', 'set pin {pin} on or off by {value}', { pin: pin('digital'), value: any('1 > 0') }, more],
    ['edge-power', '$pin.write_analog($value)', '{pin} pininin gücünü {value} yap (0-1023)', 'set the power of pin {pin} to {value} (0 to 1023)', { pin: pin('pwm'), value: number('512') }],
    ['edge-wave', '$pin.set_analog_period($ms)', '{pin} pininin her turu {ms} ms sürsün', 'let each round on pin {pin} take {ms} ms', { pin: pin('pwm'), ms: number('20') }, more],
    ['edge-pull', '$pin.set_pull($pin.$pull)', '{pin} pini {pull} olsun', 'use pin {pin} as {pull}', { pin: pin('digital'), pull: pick('PULL_UP: giriş (boşken HIGH) | an input (HIGH when open)', 'PULL_DOWN: giriş (boşken LOW) | an input (LOW when open)', 'NO_PULL: giriş | an input') }, never],
  ]),
  ...values('pins', 'microbit', [
    ['edge-read', '$pin.read_digital()', '{pin} pininin durumu', 'state of pin {pin}', { pin: pin('digital') }, { gives: 'number' }],
    ['edge-low', 'not $pin.read_digital()', '{pin} pini LOW', 'pin {pin} is LOW', { pin: pin('digital') }, { gives: 'truth', ...never }],
    ['edge-measure', '$pin.read_analog()', '{pin} pininden ölçülen değer (0-1023)', 'value measured at pin {pin} (0 to 1023)', { pin: pin('analog') }, { gives: 'number' }],
  ]),

  // ---- Time
  ...lines('time', 'microbit', [
    ['every-ms', 'run_every($name, ms=$ms)', '{ms} ms arayla {name} fonksiyonunu çalıştır', 'run {name} every {ms} ms', { name: job('tik', 'tick'), ms: number('1000') }, more],
    ['every-s', 'run_every($name, s=$s)', '{s} saniye arayla {name} fonksiyonunu çalıştır', 'run {name} every {s} seconds', { name: job('tik', 'tick'), s: number('5') }, more],
    ['board-reset', 'reset()', 'kartı yeniden başlat', 'start the board again', undefined, more],
    ['board-panic', 'panic($number)', 'dur ve üzgün yüzle {number} göster', 'stop and show {number} with a sad face', { number: number('42') }, more],
  ]),
];
