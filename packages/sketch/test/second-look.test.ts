import { describe, expect, it } from 'vitest';
import { Several } from './several.ts';
import { Trial } from './show.ts';

/** Programs as they stand in first lessons. Each of them once showed that something was missing or went wrong without a word. */
const UNO = 'arduino/uno-r3';

describe('chips on SPI', () => {
  it('keeps both halves of an MCP42010 switched off until something else is said to them', () => {
    const t = new Trial(
      { u: UNO, m: 'microchip/mcp42010-i-p' },
      ['u:5V m:VDD', 'u:GND1 m:VSS', 'u:D13 m:SCK', 'u:D11 m:SI', 'u:D10 m:CS', 'm:PA0 u:5V', 'm:PB0 u:GND2', 'm:PW0 u:A0', 'm:RS u:5V', 'm:SHDN u:5V'],
      `#include <SPI.h>
void say(byte order, byte value) { digitalWrite(10, LOW); SPI.transfer(order); SPI.transfer(value); digitalWrite(10, HIGH); delay(5); Serial.println(analogRead(A0)); }
void setup() { Serial.begin(9600); pinMode(10, OUTPUT); digitalWrite(10, HIGH); SPI.begin(); say(0x11, 192); say(0x21, 0); delay(50); say(0x12, 10); say(0x11, 64); }
void loop() {}`,
    ).run(0.5);
    const [set, off, other, back] = t.text.split(/\s+/).map(Number) as [number, number, number, number];
    expect(set).toBeGreaterThan(740);
    // Asleep the slider lies at the end B, and words for the other half do not wake this one.
    expect(off).toBeLessThan(10);
    expect(other).toBeLessThan(10);
    expect(back).toBeGreaterThan(240);
    expect(back).toBeLessThan(270);
  });

  it('says why a flash memory and an FRAM with HOLD at GND say nothing', () => {
    const flash = new Trial(
      { u: UNO, m: 'winbond/w25q64fvdaig' },
      ['u:3V3 m:VCC', 'u:GND1 m:GND', 'u:D13 m:CLK', 'u:D12 m:DO', 'u:D11 m:DI', 'u:D10 m:CS', 'm:HOLD u:GND2'],
      `#include <SPI.h>
void setup() { Serial.begin(9600); pinMode(10, OUTPUT); SPI.begin(); digitalWrite(10, LOW); SPI.transfer(0x9F); Serial.println(SPI.transfer(0), HEX); digitalWrite(10, HIGH); }
void loop() {}`,
    ).run(0.1);
    expect(flash.notes.join(' ')).toContain('HOLD is at GND');
    const fram = new Trial(
      { u: UNO, m: 'adafruit/fram-spi-breakout' },
      ['u:5V m:VCC', 'u:GND1 m:GND', 'u:D13 m:SCK', 'u:D12 m:MISO', 'u:D11 m:MOSI', 'u:D10 m:CS', 'm:HOLD u:GND2'],
      `#include <Adafruit_FRAM_SPI.h>
Adafruit_FRAM_SPI fram(10);
void setup() { Serial.begin(9600); Serial.println(fram.begin()); }
void loop() {}`,
    ).run(0.1);
    expect(fram.text).toBe('0');
    expect(fram.notes.join(' ')).toContain('HOLD is at GND');
  });
});

describe('small memories', () => {
  const memory = (chip: string, protect: string, body: string, top = '') =>
    new Trial(
      { u: UNO, m: chip, r1: ['generic/resistor', { ohms: 4700 }], r2: ['generic/resistor', { ohms: 4700 }] },
      ['u:5V m:VCC', 'u:GND1 m:VSS', 'u:A4 m:SDA', 'u:A5 m:SCL', 'u:5V r1:1', 'r1:2 u:A4', 'u:5V r2:1', 'r2:2 u:A5', `m:WP ${protect}`, 'm:A0 u:GND2', 'm:A1 u:GND3', 'm:A2 u:GND2'],
      `#include <Wire.h>
${top}
void setup() { Serial.begin(9600); Wire.begin(); ${body} }
void loop() {}`,
    ).run(0.3);

  it('says that a 24LC02 wants one byte for the place when a program for a larger chip writes to it', () => {
    const t = memory('microchip/24lc02', 'u:GND3', 'Wire.beginTransmission(0x50); Wire.write(0); Wire.write(7); Wire.write(42); Wire.endTransmission(); Wire.beginTransmission(0x50); Wire.write(0); Wire.write(7); Serial.println(Wire.endTransmission());');
    expect(t.notes.join(' ')).toContain('wants a single byte for the place');
  });
  it('says that WP is high when a single byte is not stored', () => {
    const t = memory('microchip/24lc02', 'u:5V', 'Wire.beginTransmission(0x50); Wire.write(3); Wire.write(44); Serial.println(Wire.endTransmission()); delay(5); Wire.beginTransmission(0x50); Wire.write(3); Wire.endTransmission(); Wire.requestFrom(0x50, 1); Serial.println(Wire.read());');
    expect(t.text.split(/\s+/)).toEqual(['0', '255']);
    expect(t.notes.join(' ')).toContain('its leg WP is at VCC');
  });
  it('knows Adafruit_EEPROM_I2C, which waits until the chip has stored a byte', () => {
    const t = memory(
      'microchip/24lc32a',
      'u:GND3',
      `Serial.println(eeprom.begin(0x50)); eeprom.write(0x10, 7); eeprom.write(0x11, 9); Serial.println(eeprom.read(0x10) + eeprom.read(0x11));
Shelf in = { 1.5, 300 }; Shelf out = { 0, 0 }; Serial.println(eeprom.writeObject(0x40, in) > 0); eeprom.readObject(0x40, out); Serial.println(out.weight); Serial.println(out.count);`,
      '#include <Adafruit_EEPROM_I2C.h>\nAdafruit_EEPROM_I2C eeprom;\nstruct Shelf { float weight; int count; };',
    );
    expect(t.text.split(/\s+/)).toEqual(['1', '16', '1', '1.50', '300']);
    expect(t.notes).toEqual([]);
  });
});

describe('sound and movement', () => {
  it('tells once why a JSN-SR04T does not answer NewPing, and what to do', () => {
    const t = new Trial({ u: UNO, s: 'generic/jsn-sr04t' }, ['u:5V s:5V', 'u:GND1 s:GND', 'u:D9 s:Trig', 'u:D10 s:Echo'], `
#include <NewPing.h>
NewPing sonar(9, 10, 400);
void setup() { Serial.begin(115200); }
void loop() { delay(200); Serial.println(sonar.ping_cm()); }`).run(0.5);
    expect(t.text.split(/\s+/)[0]).toBe('0');
    expect(t.notes).toHaveLength(1);
    expect(t.notes[0]).toContain('delayMicroseconds(');
    expect(t.notes[0]).toContain('pulseIn');
  });

  const waves = (pin: string) => `
#include <Arduino_APDS9960.h>
void setup() { Serial.begin(9600); ${pin} if (!APDS.begin()) Serial.println("no sensor"); }
void loop() {
  if (APDS.gestureAvailable()) {
    int way = APDS.readGesture();
    if (way == GESTURE_UP) Serial.println("up");
    if (way == GESTURE_DOWN) Serial.println("down");
    if (way == GESTURE_LEFT) Serial.println("left");
    if (way == GESTURE_RIGHT) Serial.println("right");
  }
}`;
  const APDS = [{ u: UNO, a: 'sparkfun/apds9960-breakout' }, ['u:3V3 a:VCC', 'u:GND1 a:GND', 'u:SDA a:SDA', 'u:SCL a:SCL', 'u:D2 a:INT']] as const;
  it('reads four movements with the library of Arduino, with and without its alarm pin', () => {
    for (const pin of ['', 'APDS.setInterruptPin(2);']) {
      const t = new Trial(APDS[0], [...APDS[1]], waves(pin)).run(0.3);
      for (const gesture of [1, 2, 3, 4]) t.sense('a', { gesture }).run(0.5).sense('a', { gesture: 0 }).run(0.1);
      expect(t.text.split(/\s+/)).toEqual(['up', 'down', 'left', 'right']);
    }
  });
  it('gives light and nearness with the library of Arduino, where 0 is close', () => {
    const t = new Trial(APDS[0], [...APDS[1]], `
#include <Arduino_APDS9960.h>
void setup() { Serial.begin(9600); APDS.begin(); }
void loop() { int r, g, b; while (!APDS.colorAvailable()) delay(5); APDS.readColor(r, g, b); while (!APDS.proximityAvailable()) delay(5); Serial.print(r > 0 && g > 0 && b > 0); Serial.print(' '); Serial.println(APDS.readProximity()); delay(100); }`);
    t.sense('a', { centimetres: 20 }).run(0.3);
    expect(Number(t.text.split(/\r?\n/).at(-1)!.split(' ')[1])).toBeGreaterThan(200);
    t.sense('a', { centimetres: 2 }).run(0.3);
    expect(t.text.split(/\r?\n/).at(-1)).toBe('1 0');
  });
});

describe('infrared light', () => {
  const EYE = ['s:D3 r:1', 'r:2 l:A', 'l:K s:GND1', 'u:5V i:VS', 'u:GND1 i:GND', 'u:D2 i:OUT'];
  const PARTS = { s: UNO, l: 'vishay/tsal6200', r: ['generic/resistor', { ohms: 100 }] as [string, Record<string, number>], i: 'vishay/tsop38238' };
  const listens = `
#include <IRremote.hpp>
void setup() { Serial.begin(115200); IrReceiver.begin(2); }
void loop() { if (IrReceiver.decode()) { IrReceiver.printIRResultShort(&Serial, false); IrReceiver.resume(); } }`;
  const sends = (body: string, top = '') => `
#include <IRremote.hpp>
${top}
void setup() { ${top ? '' : 'IrSender.begin(3);'} delay(20); ${body} }
void loop() {}`;
  const comes = (body: string, top = '', seconds = 0.5) => {
    const t = new Several({ u: UNO, ...PARTS }, EYE, { u: listens, s: sends(body, top) }).run(seconds);
    expect([...t.notes(), ...t.notes('s')]).toEqual([]);
    return t.lines().map((line) => line.replace('Protocol=', ''));
  };

  it('speaks RC5 and RC6, where a second press looks different from a button that is held', () => {
    expect(comes('IrSender.sendRC5(0x11, 0x36, 0); delay(200); IrSender.sendRC5(0x11, 0x76, 0);')).toEqual(['RC5 Address=0x11 Command=0x36 Raw-Data=0x1476 13 bits MSB first', 'RC5 Address=0x11 Command=0x76 Toggle=1 Raw-Data=0xC76 13 bits MSB first']);
    expect(comes('IrSender.sendRC6(0xF1, 0x76, 1);')).toEqual(['RC6 Address=0xF1 Command=0x76 Raw-Data=0xF176 20 bits MSB first', 'RC6 Address=0xF1 Command=0x76 Repeat Raw-Data=0xF176 20 bits MSB first']);
    expect(comes('IrSender.sendRC6(0x55, 0x55, 0); delay(200); IrSender.sendRC6(0, 0, 0);')).toEqual(['RC6 Address=0x55 Command=0x55 Raw-Data=0x5555 20 bits MSB first', 'RC6 Address=0x0 Command=0x0 Toggle=1 Raw-Data=0x10000 20 bits MSB first']);
  });
  it('speaks the languages of LG, JVC and Apple with their own short words for a button that is held', () => {
    expect(comes('IrSender.sendLG(0xF1, 0x7776, 1);')).toEqual(['LG Address=0xF1 Command=0x7776 Raw-Data=0xF17776B 28 bits MSB first', 'LG Address=0xF1 Command=0x7776 Repeat']);
    expect(comes('IrSender.sendJVC(0x3, 0x4, 1);')).toEqual(['JVC Address=0x3 Command=0x4 Raw-Data=0x403 16 bits LSB first', 'JVC Address=0x3 Command=0x4 Repeat']);
    expect(comes('IrSender.sendApple(0x10, 0x55, 1);')).toEqual(['Apple Address=0x10 Command=0x55 Raw-Data=0x105587EE 32 bits LSB first', 'Apple Address=0x10 Command=0x55 Repeat']);
  });
  it('speaks the long language of Panasonic and its relatives', () => {
    expect(comes('IrSender.sendPanasonic(0xFF1, 0x76, 0); delay(200); IrSender.sendKaseikyo(0xF, 0x10, 0, 0x2003);')).toEqual([
      'Panasonic Address=0xFF1 Command=0x76 Raw-Data=0x9976FF10 48 bits LSB first',
      'Kaseikyo Address=0xF Command=0x10 Extra=0x2003 Raw-Data=0xE11000F1 48 bits LSB first',
    ]);
  });
  it('sends Denon and Sharp three times, the one in the middle turned round', () => {
    expect(comes('IrSender.sendDenon(0x11, 0x76, 0); delay(100); IrSender.sendSharp(0x11, 0x76, 0);', '', 0.7)).toEqual([
      'Denon Address=0x11 Command=0x76 Raw-Data=0xED1 15 bits LSB first',
      'Denon Address=0x11 Command=0x76 Auto-Repeat Raw-Data=0x7131 15 bits LSB first',
      'Denon Address=0x11 Command=0x76 Auto-Repeat Raw-Data=0xED1 15 bits LSB first',
      'Sharp Address=0x11 Command=0x76 Raw-Data=0x2ED1 15 bits LSB first',
      'Sharp Address=0x11 Command=0x76 Auto-Repeat Raw-Data=0x5131 15 bits LSB first',
      'Sharp Address=0x11 Command=0x76 Auto-Repeat Raw-Data=0x2ED1 15 bits LSB first',
    ]);
  });
  it('knows how older programs write these languages in one number', () => {
    const top = 'IRsend irsend;';
    expect(comes('irsend.sendRC5(0xC76, 12);', top)).toEqual(['RC5 Address=0x11 Command=0x36 Toggle=1 Raw-Data=0x1C76 13 bits MSB first']);
    expect(comes('irsend.sendRC6(0x1F176, 20);', top)).toEqual(['RC6 Address=0xF1 Command=0x76 Toggle=1 Raw-Data=0x1F176 20 bits MSB first']);
    expect(comes('irsend.sendLG(0xF17776B, 28);', top)).toEqual(['LG Address=0xF1 Command=0x7776 Raw-Data=0xF17776B 28 bits MSB first']);
    expect(comes('irsend.sendSAMSUNG(0xE0E040BF, 32);', top)).toEqual(['Samsung Address=0x707 Command=0x2 Raw-Data=0xFD020707 32 bits LSB first']);
  });
  it('sends what it has heard once more in the same language', () => {
    const t = new Several(
      { u: UNO, k: UNO, ...PARTS, l2: 'vishay/tsal6200', r2: ['generic/resistor', { ohms: 100 }] },
      [...EYE, 'u:D3 r2:1', 'r2:2 l2:A', 'l2:K u:GND2'],
      {
        u: `#include <IRremote.hpp>
IRData kept;
void setup() { Serial.begin(115200); IrReceiver.begin(2); IrSender.begin(3); }
void loop() { if (!IrReceiver.decode()) return; IrReceiver.printIRResultShort(&Serial, false); kept = IrReceiver.decodedIRData; static int n = 0; if (!n++) { delay(200); IrSender.write(&kept); IrReceiver.resume(); } }`,
        s: sends('IrSender.sendPanasonic(0x12, 0x34, 0);'),
        k: 'void setup() {} void loop() { delay(100); }',
      },
    ).run(0.6);
    expect(t.lines()[0]).toContain('Panasonic Address=0x12 Command=0x34');
    expect(t.notes()).toEqual([]);
  });
  it('names the languages that can be sent when a program asks for another one', () => {
    const t = new Several({ u: UNO, ...PARTS }, EYE, { u: listens, s: sends('IrSender.write(BOSEWAVE, 1, 2, 0);') }).run(0.2);
    expect(t.notes('s').join(' ')).toContain('Panasonic, Kaseikyo, RC5 and RC6 can');
  });

  const alone = (loop: string, more = '') =>
    new Trial({ u: UNO, ...Object.fromEntries(Object.entries(PARTS).filter(([uid]) => uid !== 's')), ...(more ? { p: more } : {}) }, EYE.map((w) => w.replace('s:', 'u:').replace('u:GND1 i:GND', 'u:GND2 i:GND')), `
#include <IRremote.hpp>
void setup() { Serial.begin(9600); pinMode(3, OUTPUT); digitalWrite(3, HIGH); IrReceiver.begin(2); }
void loop() { ${loop} if (IrReceiver.decode()) { Serial.println(IrReceiver.decodedIRData.command); IrReceiver.resume(); } }`);
  it('says that a receiver does not see light that only shines', () => {
    expect(alone('').run(0.3).notes.join(' ')).toContain('does not blink fast enough');
    // A light for something else on the desk, or a remote control that works.
    expect(alone('', 'everlight/pt334-6b').run(0.3).notes).toEqual([]);
  });
});

describe('one board that measures another', () => {
  /** 1690 microseconds of light, 560 without: the one of a remote control. */
  const beat = 'void setup() { pinMode(3, OUTPUT); } void loop() { digitalWrite(3, HIGH); delayMicroseconds(1690); digitalWrite(3, LOW); delayMicroseconds(560); }';
  const near = (text: string, micros: number) => {
    const all = (text.match(/\d+/g) ?? []).map(Number);
    expect(all).toHaveLength(8);
    for (const n of all) expect(Math.abs(n - micros)).toBeLessThan(30);
  };
  it('by hand with digitalRead and micros', () => {
    const t = new Several({ u: UNO, n: UNO }, ['u:D2 n:D3', 'u:GND1 n:GND1'], {
      u: `void setup() { Serial.begin(115200); while (digitalRead(2) == HIGH); for (int i = 0; i < 8; i++) { while (digitalRead(2) == LOW); unsigned long from = micros(); while (digitalRead(2) == HIGH); Serial.println(micros() - from); } }
void loop() {}`,
      n: beat,
    }).run(0.1);
    near(t.lines('u').join(' '), 1690);
  });
  it('through a transistor, which turns the signal round', () => {
    const t = new Several(
      { u: UNO, n: UNO, q: 'onsemi/2n3904', r: ['generic/resistor', { ohms: 1000 }] },
      ['n:D3 r:1', 'r:2 q:B', 'q:E u:GND1', 'q:C u:D2', 'u:GND2 n:GND1'],
      {
        u: `void setup() { Serial.begin(115200); pinMode(2, INPUT_PULLUP); while (digitalRead(2) == HIGH); for (int i = 0; i < 8; i++) { while (digitalRead(2) == LOW); unsigned long from = micros(); while (digitalRead(2) == HIGH); Serial.println(micros() - from); } }
void loop() {}`,
        n: beat,
      },
    ).run(0.1);
    near(t.lines('u').join(' '), 560);
  });
  it('draws the same random numbers, whoever else is on the desk', () => {
    const esp = 'seeed/xiao-esp32c3';
    const draws = '#include <WiFi.h>\n#include <esp_now.h>\nvoid got(const esp_now_recv_info_t* from, const uint8_t* message, int length) {}\nvoid setup() { Serial.begin(115200); WiFi.mode(WIFI_STA); esp_now_init(); esp_now_register_recv_cb(got); delay(300); for (int i = 0; i < 4; i++) Serial.println(random(1000000)); } void loop() {}';
    const of = (parts: Record<string, string>, more: Record<string, string>) => new Several({ u: esp, ...parts }, [], { u: draws, ...more }).run(0.5).lines();
    const lone = of({}, {});
    expect(lone).toHaveLength(4);
    expect(of({ n: UNO }, { n: beat })).toEqual(lone);
  });
});
