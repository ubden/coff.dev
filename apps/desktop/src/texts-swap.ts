import { t } from './texts.ts';

/** Words of the dialog that puts another board in the place of one. */
export const SWAP = {
  title: t('Kartı değiştir', 'Change the board'),
  /** On the lesson page, where the circuit is still closed. */
  lesson: t('Başka kartla aç', 'Open with another board'),
  search: t('Kart ara: ESP32, Pico, WiFi', 'Search boards: ESP32, Pico, WiFi'),
  none: t('Bu adla bir kart yok.', 'There is no board with this name.'),
  intro: t('Kablolar ve programdaki pin numaraları yeni karta göre değişir.', 'The wires and the pin numbers in the program change to suit the new board.'),
  runs: t('Program yeni kartta çalışmaya hazır.', 'The program is ready to run on the new board.'),
  stops: t('Program yeni kartta henüz çalışmıyor.', 'The program does not run on the new board yet.'),
  python: t('Bu program MicroPython ile yazılmış, bu kart ise MicroPython çalıştırmıyor. Başka bir kart seç.', 'This program is written in MicroPython, and this board does not run MicroPython. Pick another board.'),
  chip: t('Bu program bir çipin makine kodudur, bu kartta ise başka bir çip var. Orada pinler ve kesmeler başka yerdedir. Aynı çipi taşıyan bir kart seç ya da önce programın dilini değiştir.', 'This program is machine code for one chip, and there is another chip on this board. Its pins and interrupts are at other places. Pick a board with the same chip, or change the language of the program first.'),
  sketch: t('Bu kart Arduino programı çalıştırmaz. Kablolar taşınır, program olduğu gibi kalır.', 'This board does not run Arduino programs. The wires move, the program stays as it is.'),
  linux: t('Raspberry Pi bir bilgisayardır ve Python 3 çalıştırır, programı öbür kartlarınkinden farklı yazılır. Kablolar taşınır, program taşınmaz: yeni karta kendin bir program yazarsın.', 'A Raspberry Pi is a computer that runs Python 3, and its programs are written in another way than those of the other boards. The wires move, the program does not: you write a new one for the new board.'),
  school: t('micro:bit’in kendi Python’u vardır, öbür kartlarınkinden farklı yazılır: orada display ve pin0, burada Pin gibi adlar kullanılır. Kablolar taşınır, program taşınmaz: yeni karta kendin bir program yazarsın.', 'A micro:bit has a Python of its own, which is written in another way than that of other boards: one has names such as display and pin0, the other has Pin. The wires move, the program does not: you write one for the new board yourself.'),
  moves: t('Taşınan pinler', 'Pins that move'),
  noMoves: t('Bütün pinler aynı adla kalıyor.', 'Every pin keeps its name.'),
  same: t('{} pin aynı adla kalıyor.', '{} pins keep their names.'),
  sameOne: t('1 pin aynı adla kalıyor.', '1 pin keeps its name.'),
  added: t('Karta uysun diye', 'To suit the board'),
  divided: t('{part} {volts} V gönderiyor. Araya {a} ve {b} konuyor, {pin} pinine {to} V geliyor.', '{part} sends {volts} V. A {a} and a {b} resistor go in between, so that pin {pin} gets {to} V.'),
  calmed: t('Sensörler {volts} V hattına geçiyor. Böylece gönderdikleri gerilim karta uyuyor.', 'The sensors move to the {volts} V line. Then the voltage they send suits the board.'),
  look: t('Senin bakman gerekenler', 'What you need to look at'),
  lostSupply: t('{pin} pinindeki {volts} V bu karta uymuyor, kablosu çıkarılıyor. Kartı USB ile besle.', 'The {volts} V on pin {pin} does not suit this board, so its wire is taken off. Power the board over USB.'),
  lostPin: t('{pin} pini için yeni kartta uygun boş pin yok, kablosu çıkarılıyor.', 'The new board has no suitable free pin for {pin}, so its wire is taken off.'),
  line: t('{}. satır', 'Line {}'),
  go: t('Değiştir', 'Change'),
  back: t('Geri al düğmesi eski kartı getirir.', 'The undo button brings the old board back.'),
};
