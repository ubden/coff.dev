import type { Kind } from '@coff/tiles';
import { ABOARD } from '../texts-links-microbit.ts';
import { t } from '../texts.ts';
import type { PartOf } from './part-tiles.ts';

/** What a micro:bit has on itself needs no blocks for this very desk: they are the same for every program. Only the heading that they stand under is told here. */

const { display, logo, motion, compass, microphone, speaker, radio } = ABOARD;
const HEADS: [name: PartOf['name'], ids: RegExp][] = [
  [display.name, /^(?:show|lights|light-[sg]|a-picture|picture)/],
  [t('Düğmeler', 'Buttons'), /^button-/],
  [logo.name, /^touch-/],
  [motion.name, /^(?:tilt|push|move)/],
  [compass.name, /^(?:compass|magnet)/],
  [microphone.name, /^(?:loudness|was-heard|is-heard|heard-at)$/],
  [speaker.name, /^(?:tune|note|sound|tempo|speak|loud$)/],
  [radio.name, /^radio-/],
  [t('Işık ve sıcaklık', 'Light and temperature'), /^(?:light-around|warmth)$/],
  [t('Ölçüm kaydı', 'Log of measurements'), /^log-/],
];
const KEPT = new Map<Kind, PartOf | undefined>();

export function aboardOf(kind: Kind): PartOf | undefined {
  if (kind.group !== 'parts' || !kind.code.microbit || kind.code.python !== undefined) return undefined;
  if (!KEPT.has(kind)) {
    const head = HEADS.find(([, ids]) => ids.test(kind.id));
    KEPT.set(kind, head && { uid: `aboard ${head[0].en}`, item: 'bbc/microbit-v2', name: head[0] });
  }
  return KEPT.get(kind);
}
