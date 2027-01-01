import { titleOf } from '@coff/catalog';
import type { Device } from '../devices/device.ts';
import { unheard } from '../devices/own.ts';
import type { Machine } from '../machine.ts';

/** A pin of the part and the number that the program has for it. */
export type Asked<T> = readonly [n: number, pin: (device: T) => string];
type Kind<T> = abstract new (...values: never[]) => T;

const on = <T extends Device>(m: Machine, kind: Kind<T>, n: number): { device: T; pin: string }[] => m.world.bus.at(n).filter((c): c is { device: T; pin: string } => c.device instanceof kind);

/** Parts with power whose pins hang on the pins that the program uses. */
export function partsAt<T extends Device>(m: Machine, kind: Kind<T>, ...asked: Asked<T>[]): T[] {
  const [first, ...rest] = asked.map(([n, pin]) => on(m, kind, n).flatMap((c) => (pin(c.device) === c.pin ? [c.device] : [])));
  return first!.filter((d, i, all) => all.indexOf(d) === i && rest.every((list) => list.includes(d)));
}

/** Says why no part of this kind answers. `name`: what it is called when none is there. */
export function explain<T extends Device>(m: Machine, kind: Kind<T>, name: string, ids: readonly string[], ...asked: Asked<T>[]): void {
  const key = `${name} ${asked.map(([n]) => n).join(' ')}`;
  const called = (n: number) => m.world.chip.pins.get(n)?.id ?? String(n);
  const found = new Map<T, Map<string, number>>();
  for (const n of m.world.chip.pins.keys())
    for (const { device, pin } of on(m, kind, n)) {
      const pins = found.get(device) ?? found.set(device, new Map()).get(device)!;
      if (!pins.has(pin)) pins.set(pin, n);
    }
  // The part with most wires in the right place is the one that is meant.
  const right = (pins: Map<string, number>, device: T) => asked.filter(([n, pin]) => pins.get(pin(device)) === n).length;
  const [best] = [...found].sort((a, b) => right(b[1], b[0]) - right(a[1], a[0]));
  if (!best) {
    const own = unheard(asked.flatMap(([n]) => m.world.bus.at(n)), name);
    if (own) return m.world.note(key, own.tr, own.en);
    const tr = ids.map((id, i) => `${id} ucu ${called(asked[i]![0])} pinine`).join(', ');
    const en = ids.map((id, i) => `${id} to pin ${called(asked[i]![0])}`).join(', ');
    return m.world.note(key, `${name} cevap vermiyor: ${tr} bağlı olmalı. + ve GND kablolarına da bak.`, `${name} does not answer: connect ${en}. Also look at its wires to plus and GND.`);
  }
  const [device, pins] = best;
  const { tr, en } = titleOf(device.site.item);
  const at = asked.map(([, pin]) => pins.get(pin(device)));
  if (asked.length === 2 && at[0] === asked[1]![0] && at[1] === asked[0]![0]) {
    const [a, b] = asked.map(([, pin]) => pin(device));
    return m.world.note(key, `${tr} ters bağlı: ${a} ve ${b} kablolarının yerini değiştir.`, `${en} is connected the wrong way round: swap the wires of ${a} and ${b}.`);
  }
  for (const [i, [n, pin]] of asked.entries()) {
    if (at[i] === n) continue;
    const id = pin(device);
    // Something else of the part hangs on this pin, for example its output.
    const other = [...pins].find(([p, where]) => where === n && p !== id)?.[0];
    if (other) return m.world.note(key, `${tr} cevap vermiyor: ${called(n)} pininin kablosu ${other} ucunda, ama ${id} ucunda olmalı.`, `${en} does not answer: the wire of pin ${called(n)} is at its ${other}, but it belongs to ${id}.`);
    if (at[i] === undefined) return m.world.note(key, `${tr} cevap vermiyor: ${id} ucu kartın ${called(n)} pinine bağlı olmalı.`, `${en} does not answer: its ${id} belongs to pin ${called(n)} of the board.`);
    return m.world.note(key, `${tr} cevap vermiyor: ${id} ucu ${called(at[i]!)} pinine bağlı, program ise ${called(n)} pinini kullanıyor.`, `${en} does not answer: its ${id} is connected to ${called(at[i]!)}, but the program uses pin ${called(n)}.`);
  }
}
