import { job } from './hire.ts';
import { act, fact, HOUR, Leaf, Model, share, state, WARM, type Around, type Fact, type Figure, type Site } from './model.ts';
import { clamp, CONDUCTS, Room, through } from './physics.ts';
import { box, C, ground, group, skyColor, tree, tube, ball, type Move, type Piece, type Vec } from './pieces.ts';

/** Square metres of all sides of a box in millimetres. */
const sides = ([w, d, h]: Vec): number => (2 * (w * d + w * h + d * h)) / 1e6;
/** Grams of a square metre of foam board 5 mm thick, and joules that warm a gram of it: half of it goes along with the air. */
const BOARD = { thick: 5, holds: 350 } as const;

/** A model room of foam board with a front of clear plastic. */
function roomOf(size: Vec, celsius: number, airs = 6): Room {
  const all = sides(size);
  return new Room({ litres: (size[0] * size[1] * size[2]) / 1e6, loses: all * through(BOARD.thick, CONDUCTS.foam), holds: all * BOARD.holds * 0.5, airs, celsius });
}

/** Share of the light outside that comes through the windows of a room. */
const WINDOW = 0.012;

/** Walls, a floor and a window of a room that is open to the viewer. */
function shell([w, d, h]: Vec, color: string, floor: string): Piece[] {
  return [
    box([w / 2, d / 2, -8], [w + 12, d + 12, 8], floor, { flat: true }),
    box([-3, d / 2, 0], [6, d + 12, h], color),
    box([w + 3, d / 2, 0], [6, d + 12, h], color),
    // The wall at the back has a hole for the window.
    box([w / 2, d + 3, 0], [w, 6, 74], color),
    box([w / 2, d + 3, 176], [w, 6, h - 176], color),
    ...[-1, 1].map((s) => box([w / 2 + s * (w / 4 + 35), d + 3, 74], [w / 2 - 70, 6, 102], color)),
    box([w / 2, d + 8, 70], [144, 1, 110], '#8cc8f0', { id: 'sky', flat: true }),
    ...[-1, 1].map((s) => box([w / 2 + s * 70, d - 1, 72], [4, 6, 106], C.white)),
    ...[72, 124, 176].map((z) => box([w / 2, d - 1, z], [144, 6, 4], C.white)),
    box([w / 2, d + 3, 74], [140, 2, 102], C.glass, { clear: 0.7 }),
  ];
}

const person = (id: string, tr: string, en: string, at: Vec, more: Partial<Site['figures'][number]> = {}): Site['figures'][number] => ({ id, name: { tr, en }, kind: 'person', color: C.cloth, at, speed: 90, ...more });

// A room with a lamp, curtains, a heater, a window and a fan.
const ROOM: Vec = [420, 260, 220];

/** What a room and a small house have in common: the air in them, and somebody who comes and goes. */
abstract class Living extends Model {
  protected readonly room: Room = roomOf(this.site.size, 20);
  protected readonly window = new Leaf({ travel: 90, seconds: 1.5 });
  /** Watts of the heater. */
  protected abstract readonly heats: number;
  /** Watt-hours that it has used, and seconds that somebody was cold. */
  protected used = 0;
  protected override readonly routine: readonly (readonly [number, string])[] = [[3, 'enter'], [14, 'leave']];
  protected override readonly acts: Record<string, () => void> = { enter: () => this.enter(), leave: () => this.leave(), window: () => void (this.hand = !this.hand) };
  /** A person has opened the window by hand. */
  protected hand = false;
  protected override readonly pushers = {
    warmth: { celsius: (v: number) => void (this.room.celsius = v), humidity: (v: number) => void (this.room.humidity = v) },
    light: { lux: (v: number) => this.sky.lighten((v - this.lamps) / (WINDOW * this.shines)) },
    motion: { motion: (v: number) => void (v && this.enter()) },
  };

  private get one(): Figure {
    return this.figure('person');
  }

  protected enter(): void {
    const { one } = this;
    if (one.away) Object.assign(one, { x: this.site.size[0] - 14, y: 60, turned: 180, away: false });
    // Somebody who sits still moves a little now and then, and only then a motion sensor sees them.
    one.way = [[this.site.size[0] * 0.55, 70], [this.site.size[0] * 0.3, 90], 2, [this.site.size[0] * 0.3 + 4, 90], 2, [this.site.size[0] * 0.3, 90]];
  }

  protected leave(): void {
    const { one } = this;
    one.way = [[this.site.size[0] - 14, 60], () => void (one.away = true)];
  }

  protected get heating(): number {
    return this.on('heater');
  }

  /** How far the curtain lets the light in. */
  protected get clear(): number {
    return 1;
  }

  /** Share of the light at the window that gets past the curtain. */
  private get shines(): number {
    return 0.02 + 0.98 * this.clear;
  }

  private get lamps(): number {
    return this.lit('lamp', 200) + this.lit('strip', 200);
  }

  protected get lux(): number {
    return this.sky.lux * WINDOW * this.shines + this.lamps;
  }

  protected air(h: number): void {
    const { room, sky } = this;
    if (this.hired('window')) this.loads.set('window', this.window.step(h, this.power('window'), true));
    else this.window.at = clamp(this.window.at + (this.hand ? h : -h), 0, 1);
    const sun = sky.watts * 0.015 * this.clear * 0.3;
    room.step(h, this.heats * this.heating + sun + (this.one.away ? 0 : 1), sky, this.window.at, 8 * this.on('fan'));
    this.used += (this.heats * this.heating * h) / 3600;
  }

  around(id: string): Around {
    const { room } = this;
    const [w, d] = this.site.size;
    return { celsius: room.celsius, humidity: room.humidity, lux: this.lux, loudness: this.one.way.length && !this.one.away ? Math.max(25, this.loud()) : this.loud(), motion: this.motion(0, 0, w, d), co2: this.one.away ? 450 : 900, ...(id === 'outside' && this.outside) };
  }

  protected scenery(): Record<string, Move> {
    return {
      sky: { color: skyColor(this.sky.lux, this.sky.weather), glow: clamp(Math.log10(Math.max(1, this.sky.lux)) / 5) },
      flap: { turned: -70 * this.window.at },
      heater: { color: this.heating > 0.5 ? '#e2683c' : C.steel, glow: this.heating * 0.5 },
      blades: { roll: this.spun },
    };
  }
  protected spun = 0;
}

class SmartRoom extends Living {
  protected readonly heats = 30;
  private readonly curtain = new Leaf({ travel: 70, seconds: 1.5, drum: 16, at: 1 });

  protected override get clear(): number {
    return this.curtain.at;
  }

  protected step(h: number): void {
    this.loads.set('curtain', this.curtain.step(h, this.power('curtain'), this.hired('curtain')));
    this.spun = (this.spun + 900 * h * this.power('fan').share) % 360;
    this.air(h);
  }

  facts(): Fact[] {
    return [fact('Odanın sıcaklığı', 'Temperature in the room', this.room.celsius, '°C', 1), fact('Odanın ışığı', 'Light in the room', this.lux, 'lx', this.lux < 10 ? 1 : 0), share('Perde açık', 'Curtain open', this.curtain.at), share('Pencere açık', 'Window open', this.window.at)];
  }

  moves(): Record<string, Move> {
    const wide = 1 - 0.78 * this.curtain.at;
    return { ...this.scenery(), left: { grow: [wide, 1, 1], at: [ROOM[0] / 2 - 78 + 38 * wide, ROOM[1] - 10, 62] }, right: { grow: [wide, 1, 1], at: [ROOM[0] / 2 + 78 - 38 * wide, ROOM[1] - 10, 62] } };
  }
}

const flap = (w: number, d: number): Piece[] => [group('flap', [w / 2 - 68, d - 4, 76]), box([34, 0, 0], [66, 3, 98], C.glass, { on: 'flap', clear: 0.55, smooth: true })];

export const SMART: Site = {
  id: 'room',
  title: { tr: 'Akıllı oda', en: 'Clever room' },
  tip: { tr: 'Lamba, perde, ısıtıcı, pencere ve vantilatör devrenin elinde. Isı ve ışık gerçek hızda değişir.', en: 'Lamp, curtain, heater, window and fan are in the hands of the circuit. Heat and light change as quickly as in reality.' },
  size: ROOM,
  jobs: [
    job('lamp', 'Tavan lambası', 'Lamp on the ceiling', ['light', 'relay'], [210, 130, 196], 'down'),
    job('curtain', 'Perde', 'Curtain', ['servo', 'motor'], [300, 246, 190], 'front'),
    job('heater', 'Isıtıcı', 'Heater', ['relay', 'light'], [350, 226, 8], 'up'),
    job('window', 'Pencere', 'Window', ['servo', 'motor'], [124, 244, 62], 'front'),
    job('fan', 'Vantilatör', 'Fan', ['fan', 'motor', 'relay'], [64, 226, 78], 'front'),
    job('warmth', 'Sıcaklığı ölçen', 'Measures the temperature', ['celsius', 'humidity'], [6, 150, 120], 'right'),
    job('light', 'Işığı ölçen', 'Measures the light', ['lux'], [6, 90, 130], 'right'),
    job('motion', 'Odadakini gören', 'Sees somebody in the room', ['motion', 'centimetres'], [414, 220, 180], 'left'),
    job('button', 'Duvardaki düğme', 'Button on the wall', ['button', 'touch', 'knob'], [414, 120, 96], 'left'),
    job('strip', 'Işık şeridi', 'Light strip', ['light', 'screen'], [210, 244, 52], 'front'),
    job('sound', 'Ses', 'Sound', ['sound'], [60, 200, 36], 'up'),
    job('ear', 'Sesi duyan', 'Hears sounds', ['loudness'], [6, 60, 90], 'right'),
    job('screen', 'Ekran', 'Display', ['screen'], [6, 200, 124], 'right', { wide: 50 }),
  ],
  settings: [WARM(8), HOUR(19)],
  acts: [act('enter', 'Biri girsin', 'Somebody comes in'), act('leave', 'Çıksın', 'They go out'), act('window', 'Pencereyi elle aç ya da kapat', 'Open or shut the window by hand')],
  figures: [person('person', 'Odadaki kişi', 'Person in the room', [406, 60, 0], { away: true, turned: 180 })],
  pieces: [
    ...shell(ROOM, C.wall, C.wood),
    ...flap(ROOM[0], ROOM[1]),
    box([ROOM[0] / 2, ROOM[1] - 10, 184], [196, 6, 5], C.dark),
    box([172, ROOM[1] - 10, 62], [76, 5, 122], C.cloth, { id: 'left' }),
    box([248, ROOM[1] - 10, 62], [76, 5, 122], C.cloth, { id: 'right' }),
    box([210, 130, 210], [10, 262, 8], C.wood),
    tube([210, 130, 198], 40, 10, C.white, { lit: 'lamp' }),
    box([350, 240, 0], [90, 22, 52], C.steel, { id: 'heater', smooth: true }),
    box([62, 214, 0], [90, 60, 36], C.wood),
    tube([64, 226, 36], 6, 30, C.dark),
    group('blades', [64, 210, 78]),
    box([0, 0, -26], [10, 2, 52], C.cool, { on: 'blades' }),
    box([0, 0, -5], [52, 2, 10], C.cool, { on: 'blades' }),
    box([120, 110, 0], [150, 96, 1], C.red, { flat: true }),
    box([40, 100, 0], [56, 118, 26], C.cloth),
    box([16, 100, 26], [12, 118, 30], C.cloth),
    box([ROOM[0] - 2, 60, 0], [4, 62, 150], C.wood),
    ball([ROOM[0] - 6, 38, 74], 6, C.yellow),
    tube([300, 60, 0], 26, 24, C.brick),
    ball([300, 60, 20], 40, C.leaf),
  ],
  roofed: true,
  make: SmartRoom,
};

// A small house that wants to stay warm. A knob or buttons set how warm.
const HOUSE: Vec = [360, 260, 220];

class House extends Living {
  protected readonly heats = 45;
  private starts = 0;
  private was = false;
  private seconds = 0;
  private near = 0;

  protected step(h: number): void {
    const on = this.heating > 0.5;
    if (on && !this.was) this.starts++;
    this.was = on;
    this.spun = (this.spun + 900 * h * this.power('fan').share) % 360;
    this.air(h);
    this.seconds += h;
    if (this.room.celsius >= 19 && this.room.celsius <= 24) this.near += h;
    if (this.room.celsius > 32 && on) this.say('Ev çok ısındı, ısıtıcı hâlâ açık.', 'The house is far too warm and the heater is still on.');
  }

  facts(): Fact[] {
    return [fact('Evin içi', 'Inside', this.room.celsius, '°C', 1), fact('Dışarısı', 'Outside', this.sky.celsius, '°C', 1), fact('Isıtıcının harcadığı', 'Used by the heater', this.used, 'Wh', 2), fact('Isıtıcı kaç kez açıldı', 'Times the heater went on', this.starts), share('19 ile 24 derece arasında geçen süre', 'Time between 19 and 24 degrees', this.seconds ? this.near / this.seconds : 0)];
  }

  moves(): Record<string, Move> {
    const smoke = this.heating > 0.5;
    const puff = (i: number) => ((this.time / 2 + i / 3) % 1);
    return { ...this.scenery(), ...Object.fromEntries([0, 1, 2].map((i) => [`puff${i}`, { hidden: !smoke, at: [300 + 14 * puff(i), 200, 300 + 70 * puff(i)] as const, grow: [0.5 + puff(i), 0.5 + puff(i), 0.5 + puff(i)] as const }])) };
  }
}

export const THERMOSTAT: Site = {
  id: 'house',
  title: { tr: 'Sıcak ev', en: 'Warm house' },
  tip: { tr: 'Küçük bir ev modeli: köpük levhadan duvarları ısı kaybeder. Isıtıcıyı bir röle açar.', en: 'A small model of a house: its walls of foam board lose heat. A relay switches the heater.' },
  size: HOUSE,
  from: -12,
  jobs: [
    job('heater', 'Isıtıcı', 'Heater', ['relay', 'light'], [300, 226, 8], 'up'),
    job('warmth', 'Sıcaklığı ölçen', 'Measures the temperature', ['celsius', 'tip', 'humidity'], [6, 150, 120], 'right'),
    job('outside', 'Dışarıyı ölçen', 'Measures the outside', ['celsius', 'tip'], [-10, 90, 120], 'left'),
    job('set', 'Sıcaklığı seçen düğme', 'Knob that sets the temperature', ['knob', 'keypad'], [354, 130, 96], 'left'),
    job('button', 'Düğme', 'Button', ['button', 'touch'], [354, 90, 96], 'left'),
    job('up', 'Daha sıcak düğmesi', 'Button for warmer', ['button', 'touch'], [354, 170, 96], 'left'),
    job('fan', 'Vantilatör', 'Fan', ['fan', 'motor', 'relay'], [64, 226, 78], 'front'),
    job('window', 'Pencere', 'Window', ['servo', 'motor'], [94, 244, 62], 'front'),
    job('lamp', 'Lamba', 'Lamp', ['light', 'relay'], [180, 130, 196], 'down'),
    job('light', 'Işığı ölçen', 'Measures the light', ['lux'], [6, 90, 130], 'right'),
    job('screen', 'Ekran', 'Display', ['screen'], [180, 254, 190], 'front', { wide: 60 }),
    job('sound', 'Ses', 'Sound', ['sound'], [60, 200, 36], 'up'),
    job('motion', 'Evdekini gören', 'Sees somebody in the house', ['motion'], [354, 220, 180], 'left'),
  ],
  settings: [WARM(5), HOUR()],
  acts: [act('window', 'Pencereyi elle aç ya da kapat', 'Open or shut the window by hand'), act('enter', 'Biri girsin', 'Somebody comes in'), act('leave', 'Çıksın', 'They go out')],
  figures: [person('person', 'Evdeki kişi', 'Person in the house', [346, 60, 0], { away: true, turned: 180, color: C.red })],
  pieces: [
    box([180, 140, -20], [520, 400, 12], C.grass, { flat: true }),
    ...shell(HOUSE, C.cool, C.wood),
    ...flap(HOUSE[0], HOUSE[1]),
    { shape: 'cone', at: [180, 166, 220], size: [420, 200, 90], color: C.roof, clear: 0 },
    box([300, 200, 250], [30, 30, 50], C.brick),
    ...[0, 1, 2].map((i) => ball([300, 200, 300], 26, '#d8dcdc', { id: `puff${i}`, clear: 0.5 })),
    box([300, 240, 0], [90, 22, 52], C.steel, { id: 'heater', smooth: true }),
    box([62, 214, 0], [90, 60, 36], C.wood),
    tube([64, 226, 36], 6, 30, C.dark),
    group('blades', [64, 210, 78]),
    box([0, 0, -26], [10, 2, 52], C.cool, { on: 'blades' }),
    box([0, 0, -5], [52, 2, 10], C.cool, { on: 'blades' }),
    tube([180, 130, 198], 40, 10, C.white, { lit: 'lamp' }),
    box([160, 110, 0], [150, 90, 1], C.blue, { flat: true }),
    box([40, 90, 0], [50, 100, 26], C.orange),
    box([16, 90, 26], [10, 100, 28], C.orange),
    box([HOUSE[0] - 2, 60, 0], [4, 62, 150], C.wood),
    ...tree(-46, 300, 1.3),
    ...tree(420, 310, 1.1),
  ],
  make: House,
};

// A door with a lock. Whoever has the card, or knows the number, gets in.
const GATE = { x: 230, y: 180 } as const;

/** A door that somebody pushes, and that a bolt holds shut. */
abstract class Entrance extends Model {
  /** 0 is shut, 1 is open. */
  protected open = 0;
  protected pushed = 0;
  protected readonly bolt = new Leaf({ travel: 12, seconds: 0.15, ends: [20, 70] });
  /** People that went in. */
  protected ins = 0;

  protected get unlocked(): boolean {
    return !this.hired('bolt') || this.bolt.at > 0.6 || this.open > 0.05;
  }

  protected swing(h: number): void {
    // A bolt cannot come out while the door stands open: it would hit its edge, so it waits inside.
    this.bolt.step(h, this.power('bolt'), this.hired('bolt'), this.open > 0.05 ? 0.7 : 0);
    this.pushed = Math.max(0, this.pushed - h);
    const wants = this.pushed > 0 && this.unlocked ? 1 : 0;
    this.open = clamp(this.open + (wants ? 2.2 : -1.2) * h);
  }

  /** The opening between the posts: nobody walks through a door that is not open. */
  protected override free(f: Figure, _: number, y: number): boolean {
    const through = (f.y < GATE.y) !== (y < GATE.y);
    return !through || this.open > 0.75;
  }

  protected get hinge(): Record<string, Move> {
    return { leaf: { turned: 82 * this.open }, rod: { at: [88 - 9 * this.bolt.at, -5, 76] } };
  }
}

class LockedDoor extends Entrance {
  private holds = 0;
  private finger = 0;
  private tried = 0;
  protected override readonly routine = [[2, 'card'], [14, 'stranger'], [10, 'leave']] as const;
  protected override readonly acts = { card: () => this.come('owner', true), stranger: () => this.come('stranger', false), leave: () => this.leave() };
  protected override readonly pushers = { card: { card: (v: number) => void (this.holds = v ? Infinity : 0) } };

  private come(id: string, card: boolean): void {
    const f = this.figure(id);
    for (const o of this.figures) if (o !== f && o.y < GATE.y) Object.assign(o, { away: true, way: [] });
    if (f.away || f.y > GATE.y) Object.assign(f, { x: 60, y: 60, turned: 0, away: false });
    f.way = [
      [GATE.x + 92, GATE.y - 44],
      ...(card ? [() => void (this.holds = 1.2), 1.2] : [0.4]),
      [GATE.x + 20, GATE.y - 40],
      ...[0, 1, 2, 3].flatMap(() => [() => this.shove(f), 0.6]),
      // Three seconds of pushing are enough. Who does not get in goes away again.
      () => this.enter(f),
    ];
  }

  private shove(f: Figure): void {
    this.pushed = 0.7;
    if (!this.unlocked) this.tried++;
    else if (f.way.length) {
      f.way = [0.5, () => void (this.pushed = 1.2), [GATE.x + 20, GATE.y + 60], () => void this.ins++, () => this.greet(f), [330, 250]];
    }
  }

  private greet(f: Figure): void {
    if (f.id === 'stranger') this.say('Kilit açık kaldığı için kartı olmayan biri içeri girdi.', 'The lock was left open, and somebody without a card came in.');
  }

  private enter(f: Figure): void {
    this.say(f.id === 'owner' ? 'Kapı açılmadı, ev sahibi dışarıda kaldı.' : 'Kartı olmayan kişi içeri giremedi.', f.id === 'owner' ? 'The door did not open, its owner had to stay outside.' : 'The person without a card did not get in.');
    f.way = [[60, 60], () => void (f.away = true)];
  }

  /** Who is inside presses the button there and goes out. */
  private leave(): void {
    const f = this.figures.find((o) => !o.away && o.y > GATE.y);
    if (!f) return this.sorry('İçeride kimse yok.', 'Nobody is inside.');
    f.way = [[GATE.x + 96, GATE.y + 44], () => void (this.finger = 0.5), 0.4, [GATE.x + 20, GATE.y + 44], () => void (this.pushed = 1.6), 0.6, [GATE.x + 20, GATE.y - 50], [60, 60], () => void (f.away = true)];
  }

  protected step(h: number): void {
    this.holds = Math.max(0, this.holds - h);
    this.finger = Math.max(0, this.finger - h);
    this.swing(h);
  }

  around(id: string): Around {
    const { outside } = this;
    switch (id) {
      case 'card':
        return { card: this.holds > 0 ? 1 : 0 };
      case 'exit':
        return { closed: this.finger > 0 };
      case 'shut':
        return { closed: this.open < 0.04 };
      case 'front':
        return { ...outside, motion: this.motion(0, 0, 460, GATE.y), centimetres: this.ahead([GATE.x + 20, GATE.y - 4], -90, 3000) };
      case 'bell':
      case 'keypad':
        return {};
      default:
        return { ...outside, loudness: this.loud() };
    }
  }

  facts(): Fact[] {
    return [state('Kilit', 'Lock', this.bolt.at > 0.6 ? 'açık' : 'kilitli', this.bolt.at > 0.6 ? 'open' : 'locked'), share('Kapı açık', 'Door open', this.open), fact('İçeri giren', 'People that came in', this.ins), fact('Kilitli kapıyı iten', 'Pushes on the locked door', this.tried)];
  }

  moves(): Record<string, Move> {
    const owner = this.figure('owner');
    const shows = this.holds > 0 && !owner.away;
    return { ...this.hinge, card: { hidden: !shows, at: [GATE.x + 92, GATE.y - 20, 74] } };
  }
}

const wallWithDoor = (color: string): Piece[] => [
  box([(GATE.x - 30) / 2, GATE.y, 0], [GATE.x - 30, 8, 170], color),
  box([(GATE.x + 72 + 460) / 2, GATE.y, 0], [460 - GATE.x - 72, 8, 170], color),
  box([GATE.x + 21, GATE.y, 148], [102, 8, 22], color),
  group('leaf', [GATE.x - 28, GATE.y - 2, 2]),
  box([48, 0, 0], [96, 5, 144], C.wood, { on: 'leaf' }),
  ball([86, -6, 66], 9, C.yellow, { on: 'leaf', smooth: true }),
];

export const DOOR: Site = {
  id: 'door',
  title: { tr: 'Kilitli kapı', en: 'Locked door' },
  tip: { tr: 'Kartı okutana ya da doğru sayıyı girene kilidi aç. Kartsız gelen içeri girememeli.', en: 'Open the lock for the card or the right number. Whoever comes without a card should stay outside.' },
  size: [460, 320, 190],
  from: -12,
  jobs: [
    job('bolt', 'Kapının kilidi', 'Lock of the door', ['coil', 'servo', 'relay', 'motor'], [GATE.x + 90, GATE.y + 14, 80], 'back'),
    job('card', 'Kart okuyucu', 'Card reader', ['card'], [GATE.x + 92, GATE.y - 6, 74], 'front', { wide: 44 }),
    job('keypad', 'Tuş takımı', 'Keypad', ['keypad', 'knob'], [GATE.x + 150, GATE.y - 6, 84], 'front', { wide: 52 }),
    job('exit', 'İçerideki çıkış düğmesi', 'Button inside to go out', ['button', 'touch'], [GATE.x + 96, GATE.y + 8, 66], 'back'),
    job('shut', 'Kapı kapalı (mıknatıslı)', 'Door is shut (magnet)', ['reed'], [GATE.x + 50, GATE.y - 6, 156], 'front'),
    job('front', 'Kapıya geleni gören', 'Sees who comes to the door', ['motion', 'centimetres'], [GATE.x - 60, GATE.y - 6, 120], 'front'),
    job('red', 'Kırmızı ışık', 'Red light', ['light'], [GATE.x + 84, GATE.y - 6, 128], 'front', { tone: 'red' }),
    job('green', 'Yeşil ışık', 'Green light', ['light'], [GATE.x + 104, GATE.y - 6, 128], 'front', { tone: 'green' }),
    job('sound', 'Ses', 'Sound', ['sound'], [GATE.x + 130, GATE.y - 6, 146], 'front'),
    job('screen', 'Ekran', 'Display', ['screen'], [GATE.x + 160, GATE.y - 6, 136], 'front', { wide: 62 }),
    job('bell', 'Zil düğmesi', 'Bell button', ['button', 'touch'], [GATE.x - 56, GATE.y - 6, 74], 'front'),
    job('lamp', 'Kapının lambası', 'Lamp of the door', ['light', 'relay'], [GATE.x + 20, GATE.y - 20, 172], 'down'),
  ],
  settings: [HOUR()],
  acts: [act('card', 'Ev sahibi kartıyla gelsin', 'The owner comes with the card'), act('stranger', 'Kartsız biri gelsin', 'Somebody without a card comes'), act('leave', 'İçerideki çıksın', 'Who is inside goes out')],
  figures: [person('owner', 'Ev sahibi', 'Owner', [60, 60, 0], { away: true, color: C.leaf }), person('stranger', 'Kartsız kişi', 'Person without a card', [60, 60, 0], { away: true, color: C.red })],
  pieces: [
    ground([460, 320, 0], C.path),
    box([230, 252, 0], [460, 136, 2], C.wood, { flat: true }),
    ...wallWithDoor(C.cool),
    box([88, -5, 76], [18, 4, 6], C.steel, { id: 'rod', on: 'leaf', smooth: true }),
    box([GATE.x + 20, GATE.y - 40, 0], [80, 40, 1], C.brick, { flat: true }),
    box([0, 0, -12], [16, 1.5, 24], C.white, { id: 'card' }),
    tube([40, 150, 0], 26, 26, C.brick),
    ball([40, 150, 22], 42, C.leaf),
    box([410, 290, 0], [80, 40, 50], C.cloth),
  ],
  make: LockedDoor,
};

// A door with a bell. Visitors ring, wait a little and go away when nobody heard them.
class Doorbell extends Entrance {
  private finger = 0;
  private rung = 0;
  private heard = -Infinity;
  private asked = false;
  private gone = 0;
  protected override readonly routine = [[2, 'visitor'], [14, 'cat'], [8, 'post']] as const;
  protected override readonly acts = { visitor: () => this.come('visitor'), post: () => this.come('post'), cat: () => this.stroll() };
  protected override readonly pushers = { front: { motion: (v: number) => void (v && this.stroll()), centimetres: (v: number) => this.bring(this.figure('visitor'), [GATE.x + 20, GATE.y - 4], -90, v) } };

  private come(id: string): void {
    const f = this.figure(id);
    if (!f.away && !f.idle) return this.sorry('Gelen kişi zaten burada.', 'This visitor is here already.');
    Object.assign(f, { x: 40, y: 50, turned: 0, away: false });
    f.way = [[GATE.x + 84, GATE.y - 46], 0.3, () => this.ring(), 1, [GATE.x + 20, GATE.y - 46], 2.5, () => this.ask(f)];
  }

  private ring(): void {
    this.finger = 0.5;
    this.asked = true;
    this.rung++;
  }

  /** Was the bell heard? Then somebody inside opens the door. */
  private ask(f: Figure): void {
    const inside = this.figure('host');
    this.asked = false;
    if (this.heard > this.time - 5) {
      f.way = [() => void (this.pushed = 2.4), 0.6, [GATE.x + 20, GATE.y + 56], () => void this.ins++, [90, 250], 1.5, () => void (f.away = true)];
      return;
    }
    this.gone++;
    this.say('Zil çalmadı, ziyaretçi gitti.', 'The bell did not ring, and the visitor left.');
    f.way = [[40, 50], () => void (f.away = true)];
    inside.turned = 0;
  }

  private stroll(): void {
    const cat = this.figure('cat');
    const left = cat.x < 230;
    cat.away = false;
    cat.way = [[left ? 430 : 30, cat.y]];
  }

  protected step(h: number): void {
    this.finger = Math.max(0, this.finger - h);
    if (this.on('sound') > 0.02 || this.on('call') > 0.3) this.heard = this.time;
    this.swing(h);
  }

  around(id: string): Around {
    const { outside } = this;
    switch (id) {
      case 'button':
        return { closed: this.finger > 0 };
      case 'front':
        return { ...outside, motion: this.motion(60, 0, 420, GATE.y), centimetres: this.ahead([GATE.x + 20, GATE.y - 4], -90, 3000) };
      case 'shut':
        return { closed: this.open < 0.04 };
      default:
        return { ...outside, loudness: this.loud() };
    }
  }

  facts(): Fact[] {
    return [fact('Zile basan', 'Times the bell was pressed', this.rung), state('Zilin sesi', 'Sound of the bell', this.on('sound') > 0.02 ? 'çalıyor' : 'sessiz', this.on('sound') > 0.02 ? 'rings' : 'silent'), fact('İçeri alınan', 'Let in', this.ins), fact('Duyulmadan giden', 'Left unheard', this.gone), ...(this.asked ? [state('Kapıda', 'At the door', 'biri bekliyor', 'somebody waits')] : [])];
  }

  moves(): Record<string, Move> {
    return this.hinge;
  }
}

export const DOORBELL: Site = {
  id: 'doorbell',
  title: { tr: 'Kapı zili', en: 'Doorbell' },
  tip: { tr: 'Ziyaretçi zile basar. Zil gerçekten çalarsa kapı açılır, çalmazsa ziyaretçi gider. Kedi zile basmaz.', en: 'A visitor presses the button. When the bell really rings the door opens, otherwise the visitor leaves. The cat presses nothing.' },
  size: [460, 320, 190],
  from: -12,
  jobs: [
    job('button', 'Zil düğmesi', 'Bell button', ['button', 'touch'], [GATE.x + 86, GATE.y - 6, 74], 'front'),
    job('sound', 'Zil', 'Bell', ['sound'], [GATE.x + 130, GATE.y + 8, 128], 'back'),
    job('front', 'Kapıya geleni gören', 'Sees who comes to the door', ['motion', 'centimetres'], [GATE.x - 60, GATE.y - 6, 120], 'front'),
    job('call', 'Zille yanan lamba', 'Lamp that lights up with the bell', ['light'], [GATE.x + 86, GATE.y - 6, 100], 'front'),
    job('lamp', 'Kapının lambası', 'Lamp of the door', ['relay', 'light'], [GATE.x + 20, GATE.y - 20, 172], 'down'),
    job('screen', 'Ekran', 'Display', ['screen'], [GATE.x + 150, GATE.y - 6, 96], 'front', { wide: 62 }),
    job('bolt', 'Kapının kilidi', 'Lock of the door', ['coil', 'servo', 'relay'], [GATE.x + 90, GATE.y + 14, 66], 'back'),
    job('shut', 'Kapı kapalı (mıknatıslı)', 'Door is shut (magnet)', ['reed'], [GATE.x + 50, GATE.y - 6, 156], 'front'),
    job('light', 'Günün ışığını gören', 'Sees the light of the day', ['lux'], [GATE.x - 90, GATE.y - 6, 150], 'front'),
    job('ear', 'Sesi duyan', 'Hears sounds', ['loudness'], [GATE.x + 190, GATE.y - 6, 60], 'front'),
  ],
  settings: [HOUR()],
  acts: [act('visitor', 'Ziyaretçi gelsin', 'A visitor comes'), act('post', 'Postacı gelsin', 'The postman comes'), act('cat', 'Kedi geçsin', 'The cat goes by')],
  figures: [
    person('visitor', 'Ziyaretçi', 'Visitor', [40, 50, 0], { away: true, color: C.leaf }),
    person('post', 'Postacı', 'Postman', [40, 50, 0], { away: true, color: C.yellow }),
    { id: 'cat', name: { tr: 'Kedi', en: 'Cat' }, kind: 'cat', color: C.orange, at: [430, 70, 0], turned: 180, speed: 110 },
    person('host', 'Evdeki kişi', 'Person at home', [300, 262, 0], { color: C.blue, turned: 90 }),
  ],
  pieces: [
    ground([460, 320, 0], C.grass),
    box([230, 90, 0], [110, 180, 1], C.path, { flat: true }),
    box([230, 252, 0], [460, 136, 2], C.wood, { flat: true }),
    ...wallWithDoor(C.wall),
    box([88, -5, 62], [18, 4, 6], C.steel, { id: 'rod', on: 'leaf', smooth: true }),
    box([GATE.x + 20, GATE.y - 30, 150], [120, 60, 5], C.roof),
    box([390, 290, 0], [110, 44, 40], C.red),
    ...tree(50, 120, 0.9),
    ...tree(430, 30, 0.6),
  ],
  make: Doorbell,
};

// A hallway with an alarm. A thief comes through the window, an owner through the door, and a cat walks about.
class Hallway extends Model {
  private pane = 0;
  private leafAt = 0;
  private scared = 0;
  private lost = false;
  private finger = 0;
  protected override readonly routine = [[3, 'cat'], [8, 'thief'], [16, 'owner']] as const;
  protected override readonly acts = { thief: () => this.break(), owner: () => this.owner(), cat: () => this.stroll(), vase: () => void (this.lost = false) };
  protected override readonly pushers = { motion: { motion: (v: number) => void (v && this.stroll()) }, door: {}, light: { lux: (v: number) => this.sky.lighten((v - this.lit('lamp', 200)) / WINDOW) } };

  private break(): void {
    const f = this.figure('thief');
    if (!f.away) return this.sorry('Hırsız zaten içeride.', 'The thief is inside already.');
    Object.assign(f, { x: 110, y: 246, turned: -90, away: false });
    f.way = [1.2, [150, 180], [300, 150], 1.5, () => this.grab(), [150, 180], [110, 246], () => void (f.away = true)];
  }

  private grab(): void {
    if (this.lost) return;
    this.lost = true;
    this.say('Hırsız vazoyu aldı. Alarm onu korkutmadı.', 'The thief took the vase. No alarm scared them off.');
  }

  private owner(): void {
    const f = this.figure('owner');
    if (!f.away) {
      f.way = [[430, 90], () => void (f.away = true)];
      return;
    }
    Object.assign(f, { x: 440, y: 90, turned: 180, away: false });
    f.way = [1, [404, 110], () => void (this.finger = 0.6), 0.8, [240, 100]];
  }

  private stroll(): void {
    const cat = this.figure('cat');
    cat.way = [[cat.x < 230 ? 400 : 60, 60]];
  }

  protected step(h: number): void {
    const thief = this.figure('thief');
    const owner = this.figure('owner');
    this.finger = Math.max(0, this.finger - h);
    this.pane = clamp(this.pane + (!thief.away && thief.y > 200 ? 2 : -1) * h);
    this.leafAt = clamp(this.leafAt + (!owner.away && owner.x > 400 ? 2.5 : -1.5) * h);
    // Noise for a third of a second is enough to make a thief run.
    const loud = this.on('sound') > 0.05;
    this.scared = loud ? this.scared + h : 0;
    if (this.scared > 0.3 && !thief.away && !this.running) {
      this.running = true;
      this.say('Alarm hırsızı kaçırdı.', 'The alarm scared the thief away.');
      thief.way = [[150, 180], [110, 246], () => void (thief.away = true)];
    }
    if (thief.away) this.running = false;
  }
  private running = false;

  around(id: string): Around {
    const inside = { ...this.outside, lux: this.sky.lux * WINDOW + this.lit('lamp', 200), celsius: 21, loudness: this.loud() };
    switch (id) {
      case 'motion':
        return { ...inside, motion: this.motion(0, 0, 420, 240), centimetres: this.ahead([300, 250], -90, 2500) };
      case 'door':
        return { closed: this.leafAt < 0.05 };
      case 'window':
        return { closed: this.pane < 0.05 };
      case 'button':
        return { closed: this.finger > 0 };
      case 'keypad':
        return {};
      default:
        return inside;
    }
  }

  facts(): Fact[] {
    const thief = this.figure('thief');
    return [state('Vazo', 'Vase', this.lost ? 'çalındı' : 'yerinde', this.lost ? 'stolen' : 'in its place'), state('Hırsız', 'Thief', thief.away ? 'yok' : 'içeride', thief.away ? 'not here' : 'inside'), state('Siren', 'Siren', this.on('sound') > 0.05 ? 'çalıyor' : 'sessiz', this.on('sound') > 0.05 ? 'sounds' : 'silent')];
  }

  moves(): Record<string, Move> {
    return { pane: { turned: -75 * this.pane }, leaf: { turned: 90 - 75 * this.leafAt }, vase: { hidden: this.lost }, sky: { color: skyColor(this.sky.lux, this.sky.weather), glow: clamp(Math.log10(Math.max(1, this.sky.lux)) / 5) } };
  }
}

export const HALLWAY: Site = {
  id: 'hallway',
  title: { tr: 'Alarmlı koridor', en: 'Hallway with an alarm' },
  tip: { tr: 'Hırsız pencereden girer ve vazoyu alır. Alarm çalarsa kaçar. Kedi ve ev sahibi alarmı boşuna çaldırmamalı.', en: 'A thief comes through the window and takes the vase. An alarm scares them off. The cat and the owner should not set it off.' },
  size: [460, 260, 200],
  jobs: [
    job('motion', 'Hareketi gören', 'Sees movement', ['motion', 'centimetres'], [300, 252, 170], 'front'),
    job('window', 'Pencere kapalı (mıknatıslı)', 'Window is shut (magnet)', ['reed'], [64, 252, 176], 'front'),
    job('door', 'Kapı kapalı (mıknatıslı)', 'Door is shut (magnet)', ['reed'], [452, 66, 156], 'left'),
    job('sound', 'Siren', 'Siren', ['sound'], [380, 252, 170], 'front'),
    job('red', 'Kırmızı ışık', 'Red light', ['light'], [420, 252, 170], 'front', { tone: 'red' }),
    job('green', 'Yeşil ışık', 'Green light', ['light'], [420, 252, 146], 'front', { tone: 'green' }),
    job('button', 'Girişteki düğme', 'Button at the entrance', ['button', 'touch', 'card'], [452, 128, 84], 'left'),
    job('keypad', 'Tuş takımı', 'Keypad', ['keypad'], [452, 180, 90], 'left', { wide: 52 }),
    job('lamp', 'Lamba', 'Lamp', ['relay', 'light'], [230, 130, 188], 'down'),
    job('light', 'Işığı ölçen', 'Measures the light', ['lux'], [6, 90, 130], 'right'),
    job('screen', 'Ekran', 'Display', ['screen'], [452, 180, 130], 'left', { wide: 50 }),
  ],
  settings: [HOUR(23)],
  acts: [act('thief', 'Hırsız gelsin', 'A thief comes'), act('owner', 'Ev sahibi gelsin ya da gitsin', 'The owner comes or goes'), act('cat', 'Kedi yürüsün', 'The cat walks'), act('vase', 'Vazoyu yerine koy', 'Put the vase back')],
  figures: [
    { id: 'thief', name: { tr: 'Hırsız', en: 'Thief' }, kind: 'thief', color: C.dark, at: [110, 246, 0], away: true, speed: 110 },
    person('owner', 'Ev sahibi', 'Owner', [440, 90, 0], { away: true, color: C.leaf }),
    { id: 'cat', name: { tr: 'Kedi', en: 'Cat' }, kind: 'cat', color: C.orange, at: [60, 60, 0], speed: 90 },
  ],
  pieces: [
    box([230, 130, -8], [472, 272, 8], C.wood, { flat: true }),
    box([-3, 130, 0], [6, 272, 200], C.wall),
    box([463, 156, 0], [6, 220, 200], C.wall),
    box([463, 64, 154], [6, 60, 46], C.wall),
    box([463, 14, 0], [6, 30, 200], C.wall),
    box([30, 263, 0], [64, 6, 200], C.wall),
    box([110, 263, 0], [96, 6, 60], C.wall),
    box([110, 263, 170], [96, 6, 30], C.wall),
    box([309, 263, 0], [302, 6, 200], C.wall),
    box([110, 268, 56], [110, 1, 118], '#8cc8f0', { id: 'sky', flat: true }),
    group('pane', [62, 258, 60]),
    box([48, 0, 0], [94, 4, 110], C.glass, { on: 'pane', clear: 0.55, smooth: true }),
    group('leaf', [461, 36, 0]),
    box([30, 0, 2], [58, 5, 150], C.wood, { on: 'leaf' }),
    box([300, 176, 0], [70, 40, 60], C.brick),
    tube([300, 176, 60], 18, 30, C.blue, { id: 'vase', smooth: true }),
    box([220, 90, 0], [300, 90, 1], C.red, { flat: true }),
    tube([230, 130, 190], 40, 8, C.white, { lit: 'lamp' }),
    box([230, 130, 198], [8, 268, 6], C.wood),
    box([22, 200, 0], [36, 70, 90], C.wood),
  ],
  roofed: true,
  make: Hallway,
};

// A kitchen: a pot on a hob, something that can burn, and gas that can leak.
const KITCHEN: Vec = [420, 240, 220];
/** So many times as fast as a real one time goes by in the pot, and joules that warm the empty pot by one degree. */
const HURRY = 20;
const POT = 400;
/** What a gas sensor tells of clean air, in ppm. */
const CLEAN = 20;

class Kitchen extends Model {
  private readonly air = roomOf(KITCHEN, 22);
  /** Degrees of the water, and millilitres of it. */
  private pot = 20;
  private water = 500;
  private cooks = false;
  private leaks = false;
  /** Seconds that the egg is in hot water. */
  private egg = 0;
  private burnt = 0;
  private open = 0;
  private hand = false;
  private spun = 0;
  protected override readonly routine = [[2, 'cook'], [40, 'off'], [4, 'leak'], [14, 'off']] as const;
  protected override readonly acts = {
    cook: () => {
      if (this.burnt > 0 || this.water < 100) [this.pot, this.water, this.egg, this.burnt] = [20, 500, 0, 0];
      this.cooks = true;
    },
    dry: () => {
      [this.cooks, this.water] = [true, 0];
    },
    leak: () => void (this.leaks = !this.leaks),
    window: () => void (this.hand = !this.hand),
    off: () => void ([this.cooks, this.leaks] = [false, false]),
  };
  protected override readonly pushers = { gas: { gas: (v: number) => void (this.air.smoke = Math.max(0, v - CLEAN)), dust: (v: number) => void (this.air.smoke = v > 5 ? 6 * v : 0) }, warmth: { celsius: (v: number) => void (this.air.celsius = v), humidity: (v: number) => void (this.air.humidity = v) }, pot: { tip: (v: number) => void (this.pot = v) }, flame: { flame: (v: number) => void (this.cooks = v > 30) } };

  /** A part of the circuit can cut the hob off: it only burns while that lets the gas through. */
  private get valve(): boolean {
    const { share, degrees } = this.power('valve');
    return !this.hired('valve') || (degrees === undefined ? share > 0.5 : degrees > 45);
  }

  private get burns(): boolean {
    return this.cooks && this.valve;
  }

  protected step(h: number): void {
    const { air, sky } = this;
    // What a real hob brings into a pot, in the quick time of this one.
    const watts = (this.burns ? 1200 : 0) - 3 * (this.pot - air.celsius);
    if (this.water > 0) {
      const holds = 4.186 * this.water + POT;
      this.pot += (watts * h * HURRY) / holds;
      if (this.pot > 100) {
        // 2257 joules turn a millilitre into steam.
        this.water = Math.max(0, this.water - ((this.pot - 100) * holds) / 2257);
        this.pot = 100;
      }
      if (this.pot > 85) this.egg += HURRY * h;
    } else {
      this.pot = Math.min(320, this.pot + (watts * h * HURRY) / POT);
      if (this.pot > 180) {
        this.burnt += h;
        // What burns in a dry pot fills the small room with smoke quickly.
        air.smoke += 220 * h * clamp((this.pot - 180) / 60);
        this.say('Yemek yanıyor, duman çıkıyor.', 'The food is burning, there is smoke.');
      }
    }
    if (this.leaks && this.valve) air.smoke += 260 * h;
    if (this.leaks && this.valve && air.smoke > 2500) this.say('Mutfakta çok gaz birikti.', 'A lot of gas has gathered in the kitchen.');
    if (this.hired('window')) this.win.step(h, this.power('window'), true);
    else this.win.at = clamp(this.win.at + (this.hand ? h : -h), 0, 1);
    this.open = this.win.at;
    this.spun = (this.spun + 900 * h * this.on('hood')) % 360;
    // The hood of this model takes 12 cubic metres an hour out.
    air.step(h, this.burns ? 25 : 1, sky, this.open, 12 * this.on('hood'));
  }
  private readonly win = new Leaf({ travel: 90, seconds: 1.5 });

  around(id: string): Around {
    const { air } = this;
    const ppm = CLEAN + air.smoke;
    const all: Around = { celsius: air.celsius, humidity: air.humidity, gas: ppm, dust: clamp(air.smoke / 6, 5, 500), lux: this.sky.lux * WINDOW + this.lit('lamp', 200), loudness: this.loud() };
    switch (id) {
      case 'flame':
        return { ...all, flame: this.burns ? 85 : 0 };
      case 'pot':
        return { ...all, tip: this.pot, celsius: this.pot, target: this.pot };
      case 'button':
      case 'knob':
        return {};
      default:
        return all;
    }
  }

  facts(): Fact[] {
    const at = this.egg < 180 ? ['çiğ', 'raw'] : this.egg < 360 ? ['rafadan', 'soft'] : this.egg < 540 ? ['kayısı', 'medium'] : ['katı', 'hard'];
    return [fact('Tencere', 'Pot', this.pot, '°C'), fact('Duman ve gaz', 'Smoke and gas', CLEAN + this.air.smoke, 'ppm'), state('Yumurta', 'Egg', at[0]!, at[1]!), fact('Sıcak suda geçen süre', 'Time in hot water', this.egg / 60, 'min', 1), state('Ocak', 'Hob', this.burns ? 'yanıyor' : this.cooks ? 'vana kapalı, gaz gelmiyor' : 'kapalı', this.burns ? 'burns' : this.cooks ? 'the valve is shut, no gas comes' : 'off')];
  }

  moves(): Record<string, Move> {
    const cloud = clamp(this.air.smoke / 1500);
    const at = (i: number) => (this.time / 3 + i / 4) % 1;
    return {
      sky: { color: skyColor(this.sky.lux, this.sky.weather), glow: clamp(Math.log10(Math.max(1, this.sky.lux)) / 5) },
      flap: { turned: -70 * this.open },
      fire: { hidden: !this.burns, grow: [1, 1, 0.85 + 0.15 * Math.sin(this.time * 31)], glow: 1 },
      blades: { turned: this.spun },
      water: { at: [290, 190, 72 + 0.042 * this.water], hidden: this.water <= 0 },
      ...Object.fromEntries([0, 1, 2, 3].map((i) => [`smoke${i}`, { hidden: cloud < 0.05, at: [290 + 26 * Math.sin(i * 2 + this.time), 180, 110 + 80 * at(i)] as const, grow: [0.4 + 1.6 * cloud * at(i), 0.4 + 1.6 * cloud * at(i), 0.4 + 1.6 * cloud * at(i)] as const }])),
    };
  }
}

export const COOK: Site = {
  id: 'kitchen',
  title: { tr: 'Mutfak', en: 'Kitchen' },
  tip: { tr: 'Yumurta için süre tut, duman ya da gaz çıkınca uyar ve davlumbazı çalıştır. Tencerede zaman yirmi kat hızlı geçer: üç dakika dokuz saniye sürer.', en: 'Time an egg, warn of smoke or gas and switch the hood on. Time goes by twenty times as fast in the pot: three minutes take nine seconds.' },
  size: KITCHEN,
  jobs: [
    job('gas', 'Dumanı ve gazı duyan', 'Smells smoke and gas', ['gas', 'dust'], [180, 234, 196], 'front'),
    job('sound', 'Uyarı sesi', 'Warning sound', ['sound'], [60, 200, 92], 'up'),
    job('hood', 'Davlumbaz', 'Hood', ['fan', 'motor', 'relay'], [290, 190, 196], 'up'),
    job('valve', 'Ocağın vanası', 'Valve of the hob', ['relay', 'coil', 'servo'], [350, 196, 74], 'up'),
    job('button', 'Süreyi başlatan düğme', 'Button that starts the timer', ['button', 'touch'], [180, 186, 72], 'up'),
    job('knob', 'Süreyi seçen düğme', 'Knob that sets the time', ['knob', 'keypad'], [140, 186, 72], 'up'),
    job('screen', 'Süre göstergesi', 'Shows the time', ['screen'], [100, 234, 140], 'front', { wide: 64 }),
    job('red', 'Kırmızı ışık', 'Red light', ['light'], [180, 234, 160], 'front', { tone: 'red' }),
    job('green', 'Yeşil ışık', 'Green light', ['light'], [200, 234, 160], 'front', { tone: 'green' }),
    job('flame', 'Alevi gören', 'Sees the flame', ['flame'], [232, 190, 80], 'right'),
    job('pot', 'Tencerenin sıcaklığı', 'Temperature of the pot', ['tip', 'target'], [320, 170, 96], 'up'),
    job('warmth', 'Odanın sıcaklığı', 'Temperature of the room', ['celsius', 'humidity'], [6, 150, 130], 'right'),
    job('window', 'Pencere', 'Window', ['servo', 'motor'], [414, 90, 140], 'left'),
    job('lamp', 'Lamba', 'Lamp', ['light', 'relay'], [170, 100, 204], 'down'),
  ],
  settings: [HOUR(18), WARM(12)],
  acts: [act('cook', 'Yumurtayı ocağa koy', 'Put the egg on the hob'), act('dry', 'Tencereyi susuz unut', 'Forget the pot without water'), act('leak', 'Gaz kaçır ya da kapat', 'Let gas out or stop it'), act('window', 'Pencereyi elle aç ya da kapat', 'Open or shut the window by hand'), act('off', 'Her şeyi kapat', 'Switch everything off')],
  figures: [],
  pieces: [
    box([210, 120, -8], [432, 252, 8], C.cool, { flat: true }),
    box([-3, 120, 0], [6, 252, 220], C.wall),
    box([423, 120, 0], [6, 252, 220], C.wall),
    box([210, 243, 0], [420, 6, 220], C.wall),
    box([60, 239, 96], [84, 1, 84], '#8cc8f0', { id: 'sky', flat: true }),
    group('flap', [20, 236, 98]),
    box([40, 0, 0], [78, 3, 80], C.glass, { on: 'flap', clear: 0.55, smooth: true }),
    box([210, 200, 0], [420, 80, 66], C.wood),
    box([210, 198, 66], [420, 84, 5], C.steel),
    ...[70, 140, 210, 350].map((x) => box([x, 159, 30], [4, 3, 20], C.dark)),
    tube([290, 190, 71], 50, 3, C.dark),
    { shape: 'cone', at: [290, 190, 72], size: [36, 36, 10], color: '#5aa8ff', id: 'fire' },
    tube([290, 190, 80], 62, 30, C.steel, { clear: 0.35, smooth: true }),
    tube([290, 190, 72], 56, 2, C.water, { id: 'water', flat: true }),
    { shape: 'cone', at: [290, 196, 170], size: [110, 84, 26], color: C.steel },
    box([290, 210, 190], [40, 40, 30], C.steel),
    group('blades', [290, 190, 168]),
    box([0, 0, 0], [44, 7, 2], C.dark, { on: 'blades' }),
    box([0, 0, 0], [7, 44, 2], C.dark, { on: 'blades' }),
    ...[0, 1, 2, 3].map((i) => ball([290, 180, 110], 34, '#b9bdbd', { id: `smoke${i}`, clear: 0.55 })),
    tube([170, 100, 206], 36, 8, C.white, { lit: 'lamp' }),
    box([120, 70, 0], [110, 70, 46], C.orange),
    box([120, 70, 46], [124, 82, 4], C.white),
  ],
  roofed: true,
  make: Kitchen,
};

// A lift with three floors. A motor winds up the rope; whoever waits presses, gets in and gets out.
const FLOORS = [0, 110, 220] as const;
const SHAFT = { x: 150, y: 110 } as const;
type Floor = 0 | 1 | 2;
/** Where somebody wants to go, and when they last pressed a button for that. */
type Wish = { who: Figure; to: Floor; inside: boolean; rang: boolean; since: number };
/** Seconds after which whoever still waits presses again. */
const PATIENCE = 8;

class Lift extends Model {
  /** Cab of 0.25 kg with a counterweight of 0.15 kg. */
  private readonly cab = new Leaf({ travel: FLOORS[2], kg: 0.1, drum: 24, seconds: 4, ends: [0, 180] });
  private readonly pressed = [0, 0, 0];
  private still = 0;
  private rides = 0;
  private readonly wishes: Wish[] = [];
  protected override readonly routine = [[2, 'up'], [12, 'down']] as const;
  protected override readonly acts = { up: () => this.wish(0, 2), middle: () => this.wish(0, 1), down: () => this.wish(2, 0) };
  protected override readonly pushers = { height: { centimetres: (v: number) => void (this.cab.at = clamp((v * 10 - 30) / FLOORS[2])) } };

  private get high(): number {
    return this.cab.at * FLOORS[2];
  }

  /** The floor at which the cab stands, when it is no more than 5 mm away. */
  private get level(): Floor | undefined {
    const i = FLOORS.findIndex((z) => Math.abs(this.high - z) < 5);
    return i < 0 ? undefined : (i as Floor);
  }

  private wish(from: Floor, to: Floor): void {
    const who = this.figures.find((f) => f.away);
    if (!who) return this.sorry('Üç kişi de zaten burada. Önce biri gitsin.', 'All three people are here already. Somebody has to leave first.');
    Object.assign(who, { x: 420, y: SHAFT.y, z: FLOORS[from], turned: 180, away: false });
    const w = { who, to, inside: false, rang: false, since: 0 };
    this.wishes.push(w);
    this.ring(w, from);
  }

  /** Goes to the button of this floor and presses it. */
  private ring(w: Wish, floor: Floor, after = 0): void {
    w.who.way = [after, [SHAFT.x + 84, SHAFT.y], () => {
      this.pressed[floor] = 0.5;
      [w.rang, w.since] = [true, this.time];
    }];
  }

  /** Whoever is set down stands on the floor that is nearest, and then calls the lift there again. */
  protected override placed(who: Figure): void {
    const floor = Math.min(2, Math.max(0, Math.round(who.z / FLOORS[1]))) as Floor;
    let w = this.wishes.find((o) => o.who === who);
    if (!w) this.wishes.push((w = { who, to: 2, inside: false, rang: false, since: 0 }));
    if (w.to === floor) w.to = floor ? 0 : 2;
    [w.inside, w.rang] = [false, false];
    Object.assign(who, { x: clamp(who.x, SHAFT.x + 74, 440), y: clamp(who.y, 50, 190), z: FLOORS[floor] });
    this.ring(w, floor, 1.5);
  }

  protected override free(): boolean {
    return true;
  }

  protected step(h: number): void {
    const was = this.high;
    this.loads.set('motor', this.cab.step(h, this.power('motor'), this.hired('motor')));
    if (this.loads.get('motor') === 100 && Math.abs(this.power('motor').share) > 0.1 && (this.cab.at === 0 || this.cab.at === 1) && this.power('motor').degrees === undefined) this.stuck += h;
    else this.stuck = 0;
    if (this.stuck > 0.6) this.say('Kabin uca dayandı, motor hâlâ zorluyor.', 'The cab is at its end and the motor still pulls.');
    this.still = Math.abs(this.high - was) < 1e-4 ? this.still + h : 0;
    if (this.still > 3 && this.level === undefined && this.wishes.some((w) => w.inside)) this.say('Kabin iki kat arasında duruyor, içindeki inemiyor.', 'The cab stands between two floors, and whoever is inside cannot get out.');
    this.pressed.forEach((v, i) => (this.pressed[i] = Math.max(0, v - h)));
    for (const w of this.wishes) {
      const { who } = w;
      if (w.inside) who.z = this.high;
      if (who.idle && (w.rang || w.inside) && this.time - w.since > PATIENCE) {
        this.pressed[w.inside ? w.to : FLOORS.findIndex((z) => z === who.z)] = 0.5;
        w.since = this.time;
      }
      if (!who.idle || this.still < 0.4 || this.level === undefined) continue;
      if (!w.inside && w.rang && FLOORS[this.level] === who.z && !this.wishes.some((o) => o !== w && o.inside)) {
        who.way = [[SHAFT.x, SHAFT.y], () => {
          [w.inside, w.since] = [true, this.time];
          this.pressed[w.to] = 0.5;
        }];
      } else if (w.inside && this.level === w.to) {
        w.inside = false;
        w.rang = false;
        who.z = FLOORS[w.to];
        this.rides++;
        who.way = [[420, SHAFT.y], () => {
          who.away = true;
          this.wishes.splice(this.wishes.indexOf(w), 1);
        }];
      }
    }
  }
  private stuck = 0;

  around(id: string): Around {
    const floor = ['1', '2', '3'].indexOf(id.at(-1)!);
    if (id.startsWith('call')) return { closed: this.pressed[floor]! > 0 };
    if (id.startsWith('stop')) return { closed: Math.abs(this.high - FLOORS[floor]!) < 4 };
    // It lies on the ground of the shaft and looks up at the cab, which ends 30 mm above it.
    if (id === 'height') return { ...this.outside, centimetres: (this.high + 30) / 10 };
    return { ...this.outside, loudness: this.loud() };
  }

  facts(): Fact[] {
    return [fact('Kabinin yüksekliği', 'Height of the cab', this.high, 'mm'), state('Kat', 'Floor', this.level === undefined ? 'arada' : `${this.level + 1}`, this.level === undefined ? 'in between' : `${this.level + 1}`), fact('Taşınan kişi', 'People carried', this.rides), fact('Bekleyen', 'People waiting', this.wishes.filter((w) => !w.inside).length)];
  }

  moves(): Record<string, Move> {
    const z = this.high;
    return { cab: { at: [SHAFT.x, SHAFT.y, z] }, rope: { at: [SHAFT.x, SHAFT.y, z + 100], grow: [1, 1, Math.max(0.01, (350 - z - 100) / 250)] }, weight: { at: [SHAFT.x, SHAFT.y + 62, 250 - z] } };
  }
}

export const LIFT: Site = {
  id: 'lift',
  title: { tr: 'Üç katlı asansör', en: 'Lift with three floors' },
  tip: { tr: 'Motoru çağrılan kata kadar çevir ve tam katta durdur. Her katta mıknatıslı bir anahtar vardır.', en: 'Turn the motor up to the floor that calls and stop right there. Each floor has a switch with a magnet.' },
  size: [460, 240, 360],
  from: -16,
  jobs: [
    job('motor', 'Asansörün motoru', 'Motor of the lift', ['motor', 'servo', 'fan', 'relay'], [SHAFT.x, SHAFT.y, 366], 'up'),
    ...([1, 2, 3] as const).map((n) => job(`call${n}`, `${n}. katın düğmesi`, `Button of floor ${n}`, ['button', 'touch'], [SHAFT.x + 74, 62, FLOORS[n - 1]! + 50], 'front')),
    ...([1, 2, 3] as const).map((n) => job(`stop${n}`, `Kabin ${n}. katta (mıknatıslı)`, `Cab is at floor ${n} (magnet)`, ['reed'], [SHAFT.x - 64, SHAFT.y, FLOORS[n - 1]! + 50], 'right')),
    job('height', 'Kabinin yüksekliğini ölçen', 'Measures the height of the cab', ['centimetres'], [SHAFT.x, SHAFT.y, -30], 'up'),
    ...([1, 2, 3] as const).map((n) => job(`lamp${n}`, `${n}. katın lambası`, `Lamp of floor ${n}`, ['light'], [300, 150, FLOORS[n - 1]! + 96], 'down')),
    job('screen', 'Kat göstergesi', 'Shows the floor', ['screen'], [SHAFT.x, 44, 346], 'front', { wide: 44 }),
    job('sound', 'Kat sesi', 'Sound at a floor', ['sound'], [SHAFT.x + 74, 62, 346], 'front'),
  ],
  settings: [HOUR()],
  acts: [act('up', 'Biri 1. kattan 3. kata çıksın', 'Somebody goes from floor 1 to 3'), act('middle', 'Biri 1. kattan 2. kata çıksın', 'Somebody goes from floor 1 to 2'), act('down', 'Biri 3. kattan 1. kata insin', 'Somebody goes from floor 3 to 1')],
  figures: [person('red', 'Kırmızılı', 'In red', [420, SHAFT.y, 0], { away: true, color: C.red, kind: 'child' }), person('green', 'Yeşilli', 'In green', [420, SHAFT.y, 0], { away: true, color: C.leaf, kind: 'child' }), person('blue', 'Mavili', 'In blue', [420, SHAFT.y, 0], { away: true, color: C.blue, kind: 'child' })],
  pieces: [
    box([230, 120, -44], [480, 260, 12], C.path, { flat: true }),
    ...FLOORS.map((z, i) => box([330, 120, z - 8], [250, 180, 8], [C.wood, C.cool, C.wall][i]!)),
    box([330, 207, -8], [250, 6, 346], C.wall),
    box([330, 120, 332], [262, 190, 8], C.roof),
    ...[[-58, -52], [58, -52], [-58, 74], [58, 74]].map(([x, y]) => box([SHAFT.x + x!, SHAFT.y + y!, -32], [7, 7, 392], C.steel)),
    box([SHAFT.x, SHAFT.y + 10, 356], [134, 136, 6], C.steel),
    group('cab', [SHAFT.x, SHAFT.y, 0]),
    box([0, 0, -6], [96, 88, 6], C.yellow, { on: 'cab' }),
    box([0, 0, 96], [96, 88, 5], C.yellow, { on: 'cab' }),
    box([0, 42, 0], [96, 4, 96], C.yellow, { on: 'cab' }),
    box([-46, 0, 0], [4, 88, 96], C.glass, { on: 'cab', clear: 0.6 }),
    tube([SHAFT.x, SHAFT.y, 100], 3, 250, C.dark, { id: 'rope' }),
    box([SHAFT.x, SHAFT.y + 62, 250], [50, 12, 40], C.dark, { id: 'weight' }),
    ...FLOORS.map((z) => tube([400, 180, z], 22, 20, C.brick)),
    ...FLOORS.map((z) => ball([400, 180, z + 16], 36, C.leaf)),
  ],
  make: Lift,
};

export const HOMES: readonly Site[] = [SMART, THERMOSTAT, DOOR, DOORBELL, HALLWAY, COOK, LIFT];
