import { Bench, waveOf, type Hands } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { build as desk } from '../../project/test/desk.ts';
import type { World } from '../src/machine.ts';
import { Pio } from '../src/pio/pio.ts';
import { build, Rig } from '../src/rig.ts';

/** The PIO of the Pico: MicroPython programs with `@asm_pio`, on real boards with real parts. */

const PICO = 'raspberry-pi/pico';
const PICO_2 = 'raspberry-pi/pico-2';
const LED = 'generic/led-5mm';
const OHMS = 'generic/resistor';

const HEAD = `
from machine import Pin
from rp2 import PIO, StateMachine, asm_pio
import rp2, time, array
`;

class Trial {
  readonly rig: Rig;
  private hands = new Map<string, Hands>();
  constructor(parts: Parameters<typeof desk>[0], wires: string[], source: string) {
    const { project, items } = desk(parts, wires);
    const b = build(HEAD + source, items.get(typeof parts['u'] === 'string' ? parts['u'] : parts['u']![0])!, 'python');
    if (b.problem) throw new Error(`${b.problem.line}: ${b.problem.text.en}`);
    this.rig = new Rig(new Bench(project, items), new Map([['u', b.program]]));
  }
  run(seconds: number, step = 0.05): this {
    for (let t = 0; t < seconds - 1e-9; t += step) this.rig.run(Math.min(step, seconds - t));
    return this;
  }
  sense(uid: string, values: Record<string, number>): this {
    this.hands = new Map(this.hands).set(uid, { ...this.hands.get(uid), sense: { ...this.hands.get(uid)?.sense, ...values } });
    this.rig.bench.setHands(this.hands);
    return this;
  }
  get board() {
    return this.rig.controllers[0]!;
  }
  get lines(): string[] {
    return this.board.text.split('\n').filter((l) => l && !l.startsWith('>>>'));
  }
  get notes(): string[] {
    return [...this.board.notes.values()].map((n) => n.text.en);
  }
  hand(pin: string) {
    return this.board.hands.get(pin);
  }
  /** What an oscilloscope sees at a pin of the board. */
  wave(pin: string, seconds: number) {
    const { bench } = this.rig;
    const trace = bench.record([['u', pin]]);
    const from = bench.time;
    this.run(seconds, 0.01);
    bench.stopRecording();
    return waveOf(trace, (i) => trace.volts(0, i), from, bench.time);
  }
}

/** A Pico with an LED at GP15. */
const lit = (source: string, board = PICO): Trial => new Trial({ u: board, r: OHMS, l: LED }, ['u:GP15 r:1', 'r:2 l:A', 'l:K u:GND1'], source);
/** The last lines that Python writes when something goes wrong, and what the person reads. */
function wrong(source: string, board = PICO): [last: string | undefined, en: string | undefined, tr: string | undefined] {
  const t = lit(source, board).run(0.05);
  return [t.lines.at(-1), t.board.problem?.text.en, t.board.problem?.text.tr];
}

describe('the assembler', () => {
  it('makes the same words as the data sheet', () => {
    // Chapter 3.4 of the data sheet of the RP2040 has the bits of all nine instructions.
    const t = lit(`
@asm_pio(sideset_init=PIO.OUT_LOW, set_init=PIO.OUT_LOW, out_init=PIO.OUT_LOW)
def all_nine():
    label("start")
    jmp(x_dec, "end")   .side(1) [3]
    wait(1, gpio, 5)    .side(0)
    in_(pins, 3)        .side(0)
    out(y, 32)          .side(0)
    push(iffull, noblock) .side(0)
    pull(ifempty)       .side(0)
    mov(isr, invert(x)) .side(0)
    mov(osr, reverse(y)) .side(0)
    irq(block, rel(2))  .side(0)
    irq(clear, 1)       .side(0)
    set(pindirs, 9)     .side(1)
    label("end")
    jmp("start")        .side(0)
print([hex(w) for w in all_nine[0]])
`).run(0.02);
    expect(t.lines).toEqual(["['0x134b', '0x2085', '0x4003', '0x6040', '0x8040', '0x80e0', '0xa0c9', '0xa0f2', '0xc032', '0xc041', '0xf089', '0x0']"]);
  });

  it('gives an instruction alone for exec', () => {
    expect(lit('print(hex(rp2.asm_pio_encode("set(pins, 1)", 0)), hex(rp2.asm_pio_encode("pull()", 0)))').run(0.02).lines).toEqual(['0xe001 0x80a0']);
  });

  it('says what is wrong in the words of a person', () => {
    const p = (args: string, ...body: string[]) => `@asm_pio(${args})\ndef p():\n    ${body.join('\n    ')}\n`;
    expect(wrong(p('', 'jmp("nowhere")'))).toEqual([
      'PIOASMError: unknown label nowhere',
      'The program has no line label("nowhere"), so it cannot jump there.',
      'Programda label("nowhere") satırı yok, bu yüzden oraya atlanamaz.',
    ]);
    expect(wrong(p('', 'nop() [32]'))[0]).toBe('PIOASMError: delay too large');
    // Side-set takes a bit from the pause.
    expect(wrong(p('sideset_init=PIO.OUT_LOW', 'nop() .side(0) [16]'))[1]).toContain('15 cycles at most');
    expect(wrong(p('', 'nop() .side(1)'))[0]).toBe('PIOASMError: no sideset');
    expect(wrong(`N = 5\n${p('', 'set(x, N)')}`)[2]).toContain('dışarıdaki değişkenleri görmez');
    expect(wrong('def p():\n    nop()\nStateMachine(0, p)')[1]).toContain('@asm_pio(...) is missing');
  });

  it('knows how much fits into a PIO and how fast it goes', () => {
    const n = (count: number) => `@asm_pio()\ndef p${count}():\n    for i in range(${count}): nop()\n`;
    expect(wrong(`${n(33)}StateMachine(0, p33)`)[0]).toBe('OSError: [Errno 12] ENOMEM');
    const [last, en] = wrong(`${n(20)}${n(13)}StateMachine(0, p20)\nStateMachine(1, p13)`);
    expect(last).toBe('OSError: [Errno 12] ENOMEM');
    expect(en).toContain('has room for 12');
    // Each PIO has a memory of its own, and a program that is there already is not stored twice.
    expect(wrong(`${n(20)}${n(13)}StateMachine(0, p20)\nStateMachine(1, p20)\nStateMachine(4, p13)\nprint("fits")`)[0]).toBe('fits');
    expect(wrong(`${n(1)}StateMachine(0, p1, freq=1000)`)[0]).toBe('ValueError: freq out of range');
    expect(wrong('StateMachine(8)')[0]).toBe('ValueError: invalid StateMachine');
  });

  it('says when pins were forgotten', () => {
    const t = lit('@asm_pio(set_init=PIO.OUT_LOW)\ndef p():\n    set(pins, 1)\nStateMachine(0, p, freq=2000).active(1)').run(0.02);
    expect(t.notes).toEqual(['The program asks for pins with set_init, but nobody says which. Add something like set_base=Pin(15) to StateMachine(...).']);
  });
});

/** Goes up and down again, with as many steps for each. */
const SQUARE = `
@asm_pio(set_init=PIO.OUT_LOW)
def square():
    set(pins, 1)
    set(pins, 0)
`;

describe('waves', () => {
  it('blinks while the program sleeps, and also after it has ended with a mistake', () => {
    const t = lit(`
@asm_pio(set_init=PIO.OUT_LOW)
def blink():
    set(pins, 1) [31]
    nop()        [31]
    nop()        [31]
    set(pins, 0) [31]
    nop()        [31]
    nop()        [31]
sm = StateMachine(0, blink, freq=2000, set_base=Pin(15))
sm.active(1)
print(1 / 0)`);
    // 96 of 2000 steps a second: 48 ms on, 48 ms off.
    const seen = Array.from({ length: 20 }, () => (t.run(0.012, 0.012), t.hand('GP15')));
    expect(seen.join(' ')).toBe('high high high high low low low low high high high high low low low low high high high high');
    expect(t.board.problem?.text.en).toBe('A number cannot be divided by zero.');
  });

  it.each([
    [2000, 1000],
    [400_000, 200_000],
    [25_000_000, 12_500_000],
    [125_000_000, 62_500_000],
  ])('makes a square wave with %i steps a second', (freq, hertz) => {
    const t = lit(`${SQUARE}StateMachine(0, square, freq=${freq}, set_base=Pin(15)).active(1)`).run(0.01);
    expect(t.hand('GP15')).toEqual({ duty: 0.5, hertz });
    const wave = t.wave('GP15', 0.02)!;
    expect(wave.hertz! / hertz).toBeCloseTo(1, 6);
    expect(wave.duty).toBeCloseTo(0.5, 6);
    // The light only sees the mean, however fast it is.
    const { bench } = t.rig;
    bench.look();
    t.run(0.02);
    const look = bench.look();
    expect(look.volts('u', 'GP15')).toBeCloseTo(wave.mean, 2);
    // Half of what flows through 220 ohms while the pin is on.
    expect(look.amps('l', 'A')! * 1000).toBeCloseTo(2.7, 0);
  });

  it('has a divider with 256ths, as the chip has', () => {
    // 125 MHz / 3 MHz is 41.666, which the chip can only make as 41 170/256.
    expect(lit(`${SQUARE}StateMachine(0, square, freq=3_000_000, set_base=Pin(15)).active(1)`).run(0.01).wave('GP15', 0.01)!.hertz! / (125e6 / (41 + 170 / 256) / 2)).toBeCloseTo(1, 6);
  });

  it('makes PWM with a number from the program', () => {
    const t = lit(`
@asm_pio(sideset_init=PIO.OUT_LOW)
def pwm():
    pull(noblock)       .side(0)
    mov(x, osr)
    mov(y, isr)
    label("next")
    jmp(x_not_y, "same")
    nop()               .side(1)
    label("same")
    jmp(y_dec, "next")
sm = StateMachine(0, pwm, freq=20_000_000, sideset_base=Pin(15))
sm.put(999)
sm.exec("pull()")
sm.exec("mov(isr, osr)")
sm.active(1)
sm.put(249)
time.sleep(1)
sm.put(499)`).run(0.1);
    // 1000 rounds of 2 steps and 3 steps around them.
    const slow = t.wave('GP15', 0.05)!;
    expect(slow.hertz! / (20e6 / 2004)).toBeCloseTo(1, 3);
    expect(slow.duty).toBeCloseTo(0.25, 2);
    expect(t.run(1).wave('GP15', 0.05)!.duty).toBeCloseTo(0.5, 2);
  });

  it('turns a servo', () => {
    const t = new Trial({ u: PICO, s: 'towerpro/sg90' }, ['u:GP15 s:Signal', 's:VCC u:VBUS', 's:GND u:GND1'], `
# y counts the pulse and then the time up to the next one. x keeps the number: without a new one, pull takes it from there.
@asm_pio(set_init=PIO.OUT_LOW)
def servo():
    pull(noblock)
    mov(x, osr)
    mov(y, x)
    set(pins, 1)
    label("on")
    jmp(y_dec, "on")
    set(pins, 0)
    mov(y, isr)
    label("off")
    jmp(y_dec, "off")
sm = StateMachine(0, servo, freq=1_000_000, set_base=Pin(15))
sm.put(18000)
sm.exec("pull()")
sm.exec("mov(isr, osr)")
sm.put(1450)
sm.active(1)
time.sleep(1)
sm.put(2399)`);
    expect(t.run(1).rig.bench.turn('s')!.shows).toBeCloseTo(90, 0);
    expect(t.run(1).rig.bench.turn('s')!.shows).toBeCloseTo(180, 0);
  });
});

/** The bits of a WS2812 at 10 million steps a second: 0.3 or 0.7 us high. */
const STRIP = `
@asm_pio(sideset_init=PIO.OUT_LOW, out_shiftdir=PIO.SHIFT_LEFT, autopull=True, pull_thresh=24)
def strip():
    label("bit")
    out(x, 1)            .side(0) [2]
    jmp(not_x, "zero")   .side(1) [2]
    jmp("bit")           .side(1) [3]
    label("zero")
    nop()                .side(0) [3]
`;

describe('lights and sensors', () => {
  const STICK = { u: PICO, a: 'adafruit/neopixel-stick-8', b: 'adafruit/neopixel-stick-8' };
  const TIES = ['u:VBUS a:5V', 'a:GND u:GND1', 'u:GP15 a:DIN', 'u:VBUS b:5V', 'b:GND u:GND1', 'u:GP2 b:DIN'];
  const both = (t: Trial) => ['a', 'b'].map((uid) => Array.from({ length: 8 }, (_, i) => t.rig.wiring.device(uid)!.light(`${i + 1}`) ?? t.rig.wiring.device(uid)!.light(`${i}`)));

  it('fills a strip with the same colours as the module neopixel', () => {
    const t = new Trial(STICK, TIES, `
import neopixel
${STRIP}
sm = StateMachine(0, strip, freq=10_000_000, sideset_base=Pin(15))
sm.active(1)
words = array.array("I", [(8 * i) << 16 | (255 - 30 * i) << 8 | 3 * i for i in range(8)])
sm.put(words, 8)
n = neopixel.NeoPixel(Pin(2), 8)
for i in range(8):
    n[i] = (255 - 30 * i, 8 * i, 3 * i)
n.write()`).run(0.1);
    const [pio, usual] = both(t);
    expect(usual!.some((g) => g && g.level > 0)).toBe(true);
    expect(pio).toEqual(usual);
    expect(t.notes).toEqual([]);
  });

  it('says so when the pulses are far too long for the lights', () => {
    const t = new Trial(STICK, TIES, `${STRIP}sm = StateMachine(0, strip, freq=1_000_000, sideset_base=Pin(15))\nsm.active(1)\nsm.put(0x00ff00, 8)`).run(0.05);
    expect(t.rig.wiring.device('a')!.advice?.en).toMatch(/0\.4 or 0\.8 microseconds for each bit, but here it is \d/);
  });

  it('reads a rotary encoder', () => {
    const t = new Trial({ u: PICO, k: 'generic/rotary-encoder-ky-040' }, ['u:GP14 k:CLK', 'u:GP15 k:DT', 'k:VCC u:3V3', 'k:GND u:GND1'], `
@asm_pio(in_shiftdir=PIO.SHIFT_LEFT)
def knob():
    wait(1, pin, 0)
    wait(0, pin, 0)
    in_(pins, 2)
    push(noblock)
a = Pin(14, Pin.IN, Pin.PULL_UP)
b = Pin(15, Pin.IN, Pin.PULL_UP)
sm = StateMachine(0, knob, freq=100_000, in_base=a)
sm.active(1)
n = 0
while True:
    n += 1 if sm.get() & 2 else -1
    print(n)`).run(0.2);
    for (const notches of [1, 2, 3, 2, 1]) t.sense('k', { notches }).run(0.2);
    expect(t.lines.map(Number).map((v, _, all) => v / Math.sign(all[0]!))).toEqual([1, 2, 3, 2, 1]);
  });

  it('measures the echo of a distance sensor', () => {
    const t = new Trial(
      { u: PICO, d: 'generic/hc-sr04', a: [OHMS, { ohms: 1000 }], b: [OHMS, { ohms: 2000 }] },
      ['u:GP14 d:Trig', 'd:Echo a:1', 'a:2 u:GP15', 'a:2 b:1', 'b:2 u:GND1', 'd:VCC u:VBUS', 'd:GND u:GND1'],
      `
@asm_pio(set_init=PIO.OUT_LOW)
def sonar():
    pull()
    set(pins, 1) [9]
    set(pins, 0)
    mov(x, invert(null))
    wait(1, pin, 0)
    label("count")
    jmp(x_dec, "look")
    label("look")
    jmp(pin, "count")
    mov(isr, invert(x))
    push()
sm = StateMachine(4, sonar, freq=1_000_000, set_base=Pin(14), in_base=Pin(15), jmp_pin=Pin(15))
sm.active(1)
while True:
    sm.put(0)
    print(round(sm.get() * 2 * 0.0343 / 2))
    time.sleep_ms(100)`,
    );
    t.sense('d', { centimetres: 50 }).run(0.09);
    t.sense('d', { centimetres: 120 }).run(0.1);
    expect(t.lines).toEqual(['50', '120']);
  });

  it('reads the pulses of a DHT22', () => {
    const t = new Trial({ u: PICO, d: 'aosong/dht22', a: [OHMS, { ohms: 10_000 }] }, ['u:GP15 d:DATA', 'u:3V3 d:VDD', 'd:GND u:GND1', 'a:1 u:3V3', 'a:2 d:DATA'], `
@asm_pio(set_init=PIO.OUT_HIGH, in_shiftdir=PIO.SHIFT_LEFT, autopush=True, push_thresh=8)
def dht():
    pull()
    set(pindirs, 1)
    set(pins, 0)
    mov(x, osr)
    label("start")
    jmp(x_dec, "start")
    set(pindirs, 0)
    wait(0, pin, 0)
    wait(1, pin, 0)
    label("bit")
    wait(0, pin, 0)
    wait(1, pin, 0) [31]
    nop()           [13]
    in_(pins, 1)
    jmp("bit")
wire = Pin(15, Pin.IN, Pin.PULL_UP)
sm = StateMachine(0, dht, freq=1_000_000, in_base=wire, set_base=wire)
sm.active(1)
sm.put(1200)
b = [sm.get() for _ in range(5)]
print((b[0] << 8 | b[1]) / 10, (b[2] << 8 | b[3]) / 10, sum(b[:4]) & 255 == b[4])`);
    t.sense('d', { celsius: 23.4, humidity: 56.7 }).run(0.2);
    expect(t.lines).toEqual(['56.7 23.4 True']);
  });
});

describe('the module rp2', () => {
  it('calls a function when a state machine raises a flag', () => {
    const t = lit(`
@asm_pio()
def tick():
    set(x, 24)       [31]
    label("wait")
    nop()            [31]
    nop()            [31]
    jmp(x_dec, "wait") [15]
    irq(rel(0))
n = 0
def count(sm):
    global n
    n += 1
sm = StateMachine(1, tick, freq=20_000)
sm.irq(count)
sm.active(1)
time.sleep(1)
print(n, sm)`).run(1.1);
    // 2033 steps for each.
    expect(t.lines).toEqual(['9 StateMachine(1)']);
  });

  it('stops at irq(block, ...) until the flag is cleared', () => {
    const t = lit(`
@asm_pio(set_init=PIO.OUT_LOW)
def once():
    irq(block, 4)
    set(pins, 1)
    label("end")
    jmp("end")
sm = StateMachine(0, once, freq=1_000_000, set_base=Pin(15))
sm.active(1)
time.sleep_ms(5)
print(Pin(15).value())
rp2.PIO(0).state_machine(1).exec("irq(clear, 4)")
time.sleep_ms(5)
print(Pin(15).value())`).run(0.05);
    expect(t.lines).toEqual(['0', '1']);
  });

  it('puts numbers in and takes them out, one by one and from lists', () => {
    const t = lit(`
@asm_pio()
def same():
    pull()
    mov(isr, osr)
    push()
sm = StateMachine(0, same)
for i in range(3): sm.put(i * 50)
print(sm.tx_fifo(), sm.rx_fifo(), sm.active())
sm.active(1)
time.sleep_ms(1)
print(sm.tx_fifo(), sm.rx_fifo(), sm.active())
b = bytearray(3)
sm.get(b)
print(list(b))
sm.put(b"ab", 24)
print(hex(sm.get()), sm.get(None, 24))
sm.put(array.array("H", [1, 65535]), 4)
print(sm.get(), sm.get())
sm.active(0)
sm.exec("set(x, 9)"); sm.exec("mov(isr, reverse(x))"); sm.exec("push()")
print(hex(sm.get()))`).run(0.1);
    expect(t.lines).toEqual(['3 0 False', '0 3 True', '[0, 50, 100]', '0x61000000 98', '16 1048560', '0x90000000']);
  });

  it('waits when the queue is full, and says why when nobody empties it', () => {
    const t = lit('@asm_pio()\ndef p():\n    pull()\nsm = StateMachine(0, p)\nfor i in range(9):\n    sm.put(i)\n    print(i)').run(0.1);
    expect(t.lines).toEqual(['0', '1', '2', '3']);
    expect(t.notes).toEqual(['The program waits here because the state machine is off. Write sm.active(1) first.']);
    // With both queues in one there is room for eight.
    expect(lit('@asm_pio(fifo_join=PIO.JOIN_TX)\ndef p():\n    pull()\nsm = StateMachine(0, p)\nfor i in range(9):\n    sm.put(i)\n    print(i)').run(0.1).lines).toHaveLength(8);
  });

  it('lets two state machines talk over a wire', () => {
    const t = new Trial({ u: PICO, r: OHMS }, ['u:GP14 r:1', 'r:2 u:GP15'], `
@asm_pio(sideset_init=PIO.OUT_HIGH, out_init=PIO.OUT_HIGH, out_shiftdir=PIO.SHIFT_RIGHT)
def send():
    pull()             .side(1) [7]
    set(x, 7)          .side(0) [7]
    label("bit")
    out(pins, 1)       [6]
    jmp(x_dec, "bit")
@asm_pio(in_shiftdir=PIO.SHIFT_RIGHT, autopush=True, push_thresh=8)
def hear():
    wait(0, pin, 0)
    set(x, 7)          [10]
    label("bit")
    in_(pins, 1)
    jmp(x_dec, "bit")  [6]
tx = StateMachine(0, send, freq=8 * 115200, sideset_base=Pin(14), out_base=Pin(14))
rx = StateMachine(1, hear, freq=8 * 115200, in_base=Pin(15, Pin.IN, Pin.PULL_UP))
rx.active(1)
tx.active(1)
got = ""
for c in b"PIO works":
    tx.put(c)
    got += chr(rx.get() >> 24)
print(got)`).run(0.1);
    expect(t.lines).toEqual(['PIO works']);
  });

  it('feeds a state machine by DMA', () => {
    const t = lit(`
@asm_pio(out_init=PIO.OUT_LOW, out_shiftdir=PIO.SHIFT_RIGHT, autopull=True)
def bits():
    out(pins, 1)
sm = StateMachine(0, bits, freq=32_000, out_base=Pin(15))
data = array.array("I", [0xffff0000] * 16)
d = rp2.DMA()
d.config(read=data, write=sm, count=16, ctrl=d.pack_ctrl(inc_write=False, treq_sel=0), trigger=True)
sm.active(1)
start = time.ticks_us()
while d.active():
    pass
print(round(time.ticks_diff(time.ticks_us(), start) / 1000), d.count)`).run(0.1);
    // 16 words of 32 bits last 16 ms. The last five of them fit into the queue and the register.
    expect(t.lines).toEqual(['11 0']);
  });

  it('knows the PIO as a whole', () => {
    const t = lit(`
@asm_pio()
def p():
    irq(1)
    label("end")
    jmp("end")
P = PIO(1)
P.irq(lambda pio: print("flags", pio.irq().flags()))
P.add_program(p)
sm = P.state_machine(2, p, freq=10_000)
sm.active(1)
time.sleep_ms(10)
print(P, sm)
P.remove_program(p)
P.add_program(p)`).run(0.1);
    // Bit 8 and up are the flags 0 to 3.
    expect(t.lines).toEqual(['flags 512', 'PIO(1) StateMachine(6)']);
  });

  it('has three of them on a Pico 2, whose pins are cut off at first', () => {
    const t = new Trial({ u: PICO_2, r: OHMS }, ['u:GP14 r:1', 'r:2 u:GP15'], `
@asm_pio()
def read():
    wait(1, pin, 0)
    in_(pins, 1)
    push()
Pin(14, Pin.OUT, value=1)
sm = StateMachine(8, read, freq=1_000_000, in_base=Pin(15))
sm.active(1)
time.sleep_ms(5)
print(PIO(2), sm.rx_fifo())
Pin(15, Pin.IN)
time.sleep_ms(5)
print(sm.rx_fifo() > 0)`).run(0.05);
    expect(t.lines).toEqual(['PIO(2) 0', 'True']);
    expect(t.notes[0]).toContain('On a Pico 2 pin 15 is cut off');
  });
});

/** Programs of random instructions do the same with and without the short cuts. */
describe('talking with others', () => {
  /** Eight steps for each bit: a start bit, eight bits from the lowest on, a stop bit. */
  const SEND = `
@asm_pio(sideset_init=PIO.OUT_HIGH, out_init=PIO.OUT_HIGH, out_shiftdir=PIO.SHIFT_RIGHT)
def send():
    pull()          .side(1) [7]
    set(x, 7)       .side(0) [7]
    label("next")
    out(pins, 1)             [6]
    jmp(x_dec, "next")
def sender(pin, baud):
    sm = StateMachine(0, send, freq=8 * baud, sideset_base=Pin(pin), out_base=Pin(pin))
    sm.active(1)
    return sm
`;
  /** Looks at the middle of each bit: 12 steps after the edge, then every 8. */
  const HEAR = `
@asm_pio(in_shiftdir=PIO.SHIFT_RIGHT, autopush=True, push_thresh=8)
def hear():
    wait(0, pin, 0)
    set(x, 7)                [10]
    label("next")
    in_(pins, 1)
    jmp(x_dec, "next")       [6]
def listener(pin, baud):
    p = Pin(pin, Pin.IN, Pin.PULL_UP)
    sm = StateMachine(4, hear, freq=8 * baud, in_base=p)
    sm.active(1)
    return sm
`;

  it('is heard by the serial line of the chip, and hears it', () => {
    const t = new Trial(
      { u: PICO },
      ['u:GP4 u:GP1', 'u:GP0 u:GP5'],
      `${SEND}${HEAR}
from machine import UART
line = UART(0, 115200, tx=Pin(0), rx=Pin(1))
out, ear = sender(4, 115200), listener(5, 115200)
time.sleep_ms(1)
for c in b"PIO to UART": out.put(c)
time.sleep_ms(5)
print(line.read())
line.write("the other way round")
print("".join(chr(ear.get() >> 24) for _ in range(19)))
`,
    ).run(0.1);
    // Each look falls right on an edge now and then. A wrong guess about the next one would lose a bit.
    expect(t.lines).toEqual(["b'PIO to UART'", 'the other way round']);
  });

  it('goes from one board to another, whichever of them has its turn first', () => {
    const { project, items } = desk({ u: PICO, v: PICO_2 }, ['u:GP4 v:GP5', 'u:GND1 v:GND1']);
    const programs = {
      u: build(`${HEAD}${SEND}out = sender(4, 115200)\ntime.sleep_ms(20)\nfor c in b"Hello from the first": out.put(c)`, items.get(PICO)!, 'python').program!,
      v: build(`${HEAD}${HEAR}ear = listener(5, 115200)\nwhile True: print(chr(ear.get() >> 24), end="")`, items.get(PICO_2)!, 'python').program!,
    };
    for (const order of [['u', 'v'] as const, ['v', 'u'] as const]) {
      const rig = new Rig(new Bench(project, items), new Map(order.map((uid) => [uid, programs[uid]])));
      for (let i = 0; i < 5; i++) rig.run(0.01);
      expect(rig.controllers.find((c) => c.uid === 'v')!.text).toBe('Hello from the first');
    }
  });

  it('weighs with an HX711 as a program of its own does', () => {
    // The chip puts out the next bit when SCK rises. Reading one step too early gives half of the number.
    const t = new Trial(
      { u: PICO, h: 'generic/hx711-module', c: 'generic/load-cell-5kg' },
      ['u:GP4 h:DT', 'u:GP5 h:SCK', 'h:VCC u:3V3', 'h:GND u:GND1', 'c:E+ h:E+', 'c:E- h:E-', 'c:A+ h:A+', 'c:A- h:A-'],
      `
@asm_pio(set_init=PIO.OUT_LOW, in_shiftdir=PIO.SHIFT_LEFT)
def weigh():
    pull()
    wait(0, pin, 0)
    set(x, 23)
    label("bit")
    set(pins, 1) [2]
    in_(pins, 1)
    set(pins, 0) [2]
    jmp(x_dec, "bit")
    set(pins, 1) [2]
    set(pins, 0)
    push()
data, clock = Pin(4, Pin.IN), Pin(5, Pin.OUT)
def by_hand():
    while data.value(): pass
    v = 0
    for i in range(25):
        clock.on(); clock.off()
        if i < 24: v = v << 1 | data.value()
    return v
first = by_hand()
sm = StateMachine(0, weigh, freq=1_000_000, in_base=data, set_base=clock)
sm.active(1)
for _ in range(3):
    sm.put(0)
    print(abs(sm.get() - first) < 2000)
`,
    )
      .sense('c', { grams: 1000 })
      .run(1);
    expect(t.lines).toEqual(['True', 'True', 'True']);
  });

  it('reads the pulses of a remote control, as an interrupt does', () => {
    // NEC: address 0x00 and its opposite, command 0x45 and its opposite, the lowest bit first.
    const t = new Trial(
      { u: PICO, r: 'vishay/tsop38238' },
      ['u:GP5 r:OUT', 'r:VS u:3V3', 'r:GND u:GND1'],
      `
@asm_pio(in_shiftdir=PIO.SHIFT_RIGHT, autopush=True, push_thresh=32)
def spaces():
    wait(0, pin, 0)
    wait(1, pin, 0) [18]     # 950 us after the pulse a 0 is over, a 1 is not
    in_(pins, 1)
p = Pin(5, Pin.IN, Pin.PULL_UP)
falls = []
p.irq(lambda _: falls.append(time.ticks_us()), Pin.IRQ_FALLING)
while p.value(): pass
while not p.value(): pass
time.sleep_ms(4)                 # the start is 9 ms low and 4.5 ms high
sm = StateMachine(0, spaces, freq=20_000, in_base=p)
sm.active(1)
print(hex(sm.get()))
time.sleep_ms(5)
code = 0
for i in range(32): code |= (falls[i + 2] - falls[i + 1] > 1500) << i
print(hex(code))
print(round((falls[1] - falls[0]) / 100))
`,
    ).run(0.05);
    t.sense('r', { remote: 1 }).run(0.15);
    expect(t.lines).toEqual(['0xba45ff00', '0xba45ff00', '135']);
  });
});

describe('a clock that changes', () => {
  it('takes the PIO and the PWM along', () => {
    // machine.freq only sets the clock. The dividers stay as they were, so everything goes twice as fast.
    const t = new Trial(
      { u: PICO },
      [],
      `
import machine
@asm_pio(set_init=PIO.OUT_LOW)
def square():
    set(pins, 1) [31]
    set(pins, 0) [31]
StateMachine(0, square, freq=64000, set_base=Pin(3)).active(1)
wave = machine.PWM(Pin(6), freq=1000, duty_u16=32768)
time.sleep_ms(20)
machine.freq(250_000_000)
print(machine.freq())
`,
    ).run(0.01);
    expect(t.hand('GP3')).toEqual({ duty: 0.5, hertz: 1000 });
    t.run(0.05);
    expect(t.lines).toEqual(['250000000']);
    expect(t.hand('GP3')).toEqual({ duty: 0.5, hertz: 2000 });
    expect(t.hand('GP6')).toMatchObject({ hertz: expect.closeTo(2000, 0) });
  });

  it('shows the memory without its address', () => {
    expect(lit('print(rp2.Flash())').run(0.02).lines).toEqual(['<Flash>']);
  });
});

describe('rounds that are done at once', () => {
  let seed = 7;
  const chance = (n: number): number => Math.floor(((seed = (seed * 48271) % 2147483647) / 2147483647) * n);
  const pick = <T,>(list: readonly T[]): T => list[chance(list.length)]!;
  const word = (n: number): number => {
    const args: Record<number, () => number> = {
      0: () => (chance(6) << 5) | chance(n),
      2: () => (pick([1, 2, 3]) << 5) | chance(32),
      3: () => (chance(4) << 5) | chance(32),
      4: () => chance(8) << 5,
      5: () => (pick([0, 1, 2, 6, 7]) << 5) | (chance(3) << 3) | pick([1, 2, 3, 6, 7]),
      7: () => (pick([0, 0, 1, 2]) << 5) | chance(8),
    };
    const op = pick([0, 0, 0, 7, 7, 7, 5, 5, 3, 2, 4]);
    return (op << 13) | ((chance(3) ? chance(4) : 0) << 8) | args[op]!();
  };
  type Act = readonly [time: number, what: 'put' | 'get' | 'look', value: number];

  function trial(words: number[], acts: readonly Act[], end: number, slowly: boolean) {
    const edges: [time: number, high: boolean, wave: { duty: number; hertz: number } | undefined][] = [[0, false, undefined]];
    const world = {
      chip: { model: 'rp2040', pins: new Map([[0, {}]]) }, changed: 0, note: () => undefined, quiet: () => Infinity, level: () => 0,
      drive: (_: number, hand: unknown, time: number) => void edges.push([time, hand === 'high', typeof hand === 'object' && hand ? (hand as { duty: number; hertz: number }) : undefined]),
    } as unknown as World;
    const pio = new Pio(world, () => 125e6, { has: () => false, pull: () => undefined, free: () => undefined });
    if (slowly) Object.assign(pio, { circle: () => undefined });
    pio.lend(0, 0, 0);
    pio.force(0, true, 1, 1, 0);
    pio.load(0, 0, words, 0);
    pio.configure(0, { execctrl: (words.length - 1) << 12, pinctrl: (1 << 26) | (1 << 20) }, 0);
    pio.enable(0, 1, true, 0);
    const out = acts.map(([time, what, value]) => {
      if (what === 'put') return pio.put(0, value, time);
      if (what === 'get') return pio.get(0, time);
      const { x, y, pc, isr, osr } = pio.look(0, time);
      return [x, y, pc, isr, osr];
    });
    pio.look(0, end);
    let i = 0;
    const level = (time: number): boolean | undefined => {
      while (i + 1 < edges.length && edges[i + 1]![0] <= time) i++;
      const [since, high, wave] = edges[i]!;
      // Right at an edge both answers are good.
      if (time - since < 1e-3 || (edges[i + 1]?.[0] ?? Infinity) - time < 1e-3) return undefined;
      return wave ? (((time - since) * wave.hertz) / 1e6) % 1 < wave.duty : high;
    };
    return { out, level, waved: edges.some((e) => e[2]) };
  }

  it('is the same as step by step', () => {
    let waves = 0;
    for (let k = 0; k < 150; k++) {
      const words = Array.from({ length: 2 + chance(6) }, (_, __, n = 2 + chance(6)) => word(n));
      const safe = words.map((w) => (w >> 13 === 0 ? (w & ~31) | (w & 31) % words.length : w));
      let time = 1;
      const acts = Array.from({ length: 8 }, (): Act => [(time += chance(40) + chance(1000) / 1000), pick(['put', 'put', 'get', 'look']), pick([chance(100), 0xffffffff])]);
      const [slow, quick] = [trial(safe, acts, time, true), trial(safe, acts, time, false)];
      expect(quick.out, safe.map((w) => w.toString(16)).join()).toEqual(slow.out);
      for (let t = 0.00037; t < time; t += time / 700) {
        const [a, b] = [slow.level(t), quick.level(t)];
        if (a !== undefined && b !== undefined) expect(b, `${safe.map((w) => w.toString(16)).join()} at ${t}`).toBe(a);
      }
      waves += Number(quick.waved);
    }
    expect(waves).toBeGreaterThan(3);
  });
});
