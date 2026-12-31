import { senseOf, type Item, type Lang } from '@coff/catalog';
import { isKnob, isTwoWay, type Hands } from '@coff/project';

const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const share = (v: unknown): boolean => number(v) && v >= 0 && v <= 1;
const list = (v: unknown, fits: (x: unknown) => boolean, length?: number): boolean => Array.isArray(v) && v.every(fits) && (length === undefined || v.length === length);

/** What each word of `Hands` may hold. */
const LONG: Record<string, (v: unknown) => boolean> = {
  closed: (v) => list(v, (x) => Number.isInteger(x)),
  turned: share,
  finger: (v) => list(v, share, 2),
  pressed: (v) => list(v, (x) => typeof x === 'string'),
};

/**
 * What hands do to a part, in few words: `true` presses a button or flips a switch, a number from 0 to 1 turns a knob,
 * `{ "celsius": 30 }` changes what is around a sensor. The long way of `Hands` is fine too. A text says what is wrong.
 */
export function handsOf(value: unknown, item: Item, lang: Lang): Hands | string {
  const t = (tr: string, en: string) => (lang === 'tr' ? tr : en);
  const senses = new Map((item.senses ?? []).map((s) => [s.id as string, senseOf(s)]));
  const only = senses.size ? t(`; yalnız şunları: ${[...senses.keys()].join(', ')}`, `, only ${[...senses.keys()].join(', ')}`) : '';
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
  const hands: Record<string, unknown> = {};
  const sense: Record<string, number> = {};
  for (const [key, v] of [...Object.entries(rest), ...Object.entries((around ?? {}) as Record<string, unknown>)]) {
    const kind = senses.get(key);
    if (kind) {
      if (!number(v) || v < kind.min || v > kind.max) return t(`"${key}" ${kind.min} ile ${kind.max} arasında olmalı`, `"${key}" goes from ${kind.min} to ${kind.max}`);
      sense[key] = v;
    } else if (!Object.hasOwn(LONG, key)) return t(`${item.name} "${key}" bilmiyor${only}`, `${item.name} does not know "${key}"${only}`);
    else if (!LONG[key]!(v)) return t(`"${key}" böyle olamaz`, `"${key}" cannot be this`);
    else hands[key] = v;
  }
  return { ...hands, ...(Object.keys(sense).length && { sense }) } as Hands;
}
