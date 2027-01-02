import { describe, expect, it } from 'vitest';
import { Trial } from './show.ts';

const AMP = 'adafruit/max98357a-breakout';
const SPEAKER = 'generic/speaker-8ohm';
const PARTS = { u: 'espressif/esp32-devkitc-v4', a: AMP, s: SPEAKER };
const WIRES = ['u:5V a:Vin', 'u:GND1 a:GND', 'u:GPIO26 a:BCLK', 'u:GPIO25 a:LRC', 'u:GPIO22 a:DIN', 'a:SPK+ s:+', 'a:SPK- s:-'];

const heard = (t: Trial) => t.rig.bench.sound('s');


/** A tone in C++: fills `samples` with a sine of 440 Hz at 16,000 samples in a second. */
const WAVE = `
int16_t samples[256];
float phase = 0;
void wave(float loud) {
  for (int i = 0; i < 256; i++) {
    samples[i] = loud * 32767 * sin(phase);
    phase += 2 * PI * 440 / 16000;
  }
}`;
const MODERN = `
#include <ESP_I2S.h>
I2SClass i2s;
${WAVE}
void setup() {
  Serial.begin(115200);
  i2s.setPins(26, 25, 22);
  Serial.println(i2s.begin(I2S_MODE_STD, 16000, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO));
}
void loop() {
  wave(0.25);
  i2s.write((uint8_t *)samples, sizeof(samples));
}`;
const near = (t: Trial, hertz: number, least = 0.05) => {
  const sound = heard(t);
  expect(sound?.hertz).toBeGreaterThan(hertz * 0.97);
  expect(sound?.hertz).toBeLessThan(hertz * 1.03);
  expect(sound?.volume).toBeGreaterThan(least);
  return sound!.volume;
};

describe('sound over I2S', () => {
  it('plays a tone of ESP_I2S.h on a speaker', () => {
    const t = new Trial(PARTS, WIRES, MODERN);
    t.run(0.3);
    expect(t.text).toBe('1');
    near(t, 440);
    expect(t.notes).toEqual([]);
  });

  it('is louder with GAIN on GND and silent with SD on GND', () => {
    const loud = (...more: string[]) => {
      const t = new Trial(PARTS, [...WIRES, ...more], MODERN);
      t.run(0.3);
      return heard(t)?.volume ?? 0;
    };
    const usual = loud();
    expect(loud('a:GAIN u:GND2')).toBeGreaterThan(usual * 1.3);
    expect(loud('a:GAIN a:Vin')).toBeLessThan(usual * 0.8);
    expect(loud('a:SD u:GND2')).toBe(0);
  });

  it('plays the same with the older driver/i2s.h', () => {
    const t = new Trial(PARTS, WIRES, `
#include "driver/i2s.h"
${WAVE}
void setup() {
  Serial.begin(115200);
  i2s_config_t config = {
    .mode = (i2s_mode_t)(I2S_MODE_MASTER | I2S_MODE_TX),
    .sample_rate = 16000,
    .bits_per_sample = I2S_BITS_PER_SAMPLE_16BIT,
    .channel_format = I2S_CHANNEL_FMT_ONLY_LEFT,
    .communication_format = I2S_COMM_FORMAT_STAND_I2S,
    .intr_alloc_flags = ESP_INTR_FLAG_LEVEL1,
    .dma_buf_count = 8,
    .dma_buf_len = 64,
    .use_apll = false,
    .tx_desc_auto_clear = true,
    .fixed_mclk = 0
  };
  i2s_pin_config_t pins = { .bck_io_num = 26, .ws_io_num = 25, .data_out_num = 22, .data_in_num = I2S_PIN_NO_CHANGE };
  Serial.println(i2s_driver_install(I2S_NUM_0, &config, 0, NULL) == ESP_OK);
  Serial.println(i2s_set_pin(I2S_NUM_0, &pins) == ESP_OK);
}
void loop() {
  wave(0.25);
  size_t sent;
  i2s_write(I2S_NUM_0, samples, sizeof(samples), &sent, portMAX_DELAY);
  if (millis() < 20) Serial.println(sent);
}`);
    t.run(0.3);
    expect(t.text).toMatch(/^1\n1\n512\b/);
    near(t, 440);
  });

  it('plays with I2S.h of the Pico', () => {
    const t = new Trial({ ...PARTS, u: 'raspberry-pi/pico' }, ['u:VBUS a:Vin', 'u:GND1 a:GND', 'u:GP26 a:BCLK', 'u:GP27 a:LRC', 'u:GP28 a:DIN', 'a:SPK+ s:+', 'a:SPK- s:-'], `
#include <I2S.h>
I2S i2s(OUTPUT);
int count = 0;
int16_t sample = 6000;
void setup() {
  Serial.begin(115200);
  i2s.setBCLK(26);
  i2s.setDATA(28);
  i2s.setBitsPerSample(16);
  Serial.println(i2s.begin(16000));
}
void loop() {
  if (count % 16 == 0) sample = -sample;
  i2s.write(sample);
  i2s.write(sample);
  count++;
}`);
    t.run(0.3);
    expect(t.text).toBe('1');
    near(t, 500);
  });

});

/** Prints how loud the last samples were, as a share of the loudest sound. */
const LEVEL = `
void level(const int16_t *samples, int count) {
  int32_t top = 0;
  for (int i = 0; i < count; i++) if (abs(samples[i]) > top) top = abs(samples[i]);
  Serial.println(top);
}`;
const MIC = { u: 'espressif/esp32-devkitc-v4', m: 'generic/inmp441-module' };
const MIC_WIRES = ['u:3V3 m:VDD', 'u:GND1 m:GND', 'u:GPIO14 m:SCK', 'u:GPIO15 m:WS', 'u:GPIO32 m:SD', 'm:L/R m:GND'];
const EAR = `
#include <ESP_I2S.h>
I2SClass ear;
int32_t samples[256];
void setup() {
  Serial.begin(115200);
  ear.setPins(14, 15, -1, 32);
  Serial.println(ear.begin(I2S_MODE_STD, 16000, I2S_DATA_BIT_WIDTH_32BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT));
}
void loop() {
  size_t got = ear.readBytes((char *)samples, sizeof(samples));
  int32_t top = 0;
  for (int i = 0; i < got / 4; i++) top = max(top, abs(samples[i] >> 16));
  Serial.println(top);
}`;
const last = (t: Trial) => Number(t.text.trim().split('\n').at(-1));

describe('a microphone with I2S', () => {
  it('hears how loud it is', () => {
    const t = new Trial(MIC, MIC_WIRES, EAR);
    t.sense('m', { loudness: 0 });
    t.run(0.3);
    const calm = last(t);
    t.sense('m', { loudness: 70 });
    t.run(0.3);
    const loud = last(t);
    expect(t.text).toMatch(/^1\n/);
    expect(calm).toBeLessThan(60);
    expect(loud).toBeGreaterThan(calm * 10);
    expect(t.notes).toEqual([]);
  });

  it('is silent on the other side, and the person is told why', () => {
    const t = new Trial(MIC, [...MIC_WIRES.slice(0, 5), 'm:L/R m:VDD'], EAR);
    t.sense('m', { loudness: 90 });
    t.run(0.3);
    expect(last(t)).toBe(0);
    expect(t.notes.join()).toMatch(/left/);
  });

  it('gives nothing over a wire that leads elsewhere', () => {
    const t = new Trial(MIC, [...MIC_WIRES.slice(0, 4), 'u:GPIO33 m:SD', 'm:L/R m:GND'], EAR);
    t.sense('m', { loudness: 90 });
    t.run(0.3);
    expect(last(t)).toBe(0);
    expect(t.notes).not.toEqual([]);
  });

  it('is read by MicroPython', () => {
    const t = new Trial(MIC, MIC_WIRES, `
from machine import I2S, Pin
import struct
ear = I2S(1, sck=Pin(14), ws=Pin(15), sd=Pin(32), mode=I2S.RX, bits=32, format=I2S.MONO, rate=16000, ibuf=8000)
data = bytearray(1024)
for i in range(4):
    got = ear.readinto(data)
print(got, max(abs(v) >> 16 for v in struct.unpack('<256i', data)))
`, 'python');
    t.sense('m', { loudness: 80 });
    t.run(0.5);
    expect(t.text).toMatch(/^1024 \d{3,}/);
  });

  it('on the XIAO Sense speaks over two lines', () => {
    const t = new Trial({ u: 'seeed/xiao-esp32s3-sense' }, [], `
#include <ESP_I2S.h>
I2SClass ear;
int16_t samples[256];
${LEVEL}
void setup() {
  Serial.begin(115200);
  ear.setPinsPdmRx(42, 41);
  Serial.println(ear.begin(I2S_MODE_PDM_RX, 16000, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO));
}
void loop() {
  size_t got = ear.readBytes((char *)samples, sizeof(samples));
  level(samples, got / 2);
}`);
    t.sense('u', { loudness: 80 });
    t.run(0.3);
    expect(t.text).toMatch(/^1\n/);
    expect(last(t)).toBeGreaterThan(500);
  });
});

describe('PDM.h', () => {
  const PDM = (rate = 16_000) => `
#include <PDM.h>
short samples[256];
volatile int got = 0;
${LEVEL}
void heard() {
  int bytes = PDM.available();
  PDM.read(samples, bytes);
  got = bytes / 2;
}
void setup() {
  Serial.begin(9600);
  PDM.onReceive(heard);
  Serial.println(PDM.begin(1, ${rate}));
}
void loop() {
  if (got) {
    level(samples, got);
    got = 0;
  }
}`;
  it.each(['arduino/nano-33-ble-sense-rev2', 'arduino/nano-rp2040-connect'])('hears with the microphone of %s', (u) => {
    const t = new Trial({ u }, [], PDM());
    t.sense('u', { loudness: 20 });
    t.run(0.3);
    const calm = last(t);
    t.sense('u', { loudness: 80 });
    t.run(0.3);
    expect(t.text).toMatch(/^1\n/);
    expect(last(t)).toBeGreaterThan(calm * 5);
    // 256 samples take 16 ms.
    expect(t.text.split('\n').length).toBeGreaterThan(30);
  });
  it('says what the board cannot do', () => {
    const fast = new Trial({ u: 'arduino/nano-33-ble-sense-rev2' }, [], PDM(44_100));
    fast.run(0.1);
    expect([fast.text, fast.notes.length]).toEqual(['0', 1]);
    const none = new Trial({ u: 'raspberry-pi/pico' }, [], PDM());
    none.run(0.1);
    expect([none.text, none.notes.length]).toEqual(['0', 1]);
  });
});

describe('a WAV file', () => {
  it('is recorded from a microphone and played on a speaker', () => {
    const t = new Trial({ ...PARTS, m: MIC.m }, [...WIRES, 'u:3V3 m:VDD', 'u:GND2 m:GND', 'u:GPIO14 m:SCK', 'u:GPIO15 m:WS', 'u:GPIO32 m:SD', 'm:L/R m:GND'], `
#include <ESP_I2S.h>
I2SClass ear, mouth;
void setup() {
  Serial.begin(115200);
  ear.setPins(14, 15, -1, 32);
  ear.begin(I2S_MODE_STD, 16000, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO, I2S_STD_SLOT_LEFT);
  size_t size;
  uint8_t *wav = ear.recordWAV(1, &size);
  Serial.println(size);
  Serial.println(millis() / 100);
  mouth.setPins(26, 25, 22);
  mouth.begin(I2S_MODE_STD, 16000, I2S_DATA_BIT_WIDTH_16BIT, I2S_SLOT_MODE_MONO);
  mouth.playWAV(wav, size);
}
void loop() {}`);
    t.sense('m', { loudness: 95 });
    t.run(1.5);
    expect(t.text).toMatch(/^32044\n1[01]$/);
    near(t, 500, 0.01);
  });
});

describe('machine.I2S of MicroPython', () => {
  const PYTHON = (wires: string) => `
from machine import I2S, Pin
import math, struct
audio = I2S(0, ${wires}, mode=I2S.TX, bits=16, format=I2S.MONO, rate=16000, ibuf=8000)
wave = bytearray()
for i in range(400):
    wave += struct.pack('<h', int(8000 * math.sin(2 * math.pi * 440 * i / 16000)))
while True:
    audio.write(wave)
`;
  it('plays on an ESP32', () => {
    const t = new Trial(PARTS, WIRES, PYTHON('sck=Pin(26), ws=Pin(25), sd=Pin(22)'), 'python');
    t.run(0.6);
    near(t, 440);
  });
  it('wants the two clock pins side by side on a Pico', () => {
    const t = new Trial({ u: 'raspberry-pi/pico' }, [], PYTHON('sck=Pin(16), ws=Pin(18), sd=Pin(20)'), 'python');
    t.rig.run(0.3);
    expect(t.board.problem?.text.en).toMatch(/has to be the pin after sck/);
  });
});
