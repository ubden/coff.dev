import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { build } from '../src/index.ts';
import { Trial } from './show.ts';

/** What programs from the pages of M5Stack use besides the plain things, on the boards that have a display. */

const CORE = 'm5stack/core-basic';
const STICK = 'm5stack/stickc-plus2';
const ATOM = 'm5stack/atoms3';
const on = (board: string, setup: string, loop = '', before = '') => new Trial({ u: board }, [], `#include <M5Unified.h>\n${before}\nvoid setup() { Serial.begin(115200); M5.begin(); ${setup} }\nvoid loop() { M5.update(); ${loop} delay(5); }`);
const said = (t: Trial): string[] => t.text.split(/\s*\n/);
const press = (t: Trial, key: string, seconds: number): Trial => t.hold('u', { pressed: [key] }).run(seconds).hold('u', { pressed: [] });
const dot = (t: Trial, x: number, y: number): number[] => {
  const p = t.screen('u')!;
  return [...p.pixels.slice((y * p.width + x) * 4, (y * p.width + x) * 4 + 3)];
};
const bright = (t: Trial, x: number, y: number): boolean => dot(t, x, y)[0]! > 90;

describe('the display of M5GFX', () => {
  it('draws a QR code that fills its place and grows with the text', () => {
    // 19 letters need version 2 with 25 squares: 8 dots for each in 210, and 5 dots of white around.
    const t = on(CORE, 'M5.Display.fillScreen(TFT_BLUE); M5.Display.qrcode("https://example.com", 60, 20, 210);').run(0.9);
    expect([bright(t, 62, 22), bright(t, 65, 25), bright(t, 65 + 8, 25 + 8), bright(t, 65 + 16, 25 + 16), bright(t, 269, 229)]).toEqual([true, false, true, false, true]);
    expect(dot(t, 59, 20)[0]).toBe(0);
    // With a margin four squares stay white on every side, so the squares are smaller: 5 dots and 42 around.
    const framed = on(CORE, 'M5.Display.qrcode("https://example.com", 60, 20, 210, 1, true);').run(0.9);
    expect([bright(framed, 60 + 41, 20 + 41), bright(framed, 60 + 42, 20 + 42)]).toEqual([true, false]);
    // Without a place it lies in the middle and takes nine tenths of the shorter side.
    const middle = on(ATOM, 'M5.Display.qrcode("M5");').run(0.9);
    expect([bright(middle, 5, 64), bright(middle, 6, 64), bright(middle, 120, 64), bright(middle, 121, 64), middle.notes]).toEqual([false, true, true, false, []]);
    expect(on(ATOM, 'M5.Display.qrcode("a long text that needs many more squares than this", 0, 0, 20);').run(0.9).notes).toEqual([expect.stringMatching(/needs \d+ x \d+ squares, but the place for it has 20 dots/)]);
  });

  it('goes from one color to another in an area', () => {
    const t = on(CORE, `M5.Display.setBrightness(255);
      M5.Display.fillGradientRect(0, 0, 100, 50, TFT_RED, TFT_BLUE, lgfx::HLINEAR);
      M5.Display.fillGradientRect(0, 60, 100, 50, TFT_RED, TFT_BLUE, lgfx::VLINEAR);
      M5.Display.fillGradientRect(0, 120, 51, 51, TFT_WHITE, TFT_BLACK);`).run(0.8);
    const [left, right] = [dot(t, 1, 25), dot(t, 98, 25)];
    expect([left[0]! > 240, left[2]! < 15, right[0]! < 15, right[2]! > 240]).toEqual([true, true, true, true]);
    expect([dot(t, 50, 61)[0]! > 230, dot(t, 50, 108)[2]! > 230, dot(t, 25, 145)[0]! > 240, dot(t, 0, 120)[0]! < 10]).toEqual([true, true, true, true]);
  });

  it('turns a picture from a list on its way, with the names for DMA too', () => {
    const t = on(CORE, `M5.Display.setBrightness(255); M5.Display.setSwapBytes(true);
      M5.Display.pushImageRotateZoom(100, 100, 0.5, 0.5, 90, 20, 20, 2, 2, four);
      M5.Display.pushImageDMA(200, 100, 2, 2, four); M5.Display.waitDMA();`, '', 'const uint16_t four[] = {0xF800, 0x07E0, 0x001F, 0xFFFF};').run(0.6);
    // A quarter turn with the clock: what was at the left above is at the right above.
    expect([dot(t, 110, 90), dot(t, 110, 110), dot(t, 90, 90), dot(t, 90, 110)]).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 255]]);
    expect([dot(t, 200, 100), dot(t, 201, 100), dot(t, 200, 101), t.notes]).toEqual([[255, 0, 0], [0, 255, 0], [0, 0, 255], []]);
  });

  it('draws buttons, and leaves the look of the text as it was', () => {
    const t = on(CORE, `M5.Display.setBrightness(255); M5.Display.setTextSize(3); M5.Display.setTextColor(TFT_RED);
      knob.initButton(&M5.Display, 100, 100, 80, 40, TFT_WHITE, TFT_BLUE, TFT_YELLOW, "Start", 2); knob.drawButton();
      Serial.printf("%.0f\\n", M5.Display.getTextSizeX());
      knob.press(true); Serial.printf("%d %d\\n", knob.justPressed(), knob.isPressed());
      knob.press(true); knob.press(false); Serial.printf("%d\\n", knob.justReleased());
      Serial.printf("%d %d %d\\n", knob.contains(60, 80), knob.contains(139, 119), knob.contains(140, 100));
      auto old = M5.Display.getTextStyle(); M5.Display.setTextSize(1); M5.Display.setTextStyle(old); Serial.printf("%.0f\\n", M5.Display.getTextSizeX());`, '', 'LGFX_Button knob;').run(0.8);
    expect([said(t), t.notes]).toEqual([['3', '1 1', '1', '1 1 0', '3'], []]);
    expect([dot(t, 65, 100), dot(t, 100, 80), dot(t, 58, 100)]).toEqual([[0, 0, 255], [255, 255, 255], [0, 0, 0]]);
  });

  it('takes the places for text by both of their names', () => {
    const t = on(ATOM, 'M5.Display.setTextDatum(textdatum_t::middle_center); Serial.print(M5.Display.getTextDatum()); M5.Display.setTextDatum(lgfx::textdatum_t::bottom_right); Serial.print(M5.Display.getTextDatum());').run(0.5);
    expect(t.text).toBe('510');
  });
});

describe('the keys of M5Unified', () => {
  it('can be handed on', () => {
    const t = on(CORE, 'Button_Class &a = M5.getButton(0); Serial.println(a.isPressed()); show(M5.getDisplay(0), M5.BtnB);', 'if (wasClicked(M5.getButton(1))) Serial.println("B");', 'bool wasClicked(m5::Button_Class &b) { return b.wasClicked(); }\nvoid show(M5GFX &d, m5::Button_Class &b) { Serial.printf("%d %d\\n", d.width(), b.isPressed()); }').run(0.5);
    press(t, 'GPIO38', 0.1).run(0.1);
    expect([said(t), t.notes]).toEqual([['0', '320 0', 'B'], []]);
  });

  it('say that no finger is on a display without a touch panel', () => {
    const t = on(CORE, 'Serial.println(M5.Touch.getCount());', `auto d = M5.Touch.getDetail(); if (d.state == m5::touch_state_t::touch_begin || d.wasDragStart() || d.deltaX()) Serial.println("finger");`).run(0.6);
    expect([t.text, t.notes]).toEqual(['0', [expect.stringMatching(/does not feel fingers/)]]);
  });
});

describe('the power of a board of M5Stack', () => {
  it('says what its chip can tell, and no more', () => {
    const ask = `Serial.printf("%d %d %d %d\\n", M5.Power.isCharging(), (int)M5.Power.getChargeState(), M5.Power.getType() == m5::Power_Class::pmic_ip5306, M5.Power.getExtOutput()); if (M5.Power.isCharging()) Serial.println("charging");`;
    expect(on(CORE, ask).run(0.4).text).toMatch(/^0 \d+ 1 0$/);
    expect(on(STICK, ask).run(0.4).text).toMatch(/^0 0 0 0$/);
  });

  it('cannot switch the red socket, and says so', () => {
    const t = on(CORE, 'M5.Power.setExtOutput(false); Serial.println(M5.Power.getExtOutput());').run(0.4);
    expect([t.text, t.notes]).toEqual(['0', [expect.stringMatching(/red socket.*setExtOutput\(\) gives false/)]]);
  });

  it('wakes up at a time of the day', () => {
    const t = on(STICK, 'Serial.println(++n); if (n < 2) { M5.Rtc.setDateTime({{2028, 5, 1}, {7, 59, 58}}); M5.Power.timerSleep(rtc_time_t{8, 0, 0}); }', '', 'RTC_DATA_ATTR int n = 0;').run(1);
    expect(t.text).toBe('1');
    t.run(5);
    expect(said(t)).toEqual(['1', '2']);
  });
});

describe('the sound and the movement of a board of M5Stack', () => {
  it('can be set up by a list of settings', () => {
    const t = on(STICK, 'auto s = M5.Speaker.config(); s.sample_rate = 48000; M5.Speaker.config(s); Serial.println(M5.Speaker.config().sample_rate); auto e = M5.Mic.config(); e.magnification = 32; M5.Mic.config(e); Serial.println(M5.Mic.config().magnification);').run(0.4);
    expect([said(t), t.notes]).toEqual([['48000', '32'], []]);
  });

  it('gives the measured values as lists too', () => {
    const t = on(ATOM, 'delay(50); M5.Imu.update(); auto d = M5.Imu.getImuData(); Serial.printf("%.0f %.0f %.0f", d.accel.value[2], d.value[2], d.sensor[0].z);').run(0.6);
    expect(t.text).toBe('1 1 1');
  });
});

describe('the log of M5Unified', () => {
  it('writes the lines with a level as soon as the program asks for them', () => {
    const t = on(ATOM, 'M5.setLogDisplayIndex(0); M5.Log.setLogLevel(m5::log_target_serial, ESP_LOG_INFO); M5.Log.setEnableColor(m5::log_target_serial, false);\nM5_LOGI("size %d", 7); M5_LOGD("small");\nM5.Log(ESP_LOG_WARN, "plain");').run(0.5);
    expect(said(t)).toEqual([expect.stringMatching(/^\[ *\d+\]\[I\]\[sketch\.ino:4\] size 7$/), 'plain']);
  });
});

describe('M5Unified on a board of somebody else', () => {
  it('takes an ESP32-S3 for a StampS3, as the library does', () => {
    const t = new Trial({ u: 'espressif/esp32-s3-devkitc-1' }, [], '#include <M5Unified.h>\nvoid setup() { Serial.begin(115200); M5.begin(); Serial.println(M5.getBoard() == m5::board_t::board_M5StampS3); }\nvoid loop() { delay(10); }').run(0.5);
    expect([t.text, t.notes]).toEqual(['1', [expect.stringMatching(/takes it for a StampS3: M5\.BtnA is the key BOOT at GPIO0/)]]);
  });

  it('says that LovyanGFX runs on an RP2040, but not here', () => {
    const { problem } = build('#include <LovyanGFX.hpp>\nvoid setup() {}\nvoid loop() {}', load('raspberry-pi/pico'), 'arduino');
    expect(problem?.text.en).toMatch(/The real library also runs on boards with an RP2040/);
  });
});

describe('MicroPython on a board of M5Stack', () => {
  it('names the system that the modules of M5Stack come with', () => {
    expect(() => new Trial({ u: CORE }, [], 'import M5\nfrom M5 import *\nM5.begin()\n', 'python').run(0.5)).toThrow(/comes with UIFlow.*M5Unified\.h/s);
  });
});

describe('the memory of an ESP32', () => {
  it('is given by heap_caps_malloc, and a cast can take the type of something else', () => {
    const t = new Trial({ u: 'espressif/esp32-devkitc-v4' }, [], `#include <esp_heap_caps.h>
int16_t *data;
void setup() {
  Serial.begin(115200);
  data = (typeof(data))heap_caps_malloc(20 * sizeof(int16_t), MALLOC_CAP_8BIT);
  data[19] = -7;
  Serial.println(data[19]);
  Serial.println(heap_caps_get_free_size(MALLOC_CAP_INTERNAL) > 100000);
  heap_caps_free(data);
}
void loop() {}`).run(0.2);
    expect([said(t), t.notes]).toEqual([['-7', '1'], []]);
  });
});
