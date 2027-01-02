import { able, one } from './classes.ts';
import { any, more, never, number, pick, pickOr, pin, table, words } from './kind.ts';
import type { Kind } from './types.ts';

/** What a chip can do beside its plain pins: shifting bits, measuring finer, interrupts, sleeping, and the lines to other chips. */

const order = pick('MSBFIRST: büyük bit önce | large bit first', 'LSBFIRST: küçük bit önce | small bit first');
const ESP32 = ['esp32'];
const ESP = ['esp32', 'esp8266'];
const wire = one(able('beginTransmission'));
const spi = one(['SPIClass']);

export const CHIP: readonly Kind[] = [
  ...table('pins', [
    ['shift-out', 'shiftOut($data, $clock, $order, $value);', '{data} pininden {value} değerini bit bit yolla (saat: {clock}, {order})', 'send {value} bit by bit on pin {data} (clock: {clock}, {order})', { data: pin(), clock: pin(), order, value: number('0') }, more],
    ['shift-in', 'shiftIn($data, $clock, $order)', '{data} pininden bit bit gelen sayı (saat: {clock}, {order})', 'number that comes in bit by bit on pin {data} (clock: {clock}, {order})', { data: pin(), clock: pin(), order }, { gives: 'number', ...more }],
    ['measure-bits', 'analogReadResolution($bits);', 'ölçümler {bits} bit olsun', 'measure with {bits} bits', { bits: number('12') }, more],
    ['measure-volts', 'analogReadMilliVolts($pin)', '{pin} pinindeki gerilim (mV)', 'voltage at pin {pin} (mV)', { pin: pin('analog') }, { gives: 'number', chips: ESP32 }],
    ['measure-up-to', 'analogReference($ref);', 'ölçümün en büyüğü {ref} olsun', 'let measuring end at {ref}', { ref: pickOr('DEFAULT: kartın gerilimi | the voltage of the board', 'INTERNAL: çipin kendi gerilimi | the voltage inside of the chip', 'EXTERNAL: AREF pinindeki gerilim | the voltage at pin AREF') }, { offer: 'more', chips: ['avr'] }],
    ['measure-range', 'analogSetAttenuation($range);', 'ölçüm aralığı {range} olsun', 'measure in the range {range}', { range: pickOr('ADC_11db: geniş | wide', 'ADC_0db: dar | narrow') }, never],
    ['power-bits', 'analogWriteResolution($bits);', 'güç ayarı {bits} bit olsun', 'set the power with {bits} bits', { bits: number('10') }, { offer: 'more', chips: ['esp32', 'rp2040'] }],
    ['power-range', 'analogWriteRange($most);', 'güç en çok {most} olsun', 'let the power go up to {most}', { most: number('255') }, { offer: 'more', chips: ['esp8266', 'rp2040'] }],
    ['touch-read', 'touchRead($pin)', '{pin} pinine dokunma değeri', 'touch value of pin {pin}', { pin: pin('touch') }, { gives: 'number', chips: ESP32 }],
    ['volts-write', 'dacWrite($pin, $value);', '{pin} pininin gerilimini {value} yap (0-255)', 'set the voltage of pin {pin} to {value} (0 to 255)', { pin: pin('any'), value: number('128') }, { offer: 'more', chips: ESP32 }],
    ['power-on', 'ledcAttach($pin, $hz, $bits);', '{pin} pininin gücü ayarlanabilsin: {hz} Hz, {bits} bit', 'let the power of pin {pin} be set: {hz} Hz, {bits} bits', { pin: pin('pwm'), hz: number('5000'), bits: number('8') }, { offer: 'more', chips: ESP32 }],
    ['power-write', 'ledcWrite($pin, $value);', '{pin} pininin gücü {value} olsun', 'let the power of pin {pin} be {value}', { pin: pin('pwm'), value: number('128') }, { offer: 'more', chips: ESP32 }],
    ['power-tone', 'ledcWriteTone($pin, $hz);', '{pin} pininde {hz} Hz ses ver', 'sound {hz} Hz on pin {pin}', { pin: pin('pwm'), hz: number('440') }, { offer: 'more', chips: ESP32 }],
    ['color-light', ['rgbLedWrite($pin, $r, $g, $b);', 'neopixelWrite($pin, $r, $g, $b);'], '{pin} pinindeki renkli ışık: kırmızı {r}, yeşil {g}, mavi {b}', 'colour light on pin {pin}: red {r}, green {g}, blue {b}', { pin: pin(), r: number('0'), g: number('40'), b: number('80') }, { chips: ESP32 }],
    ['interrupt-number', 'digitalPinToInterrupt($pin)', '{pin} pininin kesmesi', 'interrupt of pin {pin}', { pin: pin('interrupt') }, { gives: 'number', ...never }],
    ['interrupts-stop', ['noInterrupts();', 'cli();'], 'programın bölünmesine izin verme', 'do not let the program be interrupted', undefined, more],
    ['interrupts-go', ['interrupts();', 'sei();'], 'program yeniden bölünebilsin', 'let the program be interrupted again', undefined, more],
  ]),
  ...table('time', [
    ['restart', 'ESP.restart();', 'kartı yeniden başlat', 'start the board again', undefined, { offer: 'more', chips: ESP }],
    ['wake-after', 'esp_sleep_enable_timer_wakeup($us);', 'uyursa {us} µs sonra uyansın', 'wake up {us} µs after going to sleep', { us: number('5000000') }, { offer: 'more', chips: ESP32 }],
    ['wake-by-pin', 'esp_sleep_enable_ext0_wakeup($pin, $level);', 'uyursa {pin} pini {level} olunca uyansın', 'wake up when pin {pin} goes {level}', { pin: any('GPIO_NUM_0'), level: pick('0: LOW | LOW', '1: HIGH | HIGH', 'LOW: LOW | LOW', 'HIGH: HIGH | HIGH') }, never],
    ['sleep', 'esp_deep_sleep_start();', 'derin uykuya geç', 'go into deep sleep', undefined, { offer: 'more', chips: ESP32 }],
    ['let-others', 'yield();', 'kartın öteki işlerine zaman ver', 'give the board time for its other work', undefined, more],
  ]),
  ...table('more', [
    ['wire-begin', '$wire.begin();', '{wire} hattını aç (I2C)', 'open the line {wire} (I2C)', { wire }],
    ['wire-begin-pins', '$wire.begin($sda, $scl);', '{wire} hattını aç (I2C), SDA {sda}, SCL {scl}', 'open the line {wire} (I2C), SDA {sda}, SCL {scl}', { wire, sda: number('21'), scl: number('22') }, { offer: 'more', chips: ESP }],
    ['wire-begin-as', '$wire.begin($address);', '{wire} hattında {address} adresiyle dinle (I2C)', 'listen on the line {wire} as address {address} (I2C)', { wire, address: number('8') }, more],
    ['wire-pin', '$wire.$how($pin);', '{wire} hattının {how} pini {pin} olsun', 'use pin {pin} as {how} of the line {wire}', { wire, how: pick('setSDA: SDA | SDA', 'setSCL: SCL | SCL'), pin: number('4') }, { offer: 'more', chips: ['rp2040'] }],
    ['wire-speed', '$wire.setClock($hz);', '{wire} hattının hızı {hz} Hz olsun', 'set the speed of {wire} to {hz} Hz', { wire, hz: number('400000') }, more],
    ['wire-to', '$wire.beginTransmission($address);', '{wire}: {address} adresine yazmaya başla', '{wire}: begin to write to address {address}', { wire, address: number('0x3C') }, more],
    ['wire-write', '$wire.write($value);', '{wire}: {value} yolla', '{wire}: send {value}', { wire, value: any('0') }, more],
    ['wire-end', ['$wire.endTransmission();', '$wire.endTransmission(true);'], '{wire}: yazmayı bitir', '{wire}: finish writing', { wire }, more],
    ['wire-pause', '$wire.endTransmission(false);', '{wire}: yazmayı bitir, hattı bırakma', '{wire}: finish writing, keep the line', { wire }, more],
    ['wire-answer', '$wire.endTransmission()', '{wire}: yazmayı bitirince gelen yanıt (0: tamam)', '{wire}: answer after writing (0: fine)', { wire }, { gives: 'number', ...more }],
    ['wire-ask', '$wire.requestFrom($address, $count);', '{wire}: {address} adresinden {count} bayt iste', '{wire}: ask address {address} for {count} bytes', { wire, address: number('0x68'), count: number('1') }, more],
    ['wire-asked', '$wire.requestFrom($address, $count)', '{wire}: {address} adresinden istenen {count} bayttan gelenler', '{wire}: how many of {count} bytes came from address {address}', { wire, address: number('0x68'), count: number('1') }, { gives: 'number', ...more }],
    ['wire-waiting', '$wire.available()', '{wire}: okunmayı bekleyen bayt sayısı', '{wire}: number of bytes that wait', { wire }, { gives: 'number', ...more }],
    ['wire-read', '$wire.read()', '{wire}: gelen bayt', '{wire}: byte that came', { wire }, { gives: 'number', ...more }],
    ['wire-when', '$wire.$when($name);', '{wire}: {when} {name} çalışsın', '{wire}: run {name} when {when}', { wire, when: pick('onReceive: bayt gelince | bytes come', 'onRequest: bir şey istenince | something is asked for'), name: { is: 'name', of: ['function', 'interrupt'], first: { tr: 'haberGeldi', en: 'newsCame' } } }, never],
    ['spi-begin', '$spi.begin();', '{spi} hattını aç', 'open the line {spi}', { spi }, more],
    ['spi-begin-pins', '$spi.begin($sck, $miso, $mosi);', '{spi} hattını aç: SCK {sck}, MISO {miso}, MOSI {mosi}', 'open the line {spi}: SCK {sck}, MISO {miso}, MOSI {mosi}', { spi, sck: number('18'), miso: number('19'), mosi: number('23') }, { offer: 'more', chips: ESP32 }],
    ['spi-begin-four', '$spi.begin($sck, $miso, $mosi, $cs);', '{spi} hattını aç: SCK {sck}, MISO {miso}, MOSI {mosi}, seçme {cs}', 'open the line {spi}: SCK {sck}, MISO {miso}, MOSI {mosi}, select {cs}', { spi, sck: number('18'), miso: number('19'), mosi: number('23'), cs: number('5') }, never],
    ['spi-pin', '$spi.$how($pin);', '{spi} hattının {how} pini {pin} olsun', 'use pin {pin} as {how} of the line {spi}', { spi, how: pick('setSCK: SCK | SCK', 'setTX: MOSI | MOSI', 'setRX: MISO | MISO', 'setCS: CS | CS'), pin: number('18') }, { offer: 'more', chips: ['rp2040'] }],
    ['spi-send', '$spi.transfer($value);', '{spi}: {value} yolla', '{spi}: send {value}', { spi, value: number('0') }, more],
    ['spi-swap', '$spi.transfer($value)', '{spi}: {value} yollarken gelen bayt', '{spi}: byte that comes while {value} is sent', { spi, value: number('0') }, { gives: 'number', ...more }],
    ['spi-open', '$spi.beginTransaction(SPISettings($hz, $order, $mode));', '{spi}: {hz} Hz ile konuşmaya başla ({order}, {mode})', '{spi}: begin to talk at {hz} Hz ({order}, {mode})', { spi, hz: number('1000000'), order, mode: pickOr('SPI_MODE0: kip 0 | mode 0', 'SPI_MODE1: kip 1 | mode 1', 'SPI_MODE2: kip 2 | mode 2', 'SPI_MODE3: kip 3 | mode 3') }, more],
    ['spi-close', '$spi.endTransaction();', '{spi}: konuşmayı bitir', '{spi}: finish talking', { spi }, more],
  ]),
  ...table('serial', [
    ['serial-form', 'Serial.printf($text, $$with);', 'seri ekrana {text} biçiminde yaz: {with}', 'print in the form {text}: {with}', { text: words('Değer: %d\\n', 'Value: %d\\n'), with: { is: 'values', first: '0' } }, { offer: 'more', chips: ['esp32', 'esp8266', 'rp2040'] }],
    ['serial-write', 'Serial.write($value);', 'seri ekrana {value} baytını yolla', 'send the byte {value} to the serial monitor', { value: any('65') }, more],
    ['serial-flush', 'Serial.flush();', 'seri ekrana yazılanlar gidene kadar bekle', 'wait until everything is printed', undefined, more],
    ['serial-patience', 'Serial.setTimeout($ms);', 'seri ekrandan gelecek yazıyı en çok {ms} ms bekle', 'wait {ms} ms at most for words from the serial monitor', { ms: number('100') }, more],
    ['serial-fraction', 'Serial.parseFloat()', 'seri ekrandan gelen ondalıklı sayı', 'number with a point from the serial monitor', undefined, { gives: 'number', ...more }],
    ['serial-text', 'Serial.readString()', 'seri ekrandan gelen bütün yazı', 'all the text from the serial monitor', undefined, { gives: 'text', ...more }],
    ['serial-next', 'Serial.peek()', 'seri ekrandan gelen ilk harf, sırada kalsın', 'first letter from the serial monitor, left in its place', undefined, { gives: 'number', ...more }],
    ['serial-skip', 'Serial.read();', 'seri ekrandan gelen bir harfi at', 'throw away one letter from the serial monitor', undefined, more],
    ['serial-there', 'Serial', 'seri ekran açık', 'the serial monitor is open', undefined, { gives: 'truth', ...more }],
  ]),
];
