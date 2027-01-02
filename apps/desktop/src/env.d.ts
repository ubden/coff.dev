declare module 'virtual:catalogue' {
  import type { Category, FeatureName, Item, Text } from '@coff/catalog';
  export interface Entry {
    id: string;
    kind: 'board' | 'part';
    brand: string;
    name: string;
    title?: Text;
    category: Category;
    summary: Text;
    chip?: string;
    aliases?: string[];
    features?: FeatureName[];
    size: [number, number];
    /** What it does, where the title does not say it. */
    job?: string;
    state: 'draft' | 'checked';
  }
  export const entries: Entry[];
  export const load: Record<string, () => Promise<{ default: Item }>>;
}

declare module 'virtual:examples' {
  /** In the suggested order. */
  export const examples: import('./example.ts').Example[];
}

declare module 'virtual:licences' {
  /** Every text once. The packages name theirs by its place in here. */
  export const texts: string[];
  export const licences: { name: string; version: string; licence: string; url: string; texts: number[] }[];
}

declare module '@fontsource-variable/instrument-sans';
declare module '@fontsource/jetbrains-mono/500.css';
declare module '@fontsource/jetbrains-mono/400.css';
