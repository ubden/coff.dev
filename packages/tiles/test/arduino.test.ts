import { describe, expect, it } from 'vitest';
import { change, KINDS, kindsFor, known, offered, read, sites, spoken, type Kind, type Sort, type Tree, type Written } from '../src/index.ts';
import { isObject } from '../src/classes.ts';
import { waysOf } from '../src/match.ts';
import { done } from './lessons.ts';

/** The words of Arduino programs as blocks, in both directions and both languages. */

const MADE = `#include <Servo.h>
enum State { WAITING, WORKING };
struct Point { int x; int y; };
Servo arm;
Servo legs[4];
DHT weather(4, DHT22);
Adafruit_SSD1306 screen(128, 64, &Wire, -1);
LiquidCrystal_I2C lcd(0x27, 16, 2);
Adafruit_NeoPixel strip(8, 6, NEO_GRB + NEO_KHZ800);
Stepper motor(2048, 8, 10, 9, 11);
AccelStepper runner(1, 3, 2);
RTC_DS3231 watch;
Preferences notes;
WebServer server(80);
HTTPClient http;
WiFiClient net;
PubSubClient mail(net);
Keypad keys(a, b, c, 4, 4);
File page;
HX711 scale;
JsonDocument doc;
int list[5];
int count = 0;
float warm = 0;
bool isOn = false;
String words = "";
char line[32];
void beat() {}
int twice(int x) { return x * 2; }
`;

/** The kind, the line, and the block in words. */
const LINES: readonly [string, string, string, string][] = [
  ['list-sized', 'int ages[3] = { 4, 7, 9 };', 'ages adında 3 yerli liste (tam sayı): 4, 7, 9', 'new list ages with 3 places (whole number): 4, 7, 9'],
  ['list-set', 'list[2] = 7;', 'list listesinin 2. yerine 7 koy (ilk yer 0)', 'put 7 in place 2 of list (the first is 0)'],
  ['list-fixed', 'const int PINS[] = { 2, 3, 4 };', 'PINS adında hiç değişmeyen liste (tam sayı): 2, 3, 4', 'list PINS that never changes (whole number): 2, 3, 4'],
  ['switch', 'switch (count) {\n    case 1:\n      break;\n  }', 'count hangisi?', 'which one is count?'],
  ['do-while', 'do {\n    count++;\n  } while (count < 3);', 'bir kez yap, count < (küçük) 3 olduğu sürece tekrarla', 'do once, and again while count < (less than) 3'],
  ['for-each', 'for (int n : list) {\n  }', 'list içindeki her n için', 'for each n in list'],
  ['repeat', 'for (int i = 0; i < 5; i++) {\n  }', '5 kez tekrarla (i sayar)', 'repeat 5 times (i counts)'],
  ['function-gives', 'int sum(int a, int b) {\n  return a + b;\n}', 'sum fonksiyonu (int a, int b), sonucu tam sayı', 'function sum (int a, int b) that gives a whole number'],
  ['function', 'void ring(int times) {\n}', 'ring fonksiyonu (int times)', 'function ring (int times)'],
  ['call', 'beat();', 'beat fonksiyonunu çalıştır', 'run beat'],
  ['return', 'return;', 'fonksiyonu burada bitir', 'end the function here'],
  ['interrupt-on', 'attachInterrupt(digitalPinToInterrupt(2), beat, FALLING);', '2 pini LOW olunca beat fonksiyonunu çalıştır', 'run beat when pin 2 goes LOW'],
  ['interrupt-off', 'detachInterrupt(digitalPinToInterrupt(2));', '2 pinini artık izleme', 'stop watching pin 2'],
  ['interrupts-stop', 'noInterrupts();', 'programın bölünmesine izin verme', 'do not let the program be interrupted'],
  ['tone', 'tone(8, 440);', '8 pininde 440 Hz ses başlat', 'start a tone of 440 Hz on pin 8'],
  ['tone-for', 'tone(8, 440, 200);', '8 pininde 440 Hz ses çal, 200 ms sürsün', 'play 440 Hz on pin 8 for 200 ms'],
  ['tone-stop', 'noTone(8);', '8 pinindeki sesi kes', 'stop the tone on pin 8'],
  ['shift-out', 'shiftOut(11, 13, MSBFIRST, count);', '11 pininden count değerini bit bit yolla (saat: 13, büyük bit önce)', 'send count bit by bit on pin 11 (clock: 13, large bit first)'],
  ['measure-bits', 'analogReadResolution(12);', 'ölçümler 12 bit olsun', 'measure with 12 bits'],
  ['power-bits', 'analogWriteResolution(10);', 'güç ayarı 10 bit olsun', 'set the power with 10 bits'],
  ['wire-begin', 'Wire.begin();', 'Wire hattını aç (I2C)', 'open the line Wire (I2C)'],
  ['wire-to', 'Wire.beginTransmission(0x68);', 'Wire: 0x68 adresine yazmaya başla', 'Wire: begin to write to address 0x68'],
  ['wire-write', 'Wire.write(5);', 'Wire: 5 yolla', 'Wire: send 5'],
  ['wire-end', 'Wire.endTransmission();', 'Wire: yazmayı bitir', 'Wire: finish writing'],
  ['wire-ask', 'Wire.requestFrom(0x68, 6);', 'Wire: 0x68 adresinden 6 bayt iste', 'Wire: ask address 0x68 for 6 bytes'],
  ['spi-begin', 'SPI.begin();', 'SPI hattını aç', 'open the line SPI'],
  ['spi-open', 'SPI.beginTransaction(SPISettings(1000000, MSBFIRST, SPI_MODE0));', 'SPI: 1000000 Hz ile konuşmaya başla (büyük bit önce, kip 0)', 'SPI: begin to talk at 1000000 Hz (large bit first, mode 0)'],
  ['eeprom-write', 'EEPROM.write(0, count);', 'EEPROM: 0. yere count sakla', 'EEPROM: keep count at place 0'],
  ['eeprom-put', 'EEPROM.put(0, warm);', 'EEPROM: 0. yerden başlayarak warm değerini sakla', 'EEPROM: keep warm from place 0 on'],
  ['box-open', 'notes.begin("game", false);', 'notes: “game” kutusunu aç, yazmak için', 'notes: open the box “game”, to write'],
  ['box-put', 'notes.putInt("best", count);', 'notes: count değerini “best” adıyla sakla (tam sayı)', 'notes: keep count as “best” (whole number)'],
  ['text-add', 'words += "a";', 'words sonuna “a” ekle', 'add “a” to the end of words'],
  ['text-trim', 'words.trim();', 'words yazısının iki ucundaki boşlukları sil', 'take the spaces off both ends of words'],
  ['text-case', 'words.toUpperCase();', 'words yazısını büyük harfe çevir', 'turn words into large letters'],
  ['text-replace', 'words.replace("a", "e");', 'words içindeki her “a” yerine “e” koy', 'put “e” for every “a” in words'],
  ['letters-form', 'snprintf(line, sizeof(line), "%d", count);', 'line içine “%d” biçiminde yaz: count', 'write into line in the form “%d”: count'],
  ['bit-write', 'bitWrite(count, 3, 1);', 'count sayısının 3. bitini (ilki 0) 1 yap', 'set bit 3 of count (the first is 0) to 1'],
  ['bit-change', 'bitSet(count, 2);', 'count sayısının 2. bitini (ilki 0) 1 yap', 'set bit 2 of count (the first is 0)'],
  ['bits-change', 'count |= 4;', 'count sayısının 4 bitlerini aç', 'switch on the bits 4 of count'],
  ['turn-over', 'isOn = !isOn;', 'isOn doğruysa yanlış, yanlışsa doğru yap', 'turn isOn over: true to false, false to true'],
  ['wifi-begin', 'WiFi.begin("Coff-WiFi", "12345678");', '“Coff-WiFi” adlı WiFi ağına bağlan, parola “12345678”', 'connect to the WiFi “Coff-WiFi” with the password “12345678”'],
  ['part-ready', 'server.begin();', 'server hazırlansın', 'get server ready'],
  ['server-work', 'server.handleClient();', 'server: gelen istekleri yanıtla', 'server: answer what is asked'],
  ['server-send', 'server.send(200, "text/plain", "Hi");', 'server: yanıt yolla: “Hi” (tür düz yazı, kod 200)', 'server: answer “Hi” (type plain text, code 200)'],
  ['page-begin-by', 'http.begin(net, "http://coff.dev");', 'http: net ile “http://coff.dev” adresini aç', 'http: open the address “http://coff.dev” through net'],
  ['page-end', 'http.end();', 'http: kapat', 'http: close it'],
  ['broker-send', 'mail.publish("room/lamp", "on");', 'mail: “room/lamp” konusuna “on” yolla', 'mail: send “on” to the topic “room/lamp”'],
  ['broker-hear', 'mail.subscribe("room/lamp");', 'mail: “room/lamp” konusunu dinle', 'mail: listen to the topic “room/lamp”'],
  ['servo-pin', 'arm.attach(9);', 'arm 9 pinine bağlı', 'arm is at pin 9'],
  ['servo-turn', 'arm.write(90);', 'arm 90 dereceye dönsün', 'turn arm to 90 degrees'],
  ['servo-turn', 'legs[2].write(45);', 'legs[2] 45 dereceye dönsün', 'turn legs[2] to 45 degrees'],
  ['screen-cursor', 'lcd.setCursor(0, 1);', 'lcd: yazı 0. sütun, 1. satırdan başlasın', 'lcd: write from column 0, row 1'],
  ['screen-write', 'lcd.print("Hi");', 'lcd: “Hi” yaz', 'write “Hi” on lcd'],
  ['letters-light', 'lcd.backlight();', 'lcd: arka ışığı yak', 'lcd: switch on the light behind it'],
  ['draw-line', 'screen.drawLine(0, 0, 60, 30, WHITE);', 'screen: x 0, y 0 noktasından x 60, y 30 noktasına WHITE çizgi çiz', 'screen: line from x 0, y 0 to x 60, y 30 in WHITE'],
  ['screen-size', 'screen.setTextSize(2);', 'screen: yazı 2 kat büyük olsun', 'screen: make letters 2 times as large'],
  ['screen-show', 'screen.display();', 'screen: çizilenleri göster', 'screen: show what was drawn'],
  ['strip-light', 'strip.setPixelColor(0, strip.Color(255, 80, 0));', 'strip: 0. ışık kırmızı 255, yeşil 80, mavi 0 olsun (ilki 0)', 'strip: light 0 red 255, green 80, blue 0 (the first is 0)'],
  ['strip-bright', 'strip.setBrightness(40);', 'strip: parlaklık 40 olsun (0-255)', 'strip: set the brightness to 40 (0 to 255)'],
  ['strip-show', 'strip.show();', 'strip: verilen renkleri göster', 'strip: show the colours that were given'],
  ['stepper-speed', 'motor.setSpeed(12);', 'motor dakikada 12 tur hızla dönsün', 'let motor make 12 turns per minute'],
  ['stepper-step', 'motor.step(512);', 'motor 512 adım atsın', 'let motor make 512 steps'],
  ['runner-to', 'runner.moveTo(1000);', 'runner 1000. adıma gitsin', 'send runner to step 1000'],
  ['runner-run', 'runner.run();', 'runner: hedefe doğru sıradaki adımı at', 'runner: make the next step to its goal'],
  ['clock-set-to', 'watch.adjust(DateTime(2027, 1, 2, 9, 30, 0));', 'watch ayarlansın: 2.1.2027, 9:30:0', 'set watch: 2027-1-2, 9:30:0'],
  ['line-write-line', 'page.println(count);', 'page: count yolla, alt satıra geç', 'send count through page and go to the next line'],
  ['file-close', 'page.close();', 'page: dosyayı kapat', 'page: close the file'],
  ['scale-zero', 'scale.tare();', 'scale sıfırlansın', 'set scale to zero'],
  ['struct', 'struct Ball { int x; };', 'Ball diye yeni bir tür, içinde:', 'a new type Ball, with:'],
  ['enum', 'enum Mood { HAPPY, SAD };', 'Mood seçenekleri: HAPPY, SAD', 'choices Mood: HAPPY, SAD'],
  ['random-seed', 'randomSeed(analogRead(A0));', 'rastgele sayıları A0 pininden ölçülen değer ile karıştır', 'shuffle the random numbers with value measured at pin A0'],
  ['line-open', 'Serial1.begin(9600);', 'Serial1 9600 hızıyla açılsın', 'open Serial1 at 9600'],
  ['page-begin', 'http.begin("http://coff.dev");', 'http: “http://coff.dev” adresini aç', 'http: open the address “http://coff.dev”'],
  ['json-set', 'doc["warm"] = 21;', 'doc: “warm” değeri 21 olsun', 'doc: make “warm” 21'],
  ['bits-move', 'count <<= 1;', 'count bitlerini 1 yer sola kaydır', 'move the bits of count by 1 to the left'],
  ['change', 'count++;', 'count değerini 1 artır', 'change count by 1'],
  ['set', 'isOn = true;', 'isOn değerini doğru yap', 'set isOn to true'],
  ['constant', 'const int LED = 9;', 'LED hep 9 olsun (tam sayı)', 'LED always stands for 9 (whole number)'],
  ['variable-new', 'long lastTime = 0;', 'lastTime adında değişken (büyük tam sayı), değeri 0', 'new variable lastTime (large whole number) with the value 0'],
  ['if', 'if (count > 3) {\n  }', 'eğer count > (büyük) 3 ise', 'if count > (more than) 3'],
  ['while', 'while (count < 3) {\n  }', 'count < (küçük) 3 olduğu sürece tekrarla', 'repeat while count < (less than) 3'],
  ['serial-begin', 'Serial.begin(9600);', 'seri ekranı 9600 hızında aç', 'open the serial monitor at 9600'],
  ['serial-line', 'Serial.println(count);', 'seri ekrana count yaz, alt satıra geç', 'print count and start a new line'],
  ['wait', 'delay(1000);', '1000 ms bekle', 'wait 1000 ms'],
  ['pin-mode', 'pinMode(2, INPUT_PULLUP);', '2 pini giriş (boşken HIGH) olsun', 'use pin 2 as an input (HIGH when open)'],
  ['pin-write', 'digitalWrite(13, HIGH);', '13 pinini açık (HIGH) yap', 'set pin 13 on (HIGH)'],
  ['analog-write', 'analogWrite(9, 128);', '9 pininin gücünü 128 yap (0-255)', 'set the power of pin 9 to 128 (0 to 255)'],
];
const VALUES: readonly [string, string, string, string][] = [
  ['list-item', 'list[2]', 'list listesinin 2. yeri (ilk yer 0)', 'place 2 of list (the first is 0)'],
  ['list-length', 'sizeof(list) / sizeof(list[0])', 'list listesinin uzunluğu', 'length of list'],
  ['call-value', 'twice(4)', 'twice fonksiyonunun verdiği 4', 'what twice gives 4'],
  ['pulse-in', 'pulseIn(7, HIGH)', '7 pini kaç µs HIGH kalıyor', 'how many µs pin 7 stays HIGH'],
  ['pulse-in-most', 'pulseIn(7, HIGH, 30000)', '7 pini kaç µs HIGH kalıyor, en çok 30000 µs bekle', 'how many µs pin 7 stays HIGH, wait 30000 µs at most'],
  ['shift-in', 'shiftIn(4, 5, MSBFIRST)', '4 pininden bit bit gelen sayı (saat: 5, büyük bit önce)', 'number that comes in bit by bit on pin 4 (clock: 5, large bit first)'],
  ['compare', 'digitalRead(2) == LOW', '2 pininin durumu = (eşit) LOW', 'state of pin 2 = (the same as) LOW'],
  ['math', 'analogRead(A0) * 5.0 / 1023', 'A0 pininden ölçülen değer × 5.0 ÷ 1023', 'value measured at pin A0 × 5.0 ÷ 1023'],
  ['constrain', 'constrain(count, 0, 100)', 'count, en az 0, en çok 100', 'count, at least 0, at most 100'],
  ['map', 'map(count, 0, 1023, 0, 255)', 'count değerini 0-1023 aralığından 0-255 aralığına çevir', 'turn count from 0 to 1023 into 0 to 255'],
  ['random', 'random(1, 7)', '1 ile 7 arasında rastgele sayı (7 hariç)', 'random number from 1 up to 7 (without 7)'],
  ['min-max', 'min(count, 9)', 'count ile 9 sayılarının küçüğü', 'the smaller of count and 9'],
  ['math-of', 'abs(count)', 'count değerinin eksi işaretsiz hali', 'positive value of count'],
  ['math-of', 'sqrt(count)', 'count değerinin karekökü', 'square root of count'],
  ['bit-read', 'bitRead(count, 3)', 'count sayısının 3. biti (ilki 0)', 'bit 3 of count (the first is 0)'],
  ['bits', 'count & 1', 'count & 1', 'count & 1'],
  ['bits', 'count << 2', 'count << 2', 'count << 2'],
  ['byte-of', 'highByte(count)', 'count sayısının üst baytı', 'the high byte of count'],
  ['wire-read', 'Wire.read()', 'Wire: gelen bayt', 'Wire: byte that came'],
  ['wire-waiting', 'Wire.available()', 'Wire: okunmayı bekleyen bayt sayısı', 'Wire: number of bytes that wait'],
  ['spi-swap', 'SPI.transfer(0x55)', 'SPI: 0x55 yollarken gelen bayt', 'SPI: byte that comes while 0x55 is sent'],
  ['eeprom-read', 'EEPROM.read(0)', 'EEPROM: 0. yerdeki bayt', 'EEPROM: byte at place 0'],
  ['box-get', 'notes.getInt("best", 0)', 'notes: “best” adıyla saklanan tam sayı (yoksa 0)', 'notes: whole number kept as “best” (or 0)'],
  ['text-of', 'String(count)', 'yazı olarak count', 'count as a text'],
  ['text-length', 'words.length()', 'words yazısının uzunluğu', 'length of words'],
  ['text-number', 'words.toInt()', 'words yazısındaki sayı', 'number in the text words'],
  ['text-find', 'words.indexOf(\',\')', 'words içinde , harfi kaçıncı yerde (ilk yer 0, yoksa -1)', 'place of the letter , in words (the first is 0, -1: not there)'],
  ['text-part', 'words.substring(0, 3)', 'words yazısının 0. yerinden 3. yerine kadarı (ilk yer 0)', 'part of words from place 0 up to 3 (the first is 0)'],
  ['text-is', 'words.startsWith("on")', 'words yazısı “on” ile başlıyor', 'words begins with “on”'],
  ['math', 'words + count', 'words + count', 'words + count'],
  ['wifi-there', 'WiFi.status() == WL_CONNECTED', 'WiFi bağlı', 'the WiFi is connected'],
  ['wifi-address', 'WiFi.localIP()', 'kartın ağ adresi (IP)', 'network address (IP) of the board'],
  ['server-word', 'server.arg("led")', 'server: adresteki “led” değeri', 'server: value of “led” in the address'],
  ['page-get', 'http.GET()', 'http: sayfayı isteyince gelen kod (200: tamam)', 'http: code that comes for the page (200: fine)'],
  ['page-text', 'http.getString()', 'http: gelen yazı', 'http: text that came'],
  ['broker-connected', 'mail.connected()', 'mail: bağlı', 'mail: connected'],
  ['servo-angle', 'arm.read()', 'arm kaç derecede', 'angle of arm'],
  ['part-read', 'weather.readTemperature()', 'weather: sıcaklık (°C)', 'weather: temperature (°C)'],
  ['part-read', 'weather.readHumidity()', 'weather: nem (%)', 'weather: humidity (%)'],
  ['strip-count', 'strip.numPixels()', 'strip: ışık sayısı', 'strip: number of lights'],
  ['clock-time', 'watch.now()', 'watch: şimdiki an', 'time that watch shows'],
  ['pad-key', 'keys.getKey()', 'keys: basılan tuş', 'key that was pressed on keys'],
  ['scale-read', 'scale.get_units(5)', 'scale: ağırlık (5 ölçümün ortası)', 'weight on scale (middle of 5 readings)'],
  ['line-came', 'page.available()', 'page: bir şey geldi', 'something came through page'],
  ['json-part', 'doc["warm"]', 'doc içindeki “warm”', '“warm” in doc'],
  ['choose', 'isOn ? 1 : 0', 'isOn ise 1, değilse 0', '1 if isOn, else 0'],
  ['math', 'millis() - count', 'açılıştan beri geçen süre (ms) − count', 'time since the start (ms) − count'],
  ['not', '!isOn', 'isOn değil', 'not isOn'],
  ['both', 'count > 3 && isOn', 'count > (büyük) 3 ve isOn', 'count > (more than) 3 and isOn'],
  ['letters-length', 'strlen(line)', 'line kaç harf', 'number of letters in line'],
  ['not-number', 'isnan(warm)', 'warm bir sayı değil', 'warm is not a number'],
  ['letter-is', 'isDigit(line[0])', 'line listesinin 0. yeri (ilk yer 0) bir rakam', 'place 0 of line (the first is 0) is a digit'],
];

const BEST: Readonly<Record<string, string>> = {
  'count++;': 'count += 1;',
  'EEPROM.write(0, count);': 'EEPROM.update(0, count);',
  'strip.setPixelColor(0, strip.Color(255, 80, 0));': 'strip.setPixelColor(0, 255, 80, 0);',
};

const isTop = (code: string): boolean => /^(?:int|long|const|void|struct|enum)\b/.test(code);
const around = (code: string, isValue: boolean): string => (isValue ? `${MADE}void loop() {\n  Serial.print(${code});\n}\n` : isTop(code) ? `${MADE}${code}\n` : `${MADE}void loop() {\n  ${code}\n}\n`);
const at = (tree: Tree, from: number, isValue: boolean) => [...sites(tree).values()].find(({ tile }) => tile.from === from && (tile.shape === 'value') === isValue)?.tile;
const flat = (code: string): string => code.replace(/\s+/g, '');

describe.each([['a line', LINES, false], ['a value', VALUES, true]] as const)('%s of a program', (_, rows, isValue) => {
  it.each(rows)('%s: %s', (kind, code, tr, en) => {
    const text = around(code, isValue);
    const tree = read(text, 'arduino');
    const tile = at(tree, text.lastIndexOf(code), isValue)!;
    expect(tile.kind).toBe(kind);
    expect([spoken(tree, tile, 'tr'), spoken(tree, tile, 'en')]).toEqual([tr, en]);

    // And back: the same block with the same things in its blanks writes the same line.
    const { shape, blanks = {} } = KINDS.find((k) => k.id === kind)!;
    const fields = Object.fromEntries(Object.entries(tile.fields).filter(([n]) => n in blanks).map(([n, f]) => [n, f.text]));
    const before = read(`${MADE}void loop() {\n${isValue ? '  Serial.print("");\n' : ''}}\n`, 'arduino');
    const loop = before.top.tiles.length - 1;
    const where = isValue ? { tile: `${loop}.0`, field: 'what' } : isTop(code) ? { into: '', at: loop } : { into: String(loop), at: 0 };
    const made = done(change(before, { do: 'insert', kind, at: where, fields }, 'en'));
    // What stands inside a bracket does not come along, and of several ways a new block takes the best one.
    const best = BEST[code] ?? code;
    expect(flat(made.text)).toContain(flat(shape === 'line' || isValue ? best : best.slice(0, best.indexOf('{') + 1)));
  });
});

/** Something of this class, as a program makes it. */
const withOne = (type: string, star = ''): string => `${type} ${star}thing;\n\nvoid setup() {\n}\n\nvoid loop() {\n}\n`;
const typed = KINDS.flatMap((kind) => {
  const blank = Object.entries(kind.blanks ?? {}).find(([, b]) => isObject(b) && b.types && !b.make);
  const [name, b] = blank ?? [];
  return kind.code.arduino && b?.is === 'name' ? [[kind.id, kind, name!, b.types![0]!] as const] : [];
});

/** Kinds whose blanks take no plain number or word. */
const PLAIN: Record<string, string> = {
  'new-web-server-with': 'WebServer part(address, 80);',
  minus: '-count',
  enum: 'enum State { WAITING };',
  'enum-plain': 'enum { WAITING };',
  'variables-new': 'int a, b;',
  constants: 'const int a = 1, b = 2;',
  'object-new': 'Motor left;',
  'object-with': 'Motor left(1);',
  'call-on': 'motor.turn(1);',
  'call-on-value': 'motor.place(1)',
  member: 'motor.speed',
};
const written = (w: Written | undefined): string => (typeof w === 'string' ? w : w?.arduino ?? w?.en ?? '');
const NAMED: Partial<Record<Sort, string>> = { variable: 'count', constant: 'LED', list: 'list', function: 'beat', object: 'thing' };

describe('every way to write a block', () => {
  it.each(KINDS.filter((k) => k.code.arduino).map((k) => [k.id, k] as const))('%s is known in all of them', (id, kind) => {
    for (const { code } of waysOf(kind, 'arduino')) {
      let type = '';
      const line = PLAIN[id] ?? code.replace('...', '').replace(/\$\$?([A-Za-z]\w*)/g, (_, name: string) => {
        const blank = kind.blanks![name]!;
        if (blank.is === 'choice') return written(blank.of[0]!.code);
        if (blank.is !== 'name') return written(blank.first) || '1';
        if (blank.like?.test('sensors_event_t') && !blank.like.test('int')) return 'moment';
        if (blank.like?.test('char') && !blank.like.test('int')) return 'letters';
        if (blank.types) type = blank.types[0]!;
        return blank.types ? 'thing' : blank.like?.test('String') && !blank.like.test('int') ? 'words' : NAMED[blank.of[0]!]!;
      });
      const isValue = kind.shape === 'value';
      const top = `#define LED 13\nint count = 0;\nint list[5];\nchar letters[20];\nString words;\nsensors_event_t moment;\nvoid beat() {}\n${type && `${type} ${code.includes('->') ? '*' : ''}thing;\n`}`;
      const inside = kind.shape !== 'arm' ? (isValue ? `beat(${line});` : line) : /^(?:case|default)/.test(line) ? `switch (count) { ${line} break; }` : `if (count) {} ${line}`;
      const text = kind.shape === 'event' || /^(?:#|enum|struct)/.test(line) ? `${top}${line}\n` : `${top}void loop() {\n  while (count) {\n    ${inside}\n  }\n}\n`;
      const found = [...sites(read(text, 'arduino')).values()].filter(({ tile }) => tile.from >= top.length).map(({ tile }) => tile.kind);
      expect(found, line).toContain(id);
    }
  });
});

describe('a block for an object of a library', () => {
  it.each(typed)('%s is there with such an object and reads back', (id, kind, name, type) => {
    // Some libraries hand out pointers.
    const text = withOne(type, [kind.code.arduino!].flat().some((w) => (typeof w === 'string' ? w : w.code).includes('->')) ? '*' : '');
    const tree = read(text, 'arduino');
    if (kind.offer !== 'never') expect(offered(tree).map((k) => k.id)).toContain(id);
    const isReady = Object.values(kind.blanks!).some((b) => b.is === 'name' && b.ready?.length);
    if (!isReady) expect(offered(read('void loop() {\n}\n', 'arduino')).map((k) => k.id)).not.toContain(id);
    for (const lang of ['tr', 'en'] as const) {
      const isValue = kind.shape === 'value';
      const from = read(isValue ? text.replace(/\}\n$/, '  x = 0;\n}\n') : text, 'arduino');
      const made = change(from, { do: 'insert', kind: id, at: isValue ? { tile: '2.0', field: 'value' } : { into: '2', at: 0 }, fields: { [name]: 'thing' } }, lang);
      // Some need a function or another object first, and say so.
      if (made.why) {
        expect(made.why[lang]).toMatch(/gerekir|needs/);
        continue;
      }
      const tile = [...sites(made.tree).values()].find((s) => s.tile.kind === id)?.tile;
      expect(tile?.fields[name]?.text, made.text).toBe('thing');
      expect(spoken(made.tree, tile!, lang)).toContain('thing');
    }
  });

  it('comes with its library when the program does not make it itself', () => {
    const needs = (id: string, text = 'void loop() {\n}\n') => done(change(read(text, 'arduino'), { do: 'insert', kind: id, at: { into: '0', at: 0 } }, 'en')).needs;
    expect(needs('eeprom-write')).toEqual({ include: ['EEPROM.h'] });
    expect(needs('wire-begin')).toEqual({ include: ['Wire.h'] });
    expect(needs('spi-begin')).toEqual({ include: ['SPI.h'] });
    expect(needs('remote-begin')).toEqual({ include: ['IRremote.h'] });
    expect(needs('pin-write')).toBeUndefined();
  });

  it('says what is missing when there is no such object', () => {
    expect(change(read('void loop() {\n}\n', 'arduino'), { do: 'insert', kind: 'servo-turn', at: { into: '0', at: 0 } }, 'en').why?.en).toBe('This block needs a Servo in the program first.');
  });
});

describe('an object of a program', () => {
  const having = (top: string, loop = ''): Tree => read(`${top}\nfloat x;\n\nvoid loop() {\n${loop}}\n`, 'arduino');
  const ids = (tree: Tree): string[] => offered(tree).map((k) => k.id);

  it('is only offered what its class can do', () => {
    const letters = ids(having('LiquidCrystal_I2C lcd(0x27, 16, 2);'));
    const dots = ids(having('Adafruit_SSD1306 screen(128, 64, &Wire, -1);'));
    expect(letters).toEqual(expect.arrayContaining(['screen-write', 'screen-cursor', 'letters-light']));
    for (const id of ['screen-size', 'screen-color', 'screen-place', 'draw-line']) expect(letters, id).not.toContain(id);
    expect(dots).toEqual(expect.arrayContaining(['screen-write', 'screen-place', 'screen-size', 'draw-line']));
    for (const id of ['screen-cursor', 'letters-light', 'letters-begin']) expect(dots, id).not.toContain(id);
  });

  it('is asked for what it measures, and for nothing else', () => {
    const made = done(change(having('BH1750 meter;', '  x = 0;\n'), { do: 'insert', kind: 'part-read', at: { tile: '2.0', field: 'value' } }, 'en'));
    expect(made.text).toContain('x = meter.readLightLevel();');
    const other = change(made.tree, { do: 'set', tile: '2.0:value', field: 'what', to: 'readHumidity' }, 'en');
    expect(other.why?.en).toBe('“meter” cannot do readHumidity(). Choose something else from the list.');
  });

  it('may be asked something odd already, and the other steps still work', () => {
    const odd = having('BH1750 meter;', '  x = meter.readHumidity();\n  delay(5);\n');
    expect(done(change(odd, { do: 'remove', tile: '2.1' }, 'en')).text).not.toContain('delay');
  });

  it('gets a function that takes what it hands over', () => {
    const run = (top: string, kind: string) => done(change(having(top), { do: 'insert', kind, at: { into: String(top.split('\n').length + 1), at: 0 } }, 'en')).text;
    expect(run('WebServer server(80);', 'server-run')).toMatch(/server\.on\("\/", showPage\);[^]*void showPage\(\) \{\n\}/);
    expect(run('WebServer server(80);\nvoid hello() {}\nvoid add(int a) {}', 'server-run')).toContain('server.on("/", hello);');
    expect(run('PubSubClient mail(net);\nvoid hello() {}', 'broker-when')).toMatch(/setCallback\(newsCame\);[^]*void newsCame\(char\* topic, byte\* data, unsigned int length\) \{/);
    expect(run('PubSubClient mail(net);\nvoid news(char* a, byte* b, unsigned int c) {}', 'broker-when')).toContain('mail.setCallback(news);');
  });
});

describe('the kinds for a class', () => {
  const ids = (type: string): string[] => kindsFor(type, 'arduino').map(([k]: readonly [Kind, string]) => k.id);

  it('are those that it can do', () => {
    expect(ids('Servo')).toEqual(expect.arrayContaining(['servo-turn', 'servo-pin', 'servo-angle']));
    expect(ids('Servo')).not.toContain('screen-write');
    // A character display has no lines and circles, a graphic one no light behind the letters.
    expect(ids('LiquidCrystal_I2C')).toContain('letters-light');
    expect(ids('LiquidCrystal_I2C')).not.toContain('draw-line');
    expect(ids('Adafruit_SSD1306')).toContain('draw-line');
    expect(ids('Adafruit_SSD1306')).not.toContain('letters-light');
  });

  it('only ask what it can measure', () => {
    const [kind] = kindsFor('BH1750', 'arduino').find(([k]) => k.id === 'part-read')!;
    const what = kind.blanks!.what!;
    expect(what.is === 'choice' && what.of.map((c) => c.code)).toEqual(['readLightLevel']);
  });

  it('are found for a line of code', () => {
    const turn = known('arm.write(45);', 'line', 'Servo arm;', 'arduino')!;
    expect([turn.kind.id, turn.fields]).toEqual(['servo-turn', { servo: 'arm', angle: '45' }]);
    expect(known('digitalRead(7) == LOW', 'value', '', 'arduino')?.kind.id).toBe('compare');
    expect(known('digitalWrite(7, HIGH);\ndelay(5);', 'line', '', 'arduino')).toBeUndefined();
  });
});

describe('numbers with a point', () => {
  const START = 'int a = 1;\nfloat warm = 2.5;\nvoid loop() {\n  a = a % 4;\n  int b = a / 4;\n}\n';

  it('do not go where only whole numbers work', () => {
    const tree = read(START, 'arduino');
    const set = (tile: string, to: string) => change(tree, { do: 'set', tile, field: 'b', to }, 'en');
    for (const to of ['warm', '2.5', 'sqrt(a)', '(a + warm)', 'Serial.parseFloat()']) {
      expect(set('2.0:value', to).why?.en, to).toBe('This only works with whole numbers, not with numbers that have a point.');
      expect(done(set('2.1:value', to)).text, to).toBe(START.replace('a / 4', `a / ${to}`));
    }
    expect(set('2.0:value', 'a * 2').why).toBeUndefined();
  });

  it('are no reason to refuse other steps in a program that has the fault already', () => {
    const odd = read(START.replace('a % 4', 'a % warm'), 'arduino');
    expect(change(odd, { do: 'set', tile: '2.1:value', field: 'b', to: '8' }, 'en').why).toBeUndefined();
    expect(done(change(odd, { do: 'set', tile: '2.0:value', field: 'b', to: '8' }, 'en')).text).toBe(START.replace('a % 4', 'a % 8'));
  });
});
