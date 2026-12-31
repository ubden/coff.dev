import type { Text } from '@coff/catalog';

/** Everything that can go wrong between a person and a model. */
export type TroubleKind =
  /** The key is wrong, or it may not do this. */
  | 'key'
  /** No money, or a limit of spending is reached. */
  | 'money'
  /** Too many requests. `wait` holds the seconds, if the service named them. */
  | 'busy'
  /** The service itself has too much to do or is broken. */
  | 'overloaded'
  /** The model does not exist or cannot do what is needed. */
  | 'model'
  /** Nobody answers. */
  | 'network'
  /** Somebody answers, but does not let this page in. */
  | 'cors'
  /** The address is not one to send anything to. */
  | 'address'
  /** The conversation is longer than the model can read. */
  | 'long'
  /** The person stopped it. */
  | 'stopped'
  /** The answer broke off. */
  | 'cut'
  /** The model does not answer this. */
  | 'refused'
  | 'other';

const TEXTS: Record<TroubleKind, Text> = {
  key: { tr: 'Anahtar kabul edilmedi. Ayarlardan bak: tam kopyalanmış mı, süresi dolmuş mu?', en: 'The key was not accepted. Look at it in the settings: was it copied whole, is it still valid?' },
  money: { tr: 'Hesabında para kalmamış ya da harcama sınırına gelmişsin. Hizmetin kendi sayfasında hesabına bak.', en: 'Your account has no money left, or it reached its limit. Look at your account on the page of the service.' },
  busy: { tr: 'Kısa sürede çok fazla soru gitti. Biraz bekleyip yeniden dene.', en: 'Too many questions in a short time. Wait a little and try again.' },
  overloaded: { tr: 'Hizmet şu anda yanıt veremiyor. Birkaç dakika sonra yeniden dene.', en: 'The service cannot answer right now. Try again in a few minutes.' },
  model: { tr: 'Bu model bulunamadı ya da hesabın onu kullanamıyor. Ayarlardan başka bir model seç.', en: 'This model was not found, or your account cannot use it. Choose another one in the settings.' },
  network: { tr: 'Yanıt gelmedi. İnternete bağlı mısın? Model bilgisayarında çalışıyorsa programı açık mı?', en: 'Nobody answered. Are you online? If the model runs on your computer, is its program open?' },
  cors: { tr: 'Bu adres Coff.dev\'e izin vermiyor. Modeli çalıştıran programın ayarlarından bu sayfaya izin ver.', en: 'This address does not let Coff.dev in. Allow this page in the settings of the program that runs the model.' },
  address: { tr: 'Bu adres kullanılamıyor. https ile başlamalı ya da bu bilgisayarda veya ev ağında olmalı.', en: 'This address cannot be used. It has to begin with https, or be on this computer or in your home network.' },
  long: { tr: 'Bu konuşma model için çok uzun oldu. Yeni bir konuşma başlat.', en: 'This conversation has become too long for the model. Start a new one.' },
  stopped: { tr: 'Durduruldu.', en: 'Stopped.' },
  cut: { tr: 'Yanıt yarıda kesildi. Yeniden dene.', en: 'The answer broke off. Try again.' },
  refused: { tr: 'Model bu soruyu yanıtlamadı. Başka sözcüklerle sorabilirsin.', en: 'The model did not answer this. You can ask it in other words.' },
  other: { tr: 'Bir şey ters gitti. Yeniden dene.', en: 'Something went wrong. Try again.' },
};

export interface TroubleMore {
  /** In place of the usual text. */
  text?: Text;
  /** Seconds after which it can work again. */
  wait?: number | undefined;
  /** What the service said, in its own language. Never holds a key. */
  detail?: string | undefined;
}

/** The one kind of error that comes out of this package. It holds nothing that has to stay secret. */
export class Trouble extends Error {
  readonly kind: TroubleKind;
  /** What happened and what to do. */
  readonly text: Text;
  readonly wait: number | undefined;
  readonly detail: string | undefined;

  constructor(kind: TroubleKind, { text, wait, detail }: TroubleMore = {}) {
    const said = text ?? TEXTS[kind];
    super(said.en);
    this.name = 'Trouble';
    this.kind = kind;
    this.wait = wait;
    this.detail = detail;
    this.text = kind === 'busy' && wait !== undefined ? waiting(wait) : said;
  }
}

/** What a model thought is locked for whoever asked. A conversation that began with another key cannot go on. */
export const OTHER_KEY: { kind: TroubleKind; text: Text } = { kind: 'other', text: { tr: 'Bu konuşma başka bir anahtarla ya da modelle başlamış, böyle devam edemiyor. Yeni bir konuşma başlat.', en: 'This conversation began with another key or model and cannot go on like this. Start a new one.' } };

function waiting(seconds: number): Text {
  const [n, tr, en] = seconds < 90 ? [Math.ceil(seconds), 'saniye', 'seconds'] : seconds < 5400 ? [Math.ceil(seconds / 60), 'dakika', 'minutes'] : [Math.ceil(seconds / 3600), 'saat', 'hours'];
  return { tr: `Kısa sürede çok fazla soru gitti. ${n} ${tr} sonra yeniden dene.`, en: `Too many questions in a short time. Try again in ${n} ${n === 1 ? en.slice(0, -1) : en}.` };
}

/** Letters of a message of the service that are shown. */
const LONG = 300;

/** The words of a service without the key, which some of them repeat. */
export function clean(words: unknown, key: string | undefined): string | undefined {
  if (typeof words !== 'string' || !words.trim()) return undefined;
  const open = key ? words.replaceAll(key, '…') : words;
  const text = open.replace(/\b(sk|key)-[\w*.-]{6,}/gi, '…').trim();
  return text.length > LONG ? `${text.slice(0, LONG)}…` : text;
}
