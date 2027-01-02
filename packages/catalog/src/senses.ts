import type { Item, Text } from './types.ts';

export interface SenseKind {
  title: Text;
  unit: string;
  min: number;
  max: number;
  /** What it is before anybody changes it. */
  start: number;
  step: number;
  /** Goes over several powers of ten, so the slider does too. */
  wide?: true;
  /** Only there or not there. Together with `buttons`: one of them stays until it is pressed again or another one is. */
  flips?: true;
  /** Labels of buttons, three in a row. The value is the number of the button that is held down, from 1, or 0. */
  buttons?: readonly (string | Text)[];
  /** Several of its buttons can be held at once. */
  several?: true;
}

/** What a person can change around a sensor while the power is on. */
export const SENSES = {
  celsius: { title: { tr: 'Sıcaklık', en: 'Temperature' }, unit: '°C', min: -40, max: 85, start: 22, step: 0.5 },
  humidity: { title: { tr: 'Havadaki nem', en: 'Humidity' }, unit: '%', min: 0, max: 100, start: 45, step: 1 },
  /** What a sensor on wires touches with its end, or a rod in a stove. */
  tip: { title: { tr: 'Ucun sıcaklığı', en: 'Temperature of the tip' }, unit: '°C', min: -200, max: 1350, start: 25, step: 1 },
  /** For sensors that feel warmth from afar. */
  target: { title: { tr: 'Karşısındaki şeyin sıcaklığı', en: 'Temperature of what it looks at' }, unit: '°C', min: -70, max: 380, start: 36, step: 0.5 },
  hectopascal: { title: { tr: 'Hava basıncı', en: 'Air pressure' }, unit: 'hPa', min: 300, max: 1100, start: 1013, step: 1 },
  lux: { title: { tr: 'Işık', en: 'Light' }, unit: 'lx', min: 1, max: 50_000, start: 300, step: 1, wide: true },
  centimetres: { title: { tr: 'Uzaklık', en: 'Distance' }, unit: 'cm', min: 2, max: 400, start: 30, step: 1 },
  moisture: { title: { tr: 'Topraktaki nem', en: 'Water in the soil' }, unit: '%', min: 0, max: 100, start: 40, step: 1 },
  water: { title: { tr: 'Su yüksekliği', en: 'Water level' }, unit: 'mm', min: 0, max: 40, start: 0, step: 1 },
  gas: { title: { tr: 'Havadaki gaz', en: 'Gas in the air' }, unit: 'ppm', min: 10, max: 10_000, start: 100, step: 1, wide: true },
  co2: { title: { tr: 'Havadaki karbondioksit', en: 'Carbon dioxide in the air' }, unit: 'ppm', min: 400, max: 5000, start: 600, step: 10 },
  dust: { title: { tr: 'Havadaki ince toz (PM2,5)', en: 'Fine dust in the air (PM2.5)' }, unit: 'µg/m³', min: 0, max: 500, start: 12, step: 1 },
  flame: { title: { tr: 'Alevin yakınlığı', en: 'How near the flame is' }, unit: '%', min: 0, max: 100, start: 0, step: 1 },
  loudness: { title: { tr: 'Ses', en: 'Sound' }, unit: '%', min: 0, max: 100, start: 5, step: 1 },
  white: { title: { tr: 'Altındaki yüzey: siyahtan beyaza', en: 'Surface below: from black to white' }, unit: '%', min: 0, max: 100, start: 90, step: 1 },
  motion: { title: { tr: 'Biri hareket ediyor', en: 'Somebody moves' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  touch: { title: { tr: 'Parmak değiyor', en: 'A finger touches it' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  /** For parts that wait for light: a hand or a card keeps it away. */
  covered: { title: { tr: 'Önünde bir şey duruyor', en: 'Something stands in front of it' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  /** For receivers of infrared light. At 0 it is as far as the parts are apart on the desk. */
  away: { title: { tr: 'Gönderen LED ne kadar uzakta (0: masadaki gibi)', en: 'How far the sending LED is (0: as on the desk)' }, unit: 'm', min: 0, max: 60, start: 0, step: 0.5 },
  magnet: { title: { tr: 'Mıknatısın açısı', en: 'Angle of the magnet' }, unit: '°', min: 0, max: 359, start: 0, step: 1 },
  /** Strength of a magnet at the place where the sensor feels it, above zero for the south pole. */
  field: { title: { tr: 'Mıknatısın gücü', en: 'Strength of the magnet' }, unit: 'mT', min: -100, max: 100, start: 0, step: 0.5 },
  heading: { title: { tr: 'Baktığı yön: 0 kuzey, 90 doğu', en: 'Where it points: 0 north, 90 east' }, unit: '°', min: 0, max: 359, start: 0, step: 1 },
  /** A hand that moves in front of the sensor. The first four are in the order of most libraries. */
  gesture: {
    title: { tr: 'Elin hareketi', en: 'Movement of the hand' },
    unit: '',
    min: 0,
    max: 9,
    start: 0,
    step: 1,
    buttons: [{ tr: 'Yukarı', en: 'Up' }, { tr: 'Aşağı', en: 'Down' }, { tr: 'Sola', en: 'Left' }, { tr: 'Sağa', en: 'Right' }, { tr: 'Yaklaş', en: 'Nearer' }, { tr: 'Uzaklaş', en: 'Away' }, { tr: 'Saat yönü', en: 'Clockwise' }, { tr: 'Ters yön', en: 'Other way' }, { tr: 'Salla', en: 'Wave' }],
  },
  /** Pads for fingers, or fruit on wires. */
  pads: { title: { tr: 'Dokunulan uç', en: 'Pad that is touched' }, unit: '', min: 0, max: 12, start: 0, step: 1, buttons: ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11'], several: true },
  /** The same on modules that count from 1. */
  fields: { title: { tr: 'Dokunulan alan', en: 'Field that is touched' }, unit: '', min: 0, max: 16, start: 0, step: 1, buttons: Array.from({ length: 16 }, (_, i) => String(i + 1)), several: true },
  /** Buttons on a module with eight digits. */
  keys: { title: { tr: 'Basılan düğme', en: 'Button that is pressed' }, unit: '', min: 0, max: 8, start: 0, step: 1, buttons: ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8'], several: true },
  /** What stands before a camera. 0 is an empty room. The order is the one of `VIEWS` in packages/sketch/src/view.ts. */
  view: {
    title: { tr: 'Kameranın gördüğü', en: 'What the camera sees' },
    unit: '',
    min: 0,
    max: 6,
    start: 0,
    step: 1,
    flips: true,
    buttons: [{ tr: 'Biri geldi', en: 'Somebody' }, { tr: 'Kedi', en: 'Cat' }, { tr: 'Kırmızı top', en: 'Red ball' }, { tr: 'Yeşil top', en: 'Green ball' }, { tr: 'Çizgi', en: 'Line' }, { tr: 'Karanlık', en: 'Dark' }],
  },
  bend: { title: { tr: 'Bükülme', en: 'Bend' }, unit: '°', min: 0, max: 90, start: 0, step: 1 },
  uv: { title: { tr: 'Morötesi ışık (UV indeksi)', en: 'Ultraviolet light (UV index)' }, unit: '', min: 0, max: 11, start: 0, step: 0.1 },
  shaking: { title: { tr: 'Sallanıyor', en: 'It is shaken' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  falling: { title: { tr: 'Düşüyor', en: 'It is falling' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  roll: { title: { tr: 'Sağa sola eğim', en: 'Tilt to the side' }, unit: '°', min: -180, max: 180, start: 0, step: 1 },
  pitch: { title: { tr: 'Öne arkaya eğim', en: 'Tilt to the front' }, unit: '°', min: -90, max: 90, start: 0, step: 1 },
  spin: { title: { tr: 'Dönme hızı', en: 'Speed of turning' }, unit: '°/s', min: -250, max: 250, start: 0, step: 1 },
  grams: { title: { tr: 'Üstündeki ağırlık', en: 'Weight on it' }, unit: 'g', min: 0, max: 5000, start: 0, step: 1 },
  pulse: { title: { tr: 'Nabız', en: 'Heartbeat' }, unit: '/min', min: 40, max: 180, start: 72, step: 1 },
  oxygen: { title: { tr: 'Kandaki oksijen', en: 'Oxygen in the blood' }, unit: '%', min: 70, max: 100, start: 98, step: 1 },
  red: { title: { tr: 'Kırmızı', en: 'Red' }, unit: '%', min: 0, max: 100, start: 60, step: 1 },
  green: { title: { tr: 'Yeşil', en: 'Green' }, unit: '%', min: 0, max: 100, start: 60, step: 1 },
  blue: { title: { tr: 'Mavi', en: 'Blue' }, unit: '%', min: 0, max: 100, start: 60, step: 1 },
  across: { title: { tr: 'Kol: sola ya da sağa', en: 'Stick: left or right' }, unit: '%', min: -100, max: 100, start: 0, step: 1 },
  along: { title: { tr: 'Kol: ileri ya da geri', en: 'Stick: up or down' }, unit: '%', min: -100, max: 100, start: 0, step: 1 },
  notches: { title: { tr: 'Düğmenin dönüşü', en: 'Turn of the knob' }, unit: '', min: -60, max: 60, start: 0, step: 1 },
  /** Drivers of step motors: the top of the wave. The usual start is the setting of the examples, for small motors. */
  amps: { title: { tr: 'Bobin akımı, karttan ayarlanır', en: 'Current of a coil, set on the board' }, unit: 'A', min: 0.1, max: 2, start: 0.4, step: 0.05 },
  /** For motors: how much holds the shaft back, of what stops it at the voltage of its maker. */
  load: { title: { tr: 'Mile binen yük, 100 mili durdurur', en: 'Load on the shaft, 100 stops it' }, unit: '%', min: 0, max: 100, start: 0, step: 1 },
  /** The small remote control that comes with most kits. */
  remote: { title: { tr: 'Kumandada basılan düğme', en: 'Button pressed on the remote' }, unit: '', min: 0, max: 21, start: 0, step: 1, buttons: ['CH−', 'CH', 'CH+', '|<<', '>>|', '>||', '−', '+', 'EQ', '0', '100+', '200+', '1', '2', '3', '4', '5', '6', '7', '8', '9'] },
  /** For an access point: what the walls between it and the boards take away from its signal. A wall of brick takes 5 to 10. */
  walls: { title: { tr: 'Aradaki duvarlar', en: 'Walls in between' }, unit: 'dB', min: 0, max: 60, start: 0, step: 1 },
  unplugged: { title: { tr: 'Fişi çekili', en: 'It is unplugged' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  /** For readers of memory cards. 0: the card is in. */
  cardOut: { title: { tr: 'Hafıza kartını çıkar', en: 'Take the memory card out' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  /** Each has its own number, and keeps what is written on it. The last one has a number of seven bytes, the others one of four. */
  card: {
    title: { tr: 'Okuyucunun üstüne koy', en: 'Lay on the reader' },
    unit: '',
    min: 0,
    max: 4,
    start: 0,
    step: 1,
    flips: true,
    buttons: [{ tr: 'Beyaz kart', en: 'White card' }, { tr: 'Mavi anahtarlık', en: 'Blue key ring' }, { tr: 'Kırmızı anahtarlık', en: 'Red key ring' }, { tr: 'Uzun numaralı kart', en: 'Card with a long number' }],
  },
  sky: { title: { tr: 'Gökyüzünü görüyor', en: 'It sees the sky' }, unit: '', min: 0, max: 1, start: 1, step: 1, flips: true },
  // The place it starts at is Anıtkabir in Ankara.
  latitude: { title: { tr: 'Enlem', en: 'Latitude' }, unit: '°', min: -90, max: 90, start: 39.9251, step: 0.0001 },
  longitude: { title: { tr: 'Boylam', en: 'Longitude' }, unit: '°', min: -180, max: 180, start: 32.8369, step: 0.0001 },
  altitude: { title: { tr: 'Denizden yükseklik', en: 'Height above the sea' }, unit: 'm', min: -400, max: 9000, start: 900, step: 1 },
  speed: { title: { tr: 'Gidiş hızı', en: 'Speed of travel' }, unit: 'km/h', min: 0, max: 200, start: 0, step: 1 },
  course: { title: { tr: 'Gidiş yönü: 0 kuzey, 90 doğu', en: 'Direction: 0 north, 90 east' }, unit: '°', min: 0, max: 359, start: 0, step: 1 },
} as const satisfies Record<string, SenseKind>;

export type SenseName = keyof typeof SENSES;

/** One thing that an item measures. The range is the one of the maker, where it differs from the usual one. */
export interface Sense {
  id: SenseName;
  min?: number;
  max?: number;
  start?: number;
  /** Id of an entry in sources, for the range. */
  source?: string;
}

/** Everything about a sense of an item, with the usual values filled in. */
export const senseOf = (sense: Sense): SenseKind & { id: SenseName } => {
  const kind: SenseKind = SENSES[sense.id];
  const [min, max] = [sense.min ?? kind.min, sense.max ?? kind.max];
  return { ...kind, id: sense.id, min, max, start: sense.start ?? Math.max(min, Math.min(max, kind.start)) };
};

export function checkSenses(item: Item, bad: (what: string) => void): void {
  const seen = new Set<string>();
  for (const s of item.senses ?? []) {
    if (!Object.hasOwn(SENSES, s.id)) {
      bad(`unknown name "${s.id}"`);
      continue;
    }
    if (seen.has(s.id)) bad(`"${s.id}" is there twice`);
    seen.add(s.id);
    for (const key of Object.keys(s)) if (!['id', 'min', 'max', 'start', 'source'].includes(key)) bad(`unknown field "${key}"`);
    const { min, max, start } = senseOf(s);
    if (!(min < max) || start < min || start > max) bad(`"${s.id}" needs a smallest and a largest value with the start in between`);
    if ((s.min !== undefined || s.max !== undefined) && !item.sources.some((o) => o.id === s.source)) bad(`the range of "${s.id}" needs a source`);
  }
}
