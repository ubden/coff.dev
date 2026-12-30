import type { Held } from '@coff/canvas';
import type { Text } from '@coff/catalog';
import { keyName, keysOf, type Grip, type Items, type Project } from '@coff/project';
import { T } from './texts-keys.ts';

/** Keys that keep their meaning for the program window or the system. */
const TAKEN = new Set(['Escape', 'Tab', 'Shift', 'Control', 'Alt', 'AltGraph', 'Meta', 'CapsLock', 'Dead', 'Unidentified', 'ContextMenu', 'Process']);

/** The key somebody pressed, when a button can have it. */
export const keyOf = (e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>): string | undefined => (e.ctrlKey || e.altKey || e.metaKey || TAKEN.has(e.key) || /^F\d+$/.test(e.key) ? undefined : keyName(e.key));

/** What stands on such a key. */
export function keyText(key: string, text: (t: Text) => string): string {
  const arrows: Record<string, string> = { ArrowLeft: '←', ArrowUp: '↑', ArrowRight: '→', ArrowDown: '↓' };
  return key === ' ' ? text(T.space) : (arrows[key] ?? (key.length === 1 ? key.toUpperCase() : key));
}

/** The buttons that a key presses. */
export function pressedBy(key: string, project: Project, items: Items): { uid: string; grip: Grip }[] {
  return project.items.flatMap((placed) => {
    const item = placed.keys && items.get(placed.item);
    return item ? keysOf(item, placed.props).flatMap((grip) => (placed.keys![grip.hand] === key ? [{ uid: placed.uid, grip }] : [])) : [];
  });
}

/** Keys for a keypad as they are printed on it. Undefined when they are not single letters. */
export function printedKeys(grips: readonly Grip[]): Record<string, string> | undefined {
  if (grips.length < 2 || grips.some((g) => g.label?.length !== 1)) return undefined;
  return Object.fromEntries(grips.map((g) => [g.hand, keyName(g.label!)]));
}

/** Fingers on the keyboard: what each key holds, until it goes up. */
export class Fingers {
  private readonly down = new Map<string, Held[]>();

  /** False: this key presses nothing. */
  press(key: string, holds: () => Held[]): boolean {
    if (this.down.has(key)) return true;
    const held = holds();
    if (!held.length) return false;
    this.down.set(key, held);
    return true;
  }
  lift(key: string): void {
    for (const h of this.down.get(key) ?? []) h.up();
    this.down.delete(key);
  }
  /** The window lost the keyboard, or the power went off. */
  liftAll(): void {
    for (const key of [...this.down.keys()]) this.lift(key);
  }
}
