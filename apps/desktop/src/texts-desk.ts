import { forms } from './texts-share.ts';
import { t } from './texts.ts';

/** Words for the additions to the cards on the right: the way of a wire, what stays saved, options of a board, parts like this one. */
export const D = {
  // Wires
  way: t('Kablonun yolu', 'Way of the wire'),
  ways: t('Kabloların yolu', 'Way of the wires'),
  curve: t('Sarkık', 'Hanging'),
  square: t('Düz çizgiler', 'Straight lines'),
  curveHint: t('İki ucun arasında bir kavisle durur.', 'Hangs between its two ends in a curve.'),
  squareHint: t('Parçaların çevresinden dolaşır, köşelerinden dik döner. Çizgiyi çekerek elle düzeltebilirsin, çift tıklayınca yeni köşe gelir.', 'Goes around the parts and turns at right angles. Pull a line to correct it by hand, a double click adds a corner.'),
  lines: t('Çizgiler ve köşeler', 'Lines and corners'),
  linesHint: t('Birini seç, ok tuşlarıyla kaydır. Shift ile küçük adım atar. Delete bir köşeyi siler.', 'Choose one and move it with the arrow keys, with Shift in small steps. Delete removes a corner.'),
  flatLine: t('{0}. çizgi, yatay, {1} mm', 'Line {0}, across, {1} mm'),
  tallLine: t('{0}. çizgi, dikey, {1} mm', 'Line {0}, up and down, {1} mm'),
  corner: t('{0}. köşe', 'Corner {0}'),
  addCorner: t('Çizgiye köşe ekle', 'Add a corner to the line'),
  removeCorner: t('Köşeyi sil', 'Remove the corner'),
  alone: t('Yolunu kendi bulsun', 'Let it find its own way'),
  // From a pin
  wireTo: t('Kabloyu listeden bağla', 'Choose where the wire goes'),
  toPart: t('Hangi parçaya?', 'To which part?'),
  toPin: t('Hangi pine?', 'To which pin?'),
  join: t('Bağla', 'Connect'),
  joined: t('{} ile bağlandı.', 'Connected to {}.'),
  joinedAlready: t('Bu iki pin zaten bir kabloyla bağlı.', 'A wire joins these two pins already.'),
  // What stays
  keep: t('Programın kaydettikleri kalsın', 'Keep what the program saves'),
  keepBoard: t('Programın kartın kendi belleğine yazdıkları (EEPROM, Preferences ya da dosyalar) ve yuvasındaki hafıza kartına yazdıkları projeye yazılır. Projeyi kapatıp açınca yerlerinde durur.', 'What the program writes into the memory of the board (EEPROM, Preferences or files) and onto a card in its slot goes into the project. It is there again after you close and open it.'),
  keepCard: t('Programın karta yazdığı dosyalar projeye yazılır. Projeyi kapatıp açınca kartta durur.', 'The files that the program writes onto the card go into the project. They are on the card again after you close and open it.'),
  keepMemory: t('Çipteki baytlar projeye yazılır. Projeyi kapatıp açınca yerlerinde durur.', 'The bytes in the chip go into the project. They are there again after you close and open it.'),
  keepClock: t('Saatin pili varmış gibi olur: proje kapalıyken de saat ilerler.', 'As if the clock had its battery: it goes on while the project is closed.'),
  keptNone: t('Henüz saklanan bir şey yok.', 'Nothing is kept yet.'),
  kept: forms('Projede {} kayıt duruyor:', 'The project keeps {} thing:', 'The project keeps {} things:'),
  keptMore: t('ve {} tane daha', 'and {} more'),
  keptOver: forms('{} dosya projeye sığmadı. Bir kart için en çok 100 dosya, toplam 400 KB saklanır.', '{} file does not fit into the project. It keeps 100 files and 400 KB at most for one board.', '{} files do not fit into the project. It keeps 100 files and 400 KB at most for one board.'),
  empty: t('Saklananları boşalt', 'Empty it'),
  emptied: t('Boşaltıldı. İçi yeni gibi.', 'Emptied. It is as good as new.'),
  names: {
    eeprom: t('EEPROM', 'EEPROM'),
    values: t('Preferences değerleri', 'Values of Preferences'),
    memory: t('Çipin bellek parçası {}', 'Piece {} of the chip'),
    flash: t('Flash parçası {}', 'Piece {} of the flash'),
    clock: t('Saatin ayarı', 'Setting of the clock'),
    card: t('Hafıza kartında {}', '{} on the memory card'),
  },
  // Options
  options: t('Kartın ayarları', 'Options of the board'),
  optionsHint: t("Arduino programında Araçlar menüsünde duran seçenekler. Değişince program yeniden yüklenir.", 'What stands under Tools in the Arduino program. A change uploads the program again.'),
  optionsPython: t('Bu seçenekler Arduino programları içindir, MicroPython bunları kullanmaz.', 'These options are for Arduino programs, MicroPython does not use them.'),
  inArduino: t('Arduino programında: {}', 'In the Arduino program: {}'),
  usual: t('varsayılan', 'usual'),
  optionsBack: t('Varsayılana dön', 'Back to the usual ones'),
  // Parts like this one
  examples: forms('Kullanıldığı {} örnek', '{} example uses it', '{} examples use it'),
  allExamples: t('Hepsini göster', 'Show all'),
  alike: t('Aynı işi yapan parçalar', 'Parts that do the same job'),
  alikeBoards: t('Aynı çipi kullanan kartlar', 'Boards with the same chip'),
} as const;
