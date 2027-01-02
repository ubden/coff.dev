import { propOf, type PropValues } from './props.ts';
import type { Item, Limit, Pin, PinLimitName, Text } from './types.ts';

export interface LimitInfo {
  unit: string;
  label: Text;
  /** One plain sentence for somebody who sees the word for the first time. */
  plain: Text;
}

/** The only names allowed in "limits". The unit is fixed so values can be compared. */
export const LIMITS = {
  supplyVoltsMin: {
    unit: 'V',
    label: { tr: 'En az besleme gerilimi', en: 'Lowest supply voltage' },
    plain: { tr: 'Bundan azı verilirse çalışması beklenmez.', en: 'Below this it is not expected to work.' },
  },
  supplyVoltsMax: {
    unit: 'V',
    label: { tr: 'En çok besleme gerilimi', en: 'Highest supply voltage' },
    plain: { tr: 'Bundan fazlası parçayı bozabilir.', en: 'More than this can damage it.' },
  },
  supplyMilliamps: {
    unit: 'mA',
    label: { tr: 'Çektiği akım', en: 'Current it draws' },
    plain: { tr: 'Çalışırken kaynaktan çektiği akım.', en: 'Current it takes from the supply while working.' },
  },
  supplyMilliampsPeak: {
    unit: 'mA',
    label: { tr: 'Kısa süreli en yüksek akım', en: 'Short peak current' },
    plain: { tr: 'Kaynak bu akımı da verebilmeli.', en: 'The supply must be able to deliver this too.' },
  },
  sleepMilliamps: {
    unit: 'mA',
    label: { tr: 'Derin uykuda çektiği akım', en: 'Current in deep sleep' },
    plain: { tr: 'Bütün kartın, çipi derin uykudayken çektiği akım. Pilin ne kadar dayanacağını çoğunlukla bu belirler.', en: 'What the whole board takes while its chip is in deep sleep. It mostly decides how long a battery lasts.' },
  },
  railMilliampsMax: {
    unit: 'mA',
    label: { tr: 'Dışarı verebileceği akım', en: 'Current it can supply' },
    plain: { tr: 'Güç pininden bağlı parçalara giden toplam akım bunu geçmemeli.', en: 'Everything fed from the power pin together must stay below this.' },
  },
  logicVolts: {
    unit: 'V',
    label: { tr: 'Sinyal gerilimi', en: 'Signal voltage' },
    plain: { tr: 'Pin "1" olduğunda çıkan gerilim.', en: 'Voltage on a pin that is "1".' },
  },
  outputVoltsMax: {
    unit: 'V',
    label: { tr: 'Çıkışın ulaştığı en yüksek gerilim', en: 'Highest voltage the output reaches' },
    plain: { tr: 'Ölçülen değer ne olursa olsun çıkış bunun üstüne çıkmaz.', en: 'Whatever it measures, the output stays below this.' },
  },
  ioVoltsMax: {
    unit: 'V',
    label: { tr: 'Pine verilebilecek en çok gerilim', en: 'Highest voltage on a pin' },
    plain: { tr: 'Pine bundan fazlası gelirse çip bozulabilir.', en: 'More than this on a pin can damage the chip.' },
  },
  inputHighVoltsMin: {
    unit: 'V',
    label: { tr: '"1" sayılan en az gerilim', en: 'Lowest voltage read as "1"' },
    plain: { tr: 'Sinyal bunun altındaysa "1" olarak okunmayabilir.', en: 'A lower signal may not be read as "1".' },
  },
  ioMilliampsMax: {
    unit: 'mA',
    label: { tr: 'Bir pinden en çok akım', en: 'Most current from one pin' },
    plain: { tr: 'Bu değere yaklaşma; devreni önerilen akıma göre kur.', en: 'Stay well below this; plan with the recommended current.' },
  },
  ioMilliampsSafe: {
    unit: 'mA',
    label: { tr: 'Bir pinden önerilen akım', en: 'Recommended current from one pin' },
    plain: { tr: 'Rahatça kullanabileceğin akım.', en: 'Current you can use without worry.' },
  },
  ioMilliampsUp: {
    unit: 'mA',
    label: { tr: 'Pin 1 iken verebileceği akım', en: 'Current a pin gives while it is 1' },
    plain: { tr: 'Bu çip GND yönünde güçlü, artı yönünde zayıftır. LED\'i artı ile pin arasına bağla.', en: 'This chip is strong towards GND and weak towards plus. Connect an LED between plus and the pin.' },
  },
  ioMilliampsTotal: {
    unit: 'mA',
    label: { tr: 'Bütün pinlerden toplam akım', en: 'Current of all pins together' },
    plain: { tr: 'Pinlerin hepsi birlikte bunu geçmemeli.', en: 'All pins together must stay below this.' },
  },
  adcVoltsMax: {
    unit: 'V',
    label: { tr: 'Ölçülebilen en çok gerilim', en: 'Highest voltage it can measure' },
    plain: { tr: 'Analog pin bunun üstünü ayırt edemez.', en: 'An analog pin cannot tell higher voltages apart.' },
  },
  forwardVolts: {
    unit: 'V',
    label: { tr: 'Akım geçerken üstünde kalan gerilim', en: 'Voltage across it while current flows' },
    plain: { tr: 'Direnç hesabında bu gerilim çıkarılır.', en: 'Subtract this when you work out the resistor.' },
  },
  forwardMilliamps: {
    unit: 'mA',
    label: { tr: 'Bu gerilimin ölçüldüğü akım', en: 'Current this voltage was measured at' },
    plain: { tr: 'Akım geçerken üstünde kalan gerilim bu akımda ölçülür. Akım azalınca o da biraz azalır.', en: 'The voltage across it is measured at this current. With less current it is a little lower.' },
  },
  forwardMilliampsMax: {
    unit: 'mA',
    label: { tr: 'Sürekli en çok akım', en: 'Highest continuous current' },
    plain: { tr: 'Bundan fazlası parçayı yakar.', en: 'More than this burns it out.' },
  },
  pulseMilliampsMax: {
    unit: 'mA',
    label: { tr: 'Kısa darbede en çok akım', en: 'Highest current in short pulses' },
    plain: { tr: 'Işık zamanın en çok onda birinde yanıyorsa bu kadarına dayanır. Satırları sırayla yanan göstergelerde işe yarar.', en: 'What a light survives if it is on for a tenth of the time at most. Useful for displays whose rows take turns.' },
  },
  reverseVoltsMax: {
    unit: 'V',
    label: { tr: 'Ters yönde en çok gerilim', en: 'Highest reverse voltage' },
    plain: { tr: 'Ters bağlanınca dayanabildiği gerilim.', en: 'Voltage it survives when connected backwards.' },
  },
  powerWattsMax: {
    unit: 'W',
    label: { tr: 'Harcayabileceği en çok güç', en: 'Most power it can handle' },
    plain: { tr: 'Bundan fazlası parçayı aşırı ısıtır.', en: 'More than this overheats it.' },
  },
  coilOhms: {
    unit: 'Ω',
    label: { tr: 'Bobin direnci', en: 'Resistance of the coil' },
    plain: { tr: 'Ne kadar küçükse o kadar çok akım çeker. Pinin gücü çoğu zaman yetmez.', en: 'The smaller it is, the more current it takes. A pin is mostly too weak for it.' },
  },
  toneHertz: {
    unit: 'Hz',
    label: { tr: 'Kendi tonu', en: 'Its own tone' },
    plain: { tr: 'Gerilim alınca kendiliğinden çaldığı ton. Büyük sayı ince ses demektir.', en: 'The tone it plays by itself when it has voltage. A bigger number is a higher sound.' },
  },
  zenerVolts: {
    unit: 'V',
    label: { tr: 'Tuttuğu gerilim', en: 'Voltage it holds' },
    plain: { tr: 'Çizgili ucu artıda iken gerilim bunun üstüne çıkmaz. Önünde mutlaka bir direnç olmalı.', en: 'With the ringed end at plus the voltage does not rise above this. It always needs a resistor in front.' },
  },
  zenerMilliamps: {
    unit: 'mA',
    label: { tr: 'Tuttuğu gerilimin ölçüldüğü akım', en: 'Current it holds its voltage at' },
    plain: { tr: 'Tuttuğu gerilim bu akımda ölçülür. Akım azalınca tuttuğu gerilim de düşer.', en: 'The voltage it holds is measured at this current. With less current it holds a lower one.' },
  },
  zenerOhms: {
    unit: 'Ω',
    label: { tr: 'Gerilimi tutarken direnci', en: 'Resistance while it holds the voltage' },
    plain: { tr: 'Ne kadar küçükse akım değişince gerilim o kadar az oynar.', en: 'The smaller it is, the less the voltage moves when the current changes.' },
  },
  switchVoltsMax: {
    unit: 'V',
    label: { tr: 'Anahtarlayabileceği en çok gerilim', en: 'Highest voltage it can switch' },
    plain: { tr: 'Kontaklara bundan fazlası verilmemeli.', en: 'Do not put more than this on the contacts.' },
  },
  switchMilliampsMax: {
    unit: 'mA',
    label: { tr: 'Anahtarlayabileceği en çok akım', en: 'Most current it can switch' },
    plain: { tr: 'Kontaklardan bundan fazla akım geçmemeli.', en: 'Do not pass more than this through the contacts.' },
  },
  bounceMillisMax: {
    unit: 'ms',
    label: { tr: 'Basınca kontağın en uzun titremesi', en: 'Longest bouncing of the contact' },
    plain: { tr: 'Basınca ve bırakınca metal birkaç kez sekip durur. Basışları sayan program ilk değişimden sonra bu kadar beklemeli.', en: 'The metal springs back a few times when you press and let go. A program that counts presses waits this long after the first change.' },
  },
  currentGain: {
    unit: '×',
    label: { tr: 'Akım kazancı', en: 'Current gain' },
    plain: { tr: 'B pininden geçen akımın kabaca bu kadar katı C ile E arasından geçebilir.', en: 'Between C and E it can pass roughly this many times the current that flows through B.' },
  },
  baseVolts: {
    unit: 'V',
    label: { tr: 'Açıkken B ile E arasındaki gerilim', en: 'Voltage between B and E when open' },
    plain: { tr: 'B pinindeki direnci hesaplarken pinin geriliminden bunu çıkar.', en: 'Subtract this from the volts of the pin when you work out the resistor at B.' },
  },
  transferPercent: {
    unit: '%',
    label: { tr: 'Karşı tarafa geçen akım payı', en: 'Share of the current that passes on' },
    plain: { tr: 'LED\'den geçen akımın bu kadarı öteki taraftan geçebilir.', en: 'This much of the current through the LED can pass on the other side.' },
  },
  bandwidthKilohertz: {
    unit: 'kHz',
    label: { tr: 'Yetişebildiği en yüksek frekans', en: 'Highest frequency it keeps up with' },
    plain: { tr: 'Sinyali büyütmeden tekrarlarken. 10 kat büyütürken yalnız bunun onda birine yetişir.', en: 'While it only repeats a signal. When it makes it 10 times larger it keeps up with a tenth of that.' },
  },
  noiseNanovolts: {
    unit: 'nV/√Hz',
    label: { tr: 'Girişindeki kendi gürültüsü', en: 'Its own noise at the input' },
    plain: { tr: 'Ne kadar küçükse zayıf sinyaller o kadar temiz kalır.', en: 'The smaller it is, the cleaner weak signals stay.' },
  },
  noisePicoamps: {
    unit: 'pA/√Hz',
    label: { tr: 'Girişindeki gürültü akımı', en: 'Noise current at its input' },
    plain: { tr: 'Girişte büyük dirençler varsa bu akım onların üstünde gürültüye dönüşür.', en: 'Large resistors at the input turn this current into noise.' },
  },
  inductanceMicrohenries: {
    unit: 'µH',
    label: { tr: 'Endüktansı', en: 'Inductance' },
    plain: { tr: 'Ne kadar büyükse akımın değişmesine o kadar karşı koyar.', en: 'The larger it is, the more it holds against changes of the current.' },
  },
  tolerancePercent: {
    unit: '%',
    label: { tr: 'Yazan değerden sapabileceği', en: 'May be off by' },
    plain: { tr: 'Gerçek parça üstünde yazan değerden iki yöne de bu kadar sapabilir.', en: 'The real part can be this much above or below the printed value.' },
  },
  selfResonanceMegahertz: {
    unit: 'MHz',
    label: { tr: 'Kendi kendine salındığı frekans', en: 'Swings by itself at' },
    plain: { tr: 'Bunun üstünde bobin gibi değil, küçük bir kondansatör gibi davranır.', en: 'Above this it no longer acts as a coil but as a small capacitor.' },
  },
  voltsMax: {
    unit: 'V',
    label: { tr: 'Dayanabileceği en çok gerilim', en: 'Highest voltage it survives' },
    plain: { tr: 'İki ucu arasında bundan fazlası olmamalı.', en: 'There must never be more than this between its ends.' },
  },
  turnOnVolts: {
    unit: 'V',
    label: { tr: 'Tam açılması için gereken gerilim', en: 'Voltage that opens it fully' },
    plain: { tr: 'Kontrol pinine bundan azı gelirse yarım açılır ve ısınır.', en: 'With less on the control pin it opens only half way and gets hot.' },
  },
  thresholdVolts: {
    unit: 'V',
    label: { tr: 'Açılmaya başladığı gerilim', en: 'Voltage at which it starts to open' },
    plain: { tr: 'G pinine bundan azı gelirse kapalı kalır. Tam açılması için daha fazlası gerekir.', en: 'With less than this at G it stays closed. To open fully it needs more.' },
  },
  closeVolts: {
    unit: 'V',
    label: { tr: 'Tam kapanması için gereken gerilim', en: 'Voltage that closes it fully' },
    plain: { tr: 'Bu transistör kendiliğinden açıktır. G pini S pininden ters yönde bu kadar uzaklaşınca kapanır.', en: 'This transistor is open by itself. It closes when G is this far from S in the reverse direction.' },
  },
  openMilliamps: {
    unit: 'mA',
    label: { tr: 'Kendiliğinden geçirdiği akım', en: 'Current it passes by itself' },
    plain: { tr: 'G ile S aynı gerilimdeyken D ile S arasından en çok bu kadar akım geçer.', en: 'With G and S at the same voltage this much current passes between D and S at most.' },
  },
  gateVolts: {
    unit: 'V',
    label: { tr: 'Tetiklenirken G bacağındaki gerilim', en: 'Voltage at G while it is triggered' },
    plain: { tr: 'G bacağındaki direnci hesaplarken pinin geriliminden bunu çıkar.', en: 'Subtract this from the volts of the pin when you work out the resistor at G.' },
  },
  gateMilliamps: {
    unit: 'mA',
    label: { tr: 'Tetiklemek için gereken akım', en: 'Current that triggers it' },
    plain: { tr: 'Bundan azı onu açmaya yetmeyebilir.', en: 'Less than this may not open it.' },
  },
  holdMilliamps: {
    unit: 'mA',
    label: { tr: 'Açık kalması için gereken akım', en: 'Current that keeps it open' },
    plain: { tr: 'İçinden geçen akım bunun altına inince kendiliğinden kapanır.', en: 'It closes by itself when the current through it falls below this.' },
  },
  onOhms: {
    unit: 'Ω',
    label: { tr: 'Tam açıkken direnci', en: 'Resistance when fully open' },
    plain: { tr: 'Ne kadar küçükse o kadar az ısınır.', en: 'The smaller it is, the less it heats up.' },
  },
  dropoutVolts: {
    unit: 'V',
    label: { tr: 'Girişte istediği gerilim payı', en: 'Extra voltage it needs at the input' },
    plain: { tr: 'Giriş, çıkıştan en az bu kadar yüksek olmalı.', en: 'The input must be at least this much higher than the output.' },
  },
  fuseMilliamps: {
    unit: 'mA',
    label: { tr: 'Anma akımı', en: 'Rated current' },
    plain: { tr: 'Sigortanın hep taşıdığı akım. Biraz fazlası uzun sürede, çok fazlası hemen atar.', en: 'The current a fuse always carries. A little more blows it after a while, much more at once.' },
  },
  meltEnergy: {
    unit: 'A²s',
    label: { tr: 'Erime değeri (I²t)', en: 'Melting value (I²t)' },
    plain: { tr: 'Akımın karesi ile sürenin çarpımı buna varınca sigortanın teli erir.', en: 'When the square of the current times the seconds gets there, the wire of the fuse melts.' },
  },
  coldOhms: {
    unit: 'Ω',
    label: { tr: 'Soğukken direnci', en: 'Resistance when cold' },
    plain: { tr: 'Sigortanın sağlamken akıma gösterdiği küçük direnç.', en: 'The small resistance of the fuse while it is whole.' },
  },
  efficiencyPercent: {
    unit: '%',
    label: { tr: 'Verim', en: 'Efficiency' },
    plain: { tr: 'Aldığı gücün çıkışa ulaşan kısmı. Gerisi ısıya döner.', en: 'The part of the power it takes that reaches the output. The rest turns into heat.' },
  },
  clockMegahertz: {
    unit: 'MHz',
    label: { tr: 'İşlemci hızı', en: 'Processor speed' },
    plain: { tr: 'Saniyede kaç milyon adım attığı. Ses, ekran ve kamera işleri hızlı işlemci ister.', en: 'How many million steps it takes each second. Sound, displays and cameras need a fast one.' },
  },
  flashKilobytes: {
    unit: 'KB',
    label: { tr: 'Program belleği', en: 'Program memory' },
    plain: { tr: 'Yazdığın program buraya sığmalı. Elektrik kesilince silinmez.', en: 'Your program has to fit in here. It stays when the power is off.' },
  },
  ramKilobytes: {
    unit: 'KB',
    label: { tr: 'Çalışma belleği (RAM)', en: 'Working memory (RAM)' },
    plain: { tr: 'Program çalışırken kullandığı yer. Büyük ekran resimleri ve uzun yazılar burayı doldurur.', en: 'Room the program uses while it runs. Large pictures and long texts fill it up.' },
  },
  psramKilobytes: {
    unit: 'KB',
    label: { tr: 'Ek bellek (PSRAM)', en: 'Extra memory (PSRAM)' },
    plain: { tr: 'Çipin kendi belleğine sığmayan şeyler için: kamera resimleri, ses ve büyük listeler.', en: 'For what does not fit into the memory of the chip: pictures of a camera, sound and long lists.' },
  },
  pwmHertz: {
    unit: 'Hz',
    label: { tr: 'PWM hızı', en: 'PWM speed' },
    plain: { tr: 'analogWrite kullanınca pin saniyede bu kadar kez açılıp kapanır.', en: 'With analogWrite the pin switches on and off this many times each second.' },
  },
  capacityMilliampHours: {
    unit: 'mAh',
    label: { tr: 'Pil kapasitesi', en: 'Battery capacity' },
    plain: { tr: 'Akıma bölersen kabaca kaç saat gittiğini bulursun.', en: 'Divide it by the current to estimate the hours it lasts.' },
  },
} as const satisfies Record<string, LimitInfo>;

export type LimitName = keyof typeof LIMITS;

export function isLimitName(name: string): name is LimitName {
  return Object.hasOwn(LIMITS, name);
}

/** The limit that holds in one place: the pin comes before the item, and the chosen variant or the supply (`volts`) decides the value. */
export function limitOf(item: Item, name: LimitName, at: { pin?: Pin; props?: PropValues | undefined; volts?: number | undefined } = {}): Limit | undefined {
  const limit = at.pin?.limits?.[name as PinLimitName] ?? item.limits[name];
  if (limit?.ofSupply !== undefined && at.volts !== undefined) return { ...limit, value: limit.ofSupply * at.volts };
  if (!limit?.by) return limit;
  const value = limit.by.values[String(propOf(item, at.props, limit.by.prop))];
  return value === undefined ? limit : { ...limit, value };
}
