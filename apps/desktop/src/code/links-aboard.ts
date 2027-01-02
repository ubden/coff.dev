import { chipsAboard, fold, itemScreens, jobOf as legsFor, tabOf, type Item, type OnBoard, type Text, type Works } from '@coff/catalog';
import { counts } from '@coff/project';
import { ACTS, LIST } from '../texts-links-code.ts';
import { HELLO, inked, lettersFor, painted } from './links-chips.ts';
import { jobOf, type Desk, type Does, type Hang, type Spot } from './links-desk.ts';
import { constantFor } from './links-read.ts';
import { playground, xiao } from './links-playground.ts';
import { SLOTS } from './links-slots.ts';
import { hex, wire, type Act, type Kit, type Maker, type Names, type Part } from './links-kit.ts';
import { mask } from './weave.ts';

/** The display, the sensors, the clock and the sounds on the board itself: how a program makes them ready, and what it can do with them. */

const ROLE: Record<string, Does> = { SDA: 'sda', SCL: 'scl', SCK: 'sck', MOSI: 'mosi', MISO: 'miso', CS: 'select' };
/** What people call these chips, in both languages. */
const WORDS: [RegExp, string][] = [
  [/^(?:board-matrix|light-grid)$/, 'ekran display matris matrix led isik light'],
  [/^(?:ssd|sh1|st7|ili|gc)/, 'ekran display screen lcd oled tft'],
  [/^(?:mpu|bmi|lsm|qmi)/, 'hareket ivme egim sensor motion tilt imu gyro accelerometer'],
  [/^(?:pcf8563|ds)/, 'saat zaman clock time rtc'],
  [/speaker$/, 'ses hoparlor buzzer sound speaker'],
  [/^pin-sensor$/, 'isik sicaklik isi sensor light heat temperature'],
  [/^sd-card$/, 'kart hafiza dosya card memory file sd microsd'],
  [/(?:microphone|-mic)$/, 'ses mikrofon sound microphone mic'],
  [/^xpt2046$/, 'dokunma parmak touch finger'],
  [/-bridges$/, 'motor surucu tekerlek motor driver wheel'],
  [/^relays$/, 'role relay'],
];

/** A chip on the board as a part with wires that nobody can pull out. */
function partOf(desk: Desk, chip: OnBoard, name: Text, legs: [leg: string, pin: string][]): Part[] {
  const speaker = /speaker$/.test(chip.works.as);
  const item: Item = speaker || chip.supply ? { ...chip.item, category: speaker ? 'sound' : 'driver' } : chip.item;
  const { board } = desk.place;
  const on = legs.flatMap(([leg, pin]) => {
    const spot = [...desk.spots.values()].find((s) => s.ids.includes(pin));
    const does = ROLE[leg.replace(/^T_/, '')] ?? (speaker ? 'sound' : /^(?:DC|BL|RST)$/.test(leg) ? 'drive' : 'other');
    return spot ? [{ spot, hang: { placed: board, item, pin: item.pins.find((p) => p.id === leg)!, job: jobOf(item, leg), does: [does], low: false } satisfies Hang }] : [];
  });
  if (!on.length || on.length < legs.length) return [];
  const [sda, scl] = (['sda', 'scl'] as const).map((d) => on.find((x) => x.hang.does[0] === d)?.spot);
  const address = Number(chip.i2c?.addresses[0] ?? NaN);
  return [{ uid: `${board.uid} ${name.en}`, placed: board, item, name, on, own: 'chip', chip, ...(sda && scl && { bus: { placed: board, item, sda, scl, ...(address && { address }) } }) }];
}

/** Everything on the board that its program can talk to, apart from single lights and keys. */
export function chipsOn(desk: Desk): Part[] {
  return chipsAboard(desk.place.item).flatMap((chip) => {
    // In a list the article in front only is in the way.
    const name = { tr: chip.title.tr, en: chip.title.en.replace(/^The (\w)/, (_, c: string) => c.toUpperCase()) };
    const [touch, all] = [Object.entries(chip.legs).filter(([l]) => l.startsWith('T_')), Object.entries(chip.legs).filter(([l]) => !l.startsWith('T_'))];
    // The screws for a motor are no matter of the program.
    const legs = chip.supply ? all.filter(([, pin]) => [...desk.spots.values()].some((s) => s.ids.includes(pin))) : all;
    return [...partOf(desk, chip, name, legs), ...(touch.length ? partOf(desk, chip, LIST.boardTouch, touch) : [])];
  });
}
/** What the chip is. The one that feels a finger is not named apart from its display in the catalogue. */
const kindOf = (part: Part): string => (part.on.some((x) => x.hang.pin.id === 'T_CS') ? 'xpt2046' : part.item.works?.as ?? '');
/** All words for a chip on the board. */
export const wordsFor = (part: Part): string[] => [...fold(`${part.name.tr} ${part.name.en}`).split(/[^\p{L}\p{N}]+/u), ...WORDS.filter(([re]) => re.test(kindOf(part))).flatMap(([, w]) => w.split(' ')), kindOf(part)];

// ---- the boards of M5Stack

/** Their keys by the pin, as the table of keys in M5Unified has them. */
const KEYS: Record<string, Record<number, string>> = {
  'm5stack/core-basic': { 39: 'BtnA', 38: 'BtnB', 37: 'BtnC' },
  'm5stack/stickc-plus2': { 37: 'BtnA', 39: 'BtnB', 35: 'BtnPWR' },
  'm5stack/atoms3': { 41: 'BtnA' },
  'm5stack/atoms3-lite': { 41: 'BtnA' },
  'm5stack/atom-lite': { 39: 'BtnA' },
  'm5stack/stamp-s3': { 0: 'BtnA' },
};
/** What a key on the board is called in a list. Where there are several, each one has its letter or its pin. */
export function keyName({ place, spots }: Desk, { n, word, button }: Spot): Text {
  if (button?.stays) return LIST.boardSwitch;
  if ([...spots.values()].filter((s) => s.button && !s.button.stays && !s.hangs.length).length < 2) return LIST.boardButton;
  const key = KEYS[place.item.id]?.[n]?.slice(3);
  return key === 'PWR' ? LIST.boardPower : LIST.boardKey(key ?? word);
}
/** The same for its plain lights: a board for makers can have one on every pin. */
export const lightName = ({ spots }: Desk, { word }: Spot): Text =>
  [...spots.values()].filter((s) => s.light && !s.light.color && !s.hangs.length).length < 2 ? LIST.boardLight : LIST.boardLightAt(word);

/** What the boards are called in a program, by the library that it has. */
const CALLED: Record<string, string> = { 'M5Unified.h': 'M5', 'M5Unified.hpp': 'M5', 'M5Stack.h': 'M5', 'M5StickCPlus2.h': 'StickCP2', 'M5AtomS3.h': 'AtomS3' };

/** The library of these boards: one object for all that is inside. */
export const m5: Maker = (part, names) => {
  const { source, python, desk } = names.read;
  const { id } = desk.place.item;
  const key = part.own === 'button' ? KEYS[id]?.[part.on[0]!.spot.n] : undefined;
  if (python || !KEYS[id] || (part.own !== 'chip' && !key)) return undefined;
  const header = Object.keys(CALLED).find((h) => source.includes(h));
  // A program that reads its keys with digitalRead() goes on that way.
  if (key && !header && /\b(?:digitalRead|pinMode)\s*\(/.test(mask(source, false))) return undefined;
  const [name, old] = [header ? CALLED[header]! : 'M5', header === 'M5Stack.h'];
  const kit = (of: string, acts: Act[], more: Partial<Kit> = {}): Kit => ({ include: [header ?? 'M5Unified.h'], object: { name: of ? `${name}.${of}` : name, of: of === 'Display' ? 'M5GFX' : name, there: !!header }, setup: `${name}.begin();`, acts, ...more });
  if (key) {
    const it = `${name}.${key}`;
    return kit(key, [{ say: ACTS.whenPressed, code: `if (${it}.wasPressed()) {\n  $0\n}` }, { say: ACTS.whenHeld, code: `if (${it}.pressedFor(1000)) {\n  $0\n}` }, { say: ACTS.pressed, value: `${it}.isPressed()`, into: ['bool', names.local('pressed')] }], { loop: `${name}.update();` });
  }
  const as = part.item.works!.as;
  if (part.item.drawing.length) {
    const [w = 0, h = 0] = itemScreens(part.item)[0]?.pixels ?? [];
    const it = `${name}.${old ? 'Lcd' : 'Display'}`;
    return kit('Display', painted(`${it}.`, w, h, (c) => c, HELLO[names.lang], `\n${it}.setTextSize(${lettersFor(w)});`));
  }
  const local = (n: string) => names.local(n);
  if (old && as !== 'pin-speaker') return undefined;
  if (as === 'mpu6886') {
    const [x, y, z] = ['x', 'y', 'z'].map(local);
    const read = (what: string) => `float ${x}, ${y}, ${z};\n${name}.Imu.${what}(&${x}, &${y}, &${z});`;
    return kit('Imu', [{ say: ACTS.motion, code: read('getAccel') }, { say: ACTS.spin, code: read('getGyro') }, { say: ACTS.temperature, code: `float ${local('temperature')};\n${name}.Imu.getTemp(&${local('temperature')});` }]);
  }
  if (as === 'pcf8563') return kit('Rtc', [{ say: ACTS.hour, code: `auto ${local('now')} = ${name}.Rtc.getDateTime();\nint ${local('hour')} = ${local('now')}.time.hours;` }, { say: ACTS.setHour, code: `${name}.Rtc.setTime({12, 30, 0});` }]);
  if (as === 'pin-speaker') return kit('Speaker', [{ say: ACTS.toneTime, code: `${name}.Speaker.tone(880, 200);` }, { say: ACTS.loudness, code: `${name}.Speaker.setVolume(${old ? 5 : 150});` }, { say: ACTS.silence, code: `${name}.Speaker.${old ? 'mute' : 'stop'}();` }]);
  if (as === 'bit-microphone') {
    const [sound, loud] = ['sound', 'loud'].map(local);
    return kit('Mic', [{ say: ACTS.loud, code: `int16_t ${sound}[256];\n${name}.Mic.record(${sound}, 256, 16000);\nwhile (${name}.Mic.isRecording()) {\n  delay(1);\n}\nint ${loud} = 0;\nfor (int i = 0; i < 256; i++) {\n  ${loud} = max(${loud}, abs(${sound}[i]));\n}` }]);
  }
  return undefined;
};

// ---- displays on other boards

/** Objects of a display that a program can have already, and how its colours begin. */
const DRAWS: [of: RegExp, color: string, dot: string][] = [
  [/\b(?:TFT_eSPI|LGFX|M5GFX)\s+(\w+)\s*[;=({]/, 'TFT_', '.'],
  [/\bArduino_(?:GFX|ST7789)\s*\*\s*(\w+)/, 'RGB565_', '->'],
];
/** `setRotation()` with which the picture stands like the board on the desk. The long side lies where the glass is very narrow. */
const TURN: Record<string, number> = {
  'adafruit/feather-esp32-s3-tft': 3, 'adafruit/feather-esp32-s3-reverse-tft': 1, 'lilygo/t-display': 2, 'generic/esp32-2432s028r': 1, 'waveshare/rp2040-lcd-0-96': 3,
};
/** Libraries of colour displays whose setup stands in the class. */
const COLORS: Record<string, { header: string; of: string; colors: string; start: (w: number, h: number, item: Item) => string }> = {
  st7789: { header: 'Adafruit_ST7789.h', of: 'Adafruit_ST7789', colors: 'ST77XX_', start: (w, h) => `init(${w}, ${h})` },
  st7735: { header: 'Adafruit_ST7735.h', of: 'Adafruit_ST7735', colors: 'ST77XX_', start: (_w, _h, item) => `initR(${tabOf(item) ?? 'INITR_BLACKTAB'})` },
  ili9341: { header: 'Adafruit_ILI9341.h', of: 'Adafruit_ILI9341', colors: 'ILI9341_', start: () => 'begin()' },
};

const leg = (part: Part, name: string): Spot | undefined => part.on.find((x) => x.hang.pin.id === name)?.spot;
/** A pin by the name that the program has for it, by that of the board, or by a new one. */
function called(names: Names, spot: Spot, base: string): string {
  const mine = constantFor(names.read, spot.n);
  return mine ?? Object.entries(names.read.desk.board.macros).find(([name, n]) => n === String(spot.n) && /^(?:TFT_|OLED_|RST_|Vext$|(?:PIN_)?M\d)/.test(name))?.[0] ?? names.pin(spot, base);
}
/** Pins that give power to a display on a battery or the 5V pin. With a USB cable it has power without them, so that it is easy to forget them. */
const FED: Record<string, string> = { 'lilygo/t-display-s3': 'GPIO15' };
/** The lines that give power to the chip and switch on the light behind it. */
function powered(part: Part, names: Names): string[] {
  const on = (pin: string, level: string, more = '') => [`pinMode(${pin}, OUTPUT);`, `digitalWrite(${pin}, ${level});${more}`];
  const { switched } = part.chip!;
  const from = switched?.by ?? FED[names.read.desk.place.item.id];
  const by = from && [...names.read.desk.spots.values()].find((s) => s.ids.includes(from));
  const light = leg(part, 'BL');
  return [...(by ? [...on(called(names, by, 'POWER_PIN'), switched?.at === 0 ? 'LOW' : 'HIGH'), 'delay(50);'] : []), ...(light ? on(called(names, light, 'TFT_BL'), 'HIGH') : [])];
}

const color: Maker = (part, names) => {
  const { board, place } = names.read.desk;
  const as = part.item.works!.as;
  const [w = 0, h = 0] = itemScreens(part.item)[0]?.pixels ?? [];
  const turn = TURN[place.item.id] ?? 0;
  const [wide, tall] = turn % 2 ? [Math.max(w, h), Math.min(w, h)] : [w, h];
  const hello = HELLO[names.lang];
  const bare = mask(names.read.source, false);
  for (const [of, start, dot] of DRAWS) {
    const [there, name] = of.exec(bare) ?? [];
    if (there) return { object: { name: name!, of: /^\w+/.exec(there)![0], there: true }, acts: painted(`${name}${dot}`, wide, tall, (c) => `${start}${c}`, hello) };
  }
  const word = (l: string, base: string) => { const spot = leg(part, l); return spot ? called(names, spot, base) : '-1'; };
  const ready = (name: string, colors: string, start: string) => [...powered(part, names), ...bus, `${name}.${start};`, ...(turn && as !== 'st7789-eight' ? [`${name}.setRotation(${turn});`] : []), `${name}.fillScreen(${colors}BLACK);`, `${name}.setTextColor(${colors}WHITE, ${colors}BLACK);`, `${name}.setTextSize(${lettersFor(wide)});`].join('\n');
  let bus: string[] = [];
  if (as === 'st7789-eight') {
    const it = names.object('Arduino_ST7789', 'tft', [leg(part, 'RST')!]);
    const lines = names.fresh('lines');
    const eight = ['DC', 'CS', 'WR', 'RD', ...Array.from({ length: 8 }, (_, i) => `D${i}`)].map((l) => leg(part, l)!.word);
    // The glass is narrower than the memory of its chip and begins behind 35 columns.
    return { include: ['Arduino_GFX_Library.h'], object: it, top: `Arduino_ESP32LCD8 ${lines}(${eight.join(', ')});\nArduino_ST7789 ${it.name}(&${lines}, ${leg(part, 'RST')!.word}, ${turn}, true, ${w}, ${h}, 35, 0, 35, 0);`, setup: ready(it.name, 'RGB565_', 'begin()'), acts: painted(`${it.name}.`, wide, tall, (c) => `RGB565_${c}`, hello) };
  }
  const lib = COLORS[as];
  if (!lib) return undefined;
  const [sck, mosi, miso] = ['SCK', 'MOSI', 'MISO'].map((l) => leg(part, l));
  const { lines, family } = board.chip;
  const second = family === 'rp2040' && !!sck && (sck.n >> 3) % 2 === 1;
  if (sck!.n !== lines.sck || mosi!.n !== lines.mosi) bus = family === 'rp2040' ? [`SPI${second ? 1 : ''}.setSCK(${sck!.word});`, `SPI${second ? 1 : ''}.setTX(${mosi!.word});`] : [`SPI.begin(${sck!.word}, ${miso?.word ?? -1}, ${mosi!.word});`];
  const it = names.object(lib.of, 'tft', [leg(part, 'DC')!]);
  // It counts its columns and rows without a turn.
  const [narrow, long] = [Math.min(w, h), Math.max(w, h)];
  return { include: ['SPI.h', 'Adafruit_GFX.h', lib.header], object: it, top: `${lib.of} ${it.name}(${second ? '&SPI1, ' : ''}${word('CS', 'TFT_CS')}, ${word('DC', 'TFT_DC')}, ${word('RST', 'TFT_RST')});`, setup: ready(it.name, lib.colors, lib.start(narrow, long, part.item)), acts: painted(`${it.name}.`, wide, tall, (c) => `${lib.colors}${c}`, hello) };
};

/** Small displays with one colour. */
const oled: Maker = (part, names) => {
  const [w = 128, h = 64] = itemScreens(part.item)[0]?.pixels ?? [];
  const hello = HELLO[names.lang];
  const { family, lines } = names.read.desk.board.chip;
  const power = powered(part, names);
  const word = (l: string, base: string) => { const spot = leg(part, l); return spot ? called(names, spot, base) : '-1'; };
  const mine = /\bU8G2_\w+\s+(\w+)\s*\(/.exec(mask(names.read.source, false));
  // The library of Adafruit does not know where this glass begins.
  if (mine || w < 100) {
    const of = mine ? /^\w+/.exec(mine[0])![0] : `U8G2_SSD1306_${w}X${h}_ER_F_HW_I2C`;
    const name = mine ? mine[1]! : names.fresh('screen');
    const draw = (what: string) => `${name}.clearBuffer();\n${what}\n${name}.sendBuffer();`;
    const at = Math.round(h / 2 + 7);
    return {
      include: ['U8g2lib.h'], object: { name, of, there: !!mine }, top: `${of} ${name}(U8G2_R0, U8X8_PIN_NONE, ${leg(part, 'SCL')?.word}, ${leg(part, 'SDA')?.word});`, setup: [...power, `${name}.begin();`, `${name}.setFont(u8g2_font_ncenB14_tr);`].join('\n'),
      acts: [{ say: ACTS.write, code: draw(`${name}.drawStr(0, ${at}, "${hello}");`) }, { say: ACTS.writeNumber, code: draw(`${name}.setCursor(0, ${at});\n${name}.print(42);`) }, { say: ACTS.circle, code: draw(`${name}.drawDisc(${w / 2}, ${h / 2}, 10);`) }, { say: ACTS.clear, code: `${name}.clearBuffer();\n${name}.sendBuffer();` }],
    };
  }
  const tall = part.item.works!.as === 'sh1106';
  const [of, file, ink] = tall ? ['Adafruit_SH1106G', 'Adafruit_SH110X.h', 'SH110X_WHITE'] : ['Adafruit_SSD1306', 'Adafruit_SSD1306.h', 'SSD1306_WHITE'];
  const it = names.object(of, 'screen', part.bus ? [] : [leg(part, 'DC')!], part.bus?.address);
  const address = hex(part.bus?.address ?? 0x3c);
  const spi = family === 'rp2040' && leg(part, 'SCK') && (leg(part, 'SCK')!.n >> 3) % 2 ? 'SPI1' : 'SPI';
  // Its first line goes before the others: without power nothing answers on the wires.
  const open = part.bus ? [wire(names, part.bus)] : spi === 'SPI' && leg(part, 'SCK')!.n !== lines.sck ? undefined : [];
  if (!open) return undefined;
  return {
    include: [part.bus ? 'Wire.h' : 'SPI.h', 'Adafruit_GFX.h', file], object: it, top: `${of} ${it.name}(${w}, ${h}, ${part.bus ? `&Wire, ${word('RST', 'OLED_RST')}` : `&${spi}, ${word('DC', 'OLED_DC')}, ${word('RST', 'OLED_RST')}, ${word('CS', 'OLED_CS')}`});`,
    setup: [...power, ...open, `${it.name}.begin(${tall ? `${part.bus ? address : 0}, true` : `SSD1306_SWITCHCAPVCC${part.bus ? `, ${address}` : ''}`});`, `${it.name}.setTextColor(${ink});`].join('\n'),
    acts: inked(it.name, w, h, ink, hello),
  };
};

/** A finger on the glass. Its chip has wires of its own, so the picture is not disturbed. */
const touch: Maker = (part, names) => {
  const it = names.object('XPT2046_Touchscreen', 'touch', [leg(part, 'T_CS')!]);
  const wires = names.fresh('touchWires');
  const [sck, miso, mosi, cs, irq] = ['T_SCK', 'T_MISO', 'T_MOSI', 'T_CS', 'T_IRQ'].map((l) => leg(part, l)?.word ?? '-1');
  const point = names.local('point');
  return {
    include: ['SPI.h', 'XPT2046_Touchscreen.h'], object: it, top: `SPIClass ${wires}(HSPI);\nXPT2046_Touchscreen ${it.name}(${cs}, ${irq});`, setup: `${wires}.begin(${sck}, ${miso}, ${mosi}, ${cs});\n${it.name}.begin(${wires});`,
    acts: [{ say: ACTS.whenTouched, code: `if (${it.name}.touched()) {\n  TS_Point ${point} = ${it.name}.getPoint();\n  $0\n}` }, { say: ACTS.touched, value: `${it.name}.touched()`, into: ['bool', names.local('touched')] }],
  };
};

/** The LED matrix of the Uno R4. */
const lamps: Maker = (_part, names) => {
  const it = names.object('ArduinoLEDMatrix', 'matrix');
  const picture = names.local('picture');
  return {
    include: ['Arduino_LED_Matrix.h'], object: it, top: `ArduinoLEDMatrix ${it.name};`, setup: `${it.name}.begin();`,
    acts: [{ say: ACTS.dot, code: `uint8_t ${picture}[8][12] = {};\n${picture}[3][5] = 1;\n${it.name}.renderBitmap(${picture}, 8, 12);` }, { say: ACTS.dark, code: `${it.name}.clear();` }],
  };
};

/** The legs behind an input of a chip, through its gates. */
const behind = (works: Works, id: string): string[] => works.gates?.[id]?.slice(1).flatMap((from) => behind(works, from)) ?? [id];

/** Motors on the screws of a board. Which pin gives the speed and which one the direction follows from the gates of the driver. */
const motors: Maker = (part, names) => {
  const { works } = part.chip!;
  const { python } = names.read;
  const [inputs, on, outs] = ['in', 'on', 'out'].map((job) => legsFor(works, job)) as [string[], string[], string[]];
  const [acts, top, setup]: [Act[], string[], string[]] = [[], [], []];
  for (let i = 0; i + 1 < inputs.length; i += 2) {
    const [a, b, awake] = [inputs[i]!, inputs[i + 1]!, on[i]];
    const pins = [...new Set([a, b, ...(awake === undefined ? [] : [awake])].flatMap((id) => behind(works, id)))];
    const does = (high: ReadonlySet<string>): number => (awake !== undefined && !counts(works, awake, high) ? 0 : Number(counts(works, a, high)) - Number(counts(works, b, high)));
    const ways = Array.from({ length: 2 ** pins.length }, (_, n) => new Set(pins.filter((_pin, k) => (n >> k) & 1)));
    const [forward, backward] = [1, -1].map((way) => ways.find((high) => does(high) === way));
    if (!forward || !backward || pins.some((id) => !leg(part, id))) continue;
    // Without this pin the motor stands still, so it can give the speed.
    const speed = new Set(pins.filter((id) => [forward, backward].some((way) => way.has(id) && !does(new Set([...way].filter((x) => x !== id))))));
    const motor = /\d+/.exec(outs[i]!)?.[0] ?? String(i / 2 + 1);
    const words = new Map(pins.map((id) => {
      const spot = leg(part, id)!;
      const base = speed.size === 2 ? (id === [...forward][0] ? 'A' : 'B') : speed.has(id) ? 'PWM' : 'DIR';
      if (!python) {
        const name = called(names, spot, `M${motor}_${base}_PIN`);
        setup.push(`pinMode(${name}, OUTPUT);`);
        return [id, name];
      }
      const it = names.made(speed.has(id) ? /^PWM/ : /^Pin$/, `m${motor}_${base.toLowerCase()}`, [spot]);
      if (!it.there) top.push(speed.has(id) ? `${it.name} = PWM(Pin(${names.pin(spot, '')}), freq=1000)` : `${it.name} = Pin(${names.pin(spot, '')}, Pin.OUT)`);
      return [id, it.name];
    }));
    const set = (high: ReadonlySet<string>) => [...pins].sort((x, y) => Number(speed.has(x)) - Number(speed.has(y))).map((id) => {
      const [it, up] = [words.get(id)!, high.has(id)];
      if (speed.has(id)) return python ? `${it}.duty_u16(${up ? 50000 : 0})` : `analogWrite(${it}, ${up ? 200 : 0});`;
      return python ? `${it}.${up ? 'on' : 'off'}()` : `digitalWrite(${it}, ${up ? 'HIGH' : 'LOW'});`;
    });
    const rest = [...speed].map((id) => (python ? `${words.get(id)}.duty_u16(0)` : `analogWrite(${words.get(id)}, 0);`));
    for (const [say, lines] of [[ACTS.forward, set(forward)], [ACTS.backward, set(backward)], [ACTS.stop, rest]] as const) acts.push({ say: ACTS.pin(`Motor ${motor}`, say), code: lines.join('\n') });
  }
  return { ...(python && { include: ['machine.Pin', 'machine.PWM'], top: top.join('\n') }), ...(setup.length && { setup: setup.join('\n') }), acts };
};

/** Relays on a board. */
const relays: Maker = (part, names) => {
  const { python } = names.read;
  const [acts, top, setup]: [Act[], string[], string[]] = [[], [], []];
  for (const [i, id] of legsFor(part.chip!.works, 'select').entries()) {
    const spot = leg(part, id);
    if (!spot) continue;
    let it = python ? '' : names.pin(spot, `RELAY${i + 1}_PIN`);
    if (python) {
      const made = names.made(/^Pin$/, `relay${i + 1}`, [spot]);
      if (!made.there) top.push(`${made.name} = Pin(${names.pin(spot, '')}, Pin.OUT)`);
      it = made.name;
    } else setup.push(`pinMode(${it}, OUTPUT);`);
    acts.push({ say: ACTS.relayOn(i + 1), code: python ? `${it}.on()` : `digitalWrite(${it}, HIGH);` }, { say: ACTS.relayOff(i + 1), code: python ? `${it}.off()` : `digitalWrite(${it}, LOW);` });
  }
  return { ...(python && { include: ['machine.Pin'], top: top.join('\n') }), ...(setup.length && { setup: setup.join('\n') }), acts };
};
/** What a board drives through its screws, in every language. */
const MOVES: Record<string, Maker> = { 'h-bridges': motors, 'half-bridges': motors, relays };

const OTHERS: Record<string, Maker> = { ...SLOTS, xpt2046: touch, 'board-matrix': lamps, ssd1306: oled, sh1106: oled };
/** A chip on the board, with the library that fits this board. */
export const aboard: Maker = (part, names) => {
  const own = m5(part, names) ?? playground(part, names) ?? xiao(part, names) ?? (part.own === 'chip' ? MOVES[kindOf(part)]?.(part, names) : undefined);
  if (own || part.own !== 'chip' || names.read.python) return own;
  return (OTHERS[kindOf(part)] ?? color)(part, names);
};
