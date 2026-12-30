import { t } from './texts.ts';

/** Words for a real board on the USB cable. */
export const LINK = {
  title: t('Kartını bağla', 'Connect your board'),
  hint: t('Gerçek kartının pinlerini bu çizimde canlı gör', 'See the pins of your real board live in this drawing'),
  linked: t('Kartın bağlı', 'Board connected'),
  leave: t('Bağlantıyı kes', 'Disconnect'),
  intro: t('Kartını USB ile bilgisayara tak. Işıkları, düğmeleri ve gerilimleri bu çizimde canlı gör.', 'Plug your board into the computer with USB. See its lights, buttons and voltages live in this drawing.'),
  untried: t('Burası yeni: henüz gerçek kartta denenmedi. İlk deneyenlerden biri sensin!', 'This is new: it has not been tried with a real board yet. You are one of the first!'),

  fileTitle: t('Kütüphaneyi ekle', 'Add the library'),
  fileText: t('Sonra Arduino IDE’de şunu seç ve bu dosyayı göster. Bir kez yapman yeter.', 'Then choose this in the Arduino IDE and show it the file. Once is enough.'),
  fileMenu: t('Eskiz > Kütüphane Ekle > .ZIP Kütüphanesi Ekle...', 'Sketch > Include Library > Add .ZIP Library...'),
  fileSave: t('CoffLink.zip dosyasını kaydet', 'Save CoffLink.zip'),
  codeTitle: t('Programına ekle ve karta yükle', 'Add it to your program and upload'),
  codeText: t('İşaretli satırları kendi programına yaz, sonra programı karta yükle.', 'Write the marked lines into your own program, then upload it to the board.'),
  codeWait: t('Programında delay() varsa yerine CoffLink.delay() yaz: aynı süre bekler, çizim de canlı kalır.', 'If your program has delay(), write CoffLink.delay() in its place: it waits just as long and the drawing stays live.'),
  codeOwn: t('// senin programın', '// your program'),
  codeCopy: t('Satırları kopyala', 'Copy the lines'),
  portTitle: t('Bağlan', 'Connect'),
  portText: t('Arduino IDE’nin Seri Port Ekranı açıksa kapat. Düğmeye bas ve listeden kartını seç.', 'Close the Serial Monitor of the Arduino IDE. Press the button and choose your board in the list.'),
  portStart: t('Uno, Nano ve Mega bağlanınca programa baştan başlar. Kartın bir motor ya da röle sürüyorsa buna hazır ol.', 'An Uno, Nano or Mega starts its program again when you connect. Be ready for that if your board drives a motor or a relay.'),
  connect: t('Bağlan', 'Connect'),
  choosing: t('Listeden kartını seç...', 'Choose your board in the list...'),
  already: t('Kartın şu anda bağlı.', 'Your board is connected right now.'),
  noSerial: t(
    'Bu tarayıcı USB’deki kartlara ulaşamıyor. Coff.dev’i bilgisayarda Chrome, Edge ya da Opera ile aç. Telefonda ve Safari’de olmaz.',
    'This browser cannot reach boards on USB. Open Coff.dev on a computer with Chrome, Edge or Opera. It does not work on phones or in Safari.',
  ),

  cancelled: t(
    'Kart seçilmedi. Kartın listede yoksa başka bir USB kablosu dene: bazı kablolar yalnız şarj eder. CH340 çipli kartlar bir sürücü isteyebilir.',
    'No board was chosen. If your board is not in the list, try another USB cable: some of them only charge. Boards with a CH340 chip may need a driver.',
  ),
  busy: t('Kart seçildi ama hattı açılmadı. En olası neden: Arduino IDE’nin Seri Port Ekranı açık. Onu kapat ve yeniden dene.', 'The board was chosen, but its line did not open. Most likely the Serial Monitor of the Arduino IDE is open. Close it and try again.'),
  blocked: t('Tarayıcı USB’ye izin vermedi. Adres çubuğundaki site izinlerinden seri portlara izin ver ve yeniden dene.', 'The browser did not allow USB. Allow serial ports in the site settings next to the address and try again.'),
  gone: t('Kartın bağlantısı koptu. Kablo çıkmış olabilir.', 'The board is gone. The cable may be out.'),
  again: t('Yeniden bağlan', 'Connect again'),

  waitingShort: t('Kart bekleniyor', 'Waiting for the board'),
  waiting: t('İlk mesaj bekleniyor', 'Waiting for the first message'),
  waitingText: t('Hat açıldı. Kartın kendini tanıtması birkaç saniye sürer.', 'The line is open. It takes a few seconds until the board says who it is.'),
  steps: t('Adımları göster', 'Show the steps'),
  nothing: t(
    'Karttan hiç ses yok. En olası neden: karttaki programda CoffLink satırları yok. Satırları ekle, programı yeniden yükle. Doğru kartı seçtiğine de bak.',
    'Not a sound from the board. Most likely the program on it has no CoffLink lines. Add them and upload the program again. Also check that you chose the right board.',
  ),
  text: t(
    'Program yazı gönderiyor ama CoffLink konuşmuyor. CoffLink.begin(); ve CoffLink.update(); satırlarını ekle, programı yeniden yükle.',
    'The program sends text, but CoffLink does not talk. Add the lines CoffLink.begin(); and CoffLink.update(); and upload the program again.',
  ),
  noise: t('Gelenler okunmuyor: kart başka bir hızda konuşuyor. Programında Serial.begin(115200); yaz ve yeniden yükle.', 'What arrives cannot be read: the board talks at another speed. Write Serial.begin(115200); in your program and upload it again.'),
  newer: t('Karttaki CoffLink, bu Coff.dev’den daha yeni. Coff.dev’i yenile ya da kütüphaneyi buradan kaydet ve programı yeniden yükle.', 'The CoffLink on the board is newer than this Coff.dev. Update Coff.dev, or save the library from here and upload the program again.'),

  which: t('Masadaki hangi kart?', 'Which board on the desk?'),
  whichText: t('Bağladığın kart bunlardan hangisi? Değerleri onun pinlerinde gösterelim.', 'Which of these is the board you connected? Its pins will show the values.'),
  unnamed: t('Kart adını söylemedi.', 'The board did not say its name.'),
  says: t('Kart kendine {} diyor.', 'The board calls itself {}.'),
  noBoard: t('Bu kart masada yok. Çizimde görmek için masaya koy.', 'This board is not on the desk. Put it there to see it in the drawing.'),
  noBoardOther: t('Masada kart yok. Soldaki parçalardan kartını seç ve masaya koy.', 'There is no board on the desk. Choose yours from the parts on the left and put it there.'),
  put: t('{} koy', 'Add {}'),
  real: t('Gerçek değerler: {} kartından', 'Real values from your {}'),
  measured: t('Kartın pinleri gerçek kartından geliyor. Öteki parçaların ışığı ve tellerdeki akım bu pinlerden hesaplanıyor.', 'The pins of the board come from your real board. The light of other parts and the flow in the wires are worked out from these pins.'),
  silent: t('Karttan haber gelmiyor: son değerler duruyor', 'No news from the board: these are the last values'),
  silentText: t('Programda uzun bir delay() olabilir. Yerine CoffLink.delay() yaz: çizim beklerken de canlı kalır.', 'The program may be in a long delay(). Write CoffLink.delay() in its place: the drawing then stays live.'),
  noSimulation: t('Gerçek kartın bağlı: çizim onun değerlerini gösteriyor. Elektriği burada vermek için önce bağlantıyı kes.', 'Your real board is connected and the drawing shows its values. Disconnect it first to switch the power on here.'),

  monitor: t('Kartının yazdıkları', 'What your board writes'),
  monitorEmpty: t('Kartının Serial.print ile yazdıkları burada görünür.', 'What your board writes with Serial.print shows up here.'),
};
