import { colorLight, limitOf, propOf, titleOf, type Item, type PropValues, type SenseName, type Text } from '@coff/catalog';
import { isFlat, isPulse, type Bench, type Picture, type PinHand, type Swing } from '@coff/project';
import type { Board } from './board.ts';
import { pinWith, type Contact, type Device, type Site } from './devices/device.ts';
import { kindOf } from './devices/index.ts';
import { Ws2812 } from './devices/lights.ts';
import { Tap, type Message } from './tap.ts';
import { Ear } from './uart.ts';

/** Pins that carry SPI. `select`: given when the library selects the part itself for this one exchange. */
export interface SpiLines {
  clock: number;
  out?: number | undefined;
  in?: number | undefined;
  select?: number | undefined;
}

/** The parts that a program can talk to. Fast lines are not worked out as volts: the bytes go straight to the part. */
export interface Bus {
  /** I2C: bytes for an address. 0: they arrived, 2: nobody answers, 3: the part refuses them. `hertz` is only for people who listen, here and below. */
  send(data: number, clock: number, address: number, bytes: readonly number[], hertz?: number): 0 | 2 | 3;
  /** I2C: asks an address for bytes. Undefined when nobody answers. */
  ask(data: number, clock: number, address: number, count: number, hertz?: number): number[] | undefined;
  /** SPI: sends bytes to everything that is selected and gives back what comes in meanwhile. */
  swap(lines: SpiLines, bytes: ArrayLike<number>, hertz?: number): number[];
  /** SPI: bytes of a picture that went to these parts directly. */
  pass?(lines: SpiLines, to: readonly Device[], count: number, hertz: number): void;
  /** Parts with power on the wire of a pin. */
  at(pin: number): readonly Contact[];
  /** Something hangs on the wire of a pin. */
  wired(pin: number): boolean;
  /** Serial line: the pin listens from now on. `room`: bytes that wait for the program at most. */
  listen(pin: number, baud: number, room: number): Ear;
  /** Serial line: says so when a part hangs on these two pins the wrong way round. */
  crossed?(receive: number, send: number): void;
  /** Serial line: the pin does not listen any more. */
  leave(pin: number): void;
  /** Serial line: sends bytes over a pin, one after the other. The first one starts in `later` seconds. */
  say(pin: number, bytes: string, baud: number, later: number): void;
}

/** Volts that surely count as 1 where the maker names no level. */
const HIGH_VOLTS = 1.5;
/** Seconds between two looks at the supply of a part. */
const LOOK = 1e-3;

/** The surroundings of one part. */
class Place implements Site {
  readonly uid: string;
  readonly item: Item;
  props: PropValues | undefined;
  /** What programs do with its pins: the share of the time they are 1. */
  readonly told = new Map<string, number>();
  on = false;
  looked = -1;
  protected readonly wiring: Wiring;
  private readonly ground: string | undefined;

  constructor(wiring: Wiring, uid: string, item: Item, props: PropValues | undefined) {
    this.wiring = wiring;
    this.uid = uid;
    this.item = item;
    this.props = props;
    this.ground = item.pins.find((p) => p.kind === 'ground' && wiring.bench.wired(uid, p.id))?.id;
  }

  now = (): number => Math.max(this.wiring.now, this.wiring.bench.time);
  sense = (id: SenseName): number => this.wiring.bench.sense(this.uid, id);
  finger = (): readonly [x: number, y: number] | undefined => this.wiring.bench.finger(this.uid);
  load(amps: number): void {
    this.wiring.bench.load(this.uid, amps);
  }
  volts = (pin: string): number | undefined => (this.ground === undefined ? undefined : this.wiring.bench.probe(this.uid, pin, this.ground));

  level(pin: string): number | undefined {
    const told = this.told.get(pin);
    if (told !== undefined) return told;
    const volts = this.volts(pin);
    if (volts === undefined) return undefined;
    const p = this.item.pins.find((x) => x.id === pin);
    return volts >= (limitOf(this.item, 'inputHighVoltsMin', p ? { pin: p } : {})?.value ?? HIGH_VOLTS) ? 1 : 0;
  }

  drive(pin: string, hand: PinHand | undefined, volts?: number): void {
    this.wiring.bench.drive(this.uid, pin, hand, volts);
  }

  slide(share: number): void {
    this.wiring.bench.slide(this.uid, share);
  }

  swing(pin: string, wave: (Swing & { ohms: number }) | undefined): void {
    this.wiring.bench.swing(this.uid, pin, wave);
  }

  others(pin: string): readonly Contact[] {
    return this.wiring.contacts(this.uid, pin);
  }

  say(pin: string, bytes: string, baud: number, at = this.now()): void {
    this.wiring.say(this.uid, pin, bytes, baud, at);
  }

  near<T extends Device>(kind: abstract new (...values: never[]) => T): T[] {
    return [...this.wiring.all()].flatMap(({ device, on }) => (on && device instanceof kind ? [device] : []));
  }

  /** Whether the supply is high enough to work. */
  get fed(): boolean {
    if (!this.ground || this.volts(this.ground) === undefined) return false;
    const least = limitOf(this.item, 'supplyVoltsMin')?.value ?? 2.5;
    return this.item.pins.some((p) => (p.kind === 'supply' || p.kind === 'rail') && (this.volts(p.id) ?? 0) >= 0.88 * Math.min(least, p.volts ?? least));
  }
}

/** A colour light that is soldered on a board. It has power as long as its board has some. */
class Aboard extends Place {
  private readonly feeds: string | undefined;
  constructor(wiring: Wiring, uid: string, { item, feeds }: Own) {
    super(wiring, uid, item, undefined);
    this.feeds = feeds;
  }
  /** Its current is part of what the board needs. */
  override load(): void {}
  override get fed(): boolean {
    return this.feeds === undefined || (this.told.get(this.feeds) ?? 0) > 0.5;
  }
}

/** The light of a board as if it were a part of its own. */
interface Own {
  item: Item;
  pins: ReadonlySet<string>;
  feeds: string | undefined;
}
const owns = new WeakMap<Item, { own: Own | undefined }>();
function ownOf(board: Item): Own | undefined {
  let known = owns.get(board);
  if (!known) {
    const light = colorLight(board);
    const { i2c: _, contacts: __, ...rest } = board;
    const own = light && { item: { ...rest, drawing: [light.shape], works: { as: 'ws2812', pins: { data: light.data }, source: '', where: '' } } as Item, pins: new Set([light.data, light.feeds ?? light.data]), feeds: light.feeds };
    owns.set(board, (known = { own }));
  }
  return known.own;
}

/** Everything on the desk that understands messages, and who is connected with whom. */
export class Wiring {
  bench: Bench;
  /** Second at which the program is that talks right now. It may be ahead of the circuit. */
  now = 0;
  /** Somebody who writes down what is said. */
  tap: Tap | undefined;
  private readonly places = new Map<string, { place: Place; device: Device }>();
  private readonly known = new Map<string, Contact[]>();
  private version = -1;
  private readonly speakers: () => Iterable<{ uid: string; hands: ReadonlyMap<string, PinHand> }>;

  /** `speakers`: the boards with a program and what they do with their pins. */
  constructor(bench: Bench, speakers: () => Iterable<{ uid: string; hands: ReadonlyMap<string, PinHand> }>) {
    this.bench = bench;
    this.speakers = speakers;
    this.move(bench);
  }

  /** The circuit was changed. Parts that are still there keep what they know. */
  move(bench: Bench): void {
    this.bench = bench;
    const old = new Map(this.places);
    this.places.clear();
    for (const { uid, item: id, props } of bench.project.items) {
      const found = bench.items.get(id);
      const own = found && ownOf(found);
      const item = own?.item ?? found;
      const Kind = own ? Ws2812 : item && kindOf(item);
      if (!item || !Kind) continue;
      const before = old.get(uid);
      const place = own ? new Aboard(this, uid, own) : new Place(this, uid, item, props);
      if (before?.place.item === item) {
        place.on = before.place.on;
        const { device } = before;
        (device as { site: Site }).site = place;
        this.places.set(uid, { place, device });
      } else this.places.set(uid, { place, device: new Kind(place) });
    }
    this.version = -1;
  }

  /** The part, as long as it has power. */
  device(uid: string): Device | undefined {
    const entry = this.places.get(uid);
    return entry && this.awake(entry) ? entry.device : undefined;
  }

  /** What its display shows. */
  picture(uid: string): Picture | undefined {
    const device = this.device(uid);
    return device ? device.picture() : this.remains(uid);
  }

  /** What people still see on its display when the power is gone. */
  remains = (uid: string): Picture | undefined => this.places.get(uid)?.device.remains();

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
  }

  /** Pins of parts on the wire of this pin. */
  contacts(uid: string, pin: string): readonly Contact[] {
    this.refresh();
    const key = `${uid} ${pin}`;
    let list = this.known.get(key);
    if (!list) {
      list = this.bench.reach(uid, pin).flatMap(([other, id]) => {
        const entry = this.places.get(other);
        return entry && !(entry.place instanceof Aboard) ? [{ device: entry.device, pin: id }] : [];
      });
      const own = this.places.get(uid);
      if (own && ownOf(this.bench.items.get(this.bench.project.items.find((p) => p.uid === uid)!.item)!)?.pins.has(pin)) list.push({ device: own.device, pin });
      this.known.set(key, list);
    }
    return list;
  }

  /** Pins of boards that listen to a serial line. */
  private readonly ears = new Map<string, Ear>();

  /** A pin of a board listens from now on. Undefined: it stops. */
  listen(uid: string, pin: string, ear: Ear | undefined): void {
    if (ear) this.ears.set(`${uid} ${pin}`, ear);
    else this.ears.delete(`${uid} ${pin}`);
  }

  /** The program of a board starts again and has not opened any line yet. */
  deafen(uid: string): void {
    for (const key of this.ears.keys()) if (key.startsWith(`${uid} `)) this.ears.delete(key);
  }

  /** Bytes go over the wire of a pin to everybody who listens there. */
  say(uid: string, pin: string, bytes: string, baud: number, at: number): void {
    const others = this.bench.reach(uid, pin);
    if (this.tap && bytes) {
      const to = [...new Set(others.filter(([other, id]) => other !== uid && (this.ears.has(`${other} ${id}`) || this.places.has(other))).map(([other]) => other))];
      const time = (10 * bytes.length) / baud;
      this.tap.add({ at, bus: 'uart', from: uid, pins: { TX: pin }, to, hertz: baud }, Array.from(bytes, (c) => c.charCodeAt(0) & 255), [], 20 / baud, at + time);
    }
    // Two holes of the same board on this wire are still one ear.
    for (const ear of new Set(others.map(([other, id]) => this.ears.get(`${other} ${id}`)))) ear?.hear(bytes, baud, at);
    for (const [other, id] of others) {
      const entry = this.places.get(other);
      if (entry && !(entry.place instanceof Aboard) && this.awake(entry)) entry.device.hear(id, bytes, baud, at);
    }
  }

  /** A program does something with a pin. `quiet`: it did so before, nothing changes now. */
  tell(uid: string, pin: string, hand: PinHand | undefined, quiet = false): void {
    for (const c of this.contacts(uid, pin)) {
      const entry = this.places.get(c.device.site.uid)!;
      const { told } = entry.place;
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
  const { addresses, legs, leg } = site.item.i2c!;
  if (leg) {
    const near = site.others(leg.pin);
    const on = (name: string) => near.some((c) => c.device === device && site.item.pins.find((p) => p.id === c.pin)?.functions?.includes(name));
    const level = site.level(leg.pin);
    const joined = on('I2C SDA') ? leg.sda : on('I2C SCL') ? leg.scl : level === undefined ? undefined : level > 0.5 ? leg.plus : leg.ground;
    if (joined) return Number(joined);
  }
  const chosen = propOf(site.item, site.props, 'address');
  if (!legs && chosen !== undefined) return Number(chosen);
  const place = (legs ?? []).reduce((sum, leg, i) => sum + ((site.level(leg) ?? 0) > 0.5 ? 2 ** i : 0), 0);
  return Number(addresses[Math.min(place, addresses.length - 1)]);
}

/** Parts whose I2C pins hang on these two wires. */
const between = (data: readonly Contact[], clock: readonly Contact[]): Device[] =>
  data
    .filter(({ device, pin }) => device.site.item.i2c && pinWith(device.site.item, 'I2C SDA')?.id === pin && clock.some((c) => c.device === device && c.pin === pinWith(device.site.item, 'I2C SCL')?.id))
    .map(({ device }) => device);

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

  listen(pin: number, baud: number, room: number): Ear {
    const ear = new Ear(baud, room, this.now);
    for (const id of this.board.ids.get(pin) ?? []) this.wiring.listen(this.uid, id, ear);
    this.carries.set(pin, 'UART RX');
    return ear;
  }

  crossed(receive: number, send: number): void {
    const [here, there] = [receive, send].map((n) => this.board.ids.get(n)?.[0] ?? String(n));
    for (const { device, pin } of this.reach(send)) {
      const { item, uid } = device.site;
      const [out, into] = [pinWith(item, 'UART TX')?.id, pinWith(item, 'UART RX')?.id];
      if (pin !== out) continue;
      const { tr, en } = titleOf(item);
      this.note(`uart ${uid}`, `${tr} ters bağlı. Program ${here} pininden dinliyor: ${out} ucunu oraya tak.${into ? ` Program ${there} pininden gönderiyor: ${into} ucunu da oraya tak.` : ''}`, `${en} is connected the wrong way round. The program listens at ${here}: ${out} belongs there.${into ? ` The program sends from ${there}: ${into} belongs there.` : ''}`);
    }
  }

  leave(pin: number): void {
    for (const id of this.board.ids.get(pin) ?? []) this.wiring.listen(this.uid, id, undefined);
  }

  say(pin: number, bytes: string, baud: number, later: number): void {
    this.carries.set(pin, 'UART TX');
    for (const id of this.wires(pin)) this.wiring.say(this.uid, id, bytes, baud, this.now() + later);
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

  private find(data: number, clock: number, address: number): Device | undefined {
    this.wiring.now = this.now();
    this.carries.set(data, 'I2C SDA').set(clock, 'I2C SCL');
    const on = this.i2c(data, clock).filter((d) => this.wiring.device(d.site.uid));
    const same = on.filter((d) => addressOf(d) === address);
    if (same.length > 1) this.twins(same, address);
    return same[0] ?? on.map((d) => d.beside(address)).find((d) => d !== undefined);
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

  send(data: number, clock: number, address: number, bytes: readonly number[], hertz?: number): 0 | 2 | 3 {
    const device = this.find(data, clock, address);
    if (!device && address === 0 && this.tellAll(data, clock, bytes)) return 0;
    // A program that only looks who is there gets no advice.
    if (!device && bytes.length) this.explain(data, clock, address);
    const answer = !device ? 2 : !bytes.length || device.receive(bytes) ? 0 : 3;
    if (device) this.advise(device);
    this.wiring.tap?.note({ ...this.head('i2c', { SDA: data, SCL: clock }, device ? [device] : [], hertz), address, asks: false, answer }, bytes);
    return answer;
  }

  /** Address 0 is for everybody: it is answered when one of them knows what the bytes mean. */
  private tellAll(data: number, clock: number, bytes: readonly number[]): boolean {
    const known = this.i2c(data, clock).filter((d) => this.wiring.device(d.site.uid) && d.general(bytes));
    if (known.length) this.wiring.tap?.note({ ...this.head('i2c', { SDA: data, SCL: clock }, known, undefined), address: 0, asks: false, answer: 0 }, bytes);
    return known.length > 0;
  }

  /** What a listener writes at the top of a message of this board. */
  private head(bus: Message['bus'], lines: Record<string, number | undefined>, to: readonly Device[], hertz: number | undefined) {
    const pins = Object.fromEntries(Object.entries(lines).flatMap(([what, n]) => (n === undefined ? [] : [[what, this.board.ids.get(n)?.[0] ?? String(n)]])));
    return { at: this.now(), bus, from: this.uid, pins, to: to.map((d) => d.site.uid), hertz };
  }

  ask(data: number, clock: number, address: number, count: number, hertz?: number): number[] | undefined {
    const device = this.find(data, clock, address);
    if (!device) this.explain(data, clock, address);
    const back = device?.request(count);
    this.wiring.tap?.note({ ...this.head('i2c', { SDA: data, SCL: clock }, device ? [device] : [], hertz), address, asks: true, answer: back ? 0 : 2 }, [], back);
    return back;
  }

  /** A part knows best why it does not do what the program wants. */
  private advise({ advice, site }: Device): void {
    if (advice) this.note(`advice ${site.uid} ${advice.en}`, advice.tr, advice.en);
  }

  pass(lines: SpiLines, to: readonly Device[], count: number, hertz: number): void {
    this.listenTo(lines, to, [], [], count, hertz);
  }

  /** Bytes over SPI for whoever listens. */
  private listenTo(lines: SpiLines, to: readonly Device[], sent: ArrayLike<number>, back: ArrayLike<number>, count: number, hertz = 4e6): void {
    const { tap } = this.wiring;
    if (!tap) return;
    const head = this.head('spi', { SCK: lines.clock, MOSI: lines.out, MISO: lines.in, CS: lines.select }, to, hertz);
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
    if (listeners.some((l) => l.hears || l.speaks)) this.unheard = -Infinity;
    else {
      this.unheard += bytes.length;
      this.explainSpi(lines);
    }
    // Around each exchange the pin goes down and up again.
    if (asked) for (const { device, port } of listeners) if (port.select !== undefined) device.edge(port.select, false);
    const back = Array.from(bytes, (byte) => {
      let back = 255;
      for (const { device, port, hears, speaks } of listeners) {
        const answer = device.swap(hears ? byte : 255, port);
        if (speaks && answer !== undefined) back = answer;
      }
      return back;
    });
    for (const { device } of listeners) this.advise(device);
    if (asked) for (const { device, port } of listeners) if (port.select !== undefined) device.edge(port.select, true);
    if (this.wiring.tap) {
      if (asked) this.wiring.tap.cut();
      this.listenTo(lines, listeners.filter((l) => l.hears || l.speaks).map((l) => l.device), bytes, back, bytes.length, hertz);
    }
    return back;
  }

  /** Bytes over SPI that no part has heard, until one has heard something. */
  private unheard = 0;

  /** Says why nobody listens to SPI, if there is a part that should. */
  private explainSpi(lines: SpiLines): void {
    const pinName = (n: number) => this.board.ids.get(n)?.[0] ?? String(n);
    for (const { device, on } of this.wiring.all()) {
      const { item, uid } = device.site;
      const { tr, en } = titleOf(item);
      const mine = (id: string | undefined): string | undefined => (id === undefined ? undefined : this.wiring.bench.reach(uid, id).find(([u, p]) => u === this.uid && this.board.numbers.has(p))?.[1]);
      for (const port of device.ports) {
        const pins = [port.clock, port.hears, port.speaks, port.select].map(mine);
        if (pins.every((p) => p === undefined)) continue;
        const key = `spi ${uid} ${port.clock}`;
        if (!on) return this.note(key, `${tr} cevap vermiyor, çünkü elektriği yok. + ve GND kablolarına bak.`, `${en} does not answer because it has no power. Look at its wires to plus and GND.`);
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
    const others = on.filter((d) => addressOf(d) >= 0).map((d) => ({ at: hex(addressOf(d)), name: name(d) }));
    if (others.length)
      return this.note(key, `${hex(address)} adresinde kimse cevap vermiyor. Bu hatta şunlar var: ${others.map((o) => `${o.at} (${o.name.tr})`).join(', ')}.`, `Nobody answers at ${hex(address)}. On these wires there are: ${others.map((o) => `${o.at} (${o.name.en})`).join(', ')}.`);
    if (dark) return this.note(key, `${name(dark).tr} cevap vermiyor, çünkü elektriği yok. + ve GND kablolarına bak.`, `${name(dark).en} does not answer because it has no power. Look at its wires to plus and GND.`);
    for (const { device } of this.wiring.all()) {
      const { item, uid } = device.site;
      if (!item.i2c) continue;
      const pins = ['I2C SDA', 'I2C SCL'].map((what) => {
        const id = pinWith(item, what)?.id;
        return id === undefined ? undefined : this.wiring.bench.reach(uid, id).find(([u, p]) => u === this.uid && this.board.numbers.has(p))?.[1];
      });
      const [sda, scl] = pins.map((id) => (id === undefined ? undefined : this.board.numbers.get(id)));
      if (sda === undefined && scl === undefined) continue;
      const { tr, en } = name(device);
      if (sda === clock && scl === data) return this.note(key, `${tr} ters bağlı: SDA ve SCL kablolarının yerini değiştir.`, `${en} is connected the wrong way round: swap the wires of SDA and SCL.`);
      if (sda === undefined || scl === undefined) return this.note(key, `${tr} cevap vermiyor, çünkü ${sda === undefined ? 'SDA' : 'SCL'} ucu karta bağlı değil.`, `${en} does not answer because its ${sda === undefined ? 'SDA' : 'SCL'} is not connected to the board.`);
      if (sda !== data || scl !== clock)
        return this.note(key, `${tr} ${pins[0]} ve ${pins[1]} pinlerine bağlı, program ise SDA için ${pinName(data)}, SCL için ${pinName(clock)} kullanıyor.`, `${en} is connected to ${pins[0]} and ${pins[1]}, but the program uses ${pinName(data)} for SDA and ${pinName(clock)} for SCL.`);
    }
    this.note(key, `${hex(address)} adresinde kimse cevap vermiyor. SDA ucu ${pinName(data)}, SCL ucu ${pinName(clock)} pinine bağlı olmalı.`, `Nobody answers at ${hex(address)}. SDA belongs to pin ${pinName(data)} and SCL to pin ${pinName(clock)}.`);
  }
}
