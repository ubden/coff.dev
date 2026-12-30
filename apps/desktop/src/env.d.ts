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
    state: 'draft' | 'checked';
  }
  export const entries: Entry[];
  export const load: Record<string, () => Promise<{ default: Item }>>;
}

declare module 'virtual:licences' {
  export const licences: { name: string; version: string; licence: string; url: string; text: string }[];
}

declare module '@fontsource-variable/instrument-sans';
declare module '@fontsource/jetbrains-mono/500.css';
declare module '@fontsource/jetbrains-mono/400.css';
