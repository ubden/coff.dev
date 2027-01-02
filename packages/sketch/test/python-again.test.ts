import { expect, it } from 'vitest';
import { Lab, ESP32, ESP8266, PICO_W } from './net-lab.ts';
import { Trial } from './show.ts';

/** Why a program in MicroPython starts, what its calls take from the memory, and lights with another order of colours. */

const why = `
import machine, time
print('because', machine.reset_cause())
rtc = machine.RTC()
`;
const start = (item: string, rest: string): Lab => new Lab({ a: { item, source: why + rest, language: 'python' } });
const all = (lab: Lab, what: RegExp): string[] => [...lab.board('a').text.matchAll(what)].map((x) => x[1]!);
const causes = (lab: Lab): string[] => all(lab, /because (\d+)/g);

it('knows a wake-up from a press of the button', () => {
  const sleeps = start(ESP32, `
print('kept', rtc.memory())
rtc.memory(b'x')
if machine.reset_cause() != machine.DEEPSLEEP_RESET:
    machine.deepsleep(300)
`);
  sleeps.run(1);
  expect(causes(sleeps)).toEqual(['1', '4']);
  expect(sleeps.lines('a').join()).toContain("kept b'x'");
  // The person presses the button while it does something else.
  sleeps.board('a').reset();
  sleeps.run(1);
  expect(causes(sleeps)).toEqual(['1', '4', '1', '4']);
  expect(all(sleeps, /kept b'(.?)'/g)).toEqual(['', 'x', '', 'x']);

  const again = start(ESP32, 'time.sleep(0.2)\nif machine.reset_cause() == 1: machine.reset()');
  again.run(1);
  again.board('a').reset();
  again.run(0.15);
  expect(causes(again)).toEqual(['1', '2', '1']);

  const small = start(ESP8266, '');
  small.run(0.1);
  small.board('a').reset();
  small.run(0.1);
  expect(causes(small)).toEqual(['0', '6']);
  const pico = start(PICO_W, 'time.sleep(0.2)\nif machine.reset_cause() == machine.PWRON_RESET: machine.reset()');
  pico.run(1);
  pico.board('a').reset();
  pico.run(0.1);
  expect(causes(pico)).toEqual(['1', '3', '1']);
});

it('gives the memory of a call back when it ends', () => {
  const lab = start(PICO_W, `
import gc
def add(a, b, c, d, e):
    f = a + b
    return f
gc.collect()
before = gc.mem_free()
for i in range(500):
    add(1, 2, 3, 4, 5)
print('used', before - gc.mem_free())
`);
  lab.run(1);
  expect(Number(/used (-?\d+)/.exec(lab.lines('a').join('\n'))![1])).toBeLessThan(200);
});

it('sends colours in the order that a program asks for', () => {
  const t = new Trial({ u: 'raspberry-pi/pico', d: 'generic/ws2812-ring-12-50mm' }, ['u:VBUS d:5V', 'u:GND1 d:GND', 'u:GP2 d:DI'], `
from machine import Pin
from neopixel import NeoPixel
np = NeoPixel(Pin(2), 12)
np.ORDER = (0, 1, 2)
np[0] = (255, 0, 0)
print(np[0], list(np.buf[:3]), np.ORDER)
try:
    np.ORDER = (0, 1)
except ValueError as x:
    print(x)
`, 'python');
  t.run(0.2);
  expect(t.text).toContain('(255, 0, 0) [255, 0, 0] (0, 1, 2)\nbad order');
});
