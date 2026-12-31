import { titleOf, type Category, type Item, type Lang, type Text } from '@coff/catalog';

/** What a sentence of the catalogue talks about: a pin or a thing on the item itself, a kind of part, or one model. */
export type Spot = { pin: string; of: Owner } | { symbol: string; of: Owner } | { kind: Kind } | { models: string[] };
export type Piece = string | { words: string; to: Spot };

/** An item that a sentence belongs to or may speak about. */
export interface Owner {
  item: Item;
  uid: string;
  /** Only its pins count: the board on the desk, for the text of a part. */
  aside?: boolean;
}

/** What this needs to know about an item of the catalogue. */
export interface Known {
  id: string;
  kind: 'board' | 'part';
  name: string;
  title?: Text;
  category: Category;
  chip?: string;
  aliases?: string[];
}

interface Sort {
  name: Text;
  /** How a sentence names it. A Turkish word may go on with an ending. */
  tr: RegExp;
  en: RegExp;
  /** What belongs to it, by its category and its English name. */
  of: readonly Category[];
  is: RegExp;
  not?: RegExp;
}

const t = (tr: string, en: string): Text => ({ tr, en });
/** The end of a Turkish word: `direnci`, `dirençlerle`, `LED'in`. */
const END = "(?:['’]?\\p{Ll}{0,9})(?![\\p{L}\\p{N}])";
const tr = (stem: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}-])(?:${stem})${END}`, 'giu');
const en = (word: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}-])(?:${word})(?:e?s)?(?![\\p{L}\\p{N}])`, 'giu');

/** Special ones stand before the general ones, because the first that fits wins. */
export const KINDS = {
  schottky: { name: t('Schottky diyotlar', 'Schottky diodes'), tr: tr('Schottky diyo[td]'), en: en('Schottky diode'), of: ['semiconductor'], is: /schottky/i },
  zener: { name: t('Zener diyotlar', 'Zener diodes'), tr: tr('Zener diyo[td]'), en: en('Zener diode'), of: ['semiconductor'], is: /zener/i },
  bridge: { name: t('Köprü diyotlar', 'Bridge rectifiers'), tr: tr('köprü diyo[td]|köprü doğrultucu'), en: en('bridge rectifier|diode bridge'), of: ['semiconductor'], is: /bridge/i },
  diode: { name: t('Diyotlar', 'Diodes'), tr: tr('(?:koruma |doğrultucu |hızlı )?diyo[td]'), en: en('(?:flyback |protection |rectifier |fast )?diode'), of: ['semiconductor'], is: /diode|rectifier/i, not: /photo|laser|light/i },
  npn: { name: t('NPN transistörler', 'NPN transistors'), tr: tr('NPN(?: güç)? transistör'), en: en('NPN(?: power)? transistor'), of: ['semiconductor'], is: /NPN|^(?:Darlington|Audio|High voltage) transistor/i, not: /PNP/ },
  pnp: { name: t('PNP transistörler', 'PNP transistors'), tr: tr('PNP(?: güç)? transistör'), en: en('PNP(?: power)? transistor'), of: ['semiconductor'], is: /PNP/i },
  optocoupler: { name: t('Optokuplörler', 'Optocouplers'), tr: tr('optokuplör'), en: en('optocoupler'), of: ['semiconductor', 'chip', 'module'], is: /optocoupler|opto/i },
  shifter: { name: t('Seviye çeviriciler', 'Level shifters'), tr: tr('(?:gerilim |lojik )?seviye(?:si)? (?:çevirici|dönüştürücü)'), en: en('(?:voltage |logic )?level (?:shifter|converter)'), of: ['module', 'chip'], is: /level (?:shift|convert)|(?:shift|convert)\w* .*level|TXS|TXB|74LVC|74HCT/i },
  mosfetDriver: { name: t('MOSFET sürücüler', 'MOSFET drivers'), tr: tr('MOSFET sürücü'), en: en('MOSFET driver'), of: ['driver'], is: /MOSFET driver/i },
  mosfet: { name: t('MOSFET’ler', 'MOSFETs'), tr: tr('(?:[NP] kanal(?:lı)? )?MOSFET'), en: en('(?:[NP]-channel )?MOSFET'), of: ['semiconductor', 'driver'], is: /MOSFET/i, not: /MOSFET driver/i },
  transistor: { name: t('Transistörler', 'Transistors'), tr: tr('transistör'), en: en('transistor'), of: ['semiconductor'], is: /transistor|MOSFET/i },
  potentiometer: { name: t('Potansiyometreler', 'Potentiometers'), tr: tr('potansiyometre|trimpot'), en: en('potentiometer|trimmer|trimpot'), of: ['passive'], is: /potentiometer|trimmer/i },
  resistor: { name: t('Dirençler', 'Resistors'), tr: tr('(?<!(?:^|[^\\p{L}])iç )(?:pull-up |pull-down |ön )?diren[çc]'), en: en('(?<!internal )(?:pull-up |pull-down |series )?resistor'), of: ['passive'], is: /resistor/i, not: /potentiometer|photo|light/i },
  capacitor: { name: t('Kondansatörler', 'Capacitors'), tr: tr('(?:elektrolitik |seramik )?kondansatör'), en: en('(?:electrolytic |ceramic )?capacitor'), of: ['passive'], is: /capacitor/i },
  relay: { name: t('Röleler', 'Relays'), tr: tr('röle(?: modül)?'), en: en('relay(?: module| board)?'), of: ['module', 'switch', 'driver', 'chip', 'passive'], is: /relay/i },
  stepperDriver: { name: t('Adım motoru sürücüleri', 'Stepper drivers'), tr: tr('adım motoru sürücü'), en: en('stepper(?: motor)? driver'), of: ['driver'], is: /stepper/i },
  motorDriver: { name: t('Motor sürücüler', 'Motor drivers'), tr: tr('motor sürücü'), en: en('motor driver'), of: ['driver'], is: /motor|driver for (?:one|two)/i, not: /stepper|servo/i },
  stepper: { name: t('Adım motorları', 'Stepper motors'), tr: tr('adım motor'), en: en('stepper(?: motor)?'), of: ['motor'], is: /stepper/i },
  servo: { name: t('Servo motorlar', 'Servos'), tr: tr('servo(?: motor)?'), en: en('servo(?: motor)?'), of: ['motor'], is: /servo/i },
  regulator: { name: t('Regülatörler ve gerilim düşürücüler', 'Regulators and step-down converters'), tr: tr('regülatör|gerilim düşürücü'), en: en('(?:voltage )?regulator|step-down(?: converter| module)?'), of: ['power'], is: /regulator|step-down/i },
  charger: { name: t('Pil şarj modülleri', 'Battery chargers'), tr: tr('(?:pil )?şarj (?:modül|devre)'), en: en('(?:battery )?charger(?: module)?'), of: ['power', 'chip', 'module'], is: /charger/i },
  battery: { name: t('Piller ve pil yuvaları', 'Batteries and holders'), tr: tr('pil yuva|pil kutu|9 V pil|18650 pil|AA pil'), en: en('battery holder|battery box|battery pack|9 V battery|18650(?: cell| battery)?|AA batter(?:y|ies)'), of: ['power'], is: /battery (?:with clip|holder)/i },
  supply: { name: t('Güç kaynakları ve adaptörler', 'Power supplies and adapters'), tr: tr('(?:ayarlı )?güç kaynağı|güç kaynakları|adaptör'), en: en('(?:bench |external )?power supply|power supplies|(?:mains |power |wall )?adapter'), of: ['power'], is: /power supply|adapter/i },
  breadboard: { name: t('Breadboard’lar', 'Breadboards'), tr: tr('breadboard'), en: en('breadboard'), of: ['breadboard'], is: /./ },
  button: { name: t('Düğmeler', 'Push buttons'), tr: tr('(?:düğme|buton)(?:si|yi|ye|yle|ler|u|a|lar)?'), en: en('(?:push )?button'), of: ['switch'], is: /button/i },
  buzzer: { name: t('Buzzer’lar', 'Buzzers'), tr: tr('buzzer'), en: en('buzzer'), of: ['sound'], is: /buzzer/i },
  speaker: { name: t('Hoparlörler', 'Speakers'), tr: tr('hoparlör'), en: en('(?:loud)?speaker'), of: ['sound'], is: /speaker/i, not: /amplifier/i },
} as const satisfies Record<string, Sort>;
export type Kind = keyof typeof KINDS;

export const belongs = (e: Known, kind: Kind): boolean => {
  const sort: Sort = KINDS[kind];
  const name = titleOf(e).en;
  return e.kind === 'part' && sort.of.includes(e.category) && sort.is.test(name) && !sort.not?.test(name);
};

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
/** A model has letters and numbers: L298N, 1N4007, HC-SR04. */
const MODEL = /(?<![\p{L}\p{N}.])(?=[\p{Lu}\p{N}-]*\p{N})(?=[\p{Lu}\p{N}-]*\p{Lu})[\p{Lu}\p{N}]+(?:-[\p{Lu}\p{N}]+)*(?:-\p{N}\.\p{N})?(?![\p{L}\p{N}])/gu;
/** These look like a model but are a bus, a size or a voltage. */
const NO_MODEL = /^(?:I2[CS]|3V3|\d+V\d*|\d+[AVWKM]|USB\d?|TO-?\d+|DIP-?\d+|SOT-?\d+|SOIC-?\d+|QFN-?\d+|[AD]\d+|GPIO-?\d+|GP\d+|IO\d+|P[A-K]\d+|UART\d|SPI\d|0X[\dA-F]+|\d+[XK]\d*)$/;
const flat = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Pins with such a name cannot be told from a number or an ordinary word. */
const loose = (name: string): boolean => /^[\d+\-–~.]+$/.test(name) || /^(?:in|out|on|up|no|com|set|a|an|i|s|t|v|w|m|b)$/i.test(name) && name === name.toLowerCase();

/** `skip`: a thing on the item that the sentence is about already. */
export type Finder = (text: Text, lang: Lang, owners?: readonly Owner[], skip?: string) => Piece[];

/** Reads sentences with the catalogue at hand. */
export function finderFor(entries: readonly Known[]): Finder {
  const models = new Map<string, string[]>();
  const read = (texts: readonly string[]) => new Set(texts.flatMap((n) => n.match(MODEL) ?? []).filter((n) => !NO_MODEL.test(n) && n.length > 3).map(flat));
  for (const e of entries) for (const n of read([e.name, titleOf(e).en])) models.set(n, [...(models.get(n) ?? []), e.id]);
  // Other names say what a part can stand in for. They count where no part has that name itself.
  const named = new Set(models.keys());
  for (const e of entries) for (const n of read(e.aliases ?? [])) if (!named.has(n)) models.set(n, [...(models.get(n) ?? []), e.id]);
  const filled = (Object.keys(KINDS) as Kind[]).filter((k) => entries.some((e) => belongs(e, k)));
  const pinsOf = new WeakMap<Item, { find: RegExp; ids: Map<string, string> } | null>();
  const known = new Map(entries.map((e) => [e.id, e]));

  const pins = (item: Item) => {
    let found = pinsOf.get(item);
    if (found === undefined) {
      const ids = new Map<string, string>();
      for (const p of item.pins) if (!loose(p.id)) ids.set(p.id, p.id);
      for (const p of item.pins) for (const f of p.functions ?? []) if (/^[\w.]+$/.test(f) && !loose(f) && !ids.has(f)) ids.set(f, p.id);
      // "GND" on a board whose pins are GND1 and GND2.
      for (const p of item.pins) {
        const plain = /^([A-Z\d]*[A-Z])[-_.]?\d$/.exec(p.id)?.[1] ?? '';
        if ((p.kind === 'ground' || p.kind === 'rail' || p.kind === 'supply') && plain.length > 2 && !ids.has(plain)) ids.set(plain, p.id);
      }
      const names = [...ids.keys()].sort((a, b) => b.length - a.length);
      found = names.length ? { find: new RegExp(`(?<![\\p{L}\\p{N}_.])(?<!\\p{N} )(?:${names.map(escape).join('|')})(?![\\p{L}\\p{N}_])`, 'gu'), ids } : null;
      pinsOf.set(item, found);
    }
    return found;
  };

  return (text, lang, owners = [], skip) => {
    const words = text[lang];
    const other = text[lang === 'tr' ? 'en' : 'tr'];
    const hits: { at: number; end: number; to: Spot }[] = [];
    const add = (at: number, length: number, to: Spot): boolean => {
      const end = at + length;
      if (hits.some((h) => at < h.end && h.at < end)) return false;
      hits.push({ at, end, to });
      return true;
    };
    // Only what both languages name is meant: "direnç" is a resistor and also its resistance.
    const both = (own: RegExp, foreign: RegExp, to: Spot): void => {
      if (other.search(foreign) < 0) return;
      for (const m of words.matchAll(own)) if (add(m.index, m[0].length, to)) return;
    };
    const selves = owners.filter((o) => !o.aside).map((o) => o.item.id);
    for (const of of owners) {
      const own = pins(of.item);
      if (!own) continue;
      const there = new Set([...other.matchAll(own.find)].map((m) => m[0]));
      const done = new Set<string>();
      for (const m of words.matchAll(own.find)) {
        // "A resistor" in English is no pin.
        if (!there.has(m[0]) || done.has(m[0]) || (/^[AI]$/.test(m[0]) && /^ \p{Ll}/u.test(words.slice(m.index + 1)))) continue;
        if (add(m.index, m[0].length, { pin: own.ids.get(m[0])!, of })) done.add(m[0]);
      }
    }
    for (const [of, s] of owners.flatMap((o) => (o.aside ? [] : o.item.drawing.map((s) => [o, s] as const)))) {
      if (!s.id || s.id === skip || !s.title || !s.info || s.title.tr.length < 4) continue;
      both(...(lang === 'tr' ? ([tr(escape(s.title.tr)), en(escape(s.title.en))] as const) : ([en(escape(s.title.en)), tr(escape(s.title.tr))] as const)), { symbol: s.id, of });
    }
    for (const m of words.matchAll(MODEL)) {
      if (NO_MODEL.test(m[0]) || m[0].length < 4 || !flat(other).includes(flat(m[0]))) continue;
      const ids = (models.get(flat(m[0])) ?? []).filter((id) => !selves.includes(id));
      if (ids.length && !models.get(flat(m[0]))!.some((id) => selves.includes(id))) add(m.index, m[0].length, { models: ids });
    }
    const about = selves.flatMap((id) => known.get(id) ?? []);
    for (const kind of filled) {
      if (about.some((e) => belongs(e, kind))) continue;
      const sort: Sort = KINDS[kind];
      both(...(lang === 'tr' ? ([sort.tr, sort.en] as const) : ([sort.en, sort.tr] as const)), { kind });
    }
    if (!hits.length) return [words];
    hits.sort((a, b) => a.at - b.at);
    const out: Piece[] = [];
    let at = 0;
    for (const h of hits) {
      if (h.at > at) out.push(words.slice(at, h.at));
      out.push({ words: words.slice(h.at, h.end), to: h.to });
      at = h.end;
    }
    if (at < words.length) out.push(words.slice(at));
    return out;
  };
}

/** Parts of the catalogue that a spot leads to. */
export const partsFor = <E extends Known>(entries: readonly E[], spot: Spot): E[] => ('kind' in spot ? entries.filter((e) => belongs(e, spot.kind)) : 'models' in spot ? entries.filter((e) => spot.models.includes(e.id)) : []);
