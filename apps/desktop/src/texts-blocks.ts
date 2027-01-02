import type { Text } from '@coff/catalog';
import type { Block, Pieces } from './code/types.ts';
import { t } from './texts.ts';

/** Words of the ready blocks. */
export const BLOCKS = {
  title: t('Hazır bloklar', 'Ready blocks'),
  search: t('Blok ara: servo, ışık, WiFi', 'Search blocks: servo, light, WiFi'),
  topics: t('Konular', 'Topics'),
  all: t('Bütün konular', 'All topics'),
  forDesk: t('Masandaki parçalar için', 'For the parts on your desk'),
  notHere: t('Bu kartta çalışmayanlar', 'Not for this board'),
  nothing: t('Buna uyan blok yok. Başka bir kelime dene.', 'No block fits that. Try another word.'),
  elsewhere: t('Bu konuda buna uyan blok yok, başka konularda var.', 'No block of this topic fits that, but there are some in other topics.'),
  loading: t('Bloklar açılıyor', 'The blocks are loading'),
  part: t('Parça', 'Part'),
  wired: t('{}, kablolu', '{}, wired'),
  busy: t('{}, dolu', '{}, in use'),
  // What a pin still needs
  connect: t('{} henüz bu pinlere bağlı değil. Kablosunu seçtiğin pinlere çek, bağlantı kılavuzu parçanın kartında.', '{} is not wired to these pins yet. Lead its wires to the pins you choose, the wiring guide is on the card of the part.'),
  stuck: t('Kablo {at} pininde, ama {at} bu işi yapamaz. Kabloyu {pin} pinine tak.', 'The wire is on {at}, but {at} cannot do this job. Move the wire to {pin}.'),
  leadsTo: t('Kablo {at} pininde. Program {pin} pinine bakarsa parça çalışmaz.', 'The wire is on {at}. With {pin} in the program the part does nothing.'),
  noPart: t('Masanda bu iş için parça yok: {}. Blok yine de eklenir, parçayı sonra koyabilirsin.', 'The part for it is not on your desk: {}. You can add the block now and the part later.'),
  fixed: t('Bu kartta yeri değişmez.', 'It cannot be moved on this board.'),
  add: t('Programa ekle', 'Add to the program'),
  begin: t('Bu programla başla', 'Start with this program'),
  lines: t('Eklenecek satırlar', 'Lines that will be added'),
  again: t('Bu blok programında var. Yeniden eklersen satırları ikinci kez yazılır.', 'Your program has this block already. Adding it again writes its lines a second time.'),
  idf: t('Bu program ESP-IDF ile yazılmış, hazır bloklar ise Arduino dilinde. Programda @ yaz: kartına bağlı parçaların hazır satırları gelir.', 'This program is written for ESP-IDF, and the ready blocks are in the Arduino language. Type @ in the program to get ready lines for the parts on your board.'),
  nothingNew: t('Bu satırların hepsi programında var.', 'All these lines are in your program already.'),
};

export const TOPIC: Record<Block['topic'], Text> = {
  start: t('Başlangıç', 'First steps'),
  light: t('Işık', 'Light'),
  sound: t('Ses', 'Sound'),
  display: t('Ekran', 'Display'),
  sense: t('Algılama', 'Sensing'),
  move: t('Hareket', 'Movement'),
  time: t('Zaman', 'Time'),
  logic: t('Mantık', 'Logic'),
  radio: t('Kablosuz', 'Wireless'),
  store: t('Saklama', 'Storing'),
  power: t('Güç', 'Power'),
};

/** Where the lines go. */
export const WHERE: Record<'arduino' | 'python', Record<keyof Pieces, Text>> = {
  arduino: {
    include: t('En üste, kütüphanelere', 'At the top, with the libraries'),
    top: t('setup() üstüne', 'Above setup()'),
    setup: t('setup() içine, bir kez çalışır', 'Into setup(), it runs once'),
    loop: t('loop() içine, durmadan tekrarlanır', 'Into loop(), it repeats'),
    below: t('En alta, fonksiyon olarak', 'At the bottom, as a function'),
    whole: t('Bütün program, şimdikinin yerine', 'The whole program, in place of the one you have'),
  },
  python: {
    include: t('En üste, kütüphanelere', 'At the top, with the libraries'),
    top: t('Programın başına', 'At the start of the program'),
    setup: t('Döngünün üstüne, bir kez çalışır', 'Above the loop, it runs once'),
    loop: t('while True: içine, durmadan tekrarlanır', 'Into while True:, it repeats'),
    below: t('Döngünün üstüne, fonksiyon olarak', 'Above the loop, as a function'),
    whole: t('Bütün program, şimdikinin yerine', 'The whole program, in place of the one you have'),
  },
};
