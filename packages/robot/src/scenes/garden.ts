import type { SenseName } from '@coff/catalog';
import { radians } from '../shapes.ts';
import { job } from './hire.ts';
import { act, fact, HOUR, Leaf, Model, share, state, WARM, type Around, type Fact, type Setting, type Site } from './model.ts';
import { clamp, Room, Soil, Tank } from './physics.ts';
import { ball, box, C, cone, ground, group, tree, tube, type Move, type Piece } from './pieces.ts';

/**
 * Millilitres a second that a small immersion pump gives: 80 litres an hour at 3 V, 120 at 6 V and nothing below 2 V.
 * `share` is its voltage of 6 V.
 */
export function pumped(share: number): number {
  const volts = 6 * clamp(share);
  return volts < 2 ? 0 : volts < 3 ? 22 * (volts - 2) : 22 + 3.7 * (volts - 3);
}
/** A pump that only hangs on a relay or a valve gives as much as at 5 V. */
const SWITCHED = 29;

abstract class Wet extends Model {
  /** Millilitres a second of a pump or a valve, for a job that either can do. */
  protected flow(id: string): number {
    const p = this.power(id);
    const skill = this.crew.get(id)?.skill;
    if (skill === 'pump') return pumped(p.share);
    if (skill === 'servo') return SWITCHED * clamp((p.degrees ?? 0) / 90);
    return p.share > 0.5 ? SWITCHED : 0;
  }
}

/** Percent of the water of a pot that goes in an hour: more when it is warm and bright. */
const dries = (celsius: number, lux: number): number => 0.3 + 0.03 * clamp(celsius, 0, 45) + 0.8 * clamp(lux / 50_000);

// A greenhouse: a bed of soil, a can of water, a window in the roof, a heater.
class Greenhouse extends Wet {
  /** Thin plastic lets a lot of warmth out, and the sun in. */
  private readonly air = new Room({ litres: 24, loses: 1.9, holds: 130, airs: 14, celsius: 20, humidity: 55 });
  private readonly soil = new Soil(420, 32);
  private readonly can = new Tank({ area: 90 * 90, tall: 120, level: 110 });
  private readonly roof = new Leaf({ travel: 60, seconds: 1.5, kg: 0.05 });
  private hand = false;
  private spun = 0;
  protected override readonly routine = [[10, 'fill']] as const;
  protected override readonly acts = { fill: () => void (this.can.level = 110), dry: () => this.soil.set(12), window: () => void (this.hand = !this.hand) };
  protected override readonly pushers = {
    soil: { moisture: (v: number) => this.soil.set(v) },
    warmth: { celsius: (v: number) => void (this.air.celsius = v), humidity: (v: number) => void (this.air.humidity = v) },
    light: { lux: (v: number) => this.sky.lighten((v - this.lamps) / 0.7) },
    can: { water: (v: number) => void (this.can.level = v), centimetres: (v: number) => void (this.can.level = clamp(140 - v * 10, 0, 120)) },
  };

  private get lux(): number {
    return this.sky.lux * 0.7 + this.lamps;
  }

  private get lamps(): number {
    return this.lit('lamp', 180);
  }

  protected step(h: number): void {
    const { air, sky, soil } = this;
    // Thin hoses with small holes let a third of it drip on the bed in the same time.
    const water = -this.can.pour((-this.flow('pump') / 3) * h);
    soil.step(h, water, dries(air.celsius, this.lux) * h * sky.pace);
    if (this.hired('window')) this.loads.set('window', this.roof.step(h, this.power('window'), true));
    else this.roof.at = clamp(this.roof.at + (this.hand ? h : -h), 0, 1);
    this.spun = (this.spun + 900 * h * this.on('fan')) % 360;
    air.step(h, sky.watts * 0.06 + 30 * this.on('heater') + 2 * this.on('lamp'), sky, this.roof.at, 14 * this.on('fan'));
    // Wet soil makes the air damp.
    air.humidity = Math.min(98, air.humidity + 0.02 * h * soil.moisture * (1 - air.humidity / 100));
    if (soil.ran > 30) this.say('Toprak doydu, su alttan akıyor.', 'The soil is full, water runs out below.');
    if (this.flow('pump') > 0 && this.can.level < 1) this.say('Bidonda su bitti, pompa kuru çalışıyor.', 'The can is empty and the pump runs dry.');
    if (air.celsius > 42) this.say('Sera çok sıcak, bitkiler zarar görür.', 'It is too hot in the greenhouse for the plants.');
  }

  around(id: string): Around {
    const { air, soil } = this;
    switch (id) {
      case 'soil':
        return { moisture: soil.felt };
      case 'can':
        return { water: this.can.level, centimetres: (140 - this.can.level) / 10, closed: this.can.level < 20 };
      case 'outside':
        return this.outside;
      case 'rain':
        return { ...this.outside, water: this.sky.weather === 'rain' ? 8 : 0 };
      default:
        return { celsius: air.celsius, humidity: air.humidity, lux: this.lux, uv: clamp(this.lux / 10_000, 0, 11), loudness: this.loud() };
    }
  }

  facts(): Fact[] {
    return [share('Topraktaki su', 'Water in the soil', this.soil.moisture / 100), fact('Sera içi', 'In the greenhouse', this.air.celsius, '°C', 1), share('Havadaki nem', 'Humidity', this.air.humidity / 100), fact('Bidondaki su', 'Water in the can', this.can.litres * 1000, 'ml'), share('Çatı penceresi açık', 'Roof window open', this.roof.at), fact('Alttan akan', 'Ran out below', this.soil.ran, 'ml')];
  }

  moves(): Record<string, Move> {
    const sad = clamp((22 - this.soil.moisture) / 22);
    return {
      canWater: level(this.can, [500, 90, 2]),
      lid: { roll: 30 - 42 * this.roof.at },
      blades: { roll: this.spun },
      bed: { color: this.soil.moisture > 60 ? '#4f3622' : this.soil.moisture > 30 ? '#664631' : '#9a7a5a' },
      ...Object.fromEntries(PLANTS.map((_, i) => [`plant${i}`, { roll: 55 * sad * (i % 2 ? 1 : -1), grow: [1, 1, 1 - 0.3 * sad] as const }])),
    };
  }
}

const level = (tank: Tank, [x, y, z]: readonly [number, number, number]): Move => ({ at: [x, y, z], grow: [1, 1, Math.max(0.01, tank.level / tank.tall)], hidden: tank.level < 1 });
const PLANTS = [90, 150, 210, 270, 330];
const plant = (id: string, x: number, y: number, z: number, size = 1, color: string = C.leaf): Piece[] => [
  group(id, [x, y, z]),
  tube([0, 0, 0], 4 * size, 34 * size, C.moss, { on: id }),
  ...[-1, 1].map((s) => ({ shape: 'ball' as const, at: [s * 12 * size, 0, (16 + 6 * s) * size] as const, size: [26 * size, 14 * size, 8 * size] as const, color, on: id, roll: s * 25 })),
  ball([0, 0, 28 * size], 18 * size, color, { on: id }),
];
/** A can or a tank with walls that one can look through. */
const vessel = (x: number, y: number, z: number, w: number, tall: number, id: string): Piece[] => [
  box([x, y, z], [w + 6, w + 6, tall + 4], C.glass, { clear: 0.72 }),
  box([x, y, z + 2], [w, w, tall], C.water, { id, clear: 0.25, smooth: true }),
];

export const GREENHOUSE: Site = {
  id: 'greenhouse',
  title: { tr: 'Sera', en: 'Greenhouse' },
  tip: { tr: 'Toprak kuruyunca sula, içerisi ısınınca çatı penceresini aç. Toprak günün saatiyle kurur, su ve ısı gerçek hızda değişir.', en: 'Water the soil when it is dry and open the window in the roof when it gets hot. Soil dries with the clock of the day, water and heat change at their real pace.' },
  size: [580, 320, 260],
  from: 14,
  jobs: [
    job('pump', 'Su pompası', 'Water pump', ['pump', 'relay', 'coil', 'servo'], [500, 90, 128], 'up'),
    job('soil', 'Topraktaki suyu ölçen', 'Measures the water in the soil', ['moisture'], [120, 130, 62], 'front'),
    job('window', 'Çatı penceresi', 'Window in the roof', ['servo', 'motor'], [210, 226, 196], 'front'),
    job('warmth', 'Sıcaklığı ve nemi ölçen', 'Measures temperature and humidity', ['humidity', 'celsius'], [50, 200, 140], 'right'),
    job('light', 'Işığı ölçen', 'Measures the light', ['lux'], [300, 226, 150], 'front'),
    job('heater', 'Isıtıcı', 'Heater', ['relay'], [350, 220, 46], 'front'),
    job('fan', 'Vantilatör', 'Fan', ['fan', 'motor'], [372, 180, 130], 'left'),
    job('lamp', 'Bitki lambası', 'Lamp for the plants', ['light'], [210, 150, 176], 'down'),
    job('can', 'Bidondaki suyu ölçen', 'Measures the water in the can', ['water', 'centimetres', 'reed'], [466, 90, 60], 'left'),
    job('rain', 'Yağmuru duyan', 'Feels the rain', ['water'], [540, 220, 60], 'up'),
    job('outside', 'Dışarıyı ölçen', 'Measures the outside', ['celsius'], [540, 260, 60], 'up'),
    job('screen', 'Ekran', 'Display', ['screen'], [210, 46, 40], 'front', { wide: 90 }),
    job('red', 'Kuru toprak ışığı', 'Light for dry soil', ['light'], [310, 46, 40], 'front', { tone: 'red' }),
    job('button', 'Düğme', 'Button', ['button', 'touch', 'knob'], [110, 46, 40], 'front'),
    job('sound', 'Ses', 'Sound', ['sound'], [340, 46, 40], 'front'),
  ],
  settings: [WARM(18), HOUR(11)],
  acts: [act('dry', 'Toprağı kurut', 'Dry the soil'), act('fill', 'Bidonu doldur', 'Fill the can'), act('window', 'Çatıyı elle aç ya da kapat', 'Open or shut the roof by hand')],
  figures: [],
  pieces: [
    ground([580, 320, 0], C.grass),
    box([210, 150, 0], [340, 190, 8], C.path, { flat: true }),
    box([210, 130, 8], [300, 130, 44], C.wood),
    box([210, 130, 48], [290, 120, 6], C.earth, { id: 'bed', flat: true }),
    ...PLANTS.flatMap((x, i) => plant(`plant${i}`, x, 130 + (i % 2 ? 22 : -16), 54, 1 + (i % 3) * 0.14, i % 2 ? C.leaf : C.moss)),
    box([210, 54, 50], [286, 5, 5], C.dark),
    ...[[44, 58], [376, 58], [44, 242], [376, 242]].map(([x, y]) => box([x!, y!, 0], [6, 6, 180], C.white)),
    box([210, 245, 0], [338, 2, 180], C.glass, { clear: 0.78 }),
    box([41, 150, 0], [2, 186, 180], C.glass, { clear: 0.78 }),
    box([379, 150, 0], [2, 186, 180], C.glass, { clear: 0.78 }),
    box([210, 150, 178], [344, 6, 6], C.white),
    box([126, 150, 212], [196, 196, 3], C.glass, { clear: 0.7, roll: -30 }),
    group('lid', [213, 150, 258], { roll: 30 }),
    box([98, 0, 0], [196, 196, 3], C.glass, { on: 'lid', clear: 0.6, smooth: true }),
    box([210, 242, 178], [344, 6, 6], C.white),
    box([350, 232, 8], [46, 16, 36], C.steel),
    group('blades', [366, 180, 130], { turned: 90 }),
    box([0, 0, -22], [9, 2, 44], C.cool, { on: 'blades' }),
    box([0, 0, -4], [44, 2, 9], C.cool, { on: 'blades' }),
    ...vessel(500, 90, 0, 90, 120, 'canWater'),
    box([430, 90, 130], [140, 6, 6], C.dark),
    tube([540, 240, 0], 7, 58, C.steel),
    ...tree(520, 280, 0.9),
  ],
  make: Greenhouse,
};

// A water tank on a roof: a pump fills it, a tap empties it, and too much runs over.
const TAP: Setting = { id: 'tap', name: { tr: 'Musluk ne kadar açık', en: 'How far the tap is open' }, unit: '%', min: 0, max: 100, step: 5, start: 40 };
/** Square millimetres of the tap when it is fully open. */
const HOLE = 18;
const STAND = 150;

class WaterTank extends Wet {
  readonly tank = new Tank({ area: 92 * 92, tall: 120, level: 30 });
  private given = 0;
  private thirsty = 0;
  private stream = 0;
  protected override readonly routine = [] as const;
  protected override readonly acts = { empty: () => void (this.tank.level = 4), full: () => void (this.tank.level = 110), mop: () => void (this.tank.spilled = 0) };
  protected override readonly pushers = {
    level: { water: (v: number) => void (this.tank.level = v + 20), centimetres: (v: number) => void (this.tank.level = clamp(150 - v * 10, 0, 120)) },
  };

  protected step(h: number): void {
    const { tank } = this;
    const before = tank.spilled;
    tank.pour(this.flow('pump') * h);
    const open = this.hired('valve') ? (this.flow('valve') / SWITCHED) * 100 : this.setting('tap');
    const out = tank.drain(h, (HOLE * open) / 100);
    this.stream = out / h;
    this.given += out;
    if (open > 0 && tank.level < 1) this.thirsty += h;
    if (tank.spilled > before) this.say('Depo taşıyor.', 'The tank runs over.');
  }

  around(id: string): Around {
    const { level } = this.tank;
    switch (id) {
      case 'level':
        // The plate of the sensor hangs with its lower end 20 mm above the ground of the tank.
        return { water: clamp(level - 20, 0, 40), centimetres: (150 - level) / 10 };
      case 'low':
        // Each float is a ring with a magnet around a switch: the water lifts it up to the switch.
        return { closed: level > 24, water: clamp(level - 20, 0, 40) };
      case 'high':
        return { closed: level > 96, water: clamp(level - 92, 0, 40) };
      case 'spill':
        return { water: clamp(this.tank.spilled / 20, 0, 40), closed: this.tank.spilled > 5 };
      default:
        return { ...this.outside, loudness: this.loud() };
    }
  }

  facts(): Fact[] {
    const { tank } = this;
    return [fact('Suyun yüksekliği', 'Height of the water', tank.level, 'mm'), fact('Depodaki su', 'Water in the tank', tank.litres * 1000, 'ml'), fact('Taşan su', 'Water that ran over', tank.spilled, 'ml'), fact('Musluktan akan', 'Came out of the tap', this.given, 'ml'), fact('Susuz geçen süre', 'Time without water', this.thirsty, 's', 1)];
  }

  moves(): Record<string, Move> {
    const { tank } = this;
    const z = STAND + 10;
    const float = (from: number) => clamp(tank.level, from - 14, from);
    return {
      water: level(tank, [290, 150, z]),
      floatLow: { at: [320, 130, z + float(24)] },
      floatHigh: { at: [262, 130, z + float(96)] },
      stream: { hidden: this.stream < 0.3, grow: [clamp(this.stream / 12, 0.2, 1), clamp(this.stream / 12, 0.2, 1), 1] },
      fill: { hidden: this.flow('pump') < 1, at: [290, 178, z + tank.level], grow: [1, 1, Math.max(0.02, (130 - tank.level) / 130)] },
      puddle: { hidden: tank.spilled < 1, grow: [clamp(Math.sqrt(tank.spilled) / 14, 0.1, 1), clamp(Math.sqrt(tank.spilled) / 14, 0.1, 1), 1] },
    };
  }
}

export const TANK: Site = {
  id: 'tank',
  title: { tr: 'Su deposu', en: 'Water tank' },
  tip: { tr: 'Pompa depoyu doldurur, musluk boşaltır. Depo ne taşmalı ne de boşalmalı. Yaklaşık bir litre su alır.', en: 'A pump fills the tank and a tap empties it. It should neither run over nor run dry. It holds about a litre.' },
  size: [520, 300, 320],
  from: -14,
  jobs: [
    job('pump', 'Depoyu dolduran pompa', 'Pump that fills the tank', ['pump', 'relay'], [90, 150, 34], 'up'),
    job('valve', 'Çıkıştaki vana', 'Valve at the outlet', ['coil', 'servo'], [372, 150, STAND + 4], 'up'),
    job('level', 'Suyun yüksekliğini ölçen', 'Measures the height of the water', ['water', 'centimetres'], [290, 120, STAND + 50], 'front'),
    job('high', 'Üstteki şamandıra', 'Upper float', ['reed', 'button', 'water'], [262, 96, STAND + 106], 'front'),
    job('low', 'Alttaki şamandıra', 'Lower float', ['reed', 'button', 'water'], [320, 96, STAND + 34], 'front'),
    job('spill', 'Taşan suyu duyan', 'Feels water that ran over', ['water'], [230, 60, 3], 'up'),
    job('red', 'Kırmızı ışık', 'Red light', ['light'], [450, 60, 70], 'front', { tone: 'red' }),
    job('green', 'Yeşil ışık', 'Green light', ['light'], [470, 60, 70], 'front', { tone: 'green' }),
    job('blue', 'Mavi ışık', 'Blue light', ['light'], [430, 60, 70], 'front', { tone: 'blue' }),
    job('sound', 'Uyarı sesi', 'Warning sound', ['sound'], [480, 60, 44], 'front'),
    job('screen', 'Ekran', 'Display', ['screen'], [420, 60, 110], 'front', { wide: 74 }),
    job('button', 'Düğme', 'Button', ['button', 'touch', 'knob'], [430, 60, 44], 'front'),
  ],
  settings: [TAP],
  acts: [act('empty', 'Depoyu boşalt', 'Empty the tank'), act('full', 'Depoyu doldur', 'Fill the tank'), act('mop', 'Yeri sil', 'Mop the floor')],
  figures: [],
  pieces: [
    ground([520, 300, 0], C.path),
    tube([90, 150, 0], 110, 30, C.brick),
    tube([90, 150, 26], 92, 3, C.water, { flat: true }),
    tube([90, 176, 30], 7, STAND + 120, C.steel),
    box([190, 178, STAND + 146], [206, 7, 7], C.steel),
    tube([290, 178, 30], 5, 130, C.water, { id: 'fill', clear: 0.3 }),
    ...[[240, 100], [340, 100], [240, 200], [340, 200]].map(([x, y]) => box([x!, y!, 0], [9, 9, STAND], C.wood)),
    box([290, 150, STAND - 2], [124, 124, 10], C.wood),
    ...vessel(290, 150, STAND + 8, 92, 120, 'water'),
    ...['floatLow', 'floatHigh'].map((id) => tube([290, 130, STAND], 20, 9, C.orange, { id })),
    box([366, 150, STAND + 12], [56, 9, 9], C.steel),
    box([392, 150, STAND - 20], [9, 9, 40], C.steel),
    tube([392, 150, 24], 9, STAND - 44, C.water, { id: 'stream', clear: 0.3 }),
    tube([392, 150, 0], 70, 26, C.cool, { clear: 0.3 }),
    box([450, 68, 0], [110, 8, 130], C.dark),
    tube([270, 110, 0.5], 230, 0.8, C.water, { id: 'puddle', flat: true, clear: 0.2 }),
  ],
  make: WaterTank,
};

// An aquarium with a feeder. Fish get hungry with the clock of the day.
const PORTION = 1;

class Aquarium extends Wet {
  private readonly water = new Tank({ area: 260 * 130, tall: 130, level: 112 });
  private celsius = 23;
  private hunger = 30;
  private food = 0;
  private portions = 0;
  private dirt = 0;
  private turnsDone = 0;
  private wasOpen = false;
  private swim = 0;
  protected override readonly routine = [] as const;
  protected override readonly acts = { food: () => this.feed(), hungry: () => void (this.hunger = 90), clean: () => void ([this.dirt, this.food] = [0, 0]) };
  protected override readonly pushers = {
    warmth: { celsius: (v: number) => void (this.celsius = v), tip: (v: number) => void (this.celsius = v) },
    level: { water: (v: number) => void (this.water.level = v + 80), centimetres: (v: number) => void (this.water.level = clamp(150 - v * 10, 0, 130)) },
    light: { lux: (v: number) => this.sky.lighten((v - this.lit('lamp', 120)) / 0.05) },
  };

  private feed(): void {
    this.food += PORTION;
    this.portions++;
  }

  protected step(h: number): void {
    const { sky, water } = this;
    const p = this.power('feeder');
    const skill = this.crew.get('feeder')?.skill;
    // A servo turns a drum with one hole to and fro, a motor turns it round: each time the hole is below, a portion falls.
    if (skill === 'motor') {
      this.turnsDone += (Math.abs(p.perMinute ?? 0) * h) / 60;
      for (; this.turnsDone >= 1; this.turnsDone--) this.feed();
    } else {
      const open = skill === 'servo' ? (p.degrees ?? 0) > 60 : p.share > 0.5;
      const shut = skill === 'servo' ? (p.degrees ?? 0) < 30 : p.share < 0.5;
      if (open && !this.wasOpen) this.feed();
      if (open) this.wasOpen = true;
      else if (shut) this.wasOpen = false;
    }
    this.swim += h;
    const hours = h * sky.pace;
    this.hunger = clamp(this.hunger + 4 * hours, 0, 100);
    // They eat what floats there as long as they are hungry. The rest sinks and spoils the water.
    const eaten = this.hunger > 3 ? Math.min(this.food, 0.5 * h) : 0;
    this.food -= eaten;
    this.hunger = clamp(this.hunger - 30 * eaten, 0, 100);
    const rots = Math.min(this.food, this.food * h * 0.05);
    this.food -= rots;
    this.dirt = clamp(this.dirt + 22 * rots - 0.3 * hours, 0, 100);
    // Three and a half litres need their time: they warm up with the clock of the day.
    const faster = Math.max(1, sky.pace * 3600);
    const holds = 4186 * Math.max(0.2, water.litres);
    const heat = 25 * this.on('heater');
    const room = 21;
    const steady = room + heat / 1.6;
    this.celsius = steady + (this.celsius - steady) * Math.exp((-1.6 * h * faster) / holds);
    water.pour(this.flow('refill') * h);
    water.pour(-1.5 * hours);
    if (this.hunger > 95) this.say('Balıklar çok aç.', 'The fish are very hungry.');
    if (this.dirt > 50) this.say('Çok yem verildi, su bulandı.', 'Too much food, the water gets cloudy.');
    if (water.spilled > 1) this.say('Akvaryum taşıyor.', 'The aquarium runs over.');
  }

  around(id: string): Around {
    const { water } = this;
    switch (id) {
      case 'warmth':
        return { celsius: this.celsius, tip: this.celsius };
      case 'level':
        return { water: clamp(water.level - 80, 0, 40), centimetres: (150 - water.level) / 10, closed: water.level > 100 };
      default:
        return { ...this.outside, celsius: 21, lux: this.sky.lux * 0.05 + this.lit('lamp', 120), loudness: this.loud() };
    }
  }

  facts(): Fact[] {
    return [fact('Verilen yem', 'Portions of food', this.portions), share('Balıkların açlığı', 'Hunger of the fish', this.hunger / 100), fact('Suyun sıcaklığı', 'Temperature of the water', this.celsius, '°C', 1), fact('Suyun yüksekliği', 'Height of the water', this.water.level, 'mm'), share('Suyun bulanıklığı', 'Cloudiness of the water', this.dirt / 100)];
  }

  moves(): Record<string, Move> {
    const t = this.swim;
    const up = clamp(this.food * 2) * (this.hunger > 3 ? 1 : 0);
    const fish = (i: number): Move => {
      const a = t * (0.5 + 0.12 * i) + i * 2.1;
      const [x, y] = [230 + 92 * Math.cos(a), 150 + 36 * Math.sin(a)];
      const z = Math.min(this.water.level - 14, 40 + 18 * i + 10 * Math.sin(t * 0.7 + i) + 40 * up);
      return { at: [x, y, 20 + Math.max(10, z)], turned: (Math.atan2(36 * Math.cos(a), -92 * Math.sin(a)) * 180) / Math.PI };
    };
    return {
      water: { ...level(this.water, [230, 150, 20]), color: this.dirt > 30 ? '#7fae8c' : C.water },
      fish1: fish(0),
      fish2: fish(1),
      fish3: fish(2),
      drum: { roll: this.crew.get('feeder')?.skill === 'servo' ? (this.power('feeder').degrees ?? 0) : 360 * this.turnsDone },
      ...Object.fromEntries([0, 1, 2, 3, 4].map((i) => [`crumb${i}`, { hidden: this.food * 5 <= i, at: [212 + 9 * i, 140 + 7 * (i % 3), 20 + this.water.level - 2] as const }])),
    };
  }
}

const fishPieces = (id: string, color: string): Piece[] => [group(id, [230, 150, 60]), { shape: 'ball', at: [0, 0, -8], size: [36, 10, 17], color, on: id }, { ...cone([-15, 0, 0], 15, 16, color), on: id, roll: -90 }];

export const AQUARIUM: Site = {
  id: 'aquarium',
  title: { tr: 'Akvaryum', en: 'Aquarium' },
  tip: { tr: 'Balıklara zamanında yem ver, lambayı saatine göre yak, suyu sıcak tut. Açlık ve suyun ısısı günün saatiyle ilerler.', en: 'Feed the fish in time, run the lamp by the clock, keep the water warm. Hunger and the heat of the water follow the clock of the day.' },
  size: [460, 300, 260],
  jobs: [
    job('feeder', 'Yem veren tambur', 'Drum that gives food', ['servo', 'motor', 'coil'], [256, 200, 196], 'front'),
    job('lamp', 'Akvaryumun lambası', 'Lamp of the aquarium', ['light', 'relay'], [170, 150, 214], 'down'),
    job('warmth', 'Suyun sıcaklığını ölçen', 'Measures the warmth of the water', ['tip', 'celsius'], [120, 200, 130], 'front', { wet: true }),
    job('heater', 'Suyu ısıtan', 'Warms the water', ['relay'], [56, 236, 40], 'up'),
    job('level', 'Suyun yüksekliğini ölçen', 'Measures the height of the water', ['water', 'centimetres', 'reed'], [340, 200, 120], 'front'),
    job('refill', 'Su ekleyen pompa', 'Pump that adds water', ['pump'], [410, 220, 40], 'up'),
    job('light', 'Odanın ışığını ölçen', 'Measures the light of the room', ['lux'], [56, 40, 20], 'up'),
    job('button', 'Yem düğmesi', 'Button for food', ['button', 'touch', 'knob'], [150, 40, 22], 'up'),
    job('screen', 'Ekran', 'Display', ['screen'], [230, 40, 34], 'front', { wide: 74 }),
    job('sound', 'Ses', 'Sound', ['sound'], [310, 40, 22], 'up'),
    job('red', 'Uyarı ışığı', 'Warning light', ['light'], [340, 40, 34], 'front', { tone: 'red' }),
  ],
  settings: [HOUR(8)],
  acts: [act('food', 'Elle yem ver', 'Feed by hand'), act('hungry', 'Balıklar acıksın', 'Make the fish hungry'), act('clean', 'Suyu temizle', 'Clean the water')],
  figures: [],
  pieces: [
    ground([460, 300, 0], C.wood),
    box([230, 150, 0], [300, 170, 16], C.dark),
    box([230, 150, 16], [268, 138, 138], C.glass, { clear: 0.8 }),
    box([230, 150, 17], [258, 128, 8], C.path),
    box([230, 150, 20], [260, 130, 130], C.water, { id: 'water', clear: 0.5, smooth: true }),
    ...[[130, 180], [150, 130], [320, 176]].flatMap(([x, y]) => [cone([x!, y!, 24], 16, 60, C.leaf), cone([x! + 9, y! - 8, 24], 12, 40, C.moss)]),
    ball([290, 130, 16], 40, C.steel),
    ...fishPieces('fish1', C.orange),
    ...fishPieces('fish2', C.blue),
    ...fishPieces('fish3', C.yellow),
    ...[0, 1, 2, 3, 4].map((i) => ball([212, 140, 130], 5, C.brick, { id: `crumb${i}` })),
    box([230, 224, 150], [200, 8, 80], C.dark),
    box([170, 180, 218], [90, 90, 8], C.dark),
    box([170, 150, 212], [80, 24, 6], C.white, { lit: 'lamp' }),
    group('drum', [256, 170, 190]),
    tube([0, 20, 0], 40, 44, C.brick, { on: 'drum', tilt: -90, off: [0, 0, -2] }),
    box([0, -4, 16], [10, 30, 6], C.dark, { on: 'drum' }),
    box([56, 250, 0], [60, 40, 36], C.cool),
    tube([410, 220, 0], 70, 38, C.cool, { clear: 0.4 }),
  ],
  roofed: true,
  make: Aquarium,
};

// A shelf with three plants, a lamp for them and a small pump. They grow in days that go by.
class Shelf extends Wet {
  private readonly pots = [new Soil(160, 34), new Soil(160, 46), new Soil(160, 58)];
  private readonly can = new Tank({ area: 80 * 80, tall: 90, level: 80 });
  /** Centimetres of the plants, and hours of light that they had today. */
  private readonly high = [6, 7, 6.5];
  private bright = 0;
  private yesterday = 0;
  private today = 0;
  protected override readonly routine = [] as const;
  protected override readonly acts = { dry: () => this.pots.forEach((p) => p.set(10)), fill: () => void (this.can.level = 80) };
  protected override readonly pushers = {
    soil1: { moisture: (v: number) => this.pots[0]!.set(v) },
    soil2: { moisture: (v: number) => this.pots[1]!.set(v) },
    soil3: { moisture: (v: number) => this.pots[2]!.set(v) },
    light: { lux: (v: number) => this.sky.lighten((v - this.lamps) / 0.03) },
    can: { water: (v: number) => void (this.can.level = v) },
  };

  /** A lamp for plants hangs close above them. */
  private get lux(): number {
    return this.sky.lux * 0.03 + this.lamps;
  }

  private get lamps(): number {
    return this.lit('lamp', 45) * (this.crew.get('lamp')?.skill === 'relay' ? 2 : 4);
  }

  protected step(h: number): void {
    const { sky, pots } = this;
    const hours = h * sky.pace;
    if (sky.days > this.today) [this.today, this.yesterday, this.bright] = [sky.days, this.bright, 0];
    const light = this.lux;
    if (light > 1000) this.bright += hours;
    // One hose goes to all pots, a valve would be needed to water only one.
    const water = -this.can.pour((-this.flow('pump') / 3) * h);
    pots.forEach((p, i) => {
      p.step(h, water / 3, dries(22, light) * hours * (1 + 0.15 * i));
      // They grow about a centimetre a day when there is light and the soil is neither dry nor soaked.
      const well = clamp((p.moisture - 15) / 15) * clamp((95 - p.moisture) / 10) * clamp(light / 2000);
      this.high[i]! += (well * hours) / 14;
      this.high[i] = Math.min(24, this.high[i]!);
    });
    if (pots.some((p) => p.ran > 20)) this.say('Saksının tabağına su taştı.', 'Water ran into the saucer of a pot.');
    if (pots.some((p) => p.moisture < 8)) this.say('Bir bitki susuz kaldı.', 'One of the plants has no water.');
  }

  around(id: string): Around {
    const n = Number(id.at(-1));
    if (id.startsWith('soil')) return { moisture: this.pots[n - 1]!.felt };
    if (id === 'can') return { water: clamp(this.can.level, 0, 40), centimetres: (110 - this.can.level) / 10, closed: this.can.level < 15 };
    return { ...this.outside, celsius: 22, humidity: 48, lux: this.lux, loudness: this.loud() };
  }

  facts(): Fact[] {
    return [...this.pots.map((p, i) => share(`${i + 1}. saksıdaki su`, `Water in pot ${i + 1}`, p.moisture / 100)), fact('En uzun bitki', 'Tallest plant', Math.max(...this.high), 'cm', 1), fact('Bugün ışık aldıkları süre', 'Light today', this.bright, 'h', 1), fact('Dün', 'Yesterday', this.yesterday, 'h', 1), fact('Tabaklara taşan', 'In the saucers', this.pots.reduce((s, p) => s + p.ran, 0), 'ml')];
  }

  moves(): Record<string, Move> {
    return {
      canWater: level(this.can, [440, 150, 92]),
      ...Object.fromEntries(
        this.pots.flatMap((p, i) => {
          const sad = clamp((16 - p.moisture) / 16);
          const s = this.high[i]! / 6;
          return [[`plant${i}`, { roll: 60 * sad * (i % 2 ? 1 : -1), grow: [0.7 + 0.3 * s, 0.7 + 0.3 * s, s] as const }], [`earth${i}`, { color: p.moisture > 60 ? '#4f3622' : p.moisture > 30 ? '#664631' : '#9a7a5a' }]] as const;
        }),
      ),
    };
  }
}

const POTS = [110, 210, 310] as const;
export const SHELF: Site = {
  id: 'shelf',
  title: { tr: 'Bitki rafı', en: 'Plant shelf' },
  tip: { tr: 'Üç saksıya su ve ışık ver. Günü hızlandır: bitkiler iyi bakılırsa günde yaklaşık bir santimetre uzar.', en: 'Give water and light to three pots. Let the days go by quickly: well kept plants grow about a centimetre a day.' },
  size: [520, 260, 340],
  jobs: [
    job('pump', 'Su pompası', 'Water pump', ['pump', 'relay', 'coil'], [440, 150, 190], 'up'),
    ...([1, 2, 3] as const).map((n) => job(`soil${n}`, `${n}. saksıdaki suyu ölçen`, `Measures the water in pot ${n}`, ['moisture'], [POTS[n - 1]! + 20, 126, 148], 'front')),
    job('lamp', 'Bitki lambası', 'Lamp for the plants', ['light', 'relay'], [210, 150, 306], 'down', { wide: 220 }),
    job('light', 'Işığı ölçen', 'Measures the light', ['lux'], [366, 190, 200], 'front'),
    job('can', 'Bidondaki suyu ölçen', 'Measures the water in the can', ['water', 'centimetres', 'reed'], [440, 104, 120], 'front'),
    job('warmth', 'Sıcaklığı ve nemi ölçen', 'Measures temperature and humidity', ['humidity', 'celsius'], [60, 190, 210], 'front'),
    job('screen', 'Ekran', 'Display', ['screen'], [210, 96, 60], 'front', { wide: 90 }),
    job('red', 'Su bitti ışığı', 'Light for an empty can', ['light'], [300, 96, 60], 'front', { tone: 'red' }),
    job('green', 'Yeşil ışık', 'Green light', ['light'], [320, 96, 60], 'front', { tone: 'green' }),
    job('button', 'Düğme', 'Button', ['button', 'touch', 'knob'], [110, 96, 60], 'front'),
    job('sound', 'Ses', 'Sound', ['sound'], [80, 96, 60], 'front'),
  ],
  settings: [HOUR(8)],
  acts: [act('dry', 'Toprakları kurut', 'Dry the soil'), act('fill', 'Bidonu doldur', 'Fill the can')],
  figures: [],
  pieces: [
    ground([520, 260, 0], C.wood),
    box([260, 226, 0], [520, 6, 340], C.wall),
    box([260, 150, 80], [480, 120, 10], C.wood),
    box([210, 150, 314], [300, 90, 8], C.dark),
    ...[20, 500].map((x) => box([x, 150, 0], [10, 120, 320], C.wood)),
    box([210, 104, 26], [280, 6, 52], C.dark),
    ...POTS.flatMap((x, i) => [tube([x, 150, 90], 78, 5, C.cool), { shape: 'tube' as const, at: [x, 150, 94] as const, size: [64, 64, 44] as const, color: C.brick }, tube([x, 150, 136], 58, 3, C.earth, { id: `earth${i}`, flat: true }), ...plant(`plant${i}`, x, 150, 138, 1.1, [C.leaf, C.moss, '#7fb35a'][i]!)]),
    box([250, 196, 170], [320, 5, 5], C.dark),
    ...POTS.map((x) => box([x, 176, 168], [5, 44, 5], C.dark)),
    ...vessel(440, 150, 90, 80, 90, 'canWater'),
    box([210, 150, 310], [270, 60, 4], C.white, { lit: 'lamp' }),
  ],
  roofed: true,
  make: Shelf,
};

// A windmill and a sun panel. A magnet on the shaft tells the turns; a servo turns the panel to the sun.
const WIND: Setting = { id: 'wind', name: { tr: 'Rüzgâr', en: 'Wind' }, unit: 'm/s', min: 0, max: 20, step: 0.5, start: 4 };
/** Metres from the shaft to the end of a blade. */
const BLADE = 0.085;
/** Turns a minute at which a small mill comes to harm. */
const TOO_FAST = 900;

class Mill extends Model {
  /** Radians a second, and degrees of the blades. */
  private speed = 0;
  private turned = 0;
  private turns = 0;
  private panel = 90;
  private harvest = 0;
  private best = 0;
  private gust = 0;
  protected override readonly routine = [[8, 'gust']] as const;
  protected override readonly acts = { gust: () => void (this.gust = 4) };
  protected override readonly pushers: Record<string, Partial<Record<SenseName, (v: number) => void>>> = { light: { lux: (v) => this.sky.lighten(v) } };

  private get wind(): number {
    return this.setting('wind') + 9 * clamp(this.gust) * (this.gust > 0 ? 1 : 0);
  }

  /** Degrees of the sun from the left side of the sky to the right. */
  private get sun(): number {
    return clamp(((this.sky.hour - 6) / 12) * 180, 0, 180);
  }

  /** Share of the light of the sun that falls on something that is turned this way. */
  private falls(way: number): number {
    const straight = this.sky.night ? 0 : Math.max(0, Math.cos(radians(way - this.sun)));
    const direct = this.sky.weather === 'clear' ? 0.8 : 0.1;
    return direct * straight + (1 - direct);
  }

  private get braked(): boolean {
    const p = this.power('brake');
    return p.degrees === undefined ? p.share > 0.5 : p.degrees > 45;
  }

  protected step(h: number): void {
    this.gust = Math.max(0, this.gust - h);
    // A heavy mill with many blades: their ends are nearly as quick as the wind, and it takes its time.
    const wants = this.braked ? 0 : Math.max(0, this.wind - 1.2) * (0.8 / BLADE);
    this.speed += (wants - this.speed) * (1 - Math.exp(-h / (this.braked ? 0.4 : 1.6)));
    const step = (this.speed * h) / (2 * Math.PI);
    this.turns += step;
    this.turned = (this.turned + 360 * step) % 360;
    if (this.power('panel').degrees !== undefined) this.panel = clamp(this.power('panel').degrees!, 0, 180);
    else if (this.power('panel').perMinute) this.panel = clamp(this.panel + 6 * this.power('panel').perMinute! * h, 0, 180);
    const watts = (this.sky.watts / 1000) * 1.2;
    this.harvest += (watts * this.falls(this.panel) * h) / 3600;
    this.best += (watts * this.falls(this.sun) * h) / 3600;
    if (this.perMinute > TOO_FAST) this.say('Fırtına: değirmen fazla hızlı dönüyor.', 'A storm: the mill turns too fast.');
  }

  private get perMinute(): number {
    return (this.speed * 60) / (2 * Math.PI);
  }

  around(id: string): Around {
    const { lux } = this.sky;
    switch (id) {
      case 'turns':
        return { closed: this.turned < 60 };
      case 'sun':
        return { ...this.outside, lux: lux * this.falls(this.panel) };
      case 'west':
      case 'east':
        // Two light sensors with a small wall between them: each sees more of its own side. The sun comes up in the east, on the left.
        return { lux: lux * this.falls(clamp(this.panel + (id === 'west' ? 35 : -35), -40, 220)) };
      default:
        return { ...this.outside, loudness: clamp(4 * this.wind, 5, 90) };
    }
  }

  facts(): Fact[] {
    return [fact('Değirmenin hızı', 'Speed of the mill', this.perMinute, 'rpm'), fact('Kaç tur döndü', 'Turns so far', this.turns), fact('Panelin gücü', 'Power of the panel', (this.sky.watts / 1000) * 1.2 * this.falls(this.panel), 'W', 2), share('Güneşten alınan pay', 'Share of the sun that it gets', this.best ? this.harvest / this.best : 1), state('Fren', 'Brake', this.braked ? 'sıkı' : 'açık', this.braked ? 'holds' : 'open')];
  }

  moves(): Record<string, Move> {
    return { rotor: { roll: this.turned }, panel: { roll: this.panel - 90 }, pad: { at: [150, this.braked ? 128 : 136, 214] }, tree: { roll: clamp(this.wind, 0, 20) * 0.5 * (1 + 0.4 * Math.sin(this.time * 3)) } };
  }
}

export const WINDMILL: Site = {
  id: 'wind',
  title: { tr: 'Rüzgâr ve güneş', en: 'Wind and sun' },
  tip: { tr: 'Değirmenin turlarını mıknatısla say, fırtınada frenle. Paneli güneşe çevir. Değirmen burada devreye akım vermez, yalnızca döner.', en: 'Count the turns of the mill with a magnet and brake it in a storm. Turn the panel to the sun. The mill only turns here, it gives no current to the circuit.' },
  size: [520, 300, 340],
  jobs: [
    job('turns', 'Turları sayan (mıknatıslı)', 'Counts the turns (magnet)', ['reed'], [150, 128, 190], 'front'),
    job('brake', 'Değirmenin freni', 'Brake of the mill', ['coil', 'servo', 'relay'], [150, 160, 262], 'up'),
    job('panel', 'Paneli çeviren', 'Turns the panel', ['servo', 'motor'], [370, 130, 92], 'front'),
    job('sun', 'Güneş paneli', 'Sun panel', ['solar'], [0, 0, 8], 'up', { on: 'panel', wide: 130 }),
    job('east', 'Panelin solundaki ışık sensörü', 'Light sensor on the left of the panel', ['lux'], [-74, 0, 10], 'up', { on: 'panel' }),
    job('west', 'Panelin sağındaki ışık sensörü', 'Light sensor on the right of the panel', ['lux'], [74, 0, 10], 'up', { on: 'panel' }),
    job('light', 'Günün ışığını ölçen', 'Measures the light of the day', ['lux'], [270, 60, 20], 'up'),
    job('red', 'Fırtına ışığı', 'Storm light', ['light'], [230, 50, 62], 'front', { tone: 'red' }),
    job('green', 'Yeşil ışık', 'Green light', ['light'], [250, 50, 62], 'front', { tone: 'green' }),
    job('lamp', 'Lamba', 'Lamp', ['light', 'relay'], [470, 60, 62], 'up'),
    job('screen', 'Ekran', 'Display', ['screen'], [290, 50, 50], 'front', { wide: 70 }),
    job('button', 'Düğme', 'Button', ['button', 'touch', 'knob'], [340, 50, 50], 'front'),
    job('sound', 'Ses', 'Sound', ['sound'], [210, 50, 40], 'front'),
  ],
  settings: [WIND, HOUR(10)],
  acts: [act('gust', 'Rüzgâr essin', 'A gust of wind')],
  figures: [],
  pieces: [
    ground([520, 300, 0], C.grass),
    { shape: 'cone', at: [150, 190, 0], size: [110, 110, 300], color: C.wall },
    tube([150, 190, 0], 70, 214, C.wall),
    cone([150, 190, 214], 92, 60, C.roof),
    { shape: 'tube', at: [150, 150, 214], size: [12, 12, 60], color: C.dark, tilt: 90, off: [0, 0, -20] },
    group('rotor', [150, 118, 214]),
    ...[0, 60, 120, 180, 240, 300].map((a) => box([0, 0, 0], [20, 3, 84], a === 0 ? C.red : C.wood, { on: 'rotor', roll: a, off: [0, 0, 4] })),
    ball([0, -2, -9], 18, C.dark, { on: 'rotor' }),
    box([150, 136, 196], [30, 6, 12], C.red, { id: 'pad' }),
    tube([370, 150, 0], 14, 104, C.steel),
    group('panel', [370, 150, 108]),
    box([0, 0, 0], [170, 110, 6], C.dark, { on: 'panel' }),
    box([0, 0, 6], [150, 100, 1], '#23406e', { on: 'panel', smooth: true }),
    box([0, 0, 6], [2, 112, 24], C.steel, { on: 'panel', off: [0, 0, 0], clear: 0.2 }),
    box([280, 58, 0], [180, 8, 76], C.dark),
    tube([470, 60, 0], 8, 60, C.steel),
    group('tree', [470, 210, 0]),
    tube([0, 0, 0], 12, 44, C.earth, { on: 'tree' }),
    ball([0, 0, 34], 66, C.leaf, { on: 'tree' }),
    ball([14, -8, 62], 44, C.moss, { on: 'tree' }),
  ],
  make: Mill,
};
export const GARDENS: readonly Site[] = [GREENHOUSE, TANK, AQUARIUM, SHELF, WINDMILL];
