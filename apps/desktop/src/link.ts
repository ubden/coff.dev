import { itemLights, limitOf, type Item, type Pin, type Text } from '@coff/catalog';
import { Bench, buildNets, isPulse, type AllHands, type Items, type Nets, type PinHand, type PinSource, type PinState, type Project, type Pulse, type Solved, withoutItems } from '@coff/project';
import { boardOf } from '@coff/sketch';
import type { Signals } from '@coff/board-link';
import apache from '../../../LICENSE-APACHE?raw';
import mit from '../../../LICENSE-MIT?raw';
import { powerSource, pulseHertz } from './power.ts';

// firmware/coff-link/PROTOCOL.md describes what a board sends. Nothing in here needs a page, so all of it can be tested.

export const BAUD = 115200;
/** Speeds of the line that programs use. */
export const SPEEDS = [300, 1200, 2400, 4800, 9600, 19200, 38400, 57600, 74880, 115200, 230400, 250000, 460800, 500000, 921600, 1000000] as const;
/** The order in which an unknown speed is looked for: the usual ones first. */
const USUAL = [115200, 9600, 57600, 74880, 38400, 19200, 230400, 250000, 460800, 921600];

// ---- Frames ----

const START = 0x02;
const NEWLINE = 0x0a;
const RETURN = 0x0d;
const STAR = 0x2a;
/** Bytes of the longest frame, without the first and the last one. */
const MOST = 60;

/** CRC-16/CCITT-FALSE as four signs. */
export function checksum(words: string): string {
  let sum = 0xffff;
  for (let i = 0; i < words.length; i++) {
    sum ^= words.charCodeAt(i) << 8;
    for (let bit = 0; bit < 8; bit++) sum = (sum & 0x8000 ? (sum << 1) ^ 0x1021 : sum << 1) & 0xffff;
  }
  return sum.toString(16).toUpperCase().padStart(4, '0');
}

/** One pin in a message: its number, a letter for what it does, and the digits behind the letter. */
export interface PinWord {
  n: number;
  letter: string;
  value: number;
}

export type Frame = { kind: 'hello'; words: ReadonlyMap<string, string> } | { kind: 'pins'; pins: PinWord[] };

/** Microseconds from one pulse for a servo to the next. */
export const SERVO_TURN = 20_000;

const DIGITS: Record<string, number> = { P: 2, A: 3, E: 3, V: 4, S: 4 };

function readPins(payload: string): PinWord[] {
  const pins: PinWord[] = [];
  const item = /(\d{1,3})(?:([OoIiUuXxN])|(P)([\dA-F]{2})|([AE])([\dA-F]{3})|([VS])([\dA-F]{4}))/y;
  for (let m = item.exec(payload); m; m = item.exec(payload)) {
    const letter = m[2] ?? m[3] ?? m[5] ?? m[7]!;
    pins.push({ n: Number(m[1]), letter, value: DIGITS[letter] ? Number.parseInt(m[4] ?? m[6] ?? m[8]!, 16) : 0 });
  }
  return pins;
}

/** Takes the messages of the library out of what a program writes. Pieces may end anywhere. */
export class FrameReader {
  /** Frames that were fine, that were damaged, and that never came. */
  good = 0;
  broken = 0;
  lost = 0;
  /** Bytes in all, signs of text, and signs that no program writes on purpose. */
  bytes = 0;
  signs = 0;
  strange = 0;
  /** The library on the board speaks a later version. */
  newer = false;
  private readonly decoder = new TextDecoder();
  private plain: number[] = [];
  /** The frame that is coming in, from the version on. */
  private frame: number[] | null = null;
  /** The end of the line after a frame belongs to it. */
  private ended = false;
  private count: number | undefined;

  read(bytes: Uint8Array): { text: string; frames: Frame[] } {
    const frames: Frame[] = [];
    this.bytes += bytes.length;
    for (const b of bytes) {
      const after = this.ended;
      this.ended = false;
      if (b === START) {
        if (this.frame?.length) this.broken++;
        this.frame = [];
      } else if (!this.frame) {
        // Some boards put this sign before each end of a line.
        if (after && b === RETURN) this.ended = true;
        else if (!after || b !== NEWLINE) this.plain.push(b);
      } else if (!this.frame.length && (b < 0x31 || b > 0x39)) {
        // The program wrote this byte itself.
        this.frame = null;
        this.plain.push(START, b);
      } else if (b < 0x20 || b > 0x7e || this.frame.length >= MOST) {
        this.frame = null;
        this.broken++;
        // The end of the line belongs to the damaged frame.
        if (b !== NEWLINE) this.plain.push(b);
      } else {
        this.frame.push(b);
        if (this.frame.at(-5) === STAR) this.finish(frames);
      }
    }
    const text = this.decoder.decode(Uint8Array.from(this.plain), { stream: true });
    this.plain = [];
    this.signs += text.length;
    this.strange += text.match(/[\u0000-\u0008\u000b\u000e-\u001a\u001c-\u001f\u007f-\u009f\ufffd]/g)?.length ?? 0;
    return { text, frames };
  }

  private finish(frames: Frame[]): void {
    const words = String.fromCharCode(...this.frame!);
    this.frame = null;
    this.ended = true;
    const count = Number.parseInt(words.slice(2, 4), 16);
    if (checksum(words.slice(0, -5)) !== words.slice(-4) || Number.isNaN(count)) {
      this.broken++;
      return;
    }
    if (words[0] !== '1') {
      this.newer = true;
      return;
    }
    this.good++;
    if (this.count !== undefined) this.lost += (count - this.count - 1) & 0xff;
    this.count = count;
    const payload = words.slice(4, -5);
    if (words[1] === 'h') {
      const pairs = payload.split(';').filter(Boolean);
      frames.push({ kind: 'hello', words: new Map(pairs.map((p) => [p.split('=')[0]!, p.slice(p.indexOf('=') + 1)])) });
    } else if (words[1] === 's' || words[1] === 'v') frames.push({ kind: 'pins', pins: readPins(payload) });
  }
}

// ---- What the board has told ----

/** Who is at the other end of the line. */
export interface Hello {
  /** Version of the library. */
  library: string;
  /** d: numbers of the program, g: numbers of the chip, p: port and pin. */
  numbers: string;
  /** Name of the board in its Arduino core, and its chip. May be empty. */
  board: string;
  chip: string;
  /** Volts of a 1, where the board knows it. */
  volts?: number;
}

/** Milliseconds: a pin that was not heard of for this long is not in use any more. */
const FORGET = 6000;
/** After this long without a word the board counts as silent. */
const SILENT = 4000;
/** Signs of text that are kept. */
const KEEP = 20_000;

/** Everything a board on the line has said so far. */
export class RealBoard {
  readonly frames = new FrameReader();
  hello: Hello | undefined;
  /** What the program of the board writes itself. */
  text = '';
  /** Goes up with each change of a pin. */
  version = 0;
  private readonly known = new Map<number, PinWord & { at: number }>();
  private last = -Infinity;

  hear(bytes: Uint8Array, now: number): void {
    const { text, frames } = this.frames.read(bytes);
    if (text) this.text = (this.text + text.replaceAll('\r', '')).slice(-KEEP);
    for (const frame of frames) {
      this.last = now;
      if (frame.kind === 'hello') this.greet(frame.words);
      else for (const pin of frame.pins) this.note(pin, now);
    }
    // Counted from the last message: while the program waits, the pins stay as they are.
    if (frames.length) for (const [n, pin] of this.known) if (now - pin.at > FORGET) this.drop(n);
  }

  private greet(words: ReadonlyMap<string, string>): void {
    const before = this.hello ?? { library: '', numbers: 'd', board: '', chip: '' };
    const volts = Number(words.get('v')) / 1000;
    this.hello = {
      library: words.get('l') ?? before.library,
      numbers: words.get('n') ?? before.numbers,
      board: words.get('b') ?? before.board,
      chip: words.get('c') ?? before.chip,
      ...(volts > 0 && volts < 6 ? { volts } : before.volts !== undefined ? { volts: before.volts } : {}),
    };
    this.version++;
  }

  private note(pin: PinWord, now: number): void {
    if (pin.letter === 'N') return this.drop(pin.n);
    const before = this.known.get(pin.n);
    this.known.set(pin.n, { ...pin, at: now });
    if (before?.letter !== pin.letter || before.value !== pin.value) this.version++;
  }

  private drop(n: number): void {
    if (this.known.delete(n)) this.version++;
  }

  get pins(): Iterable<PinWord> {
    return this.known.values();
  }

  /** The board said something, but not lately. Its program may be waiting in a long delay(). */
  silent(now: number): boolean {
    return this.last > -Infinity && now - this.last > SILENT;
  }

  clear(): void {
    this.text = '';
  }
}

// ---- Which board it is ----

/** Boards of the catalogue by the name their Arduino core has for them. Read from the boards.txt of the cores. */
export const CORE_NAMES: Record<string, readonly string[]> = {
  AVR_UNO: ['arduino/uno-r3'],
  AVR_NANO: ['arduino/nano'],
  AVR_MEGA2560: ['arduino/mega-2560-rev3'],
  AVR_LEONARDO: ['arduino/leonardo'],
  AVR_MICRO: ['arduino/micro'],
  AVR_PROMICRO: ['sparkfun/pro-micro-5v'],
  AVR_NANO_EVERY: ['arduino/nano-every'],
  UNOWIFIR4: ['arduino/uno-r4-wifi'],
  MINIMA: ['arduino/uno-r4-minima'],
  SAMD_NANO_33_IOT: ['arduino/nano-33-iot'],
  SEEED_XIAO_M0: ['seeed/xiao-samd21'],
  ARDUINO_NANO33BLE: ['arduino/nano-33-ble'],
  BBC_MICROBIT_V2: ['bbc/microbit-v2'],
  ESP32_DEV: ['espressif/esp32-devkitc-v4', 'doit/esp32-devkit-v1', 'ai-thinker/esp32-cam'],
  ESP32S2_DEV: ['espressif/esp32-s2-saola-1'],
  ESP32S3_DEV: ['espressif/esp32-s3-devkitc-1'],
  ESP32C3_DEV: ['espressif/esp32-c3-devkitm-1', 'generic/esp32-c3-supermini'],
  ESP32C6_DEV: ['espressif/esp32-c6-devkitc-1'],
  NOLOGO_ESP32C3_SUPER_MINI: ['generic/esp32-c3-supermini'],
  MAKERGO_C3_SUPERMINI: ['generic/esp32-c3-supermini'],
  NANO_ESP32: ['arduino/nano-esp32'],
  XIAO_ESP32C3: ['seeed/xiao-esp32c3'],
  XIAO_ESP32C6: ['seeed/xiao-esp32c6'],
  XIAO_ESP32S3: ['seeed/xiao-esp32s3'],
  LOLIN_S3_MINI: ['wemos/s3-mini'],
  DFROBOT_FIREBEETLE_2_ESP32E: ['dfrobot/firebeetle-2-esp32-e'],
  ADAFRUIT_FEATHER_ESP32S3: ['adafruit/feather-esp32-s3'],
  DYDK1A: ['deneyap/deneyap-kart-1a'],
  LILYGO_T_DISPLAY: ['lilygo/t-display'],
  LILYGO_T_DISPLAY_S3: ['lilygo/t-display-s3'],
  ESP8266_WEMOS_D1MINI: ['wemos/d1-mini'],
  ESP8266_NODEMCU_ESP12E: ['nodemcu/devkit-v1'],
  RASPBERRY_PI_PICO: ['raspberry-pi/pico', 'raspberry-pi/pico-w'],
  RASPBERRY_PI_PICO_W: ['raspberry-pi/pico-w'],
  RASPBERRY_PI_PICO_2: ['raspberry-pi/pico-2', 'raspberry-pi/pico-2-w'],
  RASPBERRY_PI_PICO_2W: ['raspberry-pi/pico-2-w'],
  SEEED_XIAO_RP2040: ['seeed/xiao-rp2040'],
  SEEED_XIAO_RP2350: ['seeed/xiao-rp2350'],
  NUCLEO_F411RE: ['stmicroelectronics/nucleo-f411re'],
  BLUEPILL_F103C8: ['generic/blue-pill-f103c8'],
  BLACKPILL_F411CE: ['weact/black-pill-f411ce'],
  // MicroPython names boards in its own way. What it calls a module can be any board with that chip.
  'Generic ESP32 module': ['espressif/esp32-devkitc-v4', 'doit/esp32-devkit-v1'],
  'Generic ESP32S2 module': ['espressif/esp32-s2-saola-1', 'espressif/esp32-s2-devkitm-1'],
  'Generic ESP32S3 module': ['espressif/esp32-s3-devkitc-1', 'espressif/esp32-s3-devkitm-1'],
  'ESP32C3 module': ['espressif/esp32-c3-devkitm-1', 'generic/esp32-c3-supermini'],
  'ESP32C6 module': ['espressif/esp32-c6-devkitc-1'],
  'ESP module': ['nodemcu/devkit-v1', 'wemos/d1-mini'],
  'Arduino Nano ESP32': ['arduino/nano-esp32'],
  LOLIN_C3_MINI: ['wemos/c3-mini'],
  LOLIN_S2_MINI: ['wemos/s2-mini'],
  LOLIN_S2_PICO: ['wemos/s2-pico'],
  'M5Stack ATOM': ['m5stack/atom-lite'],
  'M5Stack AtomS3 Lite': ['m5stack/atoms3-lite'],
  'Olimex ESP32 ETH': ['olimex/esp32-evb', 'olimex/esp32-poe'],
  FeatherS3: ['unexpected-maker/feathers3'],
  ProS3: ['unexpected-maker/pros3'],
  TinyS3: ['unexpected-maker/tinys3'],
  'Adafruit Feather RP2040': ['adafruit/feather-rp2040'],
  'Adafruit ItsyBitsy RP2040': ['adafruit/itsybitsy-rp2040'],
  'Adafruit QT Py RP2040': ['adafruit/qt-py-rp2040'],
  'Arduino Nano RP2040 Connect': ['arduino/nano-rp2040-connect'],
  'Pimoroni Pico LiPo': ['pimoroni/pico-lipo'],
  'Pimoroni Tiny 2040': ['pimoroni/tiny-2040'],
  'Raspberry Pi Pico': ['raspberry-pi/pico'],
  'Raspberry Pi Pico W': ['raspberry-pi/pico-w'],
  'Raspberry Pi Pico2': ['raspberry-pi/pico-2'],
  'Raspberry Pi Pico 2 W': ['raspberry-pi/pico-2-w'],
  'SparkFun Pro Micro RP2040': ['sparkfun/pro-micro-rp2040'],
  'SparkFun Thing Plus RP2040': ['sparkfun/thing-plus-rp2040'],
  'W5500-EVB-Pico': ['wiznet/w5500-evb-pico'],
};

/** What MicroPython adds to the name of a board: how much memory it has. */
const extras = (name: string): string => name.replace(/ with (?:Octal-)?SPIRAM$| \d+MB$/, '');

/**
 * Boards of the catalogue that this can be, the usual one first. Our own simulated boards say the name of the catalogue.
 * A name comes from outside and may be anything, also `constructor`.
 */
export function boardsNamed(name: string): readonly string[] {
  const said = extras(name);
  return Object.hasOwn(CORE_NAMES, said) ? CORE_NAMES[said]! : name.includes('/') ? [name] : [];
}

const plainName = (chip: string): string => chip.toLowerCase().replace(/[^a-z0-9]/g, '');

function sameChip(chip: string, item: Item): boolean {
  const [said, model] = [plainName(chip), plainName(boardOf(item)?.chip.model ?? '')];
  // An ESP32 is not an ESP32-S3. The others are families: STM32, SAMD, nRF52.
  return !!said && (said.startsWith('esp32') ? said === model : model.includes(said));
}

export interface Match {
  uid: string;
  item: Item;
  /** How well it fits: by its name, only by its chip, or not at all. */
  by: 'name' | 'chip' | 'nothing';
}

/** The boards on the desk, and how well each of them fits the one on the line. */
export const matches = (hello: Hello, project: Project, items: Items): Match[] =>
  project.items.flatMap(({ uid, item: id }) => {
    const item = items.get(id);
    if (!item || item.kind !== 'board' || !boardOf(item)) return [];
    return [{ uid, item, by: boardsNamed(hello.board).includes(id) ? 'name' : sameChip(hello.chip, item) ? 'chip' : 'nothing' }];
  });

/** The board on the desk that it is without doubt. */
export function sureMatch(all: readonly Match[]): Match | undefined {
  for (const by of ['name', 'chip'] as const) {
    const fit = all.filter((m) => m.by === by);
    if (fit.length) return fit.length === 1 ? fit[0] : undefined;
  }
  return undefined;
}

const gpioOf = (words: readonly string[]): number | undefined => {
  for (const word of words) {
    const m = /^(?:GPIO|IO|GP)(\d+)(?:_\d)?$/.exec(word);
    if (m) return Number(m[1]);
  }
  return undefined;
};

/** Pins of the catalogue behind a number in a message. */
export function pinsBehind(item: Item, numbers: string): (n: number) => readonly string[] {
  const board = boardOf(item);
  if (!board) return () => [];
  if (numbers === 'p') {
    // 16 pins to a port: 5 is PA5, 45 is PC13. An Arduino name such as D13 stands with its port name.
    const byPort = new Map([...board.ids.values()].flatMap((ids) => ids.map((id) => [id, ids] as const)));
    return (n) => byPort.get(`P${String.fromCharCode(65 + (n >> 4))}${n & 15}`) ?? [];
  }
  if (numbers !== 'g') return (n) => board.ids.get(n) ?? [];
  const byGpio = new Map<number, string[]>();
  const words = new Map([...item.pins.map((p) => [p.id, [p.id, ...(p.functions ?? [])]] as const), ...(item.internal ?? []).map((id) => [id, [id]] as const)]);
  for (const [id, names] of words) {
    const n = gpioOf(names);
    if (n !== undefined) byGpio.set(n, [...(byGpio.get(n) ?? []), id]);
  }
  // A0 of an ESP8266 has no number of the chip, so it goes by the one of the program. D3 of a Nano ESP32 must not.
  return (n) => byGpio.get(n) ?? (board.ids.get(n) ?? []).filter((id) => gpioOf(words.get(id) ?? [id]) === undefined);
}

// ---- The drawing ----

/** Milliseconds between two drawings. */
const DRAW = 33;
/** Milliseconds of computing for the PWM of one drawing. */
const MOST_WORK = 10;

/** A pin of the board on the desk, and what the real one says about it. */
export interface Hung {
  id: string;
  label: string;
  word: PinWord;
  state: PinState;
}

/**
 * Feeds the drawing with the pins of one real board. Pins are what the board says. Lights of other parts and the
 * flow in the wires are worked out from the outputs of the board, because nobody measures them; no numbers are
 * shown there. No program is simulated.
 */
export class LinkSource implements PinSource {
  readonly kind = 'usb';
  private readonly board: RealBoard;
  private project: Project;
  private items: Items;
  private uid: string;
  private states = new Map<string, PinState>();
  private hangs: Hung[] = [];
  private parts: PinSource | undefined;
  private nets!: Nets;
  private seen = -1;
  /** The outputs that `parts` was worked out from. */
  private outputs = '?';
  /** What the board does to the circuit. The same object until something changes. */
  private does: { hands: AllHands; circuit: Project } | undefined;
  private readonly drawings = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(board: RealBoard, project: Project, items: Items, uid: string) {
    this.board = board;
    this.project = project;
    this.items = items;
    this.uid = uid;
  }

  /** Takes over what changed on the desk. */
  follow(project: Project, items: Items, uid: string): void {
    if (project === this.project && items === this.items && uid === this.uid) return;
    [this.project, this.items, this.uid] = [project, items, uid];
    this.seen = -1;
    this.outputs = '?';
    this.changed();
  }

  /** The board said something. Draws a moment later, so that many messages make one picture. */
  changed(): void {
    if (!this.drawings.size) return;
    this.timer ??= setTimeout(() => {
      this.timer = undefined;
      for (const draw of this.drawings) draw();
    }, DRAW);
  }

  subscribe(changed: () => void): () => void {
    this.drawings.add(changed);
    return () => {
      this.drawings.delete(changed);
      if (this.drawings.size) return;
      clearTimeout(this.timer);
      this.timer = undefined;
    };
  }

  read(uid: string, pin: string): PinState | undefined {
    this.settle();
    if (uid === this.uid) {
      if (pin === 'power') return { on: !!this.board.hello };
      const state = this.states.get(pin);
      if (state) return state;
      // The board works, so its supply is there. How many volts it has, nobody measured.
      return this.pinOf(pin)?.kind === 'rail' ? { on: true } : undefined;
    }
    const worked = this.itemOf(uid)?.kind === 'board' ? undefined : this.parts?.read(uid, pin);
    // A light.
    if (worked?.level !== undefined) return { on: !!worked.on, level: worked.level };
    // The other end of a wire has what the pin of the board has.
    const end = this.nets.of(uid, pin)?.contacts.find((c) => c.placed.uid === this.uid && this.states.has(c.pin.id));
    if (end) return this.states.get(end.pin.id);
    return worked && { on: !!worked.on };
  }

  wire(id: string): number | undefined {
    this.settle();
    return this.parts?.wire?.(id);
  }

  private itemOf = (uid: string): Item | undefined => this.items.get(this.project.items.find((p) => p.uid === uid)?.item ?? '');
  private pinOf = (id: string): Pin | undefined => this.itemOf(this.uid)?.pins.find((p) => p.id === id);

  /** Something other than a breadboard hangs on the pin. */
  private wired = (pin: string): boolean => !!this.nets.of(this.uid, pin)?.contacts.some((c) => c.placed.uid !== this.uid && c.item.category !== 'breadboard');

  private settle(): void {
    if (this.seen === this.board.version) return;
    this.seen = this.board.version;
    this.nets = buildNets(this.project, this.items);
    this.states = new Map();
    this.hangs = [];
    const item = this.itemOf(this.uid);
    const { hello } = this.board;
    if (!item || !hello) return;
    const lamps = new Set(itemLights(item).flatMap(({ signal }) => (signal?.includes(':') ? [signal.slice(signal.indexOf(':') + 1)] : [])));
    const ids = pinsBehind(item, hello.numbers);
    const hands: Record<string, PinHand> = {};
    for (const word of this.board.pins) {
      for (const id of ids(word.n)) {
        const wired = this.wired(id);
        const state = this.stateOf(word, item, id, wired || (word.letter.toUpperCase() === 'X' && lamps.has(id)));
        if (state) this.states.set(id, state);
        if (state && wired && !this.hangs.some((h) => h.word === word)) this.hangs.push({ id, label: this.pinOf(id)?.label ?? id, word, state });
        const hand = wired && handOf(word, item, id);
        if (hand) hands[id] = hand;
      }
    }
    const outputs = JSON.stringify(hands);
    if (outputs === this.outputs) return;
    this.outputs = outputs;
    const all: AllHands = new Map([[this.uid, { pins: hands }]]);
    // Nobody knows what another board on the desk does, or whether it has power. So nothing flows from it.
    const others = this.project.items.filter((p) => p.uid !== this.uid && this.items.get(p.item)?.kind === 'board').map((p) => p.uid);
    const circuit = others.length ? withoutItems(this.project, others) : this.project;
    this.does = { hands: all, circuit: this.does && this.worked === this.project ? this.does.circuit : circuit };
    this.worked = this.project;
    this.parts = powerSource(circuit, this.items, all, this.flow(circuit, all, Object.values(hands).filter(isPulse)));
  }

  /** The pins with something on them, one for each number that the board tells about. */
  get hung(): readonly Hung[] {
    this.settle();
    return this.hangs;
  }

  /** The circuit that the board is compared with, and which board in it this is. */
  get desk(): { project: Project; items: Items; uid: string } {
    return { project: this.project, items: this.items, uid: this.uid };
  }

  /** Volts of a high output. */
  get logic(): number {
    const item = this.itemOf(this.uid);
    return (item && limitOf(item, 'logicVolts')?.value) ?? this.board.hello?.volts ?? 3.3;
  }

  /** The outputs of the board as hands on the circuit, for a robot that it drives. */
  get driven(): { hands: AllHands; circuit: Project } | undefined {
    this.settle();
    return this.does;
  }
  private worked: Project | undefined;

  /** What these outputs do to the circuit. With PWM the mean of two turns, so that a dimmed light is dim. */
  private flow(circuit: Project, all: AllHands, pulses: readonly Pulse[]): Solved {
    const bench = new Bench(circuit, this.items, all);
    const still = bench.rest();
    if (!pulses.length || still.short) return still;
    bench.run(2 / Math.min(...pulses.map((p) => p.hertz)), MOST_WORK);
    return bench.look();
  }

  /** `held`: something holds the pin. An open input reads anything, so it is not shown. */
  private stateOf({ letter, value }: PinWord, item: Item, id: string, held: boolean): PinState | undefined {
    const pin = this.pinOf(id);
    const at = pin ? { pin } : {};
    const logic = limitOf(item, 'logicVolts', at)?.value ?? this.board.hello?.volts;
    const measured = (volts: number): PinState => ({ on: volts >= (limitOf(item, 'inputHighVoltsMin', at)?.value ?? 2), volts });
    switch (letter) {
      case 'O':
        return { on: true, ...(logic !== undefined && { volts: logic }) };
      case 'o':
        return { on: false, volts: 0 };
      case 'P':
        return { on: value > 0, level: Math.sqrt(value / 255), ...(logic !== undefined && { volts: (logic * value) / 255 }) };
      case 'S':
        return { on: value > 0, level: Math.sqrt(value / SERVO_TURN), ...(logic !== undefined && { volts: (logic * value) / SERVO_TURN }) };
      case 'U':
        return { on: true };
      case 'u':
        return { on: false };
      case 'I':
      case 'X':
        return held ? { on: true } : undefined;
      case 'i':
      case 'x':
        return held ? { on: false } : undefined;
      case 'A':
        return held ? measured((value / 4096) * (boardOf(item)?.chip.adcVolts ?? 5)) : undefined;
      case 'V':
        return held ? measured(value / 1000) : undefined;
      // E: a share of a voltage that nobody told.
      default:
        return undefined;
    }
  }
}

/** What the pin does to the circuit. Inputs do nothing to it. */
function handOf({ letter, value }: PinWord, item: Item, id: string): PinHand | undefined {
  if (letter === 'O' || letter === 'X') return 'high';
  if (letter === 'o' || letter === 'x') return 'low';
  if (letter === 'U' || letter === 'u') return 'up';
  const pulse: PinHand | undefined = letter === 'P' ? { duty: value / 255, hertz: pulseHertz(item, id) } : letter === 'S' ? { duty: value / SERVO_TURN, hertz: 1e6 / SERVO_TURN } : undefined;
  if (!isPulse(pulse)) return undefined;
  return pulse.duty <= 0 ? 'low' : pulse.duty >= 1 ? 'high' : pulse;
}

// ---- The line ----

/** Why a port did not open. `cancelled`: the person closed the list of ports. `busy`: another program uses it. `rights`: the computer keeps it for itself. `board`: the port is open, but the board does not do what is asked; the words say what is wrong. */
export type OpenTrouble = 'cancelled' | 'busy' | 'blocked' | 'rights' | 'board';

export class LineError extends Error {
  readonly why: OpenTrouble;
  readonly words: readonly Text[];
  constructor(why: OpenTrouble, words: readonly Text[] = []) {
    super(why);
    [this.why, this.words] = [why, words];
  }
}

/** What carries the bytes: a USB port, or a board that a test plays. */
export interface Transport {
  /** There is no cable: no speed to choose, and only the pins come over it. */
  readonly air?: true;
  /** The board has MicroPython, which has one speed. `empty`: and no program. */
  readonly python?: true;
  readonly empty?: boolean;
  /** Lets the person choose where there is a choice. `gone` is called when the line ends by itself. */
  open(heard: (bytes: Uint8Array) => void, gone: () => void, speed: number): Promise<void>;
  /** Goes on at another speed. The person does not have to choose again. */
  setSpeed(speed: number): Promise<void>;
  send(words: string): Promise<void>;
  write(bytes: Uint8Array): Promise<void>;
  /** The two wires with which a board starts again. */
  setSignals(signals: Signals): Promise<void>;
  close(): Promise<void>;
}

/** What Coff.dev needs of the Web Serial interface of a browser. */
export interface SerialPortLike {
  readonly readable: ReadableStream<Uint8Array> | null;
  readonly writable: WritableStream<Uint8Array> | null;
  open(how: { baudRate: number; bufferSize?: number }): Promise<void>;
  setSignals(signals: { dataTerminalReady?: boolean; requestToSend?: boolean }): Promise<void>;
  close(): Promise<void>;
  getInfo?(): { usbVendorId?: number; usbProductId?: number };
}
export interface SerialLike {
  requestPort(): Promise<SerialPortLike>;
}

/** The speed that a program on the desk asks for. */
export function speedIn(project: Project): number {
  const said = Number(project.items.flatMap(({ code = '', files = [] }) => [code, ...files.map((f) => f.text)]).map((text) => /\bSerial\.begin\(\s*(\d+)/.exec(text)?.[1]).find(Boolean));
  return SPEEDS.some((s) => s === said) ? said : BAUD;
}

/** The serial ports of this browser. Undefined where it has none. */
export const browserSerial = (): SerialLike | undefined => (globalThis.navigator as { serial?: SerialLike } | undefined)?.serial;

/** The browser shows its list of ports, and the person chooses one. */
export async function choosePort(serial: SerialLike): Promise<SerialPortLike> {
  try {
    return await serial.requestPort();
  } catch (e) {
    throw new LineError((e as Error).name === 'NotFoundError' ? 'cancelled' : 'blocked');
  }
}

/** Damaged pieces one after the other before the line counts as gone. */
const PATIENCE = 40;

/** A port of this computer through the browser. The browser asks which one, and only after a click. */
export class UsbTransport implements Transport {
  private readonly serial: SerialLike;
  private port: SerialPortLike | undefined;
  private reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  private writer: WritableStreamDefaultWriter<Uint8Array> | undefined;
  private reading: Promise<void> | undefined;
  private closing = false;
  private heard: (bytes: Uint8Array) => void = () => undefined;
  private gone: () => void = () => undefined;

  /** `port`: the person has chosen it already. */
  constructor(serial: SerialLike, port?: SerialPortLike) {
    [this.serial, this.port] = [serial, port];
  }

  async open(heard: (bytes: Uint8Array) => void, gone: () => void, speed: number): Promise<void> {
    [this.heard, this.gone] = [heard, gone];
    this.port ??= await choosePort(this.serial);
    this.closing = false;
    await this.begin(this.port, speed);
  }

  /** A browser has to open the port again for this. */
  async setSpeed(speed: number): Promise<void> {
    const { port } = this;
    if (!port || this.closing) return;
    await this.close();
    this.closing = false;
    await this.begin(port, speed);
  }

  async setSignals({ dtr, rts }: Signals): Promise<void> {
    await this.port?.setSignals({ ...(dtr !== undefined && { dataTerminalReady: dtr }), ...(rts !== undefined && { requestToSend: rts }) });
  }

  private async begin(port: SerialPortLike, speed: number): Promise<void> {
    try {
      await port.open({ baudRate: speed, bufferSize: 16_384 });
    } catch {
      throw new LineError('busy');
    }
    // Two wires of the port switch an ESP32 off when only one of them is on. Boards with USB of their own send only when the first one is on.
    await port.setSignals({ dataTerminalReady: true, requestToSend: true }).catch(() => undefined);
    this.reading = this.listen(port).then(() => {
      if (!this.closing) this.gone();
    });
  }

  private async listen(port: SerialPortLike): Promise<void> {
    // A damaged byte ends the stream but not the line: the port gives a new stream. When the cable is out, it gives none.
    for (let failed = 0; !this.closing && port.readable && failed < PATIENCE; ) {
      const reader = (this.reader = port.readable.getReader());
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          failed = 0;
          this.heard(value);
        }
      } catch {
        failed++;
        await new Promise((go) => setTimeout(go, 20));
      } finally {
        reader.releaseLock();
      }
    }
  }

  send(words: string): Promise<void> {
    return this.write(new TextEncoder().encode(words));
  }

  async write(bytes: Uint8Array): Promise<void> {
    const writer = (this.writer = this.port?.writable?.getWriter());
    try {
      await writer?.write(bytes);
    } finally {
      writer?.releaseLock();
    }
  }

  async close(): Promise<void> {
    this.closing = true;
    // What the board did not take is thrown away. The browser closes no port while something still wants to go out.
    await this.writer?.abort().catch(() => undefined);
    this.writer?.releaseLock();
    await this.reader?.cancel().catch(() => undefined);
    await this.reading;
    await this.port?.close().catch(() => undefined);
  }
}

/** A line without a cable, for tests. The test plays the board. */
export class PlayedTransport implements Transport {
  sent = '';
  opened = false;
  speed = 0;
  /** Set it, and the next `open` fails. */
  trouble: OpenTrouble | undefined;
  private heard: ((bytes: Uint8Array) => void) | undefined;
  private gone: (() => void) | undefined;

  async open(heard: (bytes: Uint8Array) => void, gone: () => void, speed: number): Promise<void> {
    if (this.trouble) throw new LineError(this.trouble);
    [this.heard, this.gone, this.opened, this.speed] = [heard, gone, true, speed];
  }
  async setSpeed(speed: number): Promise<void> {
    if (this.trouble) throw new LineError(this.trouble);
    this.speed = speed;
  }
  async send(words: string): Promise<void> {
    this.sent += words;
  }
  async write(bytes: Uint8Array): Promise<void> {
    this.sent += new TextDecoder().decode(bytes);
  }
  async setSignals(): Promise<void> {}
  async close(): Promise<void> {
    this.opened = false;
    this.heard = undefined;
  }
  /** The board sends this. */
  play(bytes: Uint8Array | string): void {
    this.heard?.(typeof bytes === 'string' ? new TextEncoder().encode(bytes) : bytes);
  }
  /** Somebody pulls the cable out. */
  pull(): void {
    this.opened = false;
    this.gone?.();
  }
}

// ---- The connection ----

/** Milliseconds until the board is asked who it is, between two questions, and until a reason is shown. */
const ASK = 2500;
const AGAIN = 2000;
const WONDER = 5000;
const LOOK = 250;
const QUESTION = '\x02?\n';
/** Milliseconds that one speed gets when the right one is looked for. An Uno starts again each time, which takes two seconds. */
const TRY = 4500;
/** Signs of text that show whether a speed is the right one. */
const ENOUGH = 24;
/** A board with MicroPython takes a line only with both signs at its end. */
const PROMPT = /^>>> |MicroPython v/m;

/** Why nothing came that could be read. */
export type Reason = 'nothing' | 'text' | 'noise' | 'newer';

/** The connection to a real board. It lives as long as the page, so it stays when the person looks at another screen. */
export class Link {
  /** off: no line. opening: the person chooses a port. waiting: nothing readable came yet. on: the board talks. */
  phase: 'off' | 'opening' | 'waiting' | 'on' = 'off';
  /** Why it is off. `gone`: the cable is out. */
  trouble: OpenTrouble | 'gone' | undefined;
  /** What a board said that did not want to, for the trouble `board`. */
  words: readonly Text[] = [];
  reason: Reason | undefined;
  /** The board said something, but not lately. */
  silent = false;
  board = new RealBoard();
  /** Signs a second on the line, ten bits each. */
  speed = BAUD;
  /** It tries one speed after the other. */
  seeking = false;
  /** The board came over the network, not over the cable. */
  air = false;
  /** The board has MicroPython. `empty`: and no main.py. */
  python = false;
  empty = false;
  /** The board on the desk that the person chose. */
  chosen: string | undefined;
  /** Another number after each change. */
  version = 0;
  private readonly now: () => number;
  private transport: Transport | undefined;
  private since = 0;
  private asked = 0;
  private timer: ReturnType<typeof setInterval> | undefined;
  private readonly listeners = new Set<() => void>();
  private readonly ears = new Set<() => void>();

  constructor(now: () => number = () => performance.now()) {
    this.now = now;
  }

  /** For the page. Not called for each message. */
  readonly subscribe = (changed: () => void): (() => void) => {
    this.listeners.add(changed);
    return () => this.listeners.delete(changed);
  };

  /** For the drawing: called for each piece that came in. */
  listen(heard: () => void): () => void {
    this.ears.add(heard);
    return () => this.ears.delete(heard);
  }

  async connect(transport: Transport, speed = BAUD): Promise<void> {
    if (this.phase !== 'off') return;
    this.speed = speed;
    [this.air, this.python, this.empty, this.words] = [!!transport.air, !!transport.python, false, []];
    [this.phase, this.trouble, this.reason, this.silent, this.chosen, this.board] = ['opening', undefined, undefined, false, undefined, new RealBoard()];
    this.tell();
    this.transport = transport;
    try {
      await transport.open(
        (bytes) => {
          this.board.hear(bytes, this.now());
          for (const ear of this.ears) ear();
        },
        () => void this.end(transport, 'gone'),
        speed,
      );
    } catch (e) {
      this.transport = undefined;
      this.phase = 'off';
      [this.trouble, this.words] = e instanceof LineError ? [e.why, e.words] : ['blocked', []];
      return this.tell();
    }
    // The cable may be out again already.
    if (this.transport !== transport) return;
    this.phase = 'waiting';
    this.empty = !!transport.empty;
    this.since = this.asked = this.now();
    this.timer = setInterval(() => this.look(), LOOK);
    this.look();
  }

  /** Listens at another speed. What came at the old one is of no use any more. */
  async setSpeed(speed: number): Promise<void> {
    this.seeking = false;
    await this.change(speed);
  }

  private async change(speed: number): Promise<void> {
    const { transport } = this;
    if (!transport || this.phase === 'opening') return;
    this.speed = speed;
    [this.phase, this.reason, this.silent, this.board] = ['waiting', undefined, false, new RealBoard()];
    this.tell();
    try {
      await transport.setSpeed(speed);
    } catch {
      return this.end(transport, 'gone');
    }
    // What was still on its way came at the old speed.
    this.board = new RealBoard();
    this.since = this.asked = this.now();
    this.look();
  }

  /** Tries the usual speeds until the board can be read. Goes back to the first one when none fits. */
  async seek(): Promise<void> {
    if (this.seeking || !this.transport) return;
    const first = this.speed;
    this.seeking = true;
    for (const speed of [...USUAL.filter((s) => s !== first), first]) {
      await this.change(speed);
      if (speed === first) break;
      while (this.seeking && this.transport && this.speed === speed && this.now() - this.since < TRY && this.board.frames.signs < ENOUGH) await new Promise((go) => setTimeout(go, LOOK));
      // Somebody chose a speed or pulled the cable out.
      if (!this.seeking || !this.transport) return;
      if (this.readable) break;
    }
    this.seeking = false;
    this.look();
  }

  /** What comes in is text, not noise. */
  private get readable(): boolean {
    const { signs, strange } = this.board.frames;
    return !!this.board.hello || (signs > 0 && strange <= signs * 0.1);
  }

  /** Looks at what came in and says so on the page. */
  look(): void {
    if (!this.transport) return;
    const { board } = this;
    const now = this.now();
    if (board.hello) this.phase = 'on';
    this.silent = board.silent(now);
    if (this.phase === 'waiting') {
      if (now - this.since > ASK && now - this.asked > AGAIN) {
        this.asked = now;
        this.transport.send(QUESTION).catch(() => undefined);
      }
      const { bytes, newer } = board.frames;
      this.reason = newer ? 'newer' : now - this.since < WONDER && !(this.readable && board.frames.signs >= ENOUGH) ? undefined : !bytes ? 'nothing' : this.readable ? 'text' : 'noise';
    } else this.reason = undefined;
    this.tell();
  }

  disconnect = (): Promise<void> => this.end(this.transport, undefined);

  private async end(transport: Transport | undefined, why: 'gone' | undefined): Promise<void> {
    if (!transport || transport !== this.transport) return;
    clearInterval(this.timer);
    this.seeking = false;
    this.transport = undefined;
    this.phase = 'off';
    this.trouble = why;
    this.tell();
    await transport.close();
  }

  /** Writes to the program on the board, as the serial monitor does. */
  send(line: string): void {
    // The first byte of a question would be taken by the library.
    this.transport?.send(`${line.replaceAll('\x02', '')}${PROMPT.test(this.board.text) ? '\r\n' : '\n'}`).catch(() => undefined);
  }

  choose(uid: string | undefined): void {
    this.chosen = uid;
    this.tell();
  }

  clear(): void {
    this.board.clear();
    this.tell();
  }

  private tell(): void {
    this.version++;
    for (const changed of this.listeners) changed();
  }
}

/** The one connection of this page. */
export const link = new Link();

// ---- The library as a ZIP file ----

/** Files of the library by their place in the archive. They come with the app, so this works without the internet. */
export function libraryFiles(): Map<string, string> {
  const files = import.meta.glob<string>('../../../firmware/coff-link/**/*', { query: '?raw', import: 'default', eager: true });
  const list = Object.entries(files).map(([path, words]) => [path.slice(path.indexOf('coff-link/') + 10), words] as const);
  return new Map([...list, ['LICENSE-MIT', mit] as const, ['LICENSE-APACHE', apache] as const].sort(([a], [b]) => (a < b ? -1 : 1)).map(([path, words]) => [`CoffLink/${path}`, words]));
}
