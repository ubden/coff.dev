import type { Point, Text } from '../types.ts';
import * as board from './board.ts';
import type { SymbolDef } from './define.ts';
import * as loose from './loose.ts';

/** Names that can stand in the "use" field of a drawing. */
export const SYMBOLS = {
  'silk-text': board.silkText,
  'silk-frame': board.silkFrame,
  'silk-path': board.silkPath,
  'mounting-hole': board.mountingHole,
  chip: board.chip,
  sot223: board.sot223,
  sot23: board.sot23,
  passive: board.passive,
  'cap-can': board.capCan,
  crystal: board.crystal,
  'led-chip': board.ledChip,
  'rgb-led': board.rgbLed,
  button: board.button,
  usb: board.usb,
  'barrel-jack': board.barrelJack,
  header: board.header,
  plug: board.plug,
  'radio-module': board.radioModule,
  shield: board.shield,
  pads: board.pads,
  leg: loose.leg,
  led: loose.led,
  resistor: loose.resistor,
  'cap-disc': loose.capDisc,
  'push-button': loose.pushButton,
  'slide-switch': loose.slideSwitch,
  knob: loose.knob,
  buzzer: loose.buzzer,
  can: loose.can,
  lens: loose.lens,
  vented: loose.vented,
  screen: loose.screen,
  servo: loose.servo,
  motor: loose.motor,
  terminal: loose.terminal,
  block: loose.block,
  disc: loose.disc,
  ldr: loose.ldr,
  breadboard: loose.breadboard,
  cell: loose.cell,
} as const;

export type SymbolName = keyof typeof SYMBOLS;

type ParamsOf<K extends SymbolName> = (typeof SYMBOLS)[K] extends SymbolDef<infer P> ? P : never;

interface Placed {
  at: Point;
  /** Degrees, clockwise. */
  rot?: number;
  /** With an id the symbol can be clicked and explains itself with title and info. */
  id?: string;
  title?: Text;
  info?: Text;
}

/** A parameter may be "$name": the value of that prop on the placed item. */
type Bound<P> = { [K in keyof P]: P[K] | `$${string}` };

export type Shape = { [K in SymbolName]: Placed & { use: K } & Bound<ParamsOf<K>> }[SymbolName];

export type { Light, Screen, SymbolDef } from './define.ts';
export { LED_COLORS, type LedColor, type LightSignal } from './board.ts';
export { resistorBands } from './loose.ts';
