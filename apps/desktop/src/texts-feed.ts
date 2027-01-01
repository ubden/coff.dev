import type { Feed } from '@coff/project';
import { t } from './texts.ts';

/** Words about where the boards get their power from. */
export const FEED = {
  title: t('Elektriği nereden alıyor?', 'Where does its power come from?'),
  names: {
    computer: t("Bilgisayarın USB'si", 'USB of a computer'),
    charger: t('USB şarj aleti', 'USB charger'),
    bank: t('Güç bankası', 'Power bank'),
    none: t('USB takılı değil', 'No USB cable'),
  } satisfies Record<Feed, ReturnType<typeof t>>,
  notes: {
    computer: t('5 V, en çok 500 mA. Program da bu kablodan yüklenir.', '5 V, 500 mA at most. Programs are uploaded over this cable too.'),
    charger: t("5 V, en çok 2 A. Prize takılır; Raspberry Pi gibi çok akım isteyen kartlara uygundur.", '5 V, 2 A at most. Sits in a wall socket and suits boards that need a lot, such as a Raspberry Pi.'),
    bank: t('5 V, en çok 2 A. Hareket eden robotlar kabloyla bilgisayara bağlı kalmaz.', '5 V, 2 A at most. A robot that drives around cannot hang on a computer.'),
    none: t('Kart yalnız pinlerine bağladığın pille çalışır.', 'The board only runs on a battery that you wire to its pins.'),
  } satisfies Record<Feed, ReturnType<typeof t>>,
  battery: t('Pil bağla', 'Wire a battery'),
  batteryAt: t('{0} masaya gelir, artısı {1} pinine, eksisi GND pinine bağlanır. USB kablosu çıkar.', '{0} comes to the desk, its plus goes to {1} and its minus to GND. The USB cable is taken out.'),
  noBattery: t("Bu kartın hangi pille beslenebileceği kaynaklarında yazmıyor. Taşınan bir devre için güç bankası seç.", 'The sources of this board do not say which battery it takes. For something that moves, choose the power bank.'),
  draws: t('Kaynağından {0} mA çekiyor. Kaynak en çok {1} mA verir.', 'Takes {0} mA from its source, which gives {1} mA at most.'),
  unknown: t('Kartın kendi harcadığı bilinmiyor; bu sayı yalnız pinlerinden çıkan akımdır.', 'What the board itself uses is not known; this number is only what leaves its pins.'),
  chip: t('Bunun {0} mA\'i çipin kendisi için. Kartın üstündeki ışıklar ve öteki çipler sayılmıyor, gerçek kart biraz daha çok çeker.', '{0} mA of it are for the chip itself. Lights and other chips on the board are not counted, a real board takes a little more.'),
  byPin: t('{} pininden', 'pin {}'),
  onPin: t('Elektriği {0} pininden geliyor: {1} V, {2} mA.', 'Its power comes in at pin {0}: {1} V, {2} mA.'),
  off: t('elektrik almıyor', 'has no power'),
  offNoCable: t('USB kablosu takılı değil, pinlerine de bir pil bağlı değil.', 'There is no USB cable in it and no battery on its pins.'),
  offNothing: t('Pilden elektrik gelmiyor. Aradaki anahtar kapalı ya da pilin eksisi GND pinine bağlı değil.', 'Nothing arrives from the battery. A switch on the way is off, or the minus of the battery is not wired to GND.'),
  offWeak: t('{0} pinine {1} V geliyor. Kartın çalışması için en az {2} V gerekir.', '{1} V arrive at pin {0}. The board needs {2} V or more to run.'),
  plugIn: t('USB kablosunu tak', 'Plug the USB cable in'),
  change: t('Kaynağı değiştir', 'Change the source'),
  nothing: t('Masada güç kaynağı yok', 'There is no power source on the desk'),
  nothingText: t('Elektriğin bir yerden gelmesi gerekir. Birini seç, masaya gelsin.', 'Power has to come from somewhere. Choose one and it comes to the desk.'),
  addThenWire: t('Masaya geldi. Artı ve eksi ucunu devrene bağla, sonra elektriği ver.', 'It is on the desk. Wire its plus and minus to your circuit, then switch the power on.'),
  from: {
    computer: t("USB'den", 'USB'),
    charger: t('şarj aletinden', 'charger'),
    bank: t('güç bankasından', 'power bank'),
    battery: t('pilden', 'battery'),
    supply: t('güç kaynağından', 'supply'),
    several: t('{} kaynaktan', '{} sources'),
    none: t('kaynak yok', 'no source'),
  },
  showSource: t('Elektriğin geldiği yeri çizimde göster', 'Show in the drawing where the power comes from'),
};
