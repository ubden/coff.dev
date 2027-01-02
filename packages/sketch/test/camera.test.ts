import { expect, test } from 'vitest';
import { jpeg } from '../src/jpeg.ts';
import { look, VIEWS } from '../src/view.ts';
import { Trial } from './show.ts';

const PINS = { pwdn: 32, reset: -1, xclk: 0, sccb_sda: 26, sccb_scl: 27, d7: 35, d6: 34, d5: 39, d4: 36, d3: 21, d2: 19, d1: 18, d0: 5, vsync: 25, href: 23, pclk: 22 };

/** A program that opens the camera of an ESP32-CAM. `more`: lines before esp_camera_init(), `then`: what it does with the camera. */
const program = (then: string, more = '', pins: Record<string, number> = PINS, loop = '') => `
#include "esp_camera.h"
void setup() {
  Serial.begin(115200);
  camera_config_t config;
  config.ledc_channel = LEDC_CHANNEL_0;
  config.ledc_timer = LEDC_TIMER_0;
${Object.entries(pins).map(([name, pin]) => `  config.pin_${name} = ${pin};`).join('\n')}
  config.xclk_freq_hz = 20000000;
  config.pixel_format = PIXFORMAT_JPEG;
  config.frame_size = FRAMESIZE_QVGA;
  config.jpeg_quality = 12;
  config.fb_count = 1;
  config.fb_location = CAMERA_FB_IN_PSRAM;
  config.grab_mode = CAMERA_GRAB_WHEN_EMPTY;
  ${more}
  esp_err_t err = esp_camera_init(&config);
  if (err != ESP_OK) { Serial.printf("Camera init failed with error 0x%x\\n", err); return; }
  ${then}
}
void loop() { ${loop} }
`;
const run = (code: string, seconds = 1, board = 'ai-thinker/esp32-cam') => {
  const trial = new Trial({ u: board }, [], code);
  trial.run(seconds);
  return trial;
};

test('takes a picture as a JPEG file', () => {
  const t = run(program('camera_fb_t *fb = esp_camera_fb_get(); if (!fb) { Serial.println("none"); return; } Serial.printf("%ux%u %d %02x%02x %02x%02x %s\\n", fb->width, fb->height, fb->format == PIXFORMAT_JPEG, fb->buf[0], fb->buf[1], fb->buf[fb->len - 2], fb->buf[fb->len - 1], fb->len > 2000 ? "large" : "small"); esp_camera_fb_return(fb);'));
  expect(t.text).toBe('320x240 1 ffd8 ffd9 large');
  expect(t.notes).toEqual([]);
  expect(t.board.photo).toMatchObject({ width: 320, height: 240 });
});

test('gives dots in RGB565 and grey, a little different each time', () => {
  const dot = 'int i = (120 * fb->width + 160) * 2; uint16_t c = (fb->buf[i] << 8) | fb->buf[i + 1]; Serial.printf("%u %d %d %d\\n", fb->len, c >> 11, (c >> 5) & 63, c & 31);';
  const t = new Trial({ u: 'ai-thinker/esp32-cam' }, [], program('', 'config.pixel_format = PIXFORMAT_RGB565;', PINS, `camera_fb_t *fb = esp_camera_fb_get(); ${dot} esp_camera_fb_return(fb); delay(400);`));
  t.run(1);
  const [wall] = t.text.split('\n');
  expect(wall!.split(' ')[0]).toBe('153600');
  const [, r, g, b] = wall!.split(' ').map(Number) as [number, number, number, number];
  expect(r * 2).toBeGreaterThan(46);
  expect(g).toBeGreaterThan(46);
  expect(b * 2).toBeGreaterThan(40);
});

test('sees what the person puts in front of it', () => {
  // Counts the dots that are clearly red.
  const count = 'camera_fb_t *fb = esp_camera_fb_get(); long n = 0; for (size_t i = 0; i < fb->len; i += 2) { uint8_t r = fb->buf[i] >> 3, g = ((fb->buf[i] & 7) << 2) | (fb->buf[i + 1] >> 6); if (r > 2 * g + 6) n++; } Serial.println(n); esp_camera_fb_return(fb); delay(500);';
  const t = new Trial({ u: 'ai-thinker/esp32-cam' }, [], program('', 'config.pixel_format = PIXFORMAT_RGB565; config.frame_size = FRAMESIZE_QQVGA;', PINS, count));
  t.run(1.5);
  const before = t.text.split('\n').length;
  t.sense('u', { view: VIEWS.indexOf('red ball') });
  t.run(2);
  const all = t.text.split('\n').map(Number);
  expect(Math.max(...all.slice(0, before))).toBeLessThan(40);
  expect(all.at(-1)).toBeGreaterThan(300);
});

test('sees a picture of the person, until something else is put there', () => {
  const t = new Trial({ u: 'ai-thinker/esp32-cam' }, [], program('', 'config.pixel_format = PIXFORMAT_GRAYSCALE; config.frame_size = FRAMESIZE_QQVGA; config.grab_mode = CAMERA_GRAB_LATEST; config.fb_count = 2;', PINS, 'camera_fb_t *fb = esp_camera_fb_get(); Serial.printf("%d %d\\n", fb->buf[10], fb->buf[150]); esp_camera_fb_return(fb); delay(300);'));
  // The sensor adds a little noise.
  const half = /^25\d \d$/;
  // White on the left, black on the right, and wider than the camera: both sides are cut off.
  const [width, height] = [200, 60];
  const rgb = new Uint8Array(width * height * 3).map((_, i) => (Math.floor(i / 3) % width < width / 2 ? 255 : 0));
  t.board.show({ width, height, rgb });
  t.run(1);
  expect(t.text.split('\n').at(-1)).toMatch(half);
  t.sense('u', { view: 2 });
  t.run(1);
  expect(t.text.split('\n').at(-1)).not.toMatch(half);
  t.sense('u', { view: 0 });
  t.run(1);
  expect(t.text.split('\n').at(-1)).not.toMatch(half);
});

test('names the pins that are wrong', () => {
  const t = run(program('', '', { ...PINS, sccb_sda: 21, sccb_scl: 22 }));
  expect(t.text).toBe('Camera init failed with error 0x105');
  expect(t.notes[0]).toContain('pin_sccb_sda = 26, pin_sccb_scl = 27.');
});

test('a wrong line for the picture lets it open, but nothing comes', () => {
  const t = run(program('camera_fb_t *fb = esp_camera_fb_get(); Serial.println(fb ? "picture" : "nothing");', '', { ...PINS, vsync: 24 }), 5);
  expect(t.text).toBe('nothing');
  expect(t.notes[0]).toContain('pin_vsync = 25');
});

test('takes the older names of two pins', () => {
  const { sccb_sda, sccb_scl, ...rest } = PINS;
  expect(run(program('Serial.println("open");', '', { ...rest, sscb_sda: sccb_sda, sscb_scl: sccb_scl })).text).toBe('open');
});

test('says that a board has no camera', () => {
  const t = run(program(''), 1, 'espressif/esp32-devkitc-v4');
  expect(t.text).toBe('Camera init failed with error 0x105');
  expect(t.notes[0]).toMatch(/^This board has no camera/);
});

test('says that a board only has the socket', () => {
  const t = run(program('Serial.println("open");', '', { pwdn: -1, reset: -1, xclk: 45, sccb_sda: 1, sccb_scl: 2, d7: 48, d6: 46, d5: 8, d4: 7, d3: 4, d2: 41, d1: 40, d0: 39, vsync: 6, href: 42, pclk: 5 }), 1, 'dfrobot/firebeetle-2-esp32-s3');
  expect(t.text).toBe('open');
  expect(t.notes).toEqual(['This board only has a socket for a camera. Here an OV2640 counts as plugged in.']);
});

test('the sensor can be asked and set', () => {
  const t = run(
    program(`sensor_t *s = esp_camera_sensor_get();
  Serial.printf("%x %d %d\\n", s->id.PID, s->status.framesize == FRAMESIZE_QVGA, s->status.quality);
  Serial.println(s->set_framesize(s, FRAMESIZE_QQVGA));
  Serial.println(s->set_framesize(s, (framesize_t)FRAMESIZE_UXGA));
  s->set_vflip(s, 1); s->set_brightness(s, 1); Serial.println(s->set_contrast(s, 9));
  Serial.printf("%d %d %d\\n", s->status.vflip, s->status.brightness, s->status.framesize);
  camera_fb_t *fb = esp_camera_fb_get(); Serial.printf("%ux%u\\n", fb->width, fb->height); esp_camera_fb_return(fb);`),
  );
  expect(t.text.split('\n')).toEqual(['26 1 12', '0', '-1', '-1', '1 1 1', '160x120']);
  expect(t.notes[0]).toMatch(/^The room for a picture is as large as FRAMESIZE_QVGA/);
});

test('with one place for a picture the next one is taken at once, before the lamp', () => {
  const sum = 'camera_fb_t *fb = esp_camera_fb_get(); long n = 0; for (size_t i = 0; i < fb->len; i += 40) n += fb->buf[i]; n = n * 40 / fb->len; esp_camera_fb_return(fb);';
  const code = (first: string) => program('pinMode(4, OUTPUT); digitalWrite(4, LOW); delay(500);', 'config.pixel_format = PIXFORMAT_GRAYSCALE; config.frame_size = FRAMESIZE_QQVGA;', PINS, `digitalWrite(4, HIGH); delay(100); ${first} { ${sum} Serial.println(n); } digitalWrite(4, LOW); delay(100); { ${sum} } delay(300);`);
  const at = (first: string) => {
    const t = new Trial({ u: 'ai-thinker/esp32-cam' }, [], code(first));
    t.sense('u', { view: VIEWS.indexOf('dark') }).run(0.9);
    return t;
  };
  const early = at('');
  expect(Number(early.text.split('\n')[0])).toBeLessThan(20);
  expect(early.notes.join()).toContain('before the lamp went on');
  expect(Number(at('{ camera_fb_t *old = esp_camera_fb_get(); esp_camera_fb_return(old); delay(50); }').text.split('\n')[0])).toBeGreaterThan(60);
});

test('pictures that are not given back stop the camera', () => {
  const t = run(program('esp_camera_fb_get(); camera_fb_t *fb = esp_camera_fb_get(); Serial.println(fb ? "picture" : "nothing");'), 5);
  expect(t.text).toBe('nothing');
  expect(t.notes[0]).toMatch(/^The pictures were not given back/);
});

test('large pictures need the extra memory', () => {
  const t = run(program('', 'config.frame_size = FRAMESIZE_UXGA; config.fb_location = CAMERA_FB_IN_DRAM;'));
  expect(t.text).toBe('Camera init failed with error 0x101');
  expect(t.notes[0]).toContain('CAMERA_FB_IN_PSRAM');
  expect(run(program('Serial.printf("%d %u\\n", psramFound(), ESP.getPsramSize()); uint8_t *p = (uint8_t *)ps_malloc(600000); Serial.println(p ? "room" : "none"); free(p);')).text).toBe('1 4192140\nroom');
  // An ESP32-S3 has it switched off until somebody chooses it in the options of the board.
  const eye = { pwdn: -1, reset: -1, xclk: 10, sccb_sda: 40, sccb_scl: 39, d7: 48, d6: 11, d5: 12, d4: 14, d3: 16, d2: 18, d1: 17, d0: 15, vsync: 38, href: 47, pclk: 13 };
  const off = new Trial({ u: 'seeed/xiao-esp32s3-sense' }, [], program('', 'config.frame_size = FRAMESIZE_QVGA;', eye)).run(1);
  expect(off.notes[0]).toContain('switch PSRAM on among its options');
});

test('turns a picture into other forms', () => {
  const t = run(
    program(
      `camera_fb_t *fb = esp_camera_fb_get();
  uint8_t *out = NULL; size_t n = 0;
  Serial.println(frame2jpg(fb, 80, &out, &n)); Serial.printf("%02x%02x %d\\n", out[0], out[1], n > 800); free(out);
  Serial.println(frame2bmp(fb, &out, &n)); Serial.printf("%c%c %u\\n", out[0], out[1], n); free(out);
  uint8_t *dots = (uint8_t *)malloc(fb->width * fb->height * 3);
  Serial.println(fmt2rgb888(fb->buf, fb->len, fb->format, dots)); Serial.println(dots[2] > dots[0]); free(dots);
  Serial.println(frame2jpg_cb(fb, 50, piece, NULL));`,
      'config.pixel_format = PIXFORMAT_RGB565; config.frame_size = FRAMESIZE_QQVGA;',
    ).replace('void setup()', 'size_t piece(void *arg, size_t index, const void *data, size_t len) { if (!index) Serial.println(len > 500); return len; }\nvoid setup()'),
  );
  expect(t.text.split('\n')).toEqual(['1', 'ffd8 1', '1', 'BM 57654', '1', '1', '1', '1']);
});

test('the scenes differ, and each one moves', () => {
  const at = (view: (typeof VIEWS)[number], seconds: number) => look(view, seconds, 80, 60).rgb;
  const far = (a: Uint8Array, b: Uint8Array) => a.reduce((n, v, i) => n + Number(Math.abs(v - b[i]!) > 40), 0);
  for (const view of VIEWS.slice(1)) expect(far(at('room', 3), at(view, 3)), view).toBeGreaterThan(150);
  for (const view of ['somebody', 'cat', 'red ball', 'green ball', 'line'] as const) expect(far(at(view, 3), at(view, 4)), view).toBeGreaterThan(20);
  expect(far(at('room', 3), at('room', 3.5))).toBeLessThan(20);
});

test('writes JPEG files of any size', () => {
  for (const [w, h] of [[1, 1], [17, 9], [64, 48]] as const) {
    const file = jpeg(w, h, look('cat', 1, w, h).rgb, 80);
    expect([file[0], file[1], file.at(-2), file.at(-1)]).toEqual([0xff, 0xd8, 0xff, 0xd9]);
    const at = file.findIndex((b, i) => b === 0xff && file[i + 1] === 0xc0);
    expect([(file[at + 5]! << 8) | file[at + 6]!, (file[at + 7]! << 8) | file[at + 8]!]).toEqual([h, w]);
  }
});
