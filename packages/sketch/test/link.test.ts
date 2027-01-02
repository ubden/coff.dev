import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const QUESTION = [2, 0x3f, 10];

/** Checks a message by the way the protocol describes it, a bit at a time. */
function crc(words: string): string {
  let sum = 0xffff;
  for (const c of words) {
    sum ^= c.charCodeAt(0) << 8;
    for (let i = 0; i < 8; i++) sum = ((sum << 1) ^ (sum & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return sum.toString(16).toUpperCase().padStart(4, '0');
}
/** The messages in the text, as kind and content, and the text without them. */
function parts(text: string): { said: string[]; rest: string } {
  const said: string[] = [];
  const rest = text.replace(/\x021([hsv])([\dA-F]{2})([ -)+-~]*)\*([\dA-F]{4})\n/g, (_, kind: string, count: string, payload: string, sum: string) => {
    expect(crc(`1${kind}${count}${payload}`)).toBe(sum);
    expect(Number.parseInt(count, 16)).toBe(said.length % 256);
    said.push(`${kind} ${payload}`);
    return '';
  });
  return { said, rest };
}

const PROGRAM = `
#include <CoffLink.h>
void setup() {
  Serial.begin(115200);
  CoffLink.begin();
  pinMode(13, OUTPUT);
  pinMode(2, INPUT_PULLUP);
  pinMode(9, OUTPUT);
}
int turn = 0;
void loop() {
  CoffLink.update();
  digitalWrite(13, turn % 2 ? HIGH : LOW);
  CoffLink.analogWrite(9, 64);
  Serial.println(CoffLink.analogRead(A0));
  CoffLink.delay(100);
  turn++;
}`;

describe('the library that shows a real board', () => {
  const uno = () => new Trial({ u: 'arduino/uno-r3', p: 'generic/potentiometer', b: 'generic/push-button-6mm' }, ['p:1 u:5V', 'p:3 u:GND1', 'p:2 u:A0', 'b:1 u:D2', 'b:3 u:GND2'], PROGRAM);

  it('does not disturb the serial monitor as long as nobody asks', () => {
    const t = uno().run(1);
    expect(parts(t.board.text).said).toEqual([]);
    expect(t.text.split('\n')[0]).toBe('511');
    expect(t.notes).toEqual([]);
  });

  it('says who it is and what its pins do after the question', () => {
    const t = uno().run(0.3);
    t.board.inbox.push(...QUESTION);
    t.run(0.2);
    const { said, rest } = parts(t.board.text);
    expect(said.slice(0, 4)).toEqual(['h l=0.1.0;n=d;v=5000', 'h b=arduino/uno-r3', 'h c=atmega328p', 'h p=2-19;e']);
    const states = said.filter((s) => s.startsWith('s ')).join('');
    expect(states).toMatch(/(^|\D)2U/);
    expect(states).toContain('9P40');
    expect(states).toMatch(/13[Oo]/);
    // Pins with nothing on them have nothing to tell.
    expect(states).not.toMatch(/(^|[A-Z])7[Ii]/);
    expect(said.filter((s) => s.startsWith('v '))[0]).toMatch(/^v 14A7F[CF]$/);
    expect(rest).toMatch(/^(511\n)+$/);
  });

  it('sends only what has changed, and everything again now and then', () => {
    const t = uno();
    t.board.inbox.push(...QUESTION);
    t.run(0.5);
    const before = parts(t.board.text).said.length;
    t.run(1);
    const calm = parts(t.board.text).said.slice(before);
    // Ten turns of the light, nothing else.
    expect(calm.every((s) => /^s 13[Oo]$/.test(s))).toBe(true);
    expect(calm.length).toBeGreaterThan(7);
    t.hold('b', { closed: [0] }).run(0.2);
    expect(parts(t.board.text).said.join(' ')).toMatch(/s 2u/);
    t.run(1);
    expect(parts(t.board.text).said.filter((s) => s.includes('9P40')).length).toBeGreaterThan(1);
  });

  it('tells how long the pulses of a servo are, once the program has named it', () => {
    const t = new Trial({ u: 'arduino/uno-r3' }, [], `
#include <CoffLink.h>
#include <Servo.h>
Servo arm, other;
void setup() {
  Serial.begin(115200);
  CoffLink.begin();
  arm.attach(9);
  other.attach(6);
  CoffLink.servo(9, arm);
  arm.writeMicroseconds(1500);
  CoffLink.delay(1000);
  arm.write(180);
  CoffLink.delay(1000);
  arm.detach();
}
void loop() { CoffLink.update(); }`);
    t.board.inbox.push(...QUESTION);
    t.run(2.5);
    const { said } = parts(t.board.text);
    expect([...new Set(said.flatMap((s) => s.match(/9S[\dA-F]{4}/g) ?? []))]).toEqual(['9S05DC', '9S0960', '9S0000']);
    // The other one was not named. All that a board can say of it is how much of the time its pin is on.
    expect(said.join(' ')).toMatch(/6P13/);
  });

  it('leaves what the program should read', () => {
    const t = new Trial({ u: 'arduino/uno-r3' }, [], `
#include <CoffLink.h>
void setup() { Serial.begin(115200); CoffLink.begin(); }
void loop() {
  CoffLink.update();
  if (Serial.available()) Serial.write(Serial.read());
}`);
    t.board.send('merhaba');
    t.board.inbox.push(...QUESTION);
    t.run(0.3);
    const { said, rest } = parts(t.board.text);
    expect(said.length).toBeGreaterThan(2);
    expect(rest).toBe('merhaba\n');
  });

  it('works on an ESP32, which knows the volts itself', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4', p: 'generic/potentiometer' }, ['p:1 u:3V3', 'p:3 u:GND1', 'p:2 u:GPIO34'], `
#include <CoffLink.h>
void setup() { Serial.begin(115200); CoffLink.begin(); pinMode(2, OUTPUT); digitalWrite(2, HIGH); }
void loop() { analogRead(34); CoffLink.delay(50); }`);
    t.board.inbox.push(...QUESTION);
    t.run(0.4);
    const { said } = parts(t.board.text);
    expect(said).toContain('h b=espressif/esp32-devkitc-v4');
    expect(said).toContain('h c=esp32');
    expect(said).toContain('s 2O');
    const volts = Number.parseInt(/34V([\dA-F]{4})/.exec(said.join(' '))![1]!, 16);
    expect(volts).toBeGreaterThan(1600);
    expect(volts).toBeLessThan(1700);
  });

  it('blinks the light of each board with the example that comes along', () => {
    const blink = readFileSync(new URL('../../../firmware/coff-link/examples/Blink/Blink.ino', import.meta.url), 'utf8');
    // The ESP32-DevKitC has no light of its own, so the example takes pin 2.
    for (const [board, pin] of [['arduino/uno-r3', 13], ['arduino/mega-2560-rev3', 13], ['wemos/d1-mini', 2], ['raspberry-pi/pico', 25], ['espressif/esp32-devkitc-v4', 2]] as const) {
      const t = new Trial({ u: board }, [], blink).run(0.2);
      t.board.inbox.push(...QUESTION);
      t.run(1.2);
      const { said } = parts(t.board.text);
      expect(said, board).toContain(`s ${pin}O`);
      expect(said, board).toContain(`s ${pin}o`);
    }
  });

  it('tells when begin is missing', () => {
    const t = new Trial({ u: 'arduino/uno-r3' }, [], '#include <CoffLink.h>\nvoid setup() { Serial.begin(115200); }\nvoid loop() { CoffLink.update(); delay(10); }').run(0.1);
    expect(t.notes).toEqual([expect.stringContaining('CoffLink.begin();')]);
  });

  it('does not mark pins as used that the program leaves alone', () => {
    const t = uno();
    t.board.inbox.push(...QUESTION);
    t.run(0.5);
    expect([...t.board.used].sort((a, b) => a - b)).toEqual([2, 9, 13, 14]);
  });
});

describe('the library for boards with WiFi', () => {
  const program = (password: string) => `
#include <CoffLinkWiFi.h>
void setup() { Serial.begin(115200); WiFi.begin("Coff-WiFi", "coffcoff"); while (WiFi.status() != WL_CONNECTED) delay(50); Serial.println(CoffLinkWiFi.begin("${password}")); }
void loop() { CoffLinkWiFi.update(); CoffLinkWiFi.delay(500); Serial.println("on"); }`;
  it.each(['espressif/esp32-devkitc-v4', 'nodemcu/devkit-v1', 'raspberry-pi/pico-w'])('goes on in the lab of %s and says what it is for', (board) => {
    const t = new Trial({ u: board }, [], program('coffcoff')).run(5);
    expect(t.text.split('\n').slice(0, 3)).toEqual(['1', 'on', 'on']);
    expect(t.notes).toEqual([expect.stringContaining('opens port 2633')]);
  });
  it('blinks with the example that comes along, and asks for the password that nobody has written yet', () => {
    const example = readFileSync(new URL('../../../firmware/coff-link/examples/WiFi/WiFi.ino', import.meta.url), 'utf8');
    const ready = example.replace('NETWORK[] = ""', 'NETWORK[] = "Coff-WiFi"').replace('NETWORK_PASSWORD[] = ""', 'NETWORK_PASSWORD[] = "coffcoff"').replaceAll(/digitalWrite\((\w+), \w+\);/g, '$& Serial.println(digitalRead($1));');
    for (const board of ['espressif/esp32-devkitc-v4', 'wemos/d1-mini']) {
      const t = new Trial({ u: board }, [], ready).run(6);
      expect(t.notes, board).toEqual([expect.stringContaining('8 to 64')]);
      expect(t.text, board).toContain('1\n0\n1\n0\n');
    }
  });
  it('wants a password that the real one takes', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4' }, [], program('coff')).run(5);
    expect(t.text.split('\n')[0]).toBe('0');
    expect(t.notes).toEqual([expect.stringContaining('8 to 64')]);
  });
  it('says what other boards do in its place', () => {
    expect(() => new Trial({ u: 'arduino/uno-r3' }, [], program('coffcoff'))).toThrow(/USB cable/);
  });
});
