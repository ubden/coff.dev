import type { Block } from './types.ts';

/** Every ready block. The panel always needs all of them, so they travel in one file and not in more than a hundred small ones. */
export const all: Block[] = Object.values(import.meta.glob<Block>('../../../../content/blocks/*.json', { eager: true, import: 'default' }));
