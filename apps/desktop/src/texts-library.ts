import type { Text } from '@coff/catalog';
import type { ShopTrouble } from './library-shop.ts';
import { t } from './texts.ts';

/** Looking for a library by its name on the internet. */
export const SHOP = {
  title: t('İnternetten bul', 'Find on the internet'),
  first: t('Arduino’nun açık listesinde binlerce kütüphane var. Liste bir kez iner (yaklaşık 6 MB) ve bilgisayarında kalır. Aradığın adı kimse görmez.', 'The public list of Arduino names thousands of libraries. It is fetched once (about 6 MB) and stays on your computer. Nobody sees what you look for.'),
  firstPython: t('MicroPython’un açık listesindeki modüller. Liste küçüktür, bir kez iner ve bilgisayarında kalır. Aradığın adı kimse görmez.', 'The modules on the public list of MicroPython. The list is small, is fetched once and stays on your computer. Nobody sees what you look for.'),
  fetch: t('Listeyi indir', 'Fetch the list'),
  again: t('Listeyi yenile', 'Fetch a new list'),
  stop: t('Vazgeç', 'Cancel'),
  coming: t('Liste iniyor', 'The list is coming'),
  getting: t('{} iniyor', '{} is coming'),
  from: t('{} kütüphane, {} tarihli liste', '{} libraries, list of {}'),
  type: t('Yukarıya kütüphanenin, parçanın ya da başlık dosyasının adını yaz.', 'Type the name of the library, the part or the header above.'),
  nothing: t('Listede de böyle bir kütüphane yok. Dosyaları sende varsa yukarıdan ekleyebilirsin.', 'There is no such library on the list either. If you have its files, you can add it above.'),
  more: t('{} kütüphane daha var. Biraz daha yaz, liste kısalsın.', 'There are {} more. Type a little more to make the list shorter.'),
  ready: t('hazır geliyor', 'built in'),
  readyText: t('Bu kütüphane Coff.dev’de hazır geliyor, indirmen gerekmez. Programına satırını yazman yeter.', 'This library is built into Coff.dev, there is nothing to fetch. Just write its line in your program.'),
  add: t('İndir ve projeye ekle', 'Fetch and add to the project'),
  version: t('Sürüm', 'Version'),
  by: t('Yazan: {}', 'By {}'),
  licence: t('Lisans: {}', 'Licence: {}'),
  chips: t('Şu çipler için yazılmış: {}', 'Written for these chips: {}'),
  needs: t('Yanında gelir: {}', 'Comes along: {}'),
  lost: t('Ona şunlar da gerekiyor, ama listede yoklar: {}.', 'It needs these as well, but they are not on the list: {}.'),
  notBuiltIn: t('Böyle bir kütüphane hazır gelmiyor. Aşağıda internetten arayabilir, dosyaları sende varsa yukarıdan ekleyebilirsin.', 'No such library is built in. You can look for it on the internet below, or add its files above.'),
  search: t('Kütüphanelerde ara', 'Look in the libraries'),
} satisfies Record<string, Text>;

export const SHOP_WHY: Record<ShopTrouble, Text> = {
  offline: t('İnternete ulaşılamadı. Bağlantını kontrol et ve yeniden dene.', 'The internet was not reached. Check your connection and try again.'),
  gone: t('Dosya yerinde yok. Başka bir sürüm seç ya da listeyi yenile.', 'The file is not there any more. Choose another version, or fetch a new list.'),
  changed: t('Gelen dosya listedekiyle aynı değil, bu yüzden açılmadı. Listeyi yenile ve bir kez daha dene.', 'The file that came is not the one on the list, so it was not opened. Fetch a new list and try once more.'),
  broken: t('Gelen dosya okunamadı.', 'What came could not be read.'),
};
