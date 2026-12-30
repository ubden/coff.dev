import type { Item, Text } from './types.ts';

interface SenseKind {
  title: Text;
  unit: string;
  min: number;
  max: number;
  /** What it is before anybody changes it. */
  start: number;
  step: number;
  /** Goes over several powers of ten, so the slider does too. */
  wide?: true;
  /** Only there or not there. */
  flips?: true;
  /** Labels of buttons, three in a row. The value is the number of the button that is held down, from 1, or 0. */
  buttons?: readonly string[];
}

/** What a person can change around a sensor while the power is on. */
export const SENSES = {
  celsius: { title: { tr: 'Sıcaklık', en: 'Temperature' }, unit: '°C', min: -40, max: 85, start: 22, step: 0.5 },
  humidity: { title: { tr: 'Havadaki nem', en: 'Humidity' }, unit: '%', min: 0, max: 100, start: 45, step: 1 },
  hectopascal: { title: { tr: 'Hava basıncı', en: 'Air pressure' }, unit: 'hPa', min: 300, max: 1100, start: 1013, step: 1 },
  lux: { title: { tr: 'Işık', en: 'Light' }, unit: 'lx', min: 1, max: 50_000, start: 300, step: 1, wide: true },
  centimetres: { title: { tr: 'Uzaklık', en: 'Distance' }, unit: 'cm', min: 2, max: 400, start: 30, step: 1 },
  moisture: { title: { tr: 'Topraktaki nem', en: 'Water in the soil' }, unit: '%', min: 0, max: 100, start: 40, step: 1 },
  water: { title: { tr: 'Su yüksekliği', en: 'Water level' }, unit: 'mm', min: 0, max: 40, start: 0, step: 1 },
  gas: { title: { tr: 'Havadaki gaz', en: 'Gas in the air' }, unit: 'ppm', min: 10, max: 10_000, start: 100, step: 1, wide: true },
  flame: { title: { tr: 'Alevin yakınlığı', en: 'How near the flame is' }, unit: '%', min: 0, max: 100, start: 0, step: 1 },
  loudness: { title: { tr: 'Ses', en: 'Sound' }, unit: '%', min: 0, max: 100, start: 5, step: 1 },
  white: { title: { tr: 'Altındaki yüzey: siyahtan beyaza', en: 'Surface below: from black to white' }, unit: '%', min: 0, max: 100, start: 90, step: 1 },
  motion: { title: { tr: 'Biri hareket ediyor', en: 'Somebody moves' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  touch: { title: { tr: 'Parmak değiyor', en: 'A finger touches it' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
  magnet: { title: { tr: 'Mıknatısın açısı', en: 'Angle of the magnet' }, unit: '°', min: 0, max: 359, start: 0, step: 1 },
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
  /** The small remote control that comes with most kits. */
  remote: { title: { tr: 'Kumandada basılan düğme', en: 'Button pressed on the remote' }, unit: '', min: 0, max: 21, start: 0, step: 1, buttons: ['CH−', 'CH', 'CH+', '|<<', '>>|', '>||', '−', '+', 'EQ', '0', '100+', '200+', '1', '2', '3', '4', '5', '6', '7', '8', '9'] },
  card: { title: { tr: 'Kart okuyucunun üstünde', en: 'A card lies on the reader' }, unit: '', min: 0, max: 1, start: 0, step: 1, flips: true },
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
