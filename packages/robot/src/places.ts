import type { Point, Text } from '@coff/catalog';
import type { Drive, Things, Wall } from '@coff/project';
import type { Body } from './fit.ts';
import { smooth } from './shapes.ts';

/** A place where a robot can drive. */
export interface Place extends Things {
  id: string;
  title: Text;
  /** What it is good for. */
  tip: Text;
  size: Point;
  /** x, y and degrees to the left. */
  start: readonly [x: number, y: number, turned: number];
  /** Light everywhere in the room, in lux. */
  lux: number;
  /** Without a fence around it. */
  open?: true;
  /** Made for these alone. */
  only?: readonly Body[];
}

export const THICK = 20;
const box = (x: number, y: number, w: number, d: number, look: Wall['look'], turned = 0, tall = 120): Wall => ({ at: [x, y], size: [w, d], turned, tall, look });

/** Walls around the floor. They cannot be moved. */
export const fenceOf = ({ size: [w, h] }: Place): Wall[] => [
  box(w / 2, -THICK / 2, w + 2 * THICK, THICK, 'wall'),
  box(w / 2, h + THICK / 2, w + 2 * THICK, THICK, 'wall'),
  box(-THICK / 2, h / 2, THICK, h, 'wall'),
  box(w + THICK / 2, h / 2, THICK, h, 'wall'),
];

/** Inner walls from one crossing of the corridors to another. */
const maze = (cell: number, lines: readonly (readonly [x1: number, y1: number, x2: number, y2: number])[]): Wall[] =>
  lines.map(([x1, y1, x2, y2]) => box(((x1 + x2) / 2) * cell, ((y1 + y2) / 2) * cell, (x2 - x1) * cell + 12, (y2 - y1) * cell + 12, 'wall', 0, 100));

const ROOM: Point = [2000, 1500];
const base = { walls: [], stripes: [], lamps: [], lux: 300, size: ROOM } as const;

export const PLACES: readonly Place[] = [
  {
    ...base,
    id: 'room',
    title: { tr: 'Boş oda', en: 'Empty room' },
    tip: { tr: 'İlk sürüş için: düz git, dön, dur.', en: 'For the first drive: go straight, turn, stop.' },
    start: [400, 750, 0],
  },
  {
    ...base,
    id: 'line',
    title: { tr: 'Çizgi pisti', en: 'Line track' },
    tip: { tr: 'Siyah çizgiyi izleyen robotlar için. Çizgi 20 mm geniş.', en: 'For robots that follow the black line. It is 20 mm wide.' },
    start: [1000, 252, 0],
    stripes: [{ width: 20, closed: true, points: smooth([[1000, 250], [1400, 260], [1720, 480], [1640, 820], [1700, 1130], [1400, 1290], [1080, 1120], [830, 860], [600, 1080], [340, 1130], [240, 800], [330, 460], [600, 280]], true) }],
  },
  {
    ...base,
    id: 'boxes',
    title: { tr: 'Kutulu oda', en: 'Room with boxes' },
    tip: { tr: 'Uzaklık sensörüyle çarpmadan dolaşmak için.', en: 'For driving around with a distance sensor and hitting nothing.' },
    start: [250, 300, 0],
    walls: [box(850, 420, 180, 180, 'red', 20), box(1500, 350, 140, 260, 'blue'), box(1150, 900, 300, 120, 'green', -30), box(480, 1000, 160, 160, 'wood', 45), box(1700, 1100, 160, 160, 'red', 10), box(850, 1330, 120, 120, 'blue')],
  },
  {
    ...base,
    id: 'maze',
    title: { tr: 'Labirent', en: 'Maze' },
    tip: { tr: 'Duvarı izleyerek öbür köşedeki siyah daireye varmak için. Yollar 40 cm geniş.', en: 'For reaching the black circle in the far corner along the wall. The paths are 40 cm wide.' },
    stripes: [{ width: 160, points: [[1798, 1400], [1802, 1400]] }],
    size: [2000, 1600],
    start: [200, 200, 90],
    walls: maze(400, [[1, 0, 1, 3], [2, 1, 2, 4], [3, 0, 3, 2], [3, 3, 4, 3], [4, 1, 4, 3], [2, 1, 2, 1]].filter(([a, b, c, d]) => a !== c || b !== d) as [number, number, number, number][]),
  },
  {
    ...base,
    id: 'lamp',
    title: { tr: 'Karanlıkta lamba', en: 'Lamp in the dark' },
    tip: { tr: 'Işığa giden robotlar için: iki ışık sensörü yeter.', en: 'For robots that go to the light: two light sensors are enough.' },
    start: [300, 300, 90],
    lux: 2,
    lamps: [{ at: [1550, 1050], candela: 40 }],
    walls: [box(1000, 1250, 240, 120, 'wood', 25)],
  },
  {
    ...base,
    id: 'fire',
    title: { tr: 'Mum', en: 'Candle' },
    tip: { tr: 'Alev sensörüyle mumu bulmak için.', en: 'For finding the candle with a flame sensor.' },
    start: [300, 300, 0],
    lux: 100,
    lamps: [{ at: [1600, 1100], candela: 1, flame: true }],
    walls: [box(900, 700, 200, 200, 'red', 30)],
  },
  {
    ...base,
    id: 'corridor',
    title: { tr: 'Engebeli koridor', en: 'Bumpy corridor' },
    tip: { tr: 'Duvarlar arasında kalan robotlar için: yolda bir tepe ve bir çukur var.', en: 'For robots that stay between walls: there is a hill and a hollow on the way.' },
    size: [800, 2400],
    start: [300, 260, 90],
    hills: [{ at: [400, 1000], radius: 330, tall: 45 }, { at: [400, 1700], radius: 300, tall: -28 }],
  },
  {
    ...base,
    id: 'table',
    title: { tr: 'Masa', en: 'Table' },
    tip: { tr: 'Robot kolu için: kırmızı küpü yeşil kareye taşı.', en: 'For a robot arm: carry the red cube to the green square.' },
    size: [800, 560],
    start: [330, 280, 0],
    open: true,
    cubes: [{ at: [490, 280], size: 30, look: 'red' }],
    goals: [{ at: [330, 440], size: 60 }],
  },
  {
    ...base,
    id: 'belt',
    title: { tr: 'Konveyör hattı', en: 'Conveyor line' },
    tip: { tr: 'Bir motorlu bant için: küpler sırayla banda gelir, sensör bakar, servo kolu onları kutulara ayırır.', en: 'For a belt with one motor: cubes come onto it one after the other, a sensor looks at them and the arm of a servo sorts them into boxes.' },
    size: [1200, 560],
    start: [690, 290, 0],
    open: true,
    only: ['belt'],
    cubes: (['red', 'green', 'blue', 'blue', 'red', 'green', 'red', 'blue'] as const).map((look, i) => ({ at: [360 - 32 * i, 290] as Point, size: 30, look })),
  },
  {
    ...base,
    id: 'aim',
    title: { tr: 'Gezen hedef', en: 'Moving target' },
    tip: { tr: 'Başını çeviren taretler için: hedef sağa sola gider, taret onu izler. Hedefi tutup başka yere de koyabilirsin.', en: 'For turrets that turn their head: the target goes to and fro and the turret follows it. You can also take the target and put it somewhere else.' },
    size: [980, 900],
    start: [290, 450, 0],
    open: true,
    only: ['turret'],
    targets: [{ at: [660, 210], to: [660, 690], seconds: 12, size: 110, tall: 150, look: 'red' }],
  },
  {
    ...base,
    id: 'range',
    title: { tr: 'Sünger top alanı', en: 'Foam ball range' },
    tip: { tr: 'Sünger top atan taretler için: üç hedefi bul ve devir. Hepsi devrilince yeniden kalkarlar.', en: 'For turrets that throw foam balls: find three targets and knock them over. When all are down they stand up again.' },
    size: [1080, 980],
    start: [290, 490, 0],
    open: true,
    only: ['turret'],
    targets: [
      { at: [490, 860], size: 90, tall: 130, look: 'green' },
      { at: [740, 490], size: 90, tall: 130, look: 'red' },
      { at: [500, 120], size: 90, tall: 130, look: 'blue' },
    ],
  },
  {
    ...base,
    id: 'walk',
    title: { tr: 'Yürüyüş parkuru', en: 'Walking course' },
    tip: { tr: 'Bacaklı robotlar için düz bir yer. Çizgilerin arası 10 cm.', en: 'A flat place for robots with legs. The lines are 10 cm apart.' },
    size: [1400, 800],
    start: [260, 400, 0],
  },
  {
    ...base,
    id: 'balance',
    title: { tr: 'Denge alanı', en: 'Balancing ground' },
    tip: { tr: 'İki tekerlek üstünde duran robot için düz bir yer. Dürt, kendini toplayabiliyor mu bak.', en: 'A flat place for a robot that stands on two wheels. Give it a push and see whether it can catch itself.' },
    size: [1200, 700],
    start: [600, 350, 0],
  },
  {
    ...base,
    id: 'hand',
    title: { tr: 'Masa', en: 'Table' },
    tip: { tr: 'Beş parmaklı robot el için: sayı gösterir, taş kâğıt makas oynar.', en: 'For a robot hand with five fingers: it shows numbers and plays rock, paper, scissors.' },
    size: [560, 400],
    start: [200, 200, -90],
    open: true,
    only: ['hand'],
  },
];

export const placeOf = (id: string | undefined): Place => PLACES.find((p) => p.id === id) ?? PLACES[0]!;

/** The ready places for such a robot. */
export const placesFor = (body: Body): readonly Place[] => {
  const own = PLACES.filter((p) => p.only?.includes(body));
  return own.length ? own : PLACES.filter((p) => !p.only);
};

/** What stands on this floor, without what belongs to the room itself. */
export const thingsOf = ({ walls, stripes, lamps, cubes, goals, hills, targets }: Place): Things => ({ walls, stripes, lamps, ...(cubes && { cubes }), ...(goals && { goals }), ...(hills && { hills }), ...(targets && { targets }) });

/** The place as the person left it. */
export const placeFor = (drive: Drive | undefined): Place => {
  const place = placeOf(drive?.place);
  return { ...place, ...drive?.things, ...(drive?.start && { start: drive.start }) };
};
