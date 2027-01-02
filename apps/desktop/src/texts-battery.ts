import type { Lang } from '@coff/catalog';
import { t } from './texts.ts';

/** Words around how long a battery lasts. */
export const CELLS = {
  title: t('Pil ne kadar dayanır', 'How long the battery lasts'),
  lasts: t('Böyle giderse bu pil yaklaşık {} dayanır.', 'Like this, the battery lasts for about {}.'),
  lastsMore: t('Böyle giderse bu pil yaklaşık {} daha dayanır.', 'Like this, the battery lasts for about {} more.'),
  aged: t('Devren o kadar az akım çekiyor ki pil kullanılmadan eskir. Çoğu pil rafta da 5 ila 10 yıl dayanır.', 'Your circuit takes so little that the battery gets old before it gets empty. Most batteries last 5 to 10 years on a shelf too.'),
  nothing: t('Devren bu pilden şu an akım çekmiyor.', 'Your circuit takes nothing out of this battery now.'),
  empty: t('Bu pil bitti.', 'This battery is empty.'),
  now: t('{} çekiliyor.', 'It gives {}.'),
  mean: t('Son {1} içinde ortalama {0} çekildi.', 'It gave {0} on average in the last {1}.'),
  gives: t('{0}, pil {1} altına düşünce kapanır.', '{0} switches off when the battery falls below {1}.'),
  more: t('Kartın üstündeki ışıklar ve öteki çipler sayılmadı, çünkü üreticisi ne kadar çektiklerini yazmıyor. Gerçek pil bundan daha çabuk biter.', 'The lights and other chips on the board are not counted, because its maker does not tell what they take. A real battery is empty sooner than this.'),
  left: t('Pilde kalan', 'Left in it'),
  faster: t('Zaman yalnız pil için hızlansın', 'Let time pass faster for the battery alone'),
  off: t('kapalı', 'off'),
  each: t('her saniye {}', '{} each second'),
  age: t('Pil için geçen süre', 'Time that passed for the battery'),
  fresh: t('Yeni pil tak', 'Put in new cells'),
  boardOff: t('{1} sonra {0} kapandı. Pil o anda {2} veriyordu.', 'After {1} {0} switched off. The battery gave {2} at that moment.'),
  isOver: t('{} sonra pil bitti.', 'After {} the battery was empty.'),
  switchOn: t('Pilin ne kadar dayanacağını görmek için elektriği aç. Süre, çalışan devreden hesaplanır.', 'Switch the power on to see how long the battery lasts. It is worked out from the circuit that runs.'),
};

/** Seconds of the battery for each second of the circuit. */
export const FASTER = [0, 60, 600, 3600, 21_600, 86_400] as const;

const UNITS: [seconds: number, tr: string, one: string, many: string][] = [
  [365.25 * 86_400, 'yıl', 'year', 'years'],
  [30.4375 * 86_400, 'ay', 'month', 'months'],
  [86_400, 'gün', 'day', 'days'],
  [3600, 'saat', 'hour', 'hours'],
  [60, 'dakika', 'minute', 'minutes'],
  [1, 'saniye', 'second', 'seconds'],
];
/** A long time as people say it: 2 days 7 hours, but 18 hours and no minutes. */
export function spanWords(seconds: number, lang: Lang): string {
  const say = (count: number, [, tr, one, many]: (typeof UNITS)[number]) => `${count} ${lang === 'tr' ? tr : count === 1 ? one : many}`;
  const at = UNITS.findIndex(([size]) => seconds >= size);
  if (at < 0 || at === UNITS.length - 1) return say(Math.max(0, Math.round(seconds)), UNITS.at(-1)!);
  const [big, small] = [UNITS[at]!, UNITS[at + 1]!];
  if (seconds >= 10 * big[0]) return say(Math.round(seconds / big[0]), big);
  let whole = Math.floor(seconds / big[0]);
  let rest = Math.round((seconds - whole * big[0]) / small[0]);
  // 23.9 hours are one more day, and not 24 hours.
  if (rest >= Math.round(big[0] / small[0])) [whole, rest] = [whole + 1, 0];
  return rest ? `${say(whole, big)} ${say(rest, small)}` : say(whole, big);
}
