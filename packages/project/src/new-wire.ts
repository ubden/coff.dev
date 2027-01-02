import { buildNets, type Nets } from './nets.ts';
import { freeHole, freshId, WIRE_COLORS, type End, type Items, type Project, type Wire, type WireColor } from './project.ts';

/** Red for power, black for ground, otherwise the colour used least so far. */
export function wireColor(project: Project, items: Items, nets: Nets, from: End, to: End | undefined): WireColor {
  const kinds = [from, to].flatMap((e) => {
    const contacts = e && nets.of(...e)?.contacts;
    const own = e && items.get(project.items.find((p) => p.uid === e[0])?.item ?? '')?.pins.find((p) => p.id === e[1]);
    return [...(contacts?.map((c) => c.pin.kind) ?? []), ...(own ? [own.kind] : [])];
  });
  if (kinds.includes('ground')) return 'black';
  if (kinds.includes('rail') || kinds.includes('supply')) return 'red';
  const free = WIRE_COLORS.filter((c) => c !== 'red' && c !== 'black');
  const count = (c: WireColor) => project.wires.filter((w) => w.color === c).length;
  return [...free].sort((a, b) => count(a) - count(b))[0]!;
}

/** The project with a wire between two pins. On a breadboard it goes into a free hole of the same row. Nothing changes when they are joined already. */
export function withWire(project: Project, items: Items, one: End, other: End, nets: Nets = buildNets(project, items)): Project {
  const [from, to] = [freeHole(project, items, one), freeHole(project, items, other)];
  const same = (a: End, b: End) => a[0] === b[0] && a[1] === b[1];
  if (same(from, to) || project.wires.some((w) => (same(w.from, from) && same(w.to, to)) || (same(w.from, to) && same(w.to, from)))) return project;
  const wire: Wire = { id: freshId(project, 'w'), from, to, color: wireColor(project, items, nets, from, to) };
  return { ...project, wires: [...project.wires, wire] };
}
