import { job } from './hire.ts';
import { act, fact, HOUR, Leaf, Model, share, state, type Around, type Fact, type Figure, type Site } from './model.ts';
import { ball, box, C, cone, ground, group, HALF, mark, tree, tube, type Move } from './pieces.ts';

/** Height of a car of the models. */
const CAR = 63;
/** A lamp is on for the people and cars of a place from this share on. */
const SEEN = 0.3;

// A garage at the end of a drive. Its door rolls up. The car comes from the left.
const DOOR = { x: 360, y: 210, wide: 104, tall: 90 } as const;
const WALL = 554;
/** Where a car waits in front of the door, and where it is parked. */
const [OUT, AT_DOOR, PARKED] = [80, 268, 450];

class Garage extends Model {
  private readonly door = new Leaf({ travel: DOOR.tall, kg: 0.12, seconds: 2 });
  protected override readonly routine = [[2, 'come'], [14, 'go']] as const;
  protected override readonly acts = { come: () => this.send(PARKED), go: () => this.send(OUT) };
  protected override readonly pushers = {
    front: { centimetres: (v: number) => this.put('car', v < 8 ? AT_DOOR : OUT, DOOR.y), motion: (v: number) => v && this.put('car', AT_DOOR, DOOR.y) },
    inside: { centimetres: (v: number) => this.bring(this.car, [WALL, DOOR.y], 180, v) },
    light: { lux: (v: number) => this.sky.lighten(v) },
  };

  private get car(): Figure {
    return this.figure('car');
  }

  private send(x: number): void {
    const { car } = this;
    car.away = false;
    car.way = [[car.x, DOOR.y], [x, DOOR.y]];
  }

  private under(x: number): boolean {
    return Math.abs(x - DOOR.x) < HALF.car[0] + 4;
  }

  protected override placed(car: Figure): void {
    [car.y, car.turned] = [DOOR.y, 0];
    car.x = Math.min(car.x, WALL - HALF.car[0] - 4);
    // Nobody can put a car into a door that is shut.
    if (this.under(car.x) && this.door.at * DOOR.tall < CAR + 3) car.x = car.x < DOOR.x ? AT_DOOR : PARKED;
  }

  protected override free(f: Figure, x: number): boolean {
    return !this.under(x) || (this.under(f.x) && Math.abs(x - DOOR.x) > Math.abs(f.x - DOOR.x)) || this.door.at * DOOR.tall > CAR + 6;
  }

  protected step(h: number): void {
    const power = this.power('door');
    const least = this.under(this.car.x) ? CAR / DOOR.tall : 0;
    const was = this.door.at;
    this.loads.set('door', this.door.step(h, power, this.hired('door'), least));
    if (least && this.door.at === least && was > least) this.say('Kapı arabanın üstüne indi.', 'The door came down on the car.');
  }

  around(id: string): Around {
    const { car, outside, door } = this;
    const near = !car.away && Math.abs(car.x - 318) < HALF.car[0];
    switch (id) {
      case 'front':
        // It hangs above the drive and looks down: on the ground, or on the roof of a car.
        return { ...outside, centimetres: near ? (110 - CAR) / 10 : 11, motion: this.motion(150, 100, DOOR.x, 320) };
      case 'inside':
        return { ...outside, centimetres: this.ahead([WALL, DOOR.y], 180, Math.min(door.at > 0.3 ? 4000 : WALL - DOOR.x)), lux: outside.lux! * 0.002 + this.lit('lamp', 150), motion: this.motion(DOOR.x, 130, WALL, 290) };
      case 'open':
        return { closed: door.at > 0.97 };
      case 'shut':
        return { closed: door.at < 0.03 };
      case 'button':
        return {};
      default:
        return { ...outside, loudness: this.loud() };
    }
  }

  facts(): Fact[] {
    const { car } = this;
    const at = this.under(car.x) ? ['kapının altında', 'under the door'] : car.x > DOOR.x ? ['garajda', 'in the garage'] : ['dışarıda', 'outside'];
    return [share('Kapı açık', 'Door open', this.door.at), state('Araba', 'Car', at[0]!, at[1]!)];
  }

  moves(): Record<string, Move> {
    const { at } = this.door;
    return { door: { at: [DOOR.x, DOOR.y, DOOR.tall * at], grow: [1, 1, Math.max(0.02, 1 - at)] } };
  }
}

export const GARAGE: Site = {
  id: 'garage',
  title: { tr: 'Garaj', en: 'Garage' },
  tip: { tr: 'Araba gelince kapıyı aç, içeri girince kapat. Kapıyı bir servo ya da motor kaldırır.', en: 'Open the door when the car comes and shut it when it is in. A servo or a motor lifts the door.' },
  size: [600, 420, 190],
  from: -28,
  jobs: [
    job('door', 'Garaj kapısı', 'Garage door', ['servo', 'motor', 'relay', 'coil'], [392, 210, 130], 'up'),
    job('front', 'Kapının önünü gören', 'Watches the front of the door', ['centimetres', 'motion'], [318, 210, 112], 'down'),
    job('inside', 'Arka duvarda, arabayı ölçen', 'On the back wall, measures the car', ['centimetres', 'motion'], [WALL - 3, 210, 32], 'left'),
    job('button', 'Duvardaki düğme', 'Button on the wall', ['button', 'touch', 'keypad', 'card'], [DOOR.x - 8, 128, 46], 'left'),
    job('open', 'Kapı tam açık (sınır anahtarı)', 'Door is fully open (end switch)', ['reed', 'button'], [DOOR.x + 10, 276, 112], 'left'),
    job('shut', 'Kapı tam kapalı (sınır anahtarı)', 'Door is shut (end switch)', ['reed', 'button'], [DOOR.x + 10, 276, 8], 'left'),
    job('red', 'Kırmızı ışık', 'Red light', ['light'], [DOOR.x - 8, 292, 84], 'left', { tone: 'red' }),
    job('green', 'Yeşil ışık', 'Green light', ['light'], [DOOR.x - 8, 292, 62], 'left', { tone: 'green' }),
    job('lamp', 'Garajın lambası', 'Lamp of the garage', ['light', 'relay'], [470, 210, 112], 'down'),
    job('light', 'Günün ışığını gören', 'Sees the light of the day', ['lux'], [430, 150, 130], 'up'),
    job('sound', 'Uyarı sesi', 'Warning sound', ['sound'], [520, 150, 130], 'up'),
    job('screen', 'Ekran', 'Display', ['screen'], [DOOR.x - 8, 128, 84], 'left', { wide: 44 }),
  ],
  settings: [HOUR()],
  acts: [act('come', 'Araba gelsin', 'Car comes home'), act('go', 'Araba gitsin', 'Car drives away')],
  figures: [{ id: 'car', name: { tr: 'Araba', en: 'Car' }, kind: 'car', color: C.blue, at: [OUT, DOOR.y, 0], speed: 110 }],
  pieces: [
    ground([600, 420, 0], C.grass),
    box([178, 210, 0], [356, 110, 1], C.path, { flat: true }),
    box([457, 210, 0], [200, 168, 2], C.road, { flat: true }),
    box([457, 291, 0], [200, 6, 120], C.wall),
    box([457, 129, 0], [200, 4, 120], C.glass, { clear: 0.72 }),
    box([560, 210, 0], [6, 168, 120], C.wall),
    ...[-1, 1].map((s) => box([DOOR.x, DOOR.y + s * 68, 0], [6, 32, 120], C.brick)),
    box([DOOR.x, DOOR.y, DOOR.tall], [6, 104, 30], C.brick),
    box([457, 210, 120], [216, 184, 8], C.roof),
    box([336, 210, 116], [44, 8, 4], C.steel),
    box([DOOR.x, DOOR.y, 0], [5, DOOR.wide, DOOR.tall], C.white, { id: 'door' }),
    ...tree(90, 350, 1.2),
    ...tree(250, 372, 0.9),
    ...tree(60, 70, 0.8),
    ...[0, 1, 2, 3, 4].map((i) => ball([400 + 32 * i, 104, -6], 26, C.moss)),
  ],
  make: Garage,
};

// A car park with a barrier. Cars wait in front of it, go in, and come out through the same lane.
const LANE = 110;
const BAR = { x: 250, long: 150 } as const;
const SPOTS = [340, 440, 540] as const;
const DEEP = 290;
const CARS = ['one', 'two', 'three', 'four'] as const;

class CarPark extends Model {
  /** Degrees of the arm. */
  private readonly arm = new Leaf({ travel: 90, drum: 60, kg: 0.02, seconds: 1.2 });
  private readonly spots = new Map<string, number>();
  /** Cars that have gone in and out. */
  private ins = 0;
  private outs = 0;
  /** There is one lane for both ways: who drives out has it for itself, and who wants to come in waits outside until then. */
  private leaves: string | undefined;
  private readonly queue: string[] = [];
  protected override readonly routine = [[2, 'come'], [7, 'come'], [7, 'go'], [7, 'come'], [7, 'go']] as const;
  protected override readonly acts = { come: () => this.come(), go: () => this.go() };
  protected override readonly pushers = {
    before: { centimetres: (v: number) => (v < 8 ? this.wait() : this.clear()), motion: (v: number) => void (v && this.wait()) },
  };

  private come(): void {
    const car = this.figures.find((f) => f.away && !this.queue.includes(f.id));
    const spot = SPOTS.findIndex((_, i) => ![...this.spots.values()].includes(i));
    if (!car) return;
    if (spot < 0 && this.parked < SPOTS.length) return this.sorry('Önce bekleyen arabalar içeri girsin.', 'Let the cars that wait go in first.');
    if (spot < 0) return this.say('Otopark dolu, yeni araba gelmedi.', 'The car park is full, no new car came.');
    this.spots.set(car.id, spot);
    this.queue.push(car.id);
    this.enter();
  }

  /** The next car of those that wait at the road comes, as soon as the lane is free for it. */
  private enter(): void {
    const car = this.queue.length && !this.leaves ? this.figure(this.queue[0]!) : undefined;
    if (!car?.away || this.figures.some((f) => !f.away && Math.abs(f.y - LANE) < 30 && f.x < -90 + 2 * HALF.car[0] + 20)) return;
    this.queue.shift();
    const spot = SPOTS[this.spots.get(car.id)!]!;
    Object.assign(car, { x: -90, y: LANE, turned: 0, away: false });
    car.way = [[BAR.x - 86, LANE], [BAR.x + 90, LANE], () => void this.ins++, [spot, LANE], [spot, DEEP]];
  }

  /** The car that has stood there the longest goes home. */
  private go(): void {
    const id = [...this.spots.keys()].find((id) => this.figure(id).idle && this.figure(id).x > BAR.x);
    if (!id) return this.sorry('Otoparkta çıkacak araba yok.', 'There is no parked car that could go out.');
    if (this.leaves) return this.sorry('Önce çıkan araba geçsin.', 'Let the car that drives out pass first.');
    this.leaves = id;
  }

  /** The car that wants to go out drives off as soon as nobody comes towards it behind the barrier. Who waits in front of it backs up. */
  private yields(): void {
    const car = this.leaves === undefined ? undefined : this.figure(this.leaves);
    if (!car?.idle || car.x < BAR.x) return;
    const others = this.figures.filter((f) => f !== car && !f.away && !f.idle);
    if (others.some((f) => f.x > BAR.x - HALF.car[0] - 4)) return;
    for (const f of this.figures) if (!f.away && f.x < BAR.x) {
      this.queue.push(f.id);
      f.way = [[-90, LANE], () => void (f.away = true)];
    }
    car.way = [[car.x, LANE], [BAR.x + 86, LANE], [BAR.x - 90, LANE], () => void this.outs++, [-90, LANE], () => {
      car.away = true;
      this.spots.delete(car.id);
      this.leaves = undefined;
    }];
  }

  private wait(): void {
    if (!this.near(false)) this.come();
    const car = this.figures.find((f) => !f.away && f.x < BAR.x - 80);
    if (car) car.x = BAR.x - 86;
  }

  private clear(): void {
    for (const car of this.figures) if (!car.away && car.x < BAR.x - 60) {
      car.away = true;
      car.way = [];
      this.spots.delete(car.id);
    }
  }

  /** A car stands in front of the barrier, or behind it. */
  private near(behind: boolean): boolean {
    const x = BAR.x + (behind ? 60 : -60);
    return this.figures.some((f) => !f.away && Math.abs(f.y - LANE) < 30 && Math.abs(f.x - x) < HALF.car[0]);
  }

  private under(f: Figure, x = f.x): boolean {
    return !f.away && Math.abs(f.y - LANE) < 40 && Math.abs(x - BAR.x) < HALF.car[0] + 4;
  }

  protected override placed(car: Figure): void {
    if (this.under(car) && this.arm.at < 0.75) car.x = car.x < BAR.x ? BAR.x - 86 : BAR.x + 86;
    if (!this.spots.has(car.id)) this.spots.set(car.id, Math.max(0, SPOTS.findIndex((_, i) => ![...this.spots.values()].includes(i))));
  }

  protected override free(f: Figure, x: number, y: number): boolean {
    // Who is under the arm already drives on.
    if (this.under(f, x) && !this.under(f) && this.arm.at < 0.75) return false;
    return super.free(f, x, y);
  }

  protected step(h: number): void {
    this.yields();
    this.enter();
    const least = this.figures.some((f) => this.under(f)) ? 0.3 : 0;
    const was = this.arm.at;
    this.loads.set('arm', this.arm.step(h, this.power('arm'), this.hired('arm'), least));
    if (least && was > least && this.arm.at === least) this.say('Kol arabanın üstüne indi.', 'The arm came down on the car.');
  }

  around(id: string): Around {
    const { outside } = this;
    const behind = id === 'behind';
    switch (id) {
      case 'before':
      case 'behind': {
        const there = this.near(behind);
        return { ...outside, centimetres: there ? 4 : 15, motion: this.motion(BAR.x + (behind ? 10 : -180), 40, BAR.x + (behind ? 180 : -10), 180), closed: there };
      }
      case 'up':
        return { closed: this.arm.at > 0.95 };
      case 'down':
        return { closed: this.arm.at < 0.05 };
      case 'ticket':
        return {};
      default:
        return { ...outside, loudness: this.loud() };
    }
  }

  private get parked(): number {
    return this.figures.filter((f) => !f.away && f.x > BAR.x).length;
  }

  facts(): Fact[] {
    return [fact('Kol', 'Arm', this.arm.at * 90, '°'), fact('Boş yer', 'Free places', SPOTS.length - this.parked), fact('Giren araba', 'Cars that came in', this.ins), fact('Çıkan araba', 'Cars that went out', this.outs)];
  }

  moves(): Record<string, Move> {
    return { arm: { roll: 0, tilt: -90 * this.arm.at } };
  }
}

export const CARPARK: Site = {
  id: 'carpark',
  title: { tr: 'Otopark', en: 'Car park' },
  tip: { tr: 'Araba gelince kolu kaldır, geçince indir ve boş yerleri say. Üç arabalık yer var.', en: 'Lift the arm when a car comes, lower it behind the car and count the free places. There is room for three cars.' },
  size: [620, 400, 130],
  from: -18,
  jobs: [
    job('arm', 'Bariyerin kolu', 'Arm of the barrier', ['servo', 'motor', 'relay', 'coil'], [BAR.x, 30, 66], 'up'),
    job('before', 'Kolun önündeki arabayı gören', 'Sees a car in front of the arm', ['centimetres', 'motion', 'reed', 'button'], [BAR.x - 60, 46, 24], 'back'),
    job('behind', 'Kolu geçen arabayı gören', 'Sees a car behind the arm', ['centimetres', 'motion', 'reed', 'button'], [BAR.x + 60, 46, 24], 'back'),
    job('ticket', 'Bilet düğmesi', 'Ticket button', ['button', 'touch', 'card', 'keypad'], [BAR.x - 96, 40, 44], 'back'),
    job('red', 'Kırmızı ışık', 'Red light', ['light'], [BAR.x - 12, 184, 74], 'left', { tone: 'red' }),
    job('green', 'Yeşil ışık', 'Green light', ['light'], [BAR.x - 12, 184, 52], 'left', { tone: 'green' }),
    job('screen', 'Boş yer göstergesi', 'Shows the free places', ['screen'], [BAR.x - 50, 232, 62], 'front', { wide: 70 }),
    job('up', 'Kol yukarıda (sınır anahtarı)', 'Arm is up (end switch)', ['reed', 'button'], [BAR.x + 10, 20, 60], 'right'),
    job('down', 'Kol aşağıda (sınır anahtarı)', 'Arm is down (end switch)', ['reed', 'button'], [BAR.x, 186, 30], 'up'),
    job('sound', 'Ses', 'Sound', ['sound'], [BAR.x, 12, 66], 'up'),
    job('light', 'Günün ışığını gören', 'Sees the light of the day', ['lux'], [BAR.x - 100, 232, 92], 'up'),
    job('lamp', 'Otoparkın lambası', 'Lamp of the car park', ['light', 'relay'], [440, 200, 118], 'down'),
  ],
  settings: [HOUR()],
  acts: [act('come', 'Araba gelsin', 'A car comes'), act('go', 'Bir araba çıksın', 'A car goes out')],
  figures: CARS.map((id, i) => ({ id, name: { tr: `${i + 1}. araba`, en: `Car ${i + 1}` }, kind: 'car' as const, color: [C.red, C.blue, C.yellow, C.leaf][i]!, at: [-90, LANE, 0] as const, away: true as const, speed: 110 })),
  pieces: [
    ground([620, 400, 0], C.grass),
    box([310, LANE, 0], [620, 120, 1], C.road, { flat: true }),
    box([450, 270, 0], [330, 220, 1], C.road, { flat: true }),
    ...[290, 390, 490, 590].map((x) => mark(x, DEEP, 3, 130)),
    ...[40, 110, 180].map((x) => mark(x, LANE, 34, 4)),
    box([BAR.x, 30, 0], [26, 24, 58], C.yellow),
    group('arm', [BAR.x, 46, 48]),
    ...[0, 1, 2, 3, 4].map((i) => box([0, 15 + 28 * i, -3], [6, 28, 7], i % 2 ? C.white : C.red, { on: 'arm' })),
    box([BAR.x, 186, 0], [12, 10, 28], C.steel),
    tube([BAR.x - 12, 190, 0], 6, 100, C.steel),
    box([BAR.x - 10, 190, 44], [6, 24, 46], C.dark),
    tube([BAR.x - 50, 240, 0], 7, 50, C.steel),
    box([BAR.x - 50, 238, 42], [84, 8, 40], C.dark),
    tube([440, 210, 0], 7, 124, C.steel),
    box([440, 200, 120], [14, 40, 5], C.steel),
    box([BAR.x - 96, 30, 0], [20, 18, 56], C.steel),
    ...tree(70, 300, 1.3),
    ...tree(160, 340, 1),
    ...tree(600, 20, 0.5),
  ],
  make: CarPark,
};

// A road with a crossing. Cars stop at red, people wait for their green.
const ROAD = { low: 120, high: 280 } as const;
const WALK = 310;
const LINES = { east: WALK - 62 - HALF.car[0], west: WALK + 62 + HALF.car[0] } as const;
const SIDE = { near: 88, far: 318 } as const;

class Crossing extends Model {
  /** People that have crossed, and cars that have gone through. */
  private crossed = 0;
  private passed = 0;
  private finger = 0;
  protected override readonly routine = [[2, 'car'], [5, 'walk'], [6, 'car']] as const;
  protected override readonly acts = { car: () => this.drive(), walk: () => this.walk() };
  protected override readonly pushers = { wait: { motion: (v: number) => void (v && this.walk()), centimetres: (v: number) => void (v < 20 && this.walk()) }, light: { lux: (v: number) => this.sky.lighten(v) } };

  private seen(id: string): boolean {
    return this.on(id) > SEEN;
  }

  /** Whether the lights let cars go: with a light that is dark everybody goes, carefully. */
  private get go(): boolean {
    return !(this.seen('red') || (this.seen('yellow') && !this.seen('green')));
  }

  /** Whether people may walk. Where no light tells anything, they only look out for cars. */
  private get may(): boolean {
    if (!['walkGreen', 'walkRed', 'red'].some((id) => this.hired(id))) return true;
    return this.hired('walkGreen') ? this.seen('walkGreen') : this.hired('walkRed') ? !this.seen('walkRed') : this.seen('red');
  }

  private drive(): void {
    const car = this.figures.find((f) => f.kind === 'car' && f.away);
    if (!car) return this.sorry('İki araba da zaten yolda.', 'Both cars are on the road already.');
    const east = car.id === 'east';
    const y = east ? 160 : 240;
    Object.assign(car, { x: east ? -90 : 710, y, turned: east ? 0 : 180, away: false });
    car.way = [[east ? 710 : -90, y], () => {
      car.away = true;
      this.passed++;
    }];
  }

  private walk(): void {
    const one = this.figures.find((f) => f.kind !== 'car' && f.idle);
    if (!one) return this.sorry('İki yaya da zaten geçiyor ya da bekliyor.', 'Both people are crossing or waiting already.');
    const far = one.y > 200;
    const x = WALK + (one.id === 'child' ? 22 : -18);
    one.way = [[x, far ? SIDE.far : SIDE.near], () => void (this.finger = 0.5), 0.3, [x, far ? SIDE.near : SIDE.far], () => void this.crossed++, [one.x < WALK ? 90 : 530, far ? 60 : 345]];
  }

  private onRoad(y: number): boolean {
    return y > ROAD.low - 8 && y < ROAD.high + 8;
  }

  protected override placed(f: Figure): void {
    if (f.kind === 'car') {
      const east = f.id === 'east';
      Object.assign(f, { y: east ? 160 : 240, turned: east ? 0 : 180 });
      f.way = [[east ? 710 : -90, f.y], () => void (f.away = true)];
    }
  }

  protected override free(f: Figure, x: number, y: number): boolean {
    if (f.kind === 'car') {
      const east = f.id === 'east';
      const line = east ? LINES.east : LINES.west;
      // A car that has gone over its line leaves the crossing, whatever the lights do.
      const over = east ? f.x < line && x >= line : f.x > line && x <= line;
      if (over && !this.go) return false;
      return !this.blocked(f, x, y, this.figures.filter((o) => o !== f && !o.away && (o.kind === 'car' || this.onRoad(o.y))).map((o) => o.block));
    }
    // One looks at the light before the first step on the road, and then walks on to the other side.
    if (this.onRoad(y) && !this.onRoad(f.y) && !this.may) return false;
    return !this.blocked(f, x, y, this.figures.filter((o) => o.kind === 'car' && !o.away).map((o) => o.block));
  }

  protected step(h: number): void {
    this.finger = Math.max(0, this.finger - h);
    if (this.seen('green') && this.seen('walkGreen')) this.say('Arabalara ve yayalara aynı anda yeşil yandı.', 'Cars and people had green at the same time.');
  }

  around(id: string): Around {
    const { outside } = this;
    switch (id) {
      case 'button':
        return { closed: this.finger > 0 };
      case 'wait': {
        const there = this.figures.some((f) => f.kind !== 'car' && Math.abs(f.x - WALK) < 50 && (Math.abs(f.y - SIDE.near) < 22 || Math.abs(f.y - SIDE.far) < 22));
        return { ...outside, motion: this.motion(WALK - 90, 20, WALK + 90, ROAD.low), centimetres: there ? 4 : 30 };
      }
      case 'car':
        return { ...outside, centimetres: this.figures.some((f) => f.kind === 'car' && !f.away && Math.abs(f.x - LINES.east) < HALF.car[0]) ? 5 : 20, motion: this.motion(60, ROAD.low, WALK, ROAD.high) };
      default:
        return { ...outside, loudness: this.loud() };
    }
  }

  facts(): Fact[] {
    const wait = this.figures.filter((f) => f.kind === 'car' && !f.away && !this.go).length;
    const people = this.may ? 0 : this.figures.filter((f) => f.kind !== 'car' && !f.idle && (Math.abs(f.y - SIDE.near) < 25 || Math.abs(f.y - SIDE.far) < 50) && Math.abs(f.x - WALK) < 30).length;
    return [fact('Karşıya geçen', 'People that crossed', this.crossed), fact('Geçen araba', 'Cars that went by', this.passed), fact('Kırmızıda bekleyen araba', 'Cars that wait at red', wait), fact('Yeşili bekleyen yaya', 'People that wait for green', people)];
  }

  moves(): Record<string, Move> {
    return {};
  }
}

const post = (x: number, y: number): ReturnType<typeof box>[] => [tube([x, y, 0], 7, 130, C.steel), box([x, y, 62], [22, 14, 70], C.dark)];

export const CROSSING: Site = {
  id: 'crossing',
  title: { tr: 'Yaya geçidi', en: 'Crossing' },
  tip: { tr: 'Arabalar kırmızıda durur, yayalar yeşili bekler. Düğmeye basan yayaya güvenle yol ver.', en: 'Cars stop at red, people wait for green. Let those who press the button cross safely.' },
  size: [620, 400, 150],
  from: -16,
  jobs: [
    job('red', 'Arabaların kırmızısı', 'Red for cars', ['light'], [232, 90, 121], 'front', { tone: 'red' }),
    job('yellow', 'Arabaların sarısı', 'Yellow for cars', ['light'], [232, 90, 99], 'front', { tone: 'yellow' }),
    job('green', 'Arabaların yeşili', 'Green for cars', ['light'], [232, 90, 77], 'front', { tone: 'green' }),
    job('walkRed', 'Yayaların kırmızısı', 'Red for people', ['light'], [392, 90, 110], 'front', { tone: 'red' }),
    job('walkGreen', 'Yayaların yeşili', 'Green for people', ['light'], [392, 90, 84], 'front', { tone: 'green' }),
    job('button', 'Yayaların düğmesi', 'Button for people', ['button', 'touch'], [392, 88, 42], 'front'),
    job('wait', 'Bekleyen yayayı gören', 'Sees people who wait', ['motion', 'centimetres'], [360, 60, 20], 'left'),
    job('car', 'Gelen arabayı gören', 'Sees cars that come', ['centimetres', 'motion'], [190, 96, 20], 'back'),
    job('sound', 'Görmeyenler için ses', 'Sound for blind people', ['sound'], [392, 90, 134], 'up'),
    job('light', 'Günün ışığını gören', 'Sees the light of the day', ['lux'], [232, 90, 134], 'up'),
    job('screen', 'Geri sayım ekranı', 'Display that counts down', ['screen'], [440, 84, 70], 'front', { wide: 44 }),
  ],
  settings: [HOUR()],
  acts: [act('car', 'Araba gelsin', 'A car comes'), act('walk', 'Biri karşıya geçsin', 'Somebody crosses')],
  figures: [
    { id: 'east', name: { tr: 'Kırmızı araba', en: 'Red car' }, kind: 'car', color: C.red, at: [-90, 160, 0], away: true, speed: 160 },
    { id: 'west', name: { tr: 'Mavi araba', en: 'Blue car' }, kind: 'car', color: C.blue, at: [710, 240, 0], turned: 180, away: true, speed: 140 },
    { id: 'adult', name: { tr: 'Yetişkin', en: 'Adult' }, kind: 'person', color: C.cloth, at: [150, 60, 0], turned: 90, speed: 70 },
    { id: 'child', name: { tr: 'Çocuk', en: 'Child' }, kind: 'child', color: C.orange, at: [500, 345, 0], turned: -90, speed: 60 },
  ],
  pieces: [
    ground([620, 400, 0], C.grass),
    box([310, 200, 0], [620, 220, 2], C.path, { flat: true }),
    box([310, 200, 0], [620, ROAD.high - ROAD.low, 3], C.road, { flat: true }),
    ...[0, 1, 2, 3, 4, 5, 6].map((i) => mark(WALK, 131 + 23 * i, 96, 11, 3)),
    ...[40, 110, 180, 440, 510, 580].map((x) => mark(x, 200, 34, 4, 3)),
    mark(WALK - 62, 160, 6, 74, 3),
    mark(WALK + 62, 240, 6, 74, 3),
    ...post(232, 98),
    ...post(392, 98),
    tube([440, 92, 0], 5, 56, C.steel),
    box([440, 92, 50], [52, 8, 38], C.dark),
    box([70, 352, 0], [90, 60, 90], C.brick),
    { shape: 'cone', at: [70, 352, 90], size: [130, 96, 46], color: C.roof },
    box([500, 372, 0], [120, 44, 64], C.wall),
    ...tree(200, 356, 1),
    ...tree(590, 50, 0.8),
  ],
  make: Crossing,
};

// A street at dusk. The lamps stand in a row, somebody walks by.
const LAMPS = [130, 310, 490] as const;
const names = ['lamp1', 'lamp2', 'lamp3'] as const;

class Street extends Model {
  /** Seconds that a lamp was on in bright daylight. */
  private wasted = 0;
  protected override readonly routine = [[3, 'walk'], [9, 'car']] as const;
  protected override readonly acts = { walk: () => this.walk('person'), car: () => this.pass(), cat: () => this.walk('cat') };
  protected override readonly pushers = { light: { lux: (v: number) => this.sky.lighten(v) }, sun: { lux: (v: number) => this.sky.lighten(v) }, near: { motion: (v: number) => void (v && this.walk('person')) } };

  private walk(id: string): void {
    const f = this.figure(id);
    const left = f.x < 310;
    f.way = [[left ? 590 : 30, f.y]];
  }

  private pass(): void {
    const f = this.figure('car');
    Object.assign(f, { x: -90, y: 100, turned: 0, away: false });
    f.way = [[710, 100], () => void (f.away = true)];
  }

  protected step(h: number): void {
    if (this.sky.lux < 2000) return;
    this.wasted += h * names.filter((n) => this.on(n) > SEEN).length;
  }

  around(id: string): Around {
    const { outside } = this;
    const lamps = names.reduce((sum, n, i) => sum + this.lit(n, Math.hypot(150, LAMPS[i]! - 310)), 0);
    switch (id) {
      case 'near':
        return { ...outside, motion: this.motion(180, 0, 440, 320), lux: outside.lux! + lamps, centimetres: this.ahead([310, 240], -90, 3000) };
      // The light sensor and the panel sit above the lamps, so that the light of these does not fool them.
      default:
        return { ...outside, loudness: this.figure('car').way.length ? 55 : 8 };
    }
  }

  facts(): Fact[] {
    const walker = this.figure('person');
    const ground = Math.min(this.sky.lux, 99_999) + Math.max(...names.map((n, i) => this.lit(n, Math.hypot(150, LAMPS[i]! - walker.x))));
    return [fact('Gökyüzünün ışığı', 'Light of the sky', this.sky.lux, 'lx', this.sky.lux < 10 ? 1 : 0), fact('Yürüyenin önündeki ışık', 'Light in front of the walker', ground, 'lx', ground < 100 ? 1 : 0), fact('Yanan lamba', 'Lamps that are on', names.filter((n) => this.on(n) > 0.05).length), fact('Gündüz boşa yanan', 'Wasted in daylight', this.wasted, 's', 1)];
  }

  moves(): Record<string, Move> {
    return {};
  }
}

export const STREET: Site = {
  id: 'street',
  title: { tr: 'Sokak lambaları', en: 'Street lamps' },
  tip: { tr: 'Hava kararınca lambaları yak, gündüz söndür. Saati elle çevir ya da günü akıt.', en: 'Switch the lamps on at dusk and off by day. Turn the clock by hand or let the day go by.' },
  size: [620, 320, 190],
  jobs: [
    ...names.map((id, i) => job(id, `${i + 1}. lamba`, `Lamp ${i + 1}`, ['light', 'relay'], [LAMPS[i]!, 178, 149], 'down')),
    job('light', 'Günün ışığını gören', 'Sees the light of the day', ['lux'], [310, 224, 164], 'up'),
    job('near', 'Yoldan geçeni gören', 'Sees who walks by', ['motion', 'centimetres', 'loudness'], [310, 214, 60], 'front'),
    job('sun', 'Güneş paneli', 'Sun panel', ['solar'], [490, 234, 168], 'up', { wide: 110 }),
    job('button', 'Direkteki düğme', 'Button on the post', ['button', 'touch'], [130, 216, 50], 'front'),
    job('sound', 'Ses', 'Sound', ['sound'], [130, 224, 164], 'up'),
    job('screen', 'Ekran', 'Display', ['screen'], [400, 250, 70], 'front', { wide: 70 }),
  ],
  settings: [HOUR(17)],
  acts: [act('walk', 'Biri geçsin', 'Somebody walks by'), act('car', 'Araba geçsin', 'A car goes by'), act('cat', 'Kedi geçsin', 'The cat goes by')],
  figures: [
    { id: 'person', name: { tr: 'Yürüyen', en: 'Walker' }, kind: 'person', color: C.cloth, at: [30, 180, 0], speed: 75 },
    { id: 'cat', name: { tr: 'Kedi', en: 'Cat' }, kind: 'cat', color: C.orange, at: [590, 196, 0], turned: 180, speed: 100 },
    { id: 'car', name: { tr: 'Araba', en: 'Car' }, kind: 'car', color: C.red, at: [-90, 100, 0], away: true, speed: 220 },
  ],
  pieces: [
    ground([620, 320, 0], C.grass),
    box([310, 96, 0], [620, 130, 1], C.road, { flat: true }),
    ...[40, 130, 220, 310, 400, 490, 580].map((x) => mark(x, 96, 44, 4)),
    box([310, 192, 0], [620, 62, 3], C.path, { flat: true }),
    ...LAMPS.flatMap((x) => [tube([x, 224, 0], 9, 160, C.dark), box([x, 200, 155], [8, 56, 6], C.dark), cone([x, 178, 148], 34, 12, C.dark)]),
    box([400, 256, 52], [84, 8, 40], C.dark),
    ...[370, 430].map((x) => tube([x, 256, 0], 5, 54, C.steel)),
    ...[0, 1, 2].flatMap((i) => [box([210 + 180 * i - 180, 296, 0], [110, 44, 74 + 14 * (i % 2)], [C.brick, C.wall, C.cool][i]!), box([210 + 180 * i - 180, 296, 74 + 14 * (i % 2)], [118, 52, 6], C.roof)]),
    ...tree(300, 290, 0.9),
    ...tree(550, 290, 1),
  ],
  make: Street,
};
export const STREETS: readonly Site[] = [GARAGE, CARPARK, CROSSING, STREET];
