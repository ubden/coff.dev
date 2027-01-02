import { FEATURES, type FeatureName, type Item, type Text } from '@coff/catalog';
import { boardOf, runsLinux, runsSketches } from './board.ts';
import { speaksChip } from './chip/program.ts';
import { speaksPython } from './python/index.ts';

/** Parts that are drawn, wired and checked but do not do their work yet. The solver leaves the same ones out. */
export const isIdle = (item: Item): boolean =>
  item.kind === 'part' &&
  !item.works &&
  (item.pins.some((p) => ['io', 'input', 'output'].includes(p.kind)) ? !item.contacts && item.category !== 'sound' : ['motor', 'sensor'].includes(item.category) && item.pins.length > 2);

/** Chips aboard by what the list of a board calls them. */
const SEEN: Partial<Record<FeatureName, RegExp>> = { microphone: /mic/, speaker: /speaker|amp/, motion: /^(mpu|lsm|lis|bmi|bno|adxl|icm|qmi)/, 'sd-card': /^sd-card$/ };

/** What is on a board and does nothing in here yet, in the order of its list. */
export function missingOn(item: Item): FeatureName[] {
  if (item.kind !== 'board') return [];
  const aboard = item.aboard ?? [];
  const has = (what: FeatureName): boolean => {
    if (what === 'zigbee') return false;
    if (what === 'camera') return !!item.camera;
    if (what === 'display') return aboard.some((c) => c.screen !== undefined || c.lights !== undefined || c.works.as === 'board-matrix');
    // A Raspberry Pi starts from its card, and its programs reach the network through its cable.
    if (what === 'ethernet' || what === 'sd-card') if (runsLinux(item)) return true;
    return what === 'ethernet' ? false : !SEEN[what] || aboard.some((c) => SEEN[what]!.test(c.works.as));
  };
  return (item.features ?? []).map((f) => f.what as FeatureName).filter((what) => what in FEATURES && !has(what));
}

/** What a board or a part does in here while the power is on. */
export function doesHere(item: Item): Text {
  const missing = missingOn(item);
  if (!missing.length) return does(item);
  const { tr, en } = does(item);
  const names = (lang: 'tr' | 'en') => missing.map((what) => FEATURES[what][lang]).join(', ');
  return { tr: `${tr} Üstündekilerden burada henüz çalışmayan: ${names('tr')}.`, en: `${en} On it, this does not work here yet: ${names('en')}.` };
}

function does(item: Item): Text {
  if (item.kind === 'board') {
    if (runsLinux(item)) return { tr: 'Python 3 programı çalıştırır.', en: 'Runs programs in Python 3.' };
    const [sketch, python] = [runsSketches(item), speaksPython(item)];
    if (sketch && python) return { tr: 'Arduino C++ ve MicroPython programı çalıştırır.', en: 'Runs programs in Arduino C++ and MicroPython.' };
    if (sketch && speaksChip(boardOf(item))) return { tr: 'Arduino C++, assembly ve derlenmiş (.hex, .elf) programları çalıştırır.', en: 'Runs programs in Arduino C++ and assembly, and compiled ones (.hex, .elf).' };
    if (sketch) return { tr: 'Arduino C++ programı çalıştırır.', en: 'Runs programs in Arduino C++.' };
    if (python) return { tr: 'Python programı çalıştırır.', en: 'Runs programs in Python.' };
    return { tr: 'Henüz program çalıştırmaz. Pinleri, beslemesi ve bağlantıları denetlenir.', en: 'Runs no programs yet. Its pins, its power and its wiring are checked.' };
  }
  if (item.category === 'breadboard') return { tr: 'Delikleri içeride gerçekteki gibi bağlıdır.', en: 'Its holes are connected inside like on the real one.' };
  if (!isIdle(item)) return { tr: 'Elektrik verince işini yapar.', en: 'Does its work when you switch the power on.' };
  if (item.pins.some((p) => p.kind === 'supply')) return { tr: 'Henüz işini yapmaz. Çektiği akım hesaplanır, bağlantıları denetlenir.', en: 'Does not do its work yet. The current it takes is worked out and its wiring is checked.' };
  return { tr: 'Henüz işini yapmaz. Bağlantıları denetlenir.', en: 'Does not do its work yet. Its wiring is checked.' };
}
