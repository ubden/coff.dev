import type { Point, Text } from '@coff/catalog';
import type { Drive, Motion, Things, Wall } from '@coff/project';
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
  /** What lies or grows everywhere on the floor until a robot takes it away. */
  cover?: 'dust' | 'grass';
  /** A lamp like the sun goes over it from one side to the other. */
  sun?: true;
  /** What the person set: a load, batteries that get empty, noise. */
  motion?: Motion;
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

/** A round line, or a part of it, in degrees. */
const round = (x: number, y: number, radius: number, from = 0, to = 360, steps = 48): Point[] =>
  Array.from({ length: steps + (to - from < 360 ? 1 : 0) }, (_, i) => {
    const a = ((from + ((to - from) * i) / steps) * Math.PI) / 180;
    return [Math.round((x + Math.cos(a) * radius) * 10) / 10, Math.round((y + Math.sin(a) * radius) * 10) / 10];
  });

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
    id: 'chase',
    title: { tr: 'Önden giden levha', en: 'Someone ahead' },
    tip: { tr: 'Beni izle robotu için: levha uzaklaşır ve yaklaşır, robot aradaki uzaklığı korur. Levhayı tutup kendin de gezdirebilirsin.', en: 'For a robot that follows: the board goes away and comes closer, and the robot keeps the distance. You can also take the board and move it yourself.' },
    start: [260, 750, 0],
    size: [2400, 1500],
    targets: [{ at: [700, 750], to: [2000, 750], seconds: 24, size: 220, tall: 160, look: 'blue' }],
  },
  {
    ...base,
    id: 'park',
    title: { tr: 'Park yeri', en: 'Parking space' },
    tip: { tr: 'Duvar boyunca giden robot kutular arasındaki boşluğu ölçer ve içine girer.', en: 'A robot that drives along the wall measures the gap between the boxes and goes into it.' },
    start: [220, 520, 0],
    size: [2400, 1100],
    walls: [box(420, 150, 380, 200, 'red'), box(860, 150, 300, 200, 'blue'), box(1640, 150, 320, 200, 'green'), box(2080, 150, 340, 200, 'red')],
  },
  {
    ...base,
    id: 'track',
    title: { tr: 'Duvarlı pist', en: 'Track with walls' },
    tip: { tr: 'Yarış arabaları için kapalı bir tur: mesafe sensörleri duvarların ortasını bulur.', en: 'A closed lap for racing cars: distance sensors find the middle between the walls.' },
    size: [2600, 1700],
    start: [900, 260, 0],
    walls: [box(1300, 850, 1400, 60, 'wall', 0, 100), box(1300, 660, 1080, 330, 'wall', 0, 100), box(1300, 1040, 1080, 330, 'wall', 0, 100), box(80, 80, 420, 60, 'wood', -45), box(2520, 80, 420, 60, 'wood', 45), box(80, 1620, 420, 60, 'wood', 45), box(2520, 1620, 420, 60, 'wood', -45)],
  },
  {
    ...base,
    id: 'slopes',
    title: { tr: 'Tepeli arazi', en: 'Hilly ground' },
    tip: { tr: 'Eğim sensörü olan robotlar için: dört tepe ve bir çukur.', en: 'For robots that feel a slope: four hills and a hollow.' },
    size: [2400, 1700],
    start: [260, 260, 45],
    hills: [{ at: [800, 700], radius: 420, tall: 110 }, { at: [1650, 500], radius: 380, tall: 70 }, { at: [1500, 1250], radius: 430, tall: 95 }, { at: [560, 1330], radius: 300, tall: 45 }, { at: [2080, 960], radius: 260, tall: -40 }],
  },
  {
    ...base,
    id: 'stops',
    title: { tr: 'Renkli duraklar', en: 'Stops in color' },
    tip: { tr: 'Çizgiyi izleyen ve renk sensörüyle durağını tanıyan taşıyıcı robotlar için.', en: 'For robots that carry things: they follow the line and know their stop by its color.' },
    start: [1000, 252, 0],
    stripes: [
      { width: 20, closed: true, points: smooth([[600, 250], [1000, 250], [1400, 250], [1720, 420], [1790, 750], [1720, 1080], [1400, 1250], [1000, 1250], [600, 1250], [280, 1080], [210, 750], [280, 420]], true) },
      { width: 90, points: [[1755, 750], [1825, 750]], look: 'red' },
      { width: 90, points: [[1000, 1215], [1000, 1285]], look: 'green' },
      { width: 90, points: [[175, 750], [245, 750]], look: 'blue' },
    ],
  },
  {
    ...base,
    id: 'cross',
    title: { tr: 'Kavşaklı yollar', en: 'Roads with crossings' },
    tip: { tr: 'Çizgiyi izlerken kavşakları sayan robotlar için: her kavşakta bütün sensörler siyah görür.', en: 'For robots that follow a line and count the crossings: there all sensors see black at once.' },
    size: [2200, 1600],
    start: [240, 300, 0],
    stripes: [...[300, 800, 1300].map((y) => ({ width: 20, points: [[200, y], [2000, y]] as Point[] })), ...[600, 1100, 1600].map((x) => ({ width: 20, points: [[x, 150], [x, 1450]] as Point[] }))],
  },
  {
    ...base,
    id: 'ring',
    title: { tr: 'Sumo halkası', en: 'Sumo ring' },
    tip: { tr: 'Sumo robotu için: beş kutuyu halkadan dışarı it, ama siyah çizgiyi geçme.', en: 'For a sumo robot: push five boxes out of the ring, but do not cross the black line yourself.' },
    size: [1700, 1700],
    start: [850, 850, 0],
    stripes: [{ width: 30, closed: true, points: round(850, 850, 540, 0, 360, 72) }],
    goals: [{ at: [850, 850], size: 1080, out: true }],
    cubes: [{ at: [1180, 850], size: 70, look: 'red' }, { at: [980, 1190], size: 70, look: 'blue' }, { at: [560, 1090], size: 70, look: 'green' }, { at: [520, 700], size: 70, look: 'wood' }, { at: [930, 500], size: 70, look: 'red' }],
  },
  {
    ...base,
    id: 'edge',
    title: { tr: 'Masanın üstü', en: 'On a table' },
    tip: { tr: 'Kenarı aşağı bakan çizgi sensörleriyle bulan robotlar için. Kenarı görmeyen robot düşer.', en: 'For robots that find the edge with line sensors that look down. One that does not see it falls off.' },
    size: [1400, 900],
    start: [500, 450, 20],
    open: true,
  },
  {
    ...base,
    id: 'dusty',
    title: { tr: 'Tozlu oda', en: 'Dusty room' },
    tip: { tr: 'Süpürge robotlar için: geçtiği yer temizlenir, panelde yüzde kaçının bittiği yazar.', en: 'For robots that sweep: where they pass the floor gets clean, and the panel shows how much is done.' },
    size: [1600, 1200],
    start: [200, 200, 0],
    cover: 'dust',
    walls: [box(1000, 420, 220, 160, 'wood'), box(480, 860, 160, 160, 'blue', 20)],
  },
  {
    ...base,
    id: 'garden',
    title: { tr: 'Bahçe', en: 'Garden' },
    tip: { tr: 'Çim biçen robotlar için: siyah çizgi bahçenin sınırıdır.', en: 'For robots that mow: the black line is the border of the garden.' },
    size: [2000, 1500],
    start: [500, 450, 30],
    cover: 'grass',
    stripes: [{ width: 30, closed: true, points: [[150, 150], [1850, 150], [1850, 1350], [150, 1350]] }],
    walls: [box(1200, 850, 180, 180, 'wood', 15)],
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
    id: 'sort',
    title: { tr: 'Renkli küpler masası', en: 'Table with colored cubes' },
    tip: { tr: 'Renk sensörü olan robot kolu için: küpü sensörün üstüne götür, rengine göre karesine koy.', en: 'For a robot arm with a color sensor: hold a cube over the sensor and put it on the square of its color.' },
    size: [800, 640],
    start: [330, 320, 0],
    open: true,
    only: ['arm'],
    cubes: [{ at: [490, 320], size: 30, look: 'blue' }, { at: [479, 379], size: 30, look: 'red' }, { at: [448, 430], size: 30, look: 'green' }],
    goals: [{ at: [330, 480], size: 56, look: 'red' }, { at: [330, 160], size: 56, look: 'green' }, { at: [400, 515], size: 56, look: 'blue' }],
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
    id: 'around',
    title: { tr: 'Radar masası', en: 'Radar table' },
    tip: { tr: 'Mesafe sensörünü çeviren radar için: üç karton levha farklı yön ve uzaklıkta durur.', en: 'For a radar that turns a distance sensor: three boards stand in different directions and distances.' },
    size: [1080, 980],
    start: [290, 490, 0],
    open: true,
    only: ['turret'],
    targets: [
      { at: [430, 820], size: 110, tall: 130, look: 'green' },
      { at: [880, 520], size: 130, tall: 130, look: 'red' },
      { at: [560, 200], size: 100, tall: 130, look: 'blue' },
    ],
  },
  {
    ...base,
    id: 'sun',
    title: { tr: 'Güneşli masa', en: 'Table in the sun' },
    tip: { tr: 'Güneşi izleyen panel için: güneş 40 saniyede bir yandan öbür yana geçer.', en: 'For a panel that follows the sun: the sun goes from one side to the other in 40 seconds.' },
    size: [980, 900],
    start: [420, 450, 0],
    open: true,
    only: ['turret'],
    lux: 150,
    sun: true,
  },
  {
    ...base,
    id: 'paper',
    title: { tr: 'Çizim masası', en: 'Drawing table' },
    tip: { tr: 'Çizim makinesi için: kalem 200 x 150 mm kâğıdın sol alt köşesinden başlar.', en: 'For a drawing machine: the pen begins in the lower left corner of a paper of 200 x 150 mm.' },
    size: [640, 460],
    start: [420, 230, 0],
    open: true,
    only: ['plotter'],
  },
  {
    ...base,
    id: 'sky',
    title: { tr: 'Uçuş alanı', en: 'Flying ground' },
    tip: { tr: 'Dron için boş bir salon. Kalkış yeri H harfiyle işaretli, çizgilerin arası 10 cm.', en: 'An empty hall for a drone. The letter H marks the place to start from, and the lines are 10 cm apart.' },
    size: [2400, 1800],
    start: [1200, 900, 0],
    only: ['drone'],
    stripes: [{ width: 14, closed: true, points: round(1200, 900, 170) }, ...([[[1140, 840], [1140, 960]], [[1260, 840], [1260, 960]], [[1140, 900], [1260, 900]]] as Point[][]).map((points) => ({ width: 22, points }))],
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
export const thingsOf = ({ walls, stripes, lamps, cubes, goals, hills, targets, free, areas, ramps, finds }: Place): Things => ({ walls, stripes, lamps, ...(cubes && { cubes }), ...(goals && { goals }), ...(hills && { hills }), ...(targets && { targets }), ...(free && { free }), ...(areas && { areas }), ...(ramps && { ramps }), ...(finds && { finds }) });

/** The place as the person left it. */
export const placeFor = (drive: Drive | undefined): Place => {
  const place = placeOf(drive?.place);
  return { ...place, ...drive?.things, ...(drive?.start && { start: drive.start }), ...(drive?.motion && { motion: drive.motion }) };
};
