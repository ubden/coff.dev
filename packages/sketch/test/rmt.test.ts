import { Bench, waveOf } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/rig.ts';

/** Pulses with exact lengths on the ESP32: RMT and LEDC, in Arduino C++ and in MicroPython. */

const ESP = 'espressif/esp32-devkitc-v4';
const S3 = 'espressif/esp32-s3-devkitc-1';
const STICK = 'adafruit/neopixel-stick-8';

class Trial {
  readonly rig: Rig;
  constructor(source: string, how: { python?: boolean; board?: string; parts?: Parameters<typeof desk>[0]; wires?: string[] } = {}) {
    const board = how.board ?? ESP;
    const { project, items } = desk({ u: board, ...how.parts }, how.wires ?? []);
    const b = build(source, items.get(board)!, how.python ? 'python' : 'arduino');
    if (b.problem) throw new Error(`${b.problem.line}: ${b.problem.text.en}`);
    this.rig = new Rig(new Bench(project, items), new Map([['u', b.program!]]));
  }
  run(seconds: number, step = 0.05): this {
    for (let t = 0; t < seconds - 1e-9; t += step) this.rig.run(Math.min(step, seconds - t));
    return this;
  }
  get board() {
    return this.rig.controllers[0]!;
  }
  get lines(): string[] {
    return this.board.text.split(/\r?\n/).filter((l) => l && !l.startsWith('>>>'));
  }
  get notes(): string[] {
    return [...this.board.notes.values()].map((n) => n.text.en);
  }
  hand(pin: string) {
    return this.board.hands.get(pin);
  }
  wave(pin: string, seconds: number) {
    const { bench } = this.rig;
    const trace = bench.record([['u', pin]]);
    const from = bench.time;
    this.run(seconds, 0.01);
    bench.stopRecording();
    return waveOf(trace, (i) => trace.volts(0, i), from, bench.time);
  }
  colors(uid: string): (number | undefined)[] {
    const d = this.rig.wiring.device(uid)!;
    return Array.from({ length: 8 }, (_, i) => d.light(`${i}`)?.color);
  }
}
const setup = (body: string, more = ''): string => `${more}\nvoid setup() {\n  Serial.begin(115200);\n${body}\n}\nvoid loop() {}`;

describe('RMT in Arduino programs', () => {
  it('lights a strip', () => {
    const t = new Trial(
      setup(
        `  Serial.println(rmtInit(18, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000));
  // Green, red, blue
  uint32_t colors[8] = {0x00ff00, 0xff0000, 0x0000ff, 0, 0x00ff00, 0xff0000, 0x0000ff, 0};
  int i = 0;
  for (uint32_t color : colors) for (int b = 23; b >= 0; b--) {
    bool one = bitRead(color, b);
    bits[i].level0 = 1; bits[i].duration0 = one ? 8 : 4;
    bits[i].level1 = 0; bits[i].duration1 = one ? 4 : 8;
    i++;
  }
  uint32_t from = micros();
  Serial.println(rmtWrite(18, bits, RMT_SYMBOLS_OF(bits), RMT_WAIT_FOR_EVER));
  Serial.println(micros() - from >= 230);`,
        'rmt_data_t bits[24 * 8];',
      ),
      { parts: { a: STICK }, wires: ['u:5V a:5V', 'a:GND u:GND1', 'u:GPIO18 a:DIN'] },
    ).run(0.1);
    expect(t.lines).toEqual(['1', '1', '1']);
    expect(t.colors('a')).toEqual([0xff0000, 0x00ff00, 0x0000ff, 0, 0xff0000, 0x00ff00, 0x0000ff, 0]);
    expect(t.notes).toEqual([]);
  });

  it('sends in the background and reads the same pulses on another pin', () => {
    const t = new Trial(
      setup(
        `  rmtInit(18, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000);
  rmtInit(19, RMT_RX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000);
  rmtSetRxMaxThreshold(19, 1000);
  size_t n = 64;
  rmtReadAsync(19, in, &n);
  Serial.println(rmtReceiveCompleted(19));
  rmtWriteAsync(18, out, 3);
  Serial.println(rmtTransmitCompleted(18));
  Serial.println(rmtWriteAsync(18, out, 3));
  while (!rmtReceiveCompleted(19)) delayMicroseconds(10);
  Serial.println(rmtTransmitCompleted(18));
  for (int i = 0; i < n; i++) Serial.printf("%d:%d %d:%d\\n", in[i].level0, in[i].duration0, in[i].level1, in[i].duration1);
  Serial.println(in[0].val, HEX);
  n = 64;
  Serial.println(rmtRead(19, in, &n, 20));`,
        'rmt_data_t out[] = { {{50, 1, 100, 0}}, {{200, 1, 25, 0}}, {{75, 1, 0, 0}} };\nrmt_data_t in[64];',
      ),
      { wires: ['u:GPIO18 u:GPIO19'] },
    ).run(0.1);
    expect(t.lines).toEqual(['0', '0', '0', '1', '1:50 0:100', '1:200 0:25', '1:75 0:0', '648032', '0']);
  });

  it('repeats, stops, and leaves the pin as the program wants', () => {
    const square = 'rmt_data_t wave[] = { {{250, 1, 750, 0}} };';
    const t = new Trial(setup('  rmtInit(18, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 10000000);\n  rmtSetEOT(18, HIGH);\n  rmtWriteLooping(18, wave, 1);\n  Serial.println(rmtTransmitCompleted(18));\n  delay(100);\n  rmtWriteLooping(18, NULL, 0);', square), {
      parts: { r: 'generic/resistor' },
      wires: ['u:GPIO18 r:1', 'r:2 u:GND1'],
    }).run(0.05);
    expect(t.lines).toEqual(['1']);
    expect(t.wave('GPIO18', 0.02)).toMatchObject({ hertz: expect.closeTo(10_000, 0), duty: expect.closeTo(0.25, 2) });
    expect(t.run(0.1).hand('GPIO18')).toBe('high');
    // Counting rounds is something the first ESP32 cannot do, and the S3 can.
    const count = setup('  rmtInit(18, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000);\n  Serial.println(rmtWriteRepeated(18, wave, 1, 5));', 'rmt_data_t wave[] = { {{2000, 1, 1000, 0}} };');
    expect(new Trial(count).run(0.02)).toMatchObject({ lines: ['0'], notes: [expect.stringContaining('cannot count')] });
    const s3 = new Trial(count, { board: S3, parts: { r: 'generic/resistor' }, wires: ['u:GPIO18 r:1', 'r:2 u:GND1'] });
    const { bench } = s3.rig;
    const trace = bench.record([['u', 'GPIO18']]);
    s3.run(0.02);
    let ups = 0;
    for (let i = 1; i < trace.length; i++) if (trace.volts(0, i)! > 2 && trace.volts(0, i - 1)! < 1) ups++;
    expect(s3.lines).toEqual(['1']);
    expect(s3.hand('GPIO18')).toBe('low');
    expect(ups).toBe(5);
  });

  it('puts a carrier on the pulses, as an infrared LED needs it', () => {
    const t = new Trial(setup('  rmtInit(18, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000);\n  rmtSetCarrier(18, true, false, 38000, 0.33);\n  rmtWriteAsync(18, mark, 1);', 'rmt_data_t mark[] = { {{9000, 1, 4500, 0}} };')).run(0.005, 0.001);
    expect(t.hand('GPIO18')).toMatchObject({ hertz: 38_000, duty: expect.closeTo(0.33, 5) });
    expect(t.run(0.007, 0.001).hand('GPIO18')).toBe('low');
  });

  it('says why something does not work', () => {
    expect(new Trial(setup('  Serial.println(rmtInit(18, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000));')).run(0.02)).toMatchObject({ lines: ['0'], notes: [expect.stringContaining('between 312500 and 80000000')] });
    expect(new Trial(setup('  rmt_data_t d[1]; Serial.println(rmtWrite(18, d, 1, 10));')).run(0.02)).toMatchObject({ lines: ['0'], notes: [expect.stringContaining('Write rmtInit(18, RMT_TX_MODE')] });
    expect(() => new Trial(setup('  rmt_obj_t *r = rmtInit(18, true, RMT_MEM_64);'))).toThrow('version 2.x');
    // Outside of a function too, where most of the old programs have it.
    expect(() => new Trial(setup('  r = rmtInit(18, true, RMT_MEM_64);', 'rmt_obj_t *r = NULL;'))).toThrow('version 2.x');
  });

  it('reads a remote control', () => {
    // NEC: 9 ms and 4.5 ms, then 32 bits, the lowest first. A key that stays down sends 9 ms and 2.25 ms.
    const { project, items } = desk({ u: ESP, r: 'vishay/tsop38238' }, ['u:GPIO18 r:OUT', 'r:VS u:3V3', 'r:GND u:GND1']);
    const b = build(
      `rmt_data_t data[64];
void setup() {
  Serial.begin(115200);
  rmtInit(18, RMT_RX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000);
  rmtSetRxMaxThreshold(18, 12000);
}
void loop() {
  size_t n = 64;
  if (!rmtRead(18, data, &n, 500)) return;
  uint32_t code = 0;
  for (size_t i = 1; i < n && i <= 32; i++) if (data[i].duration1 > 1000) code |= 1UL << (i - 1);
  Serial.printf("%u %u %u %08X\\n", n, (data[0].duration0 + 50) / 100, (data[0].duration1 + 5) / 10, code);
}`,
      items.get(ESP)!,
      'arduino',
    );
    const rig = new Rig(new Bench(project, items), new Map([['u', b.program!]]));
    rig.run(0.05);
    rig.bench.setHands(new Map([['r', { sense: { remote: 1 } }]]));
    for (let i = 0; i < 5; i++) rig.run(0.05);
    expect(rig.controllers[0]!.text.split(/\r?\n/).slice(0, 2)).toEqual(['34 90 450 BA45FF00', '2 90 225 00000000']);
  });

  it('cannot send from a pin that only listens', () => {
    const t = new Trial(setup('  Serial.println(rmtInit(34, RMT_TX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000));\n  Serial.println(rmtInit(35, RMT_RX_MODE, RMT_MEM_NUM_BLOCKS_1, 1000000));\n  Serial.println(rmtReceiveCompleted(35));\n  Serial.println(ledcAttach(34, 1000, 8));')).run(0.02);
    expect(t.lines).toEqual(['0', '1', '1', '0']);
    expect(t.notes).toEqual([expect.stringContaining('rmtInit gave false'), expect.stringContaining('got no PWM')]);
  });

  it('takes the headers of the core and those of ESP-IDF', () => {
    expect(new Trial(setup('  Serial.println(ledcAttach(18, 1000, 8));', '#include "esp32-hal-ledc.h"\n#include "esp32-hal-rmt.h"')).run(0.02).lines).toEqual(['1']);
    expect(new Trial(setup('  rmt_channel_handle_t c;\n  rmt_tx_channel_config_t config = { .gpio_num = GPIO_NUM_18, .clk_src = RMT_CLK_SRC_DEFAULT, .resolution_hz = 1000000, .mem_block_symbols = 64, .trans_queue_depth = 4 };\n  Serial.println(rmt_new_tx_channel(&config, &c));\n  Serial.println(rmt_enable(c));', '#include "driver/rmt_tx.h"')).run(0.02).lines).toEqual(['0', '0']);
    expect(() => new Trial(setup('', '#include "driver/rmt_tx.h"'), { board: 'arduino/uno-r3' })).toThrow('ESP32');
  });
});

describe('RMT in MicroPython', () => {
  const HEAD = 'import esp32, time\nfrom machine import Pin\n';
  const py = (source: string, wires: string[] = [], parts = {}): Trial => new Trial(HEAD + source, { python: true, wires, parts });

  it('writes pulses in three ways, and RMTRX reads them', () => {
    const t = py(
      `r = esp32.RMT(pin=Pin(18), resolution_hz=10_000_000)
print(r)
rx = esp32.RMTRX(pin=Pin(19), min_ns=1000, max_ns=1_000_000, resolution_hz=1_000_000)
rx.active(1)
def read():
    time.sleep_ms(3)
    return rx.get_data()
r.write_pulses((1000, 2000, 500), 1)
print(r.wait_done(), r.wait_done(timeout=10))
print(read(), rx.get_data())
r.write_pulses(500, (1, 0, 1, 1, 0, 1))
print(read())
r.write_pulses((300, 200, 100), (1, 0, 1))
print(read())
# This one comes while the list before it is still on its way.
r.write_pulses((1000, 1000), 1)
r.write_pulses((2000, 1000), 1)
print(read())`,
      ['u:GPIO18 u:GPIO19'],
    ).run(0.1);
    expect(t.lines).toEqual(['RMT(pin=18, source_freq=80000000, resolution_hz=10000000, idle_level=0)', 'False True', '[100, -200, 50] None', '[50, -50, 100, -50, 50]', '[30, -20, 10]', '[100, -100, 200]']);
  });

  it('repeats a list and stops again', () => {
    const t = py('r = esp32.RMT(pin=Pin(18), resolution_hz=1_000_000)\nr.loop_count(-1)\nr.write_pulses((100, 300), 1)\ntime.sleep(0.1)\nr.active(False)\nprint(r.active())', ['u:GPIO18 r:1', 'r:2 u:GND1'], { r: 'generic/resistor' }).run(0.05);
    expect(t.wave('GPIO18', 0.02)).toMatchObject({ hertz: expect.closeTo(2500, 0), duty: expect.closeTo(0.25, 2) });
    expect(t.run(0.1).lines).toEqual(['False']);
    expect(t.hand('GPIO18')).toBe('low');
  });

  it('reads the 40 bits of a DHT22', () => {
    const t = py(
      `rx = esp32.RMTRX(pin=Pin(14), min_ns=3000, max_ns=200_000, resolution_hz=1_000_000)
p = Pin(14, Pin.OPEN_DRAIN, Pin.PULL_UP, value=1)
time.sleep(2)
p(0)
time.sleep_ms(2)
rx.active(1)
p(1)
time.sleep_ms(10)
pulses = rx.get_data()
# The long ones after the 80 us of the answer are the bits.
bits = [w > 50 for w in pulses if w > 0][2:42]
n = 0
for b in bits: n = n << 1 | b
print(len(bits), (n >> 24) / 10, (n >> 8 & 0xffff) / 10, (n >> 32) + (n >> 24 & 255) + (n >> 16 & 255) + (n >> 8 & 255) & 255 == n & 255)`,
      ['u:3V3 d:VDD', 'd:DATA u:GPIO14', 'd:GND u:GND1'],
      { d: 'aosong/dht22' },
    ).run(2.1);
    expect(t.lines[0]).toMatch(/^40 \d+\.\d \d+\.\d True$/);
  });

  it('gives the errors of the real one', () => {
    const wrong = (line: string): [string | undefined, string | undefined] => {
      const t = py(`r = esp32.RMT(pin=Pin(18))\n${line}`).run(0.02);
      return [t.lines.at(-1), t.board.problem?.text.en];
    };
    expect(wrong('esp32.RMT(pin=Pin(4), clock_div=8, resolution_hz=1000)')[0]).toBe('ValueError: resolution_hz and clock_div are mutually exclusive');
    expect(wrong('r.write_pulses([], 1)')[0]).toBe('ValueError: No pulses');
    expect(wrong('r.active(True)')[0]).toBe('ValueError: activate by calling write_pulses()');
    expect(wrong('r.deinit()\nr.write_pulses((1, 2), 1)')[0]).toBe('OSError: already deinitialized');
    const [last, en] = wrong('for p in (4, 5, 12, 13, 14, 15, 16, 17): esp32.RMT(pin=Pin(p))');
    expect(last).toBe("OSError: (-261, 'ESP_ERR_NOT_FOUND')");
    expect(en).toContain('has 8 blocks on this chip');
  });
});

describe('LEDC', () => {
  it('has channels that several pins share, and tells what they do', () => {
    const t = new Trial(
      setup(`  Serial.println(ledcAttachChannel(18, 1000, 10, 3));
  Serial.println(ledcAttachChannel(19, 1, 1, 3));
  Serial.println(ledcReadFreq(18));
  Serial.println(ledcWriteChannel(3, 256));
  Serial.println(ledcRead(19)); Serial.println(ledcReadFreq(19));
  ledcOutputInvert(19, true);
  Serial.println(ledcChangeFrequency(18, 2000, 9));`),
    ).run(0.02);
    expect(t.lines).toEqual(['1', '1', '0', '1', '256', '1000', '2000']);
    expect(t.hand('GPIO18')).toEqual({ duty: 0.5, hertz: 2000 });
    expect(t.hand('GPIO19')).toEqual({ duty: 0.5, hertz: 2000 });
  });

  it('goes on with programs for version 2 of the core, which count channels', () => {
    const old = '  ledcSetup(0, 1000, 8);\n  ledcAttachPin(18, 0);\n';
    const t = new Trial(setup(`${old}  Serial.println(ledcWriteTone(0, 800));\n  Serial.println(ledcRead(0));\n  Serial.println(ledcReadFreq(0));\n  ledcChangeFrequency(0, 2000, 10);`)).run(0.02);
    expect(t.lines).toEqual(['800', '512', '800']);
    expect(t.notes).toEqual([]);
    expect(t.hand('GPIO18')).toMatchObject({ hertz: 2000 });
    expect(new Trial(setup(`${old}  ledcWrite(0, 100);\n  ledcDetachPin(18);`)).run(0.02).hand('GPIO18')).toBeUndefined();
  });

  it('tells where a fade is, and sets the wave of analogWrite', () => {
    const t = new Trial(setup('  ledcAttach(18, 5000, 12);\n  ledcFade(18, 0, 4000, 100);\n  delay(50);\n  Serial.println(abs((int)ledcRead(18) - 2000) < 45);\n  analogWrite(19, 128);\n  analogWriteFrequency(19, 2000);\n  analogWriteResolution(19, 10);\n  analogWrite(19, 256);')).run(0.2);
    expect(t.lines).toEqual(['1']);
    expect(t.hand('GPIO19')).toMatchObject({ duty: expect.closeTo(0.25, 2), hertz: 2000 });
  });

  it('plays notes', () => {
    const t = new Trial(setup('  ledcAttach(18, 1000, 8);\n  Serial.println(ledcWriteNote(18, NOTE_A, 4));\n  Serial.println(ledcWriteNote(18, NOTE_A, 9));')).run(0.02);
    expect(t.lines).toEqual(['440', '0']);
    expect(t.hand('GPIO18')).toEqual({ duty: 0.5, hertz: 440 });
  });

  it('knows what a timer of the chip can do', () => {
    // The S3 goes by its crystal of 40 MHz: 5000 * 2 ** 13 is more than that.
    const s3 = new Trial(setup('  Serial.println(ledcAttach(18, 5000, 13));\n  Serial.println(ledcSetClockSource(LEDC_USE_APB_CLK));\n  Serial.println(ledcAttach(18, 5000, 13));'), { board: S3 }).run(0.02);
    expect(s3.lines).toEqual(['0', '1', '1']);
    expect(s3.notes[0]).toContain('Take 12 bits at most');
    expect(new Trial(setup('  Serial.println(ledcAttach(18, 5000, 13));')).run(0.02).lines).toEqual(['1']);
    // The first ESP32 has two halves with four timers each.
    const many = new Trial(setup('  int pins[] = {4, 5, 12, 13, 14, 15, 16, 17, 18};\n  for (int i = 0; i < 9; i++) Serial.print(ledcAttach(pins[i], 1000 + 100 * i, 10));')).run(0.02);
    expect(many.lines).toEqual(['111111110']);
    expect(many.notes[0]).toContain('8 different frequencies at most');
    // Four timers for eight channels.
    const five = new Trial(setup('  int pins[] = {4, 5, 6, 7, 15, 16};\n  for (int i = 0; i < 5; i++) Serial.println(ledcAttach(pins[i], 1000 + 100 * i, 10));\n  Serial.println(ledcAttach(16, 1000, 10));'), { board: S3 }).run(0.02);
    expect(five.lines).toEqual(['1', '1', '1', '1', '0', '1']);
    expect(five.notes[0]).toContain('4 different frequencies at most');
  });
});
