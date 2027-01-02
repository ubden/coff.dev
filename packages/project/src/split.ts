import { titleOf, type Text } from '@coff/catalog';
import type { Circuit, Known } from './circuit.ts';
import type { Nets, Net } from './nets.ts';
import type { End, Items, Project } from './project.ts';

/** A hole in one of the long lines at the edge of a breadboard, such as L+25. */
const LINE = /^([LR][+-])(\d+)$/;

/**
 * Many breadboards are cut in the middle of their power lines. If this net ends at such a cut and `good` holds for the
 * net on the other side, these are the two holes that a short wire has to join.
 */
export function cutLine(nets: Nets, net: Net | undefined, good: (net: Net) => boolean): { ends: [End, End]; text: Text } | undefined {
  for (const { placed, item, pin } of net?.contacts ?? []) {
    const line = item.category === 'breadboard' ? LINE.exec(pin.id)?.[1] : undefined;
    const halves = line && item.joined?.filter((group) => LINE.exec(group[0]!)?.[1] === line);
    if (!halves || halves.length < 2) continue;
    const mine = halves.findIndex((group) => group.includes(pin.id));
    for (const i of [mine - 1, mine + 1]) {
      const over = halves[i] && nets.of(placed.uid, halves[i]![0]!);
      if (!over || over === net || !good(over)) continue;
      const [near, far] = i < mine ? [halves[mine]![0]!, halves[i]!.at(-1)!] : [halves[mine]!.at(-1)!, halves[i]![0]!];
      return {
        ends: [[placed.uid, near], [placed.uid, far]],
        text: { tr: ` Bu breadboard’un güç hattı ortada kesiktir: ${near} ile ${far} deliklerini kısa bir kabloyla birleştir.`, en: ` The power line of this breadboard is cut in the middle: join the holes ${near} and ${far} with a short wire.` },
      };
    }
  }
  return undefined;
}

/** A half of such a line on which something waits for power or for ground, while the other half has it. */
export interface EmptyHalf {
  ends: [End, End];
  title: Text;
  text: Text;
}

/** Nothing on this net can bring what the other half has: no pin, no transistor, and no way through a part. */
function waits(circuit: Circuit, k: Known, side: '+' | '-'): boolean {
  if (k.real.some((c) => ['io', 'output', 'rail'].includes(c.pin.kind) || c.item.category === 'semiconductor' || c.pin.functions?.includes('SINK'))) return false;
  return ![...circuit.near(k, true), ...circuit.walk(k, '', side === '+' ? 'up' : 'down')].some((s) => (side === '+' ? s.k.rails.length : s.k.grounds.length));
}

/** Everybody who learns with such a breadboard once puts a light on the half without power and looks for the fault in the light. */
export function emptyHalves({ items: parts }: Project, items: Items, circuit: Circuit): EmptyHalf[] {
  const { nets, known } = circuit;
  return parts.flatMap((placed) => {
    const item = items.get(placed.item);
    if (item?.category !== 'breadboard') return [];
    return (item.joined ?? []).flatMap((group) => {
      const line = LINE.exec(group[0]!)?.[1];
      const net = line && nets.of(placed.uid, group[0]!);
      const k = net && known.get(net);
      if (!k || !k.real.length || k.rails.length || k.grounds.length) return [];
      const side = line.endsWith('+') ? '+' : '-';
      const cut = cutLine(nets, net, (other) => !!known.get(other)?.[side === '+' ? 'rails' : 'grounds'].length);
      if (!cut || !waits(circuit, k, side)) return [];
      const [first, last, me] = [group[0]!, group.at(-1)!, titleOf(item)];
      return [
        {
          ends: cut.ends,
          title: side === '+' ? { tr: 'Güç hattının bu yarısı boş', en: 'This half of the power line is empty' } : { tr: 'GND hattının bu yarısı boş', en: 'This half of the ground line is empty' },
          text:
            side === '+'
              ? { tr: `${me.tr}: ${first} ile ${last} arasındaki deliklere elektrik gelmiyor.${cut.text.tr}`, en: `${me.en}: no power gets to the holes ${first} to ${last}.${cut.text.en}` }
              : { tr: `${me.tr}: ${first} ile ${last} arasındaki delikler GND'ye gitmiyor.${cut.text.tr}`, en: `${me.en}: the holes ${first} to ${last} do not reach GND.${cut.text.en}` },
        },
      ];
    });
  });
}
