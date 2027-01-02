import { isOwn, OWN } from '@coff/catalog';
import type { NamedChip } from './own-files.ts';
import { CHIP_ROOM, chipItem, chipName, type ChipFiles } from './own-form.ts';
import type { End, Project, Wire } from './project.ts';

// Chips on their way into a project. Two chips with the same name can be different ones, so a name may have to change.

export const sameChip = (a: ChipFiles, b: ChipFiles): boolean => a.description === b.description && a.program === b.program && a.picture === b.picture;

/** The name under which this very chip is there already: its own, or the one with a number that it got beside another chip. */
export const nameAmong = (all: readonly NamedChip[], { name, chip }: NamedChip): string | undefined =>
  all.find((c) => (c.name === name || (c.name.startsWith(`${name}-`) && /^\d+$/.test(c.name.slice(name.length + 1)))) && sameChip(c.chip, chip))?.name;

/** The project with a chip in it, and the name that the chip has there. Undefined: there is no room for one more. */
export function withChip(project: Project, { name, chip }: NamedChip): { project: Project; name: string } | undefined {
  const chips = project.chips ?? {};
  const known = nameAmong(Object.entries(chips).map(([name, chip]) => ({ name, chip })), { name, chip });
  if (known) return { project, name: known };
  if (Object.keys(chips).length >= CHIP_ROOM.chips) return undefined;
  const free = Object.hasOwn(chips, name) ? chipName(name, Object.keys(chips)) : name;
  return { project: { ...project, chips: { ...chips, [free]: chip } }, name: free };
}

/** Brings the chips that a copied piece of a circuit uses into the project, and calls them in the copy as they are called there. */
export function bringChips(project: Project, copy: Project): { project: Project; copy: Project } {
  const names = new Map<string, string>();
  for (const id of new Set(copy.items.map((i) => i.item).filter(isOwn))) {
    const name = id.slice(OWN.length);
    const chip = copy.chips && Object.hasOwn(copy.chips, name) ? copy.chips[name] : undefined;
    const made = chip && withChip(project, { name, chip });
    if (made) ({ project } = made), names.set(id, OWN + made.name);
  }
  return { project, copy: { ...copy, items: copy.items.map((i) => ({ ...i, item: names.get(i.item) ?? i.item })) } };
}

/** The project without a chip and without the parts that are one. */
export function withoutChip(project: Project, name: string): Project {
  const { chips, ...rest } = project;
  const left = Object.fromEntries(Object.entries(chips ?? {}).filter(([n]) => n !== name));
  const gone = new Set(project.items.filter((i) => i.item === OWN + name).map((i) => i.uid));
  return {
    ...rest,
    items: project.items.filter((i) => !gone.has(i.uid)),
    wires: project.wires.filter((w) => !gone.has(w.from[0]) && !gone.has(w.to[0])),
    ...(Object.keys(left).length && { chips: left }),
  };
}

/**
 * Gives a chip another description or picture. A wire goes along with a pin that only got another name. A wire to a pin
 * that is gone comes off and lands in `off`; the next call puts it back when the pin has returned.
 */
export function changedChip(project: Project, name: string, change: Partial<ChipFiles>, off: readonly Wire[] = []): { project: Project; off: Wire[] } {
  const old = project.chips?.[name];
  if (!old) return { project, off: [...off] };
  const chip: ChipFiles = { ...old, ...change };
  if ('picture' in change && change.picture === undefined) delete chip.picture;
  const next: Project = { ...project, chips: { ...project.chips, [name]: chip } };
  // The legs of a model count in its own order: the collector becomes the drain, wherever the two stand in the drawing.
  const [before, after] = [old, chip].map((c) => {
    const item = chipItem(name, c).item;
    return item?.own?.model?.legs ?? item?.pins.map((p) => p.id);
  });
  if (!after) return { project: next, off: [...off] };
  const renamed = new Map((before ?? []).flatMap((id, i) => (before!.length === after.length && !after.includes(id) && !before!.includes(after[i]!) ? [[id, after[i]!] as const] : [])));
  const mine = new Set(project.items.filter((i) => i.item === OWN + name).map((i) => i.uid));
  const there = ([uid, pin]: End): boolean => (mine.has(uid) ? after.includes(pin) : project.items.some((i) => i.uid === uid));
  const moved = ([uid, pin]: End): End => (mine.has(uid) ? [uid, renamed.get(pin) ?? pin] : [uid, pin]);
  const lost: Wire[] = [];
  const wires = project.wires.flatMap((w) => {
    if (!mine.has(w.from[0]) && !mine.has(w.to[0])) return [w];
    const wire = { ...w, from: moved(w.from), to: moved(w.to) };
    return there(wire.from) && there(wire.to) ? [wire] : (lost.push(w), []);
  });
  const back = off.filter((w) => there(w.from) && there(w.to) && !project.wires.some((o) => o.id === w.id));
  const still = off.filter((w) => !back.includes(w) && project.items.some((i) => i.uid === w.from[0]) && project.items.some((i) => i.uid === w.to[0]));
  return { project: { ...next, wires: [...wires, ...back] }, off: [...still, ...lost] };
}
