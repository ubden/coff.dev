import { any, more, never, number, pick, pickOr, words } from '../kind.ts';
import type { Blank, Can, Kind, Way } from '../types.ts';
import { code, job, LEVEL, lines, one, own, several, values } from './kind.ts';

/** MicroPython: the pins of the board, its lines to other chips, and the modules for parts. The sentences are those of Arduino where the meaning is the same. */

const CLASS = /\b(Pin|ADC|PWM|SoftI2C|I2C|SoftSPI|SPI|UART|Timer|RTC|WDT|DAC|TouchPad|Signal)(?=[(.])/g;
/** The same for programs that write `machine.Pin`. */
const both = (...ways: string[]): string[] => [...ways, ...ways.map((w) => w.replace(CLASS, 'machine.$1'))];
const MACHINE = (...names: string[]): { from: string[] } => ({ from: names.map((n) => `machine.${n}`) });

/** A pin of the program. When there is none, the block brings one along: pin 2 is free on nearly every board. */
const aPin = (tr: string, en: string, how: string): Blank => ({ is: 'name', of: ['object'], types: ['Pin', 'Signal', 'ExtraPin'], first: { tr, en }, make: { python: `$name = Pin(2, ${how})` } });
const P = aPin('led', 'led', 'Pin.OUT');
const pinAt = (can: Can, first: string): Blank => ({ is: 'value', of: 'any', pin: can, first });
const out = pinAt('digital', '16');
const inner = pinAt('digital', '14');
const MODE = pickOr('Pin.OUT: çıkış | an output', 'Pin.IN: giriş | an input', 'Pin.OPEN_DRAIN: çıkış (yalnız LOW yapar) | an output (that only pulls LOW)');
/** The same choice in a program that writes `machine.Pin.OUT`. */
const also = (b: Blank): Blank => (b.is === 'choice' ? { ...b, of: b.of.map((c) => ({ ...c, also: [String(c.code).replace(/ /g, '').replace(/Pin/g, 'machine.Pin')] })) } : b);
const mode = also(MODE);
const pull = also(pickOr('Pin.PULL_UP: giriş (boşken HIGH) | an input (HIGH when open)', 'Pin.PULL_DOWN: giriş (boşken LOW) | an input (LOW when open)'));
const edge = also(pickOr('Pin.IRQ_FALLING: LOW olunca | goes LOW', 'Pin.IRQ_RISING: HIGH olunca | goes HIGH', 'Pin.IRQ_RISING | Pin.IRQ_FALLING: değişince | changes', 'Pin.IRQ_FALLING | Pin.IRQ_RISING: değişince | changes'));
const name = own('led');

const adc = one('ADC');
const pwm = one('PWM');
const hz: Blank = { is: 'value', of: 'number', first: '1000', look: 'tone' };
const wire = one('I2C', 'SoftI2C');
const spi = one('SPI', 'SoftSPI');
const uart = one('UART');
const address = number('0x3C');

/** `value(1)` is also written `on()` and `high()`. */
const onOff = (object: string): Way[] => [`${object}.value($level)`, ...(['on', 'high'] as const).map((w) => ({ code: `${object}.${w}()`, with: { level: '1' } })), ...(['off', 'low'] as const).map((w) => ({ code: `${object}.${w}()`, with: { level: '0' } }))];

const strip = one('NeoPixel');
const red = number('255');
const green = number('80');
const blue = number('0');

const screen = one('SSD1306_I2C', 'SSD1306_SPI', 'SH1106_I2C', 'SH1106_SPI', 'SH1107', 'SH1107_I2C', 'FrameBuffer', 'Matrix8x8', 'ST7735', 'ST7789', 'ILI9341');
const LIT = pickOr('1: yakarak | with lit dots', '0: söndürerek | with dark dots');
const at = { x: number('0'), y: number('0') };
const letters = one('I2cLcd', 'GpioLcd', 'LCD', 'I2cLcdPcf');
const digits = one('TM1637');
const servo = one('Servo');
const heat = one('DHT11', 'DHT22');
const warm = one('DS18X20');
const weather = one('BME280', 'BMP280');
const clock = one('DS1307', 'DS3231', 'RTC');
const motion = one('MPU6050');
const range = one('HCSR04');
const knob = one('RotaryIRQ');
const timer = one('Timer');
const wifi = one('WLAN');
const net = words('ev', 'home');
const secret = words('12345678', '12345678');

export const MACHINE_KINDS: readonly Kind[] = [
  // ---- Pins. A new block for a pin makes the pin as well, when the program has none.
  ...lines('pins', 'machine', [
    ['pin-out-at', both('$name = Pin($pin, Pin.OUT, value=$level)'), '{name}: {pin} pini çıkış olsun, başta {level}', '{name}: use pin {pin} as an output, {level} at first', { name, pin: out, level: LEVEL }, { ...more, ...MACHINE('Pin') }],
    ['pin-in', both('$name = Pin($pin, Pin.IN, $pull)'), '{name}: {pin} pini {pull} olsun', '{name}: use pin {pin} as {pull}', { name: own('dugme', 'button'), pin: inner, pull }, MACHINE('Pin')],
    ['pin-use', both('$name = Pin($pin, $mode)'), '{name}: {pin} pini {mode} olsun', '{name}: use pin {pin} as {mode}', { name, pin: out, mode }, MACHINE('Pin')],
    ['pin-plain', both('$name = Pin($pin)'), '{name}: {pin} pini', '{name}: pin {pin}', { name, pin: out }, never],
    ['pin-on', onOff('$pin'), '{pin} pinini {level} yap', 'set pin {pin} {level}', { pin: P, level: LEVEL }, MACHINE('Pin')],
    ['pin-over', ['$pin.toggle()', '$pin.value(not $pin.value())', '$pin.value(1 - $pin.value())', '$pin.value(not $pin())'], '{pin} pinini tersine çevir', 'switch pin {pin} over', { pin: P }, { ...MACHINE('Pin'), chips: ['rp2040', 'esp32'] }],
    ['pin-by', '$pin.value($value)', '{pin} pinini {value} değerine göre aç ya da kapat', 'set pin {pin} on or off by {value}', { pin: P, value: any('1 > 0') }, { ...more, ...MACHINE('Pin') }],
    ['pin-again', both('$pin.init($mode)'), '{pin} pini {mode} olsun', 'use pin {pin} as {mode}', { pin: P, mode }, never],
    ['pin-when', both('$pin.irq(handler=$name, trigger=$edge)', '$pin.irq($name, $edge)', '$pin.irq(trigger=$edge, handler=$name)'), '{pin} pini {edge} {name} fonksiyonunu çalıştır', 'run {name} when pin {pin} {edge}', { pin: P, name: job('pinDegisti', 'pin_changed', 'pin'), edge }, { ...more, ...MACHINE('Pin') }],
    ['measure-at', both('$name = ADC($pin)', '$name = ADC(Pin($pin))'), '{name}: {pin} pininde ölçüm yap', '{name}: measure at pin {pin}', { name: own('olcer', 'meter'), pin: pinAt('analog', '26') }, MACHINE('ADC')],
    ['measure-far', both('$adc.atten(ADC.$range)'), '{adc}: ölçüm aralığı {range} olsun', '{adc}: measure in the range {range}', { adc, range: pick('ATTN_11DB: geniş | wide', 'ATTN_6DB: orta | middle', 'ATTN_2_5DB: küçük | small', 'ATTN_0DB: dar | narrow') }, { ...more, chips: ['esp32'] }],
    ['measure-width', both('$adc.width(ADC.$bits)'), '{adc}: ölçümler {bits} olsun', '{adc}: measure with {bits}', { adc, bits: pick('WIDTH_12BIT: 12 bit | 12 bits', 'WIDTH_11BIT: 11 bit | 11 bits', 'WIDTH_10BIT: 10 bit | 10 bits', 'WIDTH_9BIT: 9 bit | 9 bits') }, never],
    ['power-at', both('$name = PWM(Pin($pin), freq=$hz)', '$name = PWM(Pin($pin), $hz)', '$name = PWM($pin, freq=$hz)'), '{name}: {pin} pininin gücü ayarlanabilsin, {hz} Hz', '{name}: let the power of pin {pin} be set, {hz} Hz', { name: own('guc', 'power'), pin: pinAt('pwm', '15'), hz }, MACHINE('Pin', 'PWM')],
    ['power-at-with', both('$name = PWM(Pin($pin), freq=$hz, duty_u16=$value)'), '{name}: {pin} pininin gücü ayarlanabilsin, {hz} Hz, başta {value} (0-65535)', '{name}: let the power of pin {pin} be set, {hz} Hz, {value} at first (0 to 65535)', { name: own('guc', 'power'), pin: pinAt('pwm', '15'), hz, value: number('0') }, never],
    ['power-plain', both('$name = PWM(Pin($pin))', '$name = PWM($pin)'), '{name}: {pin} pininin gücü ayarlanabilsin', '{name}: let the power of pin {pin} be set', { name: own('guc', 'power'), pin: pinAt('pwm', '15') }, never],
    ['power-set', '$pwm.duty_u16($value)', '{pwm} gücünü {value} yap (0-65535)', 'set the power of {pwm} to {value} (0 to 65535)', { pwm, value: number('32768') }],
    ['power-set-small', '$pwm.duty($value)', '{pwm} gücünü {value} yap (0-1023)', 'set the power of {pwm} to {value} (0 to 1023)', { pwm, value: number('512') }, never],
    ['power-speed', '$pwm.freq($hz)', '{pwm}: {hz} Hz olsun', '{pwm}: make it {hz} Hz', { pwm, hz: { is: 'value', of: 'number', first: '440', look: 'tone' } }],
    ['power-long', '$pwm.duty_ns($ns)', '{pwm} her turda {ns} ns açık kalsın', 'keep {pwm} on for {ns} ns in each round', { pwm, ns: number('1500000') }, more],
    ['power-off', '$pwm.deinit()', '{pwm} dursun', 'stop {pwm}', { pwm }, more],
    ['volts-set', '$dac.write($value)', '{dac} gerilimini {value} yap (0-255)', 'set the voltage of {dac} to {value} (0 to 255)', { dac: one('DAC'), value: number('128') }, more],
    ['timer-start', both('$timer.init(period=$ms, mode=Timer.$how, callback=$name)', '$timer.init(mode=Timer.$how, period=$ms, callback=$name)'), '{timer}: {ms} ms {how} {name} fonksiyonunu çalıştır', '{timer}: run {name} {how} {ms} ms', { timer, ms: number('1000'), how: pick('PERIODIC: arayla | every', 'ONE_SHOT: sonra bir kez | once after'), name: job('tik', 'tick', 'timer') }, more],
    ['timer-stop', '$timer.deinit()', '{timer} dursun', 'stop {timer}', { timer }, more],
  ]),
  ...values('pins', 'machine', [
    ['pin-state', ['$pin.value()', '$pin()'], '{pin} pininin durumu', 'state of pin {pin}', { pin: aPin('dugme', 'button', 'Pin.IN, Pin.PULL_UP') }, { gives: 'number', ...MACHINE('Pin') }],
    ['pin-state-low', ['not $pin.value()', 'not $pin()'], '{pin} pini LOW', 'pin {pin} is LOW', { pin: aPin('dugme', 'button', 'Pin.IN, Pin.PULL_UP') }, { gives: 'truth', ...never }],
    ['measured', '$adc.read_u16()', '{adc} ile ölçülen değer (0-65535)', 'value measured by {adc} (0 to 65535)', { adc }, { gives: 'number' }],
    ['measured-small', '$adc.read()', '{adc} ile ölçülen değer (ESP32: 0-4095, ESP8266: 0-1023)', 'value measured by {adc} (ESP32: 0 to 4095, ESP8266: 0 to 1023)', { adc }, { gives: 'number', ...never }],
    ['measured-volts', '$adc.read_uv()', '{adc} ile ölçülen gerilim (µV)', 'voltage measured by {adc} (µV)', { adc }, { gives: 'number', ...more }],
    ['touch-of', '$touch.read()', '{touch} dokunma değeri', 'touch value of {touch}', { touch: one('TouchPad') }, { gives: 'number', ...more }],
    ['pulse-of', ['time_pulse_us($pin, $level, $most)', 'machine.time_pulse_us($pin, $level, $most)'], '{pin} pini kaç µs {level} kalıyor, en çok {most} µs bekle', 'how many µs pin {pin} stays {level}, wait {most} µs at most', { pin: P, level: LEVEL, most: number('30000') }, { gives: 'number', ...more, ...MACHINE('time_pulse_us') }],
    ['pulse-of-any', ['time_pulse_us($pin, $level)', 'machine.time_pulse_us($pin, $level)'], '{pin} pini kaç µs {level} kalıyor', 'how many µs pin {pin} stays {level}', { pin: P, level: LEVEL }, { gives: 'number', ...never }],
    ['a-pin-out', both('Pin($pin, Pin.OUT, value=$level)'), '{pin} pini, çıkış, başta {level}', 'pin {pin} as an output, {level} at first', { pin: out, level: LEVEL }, never],
    ['a-pin-in', both('Pin($pin, Pin.IN, $pull)'), '{pin} pini, {pull}', 'pin {pin} as {pull}', { pin: inner, pull }, never],
    ['a-pin-use', both('Pin($pin, $mode)'), '{pin} pini, {mode}', 'pin {pin} as {mode}', { pin: out, mode }, never],
    ['a-pin', both('Pin($pin)'), '{pin} pini', 'pin {pin}', { pin: out }, never],
    ['a-meter', both('ADC($pin)', 'ADC(Pin($pin))'), '{pin} pininde ölçüm', 'a measurement at pin {pin}', { pin: pinAt('analog', '26') }, never],
    ['a-power', both('PWM(Pin($pin), freq=$hz)'), '{pin} pininin ayarlanan gücü, {hz} Hz', 'power of pin {pin} that can be set, {hz} Hz', { pin: pinAt('pwm', '15'), hz }, never],
  ]),

  // ---- Time
  ...lines('time', 'large', [['wait-seconds', ['sleep($s)', 'time.sleep($s)', 'utime.sleep($s)'], '{s} saniye bekle', 'wait {s} seconds', { s: number('1') }, { from: ['time.sleep', 'time'] }]]),
  ...lines('time', 'machine', [
    ['restart-board', ['reset()', 'machine.reset()'], 'kartı yeniden başlat', 'start the board again', undefined, { ...more, ...MACHINE('reset') }],
    ['sleep-deep', ['deepsleep($ms)', 'machine.deepsleep($ms)'], '{ms} ms derin uykuya geç, sonra baştan başla', 'go into deep sleep for {ms} ms, then start again', { ms: number('10000') }, { ...more, ...MACHINE('deepsleep') }],
    ['sleep-light', ['lightsleep($ms)', 'machine.lightsleep($ms)'], '{ms} ms hafif uykuya geç, sonra buradan sürdür', 'sleep lightly for {ms} ms, then go on here', { ms: number('1000') }, { ...more, ...MACHINE('lightsleep') }],
  ]),
  ...values('time', 'machine', [
    ['time-between', ['ticks_diff($to, $from)', 'time.ticks_diff($to, $from)', 'utime.ticks_diff($to, $from)'], '{from} anından {to} anına kadar geçen süre', 'time from {from} to {to}', { from: any('0'), to: any('ticks_ms()') }, { gives: 'number', from: ['time.ticks_diff', 'time.ticks_ms', 'time'] }],
    ['time-later', ['ticks_add($from, $ms)', 'time.ticks_add($from, $ms)'], '{from} anından {ms} sonrası', '{ms} after {from}', { from: any('ticks_ms()'), ms: number('1000') }, { gives: 'number', ...more, from: ['time.ticks_add', 'time.ticks_ms', 'time'] }],
  ]),

  // ---- Lines to other chips
  ...lines('more', 'machine', [
    ['wire-open', both('$name = I2C($unit, sda=Pin($sda), scl=Pin($scl))', '$name = I2C($unit, scl=Pin($scl), sda=Pin($sda))'), '{name} hattını aç (I2C {unit}), SDA {sda}, SCL {scl}', 'open the line {name} (I2C {unit}), SDA {sda}, SCL {scl}', { name: own('i2c'), unit: number('0'), sda: pinAt('digital', '4'), scl: pinAt('digital', '5') }, MACHINE('Pin', 'I2C')],
    ['wire-open-at', both('$name = I2C($unit, sda=Pin($sda), scl=Pin($scl), freq=$hz)', '$name = I2C($unit, scl=Pin($scl), sda=Pin($sda), freq=$hz)'), '{name} hattını aç (I2C {unit}), SDA {sda}, SCL {scl}, {hz} Hz', 'open the line {name} (I2C {unit}), SDA {sda}, SCL {scl}, {hz} Hz', { name: own('i2c'), unit: number('0'), sda: pinAt('digital', '4'), scl: pinAt('digital', '5'), hz: number('400000') }, { ...more, ...MACHINE('Pin', 'I2C') }],
    ['wire-open-any', both('$name = SoftI2C(sda=Pin($sda), scl=Pin($scl))', '$name = SoftI2C(scl=Pin($scl), sda=Pin($sda))'), '{name} hattını aç (I2C, her pinde olur), SDA {sda}, SCL {scl}', 'open the line {name} (I2C on any pins), SDA {sda}, SCL {scl}', { name: own('i2c'), sda: pinAt('digital', '4'), scl: pinAt('digital', '5') }, { ...more, ...MACHINE('Pin', 'SoftI2C') }],
    ['wire-send', '$wire.writeto($address, $bytes)', '{wire}: {address} adresine {bytes} yolla', '{wire}: send {bytes} to address {address}', { wire, address, bytes: any('bytes([0])') }, more],
    ['wire-send-at', '$wire.writeto_mem($address, $place, $bytes)', '{wire}: {address} adresinin {place}. yerine {bytes} yaz', '{wire}: write {bytes} into place {place} of address {address}', { wire, address, place: number('0'), bytes: any('bytes([0])') }, more],
    ['spi-out', '$spi.write($bytes)', '{spi}: {bytes} yolla', '{spi}: send {bytes}', { spi, bytes: any('bytes([0])') }, more],
    ['uart-out', '$uart.write($what)', '{uart} hattına {what} yaz', 'write {what} to the line {uart}', { uart, what: words('Merhaba\\n', 'Hello\\n') }, more],
  ]),
  ...values('more', 'machine', [
    ['wire-found', '$wire.scan()', '{wire} hattında bulunan adresler', 'addresses found on the line {wire}', { wire }, more],
    ['wire-take', '$wire.readfrom($address, $count)', '{wire}: {address} adresinden gelen {count} bayt', '{wire}: {count} bytes from address {address}', { wire, address, count: number('1') }, more],
    ['wire-take-at', '$wire.readfrom_mem($address, $place, $count)', '{wire}: {address} adresinin {place}. yerinden {count} bayt', '{wire}: {count} bytes from place {place} of address {address}', { wire, address, place: number('0'), count: number('1') }, more],
    ['a-wire', both('I2C($unit, sda=Pin($sda), scl=Pin($scl))', 'I2C($unit, scl=Pin($scl), sda=Pin($sda))'), 'I2C {unit} hattı, SDA {sda}, SCL {scl}', 'line I2C {unit}, SDA {sda}, SCL {scl}', { unit: number('0'), sda: pinAt('digital', '4'), scl: pinAt('digital', '5') }, never],
    ['a-wire-at', both('I2C($unit, sda=Pin($sda), scl=Pin($scl), freq=$hz)', 'I2C($unit, scl=Pin($scl), sda=Pin($sda), freq=$hz)'), 'I2C {unit} hattı, SDA {sda}, SCL {scl}, {hz} Hz', 'line I2C {unit}, SDA {sda}, SCL {scl}, {hz} Hz', { unit: number('0'), sda: pinAt('digital', '4'), scl: pinAt('digital', '5'), hz: number('400000') }, never],
    ['uart-waits', '$uart.any()', '{uart} hattında bekleyen bayt sayısı', 'number of bytes that wait on {uart}', { uart }, { gives: 'number', ...more }],
    ['uart-line', '$uart.readline()', '{uart} hattından gelen satır', 'line that came on {uart}', { uart }, more],
    ['uart-in', '$uart.read()', '{uart} hattından gelenlerin hepsi', 'all that came on {uart}', { uart }, more],
  ]),

  // ---- Parts with a module of their own
  ...lines('parts', 'machine', [
    ['strip-new', ['$name = NeoPixel(Pin($pin), $count)', '$name = NeoPixel($pin, $count)', '$name = neopixel.NeoPixel(Pin($pin), $count)', '$name = neopixel.NeoPixel(machine.Pin($pin), $count)'], '{name}: {pin} pininde {count} renkli ışık', '{name}: {count} colour lights on pin {pin}', { name: own('isiklar', 'lights'), pin: pinAt('digital', '16'), count: number('8') }, { from: ['neopixel.NeoPixel', 'machine.Pin'] }],
  ]),
  ...lines('parts', 'small', [
    ['strip-set', '$strip[$i] = ($red, $green, $blue)', '{strip}: {i}. ışık kırmızı {red}, yeşil {green}, mavi {blue} olsun (ilki 0)', '{strip}: light {i} red {red}, green {green}, blue {blue} (the first is 0)', { strip, i: number('0'), red, green, blue }],
    ['strip-set-in', '$strip[$i] = $color', '{strip}: {i}. ışık {color} olsun (ilki 0)', '{strip}: light {i} in {color} (the first is 0)', { strip, i: number('0'), color: any('(255, 80, 0)') }, more],
    ['strip-all', '$strip.fill(($red, $green, $blue))', '{strip}: hepsi kırmızı {red}, yeşil {green}, mavi {blue} olsun', '{strip}: all of them red {red}, green {green}, blue {blue}', { strip, red, green, blue }],
    ['strip-all-in', '$strip.fill($color)', '{strip}: hepsi {color} olsun', '{strip}: all of them in {color}', { strip, color: any('(0, 0, 0)') }, more],
    ['strip-go', ['$strip.write()', '$strip.show()'], '{strip}: verilen renkleri göster', '{strip}: show the colours that were given', { strip }],
  ]),
  ...lines('parts', 'large', [
    ['draw-text', ['$screen.text($text, $x, $y)', { code: '$screen.text($text, $x, $y, $how)', with: {} }], '{screen}: x {x}, y {y} noktasına {text} yaz', '{screen}: write {text} at x {x}, y {y}', { screen, text: words('Merhaba', 'Hello'), ...at, how: LIT }],
    ['draw-go', '$screen.show()', '{screen}: çizilenleri göster', '{screen}: show what was drawn', { screen }],
    ['draw-wipe', '$screen.fill(0)', '{screen} ekranının resmini sil', 'wipe the picture of {screen}', { screen }],
    ['draw-fill', '$screen.fill($color)', '{screen}: her yeri {color} ile boya', '{screen}: paint all of it in {color}', { screen, color: number('1') }, more],
    ['draw-point', '$screen.pixel($x, $y, $how)', '{screen}: x {x}, y {y} noktasını {how} çiz', '{screen}: draw the dot x {x}, y {y} {how}', { screen, ...at, how: LIT }, more],
    ['draw-stroke', '$screen.line($x, $y, $x2, $y2, $how)', '{screen}: x {x}, y {y} noktasından x {x2}, y {y2} noktasına {how} çizgi çiz', '{screen}: draw a line from x {x}, y {y} to x {x2}, y {y2} {how}', { screen, ...at, x2: number('40'), y2: number('20'), how: LIT }],
    ['draw-right', '$screen.hline($x, $y, $w, $how)', '{screen}: x {x}, y {y} noktasından sağa {w} nokta {how} çizgi çiz', '{screen}: draw a line from x {x}, y {y} to the right, {w} dots, {how}', { screen, ...at, w: number('40'), how: LIT }, more],
    ['draw-under', '$screen.vline($x, $y, $h, $how)', '{screen}: x {x}, y {y} noktasından aşağı {h} nokta {how} çizgi çiz', '{screen}: draw a line from x {x}, y {y} down, {h} dots, {how}', { screen, ...at, h: number('20'), how: LIT }, more],
    ['draw-frame', '$screen.$shape($x, $y, $w, $h, $how)', '{screen}: {how} {shape} dikdörtgen çiz, x {x}, y {y}, eni {w}, boyu {h}', '{screen}: draw a {shape} rectangle at x {x}, y {y}, {w} wide, {h} high, {how}', { screen, shape: pick('fill_rect: dolu | filled', 'rect: boş | empty'), x: number('10'), y: number('10'), w: number('40'), h: number('20'), how: LIT }],
    ['letters-new', ['$name = I2cLcd($wire, $address, $rows, $columns)'], '{name}: yazı ekranı, {wire} hattında {address} adresinde, {rows} satır, {columns} sütun', '{name}: letter display on the line {wire} at address {address}, {rows} rows, {columns} columns', { name: own('ekran', 'lcd'), wire: any('i2c'), address: number('0x27'), rows: number('2'), columns: number('16') }, never],
    ['letters-at', '$screen.move_to($x, $y)', '{screen}: yazı {x}. sütun, {y}. satırdan başlasın', '{screen}: write from column {x}, row {y}', { screen: letters, ...at }],
    ['letters-put', '$screen.putstr($what)', '{screen} ekranına {what} yaz', 'write {what} on {screen}', { screen: letters, what: words('Merhaba', 'Hello') }],
    ['letters-wipe', '$screen.clear()', '{screen} ekranını sil', 'clear {screen}', { screen: letters }],
    ['letters-lamp', '$screen.$how()', '{screen}: arka ışığı {how}', '{screen}: {how} the light behind it', { screen: letters, how: pick('backlight_on: yak | switch on', 'backlight_off: söndür | switch off') }, more],
    ['digits-put', '$digits.number($number)', '{digits} göstergesinde {number} sayısını göster', 'show the number {number} on {digits}', { digits, number: number('42') }],
    ['digits-time', '$digits.numbers($a, $b)', '{digits} göstergesinde {a}:{b} göster', 'show {a}:{b} on {digits}', { digits, a: number('12'), b: number('30') }, more],
    ['digits-words', '$digits.show($text)', '{digits} göstergesinde {text} göster', 'show {text} on {digits}', { digits, text: any('"    "') }, more],
    ['digits-light', '$digits.brightness($level)', '{digits} göstergesinin parlaklığı {level} olsun (0-7)', 'set the brightness of {digits} to {level} (0 to 7)', { digits, level: number('4') }, more],
    ['servo-to', '$servo.write_angle($angle)', '{servo} motorunu {angle} dereceye çevir', 'turn {servo} to {angle} degrees', { servo, angle: number('90') }],
    ['heat-measure', '$sensor.measure()', '{sensor} ile ölç', 'measure with {sensor}', { sensor: heat }],
    ['warm-measure', '$sensor.convert_temp()', '{sensor} ile ölçmeye başla (750 ms sürer)', 'begin to measure with {sensor} (it takes 750 ms)', { sensor: warm }],
  ]),
  ...values('parts', 'large', [
    ['heat-value', '$sensor.$what()', '{sensor} ile ölçülen {what}', '{what} measured by {sensor}', { sensor: heat, what: pick('temperature: sıcaklık (°C) | temperature (°C)', 'humidity: nem (%) | humidity (%)') }, { gives: 'number' }],
    ['warm-found', '$sensor.scan()', '{sensor} hattında bulunan sensörler', 'sensors found on the line {sensor}', { sensor: warm }],
    ['warm-value', '$sensor.read_temp($which)', '{which} sensörünün sıcaklığı (°C), hattı {sensor}', 'temperature of the sensor {which} on {sensor} (°C)', { sensor: warm, which: any('0') }, { gives: 'number' }],
    ['weather-all', '$sensor.values', '{sensor}: sıcaklık, basınç ve nem, yazı olarak', '{sensor}: temperature, pressure and humidity as texts', { sensor: one('BME280') }, more],
    ['weather-one', '$sensor.$what', '{sensor} ile ölçülen {what}', '{what} measured by {sensor}', { sensor: weather, what: pick('temperature: sıcaklık (°C) | temperature (°C)', 'pressure: basınç (Pa) | pressure (Pa)') }, { gives: 'number' }],
    ['clock-shows', '$clock.datetime()', '{clock} saatindeki tarih ve saat', 'date and time of {clock}', { clock }],
    ['motion-push', '$sensor.read_accel_data()', '{sensor} ile ölçülen ivme', 'push measured by {sensor}', { sensor: motion }],
    ['motion-spin', '$sensor.read_gyro_data()', '{sensor} ile ölçülen dönme hızı', 'turning measured by {sensor}', { sensor: motion }],
    ['range-cm', '$sensor.distance_cm()', '{sensor} ile ölçülen uzaklık (cm)', 'distance measured by {sensor} (cm)', { sensor: range }, { gives: 'number' }],
    ['knob-value', '$knob.value()', '{knob} düğmesinin değeri', 'value of the knob {knob}', { knob }, { gives: 'number' }],
  ]),

  // ---- WiFi
  ...lines('net', 'machine', [
    ['wifi-new', '$name = network.WLAN(network.$how)', '{name}: WiFi, işi {how}', '{name}: WiFi, its job: {how}', { name: own('wifi'), how: pick('STA_IF: bir ağa bağlan | join a network', 'AP_IF: kendi ağını kur | make its own network') }, { from: 'network', chips: ['esp32', 'esp8266', 'rp2040'] }],
    ['wifi-power', '$wifi.active($on)', '{wifi}: WiFi açık olsun: {on}', '{wifi}: switch the WiFi on: {on}', { wifi, on: pickOr('True: evet | yes', 'False: hayır | no') }],
    ['wifi-join', '$wifi.connect($net, $secret)', '{wifi}: {net} adlı ağa bağlan, parola {secret}', '{wifi}: connect to {net} with the password {secret}', { wifi, net, secret }],
    ['wifi-apart', '$wifi.disconnect()', '{wifi}: ağdan ayrıl', '{wifi}: leave the network', { wifi }, more],
  ]),
  ...values('net', 'machine', [
    ['wifi-joined', '$wifi.isconnected()', '{wifi}: WiFi bağlı', '{wifi}: the WiFi is connected', { wifi }, { gives: 'truth' }],
    ['wifi-number', '$wifi.ifconfig()[0]', '{wifi}: kartın ağ adresi (IP)', '{wifi}: network address of the board (IP)', { wifi }, { gives: 'text' }],
    ['wifi-around', '$wifi.scan()', '{wifi}: çevrede bulunan ağlar', '{wifi}: networks found around', { wifi }, more],
  ]),
];

/** What makes an object of any class, behind everything that knows the class. */
export const THINGS: readonly Kind[] = [
  ...values('data', 'all', [['object', '$type($$with)', 'yeni {type} {with}', 'new {type} {with}', { type: code, with: several() }, never]]),
  ...lines('data', 'all', [['object-alone', '$type($$with)', '{type} başlat {with}', 'start {type} {with}', { type: code, with: several() }, never]]),
  ...lines('functions', 'all', [['function-marked', '@$mark\ndef $name($$takes):\n  ...', '{name} fonksiyonu ({takes}), işareti {mark}', 'function {name} ({takes}), marked {mark}', { mark: code, name: own('yeniIs', 'newJob'), takes: several() }, never]]),
];
