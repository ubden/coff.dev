import type { Text } from '@coff/catalog';
import { numberOf, shortUuid, textOf } from '@coff/sketch';
import { t } from './texts.ts';

/**
 * What the names of services and values stand for. The short ones and how their numbers are written come from the
 * Assigned Numbers and the GATT Specification Supplement of Bluetooth, those of the UART service from Nordic.
 */

const SERVICES: Record<string, Text> = {
  1800: t('Genel bilgi', 'Generic access'),
  1801: t('Servis düzeni', 'Generic attribute'),
  1802: t('Anlık uyarı', 'Immediate alert'),
  1804: t('Yayın gücü', 'Transmit power'),
  1805: t('Saat', 'Current time'),
  1809: t('Ateş ölçer', 'Health thermometer'),
  '180a': t('Cihaz bilgisi', 'Device information'),
  '180d': t('Kalp atışı', 'Heart rate'),
  '180f': t('Pil', 'Battery'),
  1812: t('Klavye ve fare', 'Keyboard and mouse'),
  1815: t('Giriş ve çıkışlar', 'Inputs and outputs'),
  1816: t('Bisiklet hızı', 'Cycling speed'),
  1818: t('Bisiklet gücü', 'Cycling power'),
  '181a': t('Ortam ölçümleri', 'Environmental sensing'),
  '181d': t('Tartı', 'Weight scale'),
  1826: t('Spor aleti', 'Fitness machine'),
  feaa: t('Eddystone vericisi', 'Eddystone beacon'),
  '6e400001-b5a3-f393-e0a9-e50e24dcca9e': t('Nordic UART (terminal)', 'Nordic UART (terminal)'),
};

/** Says a value in words, for example `23.5 °C`. Undefined when its length does not fit. */
type Say = (bytes: readonly number[], tr: boolean) => string | undefined;
const scaled = (unit: string, size: number, by = 1, signed = false): Say => (bytes, tr) => {
  const n = bytes.length === size ? numberOf(bytes, signed) : undefined;
  if (n === undefined) return undefined;
  const digits = by < 1 ? Math.round(-Math.log10(by)) : 0;
  const words = (n * by).toFixed(digits);
  return `${tr ? words.replace('.', ',') : words}${unit && ` ${unit}`}`;
};
const percent: Say = (bytes, tr) => (bytes.length === 1 ? (tr ? `%${bytes[0]}` : `${bytes[0]}%`) : undefined);
const words: Say = (bytes) => textOf(bytes);
/** The first bit of the first byte tells whether the number has one byte or two. */
const beats: Say = (bytes, tr) => {
  const n = bytes.length > 1 ? numberOf(bytes.slice(1, bytes[0]! & 1 ? 3 : 2)) : undefined;
  return n === undefined ? undefined : `${n} ${tr ? 'atış/dakika' : 'beats a minute'}`;
};

interface Known {
  name: Text;
  say?: Say;
}
const VALUES: Record<string, Known> = {
  '2a00': { name: t('Cihazın adı', 'Device name'), say: words },
  '2a01': { name: t('Görünüş', 'Appearance') },
  '2a05': { name: t('Servisler değişti', 'Services changed') },
  '2a06': { name: t('Uyarı düzeyi', 'Alert level'), say: scaled('', 1) },
  '2a07': { name: t('Yayın gücü', 'Transmit power'), say: scaled('dBm', 1, 1, true) },
  '2a19': { name: t('Pil düzeyi', 'Battery level'), say: percent },
  '2a1c': { name: t('Ölçülen sıcaklık', 'Temperature measurement') },
  '2a24': { name: t('Model', 'Model number'), say: words },
  '2a25': { name: t('Seri numarası', 'Serial number'), say: words },
  '2a26': { name: t('Yazılım sürümü', 'Firmware version'), say: words },
  '2a27': { name: t('Donanım sürümü', 'Hardware version'), say: words },
  '2a28': { name: t('Program sürümü', 'Software version'), say: words },
  '2a29': { name: t('Üretici', 'Manufacturer'), say: words },
  '2a2b': { name: t('Saat', 'Current time') },
  '2a37': { name: t('Kalp atışı', 'Heart rate'), say: beats },
  '2a38': { name: t('Sensörün yeri', 'Sensor location'), say: scaled('', 1) },
  '2a3d': { name: t('Yazı', 'String'), say: words },
  '2a56': { name: t('Dijital değer', 'Digital') },
  '2a58': { name: t('Analog değer', 'Analog'), say: scaled('', 2) },
  '2a6d': { name: t('Hava basıncı', 'Pressure'), say: scaled('Pa', 4, 0.1) },
  '2a6e': { name: t('Sıcaklık', 'Temperature'), say: scaled('°C', 2, 0.01, true) },
  '2a6f': { name: t('Nem', 'Humidity'), say: (bytes, tr) => (tr ? scaled('', 2, 0.01)(bytes, tr)?.replace(/^/, '%') : scaled('%', 2, 0.01)(bytes, tr)) },
  '2a76': { name: t('UV indeksi', 'UV index'), say: scaled('', 1) },
  '2afb': { name: t('Aydınlık', 'Illuminance'), say: scaled('lx', 3, 0.01) },
  '6e400002-b5a3-f393-e0a9-e50e24dcca9e': { name: t('RX: karta giden yazı', 'RX: words to the board'), say: words },
  '6e400003-b5a3-f393-e0a9-e50e24dcca9e': { name: t('TX: karttan gelen yazı', 'TX: words from the board'), say: words },
};

/** The service with which boards make a terminal out of Bluetooth LE. The board listens at RX and speaks at TX. */
export const UART = { service: '6e400001-b5a3-f393-e0a9-e50e24dcca9e', rx: '6e400002-b5a3-f393-e0a9-e50e24dcca9e', tx: '6e400003-b5a3-f393-e0a9-e50e24dcca9e' } as const;

export const serviceName = (uuid: string): Text | undefined => SERVICES[shortUuid(uuid)];
export const valueName = (uuid: string): Text | undefined => VALUES[shortUuid(uuid)]?.name;
/** What a value says: with its unit if its name is known, else as text, else as a number. A single byte is a number, whatever sign it stands for. */
export function sayValue(uuid: string, bytes: readonly number[], tr: boolean): string | undefined {
  const known = VALUES[shortUuid(uuid)]?.say?.(bytes, tr);
  return known ?? (bytes.length === 1 ? undefined : textOf(bytes)) ?? numberOf(bytes)?.toString();
}
/** The other way to read a short value that nobody knows: the byte 49 is also the sign "1". */
export function orElse(uuid: string, bytes: readonly number[]): string | undefined {
  const words = textOf(bytes);
  if (VALUES[shortUuid(uuid)]?.say || !words || bytes.length > 4) return undefined;
  return bytes.length === 1 ? JSON.stringify(words) : numberOf(bytes)?.toString();
}
/** Whether somebody would write a number there. */
export const isNumber = (uuid: string, bytes: readonly number[] | undefined): boolean => {
  const say = VALUES[shortUuid(uuid)]?.say;
  return shortUuid(uuid) === '2a56' || (say !== undefined && say !== words) || (bytes !== undefined && bytes.length > 0 && textOf(bytes) === undefined);
};
