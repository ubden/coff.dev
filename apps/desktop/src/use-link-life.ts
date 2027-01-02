import type { Items, Project } from '@coff/project';
import type { Fit } from '@coff/robot';
import { useEffect, useMemo, useReducer, useRef } from 'react';
import { LinkLife, LinkPlace } from './link-life.ts';
import type { LinkSource } from './link.ts';

/** A robot that the pins of a real board drive. Null without a board. */
export function useLinkLife(source: LinkSource | null, project: Project, items: Items, fit: Fit | undefined): LinkLife | null {
  const before = useRef<LinkLife | undefined>(undefined);
  const life = useMemo(() => (source && fit ? new LinkLife(project, items, fit, source, () => source.driven, before.current) : null), [source, project.drive, fit, items]);
  useEffect(() => {
    before.current = life ?? undefined;
    return () => life?.stop();
  }, [life]);
  return life;
}

/** An everyday place that the pins of a real board bring to life. Null without a board. */
export function useLinkPlace(source: LinkSource | null, project: Project, items: Items): LinkPlace | null {
  const now = useRef({ project, items });
  now.current = { project, items };
  const place = project.scene?.place;
  const life = useMemo(() => (source && place !== undefined ? new LinkPlace(now.current.project, now.current.items, source, () => source.driven) : null), [source, place]);
  useEffect(() => () => life?.stop(), [life]);
  useEffect(() => life?.adopt(project, items), [life, project.scene, project.items, items]);
  return life;
}

/** Draws the numbers of a place or a robot anew four times a second. The simulation says itself when there are new ones, a real board does not. */
export function useFresh(on: boolean): void {
  const [, draw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!on) return;
    const clock = setInterval(draw, 250);
    return () => clearInterval(clock);
  }, [on]);
}
