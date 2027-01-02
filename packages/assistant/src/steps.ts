import type { Lang } from '@coff/catalog';
import { isMoment, isUuid, type Called, type Check, type Hands, type Visit } from '@coff/project';
import { handsOf } from './hands.ts';

/** A step of a test: what hands do, how long it runs, and what can be seen then. */
export interface Step {
  name?: string | undefined;
  check: Check;
  /** Pictures on the displays, each compared with a PNG file. */
  looks: Record<string, string>;
}

const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const texts = (v: unknown): boolean => typeof v === 'string' || (Array.isArray(v) && v.every((x) => typeof x === 'string'));
const range = (v: unknown): boolean => Array.isArray(v) && v.length === 2 && v.every(number) && v[0]! <= v[1]!;

const VISIT = ['address', 'network', 'password', 'method', 'body'];
const isVisit = (v: unknown): boolean => typeof v === 'object' && v !== null && Object.entries(v).every(([key, x]) => VISIT.includes(key) && typeof x === 'string') && ((v as Visit).address === undefined ? !!(v as Visit).network : /^https?:\/\/\S+$/.test((v as Visit).address!));

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
/** What the phone can do with a device that has Bluetooth LE. */
const BLUETOOTH: Record<string, (v: unknown) => boolean> = {
  away: (v) => number(v) && v > 0,
  beacon: (v) => typeof v === 'boolean',
  leave: (v) => typeof v === 'boolean',
  connect: (v) => typeof v === 'string',
  hear: (v) => texts(v) && [v].flat().every((x) => isUuid(x as string)),
  write: (v) => isObject(v) && Object.entries(v).every(([uuid, x]) => isUuid(uuid) && (typeof x === 'string' || (number(x) && Number.isInteger(x)) || (Array.isArray(x) && x.every((b) => Number.isInteger(b) && b >= 0 && b < 256)))),
};
const isBluetooth = (v: unknown): boolean => isObject(v) && Object.entries(v).every(([key, x]) => Object.hasOwn(BLUETOOTH, key) && BLUETOOTH[key]!(x));
const isValues = (v: unknown): boolean => isObject(v) && Object.entries(v).every(([uuid, x]) => isUuid(uuid) && (typeof x === 'string' || range(x)));

type Names = 'none' | 'part' | 'pin' | 'light';
/** What each word of a step may hold, and whether it names parts or pins. */
const WORDS: Record<string, { fits: (v: unknown) => boolean; names: Names; as: [tr: string, en: string] }> = {
  name: { fits: (v) => typeof v === 'string', names: 'none', as: ['bir yazı', 'a text'] },
  run: { fits: (v) => number(v) && v >= 0, names: 'none', as: ['saniye olarak bir sayı', 'a number of seconds'] },
  until: { fits: (v) => Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string'), names: 'none', as: ['yazı listesi', 'a list of texts'] },
  clock: { fits: isMoment, names: 'none', as: ['"2027-03-14T09:30:00Z" gibi bir tarih ve saat', 'a date and time such as "2027-03-14T09:30:00Z"'] },
  send: { fits: (v) => typeof v === 'string', names: 'none', as: ['bir yazı', 'a text'] },
  said: { fits: texts, names: 'none', as: ['bir yazı ya da yazı listesi', 'a text or a list of texts'] },
  unsaid: { fits: texts, names: 'none', as: ['bir yazı ya da yazı listesi', 'a text or a list of texts'] },
  typed: { fits: texts, names: 'none', as: ['bir yazı ya da yazı listesi', 'a text or a list of texts'] },
  pointer: { fits: (v) => isObject(v) && Object.entries(v).every(([k, x]) => /^(x|y|left|right|middle|wheel)$/.test(k) && range(x)), names: 'none', as: ['{"x": [700, 760], "left": [1, 1]} gibi bir nesne: x, y, left, right, middle, wheel', 'an object such as {"x": [700, 760], "left": [1, 1]} with x, y, left, right, middle, wheel'] },
  lit: { fits: (v) => typeof v === 'boolean' || (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)), names: 'light', as: ['true, false ya da "#ff0000" gibi bir renk', 'true, false or a color such as "#ff0000"'] },
  volts: { fits: range, names: 'pin', as: ['[en az, en çok]', '[least, most]'] },
  milliamps: { fits: range, names: 'pin', as: ['[en az, en çok]', '[least, most]'] },
  hertz: { fits: range, names: 'pin', as: ['[en az, en çok]', '[least, most]'] },
  reads: { fits: texts, names: 'pin', as: ['bir yazı ya da yazı listesi', 'a text or a list of texts'] },
  climbs: { fits: range, names: 'pin', as: ['[en az, en çok]', '[least, most]'] },
  lasts: { fits: range, names: 'part', as: ['[en az, en çok]', '[least, most]'] },
  degrees: { fits: range, names: 'part', as: ['[en az, en çok]', '[least, most]'] },
  rpm: { fits: range, names: 'part', as: ['[en az, en çok]', '[least, most]'] },
  pulled: { fits: (v) => typeof v === 'boolean', names: 'part', as: ['true ya da false', 'true or false'] },
  sounds: { fits: (v) => v === false || range(v), names: 'part', as: ['false ya da [en az, en çok]', 'false or [least, most]'] },
  shows: { fits: texts, names: 'part', as: ['bir yazı ya da yazı listesi', 'a text or a list of texts'] },
  hides: { fits: texts, names: 'part', as: ['bir yazı ya da yazı listesi', 'a text or a list of texts'] },
  shown: { fits: texts, names: 'part', as: ['"12:34" gibi bir yazı ya da ["#..#", ".##."] gibi satırlar', 'a text such as "12:34", or rows such as ["#..#", ".##."]'] },
  drawn: { fits: range, names: 'part', as: ['[en az, en çok]', '[least, most]'] },
  noted: { fits: texts, names: 'none', as: ['bir yazı ya da yazı listesi', 'a text or a list of texts'] },
  visit: { fits: isVisit, names: 'none', as: ['{"address": "http://192.168.1.100/"} gibi bir nesne. Kartın kendi ağı için "network" ve "password", form için "method" ve "body" eklenir. "network" yazıp "address" yazmazsan telefon yalnız ağa girer', 'an object such as {"address": "http://192.168.1.100/"}. Add "network" and "password" for a network of the board, "method" and "body" for a form. With "network" and no "address" the phone only joins'] },
  page: { fits: texts, names: 'none', as: ['bir yazı ya da yazı listesi', 'a text or a list of texts'] },
  packets: { fits: texts, names: 'none', as: ['bir yazı ya da yazı listesi. Her biri "DNS" gibi bir paket türü ya da Ağ penceresinde yazan sözlerdir', 'a text or a list of texts. Each is a kind of packet such as "DNS", or words as the Network window shows them'] },
  bluetooth: { fits: isBluetooth, names: 'none', as: ['{"connect": "Lamba", "write": {"2a56": 1}} gibi bir nesne. "hear" değişiklikleri dinler, "leave" bağlantıyı keser, "away" telefonun kaç metre uzakta olduğunu söyler, "beacon" telefonu vericiye çevirir. Değerler UUID ile adlandırılır', 'an object such as {"connect": "Lamp", "write": {"2a56": 1}}. "hear" listens to changes, "leave" ends the connection, "away" says how many metres away the phone is, "beacon" lets the phone call out itself. Values go by their UUID'] },
  values: { fits: isValues, names: 'none', as: ['{"2a19": [80, 90]} gibi bir nesne: bir değerin UUID\'si ve [en az, en çok] ya da bir yazı', 'an object such as {"2a19": [80, 90]}: the UUID of a value with [least, most] or a text'] },
  looks: { fits: (v) => typeof v === 'string' && /\.png$/i.test(v), names: 'part', as: ['bir PNG dosyasının adı', 'the name of a PNG file'] },
};

/** Reads the steps a person wrote. Everything that is wrong with them comes back at once. */
export function readSteps(data: unknown, called: Called, lang: Lang): { steps: Step[]; wrong: string[] } {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const wrong: string[] = [];
  if (!Array.isArray(data)) return { steps: [], wrong: [t('adımlar bir liste olmalı', 'the steps have to be a list')] };
  const steps = data.map((raw: unknown, i): Step => {
    const bad = (what: string) => wrong.push(`${t('adım', 'step')} ${i + 1}: ${what}`);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
      bad(t('bir nesne olmalı', 'has to be an object'));
      return { check: { run: 0 }, looks: {} };
    }
    const nobody = (name: string) => bad(t(`devrede "${name}" yok. Olanlar: ${called.others(name)}`, `the circuit has no "${name}". There is: ${called.others(name)}`));
    const { name, looks = {}, hold, changed, ...words } = raw as Record<string, unknown>;
    for (const [word, value] of Object.entries({ ...words, looks, ...(name !== undefined && { name }) })) {
      const known = Object.hasOwn(WORDS, word) ? WORDS[word]! : undefined;
      if (!known) {
        bad(t(`"${word}" bilinmiyor. Bilinenler: hold, changed, ${Object.keys(WORDS).join(', ')}`, `"${word}" is not known. Known are: hold, changed, ${Object.keys(WORDS).join(', ')}`));
        continue;
      }
      // What follows the first sentence explains it.
      const cannot = (what: string) => bad(t(`"${what}" ${known.as[0].replace(/(?=\. )|$/, ' olmalı')}`, `"${what}" has to be ${known.as[1]}`));
      if (known.names === 'none') {
        if (!known.fits(value)) cannot(word);
      } else if (typeof value !== 'object' || value === null || Array.isArray(value)) bad(t(`"${word}" parça adlarıyla bir nesne olmalı`, `"${word}" has to be an object with the names of parts`));
      else
        for (const [where, v] of Object.entries(value)) {
          if (known.names === 'pin' ? !called.end(where) : known.names === 'part' ? called.part(where) === undefined : !called.split(where)) nobody(where);
          else if (!known.fits(v)) cannot(`${word}: ${where}`);
        }
    }
    const hands: Record<string, Hands> = {};
    if (hold !== undefined && (typeof hold !== 'object' || hold === null || Array.isArray(hold))) bad(t('"hold" parça adlarıyla bir nesne olmalı', '"hold" has to be an object with the names of parts'));
    else
      for (const [who, value] of Object.entries(hold ?? {})) {
        const uid = called.part(who);
        const item = uid === undefined ? undefined : called.itemOf(uid);
        const does = item && handsOf(value, item, lang);
        if (!item) nobody(who);
        else if (typeof does === 'string') bad(`${who}: ${does}`);
        else hands[uid!] = does!;
      }
    if (words.page !== undefined && (words.visit as Visit | undefined)?.address === undefined) bad(t('"page" için "visit" gerekir: telefon hangi adresi açacak', '"page" needs "visit": which address does the phone open'));
    if (changed !== undefined && !(Array.isArray(changed) && changed.every((x) => typeof x === 'string'))) bad(t('"changed" parça adlarından bir liste olmalı', '"changed" has to be a list of names of parts'));
    else for (const who of (changed ?? []) as string[]) if (called.part(who) === undefined) nobody(who);
    return {
      name: typeof name === 'string' ? name : undefined,
      check: { run: 0, ...words, ...(hold !== undefined && { hold: hands }), ...(changed !== undefined && { changed }) } as Check,
      looks: looks as Record<string, string>,
    };
  });
  return { steps, wrong };
}
