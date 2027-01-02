import type { Items, Project } from '@coff/project';
import type { Fit } from '@coff/robot';
import { useEffect, useMemo, useRef } from 'react';
import { LinkLife } from './link-life.ts';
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
