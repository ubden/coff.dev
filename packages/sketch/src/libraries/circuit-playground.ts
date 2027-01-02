import { takes } from '../core.ts';
import { BitMicrophone } from '../devices/motion-mpu6886.ts';
import type { Library } from '../library.ts';
import type { Machine, Ref } from '../machine.ts';

/** Names that both boards have on the same numbers. */
const SAME = { CPLAY_LEFTBUTTON: 4, CPLAY_RIGHTBUTTON: 5, CPLAY_SLIDESWITCHPIN: 7, CPLAY_NEOPIXELPIN: 8, CPLAY_REDLED: 13, CPLAY_LIGHTSENSOR: 22, CPLAY_THERMISTORPIN: 23, CPLAY_SPEAKER_SHUTDOWN: 11, CPLAY_LIS3DH_CS: -1, CPLAY_LIS3DH_INTERRUPT: 27, CPLAY_LIS3DH_ADDRESS: 0x19 };
/** The pads that `readCap` reads, by the number the program gives. The Express feels seven of them, because A0 is its loudspeaker and D12 is one pin with it. */
const PADS = [0, 1, 2, 3, 6, 9, 10, 12];

/** The Bluefruit counts the time until a pad is full. The Express has a circuit for it that gives 0 to 1023. */
const bluefruit = (m: Machine): boolean => m.world.chip.model.startsWith('nrf');

/** The Express and the Bluefruit make another number of the same sound. */
const gain = (m: Machine): number => (bluefruit(m) ? 2 : 9);
/** Samples in a second. */
const pace = (m: Machine): number => (bluefruit(m) ? 16_000 : 22_000);
/** How far the samples swing at this loudness, so that the library finds the same decibels in them. */
function swing(m: Machine): number {
  for (const n of m.world.chip.pins.keys()) for (const { device } of m.world.bus.at(n)) if (device instanceof BitMicrophone) return (1023 / gain(m)) * 2e-5 * 10 ** ((30 + 90 * device.loudness) / 20);
  return 0;
}

const FUNCTIONS: Library['functions'] = {
  // The pad A0 leads to the amplifier of the loudspeaker.
  'uint8_t cplay_bell_()': (m: Machine) => (bluefruit(m) ? 14 : 12),
  /** What a finger on a pad gives. The numbers of a real board depend on the finger, the table and the wire on the pad, and stay on the same side of the limits that Adafruit's examples use. */
  'int cplay_pad_(int p, int samples)': (m: Machine, p: number, samples: number) => {
    if (bluefruit(m)) {
      if (!PADS.includes(p) || !samples) return 0;
      takes(m, samples * 30);
      return Math.round(samples * (m.world.touched(p) ? 45 + 3 * m.world.chance() : 0.4 * m.world.chance()));
    }
    if (!PADS.includes(p) || p === 12) return 0;
    takes(m, 500);
    return Math.round((m.world.touched(p) ? 960 : 380) + 12 * m.world.chance());
  },
  'void cplay_hear_(int16_t* buf, int count)': (m: Machine, to: Ref, count: number) => {
    const most = swing(m);
    for (let i = 0; i < count && to.i + i < to.at.length; i++) to.at[to.i + i] = Math.round(most * (2 * m.world.chance() - 1));
    return takes(m, (count / pace(m)) * 1e6);
  },
  'float cplay_loud_(int ms)': (m: Machine) => {
    const top = Math.round(swing(m));
    return Math.fround(top ? 20 * Math.log10(((top / 1023) * gain(m)) / 2e-5) : 52);
  },
  'void cplay_sound_()': (m: Machine) => {
    m.world.note('cplay sound', 'Kayıtlı ses (playSound) burada duyulmaz: program sesin süresi kadar bekler. playTone ile çalınan notalar duyulur.', 'A recorded sound (playSound) is not heard here: the program waits as long as the sound lasts. The notes of playTone are heard.');
    return 0;
  },
};

const CODE = `
typedef Adafruit_NeoPixel Adafruit_CPlay_NeoPixel;
typedef Adafruit_LIS3DH Adafruit_CPlay_LIS3DH;
class Adafruit_CPlay_Mic {
 public:
  void capture(int16_t* buf, uint16_t nSamples) { cplay_hear_(buf, nSamples); }
  float soundPressureLevel(uint16_t ms) { delay(ms); return cplay_loud_(ms); }
  int peak(uint16_t ms) { int v = map((long)soundPressureLevel(ms), 56, 130, 0, 350); return constrain(v, 0, 350); }
};
class Adafruit_CPlay_Speaker {
 public:
  void begin() { on(); }
  void end() { off(); }
  void set(uint8_t value) { analogWrite(cplay_bell_(), value); }
  void playSound(const uint8_t* data, uint32_t length, uint16_t sampleRate, bool wait = true) { cplay_sound_(); if (wait && sampleRate) delay(length * 1000UL / sampleRate); }
  void say(const uint8_t* addr) { cplay_sound_(); }
  void enable(bool e) { digitalWrite(CPLAY_SPEAKER_SHUTDOWN, e); }
  void on() { enable(true); }
  void off() { enable(false); }
};
class Adafruit_CircuitPlayground {
 public:
  Adafruit_CPlay_NeoPixel strip;
  Adafruit_CPlay_LIS3DH lis;
  Adafruit_CPlay_Mic mic;
  Adafruit_CPlay_Speaker speaker;
  Adafruit_CircuitPlayground() : strip(10, CPLAY_NEOPIXELPIN, NEO_GRB + NEO_KHZ800), lis(&Wire1) {}
  bool begin(uint8_t brightness = 20) {
    pinMode(CPLAY_REDLED, OUTPUT);
    pinMode(cplay_bell_(), OUTPUT);
    pinMode(CPLAY_LEFTBUTTON, INPUT_PULLDOWN);
    pinMode(CPLAY_RIGHTBUTTON, INPUT_PULLDOWN);
    pinMode(CPLAY_SLIDESWITCHPIN, INPUT_PULLUP);
    pinMode(CPLAY_SPEAKER_SHUTDOWN, OUTPUT);
    digitalWrite(CPLAY_SPEAKER_SHUTDOWN, HIGH);
    strip.begin();
    strip.show();
    strip.setBrightness(brightness);
    return lis.begin(CPLAY_LIS3DH_ADDRESS);
  }
  bool slideSwitch() { return digitalRead(CPLAY_SLIDESWITCHPIN); }
  bool leftButton() { return digitalRead(CPLAY_LEFTBUTTON); }
  bool rightButton() { return digitalRead(CPLAY_RIGHTBUTTON); }
  void redLED(bool v) { digitalWrite(CPLAY_REDLED, v); }
  void playTone(uint16_t freq, uint16_t time, bool wait = true) {
    tone(cplay_bell_(), freq, time);
    delay(time);
    if (wait) delay(time);
  }
  uint16_t lightSensor() { return analogRead(CPLAY_LIGHTSENSOR); }
  int16_t soundSensor() { int16_t x; mic.capture(&x, 1); return x; }
  float temperature() {
    double ohms = 1023.0 * SERIESRESISTOR / analogRead(CPLAY_THERMISTORPIN) - SERIESRESISTOR;
    return 1.0 / (log(ohms / THERMISTORNOMINAL) / BCOEFFICIENT + 1.0 / (TEMPERATURENOMINAL + 273.15)) - 273.15;
  }
  float temperatureF() { return temperature() * 9.0 / 5.0 + 32.0; }
  uint16_t readCap(uint8_t p, uint8_t samples = 10) { return cplay_pad_(p, samples); }
  float motionX() { sensors_event_t e; lis.getEvent(&e); return e.acceleration.x; }
  float motionY() { sensors_event_t e; lis.getEvent(&e); return e.acceleration.y; }
  float motionZ() { sensors_event_t e; lis.getEvent(&e); return e.acceleration.z; }
  void setAccelRange(lis3dh_range_t range) { lis.setRange(range); }
  void setAccelTap(uint8_t c, uint8_t clickthresh) { lis.setClick(c, clickthresh, 10, 20, 255); }
  uint8_t getAccelTap() { return (lis.getClick() >> 8) & 0x3; }
  void clearPixels() { strip.clear(); strip.show(); }
  void setPixelColor(uint8_t p, uint32_t c) { strip.setPixelColor(p, c); strip.show(); }
  void setPixelColor(uint8_t p, uint8_t r, uint8_t g, uint8_t b) { strip.setPixelColor(p, r, g, b); strip.show(); }
  void setBrightness(uint16_t b) { strip.setBrightness(b); }
  uint8_t sine8(uint8_t x) { return strip.sine8(x); }
  uint8_t gamma8(uint8_t x) { return strip.gamma8(x); }
  uint32_t colorWheel(uint8_t x) {
    x = 255 - x;
    if (x < 85) return strip.Color(255 - x * 3, 0, x * 3);
    if (x < 170) { x -= 85; return strip.Color(0, x * 3, 255 - x * 3); }
    x -= 170;
    return strip.Color(x * 3, 255 - x * 3, 0);
  }
  void senseColor(uint8_t& red, uint8_t& green, uint8_t& blue) {
    uint8_t before = strip.getBrightness();
    strip.setBrightness(255);
    setPixelColor(1, 255, 0, 0);
    delay(LIGHT_SETTLE_MS);
    uint16_t r = lightSensor();
    setPixelColor(1, 0, 255, 0);
    delay(LIGHT_SETTLE_MS);
    uint16_t g = lightSensor();
    setPixelColor(1, 0, 0, 255);
    delay(LIGHT_SETTLE_MS);
    uint16_t b = lightSensor();
    setPixelColor(1, 0);
    strip.setBrightness(before);
    red = min(255, r / 4);
    green = min(255, g / 4);
    blue = min(255, b / 4);
  }
  uint32_t senseColor() { uint8_t r, g, b; senseColor(r, g, b); return ((uint32_t)r << 16) | ((uint32_t)g << 8) | b; }
  bool isExpress() { return true; }
};
Adafruit_CircuitPlayground CircuitPlayground;
`;

const CIRCUIT_PLAYGROUND: Library = {
  needs: ['Adafruit_NeoPixel.h', 'Adafruit_LIS3DH.h', 'Adafruit_Sensor.h', 'Wire.h'],
  functions: FUNCTIONS,
  constants: { ...SAME, LIGHT_SETTLE_MS: 100, SERIESRESISTOR: 10_000, THERMISTORNOMINAL: 10_000, TEMPERATURENOMINAL: 25, BCOEFFICIENT: 3380 },
  code: CODE,
  lacks: (macros) =>
    macros['ARDUINO_NRF52840_CIRCUITPLAY'] || macros['ARDUINO_SAMD_CIRCUITPLAYGROUND_EXPRESS']
      ? undefined
      : { tr: 'Bu kütüphane yalnız Circuit Playground kartları içindir: kartın kendi düğmelerini, ışıklarını ve sensörlerini kullanır. Burada Circuit Playground Express ve Bluefruit ile çalışır.', en: 'This library is only for the Circuit Playground boards: it uses their own buttons, lights and sensors. Here it works with the Circuit Playground Express and the Bluefruit.' },
};

/** The library has had both names. */
export const PLAYGROUND: Record<string, Library> = { 'Adafruit_CircuitPlayground.h': CIRCUIT_PLAYGROUND, 'Adafruit_Circuit_Playground.h': CIRCUIT_PLAYGROUND };
