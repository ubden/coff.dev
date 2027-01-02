import { takes } from '../core.ts';
import type { LibClass, Library } from '../library.ts';
import { type Chip, FnRef, Ref, type Machine } from '../machine.ts';
import { extraFree } from '../psram.ts';
import { readSamples, sampleBytes, SoundIn, SoundOut, writeSamples, type SoundShape } from '../sound.ts';
import { isNum, type Type } from '../types.ts';
import type { SoundLines } from '../wiring.ts';
import { bytesAt, putAt } from './store-bytes.ts';
import { background, forget } from './tools-help.ts';

// Digital sound: ESP_I2S.h and the older driver/i2s.h of the ESP32, I2S.h of the Pico, and PDM.h for the microphones on boards of Arduino.

const second = (m: Machine): number => m.time / 1e6;

/** Bytes behind an address. Lists of whole numbers, which hold nearly every sound, go the quick way. */
export function taken(m: Machine, v: unknown, t: Type, count: number): Uint8Array {
  if (t.k === 'ptr' && v instanceof Ref && isNum(t.to) && !t.to.float && t.to.size < 8 && v.i + Math.ceil(count / t.to.size) <= v.at.length) {
    const { size } = t.to;
    const bytes = new Uint8Array(count);
    for (let i = 0; i < count; i++) bytes[i] = (v.at[v.i + Math.floor(i / size)] as number) >> (8 * (i % size));
    return bytes;
  }
  return Uint8Array.from(bytesAt(m, v, t, count));
}
/** Puts bytes behind an address, also the quick way where it goes. */
export function given(m: Machine, v: unknown, t: Type, bytes: Uint8Array): void {
  if (t.k === 'ptr' && v instanceof Ref && isNum(t.to) && !t.to.float && t.to.size < 8 && !(bytes.length % t.to.size) && v.i + bytes.length / t.to.size <= v.at.length) {
    const { size, signed } = t.to;
    const from = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0; i * size < bytes.length; i++) v.at[v.i + i] = size === 1 ? (signed ? from.getInt8(i) : from.getUint8(i)) : size === 2 ? (signed ? from.getInt16(i * 2, true) : from.getUint16(i * 2, true)) : signed ? from.getInt32(i * 4, true) : from.getUint32(i * 4, true);
  } else putAt(m, v, t, [...bytes]);
}

/** Sends bytes. The program goes on with what `then` gives as soon as all of them lie in the memory of the chip, or the patience is over. */
function send(m: Machine, out: SoundOut, bytes: Uint8Array, patience: number, then: (sent: number) => unknown): unknown {
  takes(m, 0, 2 + bytes.length / 100);
  const now = second(m);
  // Single bytes of a sample always find a place.
  const most = patience === Infinity || bytes.length < out.frame ? bytes.length : out.free(now) + Math.floor(patience * out.shape.rate) * out.frame;
  const sent = Math.min(bytes.length, most);
  out.write(bytes.subarray(0, sent), now);
  const until = (sent < bytes.length ? Math.max(now + patience, out.when(0)) : out.when(0)) * 1e6;
  if (until <= m.time) return then(sent);
  m.wait = { until, test: () => (m.time >= until ? then(sent) : undefined) };
  return 0;
}

/** Waits for so many bytes, or for what is there when the patience is over. */
function fetch(m: Machine, into: SoundIn, count: number, patience: number, then: (bytes: Uint8Array) => unknown): unknown {
  takes(m, 0, 2 + count / 100);
  into.ready(second(m));
  // The memory of the chip gives its samples away in the meantime, so more than fits in it can be asked for.
  const until = Math.min(into.when(count), second(m) + patience) * 1e6;
  const give = () => {
    const now = second(m);
    const size = Math.min(count - (count % into.frame), Math.floor((now - into.from) * into.shape.rate + 1e-6) * into.frame);
    return then(into.read(size, now));
  };
  if (until <= m.time) return give();
  m.wait = { until, test: () => (m.time >= until ? give() : undefined) };
  return 0;
}

/** Calls a function of the program each time `due` says that there is something to do. */
class Caller {
  private place: number | undefined;
  set(m: Machine, run: unknown, due: () => boolean): void {
    forget(m, this.place);
    this.place = run instanceof FnRef ? background(m, () => void (due() && m.call(run))) : undefined;
  }
}

const note = (m: Machine) => (key: string, tr: string, en: string) => m.world.note(key, tr, en);

// ESP_I2S.h

const BITS = [8, 16, 24, 32];
/** Parts of its memory: 6 pieces with 240 samples for each side. */
const ROOM = 6 * 240;
/** Modes: STD, TDM, PDM_TX and PDM_RX. */
const [STANDARD, , SPEAKS_PDM, HEARS_PDM] = [0, 1, 2, 3];

/** `I2SClass` of the core for the ESP32. */
class EspSound {
  pins: SoundLines | undefined;
  pdmOut: SoundLines | undefined;
  pdmIn: SoundLines | undefined;
  out: SoundOut | undefined;
  into: SoundIn | undefined;
  /** What `configureRX` makes of the samples. */
  shape: SoundShape | undefined;
  error = 0;

  begin(m: Machine, mode: number, rate: number, bits: number, sides: number, mask: number): number {
    takes(m, 0, 500);
    this.error = -1;
    const lines = mode === SPEAKS_PDM ? this.pdmOut : mode === HEARS_PDM ? this.pdmIn : this.pins;
    if (!lines) {
      const [tr, en] = mode === HEARS_PDM ? ['setPinsPdmRx(saat, veri)', 'setPinsPdmRx(clock, data)'] : mode === SPEAKS_PDM ? ['setPinsPdmTx(saat, veri)', 'setPinsPdmTx(clock, data)'] : ['setPins(BCLK, WS, çıkış, giriş)', 'setPins(BCLK, WS, out, in)'];
      m.world.note('sound pins', `I2S başlamadı, çünkü pinleri söylenmedi: begin() satırından önce ${tr} yaz.`, `I2S did not start, because nobody named its pins: write ${en} before begin().`);
      return 0;
    }
    if (!BITS.includes(bits) || rate <= 0) return 0;
    this.end(m);
    const shape: SoundShape = { rate, bits, sides: sides === 2 ? 2 : 1, right: mask === 2 };
    if (lines.out !== undefined) this.out = new SoundOut(m.world.bus, note(m), lines, { ...shape }, ROOM);
    if (lines.in !== undefined) this.into = new SoundIn(m.world.bus, note(m), lines, { ...shape }, ROOM, second(m));
    this.error = 0;
    return 1;
  }

  end(m: Machine): number {
    this.out?.hush(second(m));
    this.out = this.into = undefined;
    return 1;
  }

  write(m: Machine, bytes: Uint8Array): unknown {
    if (!this.out) return this.silent(m, 'write()');
    this.error = 0;
    return send(m, this.out, bytes, Infinity, (n) => n);
  }

  read(m: Machine, count: number, then: (bytes: Uint8Array) => unknown): unknown {
    if (!this.into) return this.silent(m, 'readBytes()');
    this.error = 0;
    return fetch(m, this.into, count, Infinity, then);
  }

  private silent(m: Machine, what: string): number {
    this.error = -1;
    const way = what === 'write()' ? ['ses çıkışı', 'output for sound', '3.', 'third'] : ['ses girişi', 'input for sound', '4.', 'fourth'];
    m.world.note(`sound ${what}`, `${what} bir şey yapmıyor, çünkü I2S başlatılmadı ya da ${way[0]} yok. setPins() içinde ${way[2]} pin yazılı mı ve begin() 1 verdi mi, bak.`, `${what} does nothing, because I2S was not started or has no ${way[1]}. Look whether setPins() names the ${way[3]} pin and begin() gave 1.`);
    return 0;
  }
}

const at = (n: number): number | undefined => (n >= 0 ? n : undefined);

const ESP_CLASS: LibClass = {
  make: { '()': () => new EspSound() },
  methods: {
    'void setPins(int8_t bclk, int8_t ws, int8_t dout, int8_t din = -1, int8_t mclk = -1)': (_m: Machine, s: EspSound, clock: number, word: number, out: number, into: number) => void (s.pins = { clock, word, out: at(out), in: at(into) }),
    'void setPinsPdmTx(int8_t clk, int8_t dout0, int8_t dout1 = -1)': (_m: Machine, s: EspSound, clock: number, out: number) => void (s.pdmOut = { clock, out: at(out) }),
    'void setPinsPdmRx(int8_t clk, int8_t din0, int8_t din1 = -1, int8_t din2 = -1, int8_t din3 = -1)': (_m: Machine, s: EspSound, clock: number, into: number) => void (s.pdmIn = { clock, in: at(into) }),
    'void setInverted(bool bclk, bool ws, bool mclk = false)': () => undefined,
    'void setInvertedPdm(bool clk)': () => undefined,
    'bool begin(i2s_mode_t mode, uint32_t rate, i2s_data_bit_width_t bits_cfg, i2s_slot_mode_t ch, int8_t slot_mask = -1)': (m: Machine, s: EspSound, mode: number, rate: number, bits: number, sides: number, mask: number) => s.begin(m, mode, rate, bits, sides, mask),
    'bool configureTX(uint32_t rate, i2s_data_bit_width_t bits_cfg, i2s_slot_mode_t ch, int8_t slot_mask = -1)': (_m: Machine, s: EspSound, rate: number, bits: number, sides: number) => {
      if (!s.out || !BITS.includes(bits)) return 0;
      s.out.shape = { rate, bits, sides: sides === 2 ? 2 : 1 };
      return 1;
    },
    'bool configureRX(uint32_t rate, i2s_data_bit_width_t bits_cfg, i2s_slot_mode_t ch, i2s_rx_transform_t transform = 0)': (m: Machine, s: EspSound, rate: number, bits: number, sides: number, how: number) => {
      if (!s.into || !BITS.includes(bits) || (how === 1 && bits !== 32) || (how === 2 && (bits !== 16 || sides !== 2))) return 0;
      s.into = new SoundIn(m.world.bus, note(m), s.into.lines, { rate, bits: how === 1 ? 16 : bits, sides: sides === 2 && how !== 2 ? 2 : 1, right: s.into.shape.right ?? false }, ROOM, second(m));
      return 1;
    },
    'bool end()': (m: Machine, s: EspSound) => s.end(m),
    'size_t readBytes(any buffer, size_t size)': (m: Machine, s: EspSound, to: unknown, t: Type, count: number) => s.read(m, count, (bytes) => (given(m, to, t, bytes), bytes.length)),
    'size_t write(const any buffer, size_t size)': (m: Machine, s: EspSound, from: unknown, t: Type, count: number) => s.write(m, taken(m, from, t, count)),
    'size_t write(uint8_t d)': (m: Machine, s: EspSound, d: number) => s.write(m, Uint8Array.of(d)),
    'int available()': (_m: Machine, s: EspSound) => (s.into ? 1920 : -1),
    'int peek()': () => -1,
    'int read()': (m: Machine, s: EspSound) => {
      const size = s.into ? sampleBytes(s.into.shape.bits) : 0;
      return s.read(m, size * (s.into?.shape.sides ?? 1), (b) => b.slice(0, size).reduce((n, x, i) => n | (x << (8 * i)), 0));
    },
    'void flush()': () => undefined,
    'void setTimeout(unsigned long ms)': () => undefined,
    'uint32_t txSampleRate()': (_m: Machine, s: EspSound) => s.out?.shape.rate ?? 0,
    'i2s_data_bit_width_t txDataWidth()': (_m: Machine, s: EspSound) => s.out?.shape.bits ?? 0,
    'i2s_slot_mode_t txSlotMode()': (_m: Machine, s: EspSound) => s.out?.shape.sides ?? 0,
    'uint32_t rxSampleRate()': (_m: Machine, s: EspSound) => s.into?.shape.rate ?? 0,
    'i2s_data_bit_width_t rxDataWidth()': (_m: Machine, s: EspSound) => s.into?.shape.bits ?? 0,
    'i2s_slot_mode_t rxSlotMode()': (_m: Machine, s: EspSound) => s.into?.shape.sides ?? 0,
    'int lastError()': (_m: Machine, s: EspSound) => s.error,
    'bool truth()': (_m: Machine, s: EspSound) => Number(!!(s.out ?? s.into)),
    'uint8_t* recordWAV(size_t rec_seconds, size_t* out_size)': (m: Machine, s: EspSound, seconds: number, size: Ref) => {
      size.at[size.i] = 0;
      if (!s.into) return s.read(m, 0, () => 0);
      const { rate, bits, sides } = s.into.shape;
      const count = seconds * rate * sampleBytes(bits) * sides;
      const room = extraFree(m) || 180_000;
      if (count + 44 > room) {
        const kb = Math.ceil(count / 1024);
        m.world.note('sound room', `Kayıt belleğe sığmıyor: ${kb} KB gerekiyor. Süreyi ya da örnek hızını düşür, ek belleği (PSRAM) olan bir kart seç ya da sesi parça parça hafıza kartına yaz.`, `The recording does not fit into the memory: it needs ${kb} KB. Record for a shorter time or with fewer samples, choose a board with extra memory (PSRAM), or write the sound on a memory card piece by piece.`);
        return 0;
      }
      return s.read(m, count, (bytes) => {
        size.at[size.i] = bytes.length + 44;
        return new Ref([...wavHead(bytes.length, rate, bits, sides), ...bytes], 0);
      });
    },
    'void playWAV(const uint8_t* data, size_t len)': (m: Machine, s: EspSound, data: Ref, count: number) => {
      const bytes = Uint8Array.from(data.at.slice(data.i, data.i + count) as number[]);
      const wav = readWav(bytes);
      if (!wav) return void m.world.note('sound wav', 'playWAV() bir WAV dosyası bekliyor: başında "RIFF" ve "WAVE" yazan, sıkıştırılmamış (PCM) ses.', 'playWAV() expects a WAV file: sound that is not compressed (PCM) and begins with "RIFF" and "WAVE".');
      if (!s.out) return void s.write(m, bytes);
      s.out.shape = wav.shape;
      s.write(m, wav.samples);
      if (m.wait) m.wait.silent = true;
    },
  },
};
const ESP_I2S: Library = {
  instead: { rp2040: 'I2S.h' },
  needs: ['esp_err.h'],
  classes: { I2SClass: ESP_CLASS },
  constants: { I2S_MODE_STD: STANDARD, I2S_MODE_TDM: 1, I2S_MODE_PDM_TX: SPEAKS_PDM, I2S_MODE_PDM_RX: HEARS_PDM, ...Object.fromEntries(BITS.map((n) => [`I2S_DATA_BIT_WIDTH_${n}BIT`, n])), I2S_SLOT_MODE_MONO: 1, I2S_SLOT_MODE_STEREO: 2, I2S_STD_SLOT_LEFT: 1, I2S_STD_SLOT_RIGHT: 2, I2S_STD_SLOT_BOTH: 3, I2S_PDM_SLOT_RIGHT: 1, I2S_PDM_SLOT_LEFT: 2, I2S_PDM_SLOT_BOTH: 3, I2S_RX_TRANSFORM_NONE: 0, I2S_RX_TRANSFORM_32_TO_16: 1, I2S_RX_TRANSFORM_16_STEREO_TO_MONO: 2 },
  code: 'typedef int i2s_mode_t; typedef int i2s_data_bit_width_t; typedef int i2s_slot_mode_t; typedef int i2s_rx_transform_t;',
};

// driver/i2s.h

/** The older driver of ESP-IDF, which most examples on the web use. */
interface Port {
  rate: number;
  bits: number;
  sides: 1 | 2;
  right: boolean;
  room: number;
  mode: number;
  pins?: SoundLines;
  out?: SoundOut | undefined;
  into?: SoundIn | undefined;
}
const ports = new WeakMap<Machine, Map<number, Port>>();
const portsOf = (m: Machine): Map<number, Port> => {
  let all = ports.get(m);
  if (!all) ports.set(m, (all = new Map()));
  return all;
};
const [WRONG, FAULT] = [0x102, 0x103];
const MODE = { MASTER: 1, SLAVE: 2, TX: 4, RX: 8, DAC_BUILT_IN: 16, ADC_BUILT_IN: 32, PDM: 64 };

/** Starts over with the settings of now. */
function wake(m: Machine, port: Port): void {
  const now = second(m);
  port.out?.hush(now);
  port.out = port.into = undefined;
  const { pins, rate, bits, sides, right, mode, room } = port;
  if (!pins) return;
  const lines = { ...pins, ...(mode & MODE.PDM && { word: undefined, clock: pins.word! }) };
  const shape = { rate, bits, sides, right };
  if (mode & MODE.TX && lines.out !== undefined) port.out = new SoundOut(m.world.bus, note(m), lines, { ...shape }, room);
  if (mode & MODE.RX && lines.in !== undefined) port.into = new SoundIn(m.world.bus, note(m), lines, { ...shape }, room, now);
}

function install(m: Machine, number: number, config: Ref | 0): number {
  takes(m, 0, 300);
  const all = portsOf(m);
  if (!(config instanceof Ref)) return WRONG;
  if (all.has(number)) {
    m.world.note('sound twice', `I2S_NUM_${number} zaten kurulu: i2s_driver_install() ikinci kez çağrıldı. Önce i2s_driver_uninstall() çağır ya da öteki portu kullan.`, `I2S_NUM_${number} is installed already: i2s_driver_install() was called twice. Call i2s_driver_uninstall() first, or use the other port.`);
    return FAULT;
  }
  const [mode, rate, bits, format, , , count, length] = config.at[config.i] as number[];
  if (mode! & (MODE.DAC_BUILT_IN | MODE.ADC_BUILT_IN)) {
    m.world.note('sound dac', "Coff'ta I2S sesi kartın kendi DAC ya da ADC pinlerinden geçmez. Bir I2S yükselteci ya da mikrofonu bağla, ya da dacWrite() ve analogRead() kullan.", 'In Coff the sound of I2S does not go through the DAC or ADC pins of the board. Connect an amplifier or a microphone with I2S, or use dacWrite() and analogRead().');
    return WRONG;
  }
  if (!BITS.includes(bits!) || !(rate! > 0) || !(mode! & (MODE.TX | MODE.RX))) return WRONG;
  if (count! < 2 || count! > 128 || length! < 8 || length! > 1024) {
    m.world.note('sound buffers', `Bellek ayarları geçersiz: dma_buf_count 2 ile 128, dma_buf_len 8 ile 1024 arasında olmalı. Şimdi ${count} ve ${length}.`, `The settings of the memory are not valid: dma_buf_count has to be between 2 and 128, dma_buf_len between 8 and 1024. Now they are ${count} and ${length}.`);
    return WRONG;
  }
  all.set(number, { mode: mode!, rate: rate!, bits: bits!, sides: format! >= 3 ? 1 : 2, right: format === 3, room: count! * length! });
  return 0;
}

/** What `i2s_set_pin` and `i2s_write` need: the port, or the code of the mistake. */
const portOf = (m: Machine, number: number): Port | undefined => {
  const port = portsOf(m).get(number);
  if (!port) m.world.note('sound port', `I2S_NUM_${number} kurulu değil. Önce i2s_driver_install(), sonra i2s_set_pin() çağır ve verdikleri değerin ESP_OK olduğuna bak.`, `I2S_NUM_${number} is not installed. Call i2s_driver_install() and then i2s_set_pin(), and look whether both give ESP_OK.`);
  return port;
};
const patienceOf = (ticks: number): number => (ticks >= 0xffffffff || ticks < 0 ? Infinity : ticks / 1000);
const fill = (to: Ref | 0, n: number): void => {
  if (to instanceof Ref) to.at[to.i] = n;
};
function transfer(m: Machine, number: number, way: 'out' | 'into'): Port | number {
  const port = portOf(m, number);
  if (!port) return WRONG;
  if (port[way]) return port;
  const name = way === 'out' ? 'i2s_write()' : 'i2s_read()';
  if (!port.pins) m.world.note('sound no pins', `${name} pinleri bilmiyor: önce i2s_set_pin() çağır.`, `${name} knows no pins: call i2s_set_pin() first.`);
  else m.world.note('sound mode', `${name} bu portta çalışmaz. mode içinde ${way === 'out' ? 'I2S_MODE_TX' : 'I2S_MODE_RX'}, pinlerde de ${way === 'out' ? 'data_out_num' : 'data_in_num'} olmalı.`, `${name} does not work on this port. mode needs ${way === 'out' ? 'I2S_MODE_TX' : 'I2S_MODE_RX'}, and the pins need ${way === 'out' ? 'data_out_num' : 'data_in_num'}.`);
  return WRONG;
}

const CHANNELS = ['RIGHT_LEFT', 'ALL_RIGHT', 'ALL_LEFT', 'ONLY_RIGHT', 'ONLY_LEFT'];
const LEGACY: Library = {
  instead: { rp2040: 'I2S.h', avr: '', esp8266: '', other: '' },
  needs: ['esp_err.h'],
  constants: {
    I2S_NUM_0: 0, I2S_NUM_1: 1, I2S_NUM_MAX: 2, I2S_PIN_NO_CHANGE: -1,
    ...Object.fromEntries(Object.entries(MODE).map(([name, n]) => [`I2S_MODE_${name}`, n])),
    ...Object.fromEntries(BITS.map((n) => [`I2S_BITS_PER_SAMPLE_${n}BIT`, n])),
    I2S_BITS_PER_CHAN_DEFAULT: 0,
    ...Object.fromEntries(BITS.map((n) => [`I2S_BITS_PER_CHAN_${n}BIT`, n])),
    I2S_CHANNEL_MONO: 1, I2S_CHANNEL_STEREO: 2,
    ...Object.fromEntries(CHANNELS.map((name, i) => [`I2S_CHANNEL_FMT_${name}`, i])),
    I2S_COMM_FORMAT_STAND_I2S: 1, I2S_COMM_FORMAT_STAND_MSB: 2, I2S_COMM_FORMAT_STAND_PCM_SHORT: 4, I2S_COMM_FORMAT_STAND_PCM_LONG: 12,
    I2S_COMM_FORMAT_I2S: 1, I2S_COMM_FORMAT_I2S_MSB: 1, I2S_COMM_FORMAT_I2S_LSB: 2, I2S_COMM_FORMAT_PCM: 4, I2S_COMM_FORMAT_PCM_SHORT: 4, I2S_COMM_FORMAT_PCM_LONG: 8,
    ...Object.fromEntries([1, 2, 3, 4, 5, 6].map((n) => [`ESP_INTR_FLAG_LEVEL${n}`, 1 << n])), ESP_INTR_FLAG_IRAM: 1 << 10,
    I2S_MCLK_MULTIPLE_DEFAULT: 0, I2S_MCLK_MULTIPLE_128: 128, I2S_MCLK_MULTIPLE_256: 256, I2S_MCLK_MULTIPLE_384: 384, I2S_MCLK_MULTIPLE_512: 512,
  },
  code: `typedef int i2s_port_t; typedef int i2s_mode_t; typedef int i2s_bits_per_sample_t; typedef int i2s_bits_per_chan_t; typedef int i2s_channel_t; typedef int i2s_channel_fmt_t; typedef int i2s_comm_format_t; typedef int i2s_mclk_multiple_t;
struct i2s_config_t { i2s_mode_t mode; uint32_t sample_rate; i2s_bits_per_sample_t bits_per_sample; i2s_channel_fmt_t channel_format; i2s_comm_format_t communication_format; int intr_alloc_flags; int dma_buf_count; int dma_buf_len; bool use_apll; bool tx_desc_auto_clear; int fixed_mclk; i2s_mclk_multiple_t mclk_multiple; i2s_bits_per_chan_t bits_per_chan; };
typedef i2s_config_t i2s_driver_config_t;
struct i2s_pin_config_t { int mck_io_num; int bck_io_num; int ws_io_num; int data_out_num; int data_in_num; };`,
  aliases: { i2s_config_t: { dma_desc_num: 'dma_buf_count', dma_frame_num: 'dma_buf_len' } },
  functions: {
    'esp_err_t i2s_driver_install(i2s_port_t i2s_num, const i2s_config_t* i2s_config, int queue_size, void* i2s_queue)': install,
    'esp_err_t i2s_driver_uninstall(i2s_port_t i2s_num)': (m: Machine, number: number) => {
      portsOf(m).get(number)?.out?.hush(second(m));
      return portsOf(m).delete(number) ? 0 : FAULT;
    },
    'esp_err_t i2s_set_pin(i2s_port_t i2s_num, const i2s_pin_config_t* pin)': (m: Machine, number: number, config: Ref | 0) => {
      const port = portOf(m, number);
      if (!port) return WRONG;
      if (!(config instanceof Ref)) return WRONG;
      const [, clock, word, out, into] = config.at[config.i] as number[];
      if (word! < 0 || (clock! < 0 && !(port.mode & MODE.PDM))) return WRONG;
      port.pins = { clock: clock!, word: word!, out: at(out!), in: at(into!) };
      wake(m, port);
      return 0;
    },
    'esp_err_t i2s_write(i2s_port_t i2s_num, const any src, size_t size, size_t* bytes_written, uint32_t ticks_to_wait)': (m: Machine, number: number, from: unknown, t: Type, count: number, done: Ref | 0, ticks: number) => {
      fill(done, 0);
      const port = transfer(m, number, 'out');
      return typeof port === 'number' ? port : send(m, port.out!, taken(m, from, t, count), patienceOf(ticks), (n) => (fill(done, n), 0));
    },
    'esp_err_t i2s_read(i2s_port_t i2s_num, any dest, size_t size, size_t* bytes_read, uint32_t ticks_to_wait)': (m: Machine, number: number, to: unknown, t: Type, count: number, done: Ref | 0, ticks: number) => {
      fill(done, 0);
      const port = transfer(m, number, 'into');
      return typeof port === 'number' ? port : fetch(m, port.into!, count, patienceOf(ticks), (bytes) => (given(m, to, t, bytes), fill(done, bytes.length), 0));
    },
    'esp_err_t i2s_zero_dma_buffer(i2s_port_t i2s_num)': (m: Machine, number: number) => {
      const port = portOf(m, number);
      port?.out?.hush(second(m));
      return port ? 0 : WRONG;
    },
    'esp_err_t i2s_start(i2s_port_t i2s_num)': (m: Machine, number: number) => {
      const port = portOf(m, number);
      port?.into?.hush(second(m));
      return port ? 0 : WRONG;
    },
    'esp_err_t i2s_stop(i2s_port_t i2s_num)': (m: Machine, number: number) => {
      const port = portOf(m, number);
      port?.out?.hush(second(m));
      return port ? 0 : WRONG;
    },
    'esp_err_t i2s_set_sample_rates(i2s_port_t i2s_num, uint32_t rate)': (m: Machine, number: number, rate: number) => {
      const port = portOf(m, number);
      if (!port || rate <= 0) return WRONG;
      port.rate = rate;
      wake(m, port);
      return 0;
    },
    'esp_err_t i2s_set_clk(i2s_port_t i2s_num, uint32_t rate, uint32_t bits_cfg, i2s_channel_t ch)': (m: Machine, number: number, rate: number, bits: number, sides: number) => {
      const port = portOf(m, number);
      if (!port || rate <= 0 || !BITS.includes(bits & 0xffff)) return WRONG;
      Object.assign(port, { rate, bits: bits & 0xffff, sides: sides === 1 ? 1 : 2 });
      wake(m, port);
      return 0;
    },
    'float i2s_get_clk(i2s_port_t i2s_num)': (m: Machine, number: number) => portOf(m, number)?.rate ?? 0,
  },
};

// I2S.h of the core for the Pico

const INPUT_PULLUP = 2;
/** `I2S` of the core for the Pico: PIO makes the lines, and the word clock always lies on the pin after the bit clock. */
class PicoSound {
  clock = 26;
  outPin = 28;
  inPin = 28;
  private readonly way: number;
  private swapped = false;
  rate = 48_000;
  bits = 16;
  private pieces = 6;
  private words = 0;
  out: SoundOut | undefined;
  into: SoundIn | undefined;
  readonly caller = new Caller();
  /** Samples of `read()` that came with the one it gave. */
  private extra: number[] = [];

  constructor(way: number) {
    this.way = way;
    if (way === INPUT_PULLUP) this.inPin = 22;
  }
  swap(): number {
    this.swapped = true;
    return 1;
  }
  get on(): boolean {
    return !!(this.out ?? this.into);
  }
  memory(pieces: number, words: number): number {
    if (this.on || pieces < 3 || words < 8) return 0;
    this.pieces = pieces;
    this.words = words;
    return 1;
  }
  /** Bytes of one of its pieces. */
  get piece(): number {
    return (this.words || (this.bits > 16 ? 128 : 64)) * 4;
  }
  begin(m: Machine): number {
    takes(m, 0, 300);
    if (this.on) return 0;
    const [clock, word] = this.swapped ? [this.clock + 1, this.clock] : [this.clock, this.clock + 1];
    // A word of 32 bits holds both sides of 16 bits, or one side of more.
    const room = (this.pieces * this.piece) / (2 * sampleBytes(this.bits));
    const shape: SoundShape = { rate: this.rate, bits: this.bits, sides: 2 };
    if (this.way !== 0) this.out = new SoundOut(m.world.bus, note(m), { clock, word, out: this.outPin }, { ...shape }, room);
    if (this.way !== 1) this.into = new SoundIn(m.world.bus, note(m), { clock, word, in: this.inPin }, { ...shape }, room, second(m));
    return 1;
  }
  end(m: Machine): number {
    this.out?.hush(second(m));
    this.out = this.into = undefined;
    return 1;
  }
  pace(rate: number): number {
    this.rate = rate;
    if (this.out) this.out.shape = { ...this.out.shape, rate };
    return 1;
  }
  /** Writes numbers as they are, one for each side in turn. */
  write(m: Machine, values: readonly number[], then: unknown = values.length): unknown {
    if (!this.out) return this.silent(m, 'write');
    const size = sampleBytes(this.bits);
    const bytes = Uint8Array.from({ length: values.length * size }, (_, i) => values[Math.floor(i / size)]! >> (8 * (i % size)));
    return send(m, this.out, bytes, Infinity, () => then);
  }
  send(m: Machine, bytes: Uint8Array): unknown {
    return this.out ? send(m, this.out, bytes.subarray(0, bytes.length & ~3), 0, (n) => n) : this.silent(m, 'write');
  }
  /** Numbers of both sides. */
  both(m: Machine, then: (left: number, right: number) => unknown): unknown {
    if (!this.into) return this.silent(m, 'read');
    const size = sampleBytes(this.bits);
    return fetch(m, this.into, size * 2, Infinity, (b) => {
      const v = new DataView(b.buffer);
      const one = (i: number) => (size === 1 ? v.getInt8(i) : size === 2 ? v.getInt16(i, true) : v.getInt32(i, true));
      return then(one(0), one(size));
    });
  }
  one(m: Machine): unknown {
    return this.extra.length ? this.extra.pop() : this.both(m, (left, right) => (this.extra.push(right), left));
  }
  take(m: Machine, count: number, then: (bytes: Uint8Array) => unknown): unknown {
    if (!this.into) return this.silent(m, 'read');
    return fetch(m, this.into, Math.min(count & ~3, this.into.ready(second(m))), 0, then);
  }
  silent(m: Machine, what: 'write' | 'read'): number {
    m.world.note(
      `sound ${what}`,
      this.on ? `${what}() bu nesnede çalışmaz: ses ${what === 'write' ? 'çalmak için I2S ses(OUTPUT)' : 'dinlemek için I2S ses(INPUT)'} yaz.` : `${what}() bir şey yapmıyor, çünkü I2S başlatılmadı. Önce begin() çağır ve 1 verdiğine bak.`,
      this.on ? `${what}() does not work with this object: write ${what === 'write' ? 'I2S sound(OUTPUT) to play' : 'I2S sound(INPUT) to listen'}.` : `${what}() does nothing, because I2S was not started. Call begin() first, and look whether it gives 1.`,
    );
    return 0;
  }
}
const pinSetter = (set: (s: PicoSound, pin: number) => void) => (_m: Machine, s: PicoSound, pin: number) => (s.on ? 0 : (set(s, pin), 1));
const pair = (bits: number) => ({
  [`size_t write${bits}(int32_t l, int32_t r)`]: (m: Machine, s: PicoSound, l: number, r: number) => s.write(m, [l, r], 1),
  [`bool read${bits}(any l, any r)`]: (m: Machine, s: PicoSound, l: Ref, _l: Type, r: Ref) => s.both(m, (a, b) => (fill(l, a), fill(r, b), 1)),
});
const PICO: Library = {
  instead: { esp32: 'ESP_I2S.h', avr: '', esp8266: '', other: '' },
  classes: {
    I2S: {
      make: {
        '()': () => new PicoSound(1),
        '(int direction)': (_m: Machine, way: number) => new PicoSound(way),
        '(int direction, int bclk, int data)': (_m: Machine, way: number, clock: number, data: number) => Object.assign(new PicoSound(way), { clock, outPin: data, inPin: data }),
      },
      methods: {
        'bool setBCLK(int pin)': pinSetter((s, pin) => (s.clock = pin)),
        'bool setDATA(int pin)': pinSetter((s, pin) => (s.outPin = s.inPin = pin)),
        'bool setDOUT(int pin)': pinSetter((s, pin) => (s.outPin = pin)),
        'bool setDIN(int pin)': pinSetter((s, pin) => (s.inPin = pin)),
        'bool setMCLK(int pin)': (_m: Machine, s: PicoSound) => Number(!s.on),
        'bool setMCLKmult(int mult)': (_m: Machine, s: PicoSound, n: number) => Number(!s.on && n % 64 === 0),
        'bool swapClocks()': (_m: Machine, s: PicoSound) => (s.on ? 0 : s.swap()),
        'bool setBitsPerSample(int bits)': (_m: Machine, s: PicoSound, bits: number) => (s.on || !BITS.includes(bits) ? 0 : ((s.bits = bits), 1)),
        'bool setBuffers(size_t buffers, size_t words, int32_t silence = 0)': (_m: Machine, s: PicoSound, pieces: number, words: number) => s.memory(pieces, words),
        'bool setFrequency(int rate)': (_m: Machine, s: PicoSound, rate: number) => s.pace(rate),
        'bool setSysClk(int rate)': () => 1,
        'bool setStereo(bool stereo = true)': (_m: Machine, _s: PicoSound, on: number) => on,
        'bool begin()': (m: Machine, s: PicoSound) => s.begin(m),
        'bool begin(long rate)': (m: Machine, s: PicoSound, rate: number) => (s.pace(rate), s.begin(m)),
        'bool end()': (m: Machine, s: PicoSound) => s.end(m),
        'void flush()': (m: Machine, s: PicoSound) => {
          s.out?.flush(second(m));
          if (s.out && s.out.until * 1e6 > m.time) m.wait = { until: s.out.until * 1e6, silent: true };
        },
        'int available()': (m: Machine, s: PicoSound) => s.into?.ready(second(m)) ?? 0,
        'int availableForWrite()': (m: Machine, s: PicoSound) => s.out?.free(second(m)) ?? 0,
        'size_t write(int32_t sample)': (m: Machine, s: PicoSound, v: number) => s.write(m, [v]),
        'size_t write(const any buffer, size_t size)': (m: Machine, s: PicoSound, from: unknown, t: Type, count: number) => s.send(m, taken(m, from, t, count)),
        'int read()': (m: Machine, s: PicoSound) => s.one(m),
        'size_t read(any buffer, size_t size)': (m: Machine, s: PicoSound, to: unknown, t: Type, count: number) => s.take(m, count, (bytes) => (given(m, to, t, bytes), bytes.length)),
        'void onTransmit(function run)': (m: Machine, s: PicoSound, run: unknown) => s.caller.set(m, run, () => (s.out?.free(second(m)) ?? 0) >= s.piece),
        'void onReceive(function run)': (m: Machine, s: PicoSound, run: unknown) => s.caller.set(m, run, () => (s.into?.ready(second(m)) ?? 0) >= s.piece),
        ...Object.assign({}, ...BITS.map(pair)),
      },
    },
  },
};

// PDM.h

const listed = (all: readonly number[], or: string): string => `${all.slice(0, -1).join(', ')} ${or} ${all.at(-1)}`;

/** The microphone on a board of Arduino. The chip fills one of two memories while the program reads the other. */
class BoardMic {
  private into: SoundIn | undefined;
  private size = 512;
  private gain = 20;
  /** Bytes of the full memory that the program has not read yet. */
  private full: Uint8Array = new Uint8Array(0);
  private readonly caller = new Caller();
  /** Pins that the program chose itself. */
  private own: NonNullable<Chip['mic']> | undefined;

  begin(m: Machine, sides: number, rate: number): number {
    takes(m, 0, 1000);
    const { family } = m.world.chip;
    const mic = this.own ?? m.world.chip.mic;
    this.end();
    if (!mic) {
      m.world.note('sound no mic', 'Bu kartta PDM mikrofonu yok: PDM.begin() 0 verir. Nano 33 BLE Sense ya da Nano RP2040 Connect seç.', 'This board has no PDM microphone: PDM.begin() gives 0. Choose a Nano 33 BLE Sense or a Nano RP2040 Connect.');
      return 0;
    }
    if (sides !== 1 && sides !== 2) return 0;
    // The package of Adafruit, which Seeed uses too, knows more speeds than that of Arduino.
    const rates = !this.own && mic.power === undefined ? [16_000, 41_667] : [16_000, 20_000, 25_000, 31_250, 33_333, 40_000, 41_667, 50_000, 62_500];
    if (family !== 'rp2040' && !rates.includes(rate)) {
      m.world.note('sound rate', `Bu kartın mikrofonu saniyede yalnız ${listed(rates, 'ya da')} örnek verir, program ise ${rate} istedi: PDM.begin() 0 verir.`, `The microphone of this board only gives ${listed(rates, 'or')} samples a second, but the program asked for ${rate}: PDM.begin() gives 0.`);
      return 0;
    }
    if (mic.power !== undefined) m.world.drive(mic.power, 'high');
    this.into = new SoundIn(m.world.bus, note(m), mic, { rate, bits: 16, sides: sides === 2 ? 2 : 1 }, (2 * this.size) / 2 / sides, second(m));
    return 1;
  }
  end(): void {
    this.into = undefined;
    this.full = new Uint8Array(0);
  }
  plug = (data: number, clock: number, power: number): void => void (this.own = { clock, in: data, power: power < 0 ? undefined : power });
  /** Whether a memory has just become full. What nobody read from the one before is lost. */
  private turn(m: Machine): boolean {
    const { into, size, gain } = this;
    if (!into || into.ready(second(m)) < size) return false;
    const loud = 10 ** ((gain - 20) / 40);
    this.full = writeSamples(readSamples(into.read(size, second(m)), 16).map((v) => v * loud), 16);
    return true;
  }
  tell = (m: Machine, run: unknown): void => this.caller.set(m, run, () => this.turn(m));
  available(m: Machine): number {
    if (!this.full.length) this.turn(m);
    return this.full.length;
  }
  read(m: Machine, count: number): Uint8Array {
    takes(m, 0, 5);
    const bytes = this.full.slice(0, Math.min(count, this.available(m)));
    this.full = this.full.slice(bytes.length);
    return bytes;
  }
  louder = (gain: number): void => void (this.gain = Math.max(0, Math.min(80, gain)));
  resize = (size: number): void => void (this.size = Math.max(4, size & ~3));
  get room(): number {
    return this.size;
  }
}
const PDM: Library = {
  instead: { esp32: 'ESP_I2S.h', avr: '', esp8266: '' },
  classes: {
    PDMClass: {
      make: { '()': () => new BoardMic() },
      methods: {
        'int begin(int channels, int rate)': (m: Machine, p: BoardMic, sides: number, rate: number) => p.begin(m, sides, rate),
        'void end()': (_m: Machine, p: BoardMic) => p.end(),
        'void setPins(int data, int clock, int power)': (_m: Machine, p: BoardMic, data: number, clock: number, power: number) => p.plug(data, clock, power),
        'int available()': (m: Machine, p: BoardMic) => p.available(m),
        'int read(any buffer, size_t size)': (m: Machine, p: BoardMic, to: unknown, t: Type, count: number) => {
          const bytes = p.read(m, count);
          given(m, to, t, bytes);
          return bytes.length;
        },
        'void onReceive(function run)': (m: Machine, p: BoardMic, run: unknown) => p.tell(m, run),
        'void setGain(int gain)': (_m: Machine, p: BoardMic, gain: number) => p.louder(gain),
        'void setBufferSize(int size)': (_m: Machine, p: BoardMic, size: number) => p.resize(size),
        'size_t getBufferSize()': (_m: Machine, p: BoardMic) => p.room,
      },
    },
  },
  objects: { PDM: ['PDMClass', () => new BoardMic()] },
};

// WAV files

/** The head of a WAV file. */
function wavHead(count: number, rate: number, bits: number, sides: number): Uint8Array {
  const head = new Uint8Array(44);
  const to = new DataView(head.buffer);
  const frame = sampleBytes(bits) * sides;
  for (const [place, word] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']] as const) for (let i = 0; i < 4; i++) head[place + i] = word.charCodeAt(i);
  to.setUint32(4, 36 + count, true);
  to.setUint32(16, 16, true);
  to.setUint16(20, 1, true);
  to.setUint16(22, sides, true);
  to.setUint32(24, rate, true);
  to.setUint32(28, rate * frame, true);
  to.setUint16(32, frame, true);
  to.setUint16(34, bits, true);
  to.setUint32(40, count, true);
  return head;
}
/** The sound in a WAV file. Undefined when it is none, or when it is compressed. */
function readWav(bytes: Uint8Array): { shape: SoundShape; samples: Uint8Array } | undefined {
  const from = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const word = (i: number) => String.fromCharCode(...bytes.subarray(i, i + 4));
  if (bytes.length < 44 || word(0) !== 'RIFF' || word(8) !== 'WAVE' || from.getUint16(20, true) !== 1) return undefined;
  const shape: SoundShape = { sides: from.getUint16(22, true) === 2 ? 2 : 1, rate: from.getUint32(24, true), bits: from.getUint16(34, true) };
  for (let i = 12; i + 8 <= bytes.length; i += 8 + from.getUint32(i + 4, true)) if (word(i) === 'data') return { shape, samples: bytes.slice(i + 8, i + 8 + from.getUint32(i + 4, true)) };
  return undefined;
}

export const SOUND: Record<string, Library> = { 'ESP_I2S.h': ESP_I2S, 'driver/i2s.h': LEGACY, 'I2S.h': PICO, 'PDM.h': PDM };
