import { Bench, waveOf, type Hands } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import { build, Rig } from '../src/rig.ts';

/** Arduino programs for the Pico that use the functions of its SDK. */

const PICO = 'raspberry-pi/pico';
const PICO_2 = 'raspberry-pi/pico-2';
const OHMS = 'generic/resistor';

class Trial {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  constructor(source: string, parts: Parameters<typeof desk>[0] = {}, wires: string[] = [], boards: Record<string, string> = { u: PICO }) {
    const { project, items } = desk({ ...boards, ...parts }, wires);
    const programs = Object.keys(boards).map((uid) => {
      const b = build(source, items.get(boards[uid]!)!, 'arduino');
      if (b.problem) throw new Error(`${b.problem.line}: ${b.problem.text.en}`);
      return [uid, b.program!] as const;
    });
    this.rig = new Rig(new Bench(project, items), new Map(programs));
  }
  run(seconds: number, step = 0.05): this {
    for (let t = 0; t < seconds - 1e-9; t += step) this.rig.run(Math.min(step, seconds - t));
    return this;
  }
  sense(uid: string, values: Record<string, number>): this {
    this.hands = new Map(this.hands).set(uid, { sense: values });
    this.rig.bench.setHands(this.hands);
    return this;
  }
  get board() {
    return this.rig.controllers[0]!;
  }
  get lines(): string[] {
    return this.board.text.split(/\r?\n/).filter(Boolean);
  }
  get notes(): string[] {
    return [...this.board.notes.values()].map((n) => n.text.en);
  }
  wave(pin: string, seconds: number) {
    const { bench } = this.rig;
    const trace = bench.record([['u', pin]]);
    const from = bench.time;
    this.run(seconds, 0.01);
    bench.stopRecording();
    return waveOf(trace, (i) => trace.volts(0, i), from, bench.time);
  }
}
/** What setup() writes. */
const says = (setup: string, seconds = 0.05, board = PICO): string[] => new Trial(`void setup() {\n  Serial.begin(115200);\n${setup}\n}\nvoid loop() {}`, {}, [], { u: board }).run(seconds).lines;
/** Why a program does not start, or why it stops. */
function wrong(source: string, board = PICO): string | undefined {
  try {
    return new Trial(source, {}, [], { u: board }).run(0.01).board.problem?.text.en;
  } catch (e) {
    return (e as Error).message;
  }
}

/** A program as pioasm writes it into a header. */
const pioasm = (name: string, words: number[], wrap: [number, number], more = ''): string => `
#pragma once
#if !PICO_NO_HARDWARE
#include "hardware/pio.h"
#endif
#define ${name}_wrap_target ${wrap[0]}
#define ${name}_wrap ${wrap[1]}
#define ${name}_pio_version 0
static const uint16_t ${name}_program_instructions[] = {
            //     .wrap_target
${words.map((w, i) => `    0x${w.toString(16).padStart(4, '0')}, // ${i}`).join('\n')}
            //     .wrap
};
#if !PICO_NO_HARDWARE
static const struct pio_program ${name}_program = {
    .instructions = ${name}_program_instructions,
    .length = ${words.length},
    .origin = -1,
    .pio_version = ${name}_pio_version,
#if PICO_PIO_VERSION > 0
    .used_gpio_ranges = 0x0
#endif
};
static inline pio_sm_config ${name}_program_get_default_config(uint offset) {
    pio_sm_config c = pio_get_default_sm_config();
    sm_config_set_wrap(&c, offset + ${name}_wrap_target, offset + ${name}_wrap);
${more}    return c;
}
#endif
`;

describe('programs from pioasm', () => {
  // set pins, 1 [1]  and  set pins, 0 [1]
  const SQUARE = `${pioasm('square', [0xe101, 0xe100], [0, 1])}
void begin(PIO pio, uint sm, uint pin, float hertz) {
  uint offset = pio_add_program(pio, &square_program);
  pio_sm_config c = square_program_get_default_config(offset);
  sm_config_set_set_pins(&c, pin, 1);
  sm_config_set_clkdiv(&c, clock_get_hz(clk_sys) / (4 * hertz));
  pio_gpio_init(pio, pin);
  pio_sm_set_consecutive_pindirs(pio, sm, pin, 1, true);
  pio_sm_init(pio, sm, offset, &c);
  pio_sm_set_enabled(pio, sm, true);
}`;

  it('makes a square wave while the processor sleeps', () => {
    for (const u of [PICO, PICO_2]) {
      const t = new Trial(`${SQUARE}\nvoid setup() { begin(pio0, pio_claim_unused_sm(pio0, true), 15, 5000); }\nvoid loop() { delay(1000); }`, { r: OHMS, l: 'generic/led-5mm' }, ['u:GP15 r:1', 'r:2 l:A', 'l:K u:GND1'], { u }).run(0.05);
      expect(t.wave('GP15', 0.02)).toMatchObject({ hertz: expect.closeTo(5000, 0), duty: expect.closeTo(0.5, 2) });
      expect(t.notes).toEqual([]);
    }
  });

  it('keeps two boards apart', () => {
    const t = new Trial(`${SQUARE}\nvoid setup() { Serial.begin(9600); Serial.println(pio_claim_unused_sm(pio0, true)); Serial.println(pio_can_add_program(pio0, &square_program)); begin(pio0, 0, 15, 1000); }\nvoid loop() {}`, {}, [], { u: PICO, v: PICO_2 }).run(0.05);
    for (const c of t.rig.controllers) expect(c.text.split(/\r?\n/).filter(Boolean)).toEqual(['0', '1']);
  });

  // out x, 1 side 0 [2] / jmp !x, 3 side 1 [2] / jmp 0 side 1 [3] / nop side 0 [3]: 14 steps for a 0 and 13 for a 1
  const STRIP = `${pioasm('strip', [0x6221, 0x1223, 0x1300, 0xa342], [0, 3], '    sm_config_set_sideset(&c, 1, false, false);\n')}
void light(uint pin) {
  uint offset = pio_add_program(pio0, &strip_program);
  int sm = pio_claim_unused_sm(pio0, true);
  pio_gpio_init(pio0, pin);
  pio_sm_set_consecutive_pindirs(pio0, sm, pin, 1, true);
  pio_sm_config c = strip_program_get_default_config(offset);
  sm_config_set_sideset_pins(&c, pin);
  sm_config_set_out_shift(&c, false, true, 24);
  sm_config_set_fifo_join(&c, PIO_FIFO_JOIN_TX);
  sm_config_set_clkdiv(&c, clock_get_hz(clk_sys) / 10000000.0f);
  pio_sm_init(pio0, sm, offset, &c);
  pio_sm_set_enabled(pio0, sm, true);
}`;
  it('lights a strip in the same colours as Adafruit_NeoPixel', () => {
    const t = new Trial(
      `#include <Adafruit_NeoPixel.h>
${STRIP}
Adafruit_NeoPixel usual(8, 2, NEO_GRB + NEO_KHZ800);
void setup() {
  light(15);
  usual.begin();
  for (int i = 0; i < 8; i++) {
    uint32_t red = 255 - 30 * i, green = 8 * i, blue = 3 * i;
    pio_sm_put_blocking(pio0, 0, ((green << 16) | (red << 8) | blue) << 8);
    usual.setPixelColor(i, red, green, blue);
  }
  usual.show();
}
void loop() {}`,
      { a: 'adafruit/neopixel-stick-8', b: 'adafruit/neopixel-stick-8' },
      ['u:VBUS a:5V', 'a:GND u:GND1', 'u:GP15 a:DIN', 'u:VBUS b:5V', 'b:GND u:GND1', 'u:GP2 b:DIN'],
    ).run(0.1);
    const [pio, usual] = ['a', 'b'].map((uid) => Array.from({ length: 8 }, (_, i) => t.rig.wiring.device(uid)!.light(`${i + 1}`) ?? t.rig.wiring.device(uid)!.light(`${i}`)));
    expect(usual!.some((g) => g && g.level > 0)).toBe(true);
    expect(pio).toEqual(usual);
    expect(t.notes).toEqual([]);
  });

  // wait 1 pin 0 / wait 0 pin 0 / in pins, 2 / push noblock
  const KNOB = pioasm('knob', [0x20a0, 0x2020, 0x4002, 0x8000], [0, 3]);
  it('reads a rotary encoder in an interrupt', () => {
    const t = new Trial(
      `${KNOB}
volatile int turns = 0;
void turned() {
  while (!pio_sm_is_rx_fifo_empty(pio0, 1)) turns += pio_sm_get(pio0, 1) & 2 ? 1 : -1;
}
void setup() {
  Serial.begin(115200);
  uint offset = pio_add_program(pio0, &knob_program);
  pinMode(14, INPUT_PULLUP); pinMode(15, INPUT_PULLUP);
  pio_sm_config c = knob_program_get_default_config(offset);
  sm_config_set_in_pins(&c, 14);
  sm_config_set_in_shift(&c, false, false, 32);
  sm_config_set_clkdiv_int_frac(&c, 2000, 0);
  pio_sm_init(pio0, 1, offset, &c);
  irq_set_exclusive_handler(PIO0_IRQ_0, turned);
  irq_set_enabled(PIO0_IRQ_0, true);
  pio_set_irq0_source_enabled(pio0, pis_sm1_rx_fifo_not_empty, true);
  pio_sm_set_enabled(pio0, 1, true);
}
int shown = 0;
void loop() { if (turns != shown) { shown = turns; Serial.println(shown); } }`,
      { k: 'generic/rotary-encoder-ky-040' },
      ['u:GP14 k:CLK', 'u:GP15 k:DT', 'k:VCC u:3V3', 'k:GND u:GND1'],
    ).run(0.2);
    for (const notches of [1, 2, 3, 2, 1]) t.sense('k', { notches }).run(0.2);
    expect(t.lines.map(Number).map((v, _, all) => v / Math.sign(all[0]!))).toEqual([1, 2, 3, 2, 1]);
  });

  it('encodes instructions as the data sheet does', () => {
    // 3.4 of the data sheet of the RP2040
    expect(says(`  uint w[] = { pio_encode_jmp_x_dec(5) | pio_encode_delay(3), pio_encode_wait_gpio(true, 5), pio_encode_in(pio_pins, 3), pio_encode_out(pio_y, 32),
    pio_encode_push(true, false), pio_encode_pull(true, true), pio_encode_mov_not(pio_isr, pio_x), pio_encode_mov_reverse(pio_osr, pio_y),
    pio_encode_irq_wait(true, 2), pio_encode_irq_clear(false, 1), pio_encode_set(pio_pindirs, 9), pio_encode_nop() };
  for (uint v : w) Serial.println(v, HEX);`)).toEqual(['345', '2085', '4003', '6040', '8040', '80E0', 'A0C9', 'A0F2', 'C032', 'C041', 'E089', 'A042']);
  });

  it('puts numbers in, takes them out and runs single instructions', () => {
    // pull / mov isr, ~osr / push
    expect(says(`  static const uint16_t words[] = { 0x80a0, 0xa0cf, 0x8020 };
  pio_program_t flip = { words, 3, -1 };
  uint offset = pio_add_program(pio1, &flip);
  Serial.println(offset);
  pio_sm_config c = pio_get_default_sm_config();
  sm_config_set_wrap(&c, offset, offset + 2);
  pio_sm_init(pio1, 2, offset, &c);
  Serial.println(pio_sm_get_tx_fifo_level(pio1, 2));
  pio_sm_put(pio1, 2, 5); pio_sm_put(pio1, 2, 6);
  Serial.println(pio_sm_get_tx_fifo_level(pio1, 2));
  pio_sm_set_enabled(pio1, 2, true);
  Serial.println(~pio_sm_get_blocking(pio1, 2)); Serial.println(~pio_sm_get_blocking(pio1, 2));
  pio_sm_set_enabled(pio1, 2, false);
  pio_sm_exec(pio1, 2, pio_encode_set(pio_x, 17));
  pio_sm_exec(pio1, 2, pio_encode_mov(pio_isr, pio_x));
  pio_sm_exec(pio1, 2, pio_encode_push(false, false));
  Serial.println(pio_sm_get(pio1, 2));`)).toEqual(['29', '0', '2', '5', '6', '17']);
  });

  it('says what a real board would do when there is no room', () => {
    expect(wrong('void setup() { for (int i = 0; i < 5; i++) pio_claim_unused_sm(pio0, true); }\nvoid loop() {}')).toContain('No state machine of pio0 is free');
    expect(says('  for (int i = 0; i < 5; i++) Serial.println(pio_claim_unused_sm(pio0, false));')).toEqual(['0', '1', '2', '3', '-1']);
    const t = new Trial('void setup() { pio_sm_get_blocking(pio0, 0); }\nvoid loop() {}').run(0.01);
    expect(t.notes[0]).toContain('the state machine is off');
  });

  it('knows the file that pioasm makes, and boards without a PIO', () => {
    expect(wrong('#include "strip.pio.h"\nvoid setup() {}\nvoid loop() {}')).toContain('Copy what is in it');
    expect(wrong('#include "hardware/pio.h"\nvoid setup() {}\nvoid loop() {}', 'arduino/uno-r3')).toContain('RP2040 or RP2350');
    expect(wrong('#include "hardware/dma.h"\nvoid setup() {}\nvoid loop() {}')).toContain('is not here yet');
    expect(wrong('void setup() { sio_hw->gpio_set = 1; }\nvoid loop() {}')).toContain('Use gpio_put');
  });
});

describe('the registers of the PIO', () => {
  /** What goes in comes out again: pull block, mov isr osr, push block. */
  const ECHO = `
const uint16_t WORDS[] = { 0x80a0, 0xa0c7, 0x8020 };
const pio_program_t PROGRAM = { WORDS, 3, -1 };
void begin(PIO pio, uint sm) {
  uint at = pio_add_program(pio, &PROGRAM);
  pio_sm_config c = pio_get_default_sm_config();
  sm_config_set_wrap(&c, at, at + 2);
  pio_sm_init(pio, sm, at, &c);
  pio_sm_set_enabled(pio, sm, true);
}
`;
  const echo = (body: string): string[] => new Trial(`${ECHO}\nvoid setup() {\n  Serial.begin(115200);\n  PIO pio = pio0;\n  begin(pio, 1);\n${body}\n}\nvoid loop() {}`).run(0.05).lines;

  it('makes a wave with nothing but registers', () => {
    // 2 steps on and 2 off, each 3125 / 2 clocks of 200 MHz.
    const t = new Trial(
      `void setup() {
  const uint16_t words[] = { 0xe081, 0xe101, 0xe000, 0x0001 };
  for (int i = 0; i < 4; i++) pio0->instr_mem[i] = words[i];
  pio0->sm[0].clkdiv = 50000u << PIO_SM0_CLKDIV_INT_LSB;
  pio0->sm[0].pinctrl = (1 << PIO_SM0_PINCTRL_SET_COUNT_LSB) | (15 << PIO_SM0_PINCTRL_SET_BASE_LSB);
  gpio_set_function(15, GPIO_FUNC_PIO0);
  hw_set_bits(&pio0->ctrl, 1 << PIO_CTRL_SM_ENABLE_LSB);
  Serial.begin(115200);
  Serial.println(pio0_hw->ctrl & 15);
}
void loop() {}`,
      { r: OHMS, l: 'generic/led-5mm' },
      ['u:GP15 r:1', 'r:2 l:A', 'l:K u:GND1'],
    ).run(0.02);
    expect(t.lines).toEqual(['1']);
    expect(t.wave('GP15', 0.02)).toMatchObject({ hertz: expect.closeTo(1000, 0) });
  });

  it('takes and gives bytes as a chip of 32 bits does', () => {
    // 2.1.4 of the data sheet: a write of 8 or 16 bits reaches all bytes of a register.
    expect(echo('  *(io_rw_8 *)&pio->txf[1] = 0x5a; delay(1); Serial.println(pio->rxf[1], HEX);\n  *(io_rw_16 *)&pio->txf[1] = 0x1234; delay(1); Serial.println(pio->rxf[1], HEX);')).toEqual(['5A5A5A5A', '12341234']);
    expect(echo("  pio->txf[1] = 0x41424344; delay(1);\n  io_rw_8 *top = (io_rw_8 *)&pio->rxf[1] + 3;\n  Serial.println((char)*top); Serial.println(pio_sm_is_rx_fifo_empty(pio, 1));")).toEqual(['A', '1']);
  });

  it('knows how full the queues are, and when a machine has nothing to do', () => {
    expect(echo('  delay(1); Serial.println((pio->fstat >> (PIO_FSTAT_RXEMPTY_LSB + 1)) & 1);\n  pio->txf[1] = 7; delay(1); Serial.println((pio->fstat >> (PIO_FSTAT_RXEMPTY_LSB + 1)) & 1);\n  Serial.println((pio->flevel >> 12) & 15);')).toEqual(['1', '0', '1']);
    expect(echo('  uint32_t idle = 1u << (PIO_FDEBUG_TXSTALL_LSB + 1);\n  pio->txf[1] = 7;\n  while (!(pio->fdebug & idle)) tight_loop_contents();\n  Serial.println("idle");')).toEqual(['idle']);
  });

  it('calls a function when a machine raises a flag', () => {
    // irq 0 [31] and nop [31] at 64 kHz: a flag each millisecond.
    const t = new Trial(`volatile int n = 0;
void hit() { pio0_hw->irq = 1; n++; }
const uint16_t WORDS[] = { 0xdf00, 0xbf42 };
const pio_program_t PROGRAM = { WORDS, 2, -1 };
void setup() {
  uint at = pio_add_program(pio0, &PROGRAM);
  pio_sm_config c = pio_get_default_sm_config();
  sm_config_set_wrap(&c, at, at + 1);
  sm_config_set_clkdiv(&c, clock_get_hz(clk_sys) / 64000.0f);
  pio_sm_init(pio0, 0, at, &c);
  irq_set_exclusive_handler(PIO0_IRQ_0, hit);
  irq_set_enabled(PIO0_IRQ_0, true);
  pio0_hw->inte0 = PIO_IRQ0_INTE_SM0_BITS;
  pio_sm_set_enabled(pio0, 0, true);
  delay(20);
  Serial.begin(115200);
  Serial.println(n);
}
void loop() {}`).run(0.05);
    expect(Number(t.lines[0])).toBeGreaterThanOrEqual(19);
    expect(Number(t.lines[0])).toBeLessThanOrEqual(21);
  });

  it('starts a machine that nobody has set up, as the chip does', () => {
    expect(says('  pio_sm_set_enabled(pio0, 0, true); delay(1); Serial.println("on");')).toEqual(['on']);
  });
});

describe('the hardware of the chip', () => {
  it('drives a servo with a slice of the PWM', () => {
    const t = new Trial(
      `#include "hardware/pwm.h"
void setup() {
  gpio_set_function(15, GPIO_FUNC_PWM);
  pwm_config c = pwm_get_default_config();
  pwm_config_set_clkdiv(&c, clock_get_hz(clk_sys) / 1000000.0f);
  pwm_config_set_wrap(&c, 19999);
  pwm_init(pwm_gpio_to_slice_num(15), &c, true);
  pwm_set_gpio_level(15, 1450);
}
void loop() { delay(1000); pwm_set_gpio_level(15, 2400); }`,
      { s: 'towerpro/sg90' },
      ['u:GP15 s:Signal', 's:VCC u:VBUS', 's:GND u:GND1'],
    );
    expect(t.run(1).rig.bench.turn('s')!.shows).toBeCloseTo(90, 0);
    expect(t.run(1).rig.bench.turn('s')!.shows).toBeCloseTo(180, 0);
    expect(t.board.hands.get('GP15')).toMatchObject({ hertz: expect.closeTo(50, 6) });
  });

  it('calls a function each time the PWM starts again', () => {
    const t = new Trial(`#include "hardware/pwm.h"
volatile int rounds = 0;
void again() { pwm_clear_irq(3); rounds++; }
void setup() {
  Serial.begin(115200);
  pwm_config c = pwm_get_default_config();
  pwm_config_set_clkdiv_int(&c, 200);
  pwm_config_set_wrap(&c, 999);
  pwm_set_irq_enabled(3, true);
  irq_set_exclusive_handler(PWM_IRQ_WRAP, again);
  irq_set_enabled(PWM_IRQ_WRAP, true);
  pwm_init(3, &c, true);
  delay(100);
  Serial.println(rounds);
}
void loop() {}`).run(0.15);
    // 200 MHz / 200 / 1000 = 1000 rounds a second
    expect(Number(t.lines[0])).toBeGreaterThanOrEqual(99);
    expect(Number(t.lines[0])).toBeLessThanOrEqual(100);
  });

  it('reads and writes pins, and calls a function when one changes', () => {
    const t = new Trial(
      `volatile int up = 0, down = 0;
void changed(uint gpio, uint32_t events) {
  if (events & GPIO_IRQ_EDGE_RISE) up++;
  if (events & GPIO_IRQ_EDGE_FALL) down += gpio;
}
void setup() {
  Serial.begin(115200);
  gpio_init(14); gpio_set_dir(14, GPIO_OUT);
  gpio_init(15); gpio_pull_up(15);
  gpio_set_irq_enabled_with_callback(15, GPIO_IRQ_EDGE_RISE | GPIO_IRQ_EDGE_FALL, true, &changed);
  for (int i = 0; i < 3; i++) { gpio_put(14, 1); sleep_us(100); gpio_put(14, 0); sleep_us(100); }
  Serial.println(up); Serial.println(down);
  Serial.println(gpio_get(15)); Serial.println(gpio_is_pulled_up(15)); Serial.println(gpio_get_dir(14));
  gpio_init_mask(3 << 4); gpio_set_dir_out_masked(3 << 4); gpio_put_masked(3 << 4, 2 << 4);
  Serial.println((gpio_get_all() >> 4) & 3);
}
void loop() {}`,
      {},
      ['u:GP14 u:GP15'],
    ).run(0.05);
    expect(t.lines).toEqual(['3', '45', '0', '1', '1', '2']);
  });

  it('reads voltages, one by one and in a row', () => {
    const t = new Trial(
      `#include "hardware/adc.h"
void setup() {
  Serial.begin(115200);
  adc_init(); adc_gpio_init(26); adc_select_input(0);
  Serial.println(adc_read());
  adc_fifo_setup(true, false, 1, false, false);
  adc_set_clkdiv(47999);
  adc_run(true);
  uint32_t from = time_us_32();
  for (int i = 0; i < 4; i++) adc_fifo_get_blocking();
  Serial.println((time_us_32() - from) / 1000);
}
void loop() {}`,
      { a: OHMS, b: OHMS },
      ['u:3V3 a:1', 'a:2 u:GP26', 'u:GP26 b:1', 'b:2 u:GND1'],
    ).run(0.05);
    // Half of 3.3 V is half of 4096. One value each 48000 / 48 MHz = 1 ms, and the first comes at once.
    expect(Math.abs(Number(t.lines[0]) - 2047)).toBeLessThan(3);
    expect(t.lines[1]).toBe('3');
  });

  it('goes slower with a slower clock', () => {
    const t = new Trial(`const uint16_t WORDS[] = { 0xff01, 0xff00 };
const pio_program_t PROGRAM = { WORDS, 2, -1 };
void setup() {
  uint at = pio_add_program(pio0, &PROGRAM);
  pio_sm_config c = pio_get_default_sm_config();
  sm_config_set_wrap(&c, at, at + 1);
  sm_config_set_set_pins(&c, 3, 1);
  sm_config_set_clkdiv(&c, 3125);
  pio_gpio_init(pio0, 3);
  pio_sm_set_consecutive_pindirs(pio0, 0, 3, 1, true);
  pio_sm_init(pio0, 0, at, &c);
  pio_sm_set_enabled(pio0, 0, true);
  delay(20);
  set_sys_clock_khz(100000, true);
}
void loop() {}`, { r: OHMS, l: 'generic/led-5mm' }, ['u:GP3 r:1', 'r:2 l:A', 'l:K u:GND1']).run(0.01);
    expect(t.board.hands.get('GP3')).toEqual({ duty: 0.5, hertz: 1000 });
    t.run(0.05);
    expect(t.wave('GP3', 0.02)).toMatchObject({ hertz: expect.closeTo(500, 0) });
  });

  it('has the names that the Arduino core adds', () => {
    // A0 is GP26. analogWriteFreq takes 100 Hz to 1 MHz, analogWriteRange 16 to 65535.
    expect(says('  Serial.println(A0); Serial.println(A3); Serial.println(PIN_LED);\n  int list[] = {4, 5, 6}; Serial.println(count_of(list));')).toEqual(['26', '29', '25', '3']);
    const t = new Trial('void setup() {\n  analogWriteFreq(2000);\n  analogWriteRange(1000);\n  analogWrite(15, 250);\n  digitalWriteFast(14, HIGH);\n}\nvoid loop() {}').run(0.02);
    expect(t.board.hands.get('GP15')).toEqual({ duty: 0.25, hertz: 2000 });
    expect(Number(says('  Serial.println(analogReadTemp());')[0])).toBeCloseTo(27, -1);
  });

  it('says where the words of printf stay', () => {
    // The Arduino core sends nothing there unless a debug port was chosen.
    const t = new Trial('void setup() { printf("hello\\n"); puts("x"); }\nvoid loop() {}').run(0.02);
    expect(t.lines).toEqual([]);
    expect(t.notes[0]).toContain('Serial');
    expect(wrong('#include "pico/stdlib.h"\nvoid setup() { stdio_init_all(); }\nvoid loop() {}')).toContain('Serial.begin');
  });

  it('knows the clock, and what it can be', () => {
    expect(says('  Serial.println(clock_get_hz(clk_sys)); Serial.println(set_sys_clock_khz(133000, false)); Serial.println(clock_get_hz(clk_sys)); Serial.println(set_sys_clock_khz(133001, false)); Serial.println(rp2040.f_cpu());')).toEqual(['200000000', '1', '133000000', '0', '133000000']);
    expect(says('  Serial.println(clock_get_hz(clk_sys)); Serial.println(NUM_PIOS); Serial.println(PIO2_IRQ_1);', 0.05, PICO_2)).toEqual(['150000000', '3', '20']);
    expect(wrong('void setup() { set_sys_clock_khz(133001, true); }\nvoid loop() {}')).toContain('cannot run at exactly 133.001 MHz');
  });
});

describe('time and two cores', () => {
  it('calls functions later and again and again', () => {
    const t = new Trial(`volatile int ticks = 0, once = 0;
uint32_t last;
repeating_timer_t timer;
bool tick(repeating_timer_t *rt) { ticks++; last = time_us_32(); return ticks < 5; }
int64_t later(alarm_id_t id, void *data) { int *n = (int *)data; (*n)++; return *n < 3 ? 1000 : 0; }
void setup() {
  Serial.begin(115200);
  uint32_t from = time_us_32();
  add_repeating_timer_ms(-2, tick, NULL, &timer);
  add_alarm_in_ms(3, later, (void *)&once, true);
  alarm_id_t never = add_alarm_in_ms(5, later, (void *)&once, true);
  Serial.println(cancel_alarm(never)); Serial.println(cancel_alarm(never));
  sleep_ms(30);
  Serial.println(ticks); Serial.println(once); Serial.println((last - from) / 1000);
  absolute_time_t end = make_timeout_time_ms(5);
  while (!time_reached(end)) tight_loop_contents();
  Serial.println(absolute_time_diff_us(end, get_absolute_time()) < 100);
}
void loop() {}`).run(0.1);
    expect(t.lines).toEqual(['1', '0', '5', '3', '10', '1']);
  });

  it('works on both cores and sends words between them', () => {
    const t = new Trial(`#include "pico/multicore.h"
#include "pico/util/queue.h"
typedef struct { int n; float half; } Item;
queue_t line;
mutex_t lock;
int shared = 0;
void worker() {
  while (true) {
    uint32_t n = multicore_fifo_pop_blocking();
    Item item = { (int)n, n * 0.5f };
    queue_add_blocking(&line, &item);
    mutex_enter_blocking(&lock);
    shared += get_core_num();
    mutex_exit(&lock);
  }
}
void setup() {
  Serial.begin(115200);
  queue_init(&line, sizeof(Item), 4);
  mutex_init(&lock);
  multicore_launch_core1(worker);
  for (int i = 1; i <= 3; i++) {
    multicore_fifo_push_blocking(i);
    Item got;
    queue_remove_blocking(&line, &got);
    Serial.print(got.n); Serial.print(' '); Serial.println(got.half);
  }
  delay(1);
  Serial.println(shared); Serial.println(get_core_num());
}
void loop() {}`).run(0.05);
    expect(t.lines).toEqual(['1 0.50', '2 1.00', '3 1.50', '3', '0']);
  });

  it('has the fifo of the Arduino core between loop() and loop1()', () => {
    const t = new Trial('void setup() { Serial.begin(115200); }\nvoid loop() { rp2040.fifo.push(millis() / 10); delay(10); }\nvoid setup1() {}\nvoid loop1() { Serial.println(rp2040.fifo.pop() + 100 * rp2040.cpuid()); }').run(0.045);
    expect(t.lines).toEqual(['100', '101', '102', '103', '104']);
  });

  it('starts again when the watchdog is not fed', () => {
    const t = new Trial('void setup() { Serial.begin(9600); Serial.println(watchdog_caused_reboot()); rp2040.wdt_begin(20); while (watchdog_caused_reboot()) { rp2040.wdt_reset(); delay(5); } }\nvoid loop() {}').run(0.2);
    expect(t.lines).toEqual(['0', '1']);
    expect(t.notes[0]).toContain('The watchdog started the board again');
  });
});
