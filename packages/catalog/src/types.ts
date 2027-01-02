import type { Also } from './also.ts';
import type { FeatureName } from './features.ts';
import type { OwnChip } from './own.ts';
import type { Sense } from './senses.ts';
import type { Shape } from './symbols/index.ts';
import type { Works } from './works.ts';

/** Every text a user can read exists in both languages. */
export interface Text {
  tr: string;
  en: string;
}

export type Lang = keyof Text;

/** Millimetres. The origin is the top left corner of the item, y grows downwards. */
export type Point = [x: number, y: number];

export type PinKind =
  | 'io' // digital input and output
  | 'input' // input only
  | 'output' // output only
  | 'control' // reset, enable, boot
  | 'supply' // power goes in here
  | 'rail' // power comes out here
  | 'ground'
  | 'passive' // no direction: resistor lead, switch contact
  | 'nc'; // not connected

export type PinStyle =
  | 'header' // hole with a header pin in it
  | 'hole' // bare plated hole
  | 'castellated' // half hole on the board edge
  | 'socket' // black female header
  | 'lead' // the wire leg of a loose part
  | 'contact' // breadboard contact
  | 'flat'; // flat contact on the board: ring for a clip, edge strip, small plug

export type Side = 'left' | 'right' | 'top' | 'bottom';

export interface PinNote {
  level: 'info' | 'caution' | 'danger';
  text: Text;
  source: string;
}

export interface Pin {
  /** Unique in the item. On boards this is the name used in the maker's documents. */
  id: string;
  /** What is printed next to the pin. Left out when it equals the id. */
  label?: string;
  at: Point;
  kind: PinKind;
  style?: PinStyle;
  /** Side on which the outside label stands. */
  side?: Side;
  /** Nominal voltage of a rail or supply pin. */
  volts?: number;
  /**
   * Other jobs of the pin. The rules understand the words in BUS_FUNCTIONS and any name that starts
   * with "ADC"; everything else is the maker's name and only shown.
   */
  functions?: string[];
  notes?: PinNote[];
  /** Stays empty in ordinary use, so no wire is suggested for it: interrupt outputs, extra buses. */
  optional?: true;
  /**
   * A `rail` whose voltage the user sets: with the setting `prop`, a number or a choice of volts such as "5" for a jumper
   * that sits in one of a few places ("0": it gives nothing), or with two resistors at the leg `pin`, which `volts`
   * keeps at. `most`: the setting with the milliamperes that it never gives more of.
   */
  adjustable?: { prop: string; most?: string } | { pin: string; volts: number };
  /**
   * A `rail` behind a coil that is switched on and off, so that hardly anything of the power is lost: `down` gives less
   * than comes in and takes less current than it gives, `up` gives more and takes more. Without it a `rail` with a
   * supply turns what is too much into heat.
   */
  converts?: 'down' | 'up';
  /** The leg that switches this `rail` off while it is at 0. With nothing on it the `rail` works. */
  enable?: string;
  /**
   * A `rail` of a board that its program switches: it works while the pin `by` is at `at`. `by` is a pin of the board or
   * one of its `internal` ones. Until the program sets that pin the `rail` is off, or on with `starts`.
   */
  switched?: { by: string; at: 0 | 1; starts?: true };
  /** A switch on the part itself: nothing gets in at this pin while the setting `prop` is `at`. */
  cut?: { prop: string; at: string };
  /** Power input that never comes from a board, for example the motor supply of a driver. */
  ownSupply?: true;
  /** Limits of this pin where they differ from those of the whole item. */
  limits?: Partial<Record<PinLimitName, Limit>>;
}

/** Limits that can differ from pin to pin. */
export const PIN_LIMITS = ['supplyVoltsMin', 'supplyVoltsMax', 'railMilliampsMax', 'logicVolts', 'outputVoltsMax', 'ioVoltsMax', 'inputHighVoltsMin', 'ioMilliampsSafe', 'ioMilliampsUp', 'ioMilliampsMax', 'pwmHertz', 'forwardVolts', 'forwardMilliampsMax', 'pulseMilliampsMax'] as const;
export type PinLimitName = (typeof PIN_LIMITS)[number];

/** Fixed units per name, see LIMITS in limits.ts. */
export interface Limit {
  value: number;
  /** Id of an entry in sources. */
  source: string;
  /** Page, table or section in that source. */
  where?: string;
  /** Condition under which the value holds. */
  when?: Text;
  /** Other values for other choices of a prop, for example the voltage of an LED by colour. */
  by?: { prop: string; values: Record<string, number> };
  /** The limit follows the supply of the part: this share of it. `value` holds for the usual supply. */
  ofSupply?: number;
}

/** A light between two pins of an item, or places inside. */
export type Led = [plus: string, minus: string, name?: string];

export interface Feature {
  what: FeatureName;
  /** Id of an entry in sources. */
  source: string;
  /** Page, table or section in that source. */
  where?: string;
}

export interface Source {
  id: string;
  title: string;
  url: string;
  /** Day the page was read, YYYY-MM-DD. */
  accessed: string;
}

export type Outline =
  | { shape: 'rect'; radius: number }
  /** SVG path in millimetres. */
  | { shape: 'path'; d: string };

export type PcbColor = 'black' | 'blue' | 'green' | 'red' | 'white' | 'purple' | 'teal' | 'tan';

/** A value the user can change on the placed item, for example the resistance. */
export type Prop =
  | { type: 'number'; label: Text; unit: string; default: number; min: number; max: number }
  | { type: 'choice'; label: Text; default: string; options: { value: string; label: Text }[] }
  /** Something to write, such as the name of a network. `least`: letters it needs. It may also be left empty, unless this is 1. `hint` says which ones are right. */
  | { type: 'text'; label: Text; default: string; most: number; least?: number; hint?: Text };

export type Category =
  | 'board'
  | 'breadboard'
  | 'passive'
  | 'led'
  | 'switch'
  | 'sensor'
  | 'display'
  | 'motor'
  | 'sound'
  | 'driver'
  | 'module'
  | 'semiconductor'
  | 'chip'
  | 'power';

export interface Review {
  /** "checked": a second reader compared pins and limits with the sources. */
  state: 'draft' | 'checked';
  date: string;
  /** What is still open. */
  open?: string;
}

export interface GuideStep {
  text: Text;
  /** Pins this step talks about; the drawing highlights them. */
  pins?: string[];
}

/** Words in `functions` that the wiring rules understand, the same on boards and on parts. */
export const BUS_FUNCTIONS = [
  'I2C SDA',
  'I2C SCL',
  'SPI MOSI',
  'SPI MISO',
  'SPI SCK',
  'SPI CS',
  'UART TX',
  'UART RX',
  'PWM',
  /** Output voltage of a sensor that has to be measured. */
  'ANALOG OUT',
  /** Control leg of a transistor (current) and of a MOSFET (voltage). */
  'BASE',
  'GATE',
  /** Connects a load to ground when it is on: collector, drain, open output of a driver. */
  'SINK',
] as const;

/** Contents of a board.json or part.json. One file feeds the 2D drawing, the 3D body and the rules. */
/** What the address pin of a part can be joined to. */
export type Joined = 'ground' | 'plus' | 'sda' | 'scl';

/** A chip that is soldered on a board. */
export interface Aboard {
  title: Text;
  /**
   * Its legs, each with the pin of the board it is joined to, which may be one of the `internal` ones: {"SDA": "GPIO17"}.
   * SDA, SCL, SCK, MOSI, MISO and CS also say what a leg is for, with "T_" in front for the touch chip of a display.
   */
  legs: Record<string, string>;
  /** How it works. The jobs name its legs. */
  works: Works;
  i2c?: { addresses: string[]; source: string };
  /** The `id` of the display in `drawing` that shows its picture. */
  screen?: string;
  /** The `id` of the lights in `drawing` that it lights, for "light-grid". */
  lights?: string;
  /** How far the glass is turned on the board, clockwise, when the chip itself would show an upright picture. */
  turned?: 90 | 180 | 270;
  /** It has power only while this pin of the board is at `at`. Until the program sets the pin there is none, or some with `starts`. */
  switched?: { by: string; at: 0 | 1; starts?: true };
  /**
   * For a chip that switches motors or a relay: where its leg VCC gets its current from. The first of `pins` with a wire
   * feeds it, else the board itself with so many volts at `own`. Without `own` it then has no power.
   */
  supply?: { pins?: string[]; own?: number; source: string; where?: string };
}

/** The camera on a board, or the one that its socket is made for. */
export interface Camera {
  sensor: 'OV2640' | 'OV3660' | 'OV5640';
  /** Numbers of the chip, as programs write them. -1: the line is not joined. */
  pins: Record<(typeof CAMERA_LINES)[number], number>;
  /** The pin of a bright lamp beside the camera. */
  lamp?: string;
  /** The board is sold without the camera. */
  socket?: true;
  source: string;
  where?: string;
}

export const CAMERA_LINES = ['PWDN', 'RESET', 'XCLK', 'SDA', 'SCL', 'D0', 'D1', 'D2', 'D3', 'D4', 'D5', 'D6', 'D7', 'VSYNC', 'HREF', 'PCLK'] as const;

export interface Item {
  format: 1;
  /** "<brand>/<model>", equal to the folder. */
  id: string;
  kind: 'board' | 'part';
  brand: string;
  /** Model name, the same in every language. */
  name: string;
  /** Everyday name for things nobody calls by a model name: "Direnç", "Resistor". */
  title?: Text;
  category: Category;
  summary: Text;
  /** Main chip of a board or module. */
  chip?: string;
  /** Extra words the search should find. */
  aliases?: string[];
  size: [width: number, height: number];
  /** Circuit board under the drawing. Loose parts have none. */
  pcb?: {
    outline: Outline;
    color: PcbColor;
    /**
     * Printed pin names. `size`: letter size (2), `gap`: distance from the pin (1.5), `max`: room for the
     * name, longer names are printed smaller. `null`: the drawing prints them itself.
     */
    pinText?: { size?: number; gap?: number; max?: number } | null;
  };
  props?: Record<string, Prop>;
  pins: Pin[];
  /** Pins of the chip that are not brought out but that a light on the board follows, for example GP25 on the Pico. */
  internal?: string[];
  /** Groups of pins that are one wire inside the item. */
  joined?: string[][];
  /** Pins that a jumper cap, a solder bridge or a switch on the part joins while the setting `prop` is `at`. */
  bridges?: { prop: string; at: string; pins: string[] }[];
  /** Pairs of pins that a button, a switch or a knob connects: ["2", "1"] and ["2", "3"] for a switch with three legs. */
  contacts?: [string, string][];
  /** Places in `contacts` that are closed as long as nobody touches the button, and open while it is held: [0] for an emergency stop. */
  closedAtRest?: number[];
  /** Light, heat or something else changes the resistance between the two legs. At least two steps, from one end to the other. */
  varies?: { what: Text; steps: { label: Text; ohms: number; /** For light. */ lux?: number }[]; source: string };
  /** What a person can change around the item while the power is on: how warm it is, how far the wall is. */
  senses?: Sense[];
  /**
   * Lights inside the item, plus leg first: ["R", "K"], ["G", "K"], ["B", "K"]. A plain LED needs no entry, its legs are "A" and "K".
   * Where lights stand in rows and columns and share both legs, each gets a name, the one that the drawing uses: ["13", "9", "0,0"].
   */
  leds?: Led[];
  /**
   * The light of its LEDs is infrared. `milliwatts` for each steradian that one of them sends straight ahead while `at`
   * milliamperes flow. Receivers for remote controls and light transistors on the same desk see it.
   */
  infrared?: { milliwatts: number; at: number; source: string; where?: string };
  /** Diodes inside the item, anode first, for example the four of a bridge. All have the same limits. A plain diode needs no entry, its legs are "A" and "K". */
  diodes?: [string, string][];
  /**
   * Resistors on the item, each between two of its pins or places inside. A place inside has a name that begins with a
   * point, and "leds", "diodes" and "contacts" can use it too: [["G", ".g", 330]] with the light [".g", "GND"].
   */
  resistors?: [from: string, to: string, ohms: number][];
  drawing: Shape[];
  limits: Record<string, Limit>;
  /** What the item brings along: radio, USB socket, things on the board. */
  features?: Feature[];
  /**
   * Addresses a part can have on the I2C bus, the one it is delivered with first: ["0x76", "0x77"].
   * `legs`: pins that choose one of them by being on plus or on ground, the one that counts 1 first. A loose one is on ground.
   * `leg`: a pin with an address for each thing it can be joined to. While it is loose the setting `address` counts, or the first address.
   * `bare`: it brings no resistors from SDA and SCL to plus along.
   * `ohms`: how large the ones are that it brings. They decide how fast the lines climb on an oscilloscope.
   * `setting`: the setting with the address where it is not called `address`.
   */
  i2c?: { addresses: string[]; setting?: string; legs?: string[]; leg?: { pin: string } & Partial<Record<Joined, string>>; bare?: true; ohms?: number; source: string };
  /** How the chip works while it has power. Missing: the desk only counts the current it needs. */
  works?: Works;
  /** More chips on a part, each with a behaviour of its own, where `works` tells of the first one. */
  also?: Also[];
  /** Chips on a board that its program talks to over lines of the board, such as the one behind its display. */
  aboard?: Aboard[];
  camera?: Camera;
  /** For a chip that a person wrote. Items of the catalogue never have it. */
  own?: OwnChip;
  /** Short wiring instructions. */
  guide?: GuideStep[];
  sources: Source[];
  /** Where the outline and positions come from. */
  drawingSource: string;
  review: Review;
}
