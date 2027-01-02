import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const UNO = 'arduino/uno-r3';
const ESP = 'espressif/esp32-devkitc-v4';
const uno = (vcc: string, scl = 'SCL', sda = 'SDA', gnd = 'GND') => [`u:5V m:${vcc}`, `u:GND1 m:${gnd}`, `u:A5 m:${scl}`, `u:A4 m:${sda}`];
const esp = (vcc: string) => [`u:3V3 m:${vcc}`, 'u:GND1 m:GND', 'u:GPIO22 m:SCL', 'u:GPIO21 m:SDA', 'u:GPIO4 m:INT'];

/** Turns a part on the desk. */
const turn = (t: Trial, uid: string, rot: number) => ((t.rig.bench.project.items.find((p) => p.uid === uid) as { rot: number }).rot = rot);
/** Plays one movement after the other, each with a pause. */
function wave(t: Trial, movements: number[], pause = 0.8): string[] {
  const from = t.text.length;
  for (const gesture of movements) t.sense('m', { gesture }).run(0.2).sense('m', { gesture: 0 }).run(pause);
  return t.text.slice(from).trim().split(/\s+/);
}

describe('APDS-9960', () => {
  const adafruit = (more = 'apds.enableProximity(true); apds.enableGesture(true);') => `
#include <Adafruit_APDS9960.h>
Adafruit_APDS9960 apds;
void setup() { Serial.begin(115200); if (!apds.begin()) Serial.println("none"); ${more} }
void loop() {
  uint8_t g = apds.readGesture();
  if (g == APDS9960_UP) Serial.println("up");
  if (g == APDS9960_DOWN) Serial.println("down");
  if (g == APDS9960_LEFT) Serial.println("left");
  if (g == APDS9960_RIGHT) Serial.println("right");
}`;

  it('tells four directions with the library of Adafruit', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/apds9960-breakout' }, uno('VIN'), adafruit()).run(0.3);
    expect(wave(t, [1, 2, 3, 4, 4])).toEqual(['up', 'down', 'left', 'right', 'right']);
    expect(t.notes).toEqual([]);
  });

  it('turns with the part on the desk', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/apds9960-breakout' }, uno('VIN'), adafruit());
    // The pins at the left: a hand that goes up now goes to what was the left.
    turn(t, 'm', 90);
    expect(wave(t.run(0.3), [1, 4])).toEqual(['left', 'up']);
  });

  it('needs the nearness sensor for it, and says so', () => {
    const t = new Trial({ u: UNO, m: 'adafruit/apds9960-breakout' }, uno('VIN'), adafruit('apds.enableGesture(true);')).run(0.3);
    expect(wave(t, [1])).toEqual(['']);
    expect(t.notes).toEqual(['The chip notices a hand with its proximity sensor, and that one is off. Write enableProximity(true); in setup as well.']);
  });

  it('calls the program with its alarm pin in the library of SparkFun, and tells near from far', () => {
    const t = new Trial(
      { u: ESP, m: 'sparkfun/apds9960-breakout' },
      esp('VCC'),
      `
#include <Wire.h>
#include <SparkFun_APDS9960.h>
#define APDS9960_INT 4
SparkFun_APDS9960 apds = SparkFun_APDS9960();
volatile int calls = 0;
void IRAM_ATTR told() { calls = calls + 1; }
void setup() {
  Serial.begin(115200);
  attachInterrupt(digitalPinToInterrupt(APDS9960_INT), told, FALLING);
  if (apds.init() && apds.enableGestureSensor(true)) Serial.println("ready");
}
void loop() {
  if (!calls) return;
  if (apds.isGestureAvailable()) {
    switch (apds.readGesture()) {
      case DIR_UP: Serial.println("UP"); break;
      case DIR_DOWN: Serial.println("DOWN"); break;
      case DIR_LEFT: Serial.println("LEFT"); break;
      case DIR_RIGHT: Serial.println("RIGHT"); break;
      case DIR_NEAR: Serial.println("NEAR"); break;
      case DIR_FAR: Serial.println("FAR"); break;
      default: Serial.println("NONE");
    }
  }
  calls = 0;
}`,
    ).run(0.2);
    expect(t.text).toBe('ready');
    expect(wave(t, [1, 2, 3, 4, 5, 6])).toEqual(['UP', 'DOWN', 'LEFT', 'RIGHT', 'NEAR', 'FAR']);
  });

  it('stores the numbers of its four eyes for a program that reads them by hand', () => {
    const t = new Trial(
      { u: UNO, m: 'adafruit/apds9960-breakout' },
      uno('VIN'),
      `
#include <Wire.h>
byte get(byte at) { Wire.beginTransmission(0x39); Wire.write(at); Wire.endTransmission(); Wire.requestFrom(0x39, 1); return Wire.read(); }
void put(byte at, byte v) { Wire.beginTransmission(0x39); Wire.write(at); Wire.write(v); Wire.endTransmission(); }
void setup() {
  Serial.begin(115200); Wire.begin();
  put(0xA0, 40); put(0xA1, 20); put(0xA3, 0x41); put(0xA6, 0xC9); put(0x80, 0x45);
}
void loop() {
  if (!get(0xAE)) return;
  Wire.beginTransmission(0x39); Wire.write(0xFC); Wire.endTransmission();
  Wire.requestFrom(0x39, 4);
  int u = Wire.read(), d = Wire.read(), l = Wire.read(), r = Wire.read();
  Serial.print(u > d ? "U" : u < d ? "D" : "-"); Serial.print(l > r ? "L" : l < r ? "R" : "-");
}`,
    ).run(0.1);
    // Down: the lower eye sees the hand first, the upper one last. Left and right see the same.
    const seen = wave(t, [2])[0]!;
    expect(seen).toMatch(/^(D-){3,}(--)+(U-){3,}$/);
  });
});

describe('PAJ7620 as it sits on its boards', () => {
  const dfrobot = `
#include <DFRobot_PAJ7620U2.h>
DFRobot_PAJ7620U2 paj;
void setup() { Serial.begin(115200); paj.begin(); paj.setGestureHighRate(true); }
void loop() {
  DFRobot_PAJ7620U2::eGesture_t g = paj.getGesture();
  if (g != paj.eGestureNone) Serial.println(paj.gestureDescription(g));
}`;
  it('fits the print on the board of DFRobot when Up is at the top', () => {
    const t = new Trial({ u: UNO, m: 'dfrobot/sen0315' }, uno('VCC', 'C', 'D'), dfrobot);
    turn(t, 'm', 90);
    expect(wave(t.run(0.3), [1, 2, 3, 4]).slice(0)).toEqual(['Up', 'Down', 'Left', 'Right']);
    // As it is drawn, Right is at the top.
    turn(t, 'm', 0);
    expect(wave(t, [1])).toEqual(['Right']);
  });

  const revEng = `
#include "RevEng_PAJ7620.h"
RevEng_PAJ7620 sensor;
const char* names[] = { "none", "up", "down", "left", "right" };
void setup() { Serial.begin(115200); sensor.begin(); }
void loop() { Gesture g = sensor.readGesture(); if (g > 0 && g < 5) Serial.println(names[g]); }`;
  it('has to be turned a quarter on the unit of M5Stack for the usual library', () => {
    const t = new Trial({ u: UNO, m: 'm5stack/unit-gesture' }, uno('5V'), revEng).run(0.3);
    expect(wave(t, [1])).toEqual(['right']);
    turn(t, 'm', 90);
    expect(wave(t, [1, 2, 3, 4])).toEqual(['up', 'down', 'left', 'right']);
  });
});
