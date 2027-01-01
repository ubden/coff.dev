import { t } from './texts.ts';

/** Words of the files on a card or a board, and of the memory chips. */
export const STORE = {
  files: t('Dosyalar', 'Files'),
  onCard: t('Hafıza kartındaki dosyalar', 'Files on the memory card'),
  inBoard: t('Kartın kendi belleğindeki dosyalar', 'Files in the memory of the board'),
  none: t('Henüz dosya yok. Program bir dosya yazınca burada görünür.', 'No files yet. A file that the program writes shows up here.'),
  taken: t('dolu:', 'used:'),
  of: t('/', 'of'),
  put: t('Dosya koy', 'Add a file'),
  putHint: t('Bilgisayarındaki bir dosyayı buraya kopyalar (en çok 1 MB)', 'Copies a file from your computer to here (up to 1 MB)'),
  big: t('Bu dosya çok büyük. En çok 1 MB olabilir.', 'This file is too big. It can have up to 1 MB.'),
  noPlace: t('Bu dosya buraya konamadı: adı çok uzun ya da yer kalmadı.', 'This file could not be stored: its name is too long or there is no room left.'),
  save: t('Bilgisayara kaydet', 'Save to the computer'),
  remove: t('Sil', 'Delete'),
  gone: t('silindi.', 'was deleted.'),
  back: t('Geri getir', 'Bring it back'),
  blank: t('Bu dosya boş.', 'This file is empty.'),
  more: t('Yalnız ilk 200 satır görünüyor. Hepsini görmek için dosyayı bilgisayara kaydet.', 'Only the first 200 lines are shown. Save the file to the computer to see all of it.'),
  many: t('Yalnız ilk 200 dosya görünüyor.', 'Only the first 200 files are shown.'),
  noText: t('Bu dosya yazı değil. İlk baytları:', 'This file is not a text. Its first bytes:'),
  memory: t('Bellekteki baytlar', 'Bytes in the memory'),
  memoryHint: t('Hiç yazılmamış yerlerde FF durur.', 'A place that was never written holds FF.'),
  showMore: t('Daha çok göster', 'Show more'),
  moreBytes: t('Yalnız ilk 512 bayt görünüyor.', 'Only the first 512 bytes are shown.'),
  values: t('Saklanan değerler', 'Stored values'),
};
