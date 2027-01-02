import type { Text } from '@coff/catalog';
import { t } from './texts.ts';

/** Words of the engine that ties a program to the circuit: the lists behind @ and #, the labels behind pins and what does not fit. */

/** "9. pin" and "A0 pini" with their endings. */
const trPin = (word: string, plain: string, named: string): string => (/^\d+$/.test(word) ? `${word}. pin${plain}` : `${word} pin${named}`);
const pinIs = (w: string) => trPin(w, '', 'i');
const thePin = (w: string) => trPin(w, 'i', 'ini');
const onPin = (w: string) => trPin(w, 'de', 'inde');
const toPin = (w: string) => trPin(w, 'e', 'ine');
const ofPin = (w: string) => trPin(w, 'in', 'inin');
/** "pin 9", "pin A0". On a micro:bit the name begins with the word: "pin0". */
const enPin = (w: string) => (/^pin/.test(w) ? w : `pin ${w}`);
const EnPin = (w: string) => (/^pin/.test(w) ? w : `Pin ${w}`);

const andTr = (list: readonly string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ve ${list.at(-1)}`);
const andEn = (list: readonly string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);
const orTr = (list: readonly string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} ya da ${list.at(-1)}`);
const orEn = (list: readonly string[]) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} or ${list.at(-1)}`);

const does: Record<string, Text> = {
  pwm: t('gücü ayarlayamaz (PWM yok), yalnız açar ve kapatır', 'cannot set how strong a signal is (it has no PWM), it only switches on and off'),
  analog: t('gerilim ölçemez', 'cannot measure a voltage'),
  touch: t('dokunma hissetmez', 'cannot feel a touch'),
  interrupt: t('programı bölemez (kesme yok)', 'cannot interrupt the program'),
  dac: t('ayarlı gerilim veremez', 'cannot give a voltage in between'),
  out: t('yalnız dinler, sinyal veremez', 'only listens, it cannot send a signal'),
  sda: t('I2C hattının SDA kablosu olamaz', 'cannot be SDA of the I2C bus'),
  scl: t('I2C hattının SCL kablosu olamaz', 'cannot be SCL of the I2C bus'),
};

export const CHECK = {
  write: (word: string) => t(`${word} yaz`, `Write ${word}`),
  writeAll: (word: string, n: number) => t(`${n} yerde ${word} yaz`, `Write ${word} in ${n} places`),
  written: (n: string, word: string) => t(`Programdaki ${n}, bu kartta ${pinIs(word)}dir.`, `The ${n} in the program is ${enPin(word)} of this board.`),
  order: (call: string) => t(`Değerler ters yazılmış, önce pin gelir: ${call}.`, `The values are the wrong way round, the pin comes first: ${call}.`),
  turnRound: t('Yerlerini değiştir', 'Swap them'),
  empty: (word: string, part: Text, other: string) => t(`Program ${thePin(word)} kullanıyor ama orada bir şey bağlı değil. ${part.tr} ${onPin(other)}.`, `The program uses ${enPin(word)}, but nothing is connected there. ${part.en}: ${enPin(other)}.`),
  taken: (word: string, there: Text, part: Text, other: string) => t(`${onPin(word)} ${there.tr} var. ${part.tr} ${onPin(other)}.`, `${there.en} is on ${enPin(word)}. ${part.en}: ${enPin(other)}.`),
  swapped: (a: Text, aPin: string, b: Text, bPin: string) => t(`İki pin yer değiştirmiş. ${a.tr}: ${pinIs(aPin)}. ${b.tr}: ${pinIs(bPin)}.`, `Two pins have changed places. ${a.en}: ${enPin(aPin)}. ${b.en}: ${enPin(bPin)}.`),
  swap: (a: string, b: string) => t(`${a} ile ${b} yer değiştirsin`, `Swap ${a} and ${b}`),
  move: (other: string, can: string, to: string) => t(`${pinIs(other)} ${does[can]!.tr}, kabloyu ${toPin(to)} tak.`, `${EnPin(other)} ${does[can]!.en}, so put the wire into ${enPin(to)}.`),
  twice: (word: string, part: Text, other: string) => t(`${pinIs(word)} iki şey için yazılmış. Açıkta kalan bir uç var: ${part.tr}, ${pinIs(other)}.`, `${EnPin(word)} is written for two things. This one is left out: ${part.en}, ${enPin(other)}.`),
  writeFirst: (word: string) => t(`Birincisine ${word} yaz`, `Write ${word} for the first one`),
  writeSecond: (word: string) => t(`İkincisine ${word} yaz`, `Write ${word} for the second one`),
  loose: (word: string, part: Text, pin: Text) => t(`Program ${onPin(word)} şunu arıyor: ${part.tr}. Ama onun ${pin.tr} ucuna kablo takılı değil. Oradan ${toPin(word)} bir kablo çek.`, `The program looks for this on ${enPin(word)}: ${part.en}. But no wire is on its ${pin.en} pin. Run one from there to ${enPin(word)}.`),
  none: (word: string, near: readonly string[]) => t(`Bu kartta ${word} diye bir pin yok. En yakınları: ${andTr(near)}.`, `This board has no ${enPin(word)}. The nearest are ${andEn(near)}.`),
  lightName: t('Bu kartın ışığı 25. pinde değil, WiFi çipinde. Programda pin numarası yerine adı yazılır.', 'The light of this board is not on pin 25 but on the WiFi chip. A program writes its name in place of a number.'),
  cannot: (word: string, can: string, others: readonly string[]) => t(`${pinIs(word)} ${does[can]!.tr}.${others.length ? ` Bunu yapan pinler: ${orTr(others)}.` : ''}`, `${EnPin(word)} ${does[can]!.en}.${others.length ? ` Pins that do it: ${orEn(others)}.` : ''}`),
  andWire: t(' Kabloyu da oraya tak.', ' Move the wire there too.'),
  memory: (word: string, other: string | undefined) => t(`${pinIs(word)} kartın kendi belleğine bağlı. Kullanırsan program çalışmaz.${other ? ` Onun yerine ${toPin(other)} geç.` : ''}`, `${EnPin(word)} belongs to the memory of the board. The program stops when you use it.${other ? ` Take ${enPin(other)} instead.` : ''}`),
  wifi: (word: string, others: readonly string[]) => t(`WiFi açıkken ${pinIs(word)} gerilim ölçemez. Ölçebilenler: ${orTr(others)}.`, `${EnPin(word)} cannot measure while WiFi is on. These can: ${orEn(others)}.`),
  noMode: (word: string) => t(`Program ${toPin(word)} sinyal veriyor ama onu hiç çıkış yapmamış. setup() içine pinMode ekle.`, `The program sends a signal to ${enPin(word)} but never makes it an output. Add pinMode to setup().`),
  asInput: (word: string, mode: string) => t(`Program ${toPin(word)} sinyal veriyor, burada ise onu giriş yapıyor. ${mode} yerine OUTPUT yaz.`, `The program sends a signal to ${enPin(word)}, but makes it an input here. Write OUTPUT instead of ${mode}.`),
  asInputPython: (word: string, part: Text) => t(`${onPin(word)} ${part.tr} var, ona sinyal vermek için Pin.OUT gerekir.`, `${part.en} is on ${enPin(word)}. It takes Pin.OUT to send it a signal.`),
  asOutput: (word: string, part: Text, mode: string) => t(`${part.tr} ${onPin(word)} ve program onu okuyor. Burada ise pin çıkış olmuş. Onun yerine ${mode} yaz.`, `${part.en} is on ${enPin(word)} and the program reads it, but here the pin is an output. Write ${mode} instead.`),
  add: (what: string) => t(`${what} ekle`, `Add ${what}`),
  floating: (word: string) => t(`Düğmeye basılmayınca ${ofPin(word)} değeri belli değil, rastgele 0 ya da 1 okunur.`, `While nobody presses the button, ${enPin(word)} has no clear value and reads 0 or 1 at random.`),
  pullUp: t(' INPUT_PULLUP yaz ya da pinle artı arasına 10 kΩ direnç koy.', ' Write INPUT_PULLUP, or put a resistor of 10 kΩ between the pin and plus.'),
  pullUpPython: t(' Pin.PULL_UP ekle ya da pinle artı arasına 10 kΩ direnç koy.', ' Add Pin.PULL_UP, or put a resistor of 10 kΩ between the pin and plus.'),
  turnButton: t(' INPUT yazıp pinle GND arasına 10 kΩ direnç koy ya da düğmenin öbür ucunu artıdan alıp GND\'ye bağla.', ' Write INPUT and put a resistor of 10 kΩ between the pin and GND, or move the other side of the button from plus to GND.'),
  pullUpInstead: t(' Onun yerine Pin.PULL_UP yaz.', ' Write Pin.PULL_UP instead.'),
  pullDown: (way: string | undefined) => (way ? t(` ${way} yaz ya da pinle GND arasına 10 kΩ direnç koy.`, ` Write ${way}, or put a resistor of 10 kΩ between the pin and GND.`) : t(' Pinle GND arasına 10 kΩ direnç koy ya da düğmenin öbür ucunu GND\'ye bağlayıp INPUT_PULLUP yaz.', ' Put a resistor of 10 kΩ between the pin and GND, or wire the button to GND and write INPUT_PULLUP.')),
  noInside: t(' Bu pinin içinde direnç yok: pinle artı arasına 10 kΩ direnç koy.', ' This pin has no resistor inside: put one of 10 kΩ between the pin and plus.'),
  noInsideDown: t(' Bu pinin içinde direnç yok: pinle GND arasına 10 kΩ direnç koy.', ' This pin has no resistor inside: put one of 10 kΩ between the pin and GND.'),
  always: (word: string, mode: string) => t(`Düğme basılınca ${thePin(word)} artıya bağlıyor, ${mode} da onu zaten artıda tutuyor. Bu yüzden hep 1 okunur.`, `The button joins ${enPin(word)} with plus, and ${mode} holds it at plus already. So it always reads 1.`),
  never: (word: string, mode: string) => t(`Düğme basılınca ${thePin(word)} GND'ye bağlıyor, ${mode} da onu zaten orada tutuyor. Bu yüzden hep 0 okunur.`, `The button joins ${enPin(word)} with GND, and ${mode} holds it there already. So it always reads 0.`),
  address: (asked: string, part: Text, real: string) => t(`Program I2C hattında ${asked} adresini arıyor. ${part.tr} ${real} adresinde.`, `The program calls the I2C address ${asked}. ${part.en}: address ${real}.`),
  bus: (part: Text, sda: string, scl: string, ownSda: string, ownScl: string) => t(`${part.tr} şu pinlere bağlı: SDA ${sda}, SCL ${scl}. Program ise SDA için ${ownSda}, SCL için ${ownScl} pinini kullanıyor.`, `${part.en} is wired to these pins: SDA ${sda}, SCL ${scl}. The program uses ${ownSda} for SDA and ${ownScl} for SCL.`),
  busSwapped: (part: Text) => t(`SDA ve SCL kabloları yer değiştirmiş: ${part.tr}.`, `The wires SDA and SCL have changed places: ${part.en}.`),
  busWire: (sda: string, scl: string) => t(` Kabloları değiştir: SDA ${toPin(sda)}, SCL ${toPin(scl)}.`, ` Change the wires: SDA goes to ${enPin(sda)}, SCL to ${enPin(scl)}.`),
};

export const LIST = {
  wired: t('Bir şey bağlı', 'Something is connected'),
  fitting: t('Bu iş için', 'For this job'),
  own: t('Kartın üstünde', 'On the board'),
  free: t('Boş pinler', 'Free pins'),
  others: t('Bu işe uymaz', 'Not for this job'),
  desk: t('Masadaki parçalar', 'Parts on the desk'),
  ready: t('Hazır bloklar', 'Ready blocks'),
  more: t('Öteki komutları', 'Its other commands'),
  itsPin: (name: Text): Text => t(`${name.tr} ucunun pini`, `the pin of its ${name.en}`),
  onlyReady: t('yalnız hazırla', 'only make it ready'),
  block: t('hazır blok', 'ready block'),
  empty: t('boş', 'free'),
  plain: t('0 ya da 1', '0 or 1'),
  careful: t('dikkat', 'careful'),
  named: (name: string) => t(`Programdaki adı ${name}. Seçince bu ad yazılır.`, `The program calls it ${name}. That name is written.`),
  can: { pwm: t('PWM', 'PWM'), analog: t('analog', 'analog'), touch: t('dokunma', 'touch'), interrupt: t('kesme', 'interrupt'), dac: t('DAC', 'DAC'), sda: t('SDA', 'SDA'), scl: t('SCL', 'SCL') } as Record<string, Text>,
  onlyIn: t('yalnız giriş', 'input only'),
  memory: t('belleğin pini', 'used by the memory'),
  cannot: (can: string) => does[can],
  notWired: t('kablosu yok', 'no wire'),
  boardLight: t('Karttaki ışık', 'Light on the board'),
  boardLightAt: (key: string): Text => t(`Karttaki ${key} ışığı`, `Light ${key} on the board`),
  boardColor: t('Karttaki renkli ışık', 'Colour light on the board'),
  boardButton: t('Karttaki düğme', 'Button on the board'),
  boardKey: (key: string): Text => t(`Karttaki ${key} düğmesi`, `Button ${key} on the board`),
  boardPower: t('Karttaki güç düğmesi', 'Power button on the board'),
  boardTouch: t('Karttaki dokunmatik cam', 'Touch glass on the board'),
  /** The list has room for four. */
  onPins: (pins: readonly string[]): Text => {
    if (pins.length > 4) return t(`${pins.slice(0, 4).join(', ')} … pinleri`, `pins ${pins.slice(0, 4).join(', ')} …`);
    const front = pins.slice(0, -1).join(', '), last = pins.at(-1)!;
    return t(`${front} ve ${last}${/^\d+$/.test(last) ? '. pinler' : ' pinleri'}`, `pins ${front} and ${last}`);
  },
  onPin: (word: string) => t(pinIs(word), `${enPin(word)}`),
  adds: (what: readonly string[]) => t(`Eksik olanlar da eklenir:\n${what.join('\n')}`, `What is missing is added too:\n${what.join('\n')}`),
  missingWire: (wires: readonly (readonly [string, string])[]) => t(`Eksik kablo: ${wires.map(([a, b]) => `${a} → ${b}`).join(', ')}.`, `Missing wire: ${wires.map(([a, b]) => `${a} → ${b}`).join(', ')}.`),
};

/** What a line does, in the list behind @. */
export const ACTS = {
  on: t('yak', 'switch on'),
  off: t('söndür', 'switch off'),
  toggle: t('tersine çevir', 'change it over'),
  change: t('açıksa kapat, kapalıysa aç', 'change it over'),
  blink: t('bir kez yanıp sönsün', 'blink once'),
  half: t('yarım parlaklık', 'half as bright'),
  color: t('renk ver: kırmızı, yeşil, mavi', 'give it a colour: red, green, blue'),
  open: t('aç', 'switch on'),
  close: t('kapat', 'switch off'),
  halfPower: t('yarım güç', 'half power'),
  beep: t('kısa bir bip', 'a short beep'),
  sound: t('ses çıkar', 'make a sound'),
  silence: t('sustur', 'be silent'),
  tone: t('bir nota çal', 'play a note'),
  toneTime: t('0,2 saniye nota çal', 'play a note for 0.2 seconds'),
  loudness: t('ses düzeyini ayarla', 'set how loud it is'),
  loud: t('sesin ne kadar yüksek olduğunu oku', 'read how loud it is around the board'),
  turnTo: t('90 dereceye dön', 'turn to 90 degrees'),
  channel: t('0 numaralı çıkıştaki servoyu ortaya getir', 'turn the servo on output 0 to the middle'),
  sweep: t('yavaşça baştan sona dön', 'turn slowly from end to end'),
  angle: t('hangi açıda', 'the angle it stands at'),
  whenPressed: t('basılınca', 'when pressed'),
  pressed: t('basılı mı', 'is it pressed'),
  whenHeld: t('bir saniye basılı tutulunca', 'when held for a second'),
  whenTouched: t('cama dokununca', 'when somebody touches the glass'),
  touched: t('dokunuluyor mu', 'does somebody touch it'),
  whenSensed: t('algılayınca', 'when it senses something'),
  sensed: t('algılıyor mu', 'does it sense something'),
  read: t('oku', 'read it'),
  readValue: t('oku: 0 ile {} arası', 'read it: 0 to {}'),
  percent: t('yüzde olarak oku', 'read it as a percentage'),
  distance: t('kaç santimetre uzakta', 'how many centimetres away'),
  near: t('20 santimetreden yakınsa', 'when closer than 20 centimetres'),
  temperature: t('sıcaklığı oku', 'read the temperature'),
  humidity: t('nemi oku', 'read the humidity'),
  pressure: t('hava basıncını oku', 'read the air pressure'),
  light: t('ışığı oku', 'read the light'),
  motion: t('ivmeyi oku', 'read the acceleration'),
  write: t('yazı yaz', 'write words'),
  writeNumber: t('sayı göster', 'show a number'),
  clear: t('ekranı sil', 'clear the screen'),
  dot: t('bir noktayı yak', 'light one dot'),
  circle: t('daire çiz', 'draw a circle'),
  colors: t('kırmızı, yeşil ve mavi değerlerini oku', 'read the red, green and blue values'),
  eight: t('sekiz çıkışı birden ayarla', 'set all eight outputs at once'),
  letter: t('gelen harfi oku', 'read the letter that arrives'),
  send: t('yazı yolla', 'send words'),
  pixel: t('ilk ışığa renk ver', 'give the first light a colour'),
  dark: t('hepsini söndür', 'switch all of them off'),
  turn: t('çeyrek tur dön', 'a quarter turn'),
  back: t('ters yöne çeyrek tur', 'a quarter turn the other way'),
  steps: t('200 adım at', 'take 200 steps'),
  stepsBack: t('ters yöne 200 adım at', 'take 200 steps the other way'),
  forward: t('ileri dön', 'turn forwards'),
  backward: t('geri dön', 'turn backwards'),
  stop: t('dur', 'stop'),
  relayOn: (n: number) => t(`${n}. röleyi çek`, `switch relay ${n} on`),
  relayOff: (n: number) => t(`${n}. röleyi bırak`, `switch relay ${n} off`),
  key: t('basılan tuşu al', 'take the key that is pressed'),
  remote: t('kumandadan tuş gelince', 'when a key of the remote arrives'),
  hour: t('saati oku', 'read the time'),
  setHour: t('saati 12:30 yap', 'set the clock to 12:30'),
  weight: t('ağırlığı oku', 'read the weight'),
  card: t('kart gelince', 'when a card arrives'),
  position: t('ne kadar döndüğünü oku', 'read how far it was turned'),
  gas: t('gaz direncini oku, kirli havada düşer', 'read the gas resistance, it falls in bad air'),
  co2: t('havadaki karbondioksiti oku (ppm)', 'read the carbon dioxide in the air (ppm)'),
  quality: t('hava kalitesini oku: 1 temiz, 5 kirli', 'read the air quality: 1 is clean, 5 is bad'),
  vocIndex: t('havadaki buharı oku: 100 normal, 500 çok', 'read the vapours in the air: 100 is normal, 500 is a lot'),
  vapour: t('havadaki buharı oku (TVOC)', 'read the vapours in the air (TVOC)'),
  dust: t('havadaki ince tozu oku (PM2,5)', 'read the fine dust in the air (PM2.5)'),
  farHeat: t('karşısındakinin sıcaklığını oku', 'read how warm the thing in front of it is'),
  airHeat: t('kendi sıcaklığını oku', 'read how warm it is itself'),
  warmest: t('en sıcak noktayı bul', 'find the warmest point'),
  uv: t('morötesi ışığı oku', 'read the ultraviolet light'),
  redLight: t('kırmızı ışığı oku', 'read the red light'),
  handUp: t('el yukarı gidince', 'when a hand moves up'),
  howNear: t('ne kadar yakın: 0 uzak, 255 dibinde', 'how near something is: 0 far, 255 right in front'),
  finger: t('parmaktan dönen ışığı oku', 'read the light that comes back from a finger'),
  shaken: t('sallanınca', 'when it is shaken'),
  spin: t('ne hızla döndüğünü oku', 'read how fast it turns'),
  heading: t('hangi yöne baktığını oku (derece)', 'read which way it points (degrees)'),
  turned: t('kaç derece döndüğünü oku', 'read how many degrees it was turned'),
  padTouched: t('0 numaralı uca dokununca', 'when pad 0 is touched'),
  volts: t('0 numaralı girişteki gerilimi oku (V)', 'read the voltage on input 0 (V)'),
  number: t('0 numaralı girişi sayı olarak oku', 'read input 0 as a number'),
  current: t('akımı oku (mA)', 'read the current (mA)'),
  voltage: t('gerilimi oku (V)', 'read the voltage (V)'),
  power: t('gücü oku (mW)', 'read the power (mW)'),
  halfVolts: t('çıkışa yarım gerilim ver', 'put half of the voltage on the output'),
  sine: t('saniyede 1000 dalga üret', 'make 1000 waves a second'),
  outOn: t('0 numaralı ucu aç', 'switch pin 0 on'),
  outOff: t('0 numaralı ucu kapat', 'switch pin 0 off'),
  readIn: t('1 numaralı ucu oku', 'read pin 1'),
  branch: t('0 numaralı kolu seç', 'choose branch 0'),
  keep: t('42 sayısını sakla', 'keep the number 42'),
  recall: t('saklanan sayıyı oku', 'read the number that was kept'),
  writeFile: t('karta bir satır yaz', 'write a line to the card'),
  readFile: t('karttaki yazıyı göster', 'show what is on the card'),
  playFile: t('1 numaralı sesi çal', 'play sound number 1'),
  stopFile: t('sesi durdur', 'stop the sound'),
  louder: t('sesi biraz aç', 'a little louder'),
  place: t('bulunduğu yeri oku', 'read the place where it is'),
  take: t('gelen sayıyı al', 'take the number that arrives'),
  give: t('sayı yolla', 'send a number'),
  hear: t('gelen yazıyı al', 'take the words that arrive'),
  keys: t('basılan düğmeleri oku', 'read the buttons that are pressed'),
  middle: t('ortaya getir', 'move it to the middle'),
  eightIn: t('sekiz girişi birden oku', 'read all eight inputs at once'),
  pin: (name: string, act: Text) => t(`${name}: ${act.tr}`, `${name}: ${act.en}`),
};

export const COMMENTS = {
  angle: t('0 ile 180 derece arası', 'from 0 to 180 degrees'),
  sound: t('Sesin gidip dönmesi', 'The sound goes there and comes back'),
};

/** Drawing is the same on every display, only the names of the colours differ. */
const drawing = (white: string): [string, Text, string?][] => [
  [`$.drawLine(0, 0, 60, 30, ${white});`, t('çizgi çiz', 'draw a line')],
  [`$.drawRect(10, 10, 40, 20, ${white});`, t('boş dikdörtgen çiz', 'draw the outline of a rectangle')],
  [`$.fillRect(10, 10, 40, 20, ${white});`, t('dolu dikdörtgen çiz', 'draw a filled rectangle')],
  [`$.drawPixel(5, 5, ${white});`, t('tek nokta koy', 'put a single dot')],
  ['$.setTextSize(2);', t('yazıyı iki kat büyüt', 'make letters twice as large')],
  ['$.setRotation(1);', t('resmi çeyrek tur döndür', 'turn the picture by a quarter')],
];
const showIt: [string, Text] = ['$.display();', t('çizilenleri ekranda göster', 'show on the display what was drawn')];
const words: [string, Text, string?][] = [
  ['$.blink();', t('imleç yanıp sönsün', 'let the cursor blink')],
  ['$.scrollDisplayLeft();', t('yazıyı bir adım sola kaydır', 'move the text one step to the left')],
  ['$.noDisplay();', t('yazıyı gizle', 'hide the text')],
  ['$.display();', t('gizlenen yazıyı geri getir', 'bring the hidden text back')],
];
const listens: [string, Text, string?] = ["$.readStringUntil('\\n')", t('satır sonuna kadar oku', 'read until the line ends'), 'String words'];

/** What else the objects of a program can do: the command with `$` for the object, what it does, and the variable that takes its value. */
export const MORE: Record<string, [code: string, does: Text, into?: string][]> = {
  Servo: [
    ['$.writeMicroseconds(1500);', t('süreyle ortaya getir', 'middle, by signal length')],
    ['$.attached()', t('pine bağlı mı', 'does it have a pin'), 'bool ready'],
    ['$.detach();', t('bırak, elle döner', 'let go of the arm')],
  ],
  DHT: [
    ['$.readTemperature(true)', t('sıcaklığı Fahrenheit olarak oku', 'read the temperature in Fahrenheit'), 'float fahrenheit'],
    ['$.computeHeatIndex(false)', t('nemle birlikte kaç derece hissedilir', 'how warm it feels, with the humidity'), 'float feels'],
  ],
  DallasTemperature: [
    ['$.getDeviceCount()', t('hatta kaç sensör var', 'how many sensors are on the wire'), 'int sensors'],
    ['$.setResolution(12);', t('en ince ölçü: 0,0625 derece', 'the finest steps: 0.0625 degrees')],
  ],
  Adafruit_NeoPixel: [
    ['$.setBrightness(40);', t('parlaklığı ayarla: 0 ile 255 arası', 'set the brightness: 0 to 255')],
    ['$.rainbow();', t('gökkuşağı renkleri ver', 'give them the colours of a rainbow')],
    ['$.show();', t('verilen renkleri göster', 'show the colours that were given')],
    ['$.numPixels()', t('kaç ışık var', 'how many lights there are'), 'int count'],
  ],
  Adafruit_DotStar: [
    ['$.setBrightness(40);', t('parlaklığı ayarla: 0 ile 255 arası', 'set the brightness: 0 to 255')],
    ['$.numPixels()', t('kaç ışık var', 'how many lights there are'), 'int count'],
  ],
  FastLED: [
    ['$.setBrightness(60);', t('parlaklığı ayarla: 0 ile 255 arası', 'set the brightness: 0 to 255')],
    ['$.show();', t('verilen renkleri göster', 'show the colours that were given')],
  ],
  TM1637Display: [
    ['$.showNumberDecEx(1230, 0b01000000, true);', t('iki noktayla göster: 12:30', 'show it with a colon: 12:30')],
    ['$.setBrightness(2);', t('parlaklığı ayarla: 0 ile 7 arası', 'set the brightness: 0 to 7')],
  ],
  LedControl: [
    ['$.setRow(0, 2, 0b00111100);', t('bir satırın sekiz noktasını ver', 'set the eight dots of one row')],
    ['$.setIntensity(0, 8);', t('parlaklığı ayarla: 0 ile 15 arası', 'set the brightness: 0 to 15')],
    ['$.shutdown(0, true);', t('ekranı kapat', 'switch the display off')],
  ],
  LiquidCrystal: words,
  LiquidCrystal_I2C: [['$.noBacklight();', t('arka ışığı söndür', 'switch the light behind it off')], ['$.backlight();', t('arka ışığı yak', 'switch the light behind it on')], ...words],
  Adafruit_SSD1306: [showIt, ...drawing('SSD1306_WHITE')],
  Adafruit_SH1106G: [showIt, ...drawing('SH110X_WHITE')],
  Adafruit_SH1107: [showIt, ...drawing('SH110X_WHITE')],
  Adafruit_SSD1327: [showIt, ...drawing('SSD1327_WHITE')],
  Adafruit_PCD8544: [showIt, ...drawing('BLACK')],
  Adafruit_ST7789: drawing('ST77XX_CYAN'),
  Adafruit_ST7735: drawing('ST77XX_CYAN'),
  Adafruit_ILI9341: drawing('ILI9341_CYAN'),
  Adafruit_GC9A01A: drawing('GC9A01A_CYAN'),
  Arduino_ST7789: drawing('RGB565_CYAN'),
  TFT_eSPI: drawing('TFT_CYAN'),
  M5GFX: [['$.setBrightness(100);', t('parlaklığı ayarla: 0 ile 255 arası', 'set the brightness: 0 to 255')], ...drawing('CYAN')],
  Adafruit_BME280: [['$.readAltitude(1013.25)', t('kaç metre yüksekte', 'how many metres high'), 'float altitude']],
  Adafruit_BMP280: [['$.readAltitude(1013.25)', t('kaç metre yüksekte', 'how many metres high'), 'float altitude']],
  Adafruit_SHT31: [['$.heater(true);', t('içindeki ısıtıcıyı aç', 'switch its own heater on')]],
  Adafruit_MPU6050: [
    ['$.setAccelerometerRange(MPU6050_RANGE_8_G);', t('daha sert sallanmayı da ölç', 'measure stronger shakes too')],
    ['$.setGyroRange(MPU6050_RANGE_500_DEG);', t('daha hızlı dönüşü de ölç', 'measure faster turns too')],
  ],
  RTC_DS3231: [
    ['$.getTemperature()', t('saatin içindeki sıcaklığı oku', 'read the temperature inside of the clock'), 'float temperature'],
    ['$.lostPower()', t('pili bitmiş mi', 'did its battery run out'), 'bool lost'],
  ],
  RTC_DS1307: [['$.isrunning()', t('saat işliyor mu', 'is the clock running'), 'bool running']],
  HX711: [
    ['$.tare();', t('şimdiki ağırlığı sıfır say', 'count the weight of now as zero')],
    ['$.set_scale(420.0);', t('bir gram kaç adım, onu söyle', 'say how many steps one gram is')],
    ['$.is_ready()', t('yeni ölçüm hazır mı', 'is there a new reading'), 'bool ready'],
  ],
  MFRC522: [
    ['$.PICC_HaltA();', t('bu kartla işi bitir', 'be done with this card')],
    ['$.PCD_DumpVersionToSerial();', t('okuyucunun sürümünü yaz', 'print the version of the reader')],
  ],
  Encoder: [
    ['$.write(0);', t('sıfırdan saymaya başla', 'begin to count from zero')],
    ['$.readAndReset()', t('oku ve sıfırla', 'read it and begin from zero'), 'long steps'],
  ],
  Keypad: [
    ['$.waitForKey()', t('bir tuşa basılana kadar bekle', 'wait until a key is pressed'), 'char pressed'],
    ['$.setDebounceTime(20);', t('titreyen tuşları yok say: 20 ms', 'ignore keys that tremble: 20 ms')],
  ],
  AccelStepper: [
    ['$.moveTo(200);', t('200. adıma git', 'go to step 200')],
    ['$.run();', t('sırası geldiyse bir adım at', 'take one step when it is time')],
    ['$.currentPosition()', t('kaçıncı adımda', 'the step where it stands'), 'long position'],
    ['$.distanceToGo()', t('kaç adım kaldı', 'how many steps are left'), 'long left'],
    ['$.setMaxSpeed(800);', t('en yüksek hızı ayarla', 'set the highest speed')],
    ['$.stop();', t('yavaşlayıp dur', 'slow down and stop')],
  ],
  Stepper: [['$.setSpeed(12);', t('hızı ayarla: dakikada 12 tur', 'set the speed: 12 turns a minute')]],
  SoftwareSerial: [listens],
  HardwareSerial: [listens],
  Adafruit_PWMServoDriver: [['$.setPWM(0, 0, 307);', t('0 numaralı çıkışın sinyalini ver', 'give the signal of output 0')]],
  DFRobotDFPlayerMini: [
    ['$.next();', t('sonraki sesi çal', 'play the next sound')],
    ['$.volume(20);', t('sesi ayarla: 0 ile 30 arası', 'set the volume: 0 to 30')],
  ],
  // MicroPython
  RotaryIRQ: [['$.reset()', t('sıfırdan saymaya başla', 'begin to count from zero')]],
  Matrix8x8: [
    ['$.brightness(8)', t('parlaklığı ayarla: 0 ile 15 arası', 'set the brightness: 0 to 15')],
    ['$.text("A", 0, 0, 1)', t('bir harf çiz', 'draw a letter')],
  ],
  SSD1306_I2C: [
    ['$.show()', t('çizilenleri ekranda göster', 'show on the display what was drawn')],
    ['$.line(0, 0, 60, 30, 1)', t('çizgi çiz', 'draw a line')],
    ['$.rect(10, 10, 40, 20, 1)', t('boş dikdörtgen çiz', 'draw the outline of a rectangle')],
    ['$.fill_rect(10, 10, 40, 20, 1)', t('dolu dikdörtgen çiz', 'draw a filled rectangle')],
    ['$.pixel(5, 5, 1)', t('tek nokta koy', 'put a single dot')],
    ['$.contrast(60)', t('parlaklığı ayarla: 0 ile 255 arası', 'set the brightness: 0 to 255')],
    ['$.invert(1)', t('siyahla beyazı değiştir', 'swap black and white')],
  ],
  I2cLcd: [
    ['$.backlight_off()', t('arka ışığı söndür', 'switch the light behind it off')],
    ['$.backlight_on()', t('arka ışığı yak', 'switch the light behind it on')],
    ['$.blink_cursor_on()', t('imleç yanıp sönsün', 'let the cursor blink')],
  ],
};
