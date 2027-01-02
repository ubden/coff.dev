import { t } from './texts.ts';

/** What a micro:bit has on it, in the list behind @: its name, and what it is for. */
export const ABOARD = {
  display: { name: t('Ekran', 'Display'), about: t('25 ışık', '25 lights') },
  a: { name: t('A düğmesi', 'Button A'), about: t('soldaki düğme', 'the left button') },
  b: { name: t('B düğmesi', 'Button B'), about: t('sağdaki düğme', 'the right button') },
  logo: { name: t('Logo', 'Logo'), about: t('dokunmayı hisseder', 'feels a finger') },
  motion: { name: t('Hareket', 'Motion'), about: t('eğim ve sallama', 'tilt and shake') },
  compass: { name: t('Pusula', 'Compass'), about: t('hangi yöne baktığı', 'which way it points') },
  microphone: { name: t('Mikrofon', 'Microphone'), about: t('ne kadar ses var', 'how loud it is') },
  speaker: { name: t('Hoparlör', 'Speaker'), about: t('ses ve müzik', 'sounds and music') },
  light: { name: t('Işık', 'Light'), about: t('çevre ne kadar aydınlık', 'how bright it is around') },
  temperature: { name: t('Sıcaklık', 'Temperature'), about: t('çipin sıcaklığı', 'how warm the chip is') },
  radio: { name: t('Radyo', 'Radio'), about: t('öteki micro:bit kartlarla konuşur', 'talks to other micro:bits') },
} as const;

/** What a line for a micro:bit does. */
export const SCHOOL = {
  picture: t('resim göster', 'show a picture'),
  scroll: t('yazı kaydır', 'let words scroll'),
  digit: t('tek rakam göster', 'show one digit'),
  dot: t('ortadaki ışığı yak', 'light the one in the middle'),
  wasPressed: t('basılınca', 'when it was pressed'),
  presses: t('kaç kez basıldı', 'how often it was pressed'),
  touched: t('dokununca', 'when it is touched'),
  isTouched: t('dokunuluyor mu', 'is it touched'),
  shake: t('sallanınca', 'when it is shaken'),
  tilt: t('sağa sola eğimi oku', 'read how far it leans to a side'),
  gesture: t('son hareketi oku', 'read the last gesture'),
  calibrate: t('pusulayı ayarla', 'calibrate the compass'),
  loud: t('gürültü olunca', 'when it gets loud'),
  level: t('ses düzeyini oku: 0 ile 255 arası', 'read how loud it is: 0 to 255'),
  tune: t('üç nota çal', 'play three notes'),
  sound: t('neşeli bir ses çıkar', 'make a happy sound'),
  volume: t('ses düzeyini yarıya indir', 'set the volume to half'),
  brightness: t('ışığı oku: 0 ile 255 arası', 'read the light: 0 to 255'),
  receive: t('mesaj gelince göster', 'show a message that arrives'),
  address: t('bu adresten bir bayt oku', 'read one byte from this address'),
  addressWrite: t('bu adrese bir bayt yolla', 'send one byte to this address'),
} as const;
