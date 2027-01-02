import { chipsAboard, chipsBeside, colorLight, isDevice, limitOf, propOf, suppliesOf, titleOf, type Item, type Pin, type PropValues, type SenseName, type Text } from '@coff/catalog';
import { isFlat, isPulse, nameOf, type Bench, type End, type Frame, type OwnPins, type Picture, type PinHand, type Placed, type Swing } from '@coff/project';
import type { Board } from './board.ts';
import { Canvas, pinWith, type Contact, type Device, type Site } from './devices/device.ts';
import { Dht } from './devices/climate-dht.ts';
import { kindOf } from './devices/index.ts';
import { OwnChip, sameInside, without } from './devices/own.ts';
import { SdCard } from './devices/store-card.ts';
import { stock } from './devices/store-files.ts';
import { stockPart } from './devices/store-kept.ts';
import type { Engine, Program } from './engine.ts';
import { mixed, type I2cPeer, type Open, type Seat, type SpiPeer, type SpiSeat } from './peers.ts';
import { sampleBytes, wireBytes } from './sound.ts';
import { Tap, type Head, type Message, type Slot } from './tap.ts';
import { Ear, PLAIN, through, type Format } from './uart.ts';

/** Pins that carry SPI. `select`: given when the library selects the part itself for this one exchange. */
export interface SpiLines {
  clock: number;
  out?: number | undefined;
  in?: number | undefined;
  select?: number | undefined;
  /** How the clock runs, 0 to 3, where the program says so. Only another board minds. */
  mode?: number;
}

/** Pins that carry digital sound. Without `word` it is PDM, where a single line goes with the clock. */
export interface SoundLines {
  clock: number;
  word?: number | undefined;
  out?: number | undefined;
  in?: number | undefined;
}

/** The parts that a program can talk to. Fast lines are not worked out as volts: the bytes go straight to the part. */
export interface Bus {
  /** I2C: bytes for an address. 0: they arrived, 2: nobody answers, 3: the part refuses them. `hertz` is only for people who listen, here and below. */
  send(data: number, clock: number, address: number, bytes: readonly number[], hertz?: number): 0 | 2 | 3;
  /** I2C: asks an address for bytes. Undefined when nobody answers. */
  ask(data: number, clock: number, address: number, count: number, hertz?: number, open?: Open): number[] | undefined;
  /** I2C: somebody answers at this address, and a message for it begins. For programs that work the wires byte by byte; `send` ends the message. */
  there?(data: number, clock: number, address: number): boolean;
  /** The next byte of such a message, for a part that answers at each byte. False: it refuses it. */
  put?(byte: number): boolean;
  /** The end of an open reading: so many bytes were really taken. */
  took?(count: number): void;
  /** SPI: sends bytes to everything that is selected and gives back what comes in meanwhile. */
  swap(lines: SpiLines, bytes: ArrayLike<number>, hertz?: number): number[];
  /** SPI: bytes of a picture that went to these parts directly. */
  pass?(lines: SpiLines, to: readonly Device[], count: number, hertz: number): void;
  /** For people who listen. I2C: the program keeps the lines after this message, so no STOP comes. */
  stays?(): void;
  /** One-wire: a signal that began so many microseconds ago. */
  slot?(pin: number, what: Slot, lasts: number): void;
  /** DHT11 and DHT22: the board let go of the line so many microseconds ago, and these bytes came back. None: nobody answered. */
  humid?(pin: number, bytes: readonly number[], ago: number): void;
  /** Lights with a chip in each of them: the bytes go as long and short pulses, 800 000 in a second. */
  shines?(pin: number, bytes: ArrayLike<number>): void;
  /** I2C: another board can call this program from now on. Undefined: not any more. */
  answer?(data: number, clock: number, peer: I2cPeer | undefined): void;
  /** Microseconds for which a called board kept the clock line down in the last exchange, because its program was not ready. */
  held?: number;
  /** The board that was called last is still at it: asks again for what `send` or `ask` would have given. */
  late?: (() => number[] | undefined) | undefined;
  /** SPI: this program listens to the clock of another board from now on. Undefined: not any more. */
  follow?(pins: SpiSeat, peer: SpiPeer | undefined): void;
  /** Digital sound for the parts on these lines: samples from -1 to 1 for both sides. The first one starts in `later` seconds. */
  sound?(lines: SoundLines, left: Float32Array, right: Float32Array, rate: number, later: number, bits?: number): void;
  /** What microphones on these lines gave, from `ago` seconds ago on. A side on which nobody speaks is missing. */
  record?(lines: SoundLines, count: number, rate: number, ago: number, bits?: number): { left?: Float32Array; right?: Float32Array };
  /** Parts with power on the wire of a pin. */
  at(pin: number): readonly Contact[];
  /** Something hangs on the wire of a pin. */
  wired(pin: number): boolean;
  /** A chip made of gates, such as a shift register, has its clock on the wire of a pin. It sees single bits and no messages. */
  gates?(pin: number): boolean;
  /** SPI: does this for those chips only. The parts that understand messages have got their bytes and must not count the edges too. */
  alone?(work: () => void): void;
  /** Serial line: the pin listens from now on. `room`: bytes that wait for the program at most. */
  listen(pin: number, baud: number, room: number, format?: Format): Ear;
  /** Serial line: says so when a part hangs on these two pins the wrong way round. */
  crossed?(receive: number, send: number): void;
  /** Serial line: the pin does not listen any more. */
  leave(pin: number): void;
  /** Serial line: somebody writes to the program by hand, over the line on which it sends with this pin. */
  type?(send: string, bytes: string): void;
  /** Something next to the program reads this pin by itself, so it needs the levels and not only the bytes. */
  watch?(pin: number): void;
  /** Nothing came at this pin. A part at its other end may know why, and tells the person. Gives whether one did. */
  silent?(pin: number): boolean;
  /** Serial line: sends bytes over a pin, one after the other. The first one starts in `later` seconds. */
  say(pin: number, bytes: string, baud: number, later: number, format?: Format): void;
}

/** What a serial line of a board has sent, for whoever looks at it. */
export interface Sent {
  /** The pin it left from. */
  pin: string;
  /** The last of it. */
  readonly bytes: string;
  baud: number;
  /** Boards and parts that listen at the other end. */
  to: readonly string[];
  /** The pin of the same line on which the program listens, when nobody else sends there: whoever looks can write to it. */
  into?: string | undefined;
}
/** Letters of a line that are kept. */
const KEEP = 20_000;

/** Keeps what a line has sent, without putting a long text together for every letter. */
class Sending implements Sent {
  readonly pin: string;
  baud = 0;
  to: readonly string[] = [];
  /** One of them is a board. */
  board = false;
  private said = '';

  constructor(pin: string) {
    this.pin = pin;
  }
  get bytes(): string {
    return this.said.slice(-KEEP);
  }
  add(bytes: string): void {
    this.said += bytes;
    if (this.said.length > 2 * KEEP) this.said = this.bytes;
  }
}

/** Seconds that a board waits right away for the program of another one. After that both go on side by side. */
const PATIENCE = 0.02;
/** Microseconds after its start in which a board may not have come to its Wire.begin yet. */
const SOON = 2e5;
/** A board with a program, as others on the same wires find it. */
interface Speaker {
  uid: string;
  hands: ReadonlyMap<string, PinHand>;
  /** Second of the circuit up to which its program ran. */
  at: number;
  machine: Engine;
  held: boolean;
  paused: boolean;
  program: Program;
  /** What works next to its program comes up to this second. */
  aside(until: number): void;
}

/** Volts that surely count as 1 where the maker names no level. */
const HIGH_VOLTS = 1.5;
/** Seconds between two looks at the supply of a part. */
const LOOK = 1e-3;

/** The surroundings of one chip. */
class Place implements Site {
  readonly uid: string;
  /** The part or the board on the desk that it belongs to. */
  readonly home: string;
  readonly item: Item;
  props: PropValues | undefined;
  /** What programs do with its pins: the share of the time they are 1. */
  readonly told = new Map<string, number>();
  on = false;
  looked = -1;
  protected readonly wiring: Wiring;
  private readonly ground: string | undefined;

  constructor(wiring: Wiring, uid: string, item: Item, props: PropValues | undefined, home = uid) {
    this.wiring = wiring;
    this.uid = uid;
    this.home = home;
    this.item = item;
    this.props = props;
    this.ground = item.pins.find((p) => p.kind === 'ground' && wiring.bench.wired(home, p.id))?.id;
  }

  now = (): number => Math.max(this.wiring.now, this.wiring.bench.time);
  world = (): number => this.wiring.clock();
  sense = (id: SenseName): number => this.wiring.bench.sense(this.home, id);
  fingers = (id: SenseName): readonly number[] => this.wiring.bench.fingers(this.home, id);
  eye = () => this.wiring.bench.eye(this.home);
  turns = (): number => (this.wiring.bench.project.items.find((p) => p.uid === this.home)?.rot ?? 0) / 90;
  finger = (): readonly [x: number, y: number] | undefined => this.wiring.bench.finger(this.home);
  load(amps: number): void {
    // The number of a part with several chips holds for all of them.
    if (this.uid === this.home) this.wiring.bench.load(this.uid, amps);
  }
  volts = (pin: string): number | undefined => (this.ground === undefined ? undefined : this.wiring.bench.probe(this.home, pin, this.ground));

  level(pin: string): number | undefined {
    const told = this.told.get(pin);
    if (told !== undefined) return told;
    const volts = this.volts(pin);
    if (volts === undefined) return undefined;
    const p = this.item.pins.find((x) => x.id === pin);
    return volts >= (limitOf(this.item, 'inputHighVoltsMin', p ? { pin: p } : {})?.value ?? HIGH_VOLTS) ? 1 : 0;
  }

  drive(pin: string, hand: PinHand | undefined, volts?: number): void {
    this.wiring.bench.drive(this.home, pin, hand, volts);
    if (this.wiring.part(this.uid)?.leads) this.wiring.pass(this.home, pin, hand);
  }

  slide(share: number, which?: number): void {
    this.wiring.bench.slide(this.home, share, which);
  }

  swing(pin: string, wave: (Swing & { ohms: number }) | undefined): void {
    this.wiring.bench.swing(this.home, pin, wave);
  }

  play(pin: string, steps: readonly (readonly [after: number, hand: PinHand | undefined])[] | undefined): void {
    this.wiring.bench.play(this.home, pin, steps);
  }

  scan = (frame: Frame): number | undefined => this.wiring.bench.scan(this.home, frame);

  others(pin: string): readonly Contact[] {
    return this.wiring.contacts(this.home, pin);
  }

  say(pin: string, bytes: string, baud: number, at = this.now()): void {
    this.wiring.say(this.home, pin, bytes, baud, at);
  }

  own = (): OwnPins | undefined => this.wiring.bench.own(this.uid);
  catchUp(): void {
    const more = this.wiring.now - this.wiring.bench.time;
    if (more > 1e-9) this.wiring.bench.run(more);
  }

  crystal(a: string, b: string): number | undefined {
    const { bench } = this.wiring;
    const other = bench.reach(this.home, b);
    for (const [uid, id] of bench.reach(this.home, a)) {
      const placed = bench.project.items.find((p) => p.uid === uid);
      const works = placed && bench.items.get(placed.item)?.works;
      if (works?.as === 'crystal' && other.some(([u, i]) => u === uid && i !== id)) return works.hertz;
    }
    return undefined;
  }

  near<T extends Device>(kind: abstract new (...values: never[]) => T): T[] {
    return [...this.wiring.all()].flatMap(({ device, on }) => (on && device instanceof kind ? [device] : []));
  }

  /** Whether the supply is high enough to work. */
  get fed(): boolean {
    // The circuit itself switches a chip on that a person wrote.
    if (this.item.own) {
      this.own()?.settle();
      return this.own()?.on ?? false;
    }
    if (!this.ground || this.volts(this.ground) === undefined) return false;
    const { needed, spare } = suppliesOf(this.item);
    if (needed.length && needed.every(this.high)) return true;
    // One line of power may also come in at another pin, or from behind the regulator.
    return needed.length < 2 && this.item.pins.some((p) => (p.kind === 'rail' || (spare.includes(p) && !p.limits)) && this.high(p));
  }
  private high = (p: Pin): boolean => {
    const least = this.least(p);
    return (this.volts(p.id) ?? 0) >= 0.88 * Math.min(least, p.volts ?? least);
  };
  private least = (p: Pin): number => limitOf(this.item, 'supplyVoltsMin', { pin: p })?.value ?? 2.5;

  /** The power pin for want of which it does not work, and what is there instead. */
  get lacks(): { pin: string; volts: number; least: number } | undefined {
    const pin = suppliesOf(this.item).needed.find((p) => !this.high(p));
    return pin && { pin: pin.label ?? pin.id, volts: this.volts(pin.id) ?? 0, least: this.least(pin) };
  }
}

/** Something that is soldered on a board: its colour light or a chip that its program talks to. */
interface Own {
  item: Item;
  /** Its legs, by the pins of the board they are joined to. */
  legs: ReadonlyMap<string, string>;
  /** The pin that gives it power. */
  feeds: { by: string; at: 0 | 1; starts?: true } | undefined;
  /** It makes lights of the board shine, so that they are asked for by the name of the board. */
  light: boolean;
  /** How far its glass is turned. */
  turned: number;
}
const owns = new WeakMap<Item, readonly Own[]>();
function ownsOf(board: Item): readonly Own[] {
  let known = owns.get(board);
  if (!known) {
    const light = colorLight(board);
    const { i2c: _, contacts: __, aboard: ___, ...rest } = board;
    const pin = (id: string): [string, string] => [id, id];
    const lamp = light && {
      item: { ...rest, drawing: [light.shape, ...board.drawing.filter((s) => s.use === 'rgb-led' && String((s as { light?: string }).light).startsWith('light:'))], works: { as: light.clock === undefined ? 'ws2812' : 'apa102', pins: { data: light.data, ...(light.clock !== undefined && { clock: light.clock }) }, source: '', where: '' } } as Item,
      legs: new Map([pin(light.data), ...(light.clock === undefined ? [] : [pin(light.clock)]), ...(light.feeds === undefined ? [] : [pin(light.feeds)])]),
      feeds: light.feeds === undefined ? undefined : ({ by: light.feeds, at: 1 } as const),
      light: true,
      turned: 0,
    };
    // Those that drive motors and relays are part of the circuit.
    const chips = chipsAboard(board).filter((c) => isDevice(c.works)).map(({ item, legs, lights, switched, turned = 0 }) => ({
      item,
      legs: new Map([...Object.entries(legs).map(([leg, id]): [string, string] => [id, leg]), ...(switched ? [pin(switched.by)] : [])]),
      feeds: switched,
      light: lights !== undefined,
      turned,
    }));
    owns.set(board, (known = [...(lamp ? [lamp] : []), ...chips]));
  }
  return known;
}

/** Something on a board. It has power as long as its board has some, and what the person does around the board reaches it. */
class Aboard extends Place {
  readonly chip: Own;
  private readonly zero: string | undefined;
  private readonly plus: number;
  constructor(wiring: Wiring, uid: string, home: string, board: Item, own: Own) {
    super(wiring, uid, own.item, undefined, home);
    this.chip = own;
    this.zero = board.pins.find((p) => p.kind === 'ground')?.id;
    this.plus = limitOf(board, 'logicVolts')?.value ?? 3.3;
  }
  /** The pin of the board that a leg is joined to. */
  at = (leg: string): string | undefined => [...this.chip.legs].find(([, l]) => l === leg)?.[0];

  override sense = (id: SenseName): number => this.wiring.bench.sense(this.home, id);
  override finger = (): readonly [x: number, y: number] | undefined => back(this.wiring.bench.finger(this.home), this.chip.turned);
  override volts = (leg: string): number | undefined => {
    if (leg === 'GND') return 0;
    if (leg === 'VCC') return this.plus;
    const told = this.told.get(leg);
    const pin = this.at(leg);
    return told !== undefined ? told * this.plus : pin === undefined || this.zero === undefined ? undefined : this.wiring.bench.probe(this.home, pin, this.zero);
  };
  /** Its current is part of what the board needs. */
  override load(): void {}
  override drive(leg: string, hand: PinHand | undefined): void {
    const pin = this.at(leg);
    if (pin !== undefined) this.wiring.solder(this.home, pin, hand);
  }
  gives(leg: string, volts: () => number): void {
    const pin = this.at(leg);
    if (pin !== undefined) this.wiring.solder(this.home, pin, volts);
  }
  override others = (leg: string): readonly Contact[] => this.wiring.contacts(this.home, this.at(leg) ?? '').filter((c) => c.device.site.uid !== this.uid || c.pin !== leg);
  override say(): void {}
  override get fed(): boolean {
    const { feeds } = this.chip;
    if (!feeds) return true;
    const told = this.told.get(this.chip.legs.get(feeds.by)!);
    return told === undefined ? feeds.starts === true : told > 0.5 === (feeds.at === 1);
  }
}

/** A place on a turned glass as the chip behind it counts. */
function back(at: readonly [x: number, y: number] | undefined, turned: number): readonly [x: number, y: number] | undefined {
  if (!at) return undefined;
  const [x, y] = at;
  return turned === 90 ? [y, 1 - x] : turned === 180 ? [1 - x, 1 - y] : turned === 270 ? [1 - y, x] : at;
}

/** Pictures on glass that lies turned on its board. */
const turnedOnes = new WeakMap<Picture, { version: number; canvas: Canvas }>();
function lying(picture: Picture | undefined, turned: number): Picture | undefined {
  if (!picture || !turned) return picture;
  const { width, height } = picture;
  let known = turnedOnes.get(picture);
  if (!known) turnedOnes.set(picture, (known = { version: NaN, canvas: turned === 180 ? new Canvas(width, height) : new Canvas(height, width) }));
  if (known.version === picture.version) return known.canvas;
  known.version = picture.version;
  const { canvas } = known;
  const [from, to] = [picture, canvas].map(({ pixels: p }) => new Uint32Array(p.buffer, p.byteOffset, p.length / 4)) as [Uint32Array, Uint32Array];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const [u, v] = turned === 90 ? [height - 1 - y, x] : turned === 180 ? [width - 1 - x, height - 1 - y] : [y, width - 1 - x];
      to[v * canvas.width + u] = from[y * width + x]!;
    }
  canvas.version++;
  return canvas;
}

/** Everything on the desk that understands messages, and who is connected with whom. */
export class Wiring {
  bench: Bench;
  /** Second at which the program is that talks right now. It may be ahead of the circuit. */
  now = 0;
  /** Somebody who writes down what is said. */
  tap: Tap | undefined;
  readonly places = new Map<string, { place: Place; device: Device }>();
  private readonly known = new Map<string, Contact[]>();
  /** What is soldered on each board: the names of its places. */
  private readonly aboard = new Map<string, string[]>();
  /** The names of all chips of a part that has more than one. */
  private readonly teams = new Map<string, readonly string[]>();
  /** Pins of boards that a chip on them holds. */
  private readonly soldered = new Map<string, PinHand | (() => number)>();
  private version = -1;
  private readonly speakers: () => Iterable<Speaker>;
  readonly clock: () => number;

  /** `speakers`: the boards with a program and what they do with their pins. `clock`: seconds since 1970. */
  constructor(bench: Bench, speakers: () => Iterable<Speaker>, clock = () => Date.now() / 1000) {
    this.bench = bench;
    this.speakers = speakers;
    this.clock = clock;
    this.move(bench);
  }

  /** The circuit was changed. Parts that are still there keep what they know. */
  move(bench: Bench): void {
    this.bench = bench;
    const old = new Map(this.places);
    this.places.clear();
    this.aboard.clear();
    this.teams.clear();
    this.passed.clear();
    for (const placed of bench.project.items) {
      const item = bench.items.get(placed.item);
      if (!item) continue;
      const own = ownsOf(item);
      if (!own.length) this.put(new Place(this, placed.uid, item, placed.props), placed, old);
      const more = chipsBeside(item).map((chip, i) => new Place(this, `${placed.uid}/${i + 1}`, chip, placed.props, placed.uid));
      for (const place of more) this.put(place, placed, old);
      if (more.length) this.teams.set(placed.uid, [placed.uid, ...more.map((p) => p.uid)].filter((uid) => this.places.has(uid)));
      for (const [i, chip] of own.entries()) {
        const place = new Aboard(this, chip.light || chip.item.works?.as === 'board-matrix' ? placed.uid : `${placed.uid}/${i}`, placed.uid, item, chip);
        this.put(place, placed, old);
        if (this.places.has(place.uid)) this.aboard.set(placed.uid, [...(this.aboard.get(placed.uid) ?? []), place.uid]);
      }
    }
    this.version = -1;
    for (const { place, device } of this.places.values()) {
      device.relaid?.();
      if (device.hum) bench.voices.set(this.homeOf(place.uid), () => (this.device(place.uid) ? device.hum!() : undefined));
    }
  }

  /** Gives a place the chip that belongs there: the one that was there before, or a new one. */
  private put(place: Place, { stored, keeps, kept }: Placed, old: ReadonlyMap<string, { place: Place; device: Device }>): void {
    const { uid, item } = place;
    const Kind = kindOf(item);
    if (!Kind) return;
    const before = old.get(uid);
    if (before && (before.place.item === item || sameInside(before.place.item, item))) {
      place.on = before.place.on;
      const { device } = before;
      (device as { site: Site }).site = place;
      this.places.set(uid, { place, device });
      return;
    }
    const device = new Kind(place);
    if ((place.home === uid && !(place instanceof Aboard)) || device instanceof SdCard) {
      stock(device, stored);
      if (keeps && kept) stockPart(device, kept, this.clock());
    }
    this.places.set(uid, { place, device });
  }

  /** The chips of a part, or the names under which this one is known. */
  team = (uid: string): readonly string[] => this.teams.get(uid) ?? (this.places.has(uid) ? [uid] : []);

  /** Chips that a person wrote. They also work in a circuit without any board. */
  *chips(): Generator<OwnChip, void> {
    for (const { device } of this.places.values()) if (device instanceof OwnChip) yield device;
  }

  /** The memory card in the slot of a board. */
  slot(uid: string): SdCard | undefined {
    for (const key of this.aboard.get(uid) ?? []) {
      const { device } = this.places.get(key)!;
      if (device instanceof SdCard) return device;
    }
    return undefined;
  }

  /** The part, as long as it has power. */
  device(uid: string): Device | undefined {
    const entry = this.places.get(uid);
    return entry && this.awake(entry) ? entry.device : undefined;
  }

  /** The part, whether it has power or not. */
  part = (uid: string): Device | undefined => this.places.get(uid)?.device;

  /** What its display shows. */
  picture(uid: string): Picture | undefined {
    return this.shown(uid, (key) => {
      const device = this.device(key);
      return device ? device.picture() : this.places.get(key)?.device.remains();
    });
  }

  /** What people still see on its display when the power is gone. */
  remains = (uid: string): Picture | undefined => this.shown(uid, (key) => this.places.get(key)?.device.remains());

  /** The picture of a part or of the display on a board. */
  private shown(uid: string, of: (key: string) => Picture | undefined): Picture | undefined {
    for (const key of this.aboard.get(uid) ?? this.team(uid)) {
      const { place } = this.places.get(key) ?? {};
      const picture = of(key);
      if (picture) return lying(picture, place instanceof Aboard ? place.chip.turned : 0);
    }
    return undefined;
  }

  isAboard = ({ site }: Device): boolean => this.places.get(site.uid)?.place instanceof Aboard;
  /** A chip on a board holds a pin of its board. */
  solder(uid: string, pin: string, hand: PinHand | (() => number) | undefined): void {
    if (hand === undefined) this.soldered.delete(`${uid} ${pin}`);
    else this.soldered.set(`${uid} ${pin}`, hand);
  }
  /** What a chip on the board does with one of these pins. */
  holds = (uid: string, pins: readonly string[]): PinHand | undefined => {
    const hand = this.soldered.size ? pins.map((pin) => this.soldered.get(`${uid} ${pin}`)).find((h) => h) : undefined;
    return typeof hand === 'function' ? { volts: hand() } : hand;
  };

  /** Pins on the wire of a leg, the pin of the board that a chip is soldered to among them. */
  ends({ site }: Device, leg: string): readonly End[] {
    const { place } = this.places.get(site.uid) ?? {};
    if (!(place instanceof Aboard)) return this.bench.reach(place?.home ?? site.uid, leg);
    const pin = place.at(leg);
    return pin === undefined ? [] : [[place.home, pin], ...this.bench.reach(place.home, pin)];
  }

  /** The pin of its board that switches its power, for a chip on a board. */
  feeds(uid: string): { by: string; at: 0 | 1 } | undefined {
    const { place } = this.places.get(uid) ?? {};
    return place instanceof Aboard ? place.chip.feeds : undefined;
  }

  /** The part or the board on the desk that this belongs to. */
  homeOf(uid: string): string {
    return this.places.get(uid)?.place.home ?? uid;
  }

  has = (uid: string): boolean => this.places.has(uid);

  private awake({ place, device }: { place: Place; device: Device }): boolean {
    this.refresh();
    const now = place.now();
    if (place.looked >= 0 && now - place.looked < LOOK) return place.on;
    place.looked = now;
    const { fed } = place;
    if (fed && !place.on) {
      device.start();
      device.feel();
    }
    place.on = fed;
    return fed;
  }

  /** Looks after the parts that act on their own. */
  tend(): void {
    if (!this.places.size) return;
    const changed = this.version !== this.bench.version;
    this.now = this.bench.time;
    for (const entry of this.places.values()) {
      if (!this.awake(entry)) continue;
      if (changed) entry.device.feel();
      entry.device.act?.();
    }
  }

  /** Contacts and resistors may have changed under the hands of the person. */
  private refresh(): void {
    if (this.version === this.bench.version) return;
    this.version = this.bench.version;
    this.known.clear();
    for (const { place } of this.places.values()) {
      place.told.clear();
      place.looked = -1;
    }
    for (const { uid, hands } of this.speakers()) for (const [pin, hand] of hands) this.tell(uid, pin, hand, true);
    for (const again of this.passed.values()) again();
  }

  /** Pins of parts on the wire of this pin. */
  contacts(uid: string, pin: string): readonly Contact[] {
    this.refresh();
    const key = `${uid} ${pin}`;
    let list = this.known.get(key);
    if (!list) {
      list = this.bench.reach(uid, pin).flatMap(([other, id]) =>
        this.team(other).flatMap((key) => {
          const { place, device } = this.places.get(key)!;
          return place instanceof Aboard ? [] : [{ device, pin: id }];
        }),
      );
      for (const key of this.aboard.get(uid) ?? []) {
        const { place, device } = this.places.get(key)!;
        const leg = place instanceof Aboard ? place.chip.legs.get(pin) : undefined;
        if (leg !== undefined) list.push({ device, pin: leg });
      }
      this.known.set(key, list);
    }
    return list;
  }

  /** Pins of boards that listen to a serial line. */
  readonly ears = new Map<string, Ear>();

  /** A pin of a board listens from now on. Undefined: it stops. */
  listen(uid: string, pin: string, ear: Ear | undefined): void {
    if (ear) this.ears.set(`${uid} ${pin}`, ear);
    else this.ears.delete(`${uid} ${pin}`);
  }

  /** Parts that play the sound of a board. */
  readonly singers = new Map<string, Set<Device>>();

  /** The program of a board starts again and has not opened any line yet. */
  deafen(uid: string): void {
    for (const device of this.singers.get(uid) ?? []) device.sing?.(new Float32Array(1), new Float32Array(1), 48_000, this.bench.time);
    this.singers.delete(uid);
    for (const key of this.mouths.keys()) if (key.startsWith(`${uid} `)) this.bench.drive(uid, key.slice(uid.length + 1), undefined);
    for (const list of [this.ears, this.called, this.clocked, this.sent, this.mouths, this.watched]) for (const key of list.keys()) if (key.startsWith(`${uid} `)) list.delete(key);
    for (const key of this.aboard.get(uid) ?? []) this.places.get(key)!.device.alone?.();
  }

  /** Programs that can be called over I2C, by their pins for SDA, and over SPI, by their pins for the clock. */
  readonly called = new Map<string, Seat<I2cPeer>>();
  readonly clocked = new Map<string, Seat<SpiPeer>>();
  /** What the serial lines have sent, by the pin. */
  readonly sent = new Map<string, Sending>();
  /** Pins on which programs listen, by the pins on which they send over the same line. */
  readonly pairs = new Map<string, string>();
  /** Pins of the serial lines on which programs send. */
  readonly mouths = new Map<string, true>();
  /** The pin of another board that sends on the same wire. Both would pull at it, and nobody listens. */
  clash(uid: string, pin: string): End | undefined {
    return this.mouths.size < 2 ? undefined : this.bench.reach(uid, pin).find(([other, id]) => other !== uid && this.mouths.has(`${other} ${id}`));
  }
  /** Pins that something next to a program reads by itself, such as a PIO: the levels, not the bytes. */
  readonly watched = new Map<string, true>();
  /** So the wire has to go up and down for it, bit by bit. */
  private spell(uid: string, pin: string, others: readonly End[], bytes: string, baud: number, at: number, format: Format): void {
    for (const c of this.speakers()) c.aside(at);
    if (!others.some(([other, id]) => this.watched.has(`${other} ${id}`))) return;
    const steps = Array.from(bytes).flatMap((c, n) => format.levels(c.charCodeAt(0) & 255).map((level, i) => [at + (n * format.bits + i) / baud, level ? 'high' : 'low'] as const));
    this.bench.play(uid, pin, steps.map(([time, hand]) => [time - this.bench.time, hand] as const), true);
  }
  /** Boards that others call come last. If they went first they would be ahead of the one that calls, and hear it too late. */
  inTurn<T extends { uid: string }>(all: readonly T[]): readonly T[] {
    if (!this.called.size && !this.clocked.size) return all;
    const last = new Set([...this.called.values(), ...this.clocked.values()].map((s) => s.uid));
    return [...all.filter((c) => !last.has(c.uid)), ...all.filter((c) => last.has(c.uid))];
  }

  /** Boards that wait for another one right now, in the middle of a line of their program. */
  readonly calling = new Set<string>();
  /** Boards whose program takes a step right now. Another step inside of it would mix them up. */
  readonly running = new Set<string>();
  private go(c: Speaker, until: number): void {
    this.running.add(c.uid);
    c.machine.run(until);
    this.running.delete(c.uid);
  }
  /** One board wants the circuit to go on to this second: the programs of the others come along. Within a call from board to board only those that take part go on. */
  even(first: string, at: number): void {
    if (this.calling.size) return;
    const mine = !this.running.has(first);
    if (mine) this.running.add(first);
    for (const c of this.speakers()) if (c.at < at - 1e-9 && !c.held && !c.paused && !this.running.has(c.uid)) this.go(c, c.machine.time + (at - c.at) * 1e6);
    if (mine) this.running.delete(first);
  }

  /** The programs of the boards at these ends go on up to this second, so that they know what happened until then. */
  follow(ends: readonly End[], at: number): void {
    for (const c of this.speakers()) if (c.at < at && !c.held && !c.paused && !this.calling.has(c.uid) && !this.running.has(c.uid) && ends.some(([uid]) => uid === c.uid)) this.go(c, c.machine.time + (at - c.at) * 1e6);
  }
  /** The program of a board goes on until it is ready, for a while at most. Gives the seconds that it took. */
  settle(uid: string, ready: () => boolean): number {
    const c = [...this.speakers()].find((x) => x.uid === uid);
    if (!c) return 0;
    const from = c.at;
    while (!ready() && c.at < from + PATIENCE && !this.calling.has(uid) && !this.running.has(uid) && !c.machine.problem && !c.machine.halted) this.go(c, c.machine.time + 10);
    return c.at - from;
  }
  /** Only one board on the desk has a program. */
  get alone(): boolean {
    const [, second] = this.speakers();
    return !second;
  }
  /** Another board with a program that hangs on both of these wires. */
  onBoth(uid: string, data: readonly End[], clock: readonly End[]): Speaker | undefined {
    return [...this.speakers()].find((c) => c.uid !== uid && [data, clock].every((ends) => ends.some(([other]) => other === c.uid)));
  }
  /** What people call the board or the part with this name. */
  title(uid: string): Text {
    const placed = this.bench.project.items.find((p) => p.uid === uid)!;
    return nameOf(placed, this.bench.items.get(placed.item)!);
  }

  /** Bytes go over the wire of a pin to everybody who listens there. */
  say(uid: string, pin: string, bytes: string, baud: number, at: number, format = PLAIN): void {
    this.mouths.set(`${uid} ${pin}`, true);
    const others = this.bench.reach(uid, pin);
    const to = [...new Set(others.filter(([other, id]) => other !== uid && (this.ears.has(`${other} ${id}`) || this.places.has(other))).map(([other]) => other))];
    const key = `${uid} ${pin}`;
    const sent = this.sent.get(key) ?? new Sending(pin);
    this.sent.set(key, sent);
    [sent.baud, sent.to, sent.board] = [baud, to, others.some(([other, id]) => other !== uid && this.ears.has(`${other} ${id}`))];
    sent.add(bytes);
    if (this.tap && bytes) {
      const time = (format.bits * bytes.length) / baud;
      this.tap.add({ at, bus: 'uart', from: uid, pins: { TX: pin }, to, hertz: baud, ...(format.name !== PLAIN.name && { format }) }, Array.from(bytes, (c) => c.charCodeAt(0) & 255), [], 20 / baud, at + time);
    }
    // Two holes of the same board on this wire are still one ear.
    for (const ear of new Set(others.map(([other, id]) => this.ears.get(`${other} ${id}`)))) ear?.hear(bytes, baud, at, format);
    this.spell(uid, pin, others, bytes, baud, at, format);
    // Parts expect 8 bits without a check bit, whatever the program sends.
    const plain = format.same(PLAIN) ? bytes : through(bytes, baud, format, baud, PLAIN);
    for (const [other, id] of others)
      for (const key of this.team(other)) {
        const entry = this.places.get(key)!;
        if (!(entry.place instanceof Aboard) && this.awake(entry)) entry.device.hear(id, plain, baud, at);
      }
  }

  /** A pin moves for chips made of gates, see `Bus.alone`. */
  single = false;
  /** A program does something with a pin. `quiet`: it did so before, nothing changes now. */
  tell(uid: string, pin: string, hand: PinHand | undefined, quiet = this.single): void {
    for (const c of this.contacts(uid, pin)) {
      const entry = this.places.get(c.device.site.uid)!;
      const { told } = entry.place;
      c.device.handed?.(c.pin, hand);
      const before = told.get(c.pin);
      // A weak resistor loses against whatever else is on the wire, so the volts decide then.
      const now = hand === 'high' ? 1 : hand === 'low' ? 0 : isPulse(hand) ? hand.duty : isFlat(hand) ? Number(hand.volts > 1.5) : undefined;
      if (now === undefined) told.delete(c.pin);
      else told.set(c.pin, now);
      // A light on the board works as soon as the program has switched its power on.
      if (now !== before && entry.place instanceof Aboard) entry.place.looked = -1;
      if (!quiet && now !== before) this.tap?.cut();
      if (!quiet && now !== before && this.awake(entry)) c.device.edge(c.pin, (now ?? entry.place.level(c.pin) ?? 1) > 0.5);
    }
    if (quiet || (hand !== 'high' && hand !== 'low')) return;
    if (this.ears.size && !this.mouths.has(`${uid} ${pin}`)) for (const ear of new Set(this.bench.reach(uid, pin).map(([other, id]) => this.ears.get(`${other} ${id}`)))) ear?.edge(hand === 'high', this.now);
    if (!this.clocked.size) return;
    const ends = this.bench.reach(uid, pin);
    for (const seat of new Set(this.clocked.values())) {
      if (!ends.some(([other, id]) => other === seat.uid && seat.pins['select']!.includes(id))) continue;
      const { now } = this;
      this.tap?.cut();
      this.calling.add(uid);
      this.follow(ends, now);
      this.calling.delete(uid);
      this.now = now;
      seat.peer.edge?.(hand === 'high');
    }
  }

  /** The power that a part is short of. */
  lacks = (uid: string) => this.places.get(uid)?.place.lacks;

  /** What chips with more pins for a program do with them. */
  private readonly passed = new Map<string, () => void>();
  /** Such a chip moves a pin. Other parts on that wire notice it in the same moment, as they do with a pin of a board. */
  pass(uid: string, pin: string, hand: PinHand | undefined): void {
    const tell = (quiet: boolean) => {
      const on = this.contacts(uid, pin);
      // Its weak 1 holds as long as nothing but inputs of such parts hangs on the wire.
      if (on.length) this.tell(uid, pin, hand === 'up' && on.length === this.bench.reach(uid, pin).length ? 'high' : hand, quiet);
    };
    this.passed.set(`${uid} ${pin}`, () => tell(true));
    tell(false);
  }

  /** Every part that understands messages, for hints to people. */
  *all(): Iterable<{ device: Device; on: boolean }> {
    for (const entry of this.places.values()) yield { device: entry.device, on: this.awake(entry) };
  }
}

/** The address of a part: the first one unless pins on it choose another. */
export function addressOf(device: Device): number {
  const { site, ownAddress } = device;
  if (ownAddress !== undefined) return ownAddress;
  const { addresses, legs, leg, setting = 'address' } = site.item.i2c!;
  if (leg) {
    const near = site.others(leg.pin);
    const on = (name: string) => near.some((c) => c.device === device && site.item.pins.find((p) => p.id === c.pin)?.functions?.includes(name));
    const level = site.level(leg.pin);
    const joined = on('I2C SDA') ? leg.sda : on('I2C SCL') ? leg.scl : level === undefined ? undefined : level > 0.5 ? leg.plus : leg.ground;
    if (joined) return Number(joined);
  }
  const chosen = propOf(site.item, site.props, setting);
  if (!legs && chosen !== undefined) return Number(chosen);
  const place = (legs ?? []).reduce((sum, leg, i) => sum + ((site.level(leg) ?? 0) > 0.5 ? 2 ** i : 0), 0);
  return Number(addresses[Math.min(place, addresses.length - 1)]);
}

/** Parts whose I2C pins hang on these two wires. */
const between = (data: readonly Contact[], clock: readonly Contact[]): Device[] =>
  data
    .filter(({ device, pin }) => device.site.item.i2c && pinWith(device.site.item, 'I2C SDA')?.id === pin && clock.some((c) => c.device === device && c.pin === pinWith(device.site.item, 'I2C SCL')?.id))
    .map(({ device }) => device);

/** Two ends of SPI that look at the line at opposite edges of the clock. */
const unlike = (a: number, b: number): boolean => (a === 0 || a === 3) !== (b === 0 || b === 3);

const hex = (n: number): string => `0x${n.toString(16).toUpperCase().padStart(2, '0')}`;

/** The wires of one board as its program reaches them. */
export class Lines implements Bus {
  private readonly wiring: Wiring;
  private readonly uid: string;
  private readonly board: Board;
  private readonly note: (key: string, tr: string, en: string) => void;
  private readonly now: () => number;
  private readonly carries: Map<number, string>;

  constructor(wiring: Wiring, uid: string, board: Board, now: () => number, note: (key: string, tr: string, en: string) => void, carries: Map<number, string>) {
    this.carries = carries;
    this.wiring = wiring;
    this.uid = uid;
    this.board = board;
    this.now = now;
    this.note = note;
  }

  at(pin: number): readonly Contact[] {
    this.wiring.now = this.now();
    return this.reach(pin).filter((c) => this.wiring.device(c.device.site.uid));
  }

  wired(pin: number): boolean {
    return (this.board.ids.get(pin) ?? []).some((id) => this.wiring.bench.reach(this.uid, id).length > 0);
  }

  listen(pin: number, baud: number, room: number, format?: Format): Ear {
    const ear = new Ear(baud, room, this.now, format);
    for (const id of this.board.ids.get(pin) ?? []) this.wiring.listen(this.uid, id, ear);
    this.carries.set(pin, 'UART RX');
    return ear;
  }

  crossed(receive: number, send: number): void {
    for (const id of this.board.ids.get(send) ?? []) this.wiring.pairs.set(`${this.uid} ${id}`, this.board.ids.get(receive)?.[0] ?? '');
    // From now on it holds this wire at 1, even while it says nothing.
    for (const id of this.board.ids.get(send) ?? []) {
      this.wiring.mouths.set(`${this.uid} ${id}`, true);
      // Without a wire only the circuit has to know it, for a lead that somebody holds to the pin.
      if (!this.wired(send)) this.wiring.bench.drive(this.uid, id, 'high');
    }
    const [here, there] = [receive, send].map((n) => this.board.ids.get(n)?.[0] ?? String(n));
    for (const { device, pin } of this.reach(send)) {
      const { item, uid } = device.site;
      const [out, into] = [pinWith(item, 'UART TX')?.id, pinWith(item, 'UART RX')?.id];
      if (pin !== out) continue;
      const { tr, en } = titleOf(item);
      this.note(`uart ${uid}`, `${tr} ters bağlı. Program ${here} pininden dinliyor: ${out} ucunu oraya tak.${into ? ` Program ${there} pininden gönderiyor: ${into} ucunu da oraya tak.` : ''}`, `${en} is connected the wrong way round. The program listens at ${here}: ${out} belongs there.${into ? ` The program sends from ${there}: ${into} belongs there.` : ''}`);
    }
  }

  watch(pin: number): void {
    for (const id of this.board.ids.get(pin) ?? []) this.wiring.watched.set(`${this.uid} ${id}`, true);
  }

  leave(pin: number): void {
    for (const id of this.board.ids.get(pin) ?? []) this.wiring.listen(this.uid, id, undefined);
  }

  say(pin: number, bytes: string, baud: number, later: number, format?: Format): void {
    this.carries.set(pin, 'UART TX');
    for (const id of this.wires(pin)) {
      this.wiring.say(this.uid, id, bytes, baud, this.now() + later, format);
      const other = this.wiring.clash(this.uid, id);
      if (!other) continue;
      const { tr, en } = this.wiring.title(other[0]);
      this.note(`uart clash ${id}`, `İki kartın TX pinleri birbirine bağlı: ${id} ile ${tr} kartının ${other[1]} pini. Kabloları çaprazla: TX diğer kartın RX pinine gider.`, `The TX pins of two boards are connected: ${id} and ${other[1]} of ${en}. Cross the wires: TX goes to the RX pin of the other board.`);
    }
  }

  /** What this board has sent over its serial lines. The one that the computer hears anyway only counts when another board listens too. */
  get sent(): Sent[] {
    const { chip, ids } = this.board;
    const main = ids.get(chip.uarts[chip.set?.monitor ?? 0]?.tx ?? -1) ?? [];
    return [...this.wiring.sent].flatMap(([key, line]) =>
      key.startsWith(`${this.uid} `) && (line.board || !main.includes(line.pin)) ? [{ pin: line.pin, bytes: line.bytes, baud: line.baud, to: line.to, into: this.into(line.pin) }] : [],
    );
  }
  /** Where somebody could write to this line: its other pin, as long as nobody sends there. */
  private into(send: string): string | undefined {
    const { wiring, uid } = this;
    const pin = wiring.pairs.get(`${uid} ${send}`);
    if (!pin || !wiring.ears.has(`${uid} ${pin}`)) return undefined;
    const taken = wiring.bench.reach(uid, pin).some(([other, id]) => other !== uid && (wiring.mouths.has(`${other} ${id}`) || wiring.ears.has(`${other} ${id}`) || wiring.places.has(other)));
    return taken ? undefined : pin;
  }
  /** Somebody writes to the program over a line that nobody else uses, as with a cable between it and a computer. */
  type(send: string, bytes: string): void {
    const pin = this.into(send);
    const ear = pin && this.wiring.ears.get(`${this.uid} ${pin}`);
    if (ear) ear.hear(bytes, ear.baud, this.now(), ear.format);
  }

  // Boards that are called

  held = 0;
  late: (() => number[] | undefined) | undefined;

  private names = (pin: number | undefined): readonly string[] => (pin === undefined ? [] : (this.board.ids.get(pin) ?? []));

  /** Notes down who listens at these pins, or that nobody does any more. */
  private seat<T>(list: Map<string, Seat<T>>, at: readonly string[], peer: T | undefined, pins: Seat<T>['pins']): void {
    const seat = peer && { uid: this.uid, peer, pins };
    for (const id of at) if (seat) list.set(`${this.uid} ${id}`, seat);
      else list.delete(`${this.uid} ${id}`);
  }

  answer(data: number, clock: number, peer: I2cPeer | undefined): void {
    this.carries.set(data, 'I2C SDA').set(clock, 'I2C SCL');
    this.seat(this.wiring.called, this.names(data), peer, { clock: this.names(clock) });
  }

  follow({ clock, hears, speaks, select }: SpiSeat, peer: SpiPeer | undefined): void {
    this.carries.set(clock, 'SPI SCK').set(hears, 'SPI MOSI');
    if (speaks !== undefined) this.carries.set(speaks, 'SPI MISO');
    this.seat(this.wiring.clocked, this.names(clock), peer, { hears: this.names(hears), speaks: this.names(speaks), select: this.names(select) });
  }

  /** Pins with such a chip, as long as nobody changes the wires. */
  private readonly gated = new Map<number, boolean>();
  private gatedAt = -1;
  gates(pin: number): boolean {
    const { project, items, version } = this.wiring.bench;
    if (version !== this.gatedAt) (this.gated.clear(), (this.gatedAt = version));
    const known = this.gated.get(pin);
    if (known !== undefined) return known;
    const yes = this.ends(pin).some(([uid, id]) => {
      const placed = project.items.find((p) => p.uid === uid);
      const clock = placed && !this.wiring.part(uid) && items.get(placed.item)?.works?.pins?.['clock'];
      return clock === id || (Array.isArray(clock) && clock.includes(id));
    });
    this.gated.set(pin, yes);
    return yes;
  }
  alone(work: () => void): void {
    this.wiring.single = true;
    work();
    this.wiring.single = false;
  }

  /** Everything on the wire of a pin. */
  private ends = (pin: number): End[] => this.wires(pin).flatMap((id) => [...this.wiring.bench.reach(this.uid, id)]);

  /** Boards that can be called over these two wires, also behind a part that hands messages on. */
  private boards(data: number, clock: number): Seat<I2cPeer>[] {
    const { wiring } = this;
    if (!wiring.called.size) return [];
    const pairs: (readonly [End[], End[]])[] = [[this.ends(data), this.ends(clock)]];
    for (const device of this.i2c(data, clock)) if (device.further.length && wiring.device(device.site.uid)) for (const door of device.further) if (door.open) pairs.push([[...wiring.bench.reach(device.site.uid, door.data)], [...wiring.bench.reach(device.site.uid, door.clock)]]);
    return [...new Set(pairs.flatMap(([a, b]) => a.flatMap(([uid, id]) => {
      // A chip does not answer its own call.
      const seat = uid === this.uid && this.names(data).includes(id) ? undefined : wiring.called.get(`${uid} ${id}`);
      return seat && b.some(([other, pin]) => other === uid && seat.pins['clock']!.includes(pin)) ? [seat] : [];
    })))];
  }

  /** Goes on when all these boards are ready: at once if that does not take long, otherwise when `late` finds them so. */
  private when<T extends number[]>(seats: readonly Seat<I2cPeer>[], ready: (peer: I2cPeer) => boolean, then: () => T | undefined): T | undefined {
    this.wiring.calling.add(this.uid);
    this.held += 1e6 * Math.max(...seats.map(({ uid, peer }) => (ready(peer) ? 0 : this.wiring.settle(uid, () => ready(peer)))));
    this.wiring.calling.delete(this.uid);
    this.wiring.now = this.now();
    const go = () => seats.every(({ peer }) => ready(peer));
    if (go()) return then();
    this.late = () => {
      if (!go()) return undefined;
      this.late = undefined;
      this.held = 0;
      return then();
    };
    return undefined;
  }

  /** The other boards on this wire catch up with this one. */
  private together(pin: number, later = 0): void {
    this.wiring.calling.add(this.uid);
    this.wiring.follow(this.ends(pin), this.now() + later);
    this.wiring.calling.delete(this.uid);
    this.wiring.now = this.now();
  }

  /** The names of a pin, one for each wire: on a Nucleo D13 and PA5 are two holes with the same wire behind them. */
  private wires(pin: number): readonly string[] {
    const ids = this.board.ids.get(pin) ?? [];
    return ids.length < 2 ? ids : ids.filter((id, i) => !this.wiring.bench.reach(this.uid, id).some(([uid, other]) => uid === this.uid && ids.indexOf(other) >= 0 && ids.indexOf(other) < i));
  }

  private reach(pin: number): readonly Contact[] {
    const ids = this.wires(pin);
    return ids.length === 1 ? this.wiring.contacts(this.uid, ids[0]!) : ids.flatMap((id) => this.wiring.contacts(this.uid, id));
  }

  /** Parts whose I2C pins hang on these two, and those behind a part that hands the messages on. `closed`: also those it does not let through now. */
  private i2c(data: number, clock: number, closed = false): Device[] {
    // A board may have two holes for the same wire, as the Uno has A4 and SDA.
    const all = new Set(between(this.reach(data), this.reach(clock)));
    for (const device of all) {
      if (!device.further.length || !this.wiring.device(device.site.uid)) continue;
      for (const door of device.further) if (door.open || closed) for (const d of between(this.wiring.contacts(device.site.uid, door.data), this.wiring.contacts(device.site.uid, door.clock))) all.add(d);
    }
    return [...all];
  }

  private find(data: number, clock: number, address: number, asks = false): Device | undefined {
    this.wiring.now = this.now();
    this.carries.set(data, 'I2C SDA').set(clock, 'I2C SCL');
    const on = this.i2c(data, clock).filter((d) => this.wiring.device(d.site.uid));
    const same = on.filter((d) => addressOf(d) === address);
    // A chip may have a second one with another address in it, or hear every address and decide itself.
    const met = [...same, ...on.flatMap((d) => (same.includes(d) ? [] : (d.beside(address) ?? [])))].filter((d) => d.admits?.(asks) !== false);
    if (met.length > 1) this.twins(met, address);
    for (const other of met.slice(1)) other.ended?.();
    return met[0];
  }

  /** On real wires both answer at the same moment, and what arrives is mixed up. */
  private twins([a, b]: readonly Device[], address: number): void {
    const one = titleOf(a!.site.item);
    const two = titleOf(b!.site.item);
    this.note(
      `i2c twins ${address}`,
      `${one.tr} ile ${two.tr} aynı I2C adresinde: ${hex(address)}. Gerçek devrede ikisi birden cevap verir ve veriler karışır. Birinin adresini değiştir ya da onu kartın başka bir I2C hattına bağla.`,
      `${one.en} and ${two.en} have the same I2C address: ${hex(address)}. In a real circuit both answer at once and the data gets mixed up. Change the address of one of them or connect it to another I2C bus of the board.`,
    );
  }

  /** The part that `there` has found. Its message goes on until `send`. */
  private begun: { device: Device; address: number; took: boolean; at: number; later: number[] } | undefined;
  put(byte: number): boolean {
    const { begun } = this;
    if (this.wiring.tap) begun?.later.push(this.now());
    if (!begun?.device.byteIn || !this.wiring.device(begun.device.site.uid)) return true;
    this.wiring.now = this.now();
    return (begun.took = begun.took && begun.device.byteIn(byte));
  }

  send(data: number, clock: number, address: number, bytes: readonly number[], hertz?: number): 0 | 2 | 3 {
    this.held = 0;
    this.late = undefined;
    this.together(data);
    const { begun } = this;
    this.begun = undefined;
    const open = begun?.address === address && begun.device.byteIn && this.wiring.device(begun.device.site.uid) ? begun : undefined;
    const device = open?.device ?? this.find(data, clock, address);
    /** Gives the part its bytes, as far as it has not got them one by one. */
    const taken = (): boolean => {
      const took = open ? open.took : !bytes.length || !!device?.receive(bytes);
      device?.ended?.();
      return took;
    };
    const boards = this.boards(data, clock).filter((s) => s.peer.address === address);
    if (boards.length) {
      this.sameBoards(boards, device, address);
      const head = this.head('i2c', { SDA: data, SCL: clock }, [...(device ? [device.site.uid] : []), ...boards.map((s) => s.uid)], hertz);
      const given = this.when(boards, (peer) => !peer.busy(), () => {
        // Nine bits for the address and for each byte.
        this.together(data, (this.held + ((bytes.length + 1) * 9e6) / (hertz ?? 1e5)) / 1e6);
        const took = Math.max(...boards.map((s) => s.peer.receive(bytes)), device && taken() ? bytes.length : 0);
        const answer = took < bytes.length ? 3 : 0;
        this.wiring.tap?.note({ ...head, address, asks: false, answer }, bytes);
        return [answer];
      });
      return (given?.[0] ?? 0) as 0 | 3;
    }
    if (!device && address === 0 && this.tellAll(data, clock, bytes)) return 0;
    // A program that only looks who is there gets no advice.
    if (!device && bytes.length) this.explain(data, clock, address);
    const answer = !device ? 2 : taken() ? 0 : 3;
    if (device) this.advise(device);
    this.wiring.tap?.note({ ...this.slow(this.head('i2c', { SDA: data, SCL: clock }, device ? [device.site.uid] : [], hertz), begun?.address === address ? begun : undefined, bytes.length), address, asks: false, answer }, bytes);
    return answer;
  }

  /** A program that works the wires byte by byte tells of its message at the end. It began ten bits before the address was over, and each byte nine bits before its end. */
  private slow(head: Head, begun: { address: number; at: number; later: number[] } | undefined, count: number): Head {
    const bit = 1 / (head.hertz ?? 1e5);
    if (!begun) return head;
    return { ...head, at: begun.at - 10 * bit, ...(begun.later.length === count && count && { later: begun.later.map((at, i) => [i, at - 9 * bit]) }) };
  }

  /** Address 0 is for everybody: it is answered when one of them knows what the bytes mean. */
  private tellAll(data: number, clock: number, bytes: readonly number[]): boolean {
    const known = this.i2c(data, clock).filter((d) => this.wiring.device(d.site.uid) && d.general(bytes));
    if (known.length) this.wiring.tap?.note({ ...this.head('i2c', { SDA: data, SCL: clock }, known.map((d) => d.site.uid), undefined), address: 0, asks: false, answer: 0 }, bytes);
    return known.length > 0;
  }

  stays(): void {
    this.wiring.tap?.stay();
  }
  slot(pin: number, what: Slot, lasts: number): void {
    const { tap } = this.wiring;
    if (!tap) return;
    const head = this.head('onewire', { DQ: pin }, [...new Set(this.reach(pin).filter((c) => c.pin === pinWith(c.device.site.item, '1-Wire')?.id).map((c) => c.device.site.uid))], undefined);
    tap.slot({ ...head, at: head.at - lasts / 1e6 }, what, lasts / 1e6);
  }
  humid(pin: number, bytes: readonly number[], ago: number): void {
    const { tap } = this.wiring;
    if (!tap) return;
    const head = this.head('dht', { DATA: pin }, this.reach(pin).filter((c) => c.device instanceof Dht && c.device.data === c.pin).map((c) => c.device.site.uid), undefined);
    tap.note({ ...head, at: head.at - ago / 1e6 }, [], bytes);
  }
  shines(pin: number, bytes: ArrayLike<number>): void {
    this.wiring.tap?.note(this.head('lights', { DIN: pin }, [...new Set(this.reach(pin).map((c) => c.device.site.uid))], 8e5), bytes);
  }

  /** What a listener writes at the top of a message of this board. */
  private head(bus: Message['bus'], lines: Record<string, number | undefined>, to: readonly string[], hertz: number | undefined) {
    const pins = Object.fromEntries(Object.entries(lines).flatMap(([what, n]) => (n === undefined ? [] : [[what, this.board.ids.get(n)?.[0] ?? String(n)]])));
    return { at: this.now(), bus, from: this.uid, pins, to: [...new Set(to.map((uid) => this.wiring.homeOf(uid)))], hertz };
  }

  /** Two that answer at one address: they talk at the same time, and what arrives is mixed up. */
  private sameBoards([a, b]: readonly Seat<I2cPeer>[], device: Device | undefined, address: number): void {
    if (!b && !device) return;
    const [one, two] = [this.wiring.title(a!.uid), b ? this.wiring.title(b.uid) : this.wiring.homeOf(device!.site.uid) === device!.site.uid ? this.wiring.title(device!.site.uid) : titleOf(device!.site.item)];
    this.note(
      `i2c twins ${address}`,
      `${one.tr} ile ${two.tr} aynı I2C adresinde: ${hex(address)}. İkisi birden cevap verir ve veriler karışır. Kartlardan birinin programında adresi değiştir.`,
      `${one.en} and ${two.en} have the same I2C address: ${hex(address)}. Both answer at once and the data gets mixed up. Change the address in the program of one of the boards.`,
    );
  }

  there(data: number, clock: number, address: number): boolean {
    this.together(data);
    const device = this.find(data, clock, address);
    this.begun = device && { device, address, took: true, at: this.now(), later: [] };
    return !!device || this.boards(data, clock).some((s) => s.peer.address === address);
  }

  /** An open reading: how many bytes it has shows only at its end. */
  private reading: { head: Omit<Message, 'n' | 'sent' | 'back' | 'count'>; back: number[]; peers: readonly I2cPeer[]; device?: Device | undefined } | undefined;
  took(count: number): void {
    const { reading } = this;
    this.reading = undefined;
    if (!reading) return;
    if (this.wiring.tap) {
      // The address was over when the reading began, and the bytes came as slowly as the program took them.
      const bit = 1 / (reading.head.hertz ?? 1e5);
      const each = Math.max(9 * bit, (this.now() - reading.head.at) / Math.max(1, count));
      const from = reading.head.at;
      this.wiring.tap.note({ ...reading.head, at: from - 10 * bit, later: Array.from({ length: count }, (_, i) => [i, from + i * each]) }, [], reading.back.slice(0, count));
    }
    for (const peer of reading.peers) peer.took?.(count);
    reading.device?.ended?.();
  }
  /** Writes a question and its answer down. */
  private noteAnswer(head: Omit<Message, 'n' | 'sent' | 'back' | 'count'>, back: number[] | undefined, open: Open | undefined, peers: readonly I2cPeer[], device?: Device): void {
    if (!open || !back) this.wiring.tap?.note(head, [], back);
    else if (open === 'more' && this.reading) this.reading.back.push(...back);
    else this.reading = { head, back: [...back], peers, device };
  }

  ask(data: number, clock: number, address: number, count: number, hertz?: number, open?: Open): number[] | undefined {
    this.held = 0;
    this.late = undefined;
    this.together(data);
    this.begun = undefined;
    const going = open === 'more' ? this.reading?.device : undefined;
    const device = going?.byteOut && this.wiring.device(going.site.uid) ? going : this.find(data, clock, address, true);
    const boards = this.boards(data, clock).filter((s) => s.peer.address === address);
    if (boards.length) {
      this.sameBoards(boards, device, address);
      const head = this.head('i2c', { SDA: data, SCL: clock }, [...(device ? [device.site.uid] : []), ...boards.map((s) => s.uid)], hertz);
      return this.when(boards, (peer) => !peer.busy(), () => {
        this.together(data, (this.held + 9e6 / (hertz ?? 1e5)) / 1e6);
        for (const { peer } of boards) peer.request(count, open);
        return this.when(boards, (peer) => peer.answer() !== undefined, () => {
          const back = mixed([...boards.map((s) => s.peer.answer()!), ...(device ? [device.request(count)] : [])]);
          if (!open) device?.ended?.();
          this.noteAnswer({ ...head, address, asks: true, answer: 0 }, back, open, boards.map((s) => s.peer), device);
          return back;
        });
      });
    }
    if (!device) this.explain(data, clock, address);
    // Nobody knows yet how many bytes an open reading will have, and a chip may do something for each of them.
    const back = open && device?.byteOut ? [device.byteOut()] : device?.request(count);
    if (!open) device?.ended?.();
    this.noteAnswer({ ...this.head('i2c', { SDA: data, SCL: clock }, device ? [device.site.uid] : [], hertz), address, asks: true, answer: back ? 0 : 2 }, back, open, [], device);
    return back;
  }

  silent(pin: number): boolean {
    let told = false;
    for (const [uid] of this.ends(pin)) {
      const advice = this.wiring.bench.advice(uid);
      if (advice) this.note(`advice ${uid}`, advice.tr, advice.en);
      told ||= !!advice;
    }
    return told;
  }

  /** A part knows best why it does not do what the program wants. */
  private advise({ advice, site }: Device): void {
    if (advice) this.note(`advice ${site.uid} ${advice.en}`, advice.tr, advice.en);
  }

  pass(lines: SpiLines, to: readonly Device[], count: number, hertz: number): void {
    this.listenTo(lines, to.map((d) => d.site.uid), [], [], count, hertz);
  }

  /** Bytes over SPI for whoever listens. */
  private listenTo(lines: SpiLines, to: readonly string[], sent: ArrayLike<number>, back: ArrayLike<number>, count: number, hertz = 4e6): void {
    const { tap } = this.wiring;
    if (!tap) return;
    const head: Head = { ...this.head('spi', { SCK: lines.clock, MOSI: lines.out, MISO: lines.in, CS: lines.select }, to, hertz), ...(lines.mode && { mode: lines.mode }) };
    // Programs need a while between two bytes.
    tap.add(head, sent, back, 1e-4, head.at + (8 * count) / hertz, count);
  }

  swap(lines: SpiLines, bytes: ArrayLike<number>, hertz?: number): number[] {
    this.wiring.now = this.now();
    for (const [n, name] of [[lines.clock, 'SPI SCK'], [lines.out, 'SPI MOSI'], [lines.in, 'SPI MISO']] as const) if (n !== undefined) this.carries.set(n, name);
    const outs = lines.out === undefined ? [] : this.reach(lines.out);
    const ins = lines.in === undefined ? [] : this.reach(lines.in);
    const asked = lines.select === undefined ? undefined : this.reach(lines.select);
    const touches = (list: readonly Contact[], device: Device, pin: string | undefined) => list.some((c) => c.device === device && c.pin === pin);
    const listeners = this.reach(lines.clock).flatMap(({ device, pin }) => {
      const port = device.ports.find((p) => p.clock === pin);
      if (!port || !this.wiring.device(device.site.uid)) return [];
      const chosen = port.select === undefined || (asked && touches(asked, device, port.select)) || (device.site.level(port.select) ?? 1) < 0.5;
      return chosen ? [{ device, port, hears: touches(outs, device, port.hears), speaks: touches(ins, device, port.speaks) }] : [];
    });
    const boards = this.clocked(lines);
    if (boards.length || listeners.some((l) => l.hears || l.speaks)) this.unheard = -Infinity;
    else {
      this.unheard += bytes.length;
      this.explainSpi(lines);
    }
    // Around each exchange the pin goes down and up again.
    if (asked) for (const { device, port } of listeners) if (port.select !== undefined) device.edge(port.select, false);
    const each = 8 / (hertz ?? 4e6);
    if (asked) for (const { peer } of boards) peer.edge?.(false);
    // Many people first join MOSI and MISO, to see whether the board hears itself.
    const itself = !listeners.length && lines.out !== undefined && lines.in !== undefined && this.ends(lines.out).some(([uid, id]) => uid === this.uid && this.names(lines.in).includes(id));
    // Whole pictures for one display go in a single step.
    const one = boards.length || listeners.length !== 1 || bytes.length < 32 ? undefined : listeners[0]!;
    const back = one?.hears && one.device.gulp(bytes, one.port) ? new Array<number>(bytes.length).fill(255) : Array.from(bytes, (byte, i) => {
      let back = itself ? byte : 255;
      if (boards.length) {
        // The first edge of the clock comes after half a bit. Until then the other board can still change its byte.
        this.together(lines.clock, (i + 1 / 16) * each);
        for (const { uid, peer, speaks } of boards) {
          const answer = peer.begin();
          if (speaks) back &= this.apart(lines, peer, uid) ? answer >> 1 : answer;
        }
        this.together(lines.clock, (i + 1) * each);
        for (const { uid, peer, hears } of boards) peer.end(!hears ? 255 : this.apart(lines, peer, uid) ? byte >> 1 : byte);
      }
      for (const { device, port, hears, speaks } of listeners) {
        const answer = device.swap(hears ? byte : 255, port);
        if (speaks && answer !== undefined) back = answer;
      }
      return back;
    });
    for (const { peer } of boards) {
      peer.rest?.();
      if (asked) peer.edge?.(true);
    }
    for (const { device, port } of listeners) {
      this.advise(device);
      if (port.mode === undefined || lines.mode === undefined || !unlike(lines.mode, port.mode)) continue;
      const { tr, en } = titleOf(device.site.item);
      this.note(`spi mode ${device.site.uid}`, `Bu program SPI_MODE${lines.mode} kullanıyor, ${tr} ise SPI_MODE${port.mode} bekliyor. Gerçek kablolarda baytlar bozulur. İki tarafta da aynı kip olmalı.`, `This program uses SPI_MODE${lines.mode}, but ${en} expects SPI_MODE${port.mode}. On real wires the bytes get spoiled. Both sides need the same mode.`);
    }
    if (asked) for (const { device, port } of listeners) if (port.select !== undefined) device.edge(port.select, true);
    if (this.wiring.tap) {
      if (asked) this.wiring.tap.cut();
      this.listenTo(lines, [...listeners.filter((l) => l.hears || l.speaks).map((l) => l.device.site.uid), ...boards.map((b) => b.uid)], bytes, back, bytes.length, hertz);
    }
    return back;
  }

  sound(lines: SoundLines, left: Float32Array, right: Float32Array, rate: number, later: number, bits = 16): void {
    const heard = this.voices(lines, 'hears');
    this.stream(lines, 'out', heard, left, right, rate, later, bits);
    for (const device of heard) {
      device.sing?.(left, right, rate, this.now() + later);
      let all = this.wiring.singers.get(this.uid);
      if (!all) this.wiring.singers.set(this.uid, (all = new Set()));
      all.add(device);
    }
  }

  record(lines: SoundLines, count: number, rate: number, ago: number, bits = 16): { left?: Float32Array; right?: Float32Array } {
    const sides: { left?: Float32Array; right?: Float32Array } = {};
    const speak = this.voices(lines, 'speaks');
    for (const device of speak) {
      const side = device.soundSide?.() ?? 'left';
      if (sides[side]) this.note('sound twins', 'İki mikrofon aynı kanalda konuşuyor ve sesleri karışıyor. Birinin L/R ucunu GND, ötekininkini 3,3 V hattına bağla.', 'Two microphones speak on the same side, and their sounds get mixed up. Connect L/R of one to GND and of the other to 3.3 V.');
      sides[side] = device.capture!(count, rate, this.now() - ago);
    }
    const still = new Float32Array(count);
    this.stream(lines, 'in', speak, sides.left ?? still, sides.right ?? still, rate, -ago, bits);
    return sides;
  }

  /** For people who listen: the samples as they go over the three wires. */
  private stream(lines: SoundLines, way: 'in' | 'out', to: readonly Device[], left: Float32Array, right: Float32Array, rate: number, later: number, bits: number): void {
    const { tap } = this.wiring;
    // PDM has no line for the sides, and its bits are no numbers.
    if (!tap || lines.word === undefined || lines[way] === undefined) return;
    const wide = sampleBytes(bits) * 8;
    const head = this.head('i2s', { SD: lines[way], BCLK: lines.clock, WS: lines.word }, to.map((d) => d.site.uid), 2 * wide * rate);
    tap.stream({ ...head, at: head.at + later, hertz: 2 * wide * rate, wide, asks: way === 'in' }, wireBytes(left, right, bits));
  }

  /** Parts for digital sound that hang on all of these lines. Says what is wrong when there is none. */
  private voices(lines: SoundLines, way: 'hears' | 'speaks'): Device[] {
    this.wiring.now = this.now();
    const data = way === 'hears' ? lines.out : lines.in;
    const names = [[lines.clock, 'I2S SCK'], [lines.word, 'I2S WS'], [data, 'I2S SD']] as const;
    for (const [n, name] of names) if (n !== undefined) this.carries.set(n, name);
    if (data === undefined) return [];
    const touches = (n: number, device: Device, pin: string) => this.reach(n).some((c) => c.device === device && c.pin === pin);
    const found = this.reach(lines.clock).flatMap(({ device, pin }) => {
      const { voice } = device;
      const mine = voice?.[way];
      if (!mine || voice.clock !== pin || !this.wiring.device(device.site.uid) || !touches(data, device, mine)) return [];
      return voice.word === undefined ? (lines.word === undefined ? [device] : []) : lines.word !== undefined && touches(lines.word, device, voice.word) ? [device] : [];
    });
    if (!found.length) this.explainSound(lines, data, way);
    return [...new Set(found)];
  }

  /** Says why nobody plays or hears, if there is a part that should. */
  private explainSound(lines: SoundLines, data: number, way: 'hears' | 'speaks'): void {
    const pinName = (n: number) => this.board.ids.get(n)?.[0] ?? String(n);
    for (const { device, on } of this.wiring.all()) {
      const { item, uid } = device.site;
      const { voice } = device;
      const own = voice?.[way];
      if (!voice || !own) continue;
      const mine = (id: string): string | undefined => this.wiring.ends(device, id).find(([u, p]) => u === this.uid && this.board.numbers.has(p))?.[1];
      const key = `sound ${uid}`;
      const { tr, en } = titleOf(item);
      if ([voice.clock, voice.word, own].every((id) => id === undefined || mine(id) === undefined)) continue;
      if (!on) return this.dark(key, device);
      if ((voice.word === undefined) !== (lines.word === undefined))
        return voice.word === undefined
          ? this.note(key, `${tr} PDM konuşur, program ise I2S kullanıyor. PDM kipini seç.`, `${en} speaks PDM, but the program uses I2S. Choose the mode for PDM.`)
          : this.note(key, `${tr} I2S konuşur, program ise PDM kullanıyor. Standart I2S kipini seç.`, `${en} speaks I2S, but the program uses PDM. Choose the standard mode of I2S.`);
      for (const [id, number] of [[voice.clock, lines.clock], [voice.word, lines.word], [own, data]] as const) {
        if (id === undefined || number === undefined || this.reach(number).some((c) => c.device === device && c.pin === id)) continue;
        const now = mine(id);
        return now === undefined
          ? this.note(key, `${tr} ${way === 'hears' ? 'çalmıyor' : 'duymuyor'}: ${id} ucu kartın ${pinName(number)} pinine bağlı olmalı.`, `${en} does not ${way === 'hears' ? 'play' : 'hear'}: its ${id} belongs to pin ${pinName(number)} of the board.`)
          : this.note(key, `${tr} ${way === 'hears' ? 'çalmıyor' : 'duymuyor'}: ${id} ucu ${now} pinine bağlı, program ise ${pinName(number)} pinini kullanıyor.`, `${en} does not ${way === 'hears' ? 'play' : 'hear'}: its ${id} is connected to ${now}, but the program uses ${pinName(number)}.`);
      }
    }
  }

  /** Two boards look at the line at opposite edges of the clock: in the modes 0 and 3 when it rises, in 1 and 2 when it falls. Each bit is read while it changes, so here it comes one place late. */
  private apart({ mode }: SpiLines, peer: SpiPeer, uid: string): boolean {
    if (mode === undefined || !unlike(mode, peer.mode)) return false;
    const { tr, en } = this.wiring.title(uid);
    this.note(`spi mode ${uid}`, `SPI baytları bozuk gidiyor: bu program SPI_MODE${mode} kullanıyor, ${tr} ise SPI_MODE${peer.mode}. İki tarafta da aynı kip olmalı.`, `The SPI bytes get spoiled: this program uses SPI_MODE${mode}, but ${en} uses SPI_MODE${peer.mode}. Both sides need the same mode.`);
    return true;
  }

  /** Boards that listen to this clock and that are meant now. */
  private clocked(lines: SpiLines): { uid: string; peer: SpiPeer; hears: boolean; speaks: boolean }[] {
    if (!this.wiring.clocked.size && this.wiring.alone) return [];
    this.together(lines.clock);
    const on = (n: number | undefined, { uid, pins }: Seat<SpiPeer>, what: string): boolean => n !== undefined && this.ends(n).some(([other, id]) => other === uid && pins[what]!.includes(id));
    return [...new Set(this.ends(lines.clock).flatMap(([uid, id]) => this.wiring.clocked.get(`${uid} ${id}`) ?? []))].flatMap((seat) =>
      on(lines.select, seat, 'select') || seat.peer.chosen() ? [{ uid: seat.uid, peer: seat.peer, hears: on(lines.out, seat, 'hears'), speaks: on(lines.in, seat, 'speaks') }] : [],
    );
  }

  /** Bytes over SPI that no part has heard, until one has heard something. */
  private unheard = 0;

  /** A part does not answer because it has no power. */
  private dark(key: string, { site: { item, uid } }: Device): void {
    const { tr, en } = titleOf(item);
    const feeds = this.wiring.feeds(uid);
    if (feeds) {
      const one = feeds.at ? 'HIGH' : 'LOW';
      // P1.08 is a name for the chip, no program can write it.
      const pin = /^P\d\.\d\d$/.test(feeds.by) ? (this.board.numbers.get(feeds.by) ?? feeds.by) : feeds.by;
      return this.note(key, `${tr} cevap vermiyor, çünkü elektriği kapalı: onu ${pin} pini ${one} iken alır. Programın başında ${pin} pinini OUTPUT yapıp ${one} ver.`, `${en} does not answer because its power is off: it gets it while pin ${pin} is ${one}. Make pin ${pin} an OUTPUT at the start of the program and set it ${one}.`);
    }
    const asleep = item.pins.flatMap((p) => (p.kind === 'supply' ? [this.wiring.bench.asleep(uid, p.id)] : [])).find((x) => x);
    const lacks = this.wiring.lacks(uid);
    const volts = (v: number, lang: string) => (Math.round(v * 10) / 10).toLocaleString(lang);
    if (!asleep && lacks && lacks.volts > 0.5) return this.note(key, `${tr} cevap vermiyor: ${lacks.pin} ucuna ${volts(lacks.volts, 'tr-TR')} V geliyor, en az ${volts(lacks.least, 'tr-TR')} V ister.`, `${en} does not answer: ${lacks.pin} gets ${volts(lacks.volts, 'en-US')} V and needs ${volts(lacks.least, 'en-US')} V or more.`);
    if (!asleep && lacks && suppliesOf(item).needed.length > 1) return this.note(key, `${tr} cevap vermiyor, çünkü ${lacks.pin} ucunda elektrik yok. Bu parçanın ${suppliesOf(item).needed.map((p) => p.label ?? p.id).join(' ve ')} uçlarının hepsi beslenmeli.`, `${en} does not answer because there is no power at ${lacks.pin}. All of ${suppliesOf(item).needed.map((p) => p.label ?? p.id).join(' and ')} need it.`);
    if (!asleep) return this.note(key, `${tr} cevap vermiyor, çünkü elektriği yok. + ve GND kablolarına bak.`, `${en} does not answer because it has no power. Look at its wires to plus and GND.`);
    const { pin } = asleep;
    const [by, one] = [pin.switched!.by, pin.switched!.at ? 'HIGH' : 'LOW'];
    this.note(key, `${tr} cevap vermiyor, çünkü elektriği yok: kartın ${pin.label ?? pin.id} pini yalnız ${by} ${one} iken elektrik verir. Programın başında ${by} pinini OUTPUT yapıp ${one} ver.`, `${en} does not answer because it has no power: pin ${pin.label ?? pin.id} of the board gives power only while ${by} is ${one}. Set ${by} to OUTPUT and ${one} at the beginning of the program.`);
  }

  /** Says why nobody listens to SPI, if there is a part that should. */
  private explainSpi(lines: SpiLines): void {
    const pinName = (n: number) => this.board.ids.get(n)?.[0] ?? String(n);
    for (const { device, on } of this.wiring.all()) {
      const { item, uid } = device.site;
      const { tr, en } = titleOf(item);
      const mine = (id: string | undefined): string | undefined => (id === undefined ? undefined : this.wiring.ends(device, id).find(([u, p]) => u === this.uid && this.board.numbers.has(p))?.[1]);
      for (const port of device.ports) {
        const pins = [port.clock, port.hears, port.speaks, port.select].map(mine);
        if (pins.every((p) => p === undefined)) continue;
        const key = `spi ${uid} ${port.clock}`;
        if (!on) return this.dark(key, device);
        const checks = [[port.clock, lines.clock], [port.hears, lines.out], ...(port.select !== undefined && lines.select !== undefined ? [[port.select, lines.select] as const] : [])] as const;
        for (const [i, [id, number]] of checks.entries()) {
          if (id === undefined || number === undefined || this.reach(number).some((c) => c.device === device && c.pin === id)) continue;
          const now = pins[[0, 1, 3][i]!];
          return now === undefined
            ? this.note(key, `${tr} cevap vermiyor: ${id} ucu kartın ${pinName(number)} pinine bağlı olmalı.`, `${en} does not answer: its ${id} belongs to pin ${pinName(number)} of the board.`)
            : this.note(key, `${tr} cevap vermiyor: ${id} ucu ${now} pinine bağlı, program ise ${pinName(number)} pinini kullanıyor.`, `${en} does not answer: its ${id} is connected to ${now}, but the program uses pin ${pinName(number)}.`);
        }
        // Some programs send a few bytes on purpose before they choose a chip, such as those for memory cards.
        if (port.select === undefined || lines.select !== undefined || !(this.unheard > 30)) continue;
        const now = pins[3];
        return now === undefined
          ? this.note(key, `${tr} dinlemiyor: ${port.select} ucunu kartın boş bir pinine bağla. Program konuşmadan önce o pini 0 yapmalı.`, `${en} does not listen: connect its ${port.select} to a free pin of the board. The program has to set that pin to 0 before it talks.`)
          : this.note(key, `${tr} dinlemiyor: ${port.select} ucu ${now} pinine bağlı ve o pin hep 1. Program konuşmadan önce onu 0 yapmalı.`, `${en} does not listen: its ${port.select} is connected to ${now}, and that pin stays 1. The program has to set it to 0 before it talks.`);
      }
    }
  }

  /** Says why nobody answers at an address. */
  private explain(data: number, clock: number, address: number): void {
    const key = `i2c ${address}`;
    const name = (d: Device): Text => titleOf(d.site.item);
    const pinName = (n: number) => this.board.ids.get(n)?.[0] ?? String(n);
    const here = this.i2c(data, clock);
    const dark = here.find((d) => !this.wiring.device(d.site.uid));
    const on = here.filter((d) => this.wiring.device(d.site.uid));
    const quiet = on.find((d) => d.advice);
    if (quiet) return this.advise(quiet);
    const behind = this.i2c(data, clock, true).find((d) => !here.includes(d) && addressOf(d) === address);
    if (behind) return this.note(`behind ${key}`, `${name(behind).tr} çoklayıcının arkasında ve o kanal kapalı. Program önce o kanalı açmalı.`, `${name(behind).en} is behind the multiplexer and that channel is closed. The program has to open that channel first.`);
    const others = [...on.filter((d) => addressOf(d) >= 0).map((d) => ({ at: hex(addressOf(d)), name: name(d) })), ...this.boards(data, clock).map((s) => ({ at: hex(s.peer.address), name: this.wiring.title(s.uid) }))];
    const [turned] = this.boards(clock, data);
    if (turned && !others.length) {
      const { tr, en } = this.wiring.title(turned.uid);
      return this.note(key, `${tr} ters bağlı: SDA ve SCL kablolarının yerini değiştir.`, `${en} is connected the wrong way round: swap the wires of SDA and SCL.`);
    }
    if (others.length)
      return this.note(key, `${hex(address)} adresinde kimse cevap vermiyor. Bu hatta şunlar var: ${others.map((o) => `${o.at} (${o.name.tr})`).join(', ')}.`, `Nobody answers at ${hex(address)}. On these wires there are: ${others.map((o) => `${o.at} (${o.name.en})`).join(', ')}.`);
    if (dark) return this.dark(key, dark);
    for (const { device } of this.wiring.all()) {
      const { item } = device.site;
      // A chip on the board is not meant when its address is another one.
      if (!item.i2c || (this.wiring.isAboard(device) && addressOf(device) !== address)) continue;
      const pins = ['I2C SDA', 'I2C SCL'].map((what) => {
        const id = pinWith(item, what)?.id;
        return id === undefined ? undefined : this.wiring.ends(device, id).find(([u, p]) => u === this.uid && this.board.numbers.has(p))?.[1];
      });
      const [sda, scl] = pins.map((id) => (id === undefined ? undefined : this.board.numbers.get(id)));
      if (sda === undefined && scl === undefined) continue;
      const { tr, en } = name(device);
      if (sda === clock && scl === data) return this.note(key, `${tr} ters bağlı: SDA ve SCL kablolarının yerini değiştir.`, `${en} is connected the wrong way round: swap the wires of SDA and SCL.`);
      if (sda === undefined || scl === undefined) return this.note(key, `${tr} cevap vermiyor, çünkü ${sda === undefined ? 'SDA' : 'SCL'} ucu karta bağlı değil.`, `${en} does not answer because its ${sda === undefined ? 'SDA' : 'SCL'} is not connected to the board.`);
      if (sda !== data || scl !== clock)
        return this.note(key, `${tr} ${pins[0]} ve ${pins[1]} pinlerine bağlı, program ise SDA için ${pinName(data)}, SCL için ${pinName(clock)} kullanıyor.`, `${en} is connected to ${pins[0]} and ${pins[1]}, but the program uses ${pinName(data)} for SDA and ${pinName(clock)} for SCL.`);
    }
    const own = without(this.reach(data), this.reach(clock));
    if (own) return this.note(key, own.tr, own.en);
    const silent = this.wiring.onBoth(this.uid, this.ends(data), this.ends(clock));
    if (silent) {
      const { tr, en } = this.wiring.title(silent.uid);
      if (silent.held) return this.note(`held ${key}`, `${tr} cevap vermiyor, çünkü RESET düğmesi basılı ya da RESET pini GND'ye bağlı. Programı bırakınca başlar.`, `${en} does not answer because its RESET button is pressed or its RESET pin is at GND. Its program starts when you let go.`);
      const line = silent.program.language === 'python' ? `I2CTarget(0, addr=${hex(address)}, mem=bytearray(8))` : `Wire.begin(${hex(address)});`;
      // Both boards got their power at the same moment, and this one was quicker.
      if (silent.machine.time < SOON) return this.note(`early ${key}`, `${tr} bu hatta, ama ${hex(address)} adresinde henüz cevap vermiyor. Onun programında ${line} yazmalı. Bu program da sormadan önce biraz beklemeli, örneğin setup() içinde delay(500);`, `${en} is on these wires, but it does not answer at ${hex(address)} yet. Its program needs ${line} And this program should wait a little before it asks, for example with delay(500); in setup().`);
      return this.note(key, `${tr} bu hatta, ama ${hex(address)} adresinde cevap vermiyor. Onun programında ${line} yazmalı.`, `${en} is on these wires, but it does not answer at ${hex(address)}. Its program needs ${line}`);
    }
    this.note(key, `${hex(address)} adresinde kimse cevap vermiyor. SDA ucu ${pinName(data)}, SCL ucu ${pinName(clock)} pinine bağlı olmalı.`, `Nobody answers at ${hex(address)}. SDA belongs to pin ${pinName(data)} and SCL to pin ${pinName(clock)}.`);
  }
}
