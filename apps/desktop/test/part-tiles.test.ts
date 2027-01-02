import { fitPart } from '@coff/project';
import { build } from '@coff/sketch';
import { change, extend, offered, read, sample, sites, spoken, tileOf, type Done, type Kind, type Speech, type Tree } from '@coff/tiles';
import { describe, expect, it } from 'vitest';
import { partOf, partTiles, weaveFor } from '../src/code/part-tiles.ts';
import type { Place } from '../src/code/types.ts';
import { blockOf, blocks } from './blocks-desk.ts';
import { desk, itemOf, lesson } from './code-links-place.ts';

/** What the parts on the desk can do, as blocks: offered by themselves, put in with all that they need, and known again in a program of somebody else. */

const UNO = 'arduino/uno-r3';
const PICO = 'raspberry-pi/pico';
const START = 'int x = 0;\n\nvoid setup() {\n}\n\nvoid loop() {\n  x = 0;\n}\n';

/** A part beside a board, with the wires that its guide asks for. Parts with legs stay without any. */
function beside(item: string, board = UNO, language: Place['language'] = 'arduino'): Place {
  return desk(board, { it: item }, fitPart(itemOf(item), itemOf(board)).wiring.map(([own, pin]): [string, string] => [`it.${own}`, `board.${pin}`]), language);
}
/** A step as the window makes it, with the lines that the block needs elsewhere. */
function put(tree: Tree, kind: string, at: { into: string; at: number } | { tile: string; field: string }, place: Place, lang: 'tr' | 'en' = 'en'): Done {
  const made = change(tree, { do: 'insert', kind, at }, lang);
  if (made.why) throw new Error(made.why.en);
  return made.needs ? extend(tree, made, weaveFor(tree.text, made.needs, place)) : made;
}
const own = (tree: Tree, uid = 'it'): Kind[] => offered(tree).filter((k) => partOf(k)?.uid === uid);
/** The blocks of a program that belong to parts: the part, and the block in words. */
function told(source: string, place: Place, lang: 'tr' | 'en' = 'en'): string[] {
  const tree = read(source, place.language as Speech, partTiles(source, place, lang));
  return [...sites(tree).values()].flatMap(({ tile }) => (partOf(tree.kinds.get(tile.kind)!) ? [spoken(tree, tile, lang)] : []));
}

/** The part, its first block, the block in words, and the lines that it writes. */
const PARTS: readonly [item: string, kind: string, tr: string, en: string, code: string][] = [
  ['generic/led-5mm', 'pin-write', 'Kırmızı LED yansın', 'turn on Red LED', 'digitalWrite(LED_PIN, HIGH);'],
  ['generic/led-rgb-5mm', 'color-0', 'Üç renkli LED: kırmızı 255, yeşil 80, mavi 0 (0-255)', 'Three-colour LED: red 255, green 80, blue 0 (0 to 255)', 'analogWrite(RED_PIN, 255);\nanalogWrite(GREEN_PIN, 80);\nanalogWrite(BLUE_PIN, 0);'],
  ['generic/traffic-light-module', 'pin-write', 'Trafik ışığı modülü G yansın', 'turn on Traffic light module G', 'digitalWrite(G_PIN, HIGH);'],
  ['generic/push-button-6mm', 'whenPressed-0', 'Düğme basılıysa', 'if Push button is pressed', 'if (digitalRead(BUTTON_PIN) == LOW) {\n}'],
  ['generic/reed-switch', 'whenPressed-0', 'Manyetik anahtar akımı geçiriyorsa', 'if Magnetic switch is closed', 'if (digitalRead(BUTTON_PIN) == LOW) {\n}'],
  ['generic/endstop-roller-module', 'whenPressed-0', 'Tekerlekli sınır anahtarı modülü basılıysa', 'if Limit switch module with roller is pressed', 'if (digitalRead(BUTTON_PIN) == LOW) {\n}'],
  ['generic/potentiometer', 'analog-read', 'Potansiyometre ölçümü (0-1023)', 'reading of Potentiometer (0 to 1023)', 'analogRead(KNOB_PIN)'],
  ['generic/water-level-sensor', 'analog-read', 'Su seviyesi sensörü ölçümü (0-1023)', 'reading of Water level sensor (0 to 1023)', 'analogRead(WATER_PIN)'],
  ['generic/mq-2-module', 'analog-read', 'Gaz ve duman sensörü ölçümü (0-1023)', 'reading of Gas and smoke sensor (0 to 1023)', 'analogRead(GAS_PIN)'],
  ['generic/joystick-ky-023', 'analog-read', 'Joystick VRx ölçümü (0-1023)', 'reading of Joystick VRx (0 to 1023)', 'analogRead(VRX_PIN)'],
  ['generic/rotary-encoder-ky-040', 'position-0', 'Döner kodlayıcı: ne kadar döndü', 'Rotary encoder: how far it was turned', 'knob.read() / 4'],
  ['generic/ttp223-touch-module', 'whenSensed-0', 'Dokunma sensörü bir şey algılarsa', 'if Touch sensor senses something', 'if (digitalRead(TOUCH_PIN) == HIGH) {\n}'],
  ['adafruit/at42qt1010-touch', 'whenSensed-0', 'Dokunma düğmesi bir şey algılarsa', 'if Touch button senses something', 'if (digitalRead(TOUCH_PIN) == HIGH) {\n}'],
  ['generic/hc-sr501', 'whenSensed-0', 'Hareket sensörü bir şey algılarsa', 'if Movement sensor senses something', 'if (digitalRead(MOTION_PIN) == HIGH) {\n}'],
  ['generic/flame-sensor-module', 'whenSensed-0', 'Alev sensörü bir şey algılarsa', 'if Flame sensor senses something', 'if (digitalRead(FLAME_PIN) == LOW) {\n}'],
  ['generic/buzzer-passive', 'tone-for', 'Buzzer 1000 Hz ses çalsın, 200 ms sürsün', 'play 1000 Hz on Buzzer for 200 ms', 'tone(BUZZER_PIN, 1000, 200);'],
  ['generic/buzzer-module-low-trigger', 'tone-for', 'Buzzer modülü 1000 Hz ses çalsın, 200 ms sürsün', 'play 1000 Hz on Buzzer module for 200 ms', 'tone(BUZZER_PIN, 1000, 200);'],
  ['generic/relay-module-5v-1', 'pin-write', 'Röle modülü açılsın', 'turn on Relay module', 'digitalWrite(RELAY_PIN, HIGH);'],
  ['generic/irf520-module', 'pin-write', 'MOSFET anahtar modülü açılsın', 'turn on MOSFET switch module', 'digitalWrite(OUT_PIN, HIGH);'],
  ['generic/l298n-module', 'forward-0', 'L298N motor sürücü Motor A ileri dönsün, gücü 200 (0-255)', 'turn L298N motor driver Motor A forwards with power 200 (0 to 255)', 'digitalWrite(IN1_PIN, HIGH);\ndigitalWrite(IN2_PIN, LOW);\nanalogWrite(ENA_PIN, 200);'],
  ['generic/uln2003-stepper-driver', 'stepper-step', 'Adım motoru sürücüsü 512 adım atsın', 'let Stepper motor driver make 512 steps', 'stepper.step(512);'],
  ['generic/a4988-stepstick', 'steps-0', 'A4988 200 adım atsın', 'let A4988 take 200 steps', 'stepper.move(200);\nstepper.runToPosition();'],
  ['generic/dht22-module', 'part-read', 'Nem ve sıcaklık modülü: sıcaklık (°C)', 'Humidity and temperature module: temperature (°C)', 'climate.readTemperature()'],
  ['generic/ds18b20-probe', 'temperature-0', 'Su geçirmez sıcaklık sondası: sıcaklığı oku', 'Waterproof temperature probe: read the temperature', 'thermometer.requestTemperatures();\nfloat degrees = thermometer.getTempCByIndex(0);'],
  ['generic/bme280-module', 'part-read', 'BME280 modülü: sıcaklık (°C)', 'BME280 module: temperature (°C)', 'weather.readTemperature()'],
  ['generic/gy-521', 'motion-0', 'İvme ve dönüş sensörü: ivmeyi oku', 'Motion and tilt sensor: read the acceleration', 'sensors_event_t accel, gyro, temp;\nmotion.getEvent(&accel, &gyro, &temp);\nfloat side = accel.acceleration.x;'],
  ['generic/gy-273', 'heading-0', 'Pusula modülü: hangi yöne baktığını oku (derece)', 'Compass module: read which way it points (degrees)', 'sensors_event_t event;\ncompass.getEvent(&event);\nfloat heading = atan2(event.magnetic.y, event.magnetic.x) * 180 / PI;'],
  ['generic/hc-sr04', 'distance-0', 'Mesafe sensörü: uzaklık (cm)', 'Distance sensor: distance (cm)', 'readDistance()'],
  ['generic/bh1750-gy-302', 'part-read', 'Işık şiddeti sensörü: ışık (lüks)', 'Light level sensor: light (lux)', 'lightMeter.readLightLevel()'],
  ['generic/tof050c', 'distance-0', 'Yakın mesafe ve ışık sensörü: uzaklık (cm)', 'Close distance and light sensor: distance (cm)', 'laser.readRange() / 10'],
  ['generic/tcs34725-module', 'colors-0', 'Renk sensörü modülü: kırmızı, yeşil ve mavi değerlerini oku', 'Colour sensor module: read the red, green and blue values', 'uint16_t red, green, blue, clear;\ncolorEye.getRawData(&red, &green, &blue, &clear);'],
  ['generic/max6675-module', 'part-read', 'Yüksek sıcaklık sensörü: sıcaklık (°C)', 'High temperature sensor: temperature (°C)', 'thermometer.readCelsius()'],
  ['generic/max30102-module', 'part-read', 'Nabız ve oksijen sensörü: kızılötesi ölçümü', 'Pulse and oxygen sensor: infrared reading', 'pulseEye.getIR()'],
  ['generic/ina219-module', 'part-read', 'INA219: akım (mA)', 'INA219: current (mA)', 'meter.getCurrent_mA()'],
  ['generic/ads1115-module', 'volts-of', 'Gerilim ölçer, 4 giriş, 16 bit: Gerilim ölçer, 4 giriş, 16 bit: 0. girişin ölçümü kaç volt', 'Voltage meter with 4 inputs, 16 bit: Voltage meter with 4 inputs, 16 bit: reading of input 0 in volts', 'meter.computeVolts(meter.readADC_SingleEnded(0))'],
  ['generic/hx711-module', 'scale-read', 'Tartı modülü: ağırlık (5 ölçümün ortası)', 'weight on Scale module (middle of 5 readings)', 'scale.get_units(5)'],
  ['generic/rfid-rc522', 'card-0', 'Kart okuyucu: kart gelirse', 'if a card comes to Card reader', 'if (reader.PICC_IsNewCardPresent() && reader.PICC_ReadCardSerial()) {\n}'],
  ['generic/microsd-module', 'writeFile-0', 'microSD kart modülü: karta bir satır yaz', 'microSD card module: write a line to the card', 'File file = SD.open("/log.txt", FILE_WRITE);\nfile.println("Hello");\nfile.close();'],
  ['generic/ds3231-zs-042', 'hour-0', 'Saat modülü: saati oku', 'Clock module: read the time', 'DateTime now = rtc.now();\nint hour = now.hour();'],
  ['generic/tm1637-4-digit', 'digits-show', 'Dört haneli sayı ekranı: 42 sayısını göster', 'show the number 42 on Four digit number display', 'digits.showNumberDec(42);'],
  ['generic/tm1638-led-key', 'board-text', 'TM1638: “Merhaba” yaz', 'write “Hello” on TM1638', 'panel.displayText("Hello");'],
  ['generic/max7219-8x8', 'grid-dot', '8x8 LED matris: 0. ekranda 2. satır, 3. sütundaki noktayı yak', '8x8 LED matrix: light the dot in row 2, column 3 of display 0', 'matrix.setLed(0, 2, 3, true);'],
  ['generic/lcd1602-i2c', 'write-0', 'LCD ekran 16x2: 0. sütun, 0. satıra “Merhaba” yaz (ilki 0)', 'LCD 16x2: write “Hello” at column 0, row 0 (the first is 0)', 'lcd.setCursor(0, 0);\nlcd.print("Hello");'],
  ['generic/lcd1602-parallel', 'write-0', 'LCD ekran 16x2, 16 pinli: 0. sütun, 0. satıra “Merhaba” yaz (ilki 0)', 'LCD 16x2 with 16 pins: write “Hello” at column 0, row 0 (the first is 0)', 'lcd.setCursor(0, 0);\nlcd.print("Hello");'],
  ['generic/ssd1306-128x64-i2c', 'write-0', 'OLED ekran: “Merhaba” yaz', 'OLED: write “Hello”', 'screen.clearDisplay();\nscreen.setTextSize(2);\nscreen.setCursor(0, 0);\nscreen.print("Hello");\nscreen.display();'],
  ['generic/st7789-ips-154', 'write-0', 'Kare renkli ekran: “Merhaba” yaz', 'Square colour display: write “Hello”', 'tft.setCursor(20, 110);\ntft.print("Hello");'],
  ['generic/ws2812-strip-30', 'color-0', 'Renkli ışık şeridi, metrede 30 ışık: kırmızı 0, yeşil 120, mavi 255 (0-255)', 'Colour light strip, 30 lights a metre: red 0, green 120, blue 255 (0 to 255)', 'lights.fill(lights.Color(0, 120, 255));\nlights.show();'],
  ['generic/pcf8574-module', 'outOn-0', '8 pinli çoğaltıcı modül, atlama uçlu: 0 numaralı uç açılsın', '8 pin expander module with jumpers: switch its pin 0 on', 'pins.write(0, HIGH);'],
  ['generic/mcp4725-module', 'halfVolts-0', 'Gerilim üreten çıkış: çıkış 2048 olsun (0-4095)', 'Output for a real voltage: set the output to 2048 (0 to 4095)', 'dac.setVoltage(2048, false);'],
  ['generic/ad9833-module', 'sine-0', 'Dalga üreteci saniyede 1000 dalga üretsin', 'let Wave generator make 1000 waves a second', 'wave.setFrequency(MD_AD9833::CHAN_0, 1000);\nwave.setMode(MD_AD9833::MODE_SINE);'],
  ['generic/w25q64-module', 'keep-0', 'W25Q64: 0. yere 42 sayısını yaz', 'W25Q64: write the number 42 into place 0', 'memory.eraseSector(0);\nmemory.writeByte(0, 42);'],
  ['generic/mpr121-module', 'padTouched-0', 'MPR121: 0 numaralı uca dokunulursa', 'if pad 0 of MPR121 is touched', 'if (pads.touched() & (1 << 0)) {\n}'],
  ['generic/paj7620-module', 'handUp-0', 'El hareketi sensörü: el yukarı giderse', 'if a hand moves up at Hand gesture sensor', 'if (handEye.readGesture() == GES_UP) {\n}'],
  ['generic/as5600-module', 'turned-0', 'Manyetik açı sensörü: kaç derece döndü', 'Magnetic angle sensor: degrees it was turned', 'wheel.readAngle() * AS5600_RAW_TO_DEGREES'],
  ['generic/neo-6m-gy-gps6mv2', 'place-0', 'GPS modülü: bulunduğu yeri oku', 'GPS module: read the place where it is', 'while (Serial.available()) {\n  gps.encode(Serial.read());\n}\nif (gps.location.isUpdated()) {\n  double north = gps.location.lat();\n  double east = gps.location.lng();\n}'],
  ['generic/ra-02-breakout', 'send-0', 'LoRa radyo modülü: “Merhaba” yolla', 'LoRa radio module: send “Hello”', 'LoRa.beginPacket();\nLoRa.print("Hello");\nLoRa.endPacket();'],
  ['generic/nrf24l01-module', 'take-0', '2,4 GHz radyo modülü: gelen sayıyı al', '2.4 GHz radio module: take the number that arrives', 'if (radio.available()) {\n  int number;\n  radio.read(&number, sizeof(number));\n}'],
  ['towerpro/sg90', 'servo-turn', 'Servo motor 90 dereceye dönsün', 'turn Servo motor to 90 degrees', 'arm.write(90);'],
  ['vishay/tsop38238', 'remote-0', 'Kızılötesi alıcı: kumandadan tuş gelince', 'Infrared receiver: when a key of the remote arrives', 'if (IrReceiver.decode()) {\n  int key = IrReceiver.decodedIRData.command;\n  IrReceiver.resume();\n}'],
  ['dfrobot/dfplayer-mini', 'player-play', 'MP3 çalar modülü: 1. şarkıyı çal', 'MP3 player module: play track 1', 'player.play(1);'],
  ['waveshare/epaper-154-module', 'write-0', 'E-kâğıt ekran: “Merhaba” yaz', 'E-paper display: write “Hello”', 'paper.firstPage();\ndo {\n  paper.fillScreen(GxEPD_WHITE);\n  paper.setCursor(10, 20);\n  paper.print("Hello");\n} while (paper.nextPage());'],
];

describe('the blocks of a part', () => {
  it.each(PARTS)('%s: %s', (item, id, tr, en, code) => {
    const place = beside(item);
    for (const lang of ['tr', 'en'] as const) {
      const tree = read(START, 'arduino', partTiles(START, place, lang));
      const kind = own(tree).find((k) => k.id === `part:it:${id}`)!;
      expect(kind.offer).toBeUndefined();
      const shown = sample(tree, kind, lang)!;
      expect(spoken(shown.tree, shown.tile, lang)).toBe(lang === 'tr' ? tr : en);
    }
    // All of its blocks can be put into a program. It builds, and they are known in it.
    const tree = read(START, 'arduino', partTiles(START, place, 'en'));
    for (const kind of own(tree)) {
      const isValue = kind.shape === 'value';
      const done = put(tree, kind.id, isValue ? { tile: '2.0', field: 'value' } : { into: '2', at: 1 }, place);
      const problem = build(done.text, place.item).problem?.text.en;
      // The time of a clock and a text are no number.
      if (!isValue || (kind.gives && kind.gives !== 'text')) expect(problem, done.text).toBeUndefined();
      const tile = tileOf(read(done.text, 'arduino', partTiles(done.text, place, 'en')), done.tile!);
      if (!kind.melts) expect(tile?.kind, done.text).toBe(kind.id);
      if (kind.id === `part:it:${id}`) expect(done.text.replace(/^ +/gm, '')).toContain(code.replace(/^ +/gm, ''));
    }
  });

  it('stand under the name of their part, and say that it has no wire', () => {
    const [kind] = partTiles(START, beside('generic/relay-module-5v-1'), 'en');
    expect(partOf(kind!)).toEqual({ uid: 'it', item: 'generic/relay-module-5v-1', name: { tr: 'Röle modülü', en: 'Relay module' } });
    const [loose] = partTiles(START, beside('generic/led-5mm'), 'en');
    expect(partOf(loose!)?.name).toEqual({ tr: 'Kırmızı LED (kablosu yok)', en: 'Red LED (no wire)' });
  });

  it('are there for what the board has itself', () => {
    const kinds = partTiles(START, desk(UNO, {}, []), 'en');
    expect(partOf(kinds[0]!)?.name.en).toBe('Light on the board');
    expect(told('void setup() {\n  pinMode(LED_BUILTIN, OUTPUT);\n}\n\nvoid loop() {\n  digitalWrite(13, LOW);\n}\n', desk(UNO, {}, []))).toEqual(['use the pin of Light on the board as an output', 'turn off Light on the board']);
  });

  it('bring their library, their object and their start along', () => {
    const place = beside('towerpro/sg90');
    const tree = read('void setup() {\n}\n\nvoid loop() {\n}\n', 'arduino', partTiles('', place, 'en'));
    expect(put(tree, 'part:it:servo-turn', { into: '1', at: 0 }, place).text).toBe(`#include <Servo.h>

const int SERVO_PIN = 3;
Servo arm;

void setup() {
  arm.attach(SERVO_PIN);
}

void loop() {
  arm.write(90);
}
`);
  });
});

describe('a program that is there already', () => {
  const place = desk(UNO, { lamp: 'generic/led-module-8-red', arm: 'towerpro/sg90', relay: 'generic/relay-module-5v-1' }, [['lamp.D1', 'board.D7'], ['lamp.COM', 'board.GND1'], ['arm.Signal', 'board.D9'], ['relay.IN', 'board.D4']]);

  it('is followed by its own names', () => {
    const source = `#include <Servo.h>
const byte ROLE = 4;
Servo gate;
void setup() {
  gate.attach(9);
  pinMode(ROLE, OUTPUT);
}
void loop() {
  gate.write(45);
  digitalWrite(ROLE, LOW);
  digitalWrite(7, HIGH);
  digitalWrite(8, HIGH);
}
`;
    const words = told(source, place);
    expect(words).toEqual(expect.arrayContaining(['turn Servo motor to 45 degrees', 'turn off Relay module']));
    expect(words.filter((w) => /^turn on/.test(w))).toHaveLength(1);
    // A new block speaks as the program does.
    const tree = read(source, 'arduino', partTiles(source, place, 'en'));
    expect(put(tree, 'part:arm:servo-turn', { into: '4', at: 0 }, place).text).toContain('void loop() {\n  gate.write(90);\n  gate.write(45);');
    expect(put(tree, 'part:relay:pin-write', { into: '4', at: 0 }, place).text).toContain('void loop() {\n  digitalWrite(ROLE, HIGH);\n  gate.write(45);');
  });

  it('lets a block change from one part to another', () => {
    const two = desk(UNO, { a: 'generic/relay-module-5v-1', b: 'generic/relay-module-5v-1' }, [['a.IN', 'board.D4'], ['b.IN', 'board.D5']]);
    const source = 'const int PUMP = 4;\nconst int FAN = 5;\nvoid setup() {\n  pinMode(PUMP, OUTPUT);\n  pinMode(FAN, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(PUMP, HIGH);\n}\n';
    const tree = read(source, 'arduino', partTiles(source, two, 'en'));
    const pin = [...sites(tree).values()].find(({ tile }) => tile.kind === 'part:a:pin-write')!;
    const blank = tree.kinds.get(pin.tile.kind)!.blanks!['pin']!;
    expect(blank.is === 'choice' && blank.of.map((c) => [c.code, c.say.en])).toEqual([['PUMP', 'Relay module 1'], ['FAN', 'Relay module 2']]);
    const done = change(tree, { do: 'set', tile: pin.tile.id, field: 'pin', to: 'FAN' }, 'en');
    if (done.why) throw new Error(done.why.en);
    expect(done.text).toBe(source.replace('digitalWrite(PUMP', 'digitalWrite(FAN'));
  });

  it('keeps its kinds while somebody writes, also with a bracket missing', () => {
    const source = 'void setup() {\n}\nvoid loop() {\n  digitalWrite(4, HIGH);\n}\n';
    const kinds = partTiles(source, place, 'en');
    expect(partTiles(source.replace('HIGH);', 'HIGH);  // on'), place, 'en')).toBe(kinds);
    expect(partTiles(source.replace('HIGH);', 'HIGH'), place, 'en')).toBe(kinds);
  });

  it.each([['servo', 'Servo'], ['traffic-light', 'Yellow LED'], ['thermometer', 'temperature']])('of the lesson %s has blocks of its parts', (id, word) => {
    const { place: table, code } = lesson(id);
    for (const lang of ['tr', 'en'] as const) expect(told(code![lang], table, lang).length).toBeGreaterThan(2);
    expect(told(code!.en, table).join()).toContain(word);
  });
});

describe('parts without a wire', () => {
  it('keep the pin that their block has chosen', () => {
    const place = desk(UNO, { a: 'generic/led-5mm', b: 'generic/led-5mm', horn: 'generic/buzzer-passive' }, []);
    let text = 'void setup() {\n}\n\nvoid loop() {\n}\n';
    for (const id of ['part:a:pin-write', 'part:b:pin-write', 'part:horn:tone-stop']) {
      const tree = read(text, 'arduino', partTiles(text, place, 'en'));
      const loop = tree.top.tiles.length - 1;
      text = put(tree, id, { into: String(loop), at: tree.top.tiles[loop]!.mouth!.tiles.length }, place).text;
    }
    expect(build(text, place.item).problem).toBeUndefined();
    expect(text.match(/const int \w+/g)).toEqual(['const int LED_PIN', 'const int LED2_PIN', 'const int BUZZER_PIN']);
    expect(told(text, place).filter((w) => /^(?:turn on|silence)/.test(w))).toEqual(['turn on Red LED 1', 'turn on Red LED 2', 'silence Buzzer']);
  });
});

describe('ready pieces of program', () => {
  const place = beside('generic/relay-module-5v-1');
  const some = [blockOf('timer-millis')];

  it('come in as one and are the blocks that they are made of', () => {
    const source = 'void setup() {\n}\n\nvoid loop() {\n}\n';
    const tree = read(source, 'arduino', partTiles(source, place, 'en', blocks));
    const ready = offered(tree).filter((k) => k.id.startsWith('ready:'));
    expect(ready.length).toBeGreaterThan(10);
    for (const kind of ready) {
      const shown = sample(tree, kind, 'tr')!;
      expect(spoken(shown.tree, shown.tile, 'tr'), kind.id).toMatch(/^(?:başlangıca )?hazır parça: /);
      const done = put(tree, kind.id, { into: /^ready piece for the start/.test(kind.say.en) ? '0' : '1', at: 0 }, place);
      expect(build(done.text, place.item).problem?.text.en, done.text).toBeUndefined();
      expect([...sites(done.tree).values()].some(({ tile }) => tile.kind === kind.id)).toBe(false);
    }
  });

  it('take a name that is still free', () => {
    const source = 'void setup() {\n}\n\nvoid loop() {\n}\n';
    const kindOf = (text: string) => partTiles(text, place, 'en', some).find((k) => k.id === 'ready:timer-millis')!;
    const first = put(read(source, 'arduino', partTiles(source, place, 'en', some)), 'ready:timer-millis', { into: '1', at: 0 }, place).text;
    const second = kindOf(first);
    expect(JSON.stringify([second.code, second.needs])).toContain('lastTime2');
  });
});

describe('the other languages', () => {
  it('have the same parts in Python, by the names of the program', () => {
    const place = desk(PICO, { lamp: 'generic/relay-module-5v-1' }, [['lamp.IN', 'board.GP15']], 'python');
    const source = 'from machine import Pin\n\npump = Pin(15, Pin.OUT)\n\nwhile True:\n    pump.on()\n';
    expect(told(source, place)).toEqual(expect.arrayContaining(['turn on Relay module']));
    expect(told(source, place, 'tr')).toEqual(expect.arrayContaining(['Röle modülü açılsın']));
  });

  it('say nothing where they cannot be put in: a program in C for ESP-IDF', () => {
    expect(partTiles('#include "driver/gpio.h"\nvoid app_main(void) {\n}\n', beside('generic/relay-module-5v-1', 'espressif/esp32-devkitc-v4'), 'en')).toEqual([]);
  });
});
