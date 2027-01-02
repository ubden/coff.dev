import type { Text } from '@coff/catalog';
import { any, more, never, number, pick, pickOr, words } from '../kind.ts';
import type { Blank, Can, Kind } from '../types.ts';
import { code, job, lines, one, own, values } from './kind.ts';

/** A Raspberry Pi: gpiozero, which knows parts by their name, RPi.GPIO, which knows pins, and the clock and the files of its system. */

const pin = (can: Can, first: string): Blank => ({ is: 'value', of: 'any', pin: can, first });
/** A part of the program. When there is none, the block brings one along. */
const part = (tr: string, en: string, make: string, ...types: string[]): Blank => ({ is: 'name', of: ['object'], types, first: { tr, en }, make: { pi: `$name = ${make}` } });
const ZERO = (...names: string[]): { from: string[] } => ({ from: names.map((n) => `gpiozero.${n}`) });

const LIGHTS = ['LED', 'PWMLED', 'RGBLED', 'LEDBoard', 'LEDBarGraph', 'TrafficLights'];
const DRIVEN = [...LIGHTS, 'Buzzer', 'OutputDevice', 'DigitalOutputDevice', 'PWMOutputDevice'];
const light = part('led', 'led', 'LED(17)', ...LIGHTS);
const driven = part('zil', 'buzzer', 'Buzzer(18)', ...DRIVEN.slice(LIGHTS.length));
const button = part('dugme', 'button', 'Button(4)', 'Button');
const motion = one('MotionSensor');
const soft = one('PWMLED', 'PWMOutputDevice');
const servo = one('AngularServo');
const motor = one('Motor', 'Robot', 'PhaseEnableMotor');
const pwm = one('PWM');
const PRESS = pick('when_pressed: basılınca | is pressed', 'when_released: bırakılınca | is let go', 'when_held: basılı tutulunca | is held for a second');
const file = one('file');

const GPIO = { from: 'RPi.GPIO as GPIO' };
const LEVEL: Blank = { is: 'choice', of: [{ code: 'GPIO.HIGH', also: ['1', 'True'], say: { tr: 'açık (HIGH)', en: 'on (HIGH)' } }, { code: 'GPIO.LOW', also: ['0', 'False'], say: { tr: 'kapalı (LOW)', en: 'off (LOW)' } }] };
const EDGE = pick('FALLING: LOW olunca | goes LOW', 'RISING: HIGH olunca | goes HIGH', 'BOTH: değişince | changes');
const HOW = pick('"r": okumak | reading', '"w": baştan yazmak | writing anew', '"a": sonuna eklemek | adding at its end', "'r': okumak | reading", "'w': baştan yazmak | writing anew", "'a': sonuna eklemek | adding at its end");

/** A Raspberry Pi has no serial monitor: what a program prints stands in its terminal. */
export const PI_SAYS: Readonly<Record<string, Text>> = {
  'serial-line': { tr: 'terminale {what} yaz, alt satıra geç', en: 'print {what} and start a new line' },
  'serial-print': { tr: 'terminale {what} yaz', en: 'print {what}' },
  'serial-empty': { tr: 'terminalde alt satıra geç', en: 'start a new line in the terminal' },
  'serial-end': { tr: 'terminale {what} yaz, sonuna {end} koy', en: 'print {what} with {end} at the end' },
  'serial-all': { tr: 'terminale {all} yan yana yaz, alt satıra geç', en: 'print {all} side by side and start a new line' },
  'serial-how': { tr: 'terminale şöyle yaz: {all}', en: 'print like this: {all}' },
};

export const PI_KINDS: readonly Kind[] = [
  // ---- gpiozero: picozero on a Pico says the same words
  ...lines('parts', 'pi', [
    ['part-at', '$name = $type($pin)', '{name}: {pin} pininde {type}', '{name}: {type} on pin {pin}', { type: pick('LED: LED | LED', 'Button: düğme | button', 'Buzzer: zil | buzzer', 'PWMLED: parlaklığı ayarlanan LED | LED that can be dimmed', 'MotionSensor: hareket sensörü | motion sensor', 'LightSensor: ışık sensörü | light sensor', 'LineSensor: çizgi sensörü | line sensor', 'AngularServo: servo motor | servo motor', 'OutputDevice: çıkış | output', 'DigitalInputDevice: giriş | input', 'DigitalOutputDevice: çıkış (yanıp sönebilir) | output that can blink', 'PWMOutputDevice: gücü ayarlanan çıkış | output with a power'), name: own('led'), pin: pin('digital', '17') }, { from: 'gpiozero.$type' }],
    ['part-rgb', '$name = RGBLED($r, $g, $b)', '{name}: renkli LED, kırmızı {r}, yeşil {g}, mavi {b}', '{name}: colour LED, red {r}, green {g}, blue {b}', { name: own('led'), r: pin('pwm', '17'), g: pin('pwm', '27'), b: pin('pwm', '22') }, { ...more, ...ZERO('RGBLED') }],
    ['part-range', ['$name = DistanceSensor(echo=$echo, trigger=$trigger)', '$name = DistanceSensor($echo, $trigger)'], '{name}: uzaklık sensörü, echo {echo}, trigger {trigger}', '{name}: distance sensor, echo {echo}, trigger {trigger}', { name: own('sensor'), echo: pin('digital', '24'), trigger: pin('digital', '23') }, { ...more, ...ZERO('DistanceSensor') }],
    ['part-motor', ['$name = Motor($forward, $backward)', '$name = Motor(forward=$forward, backward=$backward)'], '{name}: motor, ileri {forward}, geri {backward}', '{name}: motor, forwards {forward}, backwards {backward}', { name: own('motor'), forward: pin('digital', '23'), backward: pin('digital', '24') }, { ...more, ...ZERO('Motor') }],
    ['part-measure', ['$name = $type(channel=$channel)', '$name = $type($channel)'], '{name}: ölçüm çipi {type}, {channel}. giriş', '{name}: measuring chip {type}, input {channel}', { name: own('olcer', 'meter'), type: pick('MCP3008: MCP3008 | MCP3008', 'MCP3208: MCP3208 | MCP3208', 'MCP3004: MCP3004 | MCP3004', 'MCP3002: MCP3002 | MCP3002'), channel: number('0') }, { ...more, from: 'gpiozero.$type' }],
  ]),
  ...lines('parts', 'large', [
    ['light-on', '$light.$how()', '{light} ışığını {how}', 'switch {light} {how}', { light, how: pick('on: yak | on', 'off: söndür | off') }, ZERO('LED')],
    ['part-on', '$part.$how()', '{part} parçasını {how}', 'switch {part} {how}', { part: driven, how: pick('on: aç | on', 'off: kapat | off') }, ZERO('Buzzer')],
    ['part-over', '$part.toggle()', '{part} parçasını tersine çevir', 'switch {part} over', { part: one(...DRIVEN) }],
    ['part-blink', '$part.blink()', '{part} yanıp sönsün', 'let {part} blink', { part: one(...DRIVEN) }],
    ['part-blink-at', ['$part.blink(on_time=$on, off_time=$off)', '$part.blink($on, $off)', '$part.beep(on_time=$on, off_time=$off)', '$part.beep($on, $off)'], '{part} yanıp sönsün: {on} saniye açık, {off} saniye kapalı', 'let {part} blink: {on} seconds on, {off} seconds off', { part: one(...DRIVEN), on: number('0.5'), off: number('0.5') }, more],
    ['part-beep', '$part.beep()', '{part} aralıklı ötsün', 'let {part} beep', { part: one('Buzzer') }],
    ['light-breathe', '$light.pulse()', '{light} yavaşça parlayıp sönsün', 'let {light} fade in and out', { light: one('PWMLED', 'RGBLED') }, more],
    ['part-power', '$part.value = $value', '{part} gücünü {value} yap (0-1)', 'set the power of {part} to {value} (0 to 1)', { part: soft, value: number('0.5') }],
    ['part-by', '$part.value = $value', '{part} parçasını {value} değerine göre aç ya da kapat', 'switch {part} on or off by {value}', { part: one(...DRIVEN), value: any('True') }, more],
    ['light-color', '$light.color = ($r, $g, $b)', '{light}: kırmızı {r}, yeşil {g}, mavi {b} (0-1)', '{light}: red {r}, green {g}, blue {b} (0 to 1)', { light: one('RGBLED'), r: number('1'), g: number('0'), b: number('0') }],
    ['press-run', '$button.$when = $name', '{button} düğmesi {when} {name} fonksiyonunu çalıştır', 'run {name} when button {button} {when}', { button, when: PRESS, name: job('basildi', 'pressed') }, ZERO('Button')],
    ['press-do', '$button.$when = $what', '{button} düğmesi {when} {what} çalışsın', 'when button {button} {when}: {what}', { button: one('Button'), when: PRESS, what: code }, never],
    ['press-wait', '$button.$until()', '{button} düğmesine {until} bekle', 'wait until button {button} {until}', { button, until: pick('wait_for_press: basılana kadar | is pressed', 'wait_for_release: basılmayana kadar | is let go') }, ZERO('Button')],
    ['move-run', '$sensor.$when = $name', '{sensor} {when} {name} fonksiyonunu çalıştır', 'run {name} when {sensor} {when}', { sensor: motion, when: pick('when_motion: hareket görünce | sees a movement', 'when_no_motion: hareket bitince | sees no more movement'), name: job('hareket', 'moved') }],
    ['move-wait', '$sensor.wait_for_motion()', '{sensor} hareket görene kadar bekle', 'wait until {sensor} sees a movement', { sensor: motion }],
    ['servo-turned', '$servo.angle = $angle', '{servo} motorunu {angle} dereceye çevir', 'turn {servo} to {angle} degrees', { servo, angle: number('90') }],
    ['motor-go', '$motor.$way($speed)', '{motor} {way} dönsün, hızı {speed} (0-1)', 'let {motor} turn {way}, speed {speed} (0 to 1)', { motor, way: pick('forward: ileri | forwards', 'backward: geri | backwards'), speed: number('0.8') }],
    ['motor-go-full', '$motor.$way()', '{motor} {way}', '{motor} {way}', { motor, way: pick('forward: ileri dönsün | turns forwards', 'backward: geri dönsün | turns backwards', 'left: sola dönsün | turns left', 'right: sağa dönsün | turns right', 'stop: dursun | stops') }, more],
  ]),
  ...values('parts', 'large', [
    ['press-now', '$button.is_pressed', '{button} düğmesi basılı', 'button {button} is held down', { button }, { gives: 'truth', ...ZERO('Button') }],
    ['light-now', '$part.is_lit', '{part} yanıyor', '{part} is lit', { part: one(...LIGHTS) }, { gives: 'truth' }],
    ['part-active', '$part.is_active', '{part} açık', '{part} is on', { part: one(...DRIVEN, 'DigitalInputDevice', 'InputDevice', 'LineSensor', 'MotionSensor') }, { gives: 'truth', ...more }],
    ['move-now-seen', '$sensor.motion_detected', '{sensor} hareket görüyor', '{sensor} sees a movement', { sensor: motion }, { gives: 'truth' }],
    ['light-seen', '$sensor.light_detected', '{sensor} ışık görüyor', '{sensor} sees light', { sensor: one('LightSensor') }, { gives: 'truth' }],
    ['range-m', '$sensor.distance', '{sensor} ile ölçülen uzaklık (m)', 'distance measured by {sensor} (m)', { sensor: one('DistanceSensor') }, { gives: 'number' }],
    ['part-value', '$part.value', '{part} değeri (0-1)', 'value of {part} (0 to 1)', { part: one('MCP3008', 'MCP3208', 'MCP3004', 'MCP3002', 'LightSensor', 'PWMLED', 'PWMOutputDevice', 'DistanceSensor', 'LED', 'Button', 'RotaryEncoder') }, { gives: 'number' }],
    ['knob-steps', '$knob.steps', '{knob} düğmesinin adımı', 'steps of the knob {knob}', { knob: one('RotaryEncoder') }, { gives: 'number' }],
  ]),
  ...lines('time', 'pi', [['pause', ['pause()', 'signal.pause()'], 'burada bekle, olaylar çalışmayı sürdürsün', 'wait here and let the events go on', undefined, { from: 'signal.pause' }]]),

  // ---- RPi.GPIO: the pins by number, as in Arduino
  ...lines('pins', 'pi', [
    ['gpio-names', 'GPIO.setmode(GPIO.$how)', 'pinler {how} ile yazılsın', 'write pins with {how}', { how: pick('BCM: GPIO numarası | their GPIO number', 'BOARD: sıradaki yeri | their place in the row') }, { ...more, ...GPIO }],
    ['gpio-pull', 'GPIO.setup($pin, GPIO.IN, pull_up_down=GPIO.$pull)', '{pin} pini {pull} olsun', 'use pin {pin} as {pull}', { pin: pin('digital', '4'), pull: pick('PUD_UP: giriş (boşken HIGH) | an input (HIGH when open)', 'PUD_DOWN: giriş (boşken LOW) | an input (LOW when open)') }, { ...more, ...GPIO }],
    ['gpio-use', 'GPIO.setup($pin, GPIO.$mode)', '{pin} pini {mode} olsun', 'use pin {pin} as {mode}', { pin: pin('digital', '17'), mode: pick('OUT: çıkış | an output', 'IN: giriş | an input') }, { ...more, ...GPIO }],
    ['gpio-write', 'GPIO.output($pin, $level)', '{pin} pinini {level} yap', 'set pin {pin} {level}', { pin: pin('digital', '17'), level: LEVEL }, { ...more, ...GPIO }],
    ['gpio-write-by', 'GPIO.output($pin, $value)', '{pin} pinini {value} değerine göre aç ya da kapat', 'set pin {pin} on or off by {value}', { pin: pin('digital', '17'), value: any('1 > 0') }, { ...more, ...GPIO }],
    ['gpio-power', '$name = GPIO.PWM($pin, $hz)', '{name}: {pin} pininin gücü ayarlanabilsin, {hz} Hz', '{name}: let the power of pin {pin} be set, {hz} Hz', { name: own('guc', 'power'), pin: pin('pwm', '18'), hz: number('100') }, { ...more, ...GPIO }],
    ['gpio-power-start', '$pwm.start($value)', '{pwm} başlasın, gücü {value} (0-100)', 'start {pwm} with the power {value} (0 to 100)', { pwm, value: number('50') }, more],
    ['gpio-power-set', '$pwm.ChangeDutyCycle($value)', '{pwm} gücünü {value} yap (0-100)', 'set the power of {pwm} to {value} (0 to 100)', { pwm, value: number('50') }, more],
    ['gpio-power-speed', '$pwm.ChangeFrequency($hz)', '{pwm}: {hz} Hz olsun', '{pwm}: make it {hz} Hz', { pwm, hz: { is: 'value', of: 'number', first: '440', look: 'tone' } }, more],
    ['gpio-power-stop', '$pwm.stop()', '{pwm} dursun', 'stop {pwm}', { pwm }, more],
    ['gpio-when', ['GPIO.add_event_detect($pin, GPIO.$edge, callback=$name, bouncetime=$ms)'], '{pin} pini {edge} {name} fonksiyonunu çalıştır, {ms} ms içinde bir kez', 'run {name} when pin {pin} {edge}, once in {ms} ms', { pin: pin('digital', '4'), edge: EDGE, name: job('pinDegisti', 'pin_changed', 'pin'), ms: number('200') }, { ...more, ...GPIO }],
    ['gpio-when-all', 'GPIO.add_event_detect($pin, GPIO.$edge, callback=$name)', '{pin} pini {edge} {name} fonksiyonunu çalıştır', 'run {name} when pin {pin} {edge}', { pin: pin('digital', '4'), edge: EDGE, name: job('pinDegisti', 'pin_changed', 'pin') }, never],
    ['gpio-wait', 'GPIO.wait_for_edge($pin, GPIO.$edge)', '{pin} pini {edge} sürdür, o zamana kadar bekle', 'wait until pin {pin} {edge}', { pin: pin('digital', '4'), edge: EDGE }, { ...more, ...GPIO }],
    ['gpio-quiet', 'GPIO.setwarnings($on)', 'pin uyarıları gösterilsin: {on}', 'show warnings about pins: {on}', { on: pickOr('False: hayır | no', 'True: evet | yes') }, never],
    ['gpio-end', 'GPIO.cleanup()', 'bütün pinleri bırak', 'let go of all pins', undefined, { ...more, ...GPIO }],
  ]),
  ...values('pins', 'pi', [
    ['gpio-read', 'GPIO.input($pin)', '{pin} pininin durumu', 'state of pin {pin}', { pin: pin('digital', '4') }, { gives: 'number', ...more, ...GPIO }],
    ['gpio-low', 'not GPIO.input($pin)', '{pin} pini LOW', 'pin {pin} is LOW', { pin: pin('digital', '4') }, { gives: 'truth', ...never }],
    ['gpio-level', 'GPIO.$level', '{level}', '{level}', { level: pick('HIGH: HIGH | HIGH', 'LOW: LOW | LOW') }, { gives: 'number', ...never }],
  ]),

  // ---- Clock and files
  ...values('time', 'pi', [
    ['seconds-since', ['monotonic()', 'time.monotonic()'], 'açılıştan beri geçen süre (saniye)', 'time since the start (seconds)', undefined, { gives: 'number', from: ['time.monotonic', 'time'] }],
    ['seconds-now', ['time()', 'time.time()'], '1970 yılından beri geçen süre (saniye)', 'time since the year 1970 (seconds)', undefined, { gives: 'number', ...more, from: ['time.time', 'time'] }],
    ['date-now', ['datetime.now()', 'datetime.datetime.now()'], 'şu anki tarih ve saat', 'date and time now', undefined, { ...more, from: 'datetime.datetime' }],
  ]),
  ...lines('store', 'all', [
    ['file-with', 'with open($path, $how) as $name:\n  ...', '{path} dosyasını {how} için aç, adı {name}', 'open the file {path} for {how}, called {name}', { path: words('veri.txt', 'data.txt'), how: HOW, name: own('dosya', 'file') }, more],
    ['file-read-with', 'with open($path) as $name:\n  ...', '{path} dosyasını okumak için aç, adı {name}', 'open the file {path} for reading, called {name}', { path: words('veri.txt', 'data.txt'), name: own('dosya', 'file') }, never],
    ['file-write', '$file.write($what)', '{file} dosyasına {what} yaz', 'write {what} into {file}', { file, what: words('Merhaba\\n', 'Hello\\n') }, more],
    ['file-shut', '$file.close()', '{file} dosyasını kapat', 'close {file}', { file }, more],
  ]),
  ...values('store', 'all', [
    ['file-all', '$file.read()', '{file} dosyasındakilerin hepsi', 'all that is in {file}', { file }, { gives: 'text', ...more }],
    ['file-line', '$file.readline()', '{file} dosyasındaki sonraki satır', 'next line of {file}', { file }, { gives: 'text', ...more }],
    ['file-open', 'open($path, $how)', '{path} dosyası, {how} için', 'the file {path} for {how}', { path: words('veri.txt', 'data.txt'), how: HOW }, never],
  ]),
];
