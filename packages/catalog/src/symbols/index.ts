import type { SenseName } from '../senses.ts';
import type { Point, Text } from '../types.ts';
import * as board from './board.ts';
import type { SymbolDef } from './define.ts';
import * as feeds from './feeds.ts';
import * as fuses from './fuses.ts';
import * as loose from './loose.ts';
import * as own from './own.ts';
import * as sockets from './sockets.ts';
import * as through from './through.ts';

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
  'rgb-chip': board.rgbChip,
  'chip-antenna': board.chipAntenna,
  button: board.button,
  usb: board.usb,
  'barrel-jack': board.barrelJack,
  header: board.header,
  plug: board.plug,
  'radio-module': board.radioModule,
  shield: board.shield,
  pads: board.pads,
  leg: loose.leg,
  'solder-joint': loose.solderJoint,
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
  shaft: loose.shaft,
  motor: loose.motor,
  terminal: loose.terminal,
  block: loose.block,
  barrel: loose.barrel,
  disc: loose.disc,
  ldr: loose.ldr,
  breadboard: loose.breadboard,
  cell: loose.cell,
  dip: through.dip,
  to92: through.to92,
  to220: through.to220,
  diode: through.diode,
  'diode-smd': through.diodeSmd,
  'glass-fuse': fuses.glassFuse,
  'blade-fuse': fuses.bladeFuse,
  'cap-radial': through.capRadial,
  trimmer: through.trimmer,
  jumper: through.jumper,
  heatsink: through.heatsink,
  'resistor-array': through.resistorArray,
  cable: through.cable,
  digits: through.digits,
  dots: through.dots,
  stick: through.stick,
  keypad: through.keypad,
  port: sockets.port,
  'flat-socket': sockets.flatSocket,
  'antenna-socket': sockets.antennaSocket,
  camera: sockets.camera,
  'side-button': sockets.sideButton,
  'antenna-track': sockets.antennaTrack,
  'lid-chip': sockets.lidChip,
  'light-field': sockets.lightField,
  'usb-plug': feeds.usbPlug,
  laptop: feeds.laptop,
  'wall-charger': feeds.wallCharger,
  'power-bank': feeds.powerBank,
  picture: own.picture,
} as const;

export type SymbolName = keyof typeof SYMBOLS;

type ParamsOf<K extends SymbolName> = (typeof SYMBOLS)[K] extends SymbolDef<infer P> ? P : never;

/**
 * What a hand does at this place while the power is on:
 * - `press:0` holds the first contact closed, `press:GPIO0` connects this pin of a board to ground, `keys` has a contact for each key;
 * - `flip:0` changes a contact over, `flip` a switch with two ways; `flip:D7` is a lever on a board that stays where it is, and connects this pin to ground at its other end;
 * - `turn` turns the knob of a potentiometer, `turn:notches` one that a chip counts;
 * - `stick` pushes a stick to the side or down, `feel:touch` lays a finger on a sensor, `finger` one on a display;
 * - `feel:keys=3` is the third button of a chip that counts its buttons itself;
 * - `touch:P0` lays a finger on a gold pad of a board whose program feels for one;
 * - `reset` starts the program of the board again.
 */
export type HandSpot = 'keys' | 'flip' | 'turn' | 'stick' | 'finger' | 'reset' | `press:${string}` | `flip:${string}` | `turn:${SenseName}` | `feel:${SenseName}` | `feel:${SenseName}=${number}` | `touch:${string}`;

interface Placed {
  at: Point;
  /** Degrees, clockwise. */
  rot?: number;
  /** With an id the symbol can be clicked and explains itself with title and info. */
  id?: string;
  title?: Text;
  info?: Text;
  hand?: HandSpot;
  /** A button or a pad on a board whose pin has a resistor to plus next to it. */
  pulled?: boolean;
  /** The button joins its pin with the supply and not with ground. The resistor then goes to ground. */
  high?: boolean;
  /** Millimetres that the shape moves when the contact named in "hand" changes over, or when the coil of a solenoid pulls. What moves lies above the rest; `[0, 0]` keeps a shape above the moving ones before it. */
  moves?: Point;
}

/** A parameter may be "$name": the value of that prop on the placed item. */
type Bound<P> = { [K in keyof P]: P[K] | `$${string}` };

export type Shape = { [K in SymbolName]: Placed & { use: K } & Bound<ParamsOf<K>> }[SymbolName];

export type { Light, Screen, SymbolDef, Turning } from './define.ts';
export { LED_COLORS, type LedColor, type LightSignal } from './board.ts';
export { KNOB_DEGREES, resistorBands } from './loose.ts';
export { BANK_SIZE, CHARGER_SIZE, LAPTOP_PORT, LAPTOP_SIZE, PLUG_LENGTH } from './feeds.ts';
export { USB } from './board.ts';
