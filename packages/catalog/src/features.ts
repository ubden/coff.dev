import type { Item, Text } from './types.ts';

/** The only names allowed in "features". */
export const FEATURES = {
  wifi: { tr: 'WiFi', en: 'WiFi' },
  'bluetooth-le': { tr: 'Bluetooth LE', en: 'Bluetooth LE' },
  'bluetooth-classic': { tr: 'Klasik Bluetooth', en: 'Bluetooth Classic' },
  zigbee: { tr: 'Zigbee ve Thread', en: 'Zigbee and Thread' },
  ethernet: { tr: 'Ethernet', en: 'Ethernet' },
  'usb-c': { tr: 'USB-C', en: 'USB-C' },
  'usb-micro': { tr: 'Micro USB', en: 'Micro USB' },
  'usb-mini': { tr: 'Mini USB', en: 'Mini USB' },
  'usb-b': { tr: 'USB-B', en: 'USB-B' },
  camera: { tr: 'Kamera', en: 'Camera' },
  display: { tr: 'Ekran', en: 'Display' },
  microphone: { tr: 'Mikrofon', en: 'Microphone' },
  speaker: { tr: 'Hoparlör', en: 'Speaker' },
  motion: { tr: 'Hareket sensörü', en: 'Motion sensor' },
  'sd-card': { tr: 'SD kart yuvası', en: 'SD card slot' },
  'battery-charger': { tr: 'Lityum pil şarjı', en: 'Lithium battery charger' },
} as const satisfies Record<string, Text>;

export type FeatureName = keyof typeof FEATURES;

export const isFeatureName = (name: string): name is FeatureName => Object.hasOwn(FEATURES, name);

export const RADIOS: readonly FeatureName[] = ['wifi', 'bluetooth-le', 'bluetooth-classic', 'zigbee', 'ethernet'];
export const USB_SOCKETS: readonly FeatureName[] = ['usb-c', 'usb-micro', 'usb-mini', 'usb-b'];

/** How many pins of each sort a program can use. Pins that stay empty in ordinary use do not count. */
export function pinCounts(item: Item): { digital: number; analog: number; pwm: number; dac: number; touch: number } {
  const free = item.pins.filter((p) => !p.optional && (p.kind === 'io' || p.kind === 'input'));
  const having = (name: RegExp): number => free.filter((p) => p.functions?.some((f) => name.test(f))).length;
  return { digital: free.filter((p) => p.kind === 'io').length, analog: having(/^ADC/), pwm: having(/^PWM/), dac: having(/^DAC/), touch: having(/^(TOUCH|T\d)/) };
}
