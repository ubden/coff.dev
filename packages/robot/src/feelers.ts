import type { Item, Point, SenseName } from '@coff/catalog';
import { itemGrips, type Items, type Project } from '@coff/project';
import type { Eye, EyeKind, Plate } from './fit.ts';
import { isMagnetic, warmthOf } from './scenes/hire.ts';

/** A part of a robot that feels something on its floor besides what its eyes see: warmth, gas, sound, a card, a wall that it touches. */
export interface Feeler {
  uid: string;
  item: Item;
  senses: readonly SenseName[];
  /** Forward and to the left, seen from the middle of the robot. */
  at: Point;
  turned: number;
  /** A switch with a lever in front of the robot, or one that a magnet closes, and which of its contacts that is. */
  closes?: { by: 'bump' | 'magnet'; contact: number };
  /** The part of the front that a bumper covers, from 1 on the left to -1 on the right. */
  covers?: readonly [left: number, right: number];
  /** Its resistance goes along with the warmth. */
  warm?: true;
}

/** What a floor can tell besides what the eyes of a robot see. */
const FELT: ReadonlySet<string> = new Set<SenseName>(['celsius', 'tip', 'humidity', 'target', 'gas', 'loudness', 'motion', 'card', 'field', 'water', 'moisture', 'roll', 'pitch', 'shaking', 'falling']);
/** What each kind of eye tells already. */
const SEEN: Partial<Record<EyeKind, readonly SenseName[]>> = { gyro: ['roll', 'pitch', 'spin', 'heading'] };

const isLever = (item: Item): boolean => !!item.aliases?.some((a) => /\b(limit switch|bumper|end ?stop)/i.test(a));

/** Two of a kind sit beside each other, the one that lies further to the left on the desk on the left. */
const ASIDE = 36;

export function feelersOf(project: Project, items: Items, eyes: readonly Eye[], { front, aside = 0 }: Plate): Feeler[] {
  const all: (Omit<Feeler, 'at' | 'covers'> & { kind: string })[] = [];
  const parts = [...project.items].sort((a, b) => a.at[0] - b.at[0] || a.at[1] - b.at[1]);
  for (const placed of parts) {
    const item = items.get(placed.item);
    if (!item || item.kind === 'board' || item.category === 'breadboard') continue;
    const { uid } = placed;
    const base = { uid, item, turned: project.drive?.seats?.[uid]?.turned ?? 0 };
    if (item.category === 'switch' || item.senses?.some((s) => s.id === 'touch')) {
      const by = isMagnetic(item) ? 'magnet' : isLever(item) ? 'bump' : undefined;
      if (!by) continue;
      const contact = by === 'magnet' ? 0 : (itemGrips(item, placed.props).find((g) => g.does === 'press' && g.contact !== undefined)?.contact ?? 0);
      all.push({ ...base, senses: item.senses ? ['touch'] : [], closes: { by, contact }, kind: by });
      continue;
    }
    const seen = SEEN[eyes.find((e) => e.uid === uid)?.kind ?? 'light'] ?? [];
    const senses = (item.senses ?? []).map((s) => s.id).filter((id) => FELT.has(id) && !seen.includes(id));
    if (senses.length) all.push({ ...base, senses, kind: senses[0]! });
    else if (!item.senses && item.varies?.steps.some((s) => warmthOf(s.label.en) !== undefined)) all.push({ ...base, senses: ['celsius'], warm: true, kind: 'celsius' });
  }
  return all.map(({ kind, ...feeler }) => {
    const like = all.filter((f) => f.kind === kind);
    const i = like.findIndex((f) => f.uid === feeler.uid);
    const at = project.drive?.seats?.[feeler.uid]?.at ?? [front - 8, aside + ((like.length - 1) / 2 - i) * ASIDE];
    return { ...feeler, at, ...(kind === 'bump' && { covers: [1 - (2 * i) / like.length, 1 - (2 * (i + 1)) / like.length] as const }) };
  });
}
