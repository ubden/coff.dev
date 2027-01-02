import type { Site } from './model.ts';
import { GARDENS } from './garden.ts';
import { HOMES } from './home.ts';
import { STREETS } from './street.ts';

/** All everyday places, as they stand in the list. */
export const SITES: readonly Site[] = [...STREETS, ...HOMES, ...GARDENS];

/** The place of a scene. One that this version does not know becomes the first. */
export const siteOf = (id: string): Site => SITES.find((s) => s.id === id) ?? SITES[0]!;
