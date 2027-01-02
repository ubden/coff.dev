import { readFileSync } from 'node:fs';
import { chipItem } from '@coff/project';
import { describe, expect, it } from 'vitest';
import { chipWords } from '../src/index.ts';
import { chip, OwnDesk } from './own-desk.ts';

const HEAD = '#include "wokwi-api.h"\n#include <stdio.h>\n#include <stdlib.h>\n';
const BATTERY = 'generic/battery-holder-18650';

/** What goes in comes out turned round. */
const INVERTER = `${HEAD}
typedef struct {
  pin_t pin_in;
  pin_t pin_out;
} chip_state_t;

static void on_change(void *user_data, pin_t pin, uint32_t value) {
  chip_state_t *chip = (chip_state_t *)user_data;
  pin_write(chip->pin_out, value ? LOW : HIGH);
}

void chip_init(void) {
  chip_state_t *chip = malloc(sizeof(chip_state_t));
  chip->pin_in = pin_init("IN", INPUT_PULLUP);
  chip->pin_out = pin_init("OUT", OUTPUT);
  const pin_watch_config_t watch = {
    .edge = BOTH,
    .pin_change = on_change,
    .user_data = chip,
  };
  pin_watch(chip->pin_in, &watch);
  pin_write(chip->pin_out, !pin_read(chip->pin_in));
  printf("ready, OUT is %d\\n", pin_read(chip->pin_out));
}
`;

describe('a chip in a circuit without a board', () => {
  const desk = () => new OwnDesk({ inverter: chip(['VCC', 'IN', 'GND', 'OUT'], INVERTER) }, { b: BATTERY, c: 'own/inverter', s: ['generic/push-button-6mm', { bounce: 'no' }], r: ['generic/resistor', { ohms: 330 }], l: ['generic/led-5mm', { color: 'red' }] }, ['b:+ c:VCC', 'b:- c:GND', 'c:IN s:1', 's:3 c:GND', 'c:OUT r:1', 'r:2 l:A', 'l:K c:GND']);

  it('turns round what a button says', () => {
    const d = desk().run(0.01);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['ready, OUT is 0']);
    expect(d.volts('c', 'IN')).toBeGreaterThan(3.3);
    expect(d.volts('c', 'OUT')).toBeLessThan(0.1);
    d.hold('s', { closed: [0] }).run(0.01);
    // Its output has 40 ohms.
    expect(d.volts('c', 'IN')).toBeLessThan(0.1);
    const out = d.volts('c', 'OUT');
    const [plus, led] = [d.volts('c', 'VCC'), d.volts('l', 'A', 'K')];
    expect((plus - out) / 40).toBeCloseTo((out - led) / 330, 4);
    d.hold('s', {}).run(0.01);
    expect(d.volts('c', 'OUT')).toBeLessThan(0.1);
  });
});

/** One chip between the poles of a battery of 3.7 V. */
const alone = (pins: string[], code: string, more: object = {}, props?: Record<string, number | string>, wires: string[] = []) =>
  new OwnDesk({ t: chip(pins, HEAD + code, more) }, { b: BATTERY, c: ['own/t', props], r: ['generic/resistor', { ohms: 1000 }], q: ['generic/resistor', { ohms: 1000 }] }, ['b:+ c:VCC', 'b:- c:GND', ...wires]);

describe('time', () => {
  it('gives a clock with a timer that comes again', () => {
    const d = alone(['VCC', 'GND', 'CLK'], `
      static pin_t clk; static int count = 0;
      void tick(void *data) { count++; pin_write(clk, count & 1); if (count == 6) printf("%llu\\n", get_sim_nanos() / 1000); }
      void chip_init() {
        clk = pin_init("CLK", OUTPUT_LOW);
        const timer_config_t config = { .callback = tick };
        timer_t t = timer_init(&config);
        timer_start(t, 250, true);
      }`, {}, undefined, ['c:CLK r:1', 'r:2 c:GND']);
    d.run(0.001 + 0.0006);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['1500']);
    expect(d.volts('c', 'CLK')).toBeCloseTo(0, 3);
    d.run(0.00025);
    expect(d.volts('c', 'CLK')).toBeCloseTo((3.7 * 1000) / 1040, 3);
  });

  it('does something once, stops timers, and counts nanoseconds', () => {
    const d = alone(['VCC', 'GND'], `
      typedef struct { timer_t a; timer_t b; int n; } state_t;
      void once(void *p) { state_t *s = p; printf("once %.0f\\n", get_sim_nanos_d()); timer_stop(s->b); }
      void often(void *p) { ((state_t*)p)->n += 1; printf("n %d\\n", ((state_t*)p)->n); }
      void chip_init(void) {
        state_t *s = calloc(1, sizeof(state_t));
        timer_config_t c { .user_data = s, .callback = once };
        s->a = timer_init(&c);
        c.callback = often;
        s->b = timer_init(&c);
        timer_start_ns(s->a, 2500000ull, false);
        timer_start_ns_d(s->b, 1e6, true);
      }`);
    d.run(0.02);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['n 1', 'n 2', 'once 2500000']);
  });

  it('lets the circuit get on when a timer repeats without a pause', () => {
    const d = alone(['VCC', 'GND'], `
      static int n = 0;
      void tick(void *p) { n++; }
      void late(void *p) { printf("%d\\n", n); }
      void chip_init() {
        timer_config_t c = { .callback = tick };
        timer_start(timer_init(&c), 0, true);
        c.callback = late;
        timer_start(timer_init(&c), 1000, false);
      }`);
    d.run(0.002);
    expect(d.wrong()).toBeUndefined();
    expect(Number(d.log()[0])).toBeGreaterThan(990);
    expect(Number(d.log()[0])).toBeLessThan(1010);
    expect(JSON.stringify([...d.chip('c').notes.values()])).toContain('repeats with a time of 0');
  });

  it('sorts a list with qsort and finds something in it with bsearch', () => {
    const d = alone(['VCC', 'GND'], `
      #include <stdlib.h>
      typedef struct { int id; float value; } entry_t;
      static int by_value(const void *a, const void *b) { float d = ((const entry_t*)a)->value - ((const entry_t*)b)->value; return d > 0 ? 1 : d < 0 ? -1 : 0; }
      static int whole(const void *a, const void *b) { return *(const int*)a - *(const int*)b; }
      void chip_init() {
        entry_t *list = malloc(3 * sizeof(entry_t));
        for (int i = 0; i < 3; i++) { list[i].id = i; list[i].value = 3.5 - i; }
        qsort(list, 3, sizeof(entry_t), by_value);
        printf("%d %d %d\\n", list[0].id, list[1].id, list[2].id);
        int sorted[] = { 2, 3, 5, 7, 11 }, key = 7;
        int *at = bsearch(&key, sorted, 5, sizeof(int), whole);
        printf("%d\\n", at ? (int)(at - sorted) : -1);
      }`);
    d.run(0.001);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['2 1 0', '3']);
  });

  it('starts again when the power was gone', () => {
    const d = new OwnDesk({ t: chip(['VCC', 'GND'], `${HEAD}int n; void chip_init() { n++; printf("start %d at %.0f us\\n", n, get_sim_nanos_d() / 1000); }`) }, { b: BATTERY, s: ['generic/push-button-6mm', { bounce: 'no' }], c: 'own/t' }, ['b:+ s:1', 's:3 c:VCC', 'b:- c:GND']);
    d.run(0.01);
    expect(d.log()).toEqual([]);
    d.hold('s', { closed: [0] }).run(0.01);
    expect(d.log()).toEqual(['start 1 at 10000 us']);
    d.hold('s', {}).run(0.01);
    d.hold('s', { closed: [0] }).run(0.01);
    expect(d.log()).toEqual(['start 1 at 30000 us']);
  });
});

describe('what a person sets', () => {
  const CODE = `
      typedef struct { pin_t out; uint32_t level; uint32_t gain; } st;
      void tick(void *p) { st *s = (st*)p; pin_dac_write(s->out, attr_read(s->level) / 100.0 * attr_read_float(s->gain)); }
      void chip_init(void) {
        st *s = (st*)malloc(sizeof(st));
        s->out = pin_init("OUT", ANALOG);
        s->level = attr_init("level", 25);
        s->gain = attr_init_float("gain", 1.5);
        const timer_config_t c = { .callback = tick, .user_data = s };
        timer_start(timer_init(&c), 1000, true);
      }`;
  const CONTROLS = { controls: [{ id: 'level', label: 'Level', type: 'range', min: 0, max: 200, step: 1, start: 100 }] };

  it('gives a voltage that follows a slider', () => {
    const d = alone(['VCC', 'GND', 'OUT'], CODE, CONTROLS, undefined, ['c:OUT r:1', 'r:2 c:GND']);
    d.run(0.005);
    // 40 ohms in the chip, 1000 behind it.
    expect(d.volts('c', 'OUT')).toBeCloseTo((1.5 * 1000) / 1040, 4);
    d.hold('c', { sense: { level: 200 } }).run(0.002);
    expect(d.volts('c', 'OUT')).toBeCloseTo((3 * 1000) / 1040, 4);
    // Never more than its supply.
    d.hold('c', { sense: { level: 4000 } }).run(0.002);
    expect(d.volts('c', 'OUT')).toBeCloseTo((3.7 * 1000) / 1040, 2);
  });

  it('takes what the project says, also for names without a slider', () => {
    const d = alone(['VCC', 'GND', 'OUT'], CODE, CONTROLS, { level: 50, gain: 2 }, ['c:OUT r:1', 'r:2 c:GND']).run(0.005);
    expect(d.volts('c', 'OUT')).toBeCloseTo(1000 / 1040, 4);
  });

  it('begins where its program says when the description names no start', () => {
    const code = `
      void chip_init() {
        uint32_t cold = attr_init("cold", -5), free = attr_init("free", 300);
        uint32_t warm = attr_init_float("warm", 21.5), set = attr_init("set", 7);
        printf("%d %d %g %d\\n", (int)attr_read(cold), (int)attr_read(free), attr_read_float(warm), (int)attr_read(set));
      }`;
    const range = (id: string, more: object = {}) => ({ id, label: id, type: 'range', min: -40, max: 125, step: 0.5, ...more });
    const controls = { controls: [range('cold'), range('free'), range('warm'), range('set', { start: 3 })] };
    const d = alone(['VCC', 'GND'], code, controls).run(0.001);
    // The slider stands there too, and never outside of its ends.
    expect(d.items.get('own/t')!.own!.controls.map((c) => c.start)).toEqual([-5, 125, 21.5, 3]);
    expect(d.log()).toEqual(['-5 125 21.5 3']);
    expect(alone(['VCC', 'GND'], code, controls, { cold: 8 }).run(0.001).log()).toEqual(['8 125 21.5 3']);
  });

  it('reads words', () => {
    const d = alone(['VCC', 'GND'], `
      void chip_init() {
        string_t s = attr_string_init("words");
        uint32_t n = string_get_length(s);
        char *buf = malloc(n + 1);
        string_read(s, buf, n + 1);
        char small[4];
        uint32_t m = string_read(s, small, 4);
        printf("%u %s %u %s\\n", n, buf, m, small);
      }`, {}, { words: 'hello' });
    d.run(0.001);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['5 hello 3 hel']);
  });

  it('knows letters outside of ASCII in the names of pins, in texts and in its log', () => {
    const d = alone(['VCC', 'GND', 'ÇIKIŞ'], `
      void chip_init() {
        pin_init("ÇIKIŞ", OUTPUT_HIGH);
        string_t s = attr_string_init("words");
        char buf[32];
        string_read(s, buf, 32);
        printf("Yazı %s: %u\\n", buf, string_get_length(s));
        printf("ışık");
      }`, {}, { words: 'Göl' }).run(0.001);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['Yazı Göl: 4', 'ışık']);
  });
});

describe('volts', () => {
  it('measures a pin', () => {
    const d = alone(['VCC', 'GND', 'IN'], `
      static pin_t in; void tick(void *u) { printf("%.2f\\n", pin_adc_read(in)); }
      void chip_init() { in = pin_init("IN", ANALOG); timer_config_t c = { .callback = tick }; timer_start(timer_init(&c), 1000, false); }`, {}, undefined, ['b:+ r:1', 'r:2 c:IN', 'c:IN q:1', 'q:2 b:-']);
    d.run(0.002);
    expect(d.log()).toEqual(['1.85']);
  });

  it('pulls a line down and lets go of it', () => {
    const d = alone(['VCC', 'GND', 'BUS'], `
      static pin_t bus; static int down;
      void tick(void *u) { down = !down; pin_mode(bus, down ? OUTPUT_LOW : INPUT); printf("%d\\n", pin_read(bus)); }
      void chip_init() { bus = pin_init("BUS", INPUT); timer_config_t c = { .callback = tick }; timer_start(timer_init(&c), 1000, true); }`, {}, undefined, ['b:+ r:1', 'r:2 c:BUS']);
    d.run(0.0005);
    expect(d.volts('c', 'BUS')).toBeCloseTo(3.7, 2);
    d.run(0.001);
    expect(d.volts('c', 'BUS')).toBeCloseTo((3.7 * 40) / 1040, 3);
    d.run(0.001);
    expect(d.volts('c', 'BUS')).toBeCloseTo(3.7, 2);
  });

  it('says so when a pin is not what the program thinks', () => {
    const d = alone(['VCC', 'GND', 'A', 'B'], `void chip_init() { pin_t a = pin_init("A", INPUT); pin_write(a, 1); pin_t b = pin_init("B", OUTPUT); pin_dac_write(b, 1.2); }`).run(0.001);
    expect([...d.chip().notes.values()].map((n) => n.en)).toEqual([
      'pin_write(…) did not change "A" because that pin is no output. Make it an OUTPUT first.',
      'pin_dac_write(…) gives no voltage at "B" because that pin is not ANALOG. Write pin_init("B", ANALOG).',
    ]);
  });
});

describe('a chip that makes mistakes', () => {
  it('is stopped when it hangs, and the rest goes on', () => {
    const d = new OwnDesk({ bad: chip(['VCC', 'GND', 'OUT'], `${HEAD}static pin_t out;\nvoid tick(void *u) {\n  while (pin_read(out)) { }\n}\nvoid chip_init() { out = pin_init("OUT", OUTPUT_HIGH); timer_config_t c = { .callback = tick }; timer_start(timer_init(&c), 1000, false); }`), inverter: chip(['VCC', 'IN', 'GND', 'OUT'], INVERTER) }, { b: BATTERY, c: 'own/bad', i: 'own/inverter', r: ['generic/resistor', { ohms: 1000 }] }, ['i:OUT r:1', 'r:2 i:GND', 'b:+ c:VCC', 'b:- c:GND', 'b:+ i:VCC', 'b:- i:GND', 'c:OUT i:IN']);
    d.run(0.0005);
    expect(d.volts('i', 'OUT')).toBeLessThan(0.1);
    d.run(0.002);
    expect(d.wrong()).toMatch(/^6: The program of the chip got stuck here/);
    // Its pins let go, so the other one reads its own resistor.
    expect(d.wrong('i')).toBeUndefined();
    expect(d.volts('i', 'IN')).toBeCloseTo(3.7, 1);
    expect(d.volts('i', 'OUT')).toBeLessThan(0.1);
  });

  const stops = (code: string, pins = ['VCC', 'GND', 'OUT']) => alone(pins, code).run(0.003).wrong();
  it('names the line', () => {
    expect(stops('void chip_init() {\n  pin_t p = pin_init("OOPS", OUTPUT);\n}')).toBe('5: The chip has no pin "OOPS". The pins in its description are: VCC, GND, OUT.');
    expect(stops('void setup() {}')).toMatch(/chip_init/);
    expect(stops('void chip_init() {\n  digitalWrite(3, HIGH);\n}')).toMatch(/^5: .*pin_write\(pin, HIGH\)/);
    expect(stops('void chip_init() {\n  int *p = 0;\n  *p = 4;\n}')).toMatch(/^6: /);
    expect(stops('void chip_init() {\n  while (true) malloc(100000);\n}')).toMatch(/^5: .*too much memory/);
    expect(stops('void chip_init() {\n  pin_write(7, 1);\n}')).toMatch(/^5: .*a pin that does not exist \(7\)/);
    expect(stops('static pin_t p;\nvoid t(void *u) { p = pin_init("OUT", OUTPUT); }\nvoid chip_init() { timer_config_t c = { .callback = t }; timer_start(timer_init(&c), 10, false); }')).toMatch(/^5: pin_init\(…\) can only be called in chip_init/);
    expect(stops('void chip_init() {\n  uint32_t w, h;\n  framebuffer_init(&w, &h);\n}')).toMatch(/^6: The chip has no display/);
    expect(stops('int f(int a) { return f(a + 1); }\nvoid chip_init() { f(1); }')).toMatch(/keeps calling itself/);
  });
});

describe('the language', () => {
  it('knows what people use in such programs', () => {
    const d = alone(['VCC', 'GND', 'A', 'B'], `
#include <string.h>
#include <stdint.h>
#include <stdbool.h>
#include <math.h>

#define COUNT(list) (sizeof(list) / sizeof((list)[0]))
#define BIT(n) (1u << (n))

enum { IDLE, READ, DONE };
typedef enum { MODE_A = 1, MODE_B = 4 } kind_t;
typedef struct chip chip_t;
typedef void (*handler_t)(chip_t *chip, uint8_t value);
typedef struct { uint8_t code; handler_t run; const char *name; } command_t;
typedef union { float number; uint32_t raw; uint8_t bytes[4]; } word_t;
struct chip {
  pin_t pins[2];
  uint8_t regs[16];
  uint16_t *samples;
  size_t size;
  struct { int x, y; } point;
  kind_t kind;
  const command_t *last;
  volatile uint32_t flags : 4;
};

static void set_a(chip_t *chip, uint8_t value) { chip->regs[0] |= BIT(value); }
static void set_b(chip_t *chip, uint8_t value) { chip->regs[1] ^= value; }
static const command_t COMMANDS[] = { { 0x10, set_a, "a" }, { .code = 0x20, .name = "b", .run = set_b } };
static const uint8_t SHAPES[][3] = { { 0b101, 0b010, 0b101 }, { 0x7, 0x5, 0x7 } };
static const char *const WORDS[] = { "zero", "one", "two" };
static const uint8_t LETTERS[128] = { ['0'] = 0x3f, ['1'] = 0x06, ['A'] = 0x77 };

static inline uint8_t crc8(const uint8_t *data, size_t length) {
  uint8_t crc = 0xff;
  while (length--) {
    crc ^= *data++;
    for (int bit = 8; bit; --bit) crc = crc & 0x80 ? (crc << 1) ^ 0x31 : crc << 1;
  }
  return crc;
}

static bool run(chip_t *chip, uint8_t code, uint8_t value) {
  for (unsigned i = 0; i < COUNT(COMMANDS); i++) {
    if (COMMANDS[i].code != code) continue;
    chip->last = &COMMANDS[i];
    COMMANDS[i].run(chip, value);
    return true;
  }
  return false;
}

void chip_init(void) {
  chip_t *chip = malloc(sizeof(struct chip));
  memset(chip, 0, sizeof(*chip));
  const char *names[] = { "A", "B" };
  for (int i = 0; i < 2; i++) chip->pins[i] = pin_init(names[i], INPUT);
  chip->size = 8;
  chip->samples = (uint16_t *)malloc(chip->size * sizeof(uint16_t));
  for (size_t i = 0; i < chip->size; ++i) chip->samples[i] = i * i;
  uint8_t data[] = { 0xBE, 0xEF };
  printf("%02X %d %d\\n", crc8(data, sizeof data), run(chip, 0x20, 0x81), run(chip, 0x30, 1));
  run(chip, 0x10, 3);
  printf("%s %u %u %u\\n", chip->last->name, chip->regs[0], chip->regs[1], chip->samples[7]);
  word_t w = { .number = 1.0f };
  printf("%08lx %02x\\n", (unsigned long)w.raw, w.bytes[3]);
  chip->kind = MODE_B; chip->point.x = -5; chip->point.y = chip->point.x * 2;
  switch (chip->kind) { case MODE_A: puts("A"); break; case MODE_B: printf("B %d\\n", chip->point.y); break; default: break; }
  int state = IDLE; do { state++; } while (state < DONE);
  printf("%d %d %s %x\\n", state, SHAPES[1][1], WORDS[2], LETTERS['A']);
  char text[24]; snprintf(text, sizeof(text), "%5.2f|%-4d|%c", sqrt(2.0), 42, 'z');
  printf("%s %d\\n", text, (int)strlen(text));
  uint32_t *pixels = malloc(4 * sizeof(uint32_t)); pixels[3] = 0xAABBCCDD;
  uint8_t *raw = (uint8_t *)pixels; printf("%x %x\\n", raw[12], raw[15]);
  uint8_t copy[4]; memcpy(copy, &pixels[3], 4); printf("%x\\n", copy[1]);
  int64_t big = (int64_t)1 << 40; printf("%lld %llu\\n", big, (unsigned long long)big + 1);
  int *grow = malloc(2 * sizeof(int)); grow[0] = 7; grow = realloc(grow, 8 * sizeof(int)); grow[7] = 9; printf("%d %d\\n", grow[0], grow[7]); free(grow);
  chip->flags = chip->size + 23; printf("%u\\n", chip->flags);
}`).run(0.001);
    expect(d.wrong()).toBeUndefined();
    expect(d.log()).toEqual(['92 1 0', 'a 8 129 49', '3f800000 3f', 'B -10', '2 5 two 77', ' 1.41|42  |z 12', 'dd aa', 'cc', '1099511627776 1099511627777', '7 9', '15']);
    expect(d.chip().warnings).toEqual([]);
  });
});

describe('a chip that changes', () => {
  const code = (word: string) => `${HEAD}static int n; static void t(void *u) { printf("${word} %d\\n", ++n); } void chip_init() { const timer_config_t c = { .callback = t }; timer_start(timer_init(&c), 1000, true); }`;
  it('goes on when a wire comes, and starts again with another program', () => {
    const d = new OwnDesk({ t: chip(['VCC', 'GND'], code('old')) }, { b: BATTERY, c: 'own/t', r: ['generic/resistor', { ohms: 100 }] }, ['b:+ c:VCC', 'b:- c:GND']).run(0.0025);
    expect(d.log()).toEqual(['old 1', 'old 2']);
    d.change((p) => ({ ...p, wires: [...p.wires, { id: 'x', from: ['r', '1'], to: ['b', '+'], color: 'red' }] })).run(0.001);
    expect(d.log()).toEqual(['old 1', 'old 2', 'old 3']);
    // Somebody reads the other language now.
    d.lang = 'tr';
    d.change((p) => p).run(0.001);
    expect(d.log()).toEqual(['old 1', 'old 2', 'old 3', 'old 4']);
    // It gets another colour and another name on it.
    d.change((p) => ({ ...p, chips: { t: chip(['VCC', 'GND'], code('old'), { look: { color: 'blue', text: 'Mine' } }) } })).run(0.001);
    expect(d.log()).toHaveLength(5);
    expect(d.chip().site.item.own!.stamp).not.toBe('');
    d.change((p) => ({ ...p, chips: { t: chip(['VCC', 'GND'], code('new')) } })).run(0.0015);
    expect(d.log()).toEqual(['new 1']);
    expect(d.chip().log[0]!.at).toBeCloseTo(0.0065, 6);
    d.change((p) => ({ ...p, wires: p.wires.filter((w) => w.id !== 'w1') })).run(0.001);
    expect(d.chip().runner.on).toBe(false);
    d.change((p) => ({ ...p, wires: [...p.wires, { id: 'w1', from: ['b', '-'], to: ['c', 'GND'], color: 'black' }] })).run(0.0015);
    expect(d.log()).toEqual(['new 1']);
  });
});

describe('the words of the interface', () => {
  it('are known by name, with the way to write them', () => {
    const words = chipWords();
    expect(words.get('pin_init')).toMatchObject({ kind: 'function', way: expect.stringMatching(/^pin_t pin_init\(const char\*/) as string });
    expect(words.get('INPUT_PULLUP')?.kind).toBe('constant');
    expect(words.get('i2c_config_t')?.kind).toBe('type');
    expect(words.get('.address')?.kind).toBe('field');
    expect(words.has('digitalWrite')).toBe(false);
  });
});

describe('docs/custom-chips.md', () => {
  const words = readFileSync(new URL('../../../docs/custom-chips.md', import.meta.url), 'utf8');
  const [first, ...pieces] = [...words.matchAll(/```json\n([\s\S]*?)```/g)].map((m) => m[1]!);
  const program = /```c\n([\s\S]*?)```/.exec(words)![1]!;

  it('begins with a chip that works', () => {
    const d = new OwnDesk({ inverter: { description: first!, program } }, { b: BATTERY, c: 'own/inverter', r: ['generic/resistor', { ohms: 100000 }] }, ['b:+ c:VCC', 'b:- c:GND', 'c:IN c:GND', 'c:OUT r:1', 'r:2 c:GND']).run(0.001);
    expect(d.wrong()).toBeUndefined();
    expect(d.volts('c', 'OUT')).toBeCloseTo(d.volts('c', 'VCC'), 2);
    d.change((p) => ({ ...p, wires: p.wires.map((w) => (w.id === 'w2' ? { ...w, to: ['c', 'VCC'] } : w)) })).run(0.001);
    expect(d.volts('c', 'OUT')).toBeLessThan(0.1);
  });

  it('describes a chip that is taken as it is', () => {
    const description = `{ "name": "All", ${pieces.join(', ')} }`;
    expect(chipItem('all', { description, program })).toMatchObject({ mistakes: [], item: { own: { controls: [{ id: 'water' }, { id: 'test' }, { id: 'mode' }] } } });
  });

  it('names every function of the interface', () => {
    const missing = [...chipWords().values()].filter((w) => w.kind === 'function' && /^(?:pin|attr|string|timer|i2c|spi|uart|buffer|framebuffer|get)_/.test(w.name) && !words.includes(w.name)).map((w) => w.name);
    expect(missing).toEqual([]);
  });
});
