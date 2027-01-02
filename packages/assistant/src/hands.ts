import { controlSense, senseOf, type Item, type Lang, type Text } from '@coff/catalog';
import { isKnob, isTwoWay, itemGrips, type Hands } from '@coff/project';
import { shareAt } from '@coff/robot';

const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const share = (v: unknown): boolean => number(v) && v >= 0 && v <= 1;
const list = (v: unknown, fits: (x: unknown) => boolean, length?: number): boolean => Array.isArray(v) && v.every(fits) && (length === undefined || v.length === length);

/** What each word of `Hands` may hold. */
const LONG: Record<string, (v: unknown) => boolean> = {
  closed: (v) => list(v, (x) => Number.isInteger(x)),
  turned: share,
  finger: (v) => list(v, share, 2),
  pressed: (v) => list(v, (x) => typeof x === 'string'),
  touched: (v) => list(v, (x) => typeof x === 'string'),
  fingers: (v) => list(v, (x) => Number.isInteger(x) && (x as number) > 0) && (v as number[]).length <= 16,
  warm: (v) => v === true,
};

/** The buttons on a board, or the pads that feel a finger, with the pins that name them. */
export const placesOn = (item: Item, word: 'pressed' | 'touched'): { pin: string; title: Text | undefined }[] =>
  item.kind !== 'board' ? [] : itemGrips(item).flatMap((g) => (g.pin !== undefined && (g.does === 'touch') === (word === 'touched') ? [{ pin: g.pin, title: item.drawing.find((s) => s.id === g.id)?.title }] : [])).reverse();

/** What is done to one board while the others go on. */
const ALONE = ['stopped', 'paused', 'unplugged'];

/**
 * What hands do to a part, in few words: `true` presses a button or flips a switch, a number from 0 to 1 turns a knob,
 * `{ "celsius": 30 }` changes what is around a sensor. The long way of `Hands` is fine too. A text says what is wrong.
 */
export function handsOf(value: unknown, item: Item, lang: Lang): Hands | string {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const senses = new Map([...(item.senses ?? []).map(senseOf), ...(item.own?.controls ?? []).map(controlSense)].map((s) => [s.id as string, s]));
  const steps = item.varies?.steps ?? [];
  const light = steps.filter((s) => s.lux).length > 1;
  const only = item.varies ? t(`; 0 (${steps[0]!.label.tr}) ile 1 (${steps.at(-1)!.label.tr}) arasında bir sayı${light ? ' ya da {"lux": …}' : ''} ister`, `, it takes a number from 0 (${steps[0]!.label.en}) to 1 (${steps.at(-1)!.label.en})${light ? ' or {"lux": …}' : ''}`) : senses.size ? t(`; yalnız şunları: ${[...senses.keys()].join(', ')}`, `, only ${[...senses.keys()].join(', ')}`) : '';
  if (value === false || value === null) return {};
  if (value === true) {
    if (item.contacts && !isKnob(item)) return { closed: [isTwoWay(item) ? 1 : 0] };
    const flips = [...senses.values()].find((s) => s.flips);
    return flips ? { sense: { [flips.id]: 1 } } : t(`${item.name} basılacak bir şey değil`, `there is nothing to press on ${item.name}`);
  }
  if (number(value)) {
    if (isKnob(item) || item.varies) return share(value) ? { turned: value } : t('0 ile 1 arasında bir sayı olmalı', 'this goes from 0 to 1');
    const [one] = senses.keys();
    return senses.size === 1 ? handsOf({ [one!]: value }, item, lang) : t(`${item.name} çevrilecek bir şey değil${only}`, `there is nothing to turn on ${item.name}${only}`);
  }
  if (typeof value !== 'object' || Array.isArray(value)) return t('true, false, bir sayı ya da bir nesne olmalı', 'this has to be true, false, a number or an object');

  const { sense: around, ...rest } = value as Record<string, unknown>;
  if (light && 'lux' in rest && Object.keys(rest).length === 1) return number(rest.lux) && rest.lux >= 0 ? { turned: shareAt(steps, rest.lux) } : t('"lux" 0 ya da daha büyük olmalı', '"lux" goes from 0 up');
  const hands: Record<string, unknown> = {};
  const sense: Record<string, number> = {};
  for (const [key, v] of [...Object.entries(rest), ...Object.entries((around ?? {}) as Record<string, unknown>)]) {
    const kind = senses.get(key);
    if (kind) {
      if (!number(v) || v < kind.min || v > kind.max) return t(`"${key}" ${kind.min} ile ${kind.max} arasında olmalı`, `"${key}" goes from ${kind.min} to ${kind.max}`);
      sense[key] = v;
    } else if (item.kind === 'board' && ALONE.includes(key)) {
      if (typeof v !== 'boolean') return t(`"${key}" true ya da false olmalı`, `"${key}" has to be true or false`);
      hands[key] = v;
    } else if (!Object.hasOwn(LONG, key)) return t(`${item.name} "${key}" bilmiyor${only}`, `${item.name} does not know "${key}"${only}`);
    else if (!LONG[key]!(v)) return t(`"${key}" böyle olamaz`, `"${key}" cannot be this`);
    else {
      const places = key === 'pressed' || key === 'touched' ? placesOn(item, key).map((p) => p.pin) : [];
      // The button for a new start has no pin of the program.
      const lost = places.length ? (v as string[]).find((pin) => !places.includes(pin) && !(key === 'pressed' && pin === 'RESET')) : undefined;
      if (lost !== undefined) return t(`"${key}" içinde "${lost}" olamaz; burada olanlar: ${places.join(', ')}`, `"${key}" cannot hold "${lost}"; here are: ${places.join(', ')}`);
      hands[key] = v;
    }
  }
  return { ...hands, ...(Object.keys(sense).length && { sense }) } as Hands;
}
