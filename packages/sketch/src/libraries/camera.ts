import { jpeg } from '../jpeg.ts';
import type { Library } from '../library.ts';
import { Ref, type Machine } from '../machine.ts';
import { extraFree, extraSize } from '../psram.ts';
import { dress, fit, look, VIEWS, type Looks, type Picture } from '../view.ts';
import { bytesOf } from './radio-bytes.ts';
import type { Type } from '../types.ts';

/** Sizes of a picture in the order of the library. */
const SIZES = {
  '96X96': [96, 96], QQVGA: [160, 120], '128X128': [128, 128], QCIF: [176, 144], HQVGA: [240, 176], '240X240': [240, 240], QVGA: [320, 240], '320X320': [320, 320], CIF: [400, 296],
  HVGA: [480, 320], VGA: [640, 480], SVGA: [800, 600], XGA: [1024, 768], HD: [1280, 720], SXGA: [1280, 1024], UXGA: [1600, 1200], FHD: [1920, 1080], P_HD: [720, 1280], P_3MP: [864, 1536],
  QXGA: [2048, 1536], QHD: [2560, 1440], WQXGA: [2560, 1600], P_FHD: [1080, 1920], QSXGA: [2560, 1920], '5MP': [2592, 1944],
} as const;
const SIZE_NAMES = Object.keys(SIZES) as (keyof typeof SIZES)[];
const FORMATS = ['RGB565', 'YUV422', 'YUV420', 'GRAYSCALE', 'JPEG', 'RGB888', 'RAW', 'RGB444', 'RGB555', 'RAW8'];
const [RGB565, YUV422, GRAYSCALE, JPEG] = [0, 1, 3, 4];

const SENSORS = { OV2640: { pid: 0x26, most: 'UXGA', address: 0x30 }, OV3660: { pid: 0x3660, most: 'QXGA', address: 0x3c }, OV5640: { pid: 0x5640, most: '5MP', address: 0x3c } } as const;

/** Errors of the chip itself, as esp_err.h counts them. */
const [NO_MEMORY, INVALID_STATE, NOT_FOUND] = [0x101, 0x103, 0x105];
const CAMERA_ERRORS = { NOT_DETECTED: 0x20001, FAILED_TO_SET_FRAME_SIZE: 0x20002, FAILED_TO_SET_OUT_FORMAT: 0x20003, NOT_SUPPORTED: 0x20004 };

/** Places of the fields of `camera_config_t`. */
const LINES = ['PWDN', 'RESET', 'XCLK', 'SDA', 'SCL', 'D7', 'D6', 'D5', 'D4', 'D3', 'D2', 'D1', 'D0', 'VSYNC', 'HREF', 'PCLK'] as const;
const FIELDS = ['pin_pwdn', 'pin_reset', 'pin_xclk', 'pin_sccb_sda', 'pin_sccb_scl', 'pin_d7', 'pin_d6', 'pin_d5', 'pin_d4', 'pin_d3', 'pin_d2', 'pin_d1', 'pin_d0', 'pin_vsync', 'pin_href', 'pin_pclk'];
/** Without these the chip finds no camera. With one of the others wrong it finds it, but no picture ever comes. */
const FIRST = new Set<string>(['PWDN', 'XCLK', 'SDA', 'SCL']);

/** One place for a picture: when it was taken, and what there was to see then. */
interface Shot {
  at: number;
  view: number;
  lamp: number;
  held: Picture | undefined;
}

interface Camera {
  format: number;
  size: number;
  quality: number;
  /** The newest picture, and not the one that lay there longest. */
  latest: boolean;
  /** Microseconds from one picture to the next with the clock that the program gives. */
  clock: number;
  /** A line that is joined to another pin than the program says. */
  broken: boolean;
  free: Shot[];
  looks: Looks;
  /** Everything else that a program sets and reads back. */
  kept: Map<string, number>;
  /** The one struct of the sensor. */
  sensor?: unknown[];
  last?: Picture;
}

const cameras = new WeakMap<Machine, Camera>();
/** What a list of bytes shows, so that it can be turned into another form without reading it dot by dot. */
const shown = new WeakMap<unknown[], Picture>();

/** The last picture that a program took. */
export const photoOf = (m: Machine): Picture | undefined => cameras.get(m)?.last;

const plain = (): Looks => ({ brightness: 0, contrast: 0, saturation: 0, effect: 0, mirror: false, flip: false, bars: false });

const lampOf = (m: Machine): number => {
  const pin = m.world.chip.camera?.lamp;
  return pin === undefined ? 0 : Math.min(1, Math.max(0, (m.world.volts(pin) ?? 0) / m.world.chip.volts));
};
const shoot = (m: Machine, at: number): Shot => ({ at, view: m.world.sees?.() ?? 0, lamp: lampOf(m), held: m.world.shown?.() });
/** The sensor sends large pictures less often. */
const lasts = (c: Camera): number => c.clock * (c.size > SIZE_NAMES.indexOf('SVGA') ? 2 : 1);

/** How many bytes one picture takes. Of a JPEG the chip keeps room for a fifth of the dots. */
const roomFor = (format: number, size: number): number => {
  const [w, h] = SIZES[SIZE_NAMES[size]!];
  return w * h * (format === JPEG ? 0.2 : format === GRAYSCALE ? 1 : 2);
};

function init(m: Machine, config: Ref | 0): number {
  const camera = m.world.chip.camera;
  m.time += 120_000;
  if (!camera) {
    m.world.note('camera none', 'Bu kartta kamera yok: esp_camera_init() hata verir. Kameralı bir kart seç, örneğin ESP32-CAM.', 'This board has no camera: esp_camera_init() gives an error. Take a board with one, for example the ESP32-CAM.');
    return NOT_FOUND;
  }
  if (!(config instanceof Ref)) return 0x102;
  if (cameras.has(m)) return INVALID_STATE;
  const c = config.at[config.i] as number[];
  const wrong = LINES.filter((line, i) => c[i] !== camera.pins[line] && !(line === 'RESET' && camera.pins.RESET === -1));
  if (wrong.length) {
    const say = wrong.slice(0, 5).map((line) => `${FIELDS[LINES.indexOf(line)]} = ${camera.pins[line]}`).join(', ');
    const more = wrong.length > 5 ? '…' : '';
    m.world.note(
      'camera pins',
      `Kameranın pinleri bu kartınki değil. Bu kartta şöyle olmalı: ${say}${more}. Örnek programda doğru kartın satırını aç (#define CAMERA_MODEL_…).`,
      `The pins of the camera are not those of this board. Here they have to be: ${say}${more}. In the example program choose the line of your board (#define CAMERA_MODEL_…).`,
    );
  }
  if (wrong.some((line) => FIRST.has(line))) return NOT_FOUND;
  const [xclk, , , format, size, quality, count, place, grab] = c.slice(16) as [number, number, number, number, number, number, number, number, number];
  if (![RGB565, YUV422, GRAYSCALE, JPEG].includes(format)) {
    m.world.note('camera format', `Bu kamera PIXFORMAT_${FORMATS[format] ?? format} vermez. JPEG, RGB565, GRAYSCALE ya da YUV422 seç.`, `This camera does not give PIXFORMAT_${FORMATS[format] ?? format}. Choose JPEG, RGB565, GRAYSCALE or YUV422.`);
    return CAMERA_ERRORS.FAILED_TO_SET_OUT_FORMAT;
  }
  const most = SIZE_NAMES.indexOf(SENSORS[camera.sensor].most);
  const taken = Math.min(size, most);
  const need = roomFor(format, taken) * Math.max(1, count);
  // Of the memory in the chip WiFi and the program leave about this much in one piece.
  const room = place === 1 ? 110_000 : extraFree(m);
  if (need > room) {
    const kb = Math.ceil(need / 1024);
    if (place === 1) m.world.note('camera room', `Resim belleğe sığmıyor: ${kb} KB gerekiyor. fb_location için CAMERA_FB_IN_PSRAM yaz ya da frame_size'ı küçült.`, `The picture does not fit into the memory: it needs ${kb} KB. Write CAMERA_FB_IN_PSRAM for fb_location, or make frame_size smaller.`);
    else if (!extraSize(m)) m.world.note('camera room', `Resimler ek belleğe (PSRAM) yazılır, o ise kapalı. Kartı seç ve ayarlarından PSRAM'i aç, ya da fb_location için CAMERA_FB_IN_DRAM yaz ve frame_size'ı küçült.`, `The pictures go into the extra memory (PSRAM), and that is switched off. Pick the board and switch PSRAM on among its options, or write CAMERA_FB_IN_DRAM for fb_location and make frame_size smaller.`);
    else m.world.note('camera room', `Resimler ek belleğe sığmıyor: ${kb} KB gerekiyor. frame_size ya da fb_count değerini küçült.`, `The pictures do not fit into the extra memory: they need ${kb} KB. Make frame_size or fb_count smaller.`);
    return NO_MEMORY;
  }
  if (camera.socket) m.world.note('camera socket', `Bu kartta yalnız kamera yuvası var. Burada yuvaya bir ${camera.sensor} takılı sayılıyor.`, `This board only has a socket for a camera. Here an ${camera.sensor} counts as plugged in.`);
  const made: Camera = { format, size: taken, quality, latest: grab === 1, clock: (40_000 * 20_000_000) / (xclk > 0 ? xclk : 20_000_000), broken: wrong.some((line) => line !== 'RESET'), free: [], looks: plain(), kept: new Map() };
  for (let i = 0; i < Math.max(1, count); i++) made.free.push(shoot(m, m.time + (i + 1) * lasts(made)));
  cameras.set(m, made);
  return 0;
}

const opened = (m: Machine): Camera | undefined => {
  const c = cameras.get(m);
  if (!c) m.world.note('camera closed', 'Kamera daha açılmadı: önce esp_camera_init() çalışmalı ve ESP_OK vermeli.', 'The camera is not open yet: esp_camera_init() has to run first and give ESP_OK.');
  return c;
};

/** Milliseconds until there is a picture. */
function wait(m: Machine): number {
  const c = opened(m);
  if (!c) return 0;
  if (c.broken || !c.free.length) {
    if (!c.broken) m.world.note('camera full', 'Resimler geri verilmedi: her esp_camera_fb_get() sonrasında esp_camera_fb_return(fb) yaz, yoksa yeni resim gelmez.', 'The pictures were not given back: write esp_camera_fb_return(fb) after each esp_camera_fb_get(), or no new one comes.');
    // That long the library waits for a picture.
    return 4000;
  }
  // Without more than one place the camera cannot go on while the program holds the picture.
  if (c.latest && c.free.length > 1) c.free[0] = shoot(m, Math.max(m.time, Math.min(...c.free.map((s) => s.at))));
  else c.free.sort((a, b) => a.at - b.at);
  return Math.max(0, Math.ceil((c.free[0]!.at - m.time) / 1000));
}

/** Dots as the sensor sends them: of two bytes the higher one comes first. */
function raw(p: Picture, format: number, seconds: number): number[] {
  const out: number[] = [];
  const { rgb } = p;
  // No sensor gives the same number twice, so that a program that compares two pictures needs some patience.
  let grain = Math.floor(seconds * 1000) % 65_521 || 1;
  const noisy = (v: number): number => {
    grain = (grain * 75) % 65_537;
    return Math.max(0, Math.min(255, v + (grain % 5) - 2));
  };
  const gray = (i: number): number => 0.299 * rgb[i]! + 0.587 * rgb[i + 1]! + 0.114 * rgb[i + 2]!;
  for (let i = 0; i < rgb.length; i += 3) {
    if (format === GRAYSCALE) out.push(noisy(gray(i)) | 0);
    else if (format === RGB565) {
      const v = ((noisy(rgb[i]!) >> 3) << 11) | ((noisy(rgb[i + 1]!) >> 2) << 5) | (noisy(rgb[i + 2]!) >> 3);
      out.push(v >> 8, v & 255);
    } else {
      const y = gray(i);
      const color = (i / 3) % 2 ? (rgb[i]! - y) * 0.713 + 128 : (rgb[i + 2]! - y) * 0.564 + 128;
      out.push(noisy(y) | 0, Math.max(0, Math.min(255, color)) | 0);
    }
  }
  return out;
}

/** The scale of the sensor goes the other way round: 0 is the best, 63 the worst. */
const share = (quality: number): number => Math.max(8, 100 - 1.35 * quality);

function take(m: Machine): Ref | 0 {
  const c = cameras.get(m);
  if (!c || c.broken || !c.free.length) return 0;
  const shot = c.free.shift()!;
  const now = shoot(m, m.time);
  if (!shot.held && shot.view === VIEWS.indexOf('dark') && now.lamp > 0.3 && shot.lamp < 0.3)
    m.world.note('camera early', 'Bu resim lamba yanmadan önce çekildi: kamera bir sonraki resmi hemen hazırlar. Lambayı yaktıktan sonra bir resim alıp geri ver, sonrakini kullan.', 'This picture was taken before the lamp went on: the camera gets the next one ready at once. After switching the lamp on, take one picture and give it back, then use the next.');
  const [width, height] = SIZES[SIZE_NAMES[c.size]!];
  const seconds = shot.at / 1e6;
  const picture = dress(shot.held ? fit(shot.held, width, height) : look(VIEWS[shot.view] ?? 'room', seconds, width, height, shot.lamp), c.looks);
  const bytes: unknown[] = c.format === JPEG ? Array.from(jpeg(width, height, picture.rgb, share(c.quality))) : raw(picture, c.format, seconds);
  shown.set(bytes, picture);
  c.last = picture;
  return new Ref([[new Ref(bytes, 0), bytes.length, width, height, c.format, [Math.floor(seconds), Math.floor(shot.at % 1e6)]]], 0);
}

function giveBack(m: Machine, fb: Ref | 0): void {
  const c = cameras.get(m);
  if (!c || !(fb instanceof Ref)) return;
  // The place is filled again at once, with what there is to see now.
  const last = Math.max(m.time, ...c.free.map((s) => s.at));
  c.free.push(shoot(m, last + lasts(c)));
}

/** What a program sets on the sensor, in the order of `camera_status_t`. */
const SETTINGS = ['framesize', 'scale', 'binning', 'quality', 'brightness', 'contrast', 'saturation', 'sharpness', 'denoise', 'special_effect', 'wb_mode', 'awb', 'awb_gain', 'aec', 'aec2', 'ae_level', 'aec_value', 'agc', 'agc_gain', 'gainceiling', 'bpc', 'wpc', 'raw_gma', 'lenc', 'hmirror', 'vflip', 'dcw', 'colorbar'];
const STARTS: Record<string, number> = { awb: 1, awb_gain: 1, aec: 1, aec_value: 300, agc: 1, wpc: 1, raw_gma: 1, lenc: 1, dcw: 1 };
const LOOKS: Record<string, [keyof Looks, least: number, most: number]> = { brightness: ['brightness', -2, 2], contrast: ['contrast', -2, 2], saturation: ['saturation', -2, 2], special_effect: ['effect', 0, 6] };
const FLIPS: Record<string, 'mirror' | 'flip' | 'bars'> = { hmirror: 'mirror', vflip: 'flip', colorbar: 'bars' };

function set(m: Machine, name: string, value: number): number {
  const c = opened(m);
  const camera = m.world.chip.camera;
  if (!c || !camera) return -1;
  takesLine(m);
  if (name === 'framesize') {
    const most = SIZE_NAMES.indexOf(SENSORS[camera.sensor].most);
    if (value < 0 || value > most) return -1;
    if (value > c.size && !c.kept.has('larger')) {
      const first = SIZE_NAMES[Math.max(c.size, c.kept.get('first') ?? 0)]!;
      if (value > (c.kept.get('first') ?? c.size)) {
        m.world.note('camera grows', `Resim için ayrılan yer FRAMESIZE_${first} kadar. Daha büyük resim istiyorsan esp_camera_init() öncesinde frame_size için o büyüklüğü yaz.`, `The room for a picture is as large as FRAMESIZE_${first}. For a larger one write its size in frame_size before esp_camera_init().`);
        return -1;
      }
    }
    if (!c.kept.has('first')) c.kept.set('first', c.size);
    c.size = value;
  } else if (name === 'quality') {
    if (value < 0 || value > 63) return -1;
    c.quality = value;
  } else if (LOOKS[name]) {
    const [look, least, most] = LOOKS[name];
    if (value < least || value > most) return -1;
    Object.assign(c.looks, { [look]: value });
  } else if (FLIPS[name]) c.looks[FLIPS[name]] = value > 0;
  c.kept.set(name, value);
  const at = SETTINGS.indexOf(name);
  if (c.sensor) (c.sensor[4] as number[])[at] = value;
  return 0;
}
/** A few bytes over the two lines to the sensor. */
const takesLine = (m: Machine): void => void (m.time += 300);

const BYTES: Type = { k: 'ptr', to: { k: 'num', name: 'uint8_t', size: 1, signed: false } };

/** The picture behind bytes that a program has: one of this camera, or dots in a list of its own. */
function pictureIn(m: Machine, from: unknown, count: number, width: number, height: number, format: number): Picture | undefined {
  const known = from instanceof Ref && from.i === 0 ? shown.get(from.at) : undefined;
  if (known && (format === JPEG || (known.width === width && known.height === height))) return known;
  if (format === JPEG) {
    m.world.note('camera jpeg', 'Burada yalnız bu kameranın çektiği JPEG resimler açılabilir.', 'Only JPEG pictures that this camera took can be opened here.');
    return undefined;
  }
  const size = format === GRAYSCALE ? 1 : format === 5 ? 3 : 2;
  const bytes = bytesOf(m, from, BYTES, Math.min(count, width * height * size));
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    if (size === 1) rgb.fill(bytes[i] ?? 0, i * 3, i * 3 + 3);
    else if (size === 3) rgb.set([bytes[i * 3 + 2] ?? 0, bytes[i * 3 + 1] ?? 0, bytes[i * 3] ?? 0], i * 3);
    else {
      const v = ((bytes[i * 2] ?? 0) << 8) | (bytes[i * 2 + 1] ?? 0);
      if (format === RGB565) rgb.set([(v >> 8) & 0xf8, (v >> 3) & 0xfc, (v << 3) & 0xf8], i * 3);
      else rgb.fill(v >> 8, i * 3, i * 3 + 3);
    }
  }
  return { width, height, rgb };
}

/** Puts a new list of bytes where the program wants its address and its length. */
function hand(out: Ref, length: Ref, bytes: ArrayLike<number>, picture: Picture): number {
  const list: unknown[] = Array.from(bytes);
  shown.set(list, picture);
  out.at[out.i] = new Ref(list, 0);
  length.at[length.i] = list.length;
  return 1;
}

function toJpeg(m: Machine, from: unknown, count: number, width: number, height: number, format: number, quality: number, out: Ref, length: Ref): number {
  const picture = pictureIn(m, from, count, width, height, format);
  if (!picture) return 0;
  // The chip has to work this out by itself. A picture of 320 by 240 takes it about 60 ms.
  m.time += width * height * 0.8;
  return hand(out, length, jpeg(width, height, picture.rgb, quality, format === GRAYSCALE), picture);
}

/** A file as Windows paints it: 54 bytes in front, then the rows, blue first. A height below zero means from the top. */
function toBmp(m: Machine, from: unknown, count: number, width: number, height: number, format: number, out: Ref, length: Ref): number {
  const picture = pictureIn(m, from, count, width, height, format);
  if (!picture) return 0;
  const [w, h] = [picture.width, picture.height];
  const row = w * 3;
  const all = new Uint8Array(54 + row * h);
  const head = new DataView(all.buffer);
  all.set([0x42, 0x4d]);
  for (const [at, v] of [[2, all.length], [10, 54], [14, 40], [18, w], [22, -h], [34, row * h], [38, 2835], [42, 2835]] as const) head.setInt32(at, v, true);
  head.setUint16(26, 1, true);
  head.setUint16(28, 24, true);
  for (let i = 0; i < w * h * 3; i += 3) all.set([picture.rgb[i + 2]!, picture.rgb[i + 1]!, picture.rgb[i]!], 54 + i);
  m.time += w * h * 0.3;
  return hand(out, length, all, picture);
}

/** Three bytes for each dot, blue first, as the library leaves them. */
function toDots(m: Machine, from: unknown, count: number, format: number, into: Ref): number {
  const known = from instanceof Ref ? shown.get(from.at) : undefined;
  const dots = known ? known.width * known.height : count / (format === GRAYSCALE ? 1 : 2);
  const picture = pictureIn(m, from, count, known?.width ?? dots, known?.height ?? 1, format);
  if (!picture) return 0;
  if (into.at.length - into.i < picture.rgb.length)
    m.stop(`Resim ${picture.rgb.length} bayt tutuyor, ama verdiğin yerde ${into.at.length - into.i} bayt var. Genişlik × yükseklik × 3 bayt ayır.`, `The picture takes ${picture.rgb.length} bytes, but the place you give has ${into.at.length - into.i}. Set aside width × height × 3 bytes.`);
  for (let i = 0; i < picture.rgb.length; i += 3) for (let c = 0; c < 3; c++) into.at[into.i + i + c] = picture.rgb[i + 2 - c];
  m.time += dots * 0.25;
  return 1;
}

/** The functions of a sensor, each with the name of what it sets. */
const SETTERS: readonly (readonly [name: string, sets: string, type?: string])[] = [
  ['set_framesize', 'framesize', 'framesize_t'], ['set_contrast', 'contrast'], ['set_brightness', 'brightness'], ['set_saturation', 'saturation'], ['set_sharpness', 'sharpness'], ['set_denoise', 'denoise'], ['set_gainceiling', 'gainceiling', 'gainceiling_t'],
  ['set_quality', 'quality'], ['set_colorbar', 'colorbar'], ['set_whitebal', 'awb'], ['set_gain_ctrl', 'agc'], ['set_exposure_ctrl', 'aec'], ['set_hmirror', 'hmirror'], ['set_vflip', 'vflip'], ['set_aec2', 'aec2'], ['set_awb_gain', 'awb_gain'],
  ['set_agc_gain', 'agc_gain'], ['set_aec_value', 'aec_value'], ['set_special_effect', 'special_effect'], ['set_wb_mode', 'wb_mode'], ['set_ae_level', 'ae_level'], ['set_dcw', 'dcw'], ['set_bpc', 'bpc'], ['set_wpc', 'wpc'], ['set_raw_gma', 'raw_gma'], ['set_lenc', 'lenc'],
];

const listed = (name: string, start: string, names: readonly string[]): string => `enum ${name} { ${names.map((n) => start + n).join(', ')} };`;

/** The camera of an ESP32 board, by the library of Espressif. */
export const ESP_CAMERA: Library = {
  needs: ['esp_err.h', 'time.h'],
  instead: { avr: '', rp2040: '', esp8266: '', other: '' },
  constants: Object.fromEntries([['ESP_ERR_CAMERA_BASE', 0x20000], ...Object.entries(CAMERA_ERRORS).map(([name, v]) => [`ESP_ERR_CAMERA_${name}`, v]), ...Object.entries({ OV2640_PID: 0x26, OV3660_PID: 0x3660, OV5640_PID: 0x5640, OV7725_PID: 0x77, OV7670_PID: 0x76, GC2145_PID: 0x2145, GC0308_PID: 0x9b })]),
  code: `${listed('pixformat_t', 'PIXFORMAT_', FORMATS)}
${listed('framesize_t', 'FRAMESIZE_', [...SIZE_NAMES, 'INVALID'])}
${listed('gainceiling_t', 'GAINCEILING_', ['2X', '4X', '8X', '16X', '32X', '64X', '128X'])}
enum camera_grab_mode_t { CAMERA_GRAB_WHEN_EMPTY, CAMERA_GRAB_LATEST };
enum camera_fb_location_t { CAMERA_FB_IN_PSRAM, CAMERA_FB_IN_DRAM };
${listed('ledc_timer_t', 'LEDC_TIMER_', ['0', '1', '2', '3'])}
${listed('ledc_channel_t', 'LEDC_CHANNEL_', ['0', '1', '2', '3', '4', '5', '6', '7'])}
struct camera_config_t { ${FIELDS.map((f) => `int ${f};`).join(' ')} int xclk_freq_hz; ledc_timer_t ledc_timer; ledc_channel_t ledc_channel; pixformat_t pixel_format; framesize_t frame_size; int jpeg_quality; size_t fb_count; camera_fb_location_t fb_location; camera_grab_mode_t grab_mode; int sccb_i2c_port; };
struct camera_fb_t { uint8_t *buf; size_t len; size_t width; size_t height; pixformat_t format; struct timeval timestamp; };
struct camera_status_t { framesize_t framesize; bool scale; bool binning; uint8_t quality; int8_t brightness; int8_t contrast; int8_t saturation; int8_t sharpness; uint8_t denoise; uint8_t special_effect; uint8_t wb_mode; uint8_t awb; uint8_t awb_gain; uint8_t aec; uint8_t aec2; int8_t ae_level; uint16_t aec_value; uint8_t agc; uint8_t agc_gain; uint8_t gainceiling; uint8_t bpc; uint8_t wpc; uint8_t raw_gma; uint8_t lenc; uint8_t hmirror; uint8_t vflip; uint8_t dcw; uint8_t colorbar; };
struct sensor_id_t { uint8_t MIDH; uint8_t MIDL; uint16_t PID; uint8_t VER; };
struct sensor_t { sensor_id_t id; uint8_t slv_addr; int xclk_freq_hz; pixformat_t pixformat; camera_status_t status;
  ${SETTERS.map(([name, , type = 'int']) => `int (*${name})(sensor_t *sensor, ${type} value);`).join('\n  ')}
  int (*init_status)(sensor_t *sensor); int (*reset)(sensor_t *sensor); int (*set_pixformat)(sensor_t *sensor, pixformat_t format);
};
typedef size_t (*jpg_out_cb)(void *arg, size_t index, const void *data, size_t len);
${SETTERS.map(([name, sets, type = 'int']) => `int __${name}(sensor_t *sensor, ${type} value) { return __camera_set("${sets}", (int)value); }`).join('\n')}
int __init_status(sensor_t *sensor) { return 0; }
int __reset(sensor_t *sensor) { return __camera_reset(); }
int __set_pixformat(sensor_t *sensor, pixformat_t format) { return __camera_format((int)format); }
sensor_t *esp_camera_sensor_get() {
  static sensor_t s;
  if (!__camera_sensor(&s)) return NULL;
  ${SETTERS.map(([name]) => `s.${name} = __${name};`).join(' ')}
  s.init_status = __init_status; s.reset = __reset; s.set_pixformat = __set_pixformat;
  return &s;
}
camera_fb_t *esp_camera_fb_get() { int ms = __camera_wait(); if (ms) delay(ms); return __camera_take(); }
bool frame2jpg(camera_fb_t *fb, uint8_t quality, uint8_t **out, size_t *out_len) { return fmt2jpg(fb->buf, fb->len, fb->width, fb->height, fb->format, quality, out, out_len); }
bool frame2bmp(camera_fb_t *fb, uint8_t **out, size_t *out_len) { return fmt2bmp(fb->buf, fb->len, fb->width, fb->height, fb->format, out, out_len); }
bool fmt2jpg_cb(uint8_t *src, size_t src_len, uint16_t width, uint16_t height, pixformat_t format, uint8_t quality, jpg_out_cb cb, void *arg) {
  uint8_t *out = NULL; size_t n = 0;
  if (!fmt2jpg(src, src_len, width, height, format, quality, &out, &n)) return false;
  cb(arg, 0, out, n); cb(arg, n, NULL, 0);
  return true;
}
bool frame2jpg_cb(camera_fb_t *fb, uint8_t quality, jpg_out_cb cb, void *arg) { return fmt2jpg_cb(fb->buf, fb->len, fb->width, fb->height, fb->format, quality, cb, arg); }`,
  // The older names for the two lines of the sensor.
  aliases: { camera_config_t: { pin_sscb_sda: 'pin_sccb_sda', pin_sscb_scl: 'pin_sccb_scl' } },
  functions: {
    'esp_err_t esp_camera_init(const camera_config_t* config)': init,
    'esp_err_t esp_camera_deinit()': (m: Machine) => (cameras.delete(m) ? 0 : INVALID_STATE),
    'void esp_camera_fb_return(camera_fb_t* fb)': giveBack,
    'void esp_camera_return_all()': () => 0,
    'bool esp_camera_available_frames()': (m: Machine) => Number(!!cameras.get(m)?.free.some((s) => s.at <= m.time)),
    'int __camera_wait()': wait,
    'camera_fb_t* __camera_take()': take,
    'int __camera_set(text name, int value)': set,
    'int __camera_reset()': (m: Machine) => {
      const c = opened(m);
      if (!c) return -1;
      c.looks = plain();
      return 0;
    },
    'int __camera_format(int format)': (m: Machine, format: number) => {
      const c = opened(m);
      if (!c || ![RGB565, YUV422, GRAYSCALE, JPEG].includes(format)) return -1;
      c.format = format;
      if (c.sensor) c.sensor[3] = format;
      return 0;
    },
    'bool __camera_sensor(sensor_t* sensor)': (m: Machine, r: Ref) => {
      const [c, camera] = [cameras.get(m), m.world.chip.camera];
      if (!c || !camera) return 0;
      const list = (c.sensor = r.at[r.i] as unknown[]);
      const { pid, address } = SENSORS[camera.sensor];
      Object.assign(list, { 0: [0x7f, 0xa2, pid, pid === 0x26 ? 0x42 : 0], 1: address, 2: 20_000_000, 3: c.format });
      list[4] = SETTINGS.map((name) => c.kept.get(name) ?? (name === 'framesize' ? c.size : name === 'quality' ? c.quality : (STARTS[name] ?? 0)));
      return 1;
    },
    'bool fmt2jpg(uint8_t* src, size_t src_len, uint16_t width, uint16_t height, pixformat_t format, uint8_t quality, uint8_t** out, size_t* out_len)': toJpeg,
    'bool fmt2bmp(uint8_t* src, size_t src_len, uint16_t width, uint16_t height, pixformat_t format, uint8_t** out, size_t* out_len)': toBmp,
    'bool fmt2rgb888(const uint8_t* src, size_t src_len, pixformat_t format, uint8_t* out)': toDots,
  },
};

export const CAMERA: Record<string, Library> = { 'esp_camera.h': ESP_CAMERA, 'img_converters.h': { needs: ['esp_camera.h'] }, 'fb_gfx.h': { needs: ['esp_camera.h'] }, 'sensor.h': { needs: ['esp_camera.h'] } };
