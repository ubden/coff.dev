import type { Item, PropValues, Text } from '@coff/catalog';
import { cardBytes } from './card.ts';
import { languageOf, mainOf } from './files.ts';
import { programFolders } from './folder.ts';
import { idfFiles, isIdf } from './idf-folder.ts';
import { chipFiles } from './own-files.ts';
import { isModelChip } from './spice-item.ts';
import { wayOf } from './bends.ts';
import { waysOf } from './route.ts';
import { stepsFor } from './wokwi-ways.ts';
import { pluggedHoles, round, type End, type Items, type Placed, type Project } from './project.ts';
import { oursFor, MM, type Attrs, type Ours } from './wokwi-parts.ts';
import { PINS } from './wokwi-pins.ts';
import { libraryNames } from './wokwi-files.ts';
import { where, wokwiPin } from './wokwi.ts';

export interface TakenBack {
  /** `diagram.json`, the programs and what belongs to them. */
  files: Map<string, string | Uint8Array>;
  /** What stayed behind, and what is different there. */
  notes: Text[];
}

type Theirs = string | ((props: PropValues) => [type: string, attrs: Attrs]);

const colored = (type: string): Theirs => (p) => [type, typeof p.color === 'string' ? { color: p.color } : {}];
const digit = (common: string): Theirs => () => ['wokwi-7segment', { common }];
const motor = (size: string): Theirs => () => ['wokwi-stepper-motor', { size }];
const ring = (pixels: string): Theirs => () => ['wokwi-led-ring', { pixels }];

/** What of theirs stands for one of ours. Boards and chips that have the same pins are here, not those that are only alike. */
const BACK: Record<string, Theirs> = {
  'arduino/uno-r3': 'wokwi-arduino-uno', 'arduino/mega-2560-rev3': 'wokwi-arduino-mega', 'arduino/nano': 'wokwi-arduino-nano', 'arduino/nano-esp32': 'board-arduino-nano-esp32',
  'doit/esp32-devkit-v1': 'board-esp32-devkit-v1', 'espressif/esp32-devkitc-v4': 'board-esp32-devkit-c-v4', 'espressif/esp32-s2-devkitm-1': 'board-esp32-s2-devkitm-1', 'espressif/esp32-s3-devkitc-1': 'board-esp32-s3-devkitc-1',
  'espressif/esp32-c3-devkitm-1': 'board-esp32-c3-devkitm-1', 'espressif/esp32-c5-devkitc-1': 'board-esp32-c5-devkitc-1', 'espressif/esp32-c6-devkitc-1': 'board-esp32-c6-devkitc-1', 'espressif/esp32-h2-devkitm-1': 'board-esp32-h2-devkitm-1',
  'espressif/esp32-p4-function-ev-board': 'board-esp32-p4-function-ev', 'ai-thinker/esp32-cam': 'board-esp32-cam', 'generic/esp32-2432s028r': 'board-esp32-2432s028r', 'generic/esp32-c3-supermini': 'board-aitewinrobot-esp32c3-supermini',
  'deneyap/deneyap-kart-1a-v2': 'board-deneyap-kart-v2', 'wemos/lolin32-lite': 'board-wemos-lolin32-lite', 'wemos/s2-mini': 'board-wemos-s2-mini', 'seeed/xiao-esp32s3': 'board-xiao-esp32-s3', 'seeed/xiao-esp32c3': 'board-xiao-esp32-c3', 'seeed/xiao-esp32c6': 'board-xiao-esp32-c6',
  'raspberry-pi/pico': 'wokwi-pi-pico', 'raspberry-pi/pico-w': 'board-pi-pico-w', 'raspberry-pi/pico-2': 'board-pi-pico-2', 'raspberry-pi/pico-2-w': 'board-pi-pico-2w',
  'stmicroelectronics/nucleo-c031c6': 'board-st-nucleo-c031c6', 'stmicroelectronics/nucleo-l031k6': 'board-st-nucleo-l031k6', 'stmicroelectronics/nucleo-l432kc': 'board-st-nucleo-l432kc', 'generic/blue-pill-f103c8': 'board-stm32-bluepill', 'weact/black-pill-f411ce': 'board-stm32-blackpill',

  'generic/breadboard-830': 'wokwi-breadboard', 'generic/breadboard-400': 'wokwi-breadboard-half', 'generic/breadboard-170': 'wokwi-breadboard-mini',
  'generic/resistor': (p) => ['wokwi-resistor', { value: String(typeof p.ohms === 'number' ? p.ohms : 1000) }],
  'generic/potentiometer': 'wokwi-potentiometer', 'bourns/pta4543': 'wokwi-slide-potentiometer', 'generic/push-button-6mm': (p) => ['wokwi-pushbutton', p.bounce === 'no' ? { bounce: '0' } : {}], 'generic/slide-switch': 'wokwi-slide-switch', 'generic/dip-switch-8': 'wokwi-dip-switch-8',
  'generic/keypad-4x4': 'wokwi-membrane-keypad', 'adafruit/419-keypad-3x4': () => ['wokwi-membrane-keypad', { columns: '3' }], 'generic/rotary-encoder-ky-040': 'wokwi-ky-040', 'generic/joystick-ky-023': 'wokwi-analog-joystick',
  'generic/led-5mm': colored('wokwi-led'), 'generic/led-rgb-5mm': () => ['wokwi-rgb-led', { common: 'cathode' }], 'kingbright/led-bar-10': () => ['wokwi-led-bar-graph', { color: 'red' }], 'kingbright/sa56-11': digit('anode'), 'kingbright/sc56-11': digit('cathode'), 'generic/tm1637-4-digit': 'wokwi-tm1637-7segment',
  'sparkfun/ws2812b-breakout': 'wokwi-neopixel', 'adafruit/neopixel-stick-8': () => ['wokwi-led-strip', { pixels: '8' }], 'adafruit/neopixel-jewel-7': ring('7'), 'adafruit/neopixel-ring-12': ring('12'), 'adafruit/neopixel-ring-16': ring('16'), 'adafruit/neopixel-ring-24': ring('24'),
  'adafruit/neopixel-matrix-8x8': () => ['wokwi-led-matrix', { rows: '8', cols: '8' }], 'generic/max7219-8x8': 'wokwi-max7219-matrix', 'generic/max7219-4in1': () => ['wokwi-max7219-matrix', { chain: '4' }],
  'generic/lcd1602-i2c': () => ['wokwi-lcd1602', { pins: 'i2c' }], 'generic/lcd1602-parallel': 'wokwi-lcd1602', 'generic/lcd2004-i2c': () => ['wokwi-lcd2004', { pins: 'i2c' }],
  'generic/ssd1306-128x64-i2c': 'board-ssd1306', 'generic/nokia-5110-84x48': 'wokwi-nokia-5110-screen', 'generic/ili9341-touch-28': 'wokwi-ili9341', 'waveshare/lcd-154-module': 'board-st7789', 'waveshare/epaper-29-module': 'board-epaper-2in9',
  'generic/buzzer-passive': 'wokwi-buzzer', 'towerpro/sg90': 'wokwi-servo', 'stepperonline/11hs12-0674s': motor('11'), 'stepperonline/14hs13-0804s': motor('14'), 'stepperonline/17hs13-0404s1': motor('17'), 'pololu/a4988-carrier': 'wokwi-a4988', 'generic/relay-module-5v-1': 'wokwi-relay-module',
  'generic/hc-sr04': 'wokwi-hc-sr04', 'aosong/dht22': 'wokwi-dht22', 'analog-devices/ds18b20': 'wokwi-ds18b20', 'texas-instruments/lm35dz': 'board-lm35', 'joy-it/ky-018': 'wokwi-photoresistor-sensor', 'generic/mq-2-module': 'wokwi-gas-sensor', 'generic/flame-sensor-module': 'wokwi-flame-sensor',
  'generic/sound-sensor-ky-037': 'wokwi-big-sound-sensor', 'seeed/grove-tilt-switch': 'wokwi-tilt-switch', 'generic/hc-sr501': 'wokwi-pir-motion-sensor', 'vishay/tsop38238': 'wokwi-ir-receiver', 'generic/tiny-rtc-ds1307': 'wokwi-ds1307', 'generic/gy-521': 'wokwi-mpu6050', 'generic/hx711-module': () => ['wokwi-hx711', { type: '5kg' }],
  'generic/rfid-rc522': 'board-mfrc522', 'generic/microsd-module': 'wokwi-microsd-card', 'texas-instruments/sn74hc595n': 'wokwi-74hc595', 'texas-instruments/sn74hc165n': 'wokwi-74hc165', 'texas-instruments/cd4067be': 'board-cd74hc4067',
};

/** Chips with several gates: each gate is a part of its own there. */
const GATES: Record<string, string> = {
  'texas-instruments/sn74hc08n': 'wokwi-gate-and-2', 'texas-instruments/sn74hc32n': 'wokwi-gate-or-2', 'texas-instruments/sn74hc86n': 'wokwi-gate-xor-2', 'texas-instruments/sn74hc00n': 'wokwi-gate-nand-2', 'texas-instruments/sn74hc02n': 'wokwi-gate-nor-2',
  'texas-instruments/cd74hc7266e': 'wokwi-gate-xnor-2', 'texas-instruments/sn74hc04n': 'wokwi-gate-not', 'texas-instruments/cd4050be': 'wokwi-gate-buffer', 'texas-instruments/cd4013be': 'wokwi-flip-flop-dsr',
};
const JOINT = 'generic/solder-joint';
/** Their scale has its cell inside. */
const CELL = 'generic/load-cell-5kg';

/** Does this item have a match there? The app says so before anything is written. */
export const knowsBack = (id: string): boolean => Object.hasOwn(BACK, id) || Object.hasOwn(GATES, id) || id === JOINT || id === CELL;

/** Our pins with the name that they have there. */
function pinsBack(type: string, theirs: Ours, item: Item): Map<string, string> {
  const out = new Map<string, string>();
  const names = theirs.legs && !PINS[type] ? Object.keys(theirs.legs) : (PINS[type] ?? '').split(' ');
  for (const name of names) {
    const leg = theirs.legs?.[name];
    const pin = leg ? (leg[0] === 0 ? leg[1] : undefined) : wokwiPin(item, name);
    if (pin !== undefined && !out.has(pin)) out.set(pin, name);
  }
  return out;
}

/** "j10" is hole f of column 10 above the middle there, "R+5" the fifth hole of the upper plus rail. */
function holeBack(id: string): string | undefined {
  const field = /^([a-j])(\d+)$/.exec(id);
  if (field) {
    const row = 'jihgfedcba'.indexOf(field[1]!);
    return `${field[2]}${row < 5 ? 't' : 'b'}.${'abcdefghij'[row]}`;
  }
  const rail = /^([RL])([+-])(\d+)$/.exec(id);
  return rail ? `${rail[1] === 'R' ? 't' : 'b'}${rail[2] === '+' ? 'p' : 'n'}.${rail[3]}` : undefined;
}

/** Turns a project into one that Wokwi opens. `runs` says which boards take a program. */
export function toWokwi(project: Project, items: Items, runs: (item: Item) => boolean): TakenBack {
  const files = new Map<string, string | Uint8Array>();
  const notes = new Map<string, Text>();
  const tell = (tr: string, en: string): void => void notes.set(en, { tr, en });
  interface Part {
    type: string;
    id: string;
    top: number;
    left: number;
    rotate?: number;
    attrs: Attrs;
  }
  const parts: Part[] = [];
  /** Their name of each of our pins, by `uid pin`. */
  const known = new Map<string, string>();
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  const nameFor = (wish: string, numbered = true): string => {
    const base = wish.toLowerCase().replace(/^(wokwi|board|chip)-/, '').replace(/^arduino-/, '').replace(/[^a-z0-9]+/g, '') || 'part';
    for (let n = 1; ; n++) {
      const id = numbered || n > 1 ? `${base}${n}` : base;
      if (!taken.has(id)) return (taken.add(id), id);
    }
  };
  const attrsOf = (p: Placed, attrs: Attrs): Attrs => ({ ...attrs, ...(p.name && { label: p.name }) });
  const left = new Set<string>();
  let lost = 0;
  // The model of a maker is no program for a chip: nothing there can read it.
  const chips = Object.entries(project.chips ?? {}).filter(([, chip]) => !isModelChip(chip));

  for (const p of project.items) {
    const item = items.get(p.item);
    if (!item) continue;
    if (p.item === JOINT) {
      const id = nameFor('j');
      parts.push({ type: 'wokwi-junction', id, top: round(p.at[1] / MM), left: round(p.at[0] / MM), attrs: {} });
      for (const pin of item.pins) known.set(`${p.uid} ${pin.id}`, `${id}:J`);
      continue;
    }
    if (p.item === CELL) continue;
    const gate = Object.hasOwn(GATES, p.item) ? GATES[p.item]! : undefined;
    if (gate) {
      const units = oursFor(gate, {})!.units!;
      const used = new Set(project.wires.flatMap((w) => [w.from, w.to]).filter((e) => e[0] === p.uid).map((e) => e[1]));
      units.forEach((unit, i) => {
        const outs = Object.entries(unit).filter(([n]) => /^(OUT|Q|NOTQ)$/.test(n));
        if (!outs.some(([, pin]) => used.has(pin))) return;
        const id = nameFor(gate.replace('wokwi-gate-', '').replace(/-2$/, ''));
        parts.push({ type: gate, id, top: round(p.at[1] / MM + i * 60), left: round(p.at[0] / MM), attrs: attrsOf(p, {}) });
        for (const [name, pin] of Object.entries(unit)) if (!known.has(`${p.uid} ${pin}`)) known.set(`${p.uid} ${pin}`, `${id}:${name}`);
      });
      tell('Mantık kapıları orada tek tek parçadır ve besleme istemez, bu yüzden çiplerin artı ve eksi kabloları gitmedi.', 'Logic gates are single parts there and need no supply, so the plus and ground wires of the chips stayed behind.');
      for (const pin of item.pins) if (!known.has(`${p.uid} ${pin.id}`)) known.set(`${p.uid} ${pin.id}`, '');
      continue;
    }
    const own = chips.find(([name]) => p.item === `own/${name}`);
    const [type, attrs]: [string, Attrs] = own ? [`chip-${own[0]}`, { ...p.props }] : Object.hasOwn(BACK, p.item) ? ((b) => (typeof b === 'string' ? [b, {}] : b(p.props ?? {})))(BACK[p.item]!) : ['', {}];
    if (!type) {
      left.add(item.name);
      continue;
    }
    const theirs: Ours = own ? { item: item.id } : oursFor(type, attrs)!;
    // A word that somebody chose stays, the numbers that the desk gives do not say anything.
    const word = [p.name, p.uid].find((n) => n && /^[a-z][\w-]*$/i.test(n) && !/^i\d+$/.test(n));
    const id = nameFor(item.kind === 'board' ? type : (word ?? type), item.kind !== 'board' && !/\d$/.test(word ?? ''));
    ids.set(p.uid, id);
    // Their place is found by laying our item over theirs at zero, once for each way to turn it.
    const turned = [0, 90, 180, 270].map((rotate) => ({ rotate, ...where({ left: 0, top: 0, rotate }, theirs, item) }));
    const spot = turned.find((s) => s.rot === p.rot) ?? turned[0]!;
    parts.push({ type, id, top: round((p.at[1] - spot.at[1]) / MM), left: round((p.at[0] - spot.at[0]) / MM), ...(spot.rotate && { rotate: spot.rotate }), attrs: attrsOf(p, attrs) });
    if (item.category === 'breadboard') {
      for (const pin of item.pins) {
        const hole = holeBack(pin.id);
        if (hole) known.set(`${p.uid} ${pin.id}`, `${id}:${hole}`);
      }
    } else if (own) for (const pin of item.pins) known.set(`${p.uid} ${pin.id}`, `${id}:${pin.id}`);
    else for (const [pin, name] of pinsBack(type, theirs, item)) known.set(`${p.uid} ${pin}`, `${id}:${name}`);
  }

  // A pin in a hole of a breadboard is a connection there.
  const connections: [string, string, string, string[]][] = [];
  for (const board of project.items.filter((p) => items.get(p.item)?.category === 'breadboard'))
    for (const p of project.items) {
      const item = items.get(p.item);
      if (!item || item.category === 'breadboard') continue;
      for (const [pin, hole] of pluggedHoles(p, item, board, items.get(board.item)!)) {
        const [a, b] = [known.get(`${p.uid} ${pin}`), known.get(`${board.uid} ${hole}`)];
        if (a && b) connections.push([a, b, '', ['$bb']]);
      }
    }
  const at = ([uid, pin]: End): string | undefined => {
    const name = known.get(`${uid} ${pin}`);
    if (name !== undefined) return name;
    // Boards have several pins with ground. Any of them is as good.
    const item = items.get(project.items.find((p) => p.uid === uid)?.item ?? '');
    const mine = item?.pins.find((p) => p.id === pin);
    return mine && (mine.kind === 'ground' || mine.kind === 'rail') ? item!.pins.flatMap((p) => (p.kind === mine.kind && p.volts === mine.volts && known.get(`${uid} ${p.id}`)) || [])[0] : undefined;
  };
  // Gates of a chip are parts of their own there and lie somewhere else, so the corners would be in the wrong place.
  const same = ([uid, pin]: End): boolean => known.has(`${uid} ${pin}`) && !Object.hasOwn(GATES, project.items.find((p) => p.uid === uid)?.item ?? '');
  const ways = waysOf(project, items);
  const cells = new Set(project.items.filter((p) => p.item === CELL).map((p) => p.uid));
  for (const w of project.wires) {
    if (cells.has(w.from[0]) || cells.has(w.to[0])) continue;
    const [a, b] = [at(w.from), at(w.to)];
    if (a === '' || b === '') continue;
    if (a && b) connections.push([a, b, w.color, wayOf(project, w) === 'square' && same(w.from) && same(w.to) && ways.has(w.id) ? stepsFor(ways.get(w.id)!) : []]);
    else lost++;
  }

  if (left.size) tell(`Şu parçalar orada yok ve gitmedi: ${[...left].join(', ')}.`, `These parts do not exist there and stayed behind: ${[...left].join(', ')}.`);
  if (lost) tell(`${lost} kablo gitmedi, çünkü bir ucu böyle bir parçada ya da orada olmayan bir pinde.`, `${lost === 1 ? '1 wire' : `${lost} wires`} stayed behind, because one end is on such a part or on a pin that does not exist there.`);

  files.set('diagram.json', `${JSON.stringify({ version: 1, author: '', editor: 'wokwi', parts, connections, dependencies: {} }, null, 2)}\n`);

  const folders = programFolders(project);
  const boards = project.items.filter((p) => p.code !== undefined && ids.has(p.uid) && runs(items.get(p.item)!));
  boards.forEach((p, i) => {
    const folder = i ? `${ids.get(p.uid)!}/` : '';
    if (!p.language && isIdf(p.code ?? '', p.files)) {
      for (const [name, text] of idfFiles(folders.get(p.uid)!, p.code ?? '', p.files ?? [])) files.set(folder + name, text);
      return;
    }
    files.set(`${folder}${p.language ? mainOf(p.language) : i ? `${ids.get(p.uid)!}.ino` : 'sketch.ino'}`, p.code ?? '');
    for (const f of p.files ?? []) {
      let name = folder + f.name;
      for (let n = 2; files.has(name) || name === 'libraries.txt'; n++) name = folder + f.name.replace(/(\.\w+)?$/, `-${n}$1`);
      files.set(name, f.text);
      if (name !== folder + f.name) tell(`${f.name} adı orada başka bir dosyanın. Dosyan ${name} adıyla gitti.`, `The name ${f.name} belongs to another file there. Your file went along as ${name}.`);
    }
  });
  if (boards.some((p) => p.language === 'assembly' || p.language === 'compiled')) tell('Assembly ile yazılmış ve derlenmiş programlar dosya olarak gitti. O sayfa onları kendiliğinden çalıştırmayabilir.', 'Programs in assembly and compiled programs went along as files. That page may not run them by itself.');
  if (boards.length > 1) tell('O sayfada yalnız ilk kartın programı çalışır. Ötekilerin programları kendi adlarını taşıyan klasörlerde.', 'On that page only the program of the first board runs. Those of the others are in folders with their names.');

  const others = project.items.filter((p) => p.code?.trim() && !ids.has(p.uid));
  for (const p of others) {
    const folder = folders.get(p.uid)!;
    const language = languageOf(items.get(p.item), p.language);
    if (language === 'arduino' && isIdf(p.code!, p.files)) {
      for (const [name, text] of idfFiles(folder, p.code!, p.files ?? [])) files.set(`other-boards/${folder}/${name}`, text);
      continue;
    }
    files.set(`other-boards/${folder}/${language === 'arduino' ? `${folder}.ino` : mainOf(language)}`, p.code!);
    for (const f of p.files ?? []) files.set(`other-boards/${folder}/${f.name}`, f.text);
  }
  if (others.length) tell('Orada olmayan kartların programları other-boards klasöründe. O sayfa onları çalıştırmaz.', 'The programs of boards that do not exist there are in the folder other-boards. That page does not run them.');

  const names = libraryNames(boards.filter((p) => !p.language).flatMap((p) => [p.code ?? '', ...(p.files ?? []).map((f) => f.text)]));
  if (names.length) files.set('libraries.txt', `${names.join('\n')}\n`);
  for (const l of project.libraries ?? []) for (const f of l.files) files.set(`lib/${l.name}/${f.name}`, f.text);
  if (project.libraries?.length) tell('Kendi eklediğin kütüphaneler lib klasöründe. O sayfa böyle bir klasörü okumaz, dosyaları programın yanına koyman gerekir.', 'Libraries that you added are in the folder lib. That page does not read such a folder, so put their files next to the program.');
  for (const [name, chip] of chips) for (const [file, data] of chipFiles({ name, chip })) files.set(file, data);
  for (const p of project.items) for (const f of p.stored ?? []) if (!files.has(f.name)) files.set(`sdcard/${f.name}`, cardBytes(f));
  if (project.drive) tell('Robotun zemini orada yok.', 'The floor of the robot does not exist there.');
  if (project.scene) tell('Devrenin çalıştığı yer orada yok.', 'The place that the circuit works in does not exist there.');
  return { files, notes: [...notes.values()] };
}
