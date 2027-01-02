import { describe, expect, it } from 'vitest';
import { Several } from './several.ts';

const UNO = 'arduino/uno-r3';
const lines = (t: Several) => t.lines();
const sends = (body: string, top = '') => `
#include <IRremote.hpp>
${top}
void setup() { IrSender.begin(3); }
void loop() { ${body} }`;
const hears = `
#include <IRremote.hpp>
void setup() { Serial.begin(115200); IrReceiver.begin(7); }
void loop() { if (IrReceiver.decode()) { IrReceiver.printIRResultShort(&Serial, false); IrReceiver.resume(); } }`;
/** Two boards on one desk with an infrared LED at one and a receiver at the other. */
const pair = (send: string, hear = hears, eye = 'vishay/tsop38238', ohms = '150') =>
  new Several(
    { u: UNO, s: UNO, d: 'vishay/tsal6200', r: ['generic/resistor', { ohms }], i: eye },
    ['s:D3 r:1', 'r:2 d:A', 'd:K s:GND1', 'u:5V i:VS', 'u:GND1 i:GND', 'u:D7 i:OUT'],
    { u: hear, s: send },
  );

describe('infrared light on the desk', () => {
  it('carries what one board sends to another', () => {
    const t = pair(sends('IrSender.sendNEC(0x12, 0x34, 1); delay(300);')).run(0.3);
    expect(lines(t)).toEqual(['Protocol=NEC Address=0x12 Command=0x34 Raw-Data=0xCB34ED12 32 bits LSB first', 'Protocol=NEC Address=0x12 Command=0x34 Repeat']);
    expect([...t.notes(), ...t.notes('s')]).toEqual([]);
  });
  it('knows the other languages by their lengths', () => {
    const t = pair(sends('IrSender.sendSamsung(0x707, 0x2, 0); delay(200); IrSender.sendSony(1, 21, 0); delay(200); IrSender.sendNEC(0x1234, 0x56, 0); delay(200); IrSender.sendOnkyo(0x1234, 0x5678, 0); delay(200);')).run(1.15);
    expect(lines(t).slice(0, 4)).toEqual([
      'Protocol=Samsung Address=0x707 Command=0x2 Raw-Data=0xFD020707 32 bits LSB first',
      'Protocol=Sony Address=0x1 Command=0x15 Raw-Data=0x95 12 bits LSB first',
      'Protocol=NEC Address=0x1234 Command=0x56 Raw-Data=0xA9561234 32 bits LSB first',
      'Protocol=Onkyo Address=0x1234 Command=0x5678 Raw-Data=0x56781234 32 bits LSB first',
    ]);
  });
  it('can be made by hand with tone, and read by hand with pulseIn', () => {
    const t = pair(
      'void mark(int us) { tone(3, 38000); delayMicroseconds(us); noTone(3); digitalWrite(3, LOW); } void setup() { pinMode(3, OUTPUT); } void loop() { mark(5000); delayMicroseconds(2000); mark(1000); delay(50); }',
      'void setup() { Serial.begin(115200); } void loop() { Serial.println(pulseIn(7, LOW, 200000)); }',
    ).run(0.5);
    const all = lines(t).map(Number).slice(1, 7).sort((a, b) => a - b);
    expect(all[0]).toBeGreaterThan(900);
    expect(all[0]).toBeLessThan(1100);
    expect(all.at(-1)).toBeGreaterThan(4900);
    expect(all.at(-1)).toBeLessThan(5100);
  });
  it('ends at a hand, at a steady light and far away', () => {
    const t = pair(sends('IrSender.sendNEC(0, 0x34, 0); delay(100);')).run(0.3);
    expect(lines(t)).toHaveLength(2);
    t.sense('i', { covered: 1 }).run(0.4);
    const before = lines(t).length;
    t.run(0.3);
    expect(lines(t)).toHaveLength(before);
    const steady = pair('void setup() { pinMode(3, OUTPUT); tone(3, 38000); } void loop() {}').run(0.5);
    expect(lines(steady).filter((l) => !l.includes('UNKNOWN'))).toEqual([]);
    expect(steady.notes().join(' ')).toContain('without any pause');
  });
  it('a receiver for 36 kHz sees 38 kHz less far', () => {
    const at = (eye: string, metres: number) => {
      const t = pair(sends('IrSender.sendNEC(0, 0x34, 0); delay(100);'), hears, eye, '150');
      t.sense('i', { away: metres }).run(0.4);
      return [lines(t).length > 0, t.notes().join(' ')] as const;
    };
    // About 16 mA make 11 mW for each steradian. At 0.25 mW for each square metre that reaches 6.7 m, and 5.5 m with the wrong filter.
    expect(at('vishay/tsop38238', 6.2)[0]).toBe(true);
    expect(at('vishay/tsop38238', 7.5)[0]).toBe(false);
    expect(at('vishay/tsop38238', 7.5)[1]).toContain('too weak');
    expect(at('vishay/tsop4836', 5)[0]).toBe(true);
    const [came, why] = at('vishay/tsop4836', 6.2);
    expect(came).toBe(false);
    expect(why).toContain('waits for 36 thousand');
  });
  it('a remote that learns keeps the lengths and sends them again', () => {
    const t = new Several(
      { u: UNO, d: 'vishay/tsal6200', r: ['generic/resistor', { ohms: '150' }], i: 'vishay/tsop38238', v: UNO, j: 'vishay/tsop38238', b: 'generic/push-button-6mm' },
      ['u:D3 r:1', 'r:2 d:A', 'd:K u:GND1', 'u:5V i:VS', 'u:GND1 i:GND', 'u:D7 i:OUT', 'v:5V j:VS', 'v:GND1 j:GND', 'v:D7 j:OUT', 'u:D4 b:1', 'b:3 u:GND2'],
      { v: hears, u: `
#include <IRremote.hpp>
IRData kept;
uint8_t ticks[RAW_BUFFER_LENGTH];
int count = 0;
void setup() { Serial.begin(115200); pinMode(4, INPUT_PULLUP); IrReceiver.begin(7); IrSender.begin(3); }
void loop() {
  if (IrReceiver.decode()) {
    if (!(IrReceiver.decodedIRData.flags & IRDATA_FLAGS_IS_REPEAT)) {
      kept = IrReceiver.decodedIRData;
      count = kept.rawlen - 1;
      IrReceiver.compensateAndStoreIRResultInArray(ticks);
      Serial.println(count);
    }
    IrReceiver.resume();
  }
  if (digitalRead(4) == LOW) {
    IrReceiver.stop();
    IrSender.sendRaw(ticks, count, 38);
    delay(200);
    IrSender.write(&kept);
    delay(200);
  }
}` },
    ).run(0.1);
    t.sense('i', { remote: 13 }).run(0.15).sense('i', { remote: 0 }).run(0.2);
    expect(lines(t)).toEqual(['67']);
    expect(t.lines('v')).toEqual([]);
    t.hold('b', { closed: [0] }).run(0.05).hold('b', { closed: [] }).run(0.5);
    expect(t.lines('v')).toEqual(Array.from({ length: 2 }, () => 'Protocol=NEC Address=0x0 Command=0xC Raw-Data=0xF30CFF00 32 bits LSB first'));
  });
});
