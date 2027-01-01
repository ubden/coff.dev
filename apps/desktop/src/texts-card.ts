import { forms } from './texts-share.ts';
import { t } from './texts.ts';

/** Words for the files of a memory card that stay with the project, and for images of cards. */
export const CARD = {
  withProject: t('Projeyle birlikte', 'Together with the project'),
  notKept: t('Karttaki dosyalar proje kapanınca silinir. İstersen projenin içinde saklanır ve kart her açılışta onlarla başlar.', 'The files on the card are gone when the project is closed. They can be kept inside of the project, and the card starts with them each time.'),
  kept: forms('Projede {} dosya saklı. Kart her açılışta onlarla başlar.', 'The project keeps {} file. The card starts with it each time.', 'The project keeps {} files. The card starts with them each time.'),
  changed: forms('Projede {} dosya saklı, ama karttakiler artık farklı.', 'The project keeps {} file, but what is on the card is different by now.', 'The project keeps {} files, but those on the card are different by now.'),
  keep: t('Dosyaları projede sakla', 'Keep the files in the project'),
  again: t('Yeni hâlini sakla', 'Keep them as they are now'),
  forget: t('Projeden çıkar', 'Take them out of the project'),
  over: forms('{} dosya sığmadı. Projede en çok {} dosya, toplam {} KB saklanır.', '{} file did not fit. A project keeps {} files at most, {} KB together.', '{} files did not fit. A project keeps {} files at most, {} KB together.'),
  image: t('Kart görüntüsü', 'Image of the card'),
  imageText: t('Kartın bayt bayt kopyası, tek bir .img dosyası. Kart okuyucuyla gerçek bir karttan alınmış olanı da açılır.', 'A copy of the card byte for byte in one .img file. One that a card reader took from a real card opens too.'),
  open: t('Görüntü aç', 'Open an image'),
  openHint: t('Karttaki dosyaların yerine görüntünün içindekiler geçer', 'The files in the image take the place of those on the card'),
  fileName: t('kart.img', 'card.img'),
  save: t('Görüntü kaydet', 'Save as an image'),
  format: t('Kartın biçimi', 'Format of the card'),
  fat16: t('2 GB ya da daha küçük kartların biçimi. Dosya küçük olur.', 'The format of cards of 2 GB or less. The file stays small.'),
  fat32: t('4 ile 32 GB arasındaki kartların biçimi. Dosya en az 64 MB olur.', 'The format of cards from 4 to 32 GB. The file has 64 MB at least.'),
  opened: t('Karttaki dosyalar görüntüden geldi. Sayısı: {} ({}).', 'The files on the card now come from the image. Number: {} ({}).'),
  lost: forms('{} dosya alınamadı: çok büyük ya da adı burada kullanılamıyor.', '{} file was left out: too big, or its name cannot be used here.', '{} files were left out: too big, or their names cannot be used here.'),
  noImage: t('Bu dosyada FAT16 ya da FAT32 biçiminde bir kart yok. exFAT ve NTFS açılamaz: kartı FAT32 olarak biçimlendirip yeniden kopyala.', 'There is no card in the format FAT16 or FAT32 in this file. exFAT and NTFS cannot be opened: format the card as FAT32 and copy it again.'),
  tooFull: t('Karttaki dosyalar bir görüntüye sığmıyor. En çok 128 MB olabilir.', 'The files on the card do not fit into an image. It can have up to 128 MB.'),
  back: t('Geri getir', 'Bring the old ones back'),
};
