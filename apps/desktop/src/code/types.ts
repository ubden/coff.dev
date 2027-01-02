import type { Item, Text } from '@coff/catalog';
import type { End, Items, Placed, Project } from '@coff/project';
import type { Language, Problem } from '@coff/sketch';

/** What the code window, the ready blocks and the names behind @ and # agree on. */

/** The board whose program is open, and the desk around it. */
export interface Place {
  project: Project;
  items: Items;
  board: Placed;
  item: Item;
  language: Language;
  /** The file that is open, when it is not the program itself. */
  file?: string | undefined;
}

/** Letters that take the place of others. An insertion has `from === to`. */
export interface Change {
  from: number;
  to: number;
  insert: string;
}

/** Changes that belong together: one step back takes all of them away. */
export interface Edit {
  /** In the order of the text, none on top of another, all counted in the text before the edit. */
  changes: Change[];
  /** Where the cursor stands afterwards, counted in the new text. */
  cursor?: number;
  /** What was done, in a few words. */
  say?: Text;
}

/** Items of the catalogue, by id or by what they are. */
export interface Kind {
  ids?: string[];
  category?: string;
  works?: string;
  /** Settings that the part must have, where it has them: { color: 'red' }. */
  props?: Record<string, string>;
}

/** A place that something needs and that the circuit or the person fills with a pin of the board. */
export interface Slot {
  /** The name of the constant in the program. */
  name: string;
  title: Text;
  /** What the pin has to be able to do. */
  can: 'digital' | 'analog' | 'pwm' | 'touch' | 'interrupt' | 'wake' | 'sda' | 'scl' | 'any';
  /** The pin of the part that hangs on it, found over the wires of the desk. */
  part?: string;
  /** The part itself, when the block speaks to more than one kind. Without it, that of the block. */
  on?: Kind;
}

/** The pieces of a program and where each belongs. Every one of them may be missing. */
export interface Pieces {
  /** Names of headers or modules, without brackets. */
  include?: string[];
  /** Lines at the top: constants, objects, variables. `{{SLOT}}` stands for the pin of a slot. */
  top?: string;
  /** Lines for `setup()`, or in Python for the part that runs once. */
  setup?: string;
  /** Lines for `loop()`, or in Python for the `while True:` block. */
  loop?: string;
  /** Functions of its own. */
  below?: string;
  /** A whole program that takes the place of the one that is there. Nothing else stands beside it. */
  whole?: string;
}

/** A ready piece of program that a person adds to the own one. Lives in content/blocks. */
export interface Block {
  id: string;
  topic: 'start' | 'light' | 'sound' | 'display' | 'sense' | 'move' | 'time' | 'radio' | 'store' | 'power' | 'logic';
  title: Text;
  /** What it does, in one or two sentences. */
  summary: Text;
  /** Items of the catalogue it speaks to, by id, or by what they are. Without it, it needs no part. */
  parts?: Kind;
  slots?: Slot[];
  /** Place within its topic. */
  order?: number;
  /** Families of chips that it works on: avr, esp32, esp8266, rp2040, or microbit for its own Python. Without it, on all of them. */
  chips?: string[];
  /** Constants that a person fills in, such as the name of a network. When the program has them, they stay. */
  own?: string[];
  /** Its lines go to the start of `loop()` and not to the end. */
  first?: boolean;
  arduino?: Record<'tr' | 'en', Pieces>;
  python?: Record<'tr' | 'en', Pieces>;
}

/** What a choice behind `@`, `#` or a typed word puts into the program. */
export interface Offer {
  label: string;
  /** Small words beside it: what hangs on the pin, which part it is. */
  detail?: Text;
  /** Longer words for the box beside the list. */
  info?: Text;
  /** What lights up in the drawing while the offer is chosen. */
  shows?: End[];
  /** Offers of the same kind stand together under this. */
  group?: Text;
  /** It only names a part: the list opens again with what that part can do. */
  more?: true;
  apply(source: string, from: number, to: number): Edit;
}

/** Something in the program that does not fit the circuit, with what puts it right. */
export interface Mismatch extends Problem {
  /** Letters it is about, counted from the start of the program. */
  from: number;
  to: number;
  /** Pins it speaks about, to light up in the drawing. */
  shows?: End[];
  fixes?: { label: Text; edit: Edit }[];
}
