import type { Lang, Text } from '@coff/catalog';
import type { ChipFiles } from '@coff/project';
import { t } from './texts.ts';

// Chips to begin with. Each one works as it is, and shows one thing that a chip can do. Words for the person stand between
// « and », Turkish first.

export interface ChipTemplate {
  /** The name of the chip in the project. */
  id: string;
  title: Text;
  note: Text;
  description: string;
  program: string;
}

const HEAD = '#include "wokwi-api.h"\n#include <stdio.h>\n#include <stdlib.h>\n';

export const CHIP_TEMPLATES: readonly ChipTemplate[] = [
  {
    id: 'inverter',
    title: t('Eviren kapı', 'Inverter'),
    note: t('Giriş 1 ise çıkış 0 olur, giriş 0 ise 1. En küçük örnek.', 'The input is 1, the output 0, and the other way round. The smallest example.'),
    description: `{
  "name": "«Eviren kapı¦Inverter»",
  "pins": {
    "left": ["IN", "GND"],
    "right": ["VCC", "OUT"]
  },
  "look": { "kind": "dip", "text": "INV" }
}
`,
    program: `// «Eviren kapı: IN 1 ise OUT 0 olur, IN 0 ise OUT 1.¦Inverter: OUT is 0 while IN is 1, and 1 while IN is 0.»
${HEAD}
typedef struct {
  pin_t in;
  pin_t out;
} Chip;

// «IN her değiştiğinde çalışır.¦Runs each time IN changes.»
static void on_change(void *user_data, pin_t pin, uint32_t value) {
  Chip *chip = user_data;
  pin_write(chip->out, !value);
}

// «Çip elektrik alınca bir kere çalışır.¦Runs once, when the chip gets power.»
void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->in = pin_init("IN", INPUT);
  chip->out = pin_init("OUT", OUTPUT);
  pin_write(chip->out, !pin_read(chip->in));

  const pin_watch_config_t watch = {
    .edge = BOTH,
    .pin_change = on_change,
    .user_data = chip,
  };
  pin_watch(chip->in, &watch);
}
`,
  },
  {
    id: 'level-switch',
    title: t('Sürgülü anahtar', 'Switch with a slider'),
    note: t('Su seviyesi bir sınırı geçince çıkışı 1 yapar. Sürgü ve düğme ekler.', 'Its output is 1 once the water is high enough. Adds a slider and a button.'),
    description: `{
  "name": "«Su seviyesi anahtarı¦Water level switch»",
  "pins": ["VCC", "GND", "OUT"],
  "controls": [
    { "id": "level", "label": "«Su seviyesi¦Water level»", "type": "range", "min": 0, "max": 100, "step": 1, "start": 20, "unit": "%" },
    { "id": "test", "label": "«Deneme düğmesi¦Test button»", "type": "switch" }
  ],
  "look": { "kind": "board", "color": "blue", "text": "«Su¦Water»" }
}
`,
    program: `// «Su 70 olunca ya da deneme düğmesi basılıyken OUT 1 olur.¦OUT is 1 from a level of 70 on, or while the test button is down.»
${HEAD}
#define LIMIT 70

typedef struct {
  pin_t out;
  uint32_t level;
  uint32_t test;
} Chip;

// «Saniyede 100 kere sürgüye ve düğmeye bakar.¦Looks at the slider and the button 100 times a second.»
static void on_timer(void *user_data) {
  Chip *chip = user_data;
  bool wet = attr_read(chip->level) >= LIMIT;
  pin_write(chip->out, wet || attr_read(chip->test));
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->out = pin_init("OUT", OUTPUT);
  chip->level = attr_init("level", 20);
  chip->test = attr_init("test", 0);

  const timer_config_t config = {
    .callback = on_timer,
    .user_data = chip,
  };
  timer_t timer = timer_init(&config);
  timer_start(timer, 10000, true);
}
`,
  },
  {
    id: 'analog-sensor',
    title: t('Analog sensör', 'Analog sensor'),
    note: t('Sürgüye göre 0 V ile besleme arasında bir gerilim verir.', 'Gives a voltage between 0 V and its supply, set by a slider.'),
    description: `{
  "name": "«Rüzgâr sensörü¦Wind sensor»",
  "pins": ["VCC", "GND", "OUT"],
  "controls": [
    { "id": "wind", "label": "«Rüzgâr¦Wind»", "type": "range", "min": 0, "max": 30, "step": 0.5, "start": 6, "unit": "m/s" }
  ],
  "look": { "kind": "board", "color": "green", "text": "«Rüzgâr¦Wind»" }
}
`,
    program: `// «Rüzgâr 30 m/s olunca OUT besleme gerilimine çıkar, yarısında yarısına.¦At 30 m/s OUT is as high as the supply, at half the wind half as high.»
${HEAD}
typedef struct {
  pin_t vcc;
  pin_t out;
  uint32_t wind;
} Chip;

static void on_timer(void *user_data) {
  Chip *chip = user_data;
  float supply = pin_adc_read(chip->vcc);
  float share = attr_read_float(chip->wind) / 30.0;
  pin_dac_write(chip->out, supply * share);
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->vcc = pin_init("VCC", ANALOG);
  chip->out = pin_init("OUT", ANALOG);
  chip->wind = attr_init_float("wind", 6);

  const timer_config_t config = {
    .callback = on_timer,
    .user_data = chip,
  };
  timer_t timer = timer_init(&config);
  timer_start(timer, 20000, true);
}
`,
  },
  {
    id: 'i2c-sensor',
    title: t('I2C sensörü', 'I2C sensor'),
    note: t('Sıcaklığı iki kabloyla gönderir. Adresi 0x3B.', 'Sends a temperature over two wires. Its address is 0x3B.'),
    description: `{
  "name": "«Sıcaklık sensörü¦Temperature sensor»",
  "pins": ["VCC", "GND", "SCL", "SDA"],
  "controls": [
    { "id": "celsius", "label": "«Sıcaklık¦Temperature»", "type": "range", "min": -20, "max": 80, "step": 0.5, "start": 22, "unit": "°C" }
  ],
  "look": { "kind": "board", "color": "purple", "text": "«Sıcaklık¦Temp»" }
}
`,
    program: `// «Kart önce okumak istediği yerin numarasını gönderir, sonra oradan okur.¦The board first sends the number of the place to read, then reads from there on.»
//   0: «çipin numarası, hep 0x5A¦the number of the chip, always 0x5A»
//   1, 2: «sıcaklık, onda bir derece olarak; önce büyük bayt¦the temperature in tenths of a degree, the high byte first»
${HEAD}
#define ADDRESS 0x3B

typedef struct {
  uint32_t celsius;
  uint8_t place;
} Chip;

// «Kart bu adresi çağırdı. true: buradayım.¦The board called this address. true: here I am.»
static bool on_connect(void *user_data, uint32_t address, bool read) {
  return true;
}

// «Karttan bir bayt geldi.¦A byte came from the board.»
static bool on_write(void *user_data, uint8_t data) {
  Chip *chip = user_data;
  chip->place = data;
  return true;
}

// «Kart bir bayt istiyor.¦The board wants a byte.»
static uint8_t on_read(void *user_data) {
  Chip *chip = user_data;
  int16_t tenths = attr_read_float(chip->celsius) * 10;
  switch (chip->place++) {
    case 0: return 0x5A;
    case 1: return tenths >> 8;
    case 2: return tenths & 0xFF;
    default: return 0;
  }
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->celsius = attr_init_float("celsius", 22);
  chip->place = 0;

  const i2c_config_t config = {
    .address = ADDRESS,
    .scl = pin_init("SCL", INPUT),
    .sda = pin_init("SDA", INPUT),
    .connect = on_connect,
    .write = on_write,
    .read = on_read,
    .user_data = chip,
  };
  i2c_init(&config);
}
`,
  },
  {
    id: 'i2c-memory',
    title: t('I2C belleği', 'I2C memory'),
    note: t('256 baytı aklında tutar. Adresi 0x50.', 'Keeps 256 bytes in mind. Its address is 0x50.'),
    description: `{
  "name": "«Küçük bellek¦Small memory»",
  "pins": {
    "left": ["VCC", "GND"],
    "right": ["SCL", "SDA"]
  },
  "look": { "kind": "dip", "text": "MEM" }
}
`,
    program: `// «Gelen ilk bayt yerin numarasıdır. Sonrakiler oradan başlayarak yazılır.¦The first byte is the number of a place. The next ones are written from there on.»
${HEAD}
#define ADDRESS 0x50

typedef struct {
  uint8_t cells[256];
  uint8_t place;
  bool first;
} Chip;

static bool on_connect(void *user_data, uint32_t address, bool read) {
  Chip *chip = user_data;
  chip->first = !read;
  return true;
}

static bool on_write(void *user_data, uint8_t data) {
  Chip *chip = user_data;
  if (chip->first) {
    chip->place = data;
    chip->first = false;
  } else {
    printf("[%d] = %d\\n", chip->place, data);
    chip->cells[chip->place++] = data;
  }
  return true;
}

static uint8_t on_read(void *user_data) {
  Chip *chip = user_data;
  return chip->cells[chip->place++];
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->place = 0;
  // «Yeni bir bellekte her bayt 255 olur.¦In a new memory every byte is 255.»
  for (int i = 0; i < 256; i++) chip->cells[i] = 0xFF;

  // «Bacaklı bir çipin kartında direnç yoktur. Hatları çip yukarı çeker.¦A chip with legs comes without resistors. It pulls the lines up itself.»
  const i2c_config_t config = {
    .address = ADDRESS,
    .scl = pin_init("SCL", INPUT_PULLUP),
    .sda = pin_init("SDA", INPUT_PULLUP),
    .connect = on_connect,
    .write = on_write,
    .read = on_read,
    .user_data = chip,
  };
  i2c_init(&config);
}
`,
  },
  {
    id: 'shift-register',
    title: t('SPI ile 8 çıkış', '8 outputs over SPI'),
    note: t('Üç kabloyla sekiz LED yakar.', 'Lights eight LEDs over three wires.'),
    description: `{
  "name": "«Sekiz çıkış¦Eight outputs»",
  "pins": {
    "left": ["VCC", "GND", "CS", "SCK", "DI"],
    "right": ["Q0", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7"]
  },
  "look": { "kind": "board", "color": "black", "text": "8 OUT" }
}
`,
    program: `// «CS 0 iken gelen bayt, CS 1 olunca çıkışlara geçer.¦A byte that comes while CS is 0 goes to the outputs once CS is 1.»
${HEAD}
typedef struct {
  pin_t cs;
  pin_t out[8];
  spi_dev_t spi;
  uint8_t buffer[1];
  uint8_t last;
  bool fresh;
} Chip;

// «Bir bayt tamamlandı ya da CS yüzünden durdu.¦A byte is complete, or CS ended it.»
static void on_done(void *user_data, uint8_t *buffer, uint32_t count) {
  Chip *chip = user_data;
  if (count == 0) return;
  chip->last = buffer[0];
  chip->fresh = true;
  // «CS hâlâ 0 ise sıradaki baytı bekle.¦Waits for the next byte while CS is still 0.»
  if (!pin_read(chip->cs)) spi_start(chip->spi, chip->buffer, 1);
}

static void on_select(void *user_data, pin_t pin, uint32_t value) {
  Chip *chip = user_data;
  if (value == LOW) {
    chip->fresh = false;
    spi_start(chip->spi, chip->buffer, 1);
    return;
  }
  spi_stop(chip->spi);
  if (!chip->fresh) return;
  printf("%d\\n", chip->last);
  for (int i = 0; i < 8; i++) pin_write(chip->out[i], (chip->last >> i) & 1);
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  const char *names[] = { "Q0", "Q1", "Q2", "Q3", "Q4", "Q5", "Q6", "Q7" };
  for (int i = 0; i < 8; i++) chip->out[i] = pin_init(names[i], OUTPUT_LOW);
  chip->last = 0;
  chip->fresh = false;
  chip->cs = pin_init("CS", INPUT_PULLUP);

  const spi_config_t config = {
    .sck = pin_init("SCK", INPUT),
    .mosi = pin_init("DI", INPUT),
    .miso = NO_PIN,
    .mode = 0,
    .done = on_done,
    .user_data = chip,
  };
  chip->spi = spi_init(&config);

  const pin_watch_config_t watch = {
    .edge = BOTH,
    .pin_change = on_select,
    .user_data = chip,
  };
  pin_watch(chip->cs, &watch);
}
`,
  },
  {
    id: 'uart-echo',
    title: t('Seri yankı', 'Serial echo'),
    note: t('Aldığı yazıyı büyük harfle geri gönderir. Hızı 9600.', 'Sends back what it gets, in capital letters. Its speed is 9600.'),
    description: `{
  "name": "«Yankı¦Echo»",
  "pins": ["VCC", "GND", "TX", "RX"],
  "look": { "kind": "board", "color": "teal", "text": "«Yankı¦Echo»" }
}
`,
    program: `// «Kartın TX pini çipin RX pinine gider, RX pini TX pinine.¦TX of the board goes to RX of the chip, and RX to TX.»
${HEAD}
typedef struct {
  uart_dev_t uart;
  uint8_t waiting[64];
  uint8_t in;
  uint8_t out;
  bool busy;
} Chip;

// «Sırada bekleyen harf varsa gönderir. Bitince yine çağrılır.¦Sends the next letter that waits. It is called again once that is done.»
static void send(void *user_data) {
  Chip *chip = user_data;
  chip->busy = chip->in != chip->out;
  if (!chip->busy) return;
  uart_write(chip->uart, &chip->waiting[chip->out], 1);
  chip->out = (chip->out + 1) % 64;
}

// «Bir harf geldi.¦A letter came.»
static void on_data(void *user_data, uint8_t byte) {
  Chip *chip = user_data;
  if (byte >= 'a' && byte <= 'z') byte = byte - 'a' + 'A';
  chip->waiting[chip->in] = byte;
  chip->in = (chip->in + 1) % 64;
  if (!chip->busy) send(chip);
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->in = 0;
  chip->out = 0;
  chip->busy = false;

  const uart_config_t config = {
    .tx = pin_init("TX", INPUT_PULLUP),
    .rx = pin_init("RX", INPUT),
    .baud_rate = 9600,
    .rx_data = on_data,
    .write_done = send,
    .user_data = chip,
  };
  chip->uart = uart_init(&config);
}
`,
  },
  {
    id: 'pwm-meter',
    title: t('PWM ölçer', 'PWM meter'),
    note: t('Pinin ne kadar süre açık kaldığını dört ışıkla gösterir.', 'Shows with four lights how long a pin is on.'),
    description: `{
  "name": "«PWM ölçer¦PWM meter»",
  "pins": {
    "left": ["VCC", "GND", "IN"],
    "right": ["L1", "L2", "L3", "L4"]
  },
  "look": { "kind": "board", "color": "red", "text": "PWM" }
}
`,
    program: `// «analogWrite pini hızla açıp kapatır. Çip açık kaldığı süreyi bütün süreye böler.¦analogWrite switches the pin on and off fast. The chip divides the time it is on by the whole time.»
${HEAD}
typedef struct {
  pin_t out[4];
  uint64_t up;
  uint64_t down;
  int shown;
} Chip;

static void on_edge(void *user_data, pin_t pin, uint32_t value) {
  Chip *chip = user_data;
  uint64_t now = get_sim_nanos();
  if (!value) {
    chip->down = now;
    return;
  }
  // «Yeni bir tur başlıyor: önceki tur up ile now arasıydı.¦A new round begins: the last one went from up to now.»
  if (chip->down > chip->up) {
    int percent = (chip->down - chip->up) * 100 / (now - chip->up);
    for (int i = 0; i < 4; i++) pin_write(chip->out[i], percent >= 20 * (i + 1));
    if (percent != chip->shown) printf("%d%%\\n", percent);
    chip->shown = percent;
  }
  chip->up = now;
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  const char *names[] = { "L1", "L2", "L3", "L4" };
  for (int i = 0; i < 4; i++) chip->out[i] = pin_init(names[i], OUTPUT_LOW);
  chip->up = 0;
  chip->down = 0;
  chip->shown = -1;

  const pin_watch_config_t watch = {
    .edge = BOTH,
    .pin_change = on_edge,
    .user_data = chip,
  };
  pin_watch(pin_init("IN", INPUT_PULLDOWN), &watch);
}
`,
  },
  {
    id: 'face',
    title: t('Küçük ekran', 'Small display'),
    note: t('Giriş 1 ise gülen, 0 ise üzgün bir yüz çizer.', 'Draws a happy face while its input is 1, and a sad one while it is 0.'),
    description: `{
  "name": "«Yüz ekranı¦Face display»",
  "pins": ["VCC", "GND", "IN"],
  "display": { "width": 32, "height": 32 },
  "look": { "kind": "board", "color": "blue", "text": "" }
}
`,
    program: `// «Resim 8 x 8 kareden oluşur. Ekran 32 x 32 nokta olduğu için her kare 4 x 4 noktadır.¦The picture has 8 x 8 squares. The display has 32 x 32 dots, so each square is 4 x 4 dots.»
${HEAD}
static const char *HAPPY[8] = {
  "........",
  ".##..##.",
  ".##..##.",
  "........",
  "#......#",
  "##....##",
  ".######.",
  "........",
};
static const char *SAD[8] = {
  "........",
  ".##..##.",
  ".##..##.",
  "........",
  "........",
  ".######.",
  "##....##",
  "#......#",
};

typedef struct {
  buffer_t screen;
  uint32_t width;
  uint32_t height;
} Chip;

static void draw(Chip *chip, const char **picture, uint32_t color) {
  uint32_t row[64];
  for (uint32_t y = 0; y < chip->height; y++) {
    const char *line = picture[y * 8 / chip->height];
    for (uint32_t x = 0; x < chip->width; x++) row[x] = line[x * 8 / chip->width] == '#' ? color : 0xFF101010;
    buffer_write(chip->screen, y * chip->width * 4, (uint8_t *)row, chip->width * 4);
  }
}

// «Renk: 0xFF, sonra mavi, yeşil ve kırmızı.¦A colour: 0xFF, then blue, green and red.»
static void on_change(void *user_data, pin_t pin, uint32_t value) {
  Chip *chip = user_data;
  if (value) draw(chip, HAPPY, 0xFF40E060);
  else draw(chip, SAD, 0xFF4060F0);
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->screen = framebuffer_init(&chip->width, &chip->height);
  pin_t in = pin_init("IN", INPUT_PULLDOWN);
  on_change(chip, in, pin_read(in));

  const pin_watch_config_t watch = {
    .edge = BOTH,
    .pin_change = on_change,
    .user_data = chip,
  };
  pin_watch(in, &watch);
}
`,
  },
  {
    id: 'rgb-light',
    title: t('Renkli ışık, tek kablo', 'Colour light, one wire'),
    note: t('Akıllı LED şeritleri gibi rengi tek kablodan okur.', 'Reads its colour over one wire, as smart LED strips do.'),
    description: `{
  "name": "«Renkli ışık¦Colour light»",
  "pins": ["VCC", "GND", "DIN"],
  "display": { "width": 16, "height": 16 },
  "look": { "kind": "board", "color": "black", "text": "RGB" },
  "electric": { "supplyVolts": [3.7, 5.5] }
}
`,
    program: `// «Her bit bir vuruştur: uzun vuruş 1, kısa vuruş 0. Renk 24 bittir: yeşil, kırmızı, mavi.¦Each bit is a pulse: a long one is 1, a short one 0. A colour is 24 bits: green, red, blue.»
${HEAD}
#define LONG_NS 550
#define PAUSE_NS 40000

typedef struct {
  buffer_t screen;
  uint32_t width;
  uint32_t height;
  uint64_t up;
  uint64_t down;
  uint32_t bits;
  int count;
} Chip;

static void show(Chip *chip) {
  uint8_t green = chip->bits >> 16;
  uint8_t red = chip->bits >> 8;
  uint8_t blue = chip->bits;
  uint8_t dot[4] = { red, green, blue, 255 };
  for (uint32_t i = 0; i < chip->width * chip->height; i++) buffer_write(chip->screen, i * 4, dot, 4);
  printf("%d %d %d\\n", red, green, blue);
}

static void on_edge(void *user_data, pin_t pin, uint32_t value) {
  Chip *chip = user_data;
  uint64_t now = get_sim_nanos();
  if (value) {
    // «Uzun bir sessizlikten sonra yeni renk başlar.¦After a long silence a new colour begins.»
    if (now - chip->down > PAUSE_NS) chip->count = 0;
    chip->up = now;
    return;
  }
  chip->down = now;
  if (chip->count >= 24) return;
  chip->bits = (chip->bits << 1) | (now - chip->up > LONG_NS);
  if (++chip->count == 24) show(chip);
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  chip->screen = framebuffer_init(&chip->width, &chip->height);
  chip->up = 0;
  chip->down = 0;
  chip->bits = 0;
  chip->count = 0;

  const pin_watch_config_t watch = {
    .edge = BOTH,
    .pin_change = on_edge,
    .user_data = chip,
  };
  pin_watch(pin_init("DIN", INPUT_PULLDOWN), &watch);
}
`,
  },
  {
    id: 'counter',
    title: t('Saatli sayaç', 'Counter with a clock'),
    note: t('Kendi saatiyle 0 ile 15 arasında sayar. Hızını sen seçersin.', 'Counts from 0 to 15 with a clock of its own. You choose the speed.'),
    description: `{
  "name": "«Sayaç¦Counter»",
  "pins": {
    "left": ["VCC", "GND", "RST"],
    "right": ["Q0", "Q1", "Q2", "Q3"]
  },
  "controls": [
    { "id": "speed", "label": "«Hız¦Speed»", "type": "choice", "options": ["«Yavaş¦Slow»", "«Orta¦Medium»", "«Hızlı¦Fast»"], "start": 1 }
  ],
  "look": { "kind": "board", "color": "white", "text": "0-15" }
}
`,
    program: `// «Sayı ikilik olarak çıkar: Q0 bir, Q1 iki, Q2 dört, Q3 sekiz.¦The number comes out in binary: Q0 is one, Q1 two, Q2 four, Q3 eight.»
${HEAD}
typedef struct {
  pin_t reset;
  pin_t out[4];
  uint32_t speed;
  timer_t timer;
  int number;
} Chip;

static void on_timer(void *user_data) {
  Chip *chip = user_data;
  const uint32_t steps[] = { 1000000, 250000, 50000 };
  chip->number = pin_read(chip->reset) ? 0 : (chip->number + 1) % 16;
  for (int i = 0; i < 4; i++) pin_write(chip->out[i], (chip->number >> i) & 1);
  // «Sıradaki adım, mikrosaniye olarak.¦The next step, in microseconds.»
  timer_start(chip->timer, steps[attr_read(chip->speed)], false);
}

void chip_init(void) {
  Chip *chip = malloc(sizeof(Chip));
  const char *names[] = { "Q0", "Q1", "Q2", "Q3" };
  for (int i = 0; i < 4; i++) chip->out[i] = pin_init(names[i], OUTPUT_LOW);
  chip->reset = pin_init("RST", INPUT_PULLDOWN);
  chip->speed = attr_init("speed", 1);
  chip->number = 0;

  const timer_config_t config = {
    .callback = on_timer,
    .user_data = chip,
  };
  chip->timer = timer_init(&config);
  timer_start(chip->timer, 250000, false);
}
`,
  },
  {
    id: 'my-chip',
    title: t('Boş çip', 'Empty chip'),
    note: t('Baştan başlamak isteyenler için.', 'For those who want to begin from nothing.'),
    description: `{
  "name": "«Çipim¦My chip»",
  "pins": ["VCC", "GND", "IN", "OUT"],
  "look": { "kind": "board", "color": "blue" }
}
`,
    program: `${HEAD}
void chip_init(void) {
  printf("«merhaba¦hello»\\n");
}
`,
  },
];

const said = (words: string, lang: Lang): string => words.replace(/«([^¦»]*)¦([^»]*)»/g, lang === 'tr' ? '$1' : '$2');

/** The files of a template in one language. */
export const chipFrom = ({ description, program }: ChipTemplate, lang: Lang): ChipFiles => ({ description: said(description, lang), program: said(program, lang) });
