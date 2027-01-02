import { t } from '../texts.ts';

/** Words of the window for blocks. */
export const TILES = {
  // The switch
  view: t('Programın görünüşü', 'How the program is shown'),
  tiles: t('Blok', 'Blocks'),
  code: t('Kod', 'Code'),
  both: t('Yan yana', 'Side by side'),
  tilesHint: t('Programı bloklarla kur', 'Build the program with blocks'),
  codeHint: t('Programı metin olarak yaz', 'Write the program as text'),
  bothHint: t('Bloklar ile metin yan yana durur. Birini seç, öbüründe de yanar.', 'Blocks and text stand side by side. Choose one, and the other lights up too.'),

  asTiles: t('Programı blok olarak göster', 'Show the program as blocks'),
  asCode: t('Programı metin olarak göster', 'Show the program as text'),
  asBoth: t('Blokları ve metni yan yana göster', 'Show blocks and text side by side'),

  // On the blocks
  area: t('Programın blokları', 'Blocks of the program'),
  lines: t('{} blok gizli', '{} blocks hidden'),
  hollow: t('Buraya blok koy', 'Put blocks here'),
  another: t('Bir değer daha ekle', 'Add another value'),
  empty: t('Boş', 'Empty'),

  // Where a block stands, for the line below and for a screen reader
  inBlock: t('içinde: {}', 'in: {}'),
  inBlank: t('boşlukta: {}', 'in a blank of: {}'),
  ofAll: t('{n} / {of}', '{n} of {of}'),
  aside: t('kenarda', 'beside the program'),
  hollowIn: t('boş yer, içinde: {}', 'empty place in: {}'),
  stopped: t('durma noktası var', 'the program stops here'),
  foldedNow: t('kapalı', 'folded'),
  marked: t('{} blok seçili', '{} blocks chosen'),
  blank: t('boşluk', 'blank'),

  // Nothing yet
  first: t('Soldaki raftan bir blok seç ya da sürükle. İçine koyduğun bloklar yukarıdan aşağıya çalışır.', 'Choose a block from the shelf on the left, or pull it over. The blocks you put in run from top to bottom.'),
  firstNarrow: t('Aşağıdaki “Blok ekle” düğmesine dokun. İçine koyduğun bloklar yukarıdan aşağıya çalışır.', 'Touch “Add a block” below. The blocks you put in run from top to bottom.'),
  bring: t('Başlangıç bloklarını koy', 'Put the first blocks'),
  none: t('Bu programda hiç blok yok.', 'There are no blocks in this program.'),
  noSpeech: t('Bu dildeki programlar henüz bloklarla değiştirilemiyor. “Kod” görünümünde yazabilirsin.', 'Programs in this language cannot be changed with blocks yet. You can write them in the “Code” view.'),
  noFile: t('Bu dosyanın blokları olmaz. Onu “Kod” görünümünde aç.', 'This file has no blocks. Open it in the “Code” view.'),

  // The shelf
  shelf: t('Blok rafı', 'Shelf of blocks'),
  drawers: t('Çekmeceler', 'Drawers'),
  add: t('Blok ekle', 'Add a block'),
  search: t('Blok ara', 'Search the blocks'),
  nothing: t('Böyle bir blok yok. Başka bir kelime dene.', 'There is no such block. Try another word.'),
  more: t('{} blok daha', '{} more blocks'),
  less: t('Daha az göster', 'Show fewer'),
  goesBelow: t('Altına gidecek: {}', 'Goes below: {}'),
  goesInto: t('İçine gidecek: {}', 'Goes into: {}'),
  goesBlank: t('Boşluğuna gidecek: {}', 'Goes into the blank of: {}'),
  goesTop: t('Programın başına gidecek', 'Goes to the start of the program'),
  goesAside: t('Kenara konacak', 'Goes beside the program'),
  onlyFitting: t('Yalnız bu boşluğa sığanlar', 'Only what fits into this blank'),
  allAgain: t('Hepsini göster', 'Show all'),
  noParts: t('Masaya bir parça koy ve kabloyla karta bağla. Blokları burada belirir.', 'Put a part on the desk and wire it to the board. Its blocks appear here.'),
  otherParts: t('Öteki parçalar', 'Other parts'),
  noMine: t('Programdan bir blok seç ve aşağıdaki menüden “Parçalarıma ekle” de. Burada saklanır, her projede kullanırsın.', 'Choose a block of the program and take “Keep it in my pieces” from the menu below. It is kept here, for every project.'),
  bin: t('Silmek için buraya bırak', 'Let go here to throw it away'),
  close: t('Rafı kapat', 'Close the shelf'),
  newVariable: t('Yeni değişken', 'New variable'),
  newVariableHint: t('Değişken, programın bir değeri aklında tuttuğu kutudur. Adı ne olsun?', 'A variable is a box in which the program keeps a value. What is its name?'),
  forget: t('“{}” parçasını sil', 'Delete the piece “{}”'),

  // Beside the program
  besideTitle: t('Kenarda duranlar', 'Beside the program'),
  besideWords: t('Bunlar çalışmaz. Programa yazılmaz, yalnız bu uygulamada saklanır. İstediğini programa geri sürükle.', 'These do not run. They are not written into the program and only kept in this app. Pull them back into the program whenever you like.'),
  besideFull: t('Kenarda yer kalmadı. Önce oradan bir şey sil ya da programa koy.', 'There is no room left beside the program. Remove something there first, or put it into the program.'),
  tooLong: t('Bu parça çok uzun. Daha küçük bir parça seç.', 'This piece is too long. Choose a smaller one.'),
  letGo: t('Bırakırsan kenarda durur', 'Let go and it stays beside the program'),

  // What one can do with a block
  actions: t('Seçili blok', 'The chosen block'),
  double: t('İkincisini yap', 'Make a second one'),
  remove: t('Sil', 'Delete'),
  put: t('Kenara koy', 'Put it aside'),
  note: t('Not yaz', 'Write a note'),
  noteWords: t('Bu blok ne işe yarıyor?', 'What is this block for?'),
  fold: t('Kapat', 'Fold'),
  unfold: t('Aç', 'Unfold'),
  stop: t('Program burada dursun', 'Stop the program here'),
  unstop: t('Burada durmasın', 'Do not stop here'),
  show: t('Metinde göster', 'Show it in the text'),
  asText: t('Metin olarak değiştir', 'Change it as text'),
  keep: t('Parçalarıma ekle', 'Keep it in my pieces'),
  keepName: t('Bu parçanın adı ne olsun?', 'What is the name of this piece?'),
  kept: t('“{}” parçaların arasında.', '“{}” is among your pieces.'),
  keptFull: t('Parçaların için yer kalmadı. Önce birini sil.', 'There is no room for more pieces. Delete one first.'),
  moreDo: t('Bu blokla başka ne yapılır', 'What else you can do with this block'),
  size: t('Blokların boyu', 'Size of the blocks'),
  bigger: t('Büyüt', 'Larger'),
  smaller: t('Küçült', 'Smaller'),
  fit: t('Hepsini göster', 'Show everything'),
  help: t('Bloklar nasıl kullanılır', 'How to use the blocks'),
  keys: t('Tuşlar', 'Keys'),

  // Filling in a blank
  ok: t('Tamam', 'OK'),
  cancel: t('Vazgeç', 'Cancel'),
  number: t('Sayı', 'Number'),
  text: t('Yazı', 'Text'),
  letter: t('Harf', 'Letter'),
  codeField: t('Programdaki yazılışı', 'As it is written in the program'),
  choose: t('Seç', 'Choose'),
  name: t('Ad', 'Name'),
  nameHint: t('Ad harfle başlar. Boşluk ve Türkçe harf kullanma, örneğin sayac ya da hiz2.', 'A name begins with a letter and has no spaces, such as count or speed2.'),
  everywhere: t('Ad programın her yerinde değişir.', 'The name changes everywhere in the program.'),
  rename: t('Adını değiştir', 'Change its name'),
  make: t('Yeni yap', 'Make a new one'),
  forgetName: t('“{}” değişkenini sil', 'Delete the variable “{}”'),
  block: t('Buraya blok koy', 'Put a block here'),
  pins: t('Pin', 'Pin'),
  pinOther: t('Başka bir pin ya da ad', 'Another pin or a name'),
  nothingThere: t('boş', 'free'),
  color: t('Renk', 'Colour'),
  lights: t('25 ışık', '25 lights'),
  lightsOn: t('{} ışık yanıyor', '{} lights on'),
  lightsHint: t('Bir ışığa bas: söner, az yanar, çok yanar.', 'Press a light: off, dim, bright.'),
  lightAt: t('{y}. sıra, {x}. ışık, parlaklık {n}', 'row {y}, light {x}, brightness {n}'),
  notes: t('Nota', 'Note'),
  point: t('Ondalık işareti', 'Point'),
  sign: t('Artı ya da eksi', 'Plus or minus'),
  rub: t('Son rakamı sil', 'Delete the last digit'),
  pad: t('Rakamlar', 'Digits'),

  // Said aloud
  done: {
    added: t('Eklendi', 'Added'),
    moved: t('Taşındı', 'Moved'),
    removed: t('Silindi', 'Deleted'),
    copied: t('Kopyalandı', 'Copied'),
    aside: t('Kenara kondu', 'Put beside the program'),
    undone: t('Geri alındı', 'Undone'),
    redone: t('Yeniden yapıldı', 'Done again'),
  },
  broken: t('Böyle olunca program çalışmaz.', 'The program would not work like this.'),
  noFurther: t('Bu blok daha ileri gidemez.', 'This block cannot go any further.'),
  noUndo: t('Geri alınacak bir şey yok.', 'There is nothing to undo.'),
  noPaste: t('Panoda blok olacak bir yazı yok.', 'There is no text in the clipboard that could be a block.'),
  lifted: t('Blok elinde', 'You hold the block'),

  // In the footer of the code window
  wrong: t('Bir blokta hata var', 'There is a mistake in a block'),
  hint: t('Bloklar ile metin aynı programdır. Bir bloğu değiştirince metinde yalnız o satır değişir.', 'Blocks and text are the same program. When you change a block, only its line changes in the text.'),
} as const;

/** The help page: short, and in the order in which a person needs it. */
export const HELP = [
  {
    title: t('Blok eklemek', 'Adding a block'),
    text: t('Raftan bir çekmece seç. Bloğa bas ya da onu programa sürükle. Araya girebileceği yerde bir boşluk açılır.', 'Choose a drawer on the shelf. Press a block, or pull it into the program. A gap opens where it can go in.'),
  },
  {
    title: t('Taşımak', 'Moving'),
    text: t('Bir bloğu sürükleyince altındakiler de gelir. Yalnız onu almak için sürüklerken Shift tuşuna bas. Dokunmatik ekranda parmağını bloğun üstünde biraz tut.', 'When you pull a block, those below it come along. Hold Shift while you pull to take only this one. On a touch screen, rest your finger on the block for a moment.'),
  },
  {
    title: t('Boşluklar', 'Blanks'),
    text: t('Yuvarlak boşluğa sayı, tırnaklı boşluğa yazı, bir köşesi sivri boşluğa “doğru ya da yanlış” gelir. Bir boşluğa basınca değerini değiştirirsin. Sürüklerken yalnız uyan boşluklar açık kalır.', 'A round blank takes a number, one with quotes takes a text, and one with a single sharp corner takes “true or false”. Press a blank to change its value. While you pull, only the blanks that fit stay open.'),
  },
  {
    title: t('Kenara koymak', 'Putting aside'),
    text: t('Bir bloğu programın dışına bırakırsan kenarda gri durur ve çalışmaz. Programa yazılmaz, yalnız bu uygulamada saklanır.', 'When you let go of a block outside of the program, it stays beside it, grey, and does not run. It is not written into the program and only kept in this app.'),
  },
  {
    title: t('Gri bloklar', 'Grey blocks'),
    text: t('Programda bloğu olmayan bir satır gri görünür. Ona basıp metin olarak değiştirebilirsin. Hiçbir şey kaybolmaz.', 'A line of the program that has no block of its own is grey. Press it to change it as text. Nothing gets lost.'),
  },
] as const;

export const KEYS_HELP: readonly { keys: readonly string[]; text: { tr: string; en: string } }[] = [
  { keys: ['↑', '↓'], text: t('Bloktan bloğa geç', 'Go from block to block') },
  { keys: ['→', '←'], text: t('Bloğun boşluklarına gir, geri çık', 'Go into the blanks of a block and back') },
  { keys: ['Enter'], text: t('Boşluğu doldur ya da buraya blok ekle', 'Fill in the blank, or add a block here') },
  { keys: ['Shift', 'Enter'], text: t('Bu bloğun altına ekle', 'Add a block below this one') },
  { keys: ['A', '…'], text: t('Bir harf yaz: rafta arar', 'Type a letter: it searches the shelf') },
  { keys: ['Alt', '↑ ↓'], text: t('Bloğu taşı', 'Move the block') },
  { keys: ['Shift', '↑ ↓'], text: t('Birkaç blok seç', 'Choose several blocks') },
  { keys: ['{MOD}', 'C X V'], text: t('Kopyala, kes, yapıştır', 'Copy, cut, paste') },
  { keys: ['{MOD}', 'D'], text: t('İkincisini yap', 'Make a second one') },
  { keys: ['{MOD}', 'Z'], text: t('Geri al', 'Undo') },
  { keys: ['Delete'], text: t('Sil', 'Delete') },
  { keys: ['+', '−'], text: t('Bloğu aç, kapat', 'Unfold and fold a block') },
  { keys: ['F9'], text: t('Program burada dursun', 'Stop the program here') },
];
