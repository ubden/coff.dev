import type { Point, PropValues, Text } from '@coff/catalog';
import type { Hands } from './bench.ts';

/**
 * Which parts of Wokwi are the same thing as ours. Types, pins and attributes are those of https://docs.wokwi.com,
 * sizes and places of pins were measured on the parts of the MIT licensed https://github.com/wokwi/wokwi-elements.
 */

export type Attrs = Record<string, unknown>;
type Mark = readonly [pin: string, x: number, y: number];
/** One of several things of ours that stand for one of theirs, and a pin of it. */
type Leg = readonly [thing: number, pin: string];

export interface Ours {
  item: string;
  props?: PropValues;
  /** Their size and the place of two of their pins, in their pixels; with it the item lands where theirs was. */
  size?: Point;
  marks?: readonly [Mark, Mark];
  /** More things of ours that belong to it, from its top left corner in millimetres. */
  with?: { item: string; at: Point; props?: PropValues }[];
  /** Their pin names, where a pin is not on the first thing. */
  legs?: Record<string, Leg>;
  /** Wires among these things. */
  joined?: [Leg, Leg][];
  /** Pins that theirs does without, or does not show: they go to the supply of the board. */
  power?: Record<string, 'rail' | 'ground'>;
  /** Several of theirs fit into one of ours: pins of each. */
  units?: Record<string, string>[];
  /** What a person has to know because ours is a little different. */
  note?: Text;
  /** Pins that ours does not have, and what to do about it. Said only where a wire leads there. */
  without?: Record<string, Text>;
}

type Kind = Ours | ((a: Attrs) => Ours | undefined);

/** Their pixels are 1/96 of an inch. */
export const MM = 25.4 / 96;
const px = (mm: number): number => mm / MM;

const word = (v: unknown, usual = ''): string => (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? String(v).trim() : usual) || usual;
const count = (v: unknown, usual: number): number => {
  const n = Math.round(Number(word(v, String(usual))));
  return n >= 1 && n <= 4096 ? n : usual;
};
const flips = (a: Attrs): boolean => ['1', 'true'].includes(word(a.flip));
/** A button whose contact does not bounce. */
const still = (a: Attrs): Partial<Ours> => (word(a.bounce) === '0' ? { props: { bounce: 'no' } } : {});
const letters = 'ABCDEFGH';

/** Measured in millimetres, as they do it for boards. */
const board = (item: string, size: Point, a: Mark, b: Mark, note?: Text): Ours => ({ item, size: [px(size[0]), px(size[1])], marks: [[a[0], px(a[1]), px(a[2])], [b[0], px(b[1]), px(b[2])]], ...(note && { note }) });
const part = (item: string, size: Point, a: Mark, b: Mark, more: Partial<Ours> = {}): Ours => ({ item, size, marks: [a, b], ...more });

/** Lights with a chip of their own, one behind the other: the first piece takes the wires, the last one hands on. */
function chain(item: string, pieces: number, step: Point, pins: { plus: string; minus: string; plus2: string; minus2: string; into: string; out: string }, first: Partial<Ours>): Ours {
  const last = pieces - 1;
  const more = Array.from({ length: last }, (_, i) => ({ item, at: [step[0] * (i + 1), step[1] * (i + 1)] as Point }));
  const joined = more.flatMap((_, i): [Leg, Leg][] => [[[i, pins.plus2], [i + 1, pins.plus]], [[i, pins.minus2], [i + 1, pins.minus]], [[i, pins.out], [i + 1, pins.into]]]);
  const legs = Object.fromEntries([...['VDD', 'VCC'].map((n) => [n, [0, pins.plus]]), ...['VSS', 'GND'].map((n) => [n, [0, pins.minus]]), ['VDD.2', [last, pins.plus2]], ['VSS.2', [last, pins.minus2]], ['DIN', [0, pins.into]], ['DOUT', [last, pins.out]]]) as Record<string, Leg>;
  return { item, ...first, legs, ...(last && { with: more, joined }) };
}

const STICK = { plus: '5V', minus: 'GND', plus2: '5V2', minus2: 'GND3', into: 'DIN', out: 'DOUT' };
const ONE = { plus: '5V', minus: 'GND', plus2: '5V2', minus2: 'GND2', into: 'DI', out: 'DO' };
const lights = (n: number, first: Partial<Ours>, note?: Text): Ours | undefined => (n % 8 || n > 64 ? undefined : chain('adafruit/neopixel-stick-8', n / 8, [0, 15.24], STICK, { ...first, ...(note && { note }) }));

const RED_DIGITS: Text = { tr: 'Yedi parçalı göstergeler burada kırmızı yanar.', en: 'Seven segment displays light up red here.' };

/** Digits side by side with their segments joined, which is what a display with several digits is inside. */
function digits(a: Attrs): Ours {
  const n = Math.min(4, count(a.digits, 1));
  const minus = word(a.common) === 'cathode';
  const [item, com] = minus ? ['kingbright/sc56-11', 'K'] : ['kingbright/sa56-11', 'A'];
  const segments = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'DP'];
  const width = 12.55 * n;
  const across = n === 1 ? 5 : n === 2 ? 5 : n === 3 ? 6 : 7;
  const start = (width - across * 2.54) / 2 + 1.27;
  const theirs: [Mark, Mark] = n === 2 ? [['E', px(start + 5.08), px(19)], ['G', px(start + 10.16), px(19)]] : [['E', px(start), px(19)], ['C', px(start + 7.62), px(19)]];
  return {
    item,
    size: [px(width), px(22)],
    marks: theirs,
    legs: Object.fromEntries([...segments.map((s) => [s.toUpperCase(), [0, s]]), ['COM', [0, `${com}1`]], ['COM.1', [0, `${com}1`]], ['COM.2', [0, `${com}2`]], ...Array.from({ length: n }, (_, i) => [`DIG${i + 1}`, [i, `${com}1`]])]) as Record<string, Leg>,
    ...(n > 1 && {
      with: Array.from({ length: n - 1 }, (_, i) => ({ item, at: [15.24 * (i + 1), 0] as Point })),
      joined: Array.from({ length: n - 1 }, (_, i) => segments.map((s): [Leg, Leg] => [[i, s], [i + 1, s]])).flat(),
    }),
    ...(word(a.color, 'red').toLowerCase() !== 'red' && { note: RED_DIGITS }),
    without: { CLN: { tr: 'İki nokta üst üste burada yok. TM1637 göstergede var.', en: 'There is no colon here. The TM1637 display has one.' } },
  };
}

/** Chips with several gates each. The board feeds them, and inputs nobody uses rest on ground. */
const gates = (item: string, units: Record<string, string>[], power: Record<string, 'rail' | 'ground'>): Ours => ({ item, units, power, note: { tr: 'Kapılar gerçek çiplerin içinde duruyor, bir çipte birkaç kapı var. Çiplerin artı ve eksi kabloları da eklendi.', en: 'The gates are inside of real chips now, several in each. The wires for the supply of the chips were added too.' } });
const four = (item: string): Ours => gates(item, [1, 2, 3, 4].map((n) => ({ A: `${n}A`, B: `${n}B`, OUT: `${n}Y` })), { VCC: 'rail', GND: 'ground' });
const flop = (): Ours =>
  gates('texas-instruments/cd4013be', [1, 2].map((n) => ({ D: `D${n}`, CLK: `CLOCK${n}`, S: `SET${n}`, R: `RESET${n}`, Q: `Q${n}`, NOTQ: `/Q${n}`, QN: `/Q${n}` })), { VDD: 'rail', VSS: 'ground' });

const RING: Record<number, Ours> = {
  7: { item: 'adafruit/neopixel-jewel-7' },
  12: { item: 'adafruit/neopixel-ring-12' },
  16: { item: 'adafruit/neopixel-ring-16' },
  24: { item: 'adafruit/neopixel-ring-24' },
};
const ROW: Text = { tr: 'Bu sayıda ışığı olan halka burada yok. Yerine aynı sayıda ışık düz bir çizgide duruyor, program aynı kalır.', en: 'There is no ring with so many lights here. The same number of lights stands in a straight line instead; the program stays as it is.' };
function ring(a: Attrs): Ours | undefined {
  const n = count(a.pixels, 16);
  const wide = (n * 5) / Math.PI + 6;
  const at: Partial<Ours> = { size: [px(wide), px(wide + 3)], marks: [['GND', px(wide / 2 - 3.81), px(wide + 3)], ['DOUT', px(wide / 2 + 3.81), px(wide + 3)]] };
  // The pins of a real ring are all around it, so only its middle can be kept.
  return RING[n] ? { ...RING[n], size: at.size! } : lights(n, at, ROW);
}

function matrix(a: Attrs): Ours | undefined {
  const [rows, cols] = [count(a.rows, 8), count(a.cols, 8)];
  if (rows === 8 && cols === 8) return { item: 'adafruit/neopixel-matrix-8x8', size: [px(71), px(71)], ...(word(a.layout) === 'serpentine' && { note: { tr: 'Işık matrisinin buradaki kablosu her satırda soldan sağa gider, zikzak değil. Programdaki matris ayarını ona göre değiştir.', en: 'The lights of the matrix here run from left to right in every row, not in a zigzag. Change the setting for the matrix in the program.' } }) };
  if (rows === 1 || cols === 1) return lights(rows * cols, {});
  return undefined;
}

function strip(a: Attrs): Ours | undefined {
  const n = count(a.pixels, 8);
  if (n === 1) return chain('sparkfun/ws2812b-breakout', 1, [0, 0], ONE, {});
  return lights(n, {});
}

function dots(a: Attrs): Ours | undefined {
  const n = count(a.chain, 1);
  const fours = n % 4 === 0;
  if (n > 16) return undefined;
  const item = fours ? 'generic/max7219-4in1' : 'generic/max7219-8x8';
  const pieces = fours ? n / 4 : n;
  const last = pieces - 1;
  const back = [['VCC', 'VCC'], ['GND', 'GND'], ['DOUT', 'DIN'], ['CS', 'CS'], ['CLK', 'CLK']] as const;
  return {
    item,
    legs: { 'V+': [0, 'VCC'], VCC: [0, 'VCC'], GND: [0, 'GND'], DIN: [0, 'DIN'], CS: [0, 'CS'], CLK: [0, 'CLK'], 'V+.2': [last, 'VCC2'], 'VCC.2': [last, 'VCC2'], 'GND.2': [last, 'GND2'], DOUT: [last, 'DOUT'], 'CS.2': [last, 'CS2'], 'CLK.2': [last, 'CLK2'] },
    ...(last && {
      with: Array.from({ length: last }, (_, i) => ({ item, at: [fours ? -140 * (i + 1) : 58.42 * (i + 1), 0] as Point })),
      joined: Array.from({ length: last }, (_, i) => back.map(([from, to]): [Leg, Leg] => [[i, from === 'DOUT' ? from : `${from}2`], [i + 1, to]])).flat(),
    }),
  };
}

const MOTORS: Record<string, [item: string, frame: number]> = { 8: ['stepperonline/11hs12-0674s', 20.4], 11: ['stepperonline/11hs12-0674s', 28.2], 14: ['stepperonline/14hs13-0804s', 35.2], 17: ['stepperonline/17hs13-0404s1', 42.3], 23: ['stepperonline/23hs22-2804s', 57.3], 34: ['stepperonline/23hs22-2804s', 86] };
const GEARS: Text = { tr: 'Adım motoru burada dişlisizdir: ekranda milin kendi dönüşünü görürsün.', en: 'The step motor has no gears here: you see how the shaft itself turns.' };
function stepper(a: Attrs): Ours {
  const size = word(a.size, '23');
  const [item, frame] = MOTORS[size] ?? MOTORS[23]!;
  const left = frame / 2 - 3.75;
  return part(item, [px(frame + 1), px(frame + 5)], ['A-', px(left) + 1, px(frame + 5)], ['B-', px(left + 7.62) + 1, px(frame + 5)], { ...(word(a.gearRatio, '1:1') !== '1:1' && { note: GEARS }), ...((size === '8' || size === '34') && { note: { tr: `NEMA ${size} boyunda adım motoru burada yok, en yakın boy kondu. Adım sayısı aynıdır.`, en: `There is no step motor of the size NEMA ${size} here, the closest size was taken. It has the same number of steps.` } }) });
}

const lcd = (rows: number, item: string, a: Attrs, [w, h]: Point): Ours => {
  const height = rows * 5.75;
  return word(a.pins) === 'i2c' ? part(item, [w, h], ['GND', 4, 32], ['SCL', 4, 60.5]) : part('generic/lcd1602-parallel', [w, h], ['VSS', 32, 87.5 + px(height)], ['K', 176, 87.5 + px(height)]);
};

const LONGEST: Text = { tr: 'Yük hücresi ayrı bir parça oldu: tartı modülüne dört kabloyla bağlı. Buradaki en çok 5 kg taşır. Gerçeği gibi, boşken de 0 göstermez: programda tare() ve set_scale() ile ayarla.', en: 'The load cell is a part of its own now, with four wires to the scale module. The one here carries 5 kg at most. As a real one it does not read 0 when it is empty: set it in the program with tare() and set_scale().' };
const LIGHT: Text = { tr: 'Buradaki ışık modülünün DO çıkışı yok. Kabloyu S pinine, analog bir pine tak ve sınırı programda ver.', en: 'The light module here has no DO output. Connect the wire to S and an analog pin, and set the limit in the program.' };
const DIGISPARK: Text = { tr: 'ATtiny85 çipi burada Digispark kartının üstünde: PB0 pininin adı P0, sonrakiler de öyle.', en: 'The ATtiny85 is on a Digispark board here: PB0 is called P0, and so on.' };
const TOUCH: Text = { tr: 'Buradaki ekranın dokunma çipi başkadır (XPT2046, SPI ile). Dokunma için T_ ile başlayan pinleri ve o çipin kütüphanesini kullan.', en: 'The display here has another chip for touch (XPT2046, over SPI). For touch use the pins that begin with T_ and the library of that chip.' };

export const KNOWN: Record<string, Kind> = {
  'wokwi-arduino-uno': part('arduino/uno-r3', [274, 202], ['13', 125, 9], ['0', 255.5, 9]),
  'wokwi-arduino-mega': part('arduino/mega-2560-rev3', [388, 192], ['13', 129, 9], ['0', 257.5, 9]),
  'wokwi-arduino-nano': part('arduino/nano', [170, 67], ['12', 19.7, 4.8], ['1', 154.1, 4.8]),
  'wokwi-nano-rp2040-connect': part('arduino/nano-rp2040-connect', [px(44.573), px(17.956)], ['D10', 39.3, 1], ['D2', 116.1, 1]),
  'board-arduino-nano-esp32': board('arduino/nano-esp32', [43.3, 18.05], ['D12', 4.8, 1.5], ['D2', 30.2, 1.5]),
  'wokwi-attiny85': { item: 'digistump/digispark', note: DIGISPARK },
  'wokwi-franzininho': { item: 'digistump/digispark', note: DIGISPARK },
  'wokwi-esp32-devkit-v1': part('doit/esp32-devkit-v1', [107, 204], ['EN', 5, 24], ['VIN', 5, 158.5]),
  'board-esp32-devkit-v1': board('doit/esp32-devkit-v1', [28.2, 53], ['EN', 1.27, 5.8], ['VIN', 1.27, 41.36]),
  'board-esp32-devkit-c-v4': board('espressif/esp32-devkitc-v4', [27.9, 56.628], ['3V3', 1.22, 7.62], ['5V', 1.22, 53.34]),
  'board-esp32-s2-devkitm-1': board('espressif/esp32-s2-devkitm-1', [25.53, 59.29], ['3V3', 1.33, 6.22], ['18', 24.19, 57.02]),
  'board-esp32-s3-devkitc-1': board('espressif/esp32-s3-devkitc-1', [25.527, 70.057], ['3V3.1', 1.343, 7.667], ['GND.4', 24.19, 61.007]),
  'board-esp32-c3-devkitm-1': board('espressif/esp32-c3-devkitm-1', [25.4, 42.91], ['GND.1', 1, 5.16], ['19', 24.2, 38.18]),
  'board-esp32-c5-devkitc-1': board('espressif/esp32-c5-devkitc-1', [26.214, 57.74], ['3V3', 1.45, 8.76], ['13', 24.6, 41.78]),
  'board-esp32-c6-devkitc-1': board('espressif/esp32-c6-devkitc-1', [26.214, 57.74], ['3V3', 1.45, 8.76], ['12', 24.6, 41.78]),
  'board-esp32-h2-devkitm-1': board('espressif/esp32-h2-devkitm-1', [26.214, 55.446], ['TX', 24.6, 9.57], ['GND.2', 1.35, 42.59]),
  'board-esp32-p4-function-ev': board('espressif/esp32-p4-function-ev-board', [167.366, 155.646], ['5V.1', 48.0555, 2.3065], ['GND.8', 96.3155, 4.8465]),
  'board-esp32-cam': board('ai-thinker/esp32-cam', [27.2, 40.42], ['5V.1', 1.9, 4.95], ['4', 1.9, 22.73]),
  'board-esp32-2432s028r': board('generic/esp32-2432s028r', [86, 50], ['GND.1', 1.368, 14.8], ['3.3V', 1.368, 34.78]),
  'board-aitewinrobot-esp32c3-supermini': board('generic/esp32-c3-supermini', [18, 24.576], ['5', 1.462, 3.238], ['0', 16.702, 21.018]),
  'board-deneyap-kart-v2': board('deneyap/deneyap-kart-1a-v2', [25.4, 63.5], ['EN', 1.27, 5.08], ['GND.3', 24.13, 43.18]),
  'board-wemos-lolin32-lite': board('wemos/lolin32-lite', [25.6, 50], ['VP', 1.4, 7.38], ['GPIO13', 24.26, 37.86]),
  'board-wemos-s2-mini': board('wemos/s2-mini', [26.41, 34.32], ['39', 24.17, 7.9], ['3V3', 1.27, 25.68]),
  'board-xiao-esp32-s3': board('seeed/xiao-esp32s3', [18.1, 23.4], ['D0', 1.4335, 4.9305], ['D7', 16.51, 20.1705]),
  'board-xiao-esp32-c3': board('seeed/xiao-esp32c3', [18.1, 23.4], ['D0', 1.4335, 4.9305], ['D7', 16.51, 20.1705]),
  'board-xiao-esp32-c6': board('seeed/xiao-esp32c6', [18.1, 23.4], ['D0', 1.4335, 4.9305], ['D7', 16.51, 20.1705]),
  'wokwi-pi-pico': board('raspberry-pi/pico', [20.9, 52.75], ['GP0', 1.6, 3.4], ['GP16', 19.3, 51.65]),
  'board-pi-pico': board('raspberry-pi/pico', [20.9, 52.75], ['GP0', 1.6, 3.4], ['GP16', 19.3, 51.65]),
  'board-pi-pico-w': board('raspberry-pi/pico-w', [20.9, 52.75], ['GP0', 1.6, 3.4], ['GP16', 19.3, 51.65]),
  'board-pi-pico-2': board('raspberry-pi/pico-2', [20.9, 52.75], ['GP0', 1.6, 3.4], ['GP16', 19.3, 51.65]),
  'board-pi-pico-2w': board('raspberry-pi/pico-2-w', [20.9, 52.75], ['GP0', 1.6, 3.4], ['GP16', 19.3, 51.65]),
  'board-st-nucleo-c031c6': board('stmicroelectronics/nucleo-c031c6', [70, 83.64], ['PD0', 2.8, 32.8], ['PB7', 64.46, 78.52]),
  'board-st-nucleo-l031k6': board('stmicroelectronics/nucleo-l031k6', [18.76, 52.269], ['D1', 1.6, 9.84], ['D13', 17, 45.4]),
  'board-st-nucleo-l432kc': board('stmicroelectronics/nucleo-l432kc', [18.76, 52.269], ['D1', 1.6, 9.84], ['D13', 17, 45.4]),
  'board-stm32-bluepill': board('generic/blue-pill-f103c8', [22.855, 54.193], ['B12', 3.5, 2.9], ['VBAT', 19.25, 51.16]),
  'stm32-bluepill': board('generic/blue-pill-f103c8', [22.855, 54.193], ['B12', 3.5, 2.9], ['VBAT', 19.25, 51.16]),
  'board-stm32-blackpill': board('weact/black-pill-f411ce', [20.695, 53.125], ['VB', 2.65, 3.15], ['B12', 17.85, 51.16]),
  'board-esp-01': { item: 'ai-thinker/esp-01s' },

  'wokwi-breadboard': { item: 'generic/breadboard-830' },
  'wokwi-breadboard-half': { item: 'generic/breadboard-400' },
  'wokwi-breadboard-mini': { item: 'generic/breadboard-170' },
  'wokwi-resistor': (a) => part('generic/resistor', [59, 11.3], ['1', 0, 5.65], ['2', 58.8, 5.65], { props: { ohms: amount(a.value) ?? 1000 } }),
  'wokwi-potentiometer': part('generic/potentiometer', [75.6, 75.6], ['GND', 29, 68.5], ['VCC', 49, 68.5]),
  'wokwi-slide-potentiometer': (a) => {
    const travel = count(a.travelLength, 30);
    return part('bourns/pta4543', [px(travel + 25), px(29)], ['VCC', 1, 43], ['GND', px(travel + 25) - 1, 43]);
  },
  'wokwi-pushbutton': (a) => part('generic/push-button-6mm', [67, 45], ['1.l', 0, 13], ['1.r', 67, 13], still(a)),
  'wokwi-pushbutton-6mm': (a) => part('generic/push-button-6mm', [28, 22.7], ['1.l', 0, 2.2], ['1.r', 28, 2.2], still(a)),
  'wokwi-slide-switch': part('generic/slide-switch', [32, 35], ['1', 6.5, 34], ['3', 25.5, 34]),
  'wokwi-dip-switch-8': part('generic/dip-switch-8', [82.87, 55.355], ['1b', 8.1, 3], ['8b', 75.3, 3]),
  'wokwi-membrane-keypad': (a) => (word(a.columns, '4') === '3' ? part('adafruit/419-keypad-3x4', [px(56), 338], ['R1', 76.5, 338], ['C3', 134, 338]) : part('generic/keypad-4x4', [265, 338], ['R1', 100, 338], ['C4', 167.5, 338])),
  'wokwi-ky-040': part('generic/rotary-encoder-ky-040', [116.5, 70.4], ['CLK', 116, 7.9], ['GND', 116, 45.5]),
  'wokwi-analog-joystick': part('generic/joystick-ky-023', [102.8, 120], ['VCC', 33, 115.8], ['GND', 71.4, 115.8]),

  'wokwi-led': (a) => part('generic/led-5mm', [40, 50], ['A', flips(a) ? 15 : 25, 42], ['C', flips(a) ? 25 : 15, 42], { props: { color: nearest(word(a.color, 'red'), ['red', 'orange', 'yellow', 'green', 'blue', 'white']) ?? 'red' } }),
  'wokwi-rgb-led': (a) => {
    const size: Partial<Ours> = { size: [42.129, 72.582], marks: [['R', 8.5, 44], ['B', 35.7, 44]] };
    if (word(a.common) === 'cathode') return { item: 'generic/led-rgb-5mm', ...size };
    const led = (color: string, x: number) => ({ item: 'generic/led-5mm', at: [x, 0] as Point, props: { color } });
    return {
      item: 'generic/led-5mm',
      props: { color: 'red' },
      with: [led('green', 10.16), led('blue', 20.32)],
      legs: { R: [0, 'K'], G: [1, 'K'], B: [2, 'K'], COM: [0, 'A'] },
      joined: [[[0, 'A'], [1, 'A']], [[1, 'A'], [2, 'A']]],
      note: { tr: 'Artı ucu ortak olan RGB LED burada yok. Yerine artı uçları birleşik üç LED kondu: kırmızı, yeşil ve mavi.', en: 'There is no RGB LED with a common plus here. Three LEDs with their plus legs joined stand for it: red, green and blue.' },
    };
  },
  'wokwi-led-bar-graph': (a) => part('kingbright/led-bar-10', [px(10.1), px(25.5)], ['A1', 0, px(1.27)], ['A10', 0, px(24.13)], word(a.color, 'red') === 'red' ? {} : { note: { tr: 'LED çubuğu burada kırmızı yanar.', en: 'The LED bar lights up red here.' } }),
  'wokwi-7segment': digits,
  'wokwi-tm1637-7segment': (a) => ({ item: 'generic/tm1637-4-digit', ...(word(a.type) === 'dp' && { note: { tr: 'TM1637 göstergede burada iki nokta üst üste var, ondalık noktalar yok.', en: 'The TM1637 display here has a colon and no decimal points.' } }) }),
  'wokwi-neopixel': chain('sparkfun/ws2812b-breakout', 1, [0, 0], ONE, { size: [px(5.6631), px(5)], marks: [['DIN', 21, 3.5], ['DOUT', 1, 14]] }),
  'wokwi-led-ring': ring,
  'wokwi-led-strip': strip,
  'wokwi-led-matrix': matrix,
  'wokwi-neopixel-matrix': matrix,
  'wokwi-max7219-matrix': dots,
  'wokwi-lcd1602': (a) => lcd(2, 'generic/lcd1602-i2c', a, [303, 137]),
  'wokwi-lcd2004': (a) => (word(a.pins) === 'i2c' ? lcd(4, 'generic/lcd2004-i2c', a, [px(94.05), px(47.5)]) : undefined),
  'wokwi-ssd1306': part('generic/ssd1306-128x64-i2c', [150, 116], ['DATA', 36.5, 12.5], ['CLK', 45.5, 12.5]),
  'board-ssd1306': board('generic/ssd1306-128x64-i2c', [27.7, 22.6], ['GND', 10.1, 1.71], ['SDA', 17.7, 1.71]),
  'board-grove-oled-sh1107': board('seeed/grove-oled-112', [44.94, 44.31], ['GND.1', 44.9, 20.38], ['SCL.1', 44.9, 28]),
  'wokwi-nokia-5110-screen': { item: 'generic/nokia-5110-84x48' },
  'board-nokia-5110': board('generic/nokia-5110-84x48', [45.192, 45.101], ['RST', 13.7, 42.15], ['GND', 31.48, 42.15]),
  'wokwi-ili9341': part('generic/ili9341-touch-28', [px(46.5), px(77.6)], ['VCC', 48.3, 287.2], ['MISO', 125.1, 287.2]),
  'board-ili9341-cap-touch': { ...board('generic/ili9341-touch-28', [46.5, 77.6], ['VCC', 10.26, 76], ['MISO', 30.58, 76]), without: { SCL: TOUCH, SDA: TOUCH, INT: TOUCH } },
  'board-st7789': board('waveshare/lcd-154-module', [32, 44], ['RST', 16.96, 1.25], ['CS', 22.04, 1.25]),
  'board-epaper-2in9': board('waveshare/epaper-29-module', [89.5, 38], ['DC', 4, 15.08], ['VCC', 4, 25.26]),

  'wokwi-buzzer': part('generic/buzzer-passive', [64, 75.6], ['1', 27, 84], ['2', 37, 84]),
  'wokwi-servo': part('towerpro/sg90', [170, 120], ['GND', 0, 50], ['PWM', 0, 69]),
  'wokwi-stepper-motor': stepper,
  'wokwi-biaxial-stepper': {
    item: 'stepperonline/11hs12-0674s',
    with: [{ item: 'stepperonline/11hs12-0674s', at: [33.02, 0] }],
    legs: Object.fromEntries([0, 1].flatMap((n) => ['A-', 'A+', 'B+', 'B-'].map((p) => [`${p[0]}${n + 1}${p[1]}`, [n, p]]))) as Record<string, Leg>,
    note: { tr: 'Çift milli adım motoru burada yok. İçindeki iki motor yan yana duran iki adım motoru oldu.', en: 'There is no step motor with two shafts here. The two motors inside of it became two step motors side by side.' },
  },
  'wokwi-a4988': { item: 'pololu/a4988-carrier' },
  'wokwi-relay-module': (a) =>
    word(a.transistor) === 'pnp'
      ? { item: 'generic/relay-module-5v-2', legs: { VCC: [0, 'VCC'], GND: [0, 'GND1'], IN: [0, 'IN1'], COM: [0, 'COM1'], NO: [0, 'NO1'], NC: [0, 'NC1'] }, note: { tr: '0 ile çeken röle modülü burada iki rölelidir. Yalnız birincisi bağlı.', en: 'The relay module here that switches with 0 has two relays. Only the first one is connected.' } }
      : { item: 'generic/relay-module-5v-1' },
  'wokwi-ks2e-m-dc5': {
    ...part('omron/g5v-1', [px(21), px(10)], ['COIL1', 74, 32.7], ['P1', 45, 32.7]),
    with: [{ item: 'omron/g5v-1', at: [0, 12.7] }],
    legs: { COIL1: [0, 'COIL1'], COIL2: [0, 'COIL2'], P1: [0, 'COM'], NC1: [0, 'NC'], NO1: [0, 'NO'], P2: [1, 'COM'], NC2: [1, 'NC'], NO2: [1, 'NO'] },
    joined: [[[0, 'COIL1'], [1, 'COIL1']], [[0, 'COIL2'], [1, 'COIL2']]],
    note: { tr: 'İki kutuplu röle burada bobinleri birleşik iki röledir.', en: 'The relay with two poles is made of two relays with joined coils here.' },
  },

  'wokwi-hc-sr04': part('generic/hc-sr04', [170, 94.5], ['VCC', 71.3, 94.5], ['GND', 101.3, 94.5]),
  'wokwi-dht22': part('aosong/dht22', [57, 117], ['VCC', 15, 114.9], ['GND', 43.8, 114.9]),
  'wokwi-ds18b20': { item: 'analog-devices/ds18b20' },
  'board-ds18b20': board('analog-devices/ds18b20', [8.564, 13.388], ['GND', 1.46, 13], ['VCC', 6.54, 13]),
  'board-lm35': board('texas-instruments/lm35dz', [8.564, 13.388], ['VCC', 1.46, 13], ['GND', 6.54, 13]),
  'wokwi-ntc-temperature-sensor': {
    item: 'adafruit/372-thermistor',
    with: [{ item: 'generic/resistor', at: [12.7, 38.1], props: { ohms: 10_000 } }],
    legs: { OUT: [0, '1'], GND: [0, '2'], VCC: [1, '2'] },
    joined: [[[0, '1'], [1, '1']]],
    note: { tr: 'Sıcaklık modülü burada içindeki iki parçadır: 10 kΩ termistör ve 10 kΩ direnç.', en: 'The temperature module is the two parts inside of it here: a 10 kΩ thermistor and a 10 kΩ resistor.' },
  },
  'wokwi-photoresistor-sensor': { ...part('joy-it/ky-018', [px(45.95), px(16.267)], ['AO', 172, 45.5], ['VCC', 172, 16]), without: { DO: LIGHT } },
  'wokwi-gas-sensor': part('generic/mq-2-module', [px(36.232), px(16.617)], ['AOUT', 137, 16.5], ['VCC', 137, 46.2]),
  'wokwi-flame-sensor': part('generic/flame-sensor-module', [px(52.904), px(16.267)], ['VCC', 199, 14.6], ['AOUT', 199, 43.7]),
  'wokwi-big-sound-sensor': part('generic/sound-sensor-ky-037', [px(37.056), px(13.346)], ['AOUT', 0, 11], ['DOUT', 0, 40.5]),
  'wokwi-small-sound-sensor': part('generic/sound-sensor-ky-037', [px(35.211), px(13.346)], ['AOUT', 0, 11], ['DOUT', 0, 40.5]),
  'wokwi-tilt-switch': part('seeed/grove-tilt-switch', [px(23.4), px(14.7)], ['GND', 88, 18], ['OUT', 88, 37.5]),
  'wokwi-pir-motion-sensor': part('generic/hc-sr501', [91, 92.4], ['VCC', 36.2, 92], ['GND', 55.6, 92]),
  'wokwi-ir-receiver': part('vishay/tsop38238', [px(16.178), px(23.482)], ['GND', 20.977, 87.75], ['DAT', 40.18, 87.75]),
  'wokwi-ds1307': part('generic/tiny-rtc-ds1307', [px(25.8), px(22.212)], ['GND', 9.5, 15], ['SQW', 9.5, 54]),
  'wokwi-mpu6050': part('generic/gy-521', [81.6, 61.2], ['INT', 7.3, 5.8], ['VCC', 74.4, 5.8]),
  'wokwi-hx711': (a) => ({
    ...part('generic/hx711-module', [580, word(a.type, '50kg') === '5kg' ? 269 : 430], ['GND', 7, 26.5], ['VCC', 7, 55]),
    with: [{ item: 'generic/load-cell-5kg', at: [30.48, 20.32] }],
    joined: ['E+', 'E-', 'A-', 'A+'].map((p): [Leg, Leg] => [[0, p], [1, p]]),
    note: LONGEST,
  }),
  'board-mfrc522': board('generic/rfid-rc522', [59.496, 39.964], ['SDA', 1.63, 10.86], ['3.3V', 1.63, 28.64]),
  'wokwi-microsd-card': { ...part('generic/microsd-module', [px(21.6), px(20.4)], ['CS', 76.734, 66.906], ['GND', 76.734, 28.4634]), without: { CD: { tr: 'Buradaki kart yuvasının CD pini yok: kart hep takılıdır.', en: 'The card slot here has no CD pin: the card is always in.' } } },

  'wokwi-74hc595': { item: 'texas-instruments/sn74hc595n' },
  'wokwi-74hc165': { item: 'texas-instruments/sn74hc165n' },
  'wokwi-nlsf595': { item: 'texas-instruments/tpic6b595n', note: { tr: 'NLSF595 burada yok. Yerine aynı işi yapan TPIC6B595N kondu, o da LED\'leri eksiye bağlar.', en: 'There is no NLSF595 here. The TPIC6B595N does the same job and stands for it; it connects the LEDs to ground too.' } },
  'board-cd74hc4067': { item: 'texas-instruments/cd4067be' },
  'wokwi-gate-and-2': four('texas-instruments/sn74hc08n'),
  'wokwi-gate-or-2': four('texas-instruments/sn74hc32n'),
  'wokwi-gate-xor-2': four('texas-instruments/sn74hc86n'),
  'wokwi-gate-nand-2': four('texas-instruments/sn74hc00n'),
  'wokwi-gate-nor-2': four('texas-instruments/sn74hc02n'),
  'wokwi-gate-xnor-2': four('texas-instruments/cd74hc7266e'),
  'wokwi-gate-not': gates('texas-instruments/sn74hc04n', [1, 2, 3, 4, 5, 6].map((n) => ({ IN: `${n}A`, OUT: `${n}Y` })), { VCC: 'rail', GND: 'ground' }),
  'wokwi-gate-buffer': gates('texas-instruments/cd4050be', [...'ABCDEF'].map((p, i) => ({ IN: p, OUT: 'GHIJKL'[i]! })), { VCC: 'rail', VSS: 'ground' }),
  // One word chooses for all four halves of this chip, so each multiplexer gets its own.
  'wokwi-mux-2': gates('texas-instruments/sn74hc157n', [{ A: '1A', B: '1B', SEL: 'A/B', OUT: '1Y' }], { VCC: 'rail', GND: 'ground', G: 'ground' }),
  'wokwi-flip-flop-d': flop(),
  'wokwi-flip-flop-dr': flop(),
  'wokwi-flip-flop-dsr': flop(),
  'wokwi-clock-generator': (a) => ({
    item: 'uni-t/utg932e',
    props: { shape: 'square', hertz: Math.max(0.001, Math.min(1e6, amount(a.frequency) ?? 10_000)), volts: 5, middle: 2.5 },
    legs: { CLK: [0, 'CH1'] },
    power: { GND1: 'ground' },
    note: { tr: 'Saat üretecinin yerini sinyal üreteci aldı: 0 ile 5 V arasında kare dalga verir. 3,3 V ile çalışan kartlarda gerilimini düşür.', en: 'A function generator stands for the clock generator: it gives a square wave between 0 and 5 V. Lower its voltage for boards that run on 3.3 V.' },
  }),
};

/** Our names of their pins, where a look at the names alone does not find them. */
const NAMES: Record<string, Record<string, string>> = {
  'arduino/uno-r3': { 'A4.2': 'SDA', 'A5.2': 'SCL' },
  'arduino/nano-rp2040-connect': { RX: 'D0', TX: 'D1', 'GND.1': 'GND2', 'GND.2': 'GND1' },
  'arduino/mega-2560-rev3': { '5V.1': '5V2', '5V.2': '5V3' },
  'arduino/nano': { RESET: 'RESET1' },
  'digistump/digispark': { ...Object.fromEntries([0, 1, 2, 3, 4, 5].map((n) => [`PB${n}`, `P${n}`])), VCC: '5V' },
  'ai-thinker/esp32-cam': { RX: 'U0R', TX: 'U0T' },
  'ai-thinker/esp-01s': { TX: 'TXD', RX: 'RXD', CH_PD: 'EN' },
  'wemos/s2-mini': { '7(SCK)': 'GPIO7', '9(MISO)': 'GPIO9', '11(MOSI)': 'GPIO11', '35(SCL)': 'GPIO35', '33(SDA)': 'GPIO33' },
  'generic/led-5mm': { C: 'K' },
  'generic/led-rgb-5mm': { COM: 'K' },
  'generic/push-button-6mm': { '1.l': '1', '1.r': '2', '2.l': '3', '2.r': '4' },
  'generic/potentiometer': { GND: '1', SIG: '2', VCC: '3' },
  'bourns/pta4543': { GND: '3', SIG: '2', VCC: '1' },
  'generic/dip-switch-8': Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => [[`${n}a`, `${n}B`], [`${n}b`, `${n}A`]])),
  'generic/buzzer-active': { '1': '-', '2': '+' },
  'generic/buzzer-passive': { '1': '-', '2': '+' },
  'towerpro/sg90': { PWM: 'Signal', 'V+': 'VCC' },
  'aosong/dht22': { VCC: 'VDD', SDA: 'DATA' },
  'analog-devices/ds18b20': { VCC: 'VDD' },
  'texas-instruments/lm35dz': { VCC: '+VS', OUT: 'VOUT' },
  'generic/joystick-ky-023': { VCC: '5V', VERT: 'VRy', HORZ: 'VRx', SEL: 'SW' },
  'generic/ssd1306-128x64-i2c': { DATA: 'SDA', CLK: 'SCL', VIN: 'VCC' },
  'generic/ili9341-touch-28': { RST: 'RESET', 'D/C': 'DC' },
  'generic/microsd-module': { DI: 'MOSI', DO: 'MISO' },
  'generic/relay-module-5v-1': { VCC: 'DC+', GND: 'DC-' },
  'generic/mq-2-module': { AOUT: 'AO', DOUT: 'DO' },
  'generic/flame-sensor-module': { AOUT: 'AO', DOUT: 'DO' },
  'generic/sound-sensor-ky-037': { AOUT: 'AO', DOUT: 'DO' },
  'joy-it/ky-018': { AO: 'S', VCC: '+', GND: '-' },
  'seeed/grove-tilt-switch': { OUT: 'SIG' },
  'vishay/tsop38238': { VCC: 'VS', DAT: 'OUT' },
  'generic/tiny-rtc-ds1307': { SQW: 'SQ', '5V': 'VCC' },
  'waveshare/lcd-154-module': { SCL: 'CLK', SDA: 'DIN' },
  'adafruit/neopixel-jewel-7': { DIN: 'IN', DOUT: 'OUT', VCC: 'PWR' },
  'adafruit/neopixel-ring-12': { DIN: 'IN', DOUT: 'OUT', VCC: 'PWR' },
  'adafruit/neopixel-ring-16': { DIN: 'IN', DOUT: 'OUT', VCC: 'V+', GND: 'G' },
  'adafruit/neopixel-ring-24': { DIN: 'IN', DOUT: 'OUT', VCC: 'PWR' },
  'adafruit/neopixel-matrix-8x8': { VDD: '5V', VCC: '5V', VSS: 'GND' },
  'pololu/a4988-carrier': { ENABLE: 'EN', RESET: 'RST', SLEEP: 'SLP' },
  'kingbright/led-bar-10': Object.fromEntries(Array.from({ length: 10 }, (_, i) => [[`A${i + 1}`, `${i + 1}`], [`C${i + 1}`, `${20 - i}`]]).flat()),
  'texas-instruments/sn74hc595n': { ...Object.fromEntries([...letters].map((l, i) => [`Q${i}`, `Q${l}`])), Q7S: "QH'", MR: 'SRCLR', SHCP: 'SRCLK', STCP: 'RCLK', DS: 'SER' },
  'texas-instruments/sn74hc165n': { ...Object.fromEntries([...letters].map((l, i) => [`D${i}`, l])), Q7: 'QH', Q7_N: '/QH', DS: 'SER', PL: 'SH/LD', CP: 'CLK', CE: 'CLK INH' },
  'texas-instruments/tpic6b595n': { ...Object.fromEntries([...letters].map((l, i) => [`Q${l}`, `DRAIN${i}`])), SI: 'SER IN', SCK: 'SRCK', OE: 'G', SQH: 'SER OUT', SCLR: 'SRCLR', GND: 'GND1' },
  'texas-instruments/cd4067be': { ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`I${i}`, `CH${i}`])), COM: 'COMMON', S0: 'A', S1: 'B', S2: 'C', S3: 'D', EN: 'INHIBIT', VCC: 'VDD', GND: 'VSS' },
};

export const namesOfPins = (item: string): Record<string, string> => (Object.hasOwn(NAMES, item) ? NAMES[item]! : {});

/** What stands here for a part of theirs with these attributes. */
export function oursFor(type: string, attrs: Attrs = {}): Ours | undefined {
  const kind = Object.hasOwn(KNOWN, type) ? KNOWN[type] : undefined;
  return typeof kind === 'function' ? kind(attrs) : kind;
}

const other = (tr: string, en: string): Text => ({ tr, en });
/** What to do about a part that we do not have. */
const INSTEAD: Record<string, Text> = {
  'wokwi-lcd2004': other('20x4 ekranı I2C kartıyla kullan (4 kablo). Programda LiquidCrystal yerine LiquidCrystal_I2C gerekir.', 'Use the 20x4 display with its I2C board (4 wires). The program needs LiquidCrystal_I2C instead of LiquidCrystal.'),
  'board-bmp180': other('Yerine BMP280 koy, programda Adafruit_BMP280 kütüphanesini kullan.', 'Take a BMP280 and the library Adafruit_BMP280 in the program.'),
  'wokwi-heart-beat-sensor': other('Yerine MAX30102 nabız sensörü koy.', 'Take the heartbeat sensor MAX30102.'),
  'wokwi-led-ring': other('Yerine 12, 16 ya da 24 ışıklı halka koy ve programdaki sayıyı değiştir.', 'Take a ring with 12, 16 or 24 lights and change the number in the program.'),
  'wokwi-led-strip': other('8 ışıklı çubukları uç uca bağla ve programdaki sayıyı değiştir.', 'Connect sticks with 8 lights one behind the other and change the number in the program.'),
  'wokwi-led-matrix': other('8x8 ışıklı matris koy ve programdaki satır ile sütun sayısını değiştir.', 'Take the matrix with 8x8 lights and change the rows and columns in the program.'),
  'wokwi-neopixel-matrix': other('8x8 ışıklı matris koy ve programdaki satır ile sütun sayısını değiştir.', 'Take the matrix with 8x8 lights and change the rows and columns in the program.'),
  'wokwi-max7219-matrix': other('En çok 16 matris uç uca bağlanır.', 'At most 16 matrices are connected one behind the other.'),
  'wokwi-tv': other('Televizyon yok. Yerine bir OLED ya da TFT ekran kullan.', 'There is no television. Use an OLED or TFT display.'),
  'board-esp32-c61-devkitc-1': other('Yerine ESP32-C6-DevKitC-1 koy.', 'Take the ESP32-C6-DevKitC-1.'),
  'board-esp32-c3-rust-1': other('Yerine ESP32-C3-DevKitM-1 koy.', 'Take the ESP32-C3-DevKitM-1.'),
  'board-franzininho-wifi': other('Yerine ESP32-S2-DevKitM-1 koy, çipi aynıdır.', 'Take the ESP32-S2-DevKitM-1, it has the same chip.'),
  'board-esp32-p4-preview': other('Yerine ESP32-P4-Function-EV-Board koy.', 'Take the ESP32-P4-Function-EV-Board.'),
  'board-esp32-s31-function-coreboard-1': other('Yerine ESP32-S3-DevKitC-1 koy.', 'Take the ESP32-S3-DevKitC-1.'),
  'board-esp-mosaico': other('Yerine ESP32-S3-DevKitC-1 ve ayrı bir ekran koy.', 'Take the ESP32-S3-DevKitC-1 and a display of its own.'),
  'board-aitewinrobot-esp32h2-supermini': other('Yerine ESP32-H2-DevKitM-1 koy.', 'Take the ESP32-H2-DevKitM-1.'),
  'board-esp32-s3-box': other('Yerine ESP32-S3-DevKitC-1 ve ayrı bir ekran koy.', 'Take the ESP32-S3-DevKitC-1 and a display of its own.'),
  'board-esp32-s3-box-3': other('Yerine ESP32-S3-DevKitC-1 ve ayrı bir ekran koy.', 'Take the ESP32-S3-DevKitC-1 and a display of its own.'),
  'board-m5stack-core-s3': other('Yerine ESP32-S3-DevKitC-1 ve ILI9341 ekran koy.', 'Take the ESP32-S3-DevKitC-1 and an ILI9341 display.'),
  'board-mch2022-badge': other('Yerine ESP32 DevKit ve ILI9341 ekran koy.', 'Take an ESP32 DevKit and an ILI9341 display.'),
};
const CHIP = other('Projenin kendi çipi. Onun .chip.json ve .chip.c dosyaları da gerekir: projenin tamamını klasör ya da .zip olarak aç. Başka dillerde yazılmış çipler burada çalışmaz.', 'A chip of the project itself. It needs its files .chip.json and .chip.c too: open the whole project as a folder or a .zip. Chips written in other languages do not run here.');

export const wokwiInstead = (type: string): Text | undefined => (Object.hasOwn(INSTEAD, type) ? INSTEAD[type] : type.startsWith('chip-') ? CHIP : undefined);

/** Drawing helpers of theirs that are no parts: a knot in a wire, a caption, flags for the supply, and what the simulator itself does here. */
export const HELPERS: Record<string, Text | undefined> = {
  'wokwi-junction': undefined,
  'wokwi-text': undefined,
  'wokwi-gnd': undefined,
  'wokwi-vcc': undefined,
  'wokwi-wifi-ap': other('Kablosuz ağ burada parça değildir: kart programda yazılı ağa kendiliğinden bağlanır.', 'The wireless network is no part here: a board joins the network that its program names by itself.'),
  'wokwi-ir-remote': other('Kumanda burada kızılötesi alıcının içindedir: alıcıya tıkla, düğmeleri sağda çıkar.', 'The remote control belongs to the infrared receiver here: click the receiver and its buttons appear on the right.'),
  'wokwi-logic-analyzer': other('Mantık analizörü burada ölçü penceresidir: pinleri orada seç, kaydı VCD dosyası olarak indir.', 'The logic analyser is the window for measuring here: choose the pins there and save the recording as a VCD file.'),
};

const DEGREES = 180 / Math.PI;
/** How a board lies that feels these accelerations, in g. */
export const leanOf = ([x, y, z]: readonly number[]) => {
  // Nothing is added to turn -0 into 0.
  const angle = (up: number, along: number): number => Math.round(Math.atan2(up, along) * DEGREES * 10) / 10 + 0;
  return { roll: angle(y!, z!), pitch: angle(-x!, Math.hypot(y!, z!)) };
};
/** The accelerations that the attributes of a motion sensor give, in g. */
export const feltBy = (a: Attrs): [number, number, number] => [asNumber(a.accelX) ?? 0, asNumber(a.accelY) ?? 0, asNumber(a.accelZ) ?? 1];

/** Ohms of the thermistor 372 at 0, 25, 50 and 100 °C, the steps that a hand can turn it to. */
export const WARM = [[0, 31_770], [25, 10_000], [50, 3592], [100, 674.4]] as const;
/** How far the thermistor is turned at a temperature. Theirs follows a B value, 3950 unless an attribute says otherwise. */
export function warmth(celsius: number, beta = 3950): number {
  const ohms = 10_000 * Math.exp(beta * (1 / (Math.max(-200, celsius) + 273.15) - 1 / 298.15));
  const i = ohms > WARM[1][1] ? 0 : ohms > WARM[2][1] ? 1 : 2;
  const [a, b] = [WARM[i]![1], WARM[i + 1]![1]];
  return Math.round(Math.max(0, Math.min(1, (i + Math.log(ohms / a) / Math.log(b / a)) / 3)) * 10_000) / 10_000;
}

/** An attribute as a number. */
const asNumber = (v: unknown): number | undefined => (word(v) && Number.isFinite(Number(word(v))) ? Number(word(v)) : undefined);
/** The B value of a thermistor, if the attributes give one. */
export const betaOf = (a: Attrs): number | undefined => asNumber(a.beta);

/** What an attribute says about the world around a part when the power comes on. */
export function startOf(type: string, a: Attrs): Hands | undefined {
  const n = asNumber;
  const sense = (id: string, v: number | undefined): Hands | undefined => (v === undefined ? undefined : { sense: { [id]: v } });
  if (type === 'wokwi-potentiometer' || type === 'wokwi-slide-potentiometer') return { turned: Math.max(0, Math.min(1, (n(a.value) ?? 0) / 1023)) };
  if (type === 'wokwi-slide-switch') return word(a.value) === '1' ? { closed: [1] } : undefined;
  if (type === 'wokwi-photoresistor-sensor') return sense('lux', n(a.lux) ?? 500);
  if (type === 'wokwi-hc-sr04') return sense('centimetres', n(a.distance) ?? 400);
  if (type === 'wokwi-gas-sensor') return sense('gas', n(a.ppm) ?? 400);
  if (type === 'wokwi-dht22') return { sense: { celsius: n(a.temperature) ?? 24, humidity: n(a.humidity) ?? 40 } };
  if (/ds18b20$/.test(type)) return sense('celsius', n(a.temperature) ?? 22);
  if (type === 'wokwi-ntc-temperature-sensor') return { turned: warmth(n(a.temperature) ?? 24, betaOf(a)) };
  if (type === 'wokwi-mpu6050') {
    const felt = feltBy(a);
    return { sense: { celsius: n(a.temperature) ?? 24, ...(felt.some((g, i) => g !== [0, 0, 1][i]) && leanOf(felt)), ...(n(a.rotationZ) && { spin: n(a.rotationZ)! }) } };
  }
  return undefined;
}

const RGB: Record<string, [number, number, number]> = {
  red: [229, 40, 40], black: [20, 20, 20], yellow: [242, 210, 40], green: [40, 170, 70], blue: [50, 110, 240], orange: [245, 140, 30], purple: [145, 70, 220], white: [245, 245, 245],
  gold: [255, 215, 0], limegreen: [50, 205, 50], lime: [0, 255, 0], cyan: [0, 200, 255], violet: [200, 90, 230], magenta: [220, 40, 220], gray: [150, 150, 150], grey: [150, 150, 150], brown: [143, 72, 20], pink: [255, 150, 190],
};

/** What we use for a colour we do not have. Brown is not red, because red is for the supply. */
const LIKE: Record<string, string> = { gold: 'yellow', limegreen: 'green', lime: 'green', cyan: 'blue', violet: 'purple', magenta: 'purple', pink: 'purple', brown: 'orange', gray: 'white', grey: 'white' };

export function nearest(color: string, choices: readonly string[]): string | undefined {
  const name = color.trim().toLowerCase();
  if (choices.includes(name)) return name;
  const hex = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/.exec(name)?.[1];
  const full = hex?.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const rgb = full ? [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)) : Object.hasOwn(RGB, name) ? RGB[name] : undefined;
  if (!rgb) return undefined;
  const closest = (names: readonly string[]) => {
    const far = (c: string) => RGB[c]!.reduce((sum, v, i) => sum + (v - rgb[i]!) ** 2, 0);
    return [...names].sort((a, b) => far(a) - far(b))[0]!;
  };
  const known = closest(Object.keys(RGB));
  const ours = LIKE[known] ?? known;
  return choices.includes(ours) ? ours : closest(choices);
}

/** "4.7k", "10k" and "220" as a number. */
export function amount(v: unknown): number | undefined {
  const m = /^\s*([\d.]+)\s*([kKmM]?)/.exec(String(v ?? ''));
  const n = m ? Number(m[1]) * { '': 1, k: 1e3, m: 1e6 }[m[2]!.toLowerCase() as '' | 'k' | 'm'] : NaN;
  return n > 0 && Number.isFinite(n) ? n : undefined;
}
