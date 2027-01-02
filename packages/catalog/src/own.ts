import type { SenseKind } from './senses.ts';
import type { Item, Text } from './types.ts';

/** Something that can be set on a chip of one's own while the power is on. Its number goes to the program of the chip. */
export type Control = { id: string; label: Text; start: number; /** The description names no start, so the program does, with the second value of `attr_init`. */ open?: true } & (
  | { type: 'range'; min: number; max: number; step: number; unit: string }
  | { type: 'switch' }
  | { type: 'choice'; options: { value: number; label: Text }[] }
);

/** A chip that a person wrote. The project brings it along, see packages/project/src/own-form.ts. */
export interface OwnChip {
  /** Its name in the project. */
  name: string;
  /** Another word for every other content, so that drawings and programs of an older one are not used again. */
  stamp: string;
  /** What is printed on it, when that is not the same in both languages. */
  printed?: string;
  /** Its program, and what is wrong with it. */
  code: string;
  controls: Control[];
  /** Dots of the display that it draws on. */
  display?: [width: number, height: number];
  /** Ohms behind its outputs and of the resistors that hold an input. */
  ohms: { out: number; pull: number };
  /** It has no program: `code` is the SPICE text of a maker, and this is the model in it. `legs`: its pins in the order of the model. */
  model?: { name: string; legs: string[] };
}

/** The items of chips begin with this word. No maker has it. */
export const OWN = 'own/';
export const isOwn = (id: string): boolean => id.startsWith(OWN);

/** Tells drawings of one item from those of another. */
export const lookOf = (item: Item): string => (item.own ? `${item.id}#${item.own.stamp}${item.own.printed ?? ''}` : item.id);

/** A control in the words of a sense, for everything that changes what is around a part. */
export const controlSense = (c: Control): SenseKind & { id: string } => {
  const all = c.type === 'choice' ? c.options.map((o) => o.value) : [];
  const [min, max, step] = c.type === 'range' ? [c.min, c.max, c.step] : c.type === 'switch' ? [0, 1, 1] : [Math.min(...all), Math.max(...all), 1];
  return { id: c.id, title: c.label, unit: c.type === 'range' ? c.unit : '', min, max, step, start: c.start, ...(c.type === 'switch' && { flips: true as const }) };
};

/** What a control stands at, brought to a value that it can have. */
export function controlValue(control: Control, value: unknown): number {
  const v = typeof value === 'number' ? value : typeof value === 'string' && value.trim() ? Number(value) : Number.NaN;
  if (!Number.isFinite(v)) return control.start;
  if (control.type === 'range') return Math.max(control.min, Math.min(control.max, v));
  if (control.type === 'switch') return v ? 1 : 0;
  return control.options.some((o) => o.value === v) ? v : control.start;
}
