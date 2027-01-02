import { able, one } from './classes.ts';
import { any, choices, more, never, number, pick, pickOr, printed, table, words } from './kind.ts';
import type { Kind } from './types.ts';

/** Displays, and lights that take a colour each. The same words count for all of them, whichever library draws. */

const hello = words('Merhaba', 'Hello');
const screen = one(able('setCursor', 'print'));
const drawn = one(able('drawPixel', 'print'));
const letters = one(able('createChar'));
/** Those that count in dots and not in letters. */
const dotted = one(able('setCursor', 'print').filter((t) => !able('createChar').includes(t)));
const lit = one(able('backlight'));
const u8 = one(able('drawStr'));
const shown = one(able('display', 'clearDisplay'));
const digits = one(['TM1637Display']);
const grid = one(['LedControl']);
const pack = one(able('writeDisplay'));
const strip = one(able('setPixelColor'));
const fast = one(['CFastLED']);
const buttons = one(['TM1638plus']);

/** The names of the colours are another word in each library, their colours are the same. */
const NAMED: readonly (readonly [string, string, string])[] = [['WHITE', 'beyaz', 'white'], ['BLACK', 'siyah', 'black'], ['RED', 'kırmızı', 'red'], ['GREEN', 'yeşil', 'green'], ['BLUE', 'mavi', 'blue'], ['YELLOW', 'sarı', 'yellow'], ['CYAN', 'camgöbeği', 'cyan'], ['MAGENTA', 'eflatun', 'magenta'], ['ORANGE', 'turuncu', 'orange']];
const TWO = NAMED.slice(0, 2);
const THREE = NAMED.slice(0, 3);
const COLORS: Readonly<Record<string, readonly (readonly [string, string, string])[]>> = { SSD1306_: TWO, SH110X_: TWO, SSD1327_: TWO, GxEPD_: THREE, EPD_: THREE, ST77XX_: NAMED, ST7735_: NAMED, ILI9341_: NAMED, GC9A01A_: NAMED, SSD1351_: NAMED, TFT_: NAMED, LED_: [['RED', 'kırmızı', 'red'], ['GREEN', 'yeşil', 'green'], ['YELLOW', 'sarı', 'yellow'], ['ON', 'yanık', 'on'], ['OFF', 'sönük', 'off']] };
const color = any('0xFFFF');

const n = number;
const at = { x: n('0'), y: n('0') };
const box = { x: n('10'), y: n('10'), w: n('40'), h: n('20') };
const s = { screen };
const d = { screen: drawn };

export const SCREENS: readonly Kind[] = [
  ...table('parts', [
    ['screen-cursor', '$screen.setCursor($x, $y);', '{screen}: yazı {x}. sütun, {y}. satırdan başlasın', '{screen}: write from column {x}, row {y}', { screen: letters, x: n('0'), y: n('0') }],
    ['screen-place', '$screen.setCursor($x, $y);', '{screen}: yazı x {x}, y {y} noktasından başlasın', '{screen}: write from the point x {x}, y {y}', { screen: dotted, ...at }],
    ['screen-write', '$screen.print($what);', '{screen}: {what} yaz', 'write {what} on {screen}', { ...s, what: printed('Merhaba', 'Hello') }],
    ['screen-line', '$screen.println($what);', '{screen}: {what} yaz, alt satıra geç', 'write {what} on {screen} and go to the next line', { ...s, what: printed('Merhaba', 'Hello') }, more],
    ['screen-write-digits', '$screen.print($what, $digits);', '{screen}: {what} yaz, biçimi {digits}', 'write {what} on {screen} in the form {digits}', { ...s, what: n('3.14159'), digits: n('1') }, more],
    ['screen-next', '$screen.println();', '{screen}: alt satıra geç', 'go to the next line on {screen}', s, more],
    ['screen-form', '$screen.printf($text, $$with);', '{screen}: {text} biçiminde yaz: {with}', 'write on {screen} in the form {text}: {with}', { ...s, text: words('Değer: %d', 'Value: %d'), with: { is: 'values', first: '0' } }, { ...more, chips: ['esp32', 'esp8266', 'rp2040'] }],
    ['screen-letter', '$screen.write($value);', '{screen}: {value} numaralı işareti yaz', 'write sign number {value} on {screen}', { ...s, value: any('0') }, more],
    ['screen-clear', ['$screen.clear();'], '{screen} silinsin', 'clear {screen}', { screen: letters }],
    ['screen-wipe', ['$screen.clearDisplay();', '$screen.clearBuffer();'], '{screen}: resmi sil', 'wipe the picture of {screen}', { screen: shown }],
    ['screen-show', '$screen.display();', '{screen}: çizilenleri göster', '{screen}: show what was drawn', { screen: one(able('display', 'drawPixel')) }],
    ['screen-size', '$screen.setTextSize($size);', '{screen}: yazı {size} kat büyük olsun', '{screen}: make letters {size} times as large', { ...s, size: n('2') }],
    ['screen-color', '$screen.setTextColor($color);', '{screen}: yazı rengi {color}', '{screen}: letters in {color}', { ...s, color }],
    ['screen-colors', '$screen.setTextColor($color, $back);', '{screen}: yazı rengi {color}, arkası {back}', '{screen}: letters in {color} on {back}', { ...s, color, back: any('0') }, more],
    ['screen-turn', '$screen.setRotation($turn);', '{screen}: resmi {turn} çeyrek tur döndür', '{screen}: turn the picture by {turn} quarters', { screen: one(able('setRotation')), turn: n('1') }, more],
    ['screen-font', '$screen.setFont($font);', '{screen}: yazı tipi {font}', '{screen}: use the letters {font}', { screen: one(able('setFont')), font: any('0') }, never],
    ['screen-wrap', '$screen.setTextWrap($on);', '{screen}: uzun yazı alt satıra geçsin: {on}', '{screen}: let long text go on below: {on}', { ...s, on: pickOr('false: hayır | no', 'true: evet | yes') }, more],
    ['screen-fill', '$screen.fillScreen($color);', '{screen} baştan başa {color} olsun', 'paint all of {screen} in {color}', { screen: one(able('fillScreen')), color }],
    ['draw-dot', '$screen.drawPixel($x, $y, $color);', '{screen}: x {x}, y {y} noktasına {color} nokta koy', '{screen}: dot at x {x}, y {y} in {color}', { ...d, ...at, color }, more],
    ['draw-line', '$screen.drawLine($x, $y, $x2, $y2, $color);', '{screen}: x {x}, y {y} noktasından x {x2}, y {y2} noktasına {color} çizgi çiz', '{screen}: line from x {x}, y {y} to x {x2}, y {y2} in {color}', { ...d, ...at, x2: n('40'), y2: n('20'), color }],
    ['draw-across', '$screen.drawFastHLine($x, $y, $w, $color);', '{screen}: x {x}, y {y} noktasından sağa {w} nokta {color} çizgi çiz', '{screen}: line from x {x}, y {y} to the right, {w} dots, in {color}', { ...d, ...at, w: n('40'), color }, more],
    ['draw-down', '$screen.drawFastVLine($x, $y, $h, $color);', '{screen}: x {x}, y {y} noktasından aşağı {h} nokta {color} çizgi çiz', '{screen}: line from x {x}, y {y} down, {h} dots, in {color}', { ...d, ...at, h: n('20'), color }, more],
    ['draw-box', '$screen.$how($x, $y, $w, $h, $color);', '{screen}: {how} dikdörtgen çiz, x {x}, y {y}, eni {w}, boyu {h}, renk {color}', '{screen}: {how} rectangle at x {x}, y {y}, {w} wide, {h} high, in {color}', { ...d, how: pick('fillRect: dolu | filled', 'drawRect: boş | empty'), ...box, color }],
    ['draw-round-box', '$screen.$how($x, $y, $w, $h, $r, $color);', '{screen}: köşeleri yuvarlak {how} dikdörtgen çiz, x {x}, y {y}, eni {w}, boyu {h}, köşe {r}, renk {color}', '{screen}: {how} rectangle with round corners at x {x}, y {y}, {w} wide, {h} high, corners {r}, in {color}', { ...d, how: pick('fillRoundRect: dolu | filled', 'drawRoundRect: boş | empty'), ...box, r: n('4'), color }, more],
    ['draw-circle', '$screen.$how($x, $y, $r, $color);', '{screen}: {how} daire çiz, ortası x {x}, y {y}, yarıçapı {r}, renk {color}', '{screen}: {how} circle around x {x}, y {y}, radius {r}, in {color}', { ...d, how: pick('fillCircle: dolu | filled', 'drawCircle: boş | empty'), x: n('30'), y: n('30'), r: n('10'), color }],
    ['draw-triangle', '$screen.$how($x, $y, $x2, $y2, $x3, $y3, $color);', '{screen}: {how} üçgen çiz, köşeleri {x},{y} ile {x2},{y2} ile {x3},{y3}, renk {color}', '{screen}: {how} triangle with corners {x},{y} and {x2},{y2} and {x3},{y3} in {color}', { ...d, how: pick('fillTriangle: dolu | filled', 'drawTriangle: boş | empty'), x: n('20'), y: n('0'), x2: n('0'), y2: n('30'), x3: n('40'), y3: n('30'), color }, more],
    ['draw-picture', ['$screen.drawBitmap($x, $y, $picture, $w, $h, $color);'], '{screen}: {picture} resmini çiz, x {x}, y {y}, eni {w}, boyu {h}, renk {color}', '{screen}: draw the picture {picture} at x {x}, y {y}, {w} wide, {h} high, in {color}', { ...d, picture: any('0'), ...at, w: n('16'), h: n('16'), color }, never],
    ['draw-photo', ['$screen.drawRGBBitmap($x, $y, $picture, $w, $h);'], '{screen}: {picture} resmini çiz, x {x}, y {y}, eni {w}, boyu {h}', '{screen}: draw the picture {picture} at x {x}, y {y}, {w} wide, {h} high', { ...d, picture: any('0'), ...at, w: n('16'), h: n('16') }, never],
    ['draw-measured', '$screen.getTextBounds($text, $x, $y, $left, $top, $w, $h);', '{screen}: {text} yazısı x {x}, y {y} noktasında ne kadar yer tutar: sol {left}, üst {top}, en {w}, boy {h}', '{screen}: room that {text} takes at x {x}, y {y}: left {left}, top {top}, width {w}, height {h}', { ...d, text: any('""'), ...at, left: any('0'), top: any('0'), w: any('0'), h: any('0') }, never],
    ['draw-mix', '$screen.color565($r, $g, $b)', 'renk: kırmızı {r}, yeşil {g}, mavi {b} ({screen})', 'colour: red {r}, green {g}, blue {b} ({screen})', { screen: one(able('color565')), r: n('255'), g: n('128'), b: n('0') }, { gives: 'number' }],
    ['screen-side', '$screen.$side()', '{screen}: {side}', '{side} of {screen}', { ...d, side: pick('width: eni | width', 'height: boyu | height') }, { gives: 'number', ...more }],
    ['screen-page', '$screen.firstPage();', '{screen}: resmi baştan çizmeye başla', '{screen}: begin to draw the picture', { screen: one(able('firstPage')) }, never],
    ['screen-page-next', '$screen.nextPage()', '{screen}: çizilecek bir parça daha var', '{screen}: there is another piece to draw', { screen: one(able('nextPage')) }, { gives: 'truth', ...never }],
    ['screen-sleep', '$screen.hibernate();', '{screen} uyusun', 'put {screen} to sleep', { screen: one(able('hibernate')) }, more],
    ['screen-begin', ['$screen.begin(SSD1306_SWITCHCAPVCC, $address);', '$screen.begin($address, true);'], '{screen} hazırlansın, adresi {address}', 'get {screen} ready at address {address}', { screen: one(able('display', 'drawPixel')), address: n('0x3C') }, never],
    ['screen-began', ['$screen.begin(SSD1306_SWITCHCAPVCC, $address)', '$screen.begin($address, true)'], '{screen} {address} adresinde hazır', '{screen} is ready at address {address}', { screen: one(able('display', 'drawPixel')), address: n('0x3C') }, { gives: 'truth', ...never }],
    ['screen-init-size', '$screen.init($w, $h);', '{screen} hazırlansın: eni {w}, boyu {h} nokta', 'get {screen} ready: {w} dots wide, {h} high', { ...d, w: n('240'), h: n('240') }, never],
    ['screen-init-glass', '$screen.initR($glass);', '{screen} hazırlansın, cam türü {glass}', 'get {screen} ready, glass {glass}', { screen: one(['Adafruit_ST7735']), glass: any('INITR_BLACKTAB') }, never],

    ['letters-begin', '$screen.begin($w, $h);', '{screen} hazırlansın: {w} sütun, {h} satır', 'get {screen} ready: {w} columns, {h} rows', { screen: letters, w: n('16'), h: n('2') }, more],
    ['letters-init', '$screen.init();', '{screen} hazırlansın', 'get {screen} ready', { screen: one(able('init', 'print')) }, more],
    ['letters-light', '$screen.$how();', '{screen}: arka ışığı {how}', '{screen}: {how} the light behind it', { screen: lit, how: pick('backlight: yak | switch on', 'noBacklight: söndür | switch off') }],
    ['letters-make', '$screen.createChar($place, $sign);', '{screen}: {sign} işaretini {place} numarayla kaydet', '{screen}: keep the sign {sign} as number {place}', { screen: letters, place: n('0'), sign: any('0') }, { offer: 'never' }],
    ['letters-move', '$screen.$how();', '{screen}: {how}', '{screen}: {how}', { screen: letters, how: pick('scrollDisplayLeft: yazıyı bir adım sola kaydır | move the text one step to the left', 'scrollDisplayRight: yazıyı bir adım sağa kaydır | move the text one step to the right', 'home: başa dön | go back to the start', 'cursor: imleci göster | show the cursor', 'noCursor: imleci gizle | hide the cursor', 'blink: imleç yanıp sönsün | let the cursor blink', 'noBlink: imleç yanıp sönmesin | stop the cursor from blinking', 'noDisplay: yazıyı gizle | hide the text', 'display: gizlenen yazıyı göster | show the hidden text') }, more],

    ['u8-text', ['$screen.drawStr($x, $y, $text);', '$screen.drawUTF8($x, $y, $text);'], '{screen}: x {x}, y {y} noktasına {text} yaz', '{screen}: write {text} at x {x}, y {y}', { screen: u8, x: n('0'), y: n('20'), text: hello }],
    ['u8-show', '$screen.sendBuffer();', '{screen}: çizilenleri göster', '{screen}: show what was drawn', { screen: u8 }],
    ['u8-box', '$screen.$how($x, $y, $w, $h);', '{screen}: {how} dikdörtgen çiz, x {x}, y {y}, eni {w}, boyu {h}', '{screen}: {how} rectangle at x {x}, y {y}, {w} wide, {h} high', { screen: u8, how: pick('drawBox: dolu | filled', 'drawFrame: boş | empty'), ...box }],
    ['u8-circle', '$screen.$how($x, $y, $r);', '{screen}: {how} daire çiz, ortası x {x}, y {y}, yarıçapı {r}', '{screen}: {how} circle around x {x}, y {y}, radius {r}', { screen: u8, how: pick('drawDisc: dolu | filled', 'drawCircle: boş | empty'), x: n('20'), y: n('20'), r: n('10') }, more],
    ['u8-line', '$screen.drawLine($x, $y, $x2, $y2);', '{screen}: x {x}, y {y} noktasından x {x2}, y {y2} noktasına çizgi çiz', '{screen}: line from x {x}, y {y} to x {x2}, y {y2}', { screen: u8, ...at, x2: n('40'), y2: n('20') }, more],
    ['u8-color', '$screen.setDrawColor($color);', '{screen}: {color}', '{screen}: {color}', { screen: u8, color: pickOr('1: noktaları yakarak çiz | draw with lit dots', '0: noktaları söndürerek çiz | draw with dark dots') }, more],

    ['digits-show', '$digits.showNumberDec($number);', '{digits}: {number} sayısını göster', 'show the number {number} on {digits}', { digits, number: n('42') }],
    ['digits-show-zeros', '$digits.showNumberDec($number, $zeros);', '{digits}: {number} sayısını göster, {zeros}', 'show the number {number} on {digits}, {zeros}', { digits, number: n('42'), zeros: pickOr('true: öndeki sıfırlarla | with zeros in front', 'false: sıfırsız | without zeros') }, more],
    ['digits-show-dots', '$digits.showNumberDecEx($number, $dots, $zeros);', '{digits}: {number} sayısını göster, {dots}, {zeros}', 'show the number {number} on {digits}, {dots}, {zeros}', { digits, number: n('1230'), dots: pickOr('0b01000000: iki noktayla | with a colon', '0x40: iki noktayla | with a colon', '0: noktasız | without dots'), zeros: pickOr('true: öndeki sıfırlarla | with zeros in front', 'false: sıfırsız | without zeros') }, more],
    ['digits-bright', '$digits.setBrightness($level);', '{digits}: parlaklık {level} olsun (0-7)', 'set the brightness of {digits} to {level} (0 to 7)', { digits, level: n('4') }],
    ['digits-clear', '$digits.clear();', '{digits} silinsin', 'clear {digits}', { digits }],
    ['digits-segments', '$digits.setSegments($segments);', '{digits}: {segments} çubuklarını yak', 'light the bars {segments} on {digits}', { digits, segments: any('0') }, never],

    ['grid-wake', '$grid.shutdown($which, $off);', '{grid}: {which}. ekran {off}', '{grid}: display {which} {off}', { grid, which: n('0'), off: pick('false: açılsın | on', 'true: kapansın | off') }, more],
    ['grid-bright', '$grid.setIntensity($which, $level);', '{grid}: {which}. ekranın parlaklığı {level} olsun (0-15)', '{grid}: set the brightness of display {which} to {level} (0 to 15)', { grid, which: n('0'), level: n('4') }],
    ['grid-clear', '$grid.clearDisplay($which);', '{grid}: {which}. ekranı sil', '{grid}: clear display {which}', { grid, which: n('0') }],
    ['grid-dot', '$grid.setLed($which, $row, $column, $on);', '{grid}: {which}. ekranda {row}. satır, {column}. sütundaki noktayı {on}', '{grid}: {on} the dot in row {row}, column {column} of display {which}', { grid, which: n('0'), row: n('2'), column: n('3'), on: pickOr('true: yak | light', 'false: söndür | darken') }],
    ['grid-row', '$grid.setRow($which, $row, $bits);', '{grid}: {which}. ekranın {row}. satırı {bits} olsun', '{grid}: set row {row} of display {which} to {bits}', { grid, which: n('0'), row: n('2'), bits: n('0b00111100') }, more],
    ['grid-digit', '$grid.setDigit($which, $place, $digit, $point);', '{grid}: {which}. ekranın {place}. hanesine {digit} yaz, {point}', '{grid}: write {digit} in place {place} of display {which}, {point}', { grid, which: n('0'), place: n('0'), digit: n('7'), point: pickOr('false: noktasız | without a point', 'true: noktalı | with a point') }],

    ['pack-show', '$pack.writeDisplay();', '{pack}: hazırlananı göster', '{pack}: show what was prepared', { pack }],
    ['pack-clear', '$pack.clear();', '{pack} silinsin', 'clear {pack}', { pack }],
    ['pack-begin', '$pack.begin($address);', '{pack} hazırlansın, adresi {address}', 'get {pack} ready at address {address}', { pack, address: n('0x70') }, more],
    ['pack-bright', '$pack.setBrightness($level);', '{pack}: parlaklık {level} olsun (0-15)', 'set the brightness of {pack} to {level} (0 to 15)', { pack, level: n('4') }, more],
    ['pack-number', '$pack.print($what);', '{pack}: {what} yaz', 'write {what} on {pack}', { pack, what: any('42') }],
    ['pack-digit', '$pack.writeDigitNum($place, $digit);', '{pack}: {place}. yerine {digit} yaz', 'write {digit} in place {place} of {pack}', { pack, place: n('0'), digit: n('7') }, more],
    ['pack-letter', '$pack.writeDigitAscii($place, $letter);', '{pack}: {place}. yerine {letter} harfini yaz', 'write the letter {letter} in place {place} of {pack}', { pack, place: n('0'), letter: any("'A'") }, more],
    ['pack-colon', '$pack.drawColon($on);', '{pack}: iki nokta yansın: {on}', '{pack}: light the colon: {on}', { pack, on: pickOr('true: evet | yes', 'false: hayır | no') }, more],

    ['strip-show', '$strip.show();', '{strip}: verilen renkleri göster', '{strip}: show the colours that were given', { strip }],
    ['strip-clear', '$strip.clear();', '{strip}: bütün renkleri sil', '{strip}: take all colours away', { strip }],
    ['strip-bright', '$strip.setBrightness($level);', '{strip}: parlaklık {level} olsun (0-255)', '{strip}: set the brightness to {level} (0 to 255)', { strip, level: n('60') }],
    ['strip-light', ['$strip.setPixelColor($i, $r, $g, $b);', '$strip.setPixelColor($i, $strip.Color($r, $g, $b));'], '{strip}: {i}. ışık kırmızı {r}, yeşil {g}, mavi {b} olsun (ilki 0)', '{strip}: light {i} red {r}, green {g}, blue {b} (the first is 0)', { strip, i: n('0'), r: n('255'), g: n('80'), b: n('0') }],
    ['strip-light-in', '$strip.setPixelColor($i, $color);', '{strip}: {i}. ışık {color} olsun (ilki 0)', '{strip}: light {i} in {color} (the first is 0)', { strip, i: n('0'), color: any('0') }, more],
    ['strip-fill', ['$strip.fill($strip.Color($r, $g, $b));'], '{strip}: hepsi kırmızı {r}, yeşil {g}, mavi {b} olsun', '{strip}: all of them red {r}, green {g}, blue {b}', { strip, r: n('0'), g: n('120'), b: n('255') }],
    ['strip-fill-in', '$strip.fill($color);', '{strip}: hepsi {color} olsun', '{strip}: all of them in {color}', { strip, color: any('0') }, more],
    ['strip-fill-some', '$strip.fill($color, $from, $count);', '{strip}: {from}. ışıktan başlayarak {count} tanesi {color} olsun', '{strip}: {count} lights from number {from} on in {color}', { strip, color: any('0'), from: n('0'), count: n('3') }, more],
    ['strip-mix', '$strip.Color($r, $g, $b)', 'renk: kırmızı {r}, yeşil {g}, mavi {b} ({strip})', 'colour: red {r}, green {g}, blue {b} ({strip})', { strip: one(able('Color')), r: n('255'), g: n('80'), b: n('0') }, { gives: 'number' }],
    ['strip-wheel', ['$strip.ColorHSV($hue)'], 'renk çemberinin {hue} yerindeki renk (0-65535, {strip})', 'colour at {hue} of the colour wheel (0 to 65535, {strip})', { strip: one(able('ColorHSV')), hue: n('0') }, { gives: 'number', ...more }],
    ['strip-wheel-full', ['$strip.ColorHSV($hue, $full, $bright)'], 'renk çemberinin {hue} yerindeki renk, doygunluk {full}, parlaklık {bright} ({strip})', 'colour at {hue} of the colour wheel, strength {full}, brightness {bright} ({strip})', { strip: one(able('ColorHSV')), hue: n('0'), full: n('255'), bright: n('255') }, { gives: 'number', ...more }],
    ['strip-rainbow', '$strip.rainbow();', '{strip}: gökkuşağı renkleri ver', '{strip}: the colours of a rainbow', { strip: one(able('rainbow')) }, more],
    ['strip-rainbow-from', '$strip.rainbow($hue);', '{strip}: renk çemberinin {hue} yerinden başlayan gökkuşağı (0-65535)', '{strip}: a rainbow that begins at {hue} of the colour wheel (0 to 65535)', { strip: one(able('rainbow')), hue: n('0') }, more],
    ['strip-count', '$strip.numPixels()', '{strip}: ışık sayısı', '{strip}: number of lights', { strip }, { gives: 'number', ...more }],
    ['strip-begin', '$strip.begin();', '{strip} hazırlansın', 'get {strip} ready', { strip }, more],
    ['fast-show', '$fast.show();', '{fast}: verilen renkleri göster', '{fast}: show the colours that were given', { fast }, more],
    ['fast-clear', '$fast.clear();', '{fast}: bütün renkleri sil', '{fast}: take all colours away', { fast }, more],
    ['fast-bright', '$fast.setBrightness($level);', '{fast}: parlaklık {level} olsun (0-255)', '{fast}: set the brightness to {level} (0 to 255)', { fast, level: n('60') }, more],
    ['fast-color', 'CRGB($r, $g, $b)', 'renk: kırmızı {r}, yeşil {g}, mavi {b}', 'colour: red {r}, green {g}, blue {b}', { r: n('255'), g: n('80'), b: n('0') }, never],
    ['fast-named', 'CRGB::$name', '{name}', '{name}', { name: pickOr(...NAMED.map(([code, tr, en]) => `${code[0]}${code.slice(1).toLowerCase()}: ${tr} | ${en}`)) }, never],

    ['board-light', '$buttons.setLED($i, $on);', '{buttons}: {i}. ışığı {on}', '{buttons}: switch light {i} {on}', { buttons, i: n('0'), on: pickOr('1: yak | on', '0: söndür | off') }],
    ['board-keys', '$buttons.readButtons()', '{buttons}: basılan düğmeler', '{buttons}: buttons that are pressed', { buttons }, { gives: 'number' }],
    ['board-text', '$buttons.displayText($text);', '{buttons}: {text} yaz', 'write {text} on {buttons}', { buttons, text: hello }],
    ['board-begin', '$buttons.displayBegin();', '{buttons} hazırlansın', 'get {buttons} ready', { buttons }, more],
  ]),
  ...Object.entries(COLORS).map(([front, names]): Kind => ({ id: `color-${front.replace(/_$/, '')}`, group: 'parts', shape: 'value', gives: 'number', say: { tr: '{color}', en: '{color}' }, blanks: { color: { is: 'choice', of: choices(...names.map(([code, tr, en]) => `${front}${code}: ${tr} | ${en}`)) } }, code: { arduino: '$color' }, offer: 'never' })),
];
