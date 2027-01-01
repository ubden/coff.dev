import type { Item } from '@coff/catalog';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkProject, fromWokwi, readWokwi, toDesk, wokwiItems, type Placed } from '../src/index.ts';
import { oursFor } from '../src/wokwi-parts.ts';

const root = resolve(import.meta.dirname, '../../..');
const items = new Map<string, Item>();
for (const kind of ['boards', 'parts'] as const)
  for (const brand of readdirSync(resolve(root, kind)))
    for (const model of readdirSync(resolve(root, kind, brand)))
      try {
        items.set(`${brand}/${model}`, JSON.parse(readFileSync(resolve(root, kind, brand, model, kind === 'boards' ? 'board.json' : 'part.json'), 'utf8')) as Item);
      } catch {
        // A folder somebody is still working on.
      }

type Part = { id: string; type: string; [more: string]: unknown };
const open = (parts: Part[], connections: unknown[] = []) => fromWokwi(readWokwi(JSON.stringify({ version: 1, parts, connections }))!, items, 'test');
const seven = 'A B C D E F G DP';
const rows = (n: number, letters: string) => Array.from({ length: n }, (_, i) => [...letters].map((l) => `${l}${i + 1}`)).flat().join(' ');

/** What the documentation of Wokwi lists: type, attributes and names of pins. */
const LISTED: [type: string, attrs: Record<string, string>, pins: string][] = [
  ['wokwi-led', {}, 'A C'],
  ['wokwi-rgb-led', {}, 'R G B COM'],
  ['wokwi-rgb-led', { common: 'cathode' }, 'R G B COM'],
  ['wokwi-led-bar-graph', { color: 'GYR' }, rows(10, 'AC')],
  ['wokwi-7segment', {}, `${seven} COM.1 COM.2`],
  ['wokwi-7segment', { common: 'cathode' }, `${seven} COM.1 COM.2`],
  ['wokwi-7segment', { digits: '2' }, `${seven} DIG1 DIG2`],
  ['wokwi-7segment', { digits: '3', common: 'cathode' }, `${seven} DIG1 DIG2 DIG3`],
  ['wokwi-7segment', { digits: '4', color: 'green' }, `${seven} DIG1 DIG2 DIG3 DIG4`],
  ['wokwi-tm1637-7segment', {}, 'CLK DIO VCC GND'],
  ['wokwi-neopixel', {}, 'VDD DOUT VSS DIN'],
  ['wokwi-led-ring', {}, 'GND VCC DIN DOUT'],
  ['wokwi-led-ring', { pixels: '12' }, 'GND VCC DIN DOUT'],
  ['wokwi-led-ring', { pixels: '24' }, 'GND VCC DIN DOUT'],
  ['wokwi-led-ring', { pixels: '32' }, 'GND VCC DIN DOUT'],
  ['wokwi-led-strip', {}, 'VDD DIN VSS VDD.2 DOUT VSS.2'],
  ['wokwi-led-strip', { pixels: '24' }, 'VDD DIN VSS VDD.2 DOUT VSS.2'],
  ['wokwi-led-matrix', {}, 'DIN VDD VSS DOUT'],
  ['wokwi-neopixel-matrix', {}, 'GND VCC DIN DOUT'],
  ['wokwi-max7219-matrix', {}, 'V+ GND DIN CS CLK V+.2 GND.2 DOUT CS.2 CLK.2'],
  ['wokwi-max7219-matrix', { chain: '2' }, 'V+ GND DIN CS CLK V+.2 GND.2 DOUT CS.2 CLK.2'],
  ['wokwi-max7219-matrix', { chain: '4' }, 'VCC GND DIN CS CLK'],
  ['wokwi-max7219-matrix', { chain: '8' }, 'V+ GND DIN CS CLK V+.2 GND.2 DOUT CS.2 CLK.2'],
  ['wokwi-lcd1602', {}, 'VSS VDD V0 RS RW E D0 D1 D2 D3 D4 D5 D6 D7 A K'],
  ['wokwi-lcd1602', { pins: 'i2c' }, 'GND VCC SDA SCL'],
  ['wokwi-lcd2004', { pins: 'i2c' }, 'GND VCC SDA SCL'],
  ['wokwi-ssd1306', {}, 'DATA CLK VIN GND'],
  ['board-ssd1306', {}, 'GND VCC SCL SDA'],
  ['board-grove-oled-sh1107', {}, 'GND.1 VCC SDA SCL.1'],
  ['wokwi-nokia-5110-screen', {}, 'RST CE DC DIN CLK VCC BL GND'],
  ['wokwi-ili9341', {}, 'VCC GND CS RST D/C MOSI SCK LED MISO'],
  ['board-ili9341-cap-touch', {}, 'VCC GND CS RST D/C MOSI SCK LED MISO'],
  ['board-st7789', {}, 'GND VCC SCL SDA RST DC CS BL'],
  ['board-epaper-2in9', {}, 'BUSY RST DC CS CLK DIN GND VCC'],
  ['wokwi-buzzer', {}, '1 2'],
  ['wokwi-servo', {}, 'PWM V+ GND'],
  ['wokwi-stepper-motor', {}, 'A- A+ B+ B-'],
  ['wokwi-stepper-motor', { size: '17' }, 'A- A+ B+ B-'],
  ['wokwi-biaxial-stepper', {}, 'A1- A1+ B1+ B1- A2- A2+ B2+ B2-'],
  ['wokwi-a4988', {}, 'ENABLE MS1 MS2 MS3 RESET SLEEP STEP DIR GND.1 VDD 1B 1A 2A 2B GND.2 VMOT'],
  ['wokwi-relay-module', {}, 'VCC GND IN NC COM NO'],
  ['wokwi-relay-module', { transistor: 'pnp' }, 'VCC GND IN NC COM NO'],
  ['wokwi-ks2e-m-dc5', {}, 'COIL1 COIL2 P1 NC1 NO1 P2 NC2 NO2'],
  ['wokwi-hx711', {}, 'VCC DT SCK GND'],
  ['wokwi-photoresistor-sensor', {}, 'VCC GND AO'],
  ['wokwi-ntc-temperature-sensor', {}, 'VCC OUT GND'],
  ['wokwi-gas-sensor', {}, 'AOUT DOUT GND VCC'],
  ['wokwi-flame-sensor', {}, 'VCC GND DOUT AOUT'],
  ['wokwi-big-sound-sensor', {}, 'AOUT GND VCC DOUT'],
  ['wokwi-small-sound-sensor', {}, 'AOUT GND VCC DOUT'],
  ['wokwi-tilt-switch', {}, 'GND VCC OUT'],
  ['wokwi-ir-receiver', {}, 'GND VCC DAT'],
  ['wokwi-ds1307', {}, 'GND 5V SDA SCL SQW'],
  ['wokwi-dht22', {}, 'VCC SDA NC GND'],
  ['wokwi-ds18b20', {}, 'VCC DQ GND'],
  ['board-ds18b20', {}, 'VCC DQ GND'],
  ['board-lm35', {}, 'VCC OUT GND'],
  ['wokwi-mpu6050', {}, 'INT AD0 XCL XDA SDA SCL GND VCC'],
  ['board-mfrc522', {}, '3.3V RST GND IRQ MISO MOSI SCK SDA'],
  ['wokwi-hc-sr04', {}, 'VCC TRIG ECHO GND'],
  ['wokwi-pir-motion-sensor', {}, 'GND OUT VCC'],
  ['wokwi-pushbutton', {}, '1.l 1.r 2.l 2.r'],
  ['wokwi-pushbutton-6mm', {}, '1.l 1.r 2.l 2.r'],
  ['wokwi-slide-switch', {}, '1 2 3'],
  ['wokwi-dip-switch-8', {}, [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `${n}a ${n}b`).join(' ')],
  ['wokwi-membrane-keypad', {}, 'R1 R2 R3 R4 C1 C2 C3 C4'],
  ['wokwi-membrane-keypad', { columns: '3' }, 'R1 R2 R3 R4 C1 C2 C3'],
  ['wokwi-potentiometer', {}, 'GND SIG VCC'],
  ['wokwi-slide-potentiometer', {}, 'GND SIG VCC'],
  ['wokwi-ky-040', {}, 'CLK DT SW VCC GND'],
  ['wokwi-analog-joystick', {}, 'VCC VERT HORZ SEL GND'],
  ['wokwi-resistor', {}, '1 2'],
  ['wokwi-74hc595', {}, 'DS SHCP STCP OE Q0 Q1 Q2 Q3 Q4 Q5 Q6 Q7 Q7S MR GND VCC'],
  ['wokwi-74hc165', {}, 'D0 D1 D2 D3 D4 D5 D6 D7 PL CP CE Q7 Q7_N DS GND VCC'],
  ['wokwi-nlsf595', {}, 'SI SCK RCK OE QA QB QC QD QE QF QG QH SQH SCLR GND VCC'],
  ['board-cd74hc4067', {}, `COM S0 S1 S2 S3 EN VCC GND ${Array.from({ length: 16 }, (_, i) => `I${i}`).join(' ')}`],
  ['wokwi-microsd-card', {}, 'DO GND SCK VCC DI CS'],
  ['wokwi-clock-generator', {}, 'CLK'],
  ['wokwi-gate-and-2', {}, 'A B OUT'],
  ['wokwi-gate-or-2', {}, 'A B OUT'],
  ['wokwi-gate-xor-2', {}, 'A B OUT'],
  ['wokwi-gate-nand-2', {}, 'A B OUT'],
  ['wokwi-gate-nor-2', {}, 'A B OUT'],
  ['wokwi-gate-xnor-2', {}, 'A B OUT'],
  ['wokwi-gate-not', {}, 'IN OUT'],
  ['wokwi-gate-buffer', {}, 'IN OUT'],
  ['wokwi-mux-2', {}, 'A B SEL OUT'],
  ['wokwi-flip-flop-d', {}, 'D CLK Q NOTQ'],
  ['wokwi-flip-flop-dr', {}, 'D CLK R Q NOTQ'],
  ['wokwi-flip-flop-dsr', {}, 'D CLK S R Q NOTQ'],
  ['wokwi-attiny85', {}, 'PB0 PB1 PB2 PB3 PB4 PB5 GND VCC'],
  ['wokwi-arduino-uno', {}, 'A4.2 A5.2 AREF GND.1 13 0 IOREF RESET 3.3V 5V GND.2 GND.3 VIN A0 A5'],
  ['wokwi-nano-rp2040-connect', {}, 'D12 D11 D10 D2 GND.1 RESET RX TX D13 3.3V AREF A0 A7 GND.2 VIN'],
  ['board-arduino-nano-esp32', {}, 'D12 D2 GND.1 RST RX0 TX1 D13 3V3 B0 A0 A7 VBUS B1 GND.2 VIN'],
  ['board-esp32-s2-devkitm-1', {}, '3V3 0 21 GND.1 18 45 RST TX RX'],
  ['board-esp32-c5-devkitc-1', {}, '3V3 RST 0 13 GND.1 TX RX'],
  ['board-esp32-c6-devkitc-1', {}, '3V3 RST 0 12 GND.1 TX RX 5V'],
  ['board-esp32-h2-devkitm-1', {}, 'TX RX GND.2 3V3'],
  ['board-esp32-cam', {}, '0 2 4 12 13 14 15 16 5V.1 GND.1 3V3 GND.2 VCC RX TX'],
  ['board-esp32-2432s028r', {}, 'VIN TX RX GND.1 IO21 IO22 IO35 GND.2 3.3V IO27 GND.3'],
  ['board-aitewinrobot-esp32c3-supermini', {}, '5V GND.1 3.3V 0 5 10 20 21'],
  ['board-deneyap-kart-v2', {}, 'EN D0 GND.1 GND.3'],
  ['board-wemos-lolin32-lite', {}, 'VP VN EN GPIO34 GND GPIO13 3V'],
  ['board-wemos-s2-mini', {}, 'EN 1 3V3 39 7(SCK) 33(SDA)'],
  ['board-pi-pico-2w', {}, 'GP0 GP28 GND.1 GND.8 3V3 VBUS VSYS'],
  ['board-st-nucleo-c031c6', {}, 'PD0 PA5 PB7 A0 A5 3V3.1 5V.1'],
  ['board-st-nucleo-l031k6', {}, 'D0 D13 A0 A7 5V 3V3'],
  ['board-st-nucleo-l432kc', {}, 'D0 D13 A0 A7 5V 3V3'],
  ['board-stm32-bluepill', {}, 'B12 A0 C13 3V3.1 VBAT'],
  ['board-stm32-blackpill', {}, 'VB B12 A0 C13 5V.1'],
  ['board-esp32-p4-function-ev', {}, '5V.1 GND.8 3V3.1 7 8 20'],
];

describe('the parts of Wokwi', () => {
  it('finds every pin that their documentation lists, and no two of them on the same one', () => {
    const wrong: string[] = [];
    for (const [type, attrs, names] of LISTED) {
      const pins = names.split(' ').filter(Boolean);
      const { project, unknown, lost } = open([{ id: 'x', type, attrs }, { id: 'bb', type: 'wokwi-breadboard', left: 2000 }], pins.map((p, i) => [`x:${p}`, `bb:${i + 1}t.a`, 'green', []]));
      if (unknown.length || lost) {
        const missing = pins.filter((p) => open([{ id: 'x', type, attrs }, { id: 'bb', type: 'wokwi-breadboard' }], [[`x:${p}`, 'bb:1t.a', '', []]]).lost);
        wrong.push(`${type} ${JSON.stringify(attrs)}: ${unknown.join()} ${missing.join(' ')}`);
        continue;
      }
      const board = project.items.find((i) => i.item === 'generic/breadboard-830')!.uid;
      const ends = project.wires.flatMap((w) => (w.to[0] === board ? [w.from.join()] : []));
      if (new Set(ends).size !== pins.length) wrong.push(`${type}: ${ends.length} of ${pins.length} pins`);
    }
    expect(wrong).toEqual([]);
  });

  it('puts them where theirs were: two pins of ours are as far from each other and lie in the same direction', () => {
    const wrong: string[] = [];
    for (const [type, attrs] of LISTED) {
      const ours = oursFor(type, attrs)!;
      if (!ours.marks) continue;
      for (const rotate of [0, 90]) {
        const { project } = open([{ id: 'x', type, attrs, rotate, left: 100, top: 100 }]);
        const placed = project.items[0] as Placed;
        const item = items.get(placed.item)!;
        const [w, h] = ours.size!;
        const mark = (i: 0 | 1): [number, number] => {
          const [x, y] = [ours.marks![i][1] - w / 2, ours.marks![i][2] - h / 2];
          const [u, v] = rotate ? [-y, x] : [x, y];
          return [(100 + w / 2 + u) * 0.264583, (100 + h / 2 + v) * 0.264583];
        };
        const name = (i: 0 | 1) => {
          const { project: one } = open([{ id: 'x', type, attrs }, { id: 'bb', type: 'wokwi-breadboard', left: 2000 }], [[`x:${ours.marks![i][0]}`, 'bb:1t.a', '', []]]);
          return one.wires.find((w) => w.to[1] === 'j1' || w.from[1] === 'j1')?.from[1] ?? '';
        };
        const [a, b] = ([0, 1] as const).map((i) => toDesk(placed, item, item.pins.find((p) => p.id === name(i))!.at));
        const [c, d] = [mark(0), mark(1)];
        const along = (b![0] - a![0]) * (d[0] - c[0]) + (b![1] - a![1]) * (d[1] - c[1]);
        const cos = along / Math.hypot(b![0] - a![0], b![1] - a![1]) / Math.hypot(d[0] - c[0], d[1] - c[1]);
        const off = Math.hypot(a![0] - c[0], a![1] - c[1]);
        // The desk has a grid, so half a step of it is allowed.
        if (cos < 0.8 || off > 2) wrong.push(`${type} ${JSON.stringify(attrs)} turned by ${rotate}: ${off.toFixed(1)} mm, ${cos.toFixed(2)}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('packs gates into chips, feeds them from the board and leaves no input open', () => {
    const { project, notes } = open(
      [{ id: 'uno', type: 'wokwi-arduino-uno' }, ...[1, 2, 3, 4, 5].map((n) => ({ id: `g${n}`, type: 'wokwi-gate-and-2', left: 400, top: n * 60 }))],
      [['uno:2', 'g1:A', 'green', []], ['uno:3', 'g1:B', 'green', []], ['g1:OUT', 'g5:A', 'green', []], ['uno:4', 'g5:B', 'green', []], ['g5:OUT', 'uno:5', 'green', []]],
    );
    expect(project.items.map((i) => i.item)).toEqual(['arduino/uno-r3', 'texas-instruments/sn74hc08n', 'texas-instruments/sn74hc08n']);
    const at = (uid: string) => project.wires.flatMap((w) => [w.from, w.to]).filter((e) => e[0] === uid).map((e) => e[1]);
    expect(new Set(at('i2'))).toEqual(new Set(['1A', '1B', '1Y', 'VCC', 'GND', '2A', '2B', '3A', '3B', '4A', '4B']));
    expect(new Set(at('i3'))).toEqual(new Set(['1A', '1B', '1Y', 'VCC', 'GND', '2A', '2B', '3A', '3B', '4A', '4B']));
    expect(project.wires.some((w) => w.from.join() === 'i2,VCC' && w.to.join() === 'i1,5V')).toBe(true);
    expect(notes).toHaveLength(1);
    expect(checkProject(project, items).filter((f) => f.level === 'danger')).toEqual([]);
  });

  it('gives chips on a board with 3.3 V what this board works with', () => {
    const { project } = open([{ id: 'p', type: 'wokwi-pi-pico' }, { id: 'g', type: 'wokwi-gate-not', left: 300 }], [['p:GP2', 'g:IN', '', []]]);
    const feed = project.wires.find((w) => w.from.join() === 'i2,VCC')!;
    expect(items.get('raspberry-pi/pico')!.pins.find((p) => p.id === feed.to[1])!.volts).toBe(3.3);
  });

  it('adds a supply unit to a circuit without a board that uses the flags', () => {
    const d = [{ id: 'v', type: 'wokwi-vcc' }, { id: 'g', type: 'wokwi-gnd' }, { id: 'r', type: 'wokwi-resistor' }, { id: 'l', type: 'wokwi-led', top: 100 }];
    const wires = [['v:VCC', 'r:1', 'red', []], ['r:2', 'l:A', 'green', []], ['l:C', 'g:GND', 'black', []]];
    const { project, lost } = open(d, wires);
    expect(lost).toBe(0);
    expect(project.items.map((i) => i.item)).toContain('korad/ka3005d');
    expect(wokwiItems(readWokwi(JSON.stringify({ parts: d, connections: wires }))!)).toContain('korad/ka3005d');
  });

  it('says what is different and what to take instead', () => {
    const { unknown, notes, lost } = open(
      [{ id: 'uno', type: 'wokwi-arduino-uno' }, { id: 'l', type: 'wokwi-photoresistor-sensor', left: 500 }, { id: 'b', type: 'board-bmp180' }, { id: 'c', type: 'chip-counter' }, { id: 'w', type: 'wokwi-logic-analyzer' }, { id: 'm', type: 'wokwi-led-matrix', attrs: { rows: '16', cols: '16' } }],
      [['l:DO', 'uno:2', 'green', []], ['b:SDA', 'uno:A4', 'green', []], ['uno:2', 'w:D0', 'green', []]],
    );
    expect(unknown).toEqual(['board-bmp180', 'chip-counter', 'wokwi-led-matrix']);
    // The pin of the light module and the sensor. The logic analyser is a window here, so nothing is missing.
    expect(lost).toBe(2);
    const all = notes.map((n) => n.en).join('\n');
    for (const word of ['has no DO output', 'bmp180: Take a BMP280', 'counter: A chip of the project itself', 'VCD file', '8x8 lights']) expect(all).toContain(word);
    for (const n of notes) expect(n.tr.length && n.en.length).toBeTruthy();
  });

  it('keeps the way an LED looks and what the world is like at the start', () => {
    const { project, hands, names } = open([{ id: 'l', type: 'wokwi-led' }, { id: 'f', type: 'wokwi-led', left: 100, attrs: { flip: '1', color: 'limegreen' } }, { id: 'pot', type: 'wokwi-potentiometer', left: 200, attrs: { value: '1023' } }, { id: 't', type: 'wokwi-dht22', left: 400, attrs: { temperature: '31.5', humidity: '80' } }]);
    expect(project.items.map((i) => i.rot)).toEqual([180, 0, 0, 0]);
    expect(project.items[1]!.props).toEqual({ color: 'green' });
    expect(hands).toEqual({ i3: { turned: 1 }, i4: { sense: { celsius: 31.5, humidity: 80 } } });
    expect(names.get('pot')).toBe('i3');
  });

  it('stays quick and calm with a file that wants to do harm', () => {
    const many = Array.from({ length: 500 }, (_, i) => ({ id: `r${i}`, type: 'wokwi-7segment', attrs: { digits: '4' } }));
    const start = performance.now();
    expect(open(many).project.items).toHaveLength(2000);
    expect(performance.now() - start).toBeLessThan(20_000);
    expect(readWokwi(JSON.stringify({ parts: Array.from({ length: 501 }, () => ({})), connections: [] }))).toBeUndefined();
    const odd = open([{ id: '__proto__', type: 'wokwi-led', attrs: { color: {} } }, { id: 'a', type: '__proto__' }, { id: 'b', type: 'wokwi-led-strip', attrs: { pixels: 'NaN' } }], [['__proto__:A', 'b:constructor', '', []]]);
    expect(odd.unknown).toEqual(['__proto__']);
  });
});
