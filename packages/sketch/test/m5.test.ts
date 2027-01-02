import { describe, expect, it } from 'vitest';
import { load } from '../../project/test/desk.ts';
import { build } from '../src/index.ts';
import { Trial } from './show.ts';

const CORE = 'm5stack/core-basic';
const STICK = 'm5stack/stickc-plus2';
const ATOM = 'm5stack/atoms3';
const on = (board: string, setup: string, loop = '', parts: Record<string, string> = {}, wires: string[] = [], before = '') =>
  new Trial({ u: board, ...parts }, wires, `#include <M5Unified.h>
${before}
void setup() { Serial.begin(115200); auto cfg = M5.config(); ${setup.includes('M5.begin(') ? '' : 'M5.begin(cfg);'} ${setup} }
void loop() { M5.update(); ${loop} delay(5); }`);
// M5.begin takes a quarter of a second, most of it for the display.
const press = (t: Trial, key: string, seconds: number): Trial => t.hold('u', { pressed: [key] }).run(seconds).hold('u', { pressed: [] });

describe('M5Unified', () => {
  it('knows on which board it runs, and where its plugs are', () => {
    const say = `Serial.printf("%d %d %d %d\\n", M5.getBoard(), M5.getDisplayCount(), M5.getPin(m5::pin_name_t::ex_i2c_sda), M5.getPin(m5::pin_name_t::ex_i2c_scl)); if (M5.getBoard() == m5::board_t::board_M5AtomS3) Serial.println("S3");`;
    const seen = [CORE, STICK, ATOM, 'm5stack/atom-lite', 'm5stack/atoms3-lite', 'm5stack/stamp-s3'].map((board) => {
      const t = on(board, say).run(0.3);
      expect([board, t.notes]).toEqual([board, []]);
      return t.text;
    });
    expect(seen).toEqual(['1 1 21 22', '5 1 32 33', '11 1 2 1\nS3', '128 0 26 32', '137 0 2 1', '136 0 13 15']);
    expect(on('espressif/esp32-devkitc-v4', say).run(0.3).notes).toEqual([expect.stringMatching(/made for the boards of M5Stack/)]);
  });

  it('follows its keys: pressed, let go, held, clicked twice', () => {
    const t = on(CORE, '', `
      if (M5.BtnA.wasPressed()) Serial.println("down");
      if (M5.BtnA.wasHold()) Serial.println("hold");
      if (M5.BtnA.wasReleased()) Serial.println("up");
      if (M5.BtnA.wasClicked()) Serial.println("click");
      if (M5.BtnA.wasDecideClickCount()) Serial.printf("count %d\\n", M5.BtnA.getClickCount());
      static bool told = false; if (M5.BtnC.pressedFor(300) && !told) { told = true; Serial.println("C long"); }`).run(0.4);
    press(t, 'GPIO39', 0.1).run(0.1);
    expect(t.text.split(/\s*\n/)).toEqual(['down', 'up', 'click']);
    press(t, 'GPIO39', 0.1).run(0.8);
    expect(t.text.split(/\s*\n/).slice(3)).toEqual(['down', 'up', 'click', 'count 2']);
    press(t, 'GPIO39', 0.7).run(0.1);
    expect(t.text.split(/\s*\n/).slice(7)).toEqual(['down', 'hold', 'up']);
    press(t, 'GPIO37', 0.5).run(0.1);
    expect([t.text.split(/\s*\n/).slice(10), t.notes]).toEqual([['C long'], []]);
  });

  it('says what is missing when a key never answers', () => {
    const t = new Trial({ u: CORE }, [], '#include <M5Unified.h>\nvoid setup() { M5.begin(); }\nvoid loop() { if (M5.BtnA.wasPressed()) M5.Display.print("x"); delay(5); }').run(0.8);
    expect(t.notes).toEqual([expect.stringMatching(/write M5\.update\(\); into loop\(\)/)]);
    expect(on(ATOM, '', 'if (M5.BtnB.wasPressed()) M5.Display.print("x");').run(0.5).notes).toEqual(['This board has no key BtnB.']);
  });

  it('feels how the board is held and how it turns', () => {
    const t = on(ATOM, 'Serial.println(M5.Imu.getType() == m5::imu_mpu6886);', `
      static uint32_t next = 0;
      if (millis() >= next && M5.Imu.update()) { next = millis() + 100; auto d = M5.Imu.getImuData(); float t; M5.Imu.getTemp(&t); Serial.printf("%.2f %.2f %.2f / %.0f %.0f %.0f / %.1f\\n", d.accel.x, d.accel.y, d.accel.z, d.gyro.x, d.gyro.y, d.gyro.z, t); }`).run(0.5);
    expect([t.notes, t.text.split(/\s*\n/)[0]]).toEqual([[], '1']);
    const last = () => t.text.split(/\s*\n/).at(-1)!;
    expect(last()).toMatch(/^-?0\.00 -?0\.00 1\.00 \/ -?0 -?0 -?0 \//);
    t.sense('u', { roll: 90 }).run(1.5);
    const [x] = last().split(' ').map(Number);
    expect(Math.abs(x!)).toBeCloseTo(1, 1);
    t.sense('u', { roll: 0, celsius: 31, spin: 100 }).run(2);
    expect(last()).toMatch(/1\.00 \/ -?0 -?0 100 \/ 3[01]\.\d/);
  });

  it('turns the axes when a program asks for it', () => {
    const t = on(ATOM, `float x, y, z; M5.Imu.setAxisOrderRightHanded(m5::IMU_Class::axis_z_pos, m5::IMU_Class::axis_x_pos); delay(50); M5.Imu.update(); M5.Imu.getAccel(&x, &y, &z); Serial.printf("%.1f %.1f %.1f\\n", x, y, z);`).run(0.6);
    expect(t.text.replaceAll('-0.0', '0.0')).toBe('1.0 0.0 0.0');
  });

  it('makes sounds while the program goes on', () => {
    const t = on(STICK, 'M5.Speaker.setVolume(255); M5.Speaker.tone(880, 200, 0); M5.Speaker.tone(440, 200, 0, false); Serial.println(M5.Speaker.isPlaying());').run(0.35);
    expect(t.rig.bench.sound('u')).toMatchObject({ hertz: 880 });
    t.run(0.2);
    expect(t.rig.bench.sound('u')).toMatchObject({ hertz: 440 });
    t.run(0.4);
    expect([t.rig.bench.sound('u'), t.text, t.notes]).toEqual([undefined, '1', []]);
    const loud = (volume: number) => on(CORE, `M5.Speaker.setVolume(${volume}); M5.Speaker.tone(1000);`).run(0.4).rig.bench.sound('u')?.volume ?? 0;
    expect([loud(64) < loud(128), loud(128) < loud(255), loud(0)]).toEqual([true, true, 0]);
    expect(on(ATOM, 'M5.Speaker.tone(880, 100);').run(0.4).notes).toEqual(['This board has no speaker, so M5.Speaker makes no sound.']);
  });

  it('hears how loud it is', () => {
    const t = on(STICK, 'M5.Speaker.end(); M5.Mic.begin();', `
      static int16_t data[256]; static int n = 0;
      if (M5.Mic.record(data, 256, 16000) && ++n % 20 == 0) { int top = 0; for (int i = 0; i < 256; i++) top = max(top, abs(data[i])); Serial.println(top); }`);
    const top = () => Number(t.text.split(/\s*\n/).at(-1));
    t.sense('u', { loudness: 5 }).run(1.5);
    const quiet = top();
    t.sense('u', { loudness: 90 }).run(1.5);
    expect([t.notes, top() > 4 * quiet]).toEqual([[], true]);
    expect(on(ATOM, 'static int16_t d[64]; M5.Mic.record(d, 64);').run(0.4).notes.length).toBe(1);
  });

  it('keeps the time in its clock chip', () => {
    const t = on(STICK, `
      M5.Rtc.setDateTime({{2028, 2, 28}, {23, 59, 58}});
      auto d = M5.Rtc.getDate(); Serial.printf("%d %d %d\\n", d.month, d.date, d.weekDay);
      delay(3000);
      m5::rtc_datetime_t dt; if (M5.Rtc.getDateTime(&dt)) Serial.printf("%d-%d-%d %d %d:%d:%d\\n", dt.date.year, dt.date.month, dt.date.date, dt.date.weekDay, dt.time.hours, dt.time.minutes, dt.time.seconds);
      M5.Rtc.setSystemTimeFromRtc(); time_t now = time(nullptr); Serial.println(gmtime(&now)->tm_year);
      Serial.println(M5.Rtc.setDateTime({{2028, 13, 1}, {0, 0, 0}}));`).run(3.5);
    expect(t.text.split(/\s*\n/)).toEqual(['2 28 1', '2028-2-29 2 0:0:1', '128', '0']);
    expect(t.notes).toEqual([expect.stringMatching(/The clock was not set/)]);
    expect(on(CORE, 'Serial.println(M5.Rtc.getTime().hours);').run(0.4).notes).toEqual([expect.stringMatching(/no clock chip inside/)]);
  });

  it('sleeps and wakes up again', () => {
    const t = on(STICK, 'Serial.println(++n); M5.Display.fillScreen(TFT_RED); if (n < 2) M5.Power.timerSleep(2);', '', {}, [], 'RTC_DATA_ATTR int n = 0;').run(1);
    expect(t.text).toBe('1');
    t.run(2.5);
    expect(t.text.split(/\s*\n/)).toEqual(['1', '2']);
    const key = on(STICK, 'Serial.println("on"); delay(100); M5.Power.deepSleep(0xFFFFFFFFFFFFFFFF);').run(1);
    press(key, 'GPIO35', 0.3).run(1);
    expect(key.text.split(/\s*\n/)).toEqual(['on', 'on']);
    const off = on(STICK, 'Serial.println("on"); M5.Power.powerOff(); Serial.println("never");').run(1);
    expect([off.text, off.notes]).toEqual(['on', [expect.stringMatching(/The program has switched the board off/)]]);
  });

  it('measures its battery', () => {
    const t = on(STICK, 'Serial.printf("%d %d", M5.Power.getBatteryLevel(), M5.Power.getBatteryVoltage());').run(0.4);
    expect(t.text).toBe('100 4100');
    expect(on(ATOM, 'Serial.println(M5.Power.getBatteryLevel());').run(0.4).text).toBe('-2');
  });

  it('writes into its log, on the display too', () => {
    const t = on(ATOM, 'M5_LOGI("hidden %d", 1); M5.Log.printf("seen %d\\n", 2); M5.setLogDisplayIndex(0); M5.Log.println("both");').run(0.5);
    expect(t.text.split(/\s*\n/)).toEqual(['seen 2', 'both']);
    expect(t.notes).toEqual([expect.stringMatching(/Core Debug Level/)]);
    const p = t.screen('u')!;
    expect(p.pixels.some((v, i) => i % 4 === 0 && v > 200 && i / 4 < p.width * 8)).toBe(true);
  });

  it('lights the colored light of the boards without a display', () => {
    const t = on('m5stack/atom-lite', 'M5.Led.setBrightness(255); M5.Led.setAllColor(255, 0, 0);').run(0.2);
    expect(t.notes).toEqual([]);
    expect(t.rig.wiring.device('u')!.light('0')!.color).toBe(0xff0000);
  });

  it('reads units at the red socket', () => {
    const wires = ['u:GPIO32 s:SDA', 'u:GPIO33 s:SCL', 'u:5V s:5V', 'u:GND2 s:GND'];
    const t = on(STICK, 'M5.Ex_I2C.begin(); Serial.println(M5.Ex_I2C.scanID(0x53)); Serial.println(M5.Ex_I2C.readRegister8(0x53, 0x00, 100000), HEX); Serial.println(M5.Ex_I2C.scanID(0x54));', '', { s: 'm5stack/unit-accel' }, wires).run(0.5);
    expect([t.text.split(/\s*\n/), t.notes]).toEqual([['1', 'E5', '0'], []]);
  });

  it('can be told where its chips are', () => {
    const t = on(CORE, 'Serial.println(M5.Ex_I2C.scanID(0x53));', '', { s: 'm5stack/unit-accel' }, ['u:GPIO21_3 s:SDA', 'u:GPIO22_3 s:SCL', 'u:5V_5 s:5V', 'u:GND_5 s:GND']).run(0.5);
    expect(t.text).toBe('1');
  });
});

describe('a board without an ESP32', () => {
  it.each(['M5Unified.h', 'M5GFX.h', 'M5Stack.h', 'M5StickCPlus2.h', 'M5AtomS3.h'])('says that %s is for other boards', (name) => {
    for (const id of ['arduino/uno-r3', 'raspberry-pi/pico-w', 'wemos/d1-mini']) {
      const { problem } = build(`#include <${name}>\nvoid setup() {}\nvoid loop() {}`, load(id), 'arduino');
      expect(problem?.text.en).toMatch(`"${name}" is for the boards of M5Stack with an ESP32`);
      expect(problem?.line).toBe(1);
    }
  });
});

describe('the older libraries of M5Stack', () => {
  const old = (setup: string, loop = '') => new Trial({ u: CORE }, [], `#include <M5Stack.h>\nvoid setup() { M5.begin(); ${setup} }\nvoid loop() { M5.update(); ${loop} delay(5); }`);

  it('M5Stack.h draws like TFT_eSPI and reads three keys', () => {
    const t = old('M5.Lcd.fillRect(0, 0, 20, 10, RED); M5.Lcd.setCursor(0, 100); M5.Lcd.print("hi");', 'if (M5.BtnB.wasPressed()) Serial.println("B"); if (M5.BtnB.wasReleasefor(300)) Serial.println("long"); else if (M5.BtnB.wasReleased()) Serial.println("short");').run(0.8);
    press(t, 'GPIO38', 0.1).run(0.1);
    press(t, 'GPIO38', 0.5).run(0.1);
    expect([t.notes, t.text.split(/\s*\n/)]).toEqual([[], ['M5Stack initializing...', 'OK', 'B', 'short', 'B', 'long']]);
    expect([...t.screen('u')!.pixels.slice(0, 3)]).toEqual([255, 0, 0]);
  });

  it('M5Stack.h ends its tones in update', () => {
    const t = old('M5.Speaker.tone(660, 200);').run(0.7);
    expect(t.rig.bench.sound('u')).toMatchObject({ hertz: 660 });
    expect(t.run(0.3).rig.bench.sound('u')).toBeUndefined();
  });

  it('M5Stack.h names the library for other boards', () => {
    expect(() => new Trial({ u: STICK }, [], '#include <M5Stack.h>\nvoid setup() { M5.begin(); }\nvoid loop() {}')).toThrow(/Use <M5Unified\.h> on this board/);
  });

  it('M5StickCPlus2.h and M5AtomS3.h have a name of their own for everything', () => {
    const t = new Trial({ u: STICK }, [], '#include <M5StickCPlus2.h>\nvoid setup() { auto cfg = M5.config(); StickCP2.begin(cfg); Serial.begin(115200); StickCP2.Speaker.tone(500, 100); Serial.println(StickCP2.Imu.getType()); }\nvoid loop() { StickCP2.update(); if (StickCP2.BtnA.wasPressed()) Serial.println("A"); delay(5); }').run(0.3);
    expect(t.rig.bench.sound('u')).toMatchObject({ hertz: 500 });
    press(t.run(0.2), 'GPIO37', 0.1).run(0.1);
    expect([t.notes, t.text.split(/\s*\n/)]).toEqual([[], ['4', 'A']]);
    const a = new Trial({ u: 'm5stack/atoms3-lite' }, [], '#include <M5AtomS3.h>\nvoid setup() { AtomS3.begin(true); AtomS3.dis.setBrightness(100); AtomS3.dis.drawpix(0x00ff00); }\nvoid loop() { AtomS3.update(); delay(10); }').run(0.3);
    expect(a.notes).toEqual([]);
  });
});
