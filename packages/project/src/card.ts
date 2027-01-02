/** A file on a memory card, as a project keeps it. */
export interface CardFile {
  /** With the folders it lies in: `logs/day1.csv`. */
  name: string;
  text?: string;
  /** Anything that is no text, in base 64. */
  data?: string;
}

/** So much is kept with a project. All projects share the small store of the browser, and a real card is for large files. */
export const CARD_ROOM = { files: 100, bytes: 400_000 } as const;

/** What a name on a card may be. Programs give them names with a point in front too. */
export const isCardPath = (name: unknown): name is string =>
  typeof name === 'string' && name.length <= 200 && name.split('/').length <= 8 && name.split('/').every((p) => p !== '' && p !== '.' && p !== '..' && p.length <= 120 && !/[\0-\x1f\\:*?"<>|\x7f]/.test(p));

const encode = (bytes: Uint8Array): string => {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
};

/** A file for the project: as text where it is one, so that people can read it there. */
export function cardFile(name: string, bytes: Uint8Array): CardFile {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    if (!/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(text)) return { name, text };
  } catch {
    // Not text.
  }
  return { name, data: encode(bytes) };
}

export const cardBytes = (file: CardFile): Uint8Array => (file.data === undefined ? new TextEncoder().encode(file.text ?? '') : Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0)));

/** Those files that fit, and how many do not. */
export function fitCard(files: readonly { name: string; data: Uint8Array }[]): { files: CardFile[]; over: number } {
  const out: CardFile[] = [];
  // Large and small letters are the same on a card.
  const names = new Set<string>();
  let all = 0;
  for (const f of files) {
    if (!isCardPath(f.name) || names.has(f.name.toUpperCase()) || out.length >= CARD_ROOM.files || all + f.data.length > CARD_ROOM.bytes) continue;
    names.add(f.name.toUpperCase());
    all += f.data.length;
    out.push(cardFile(f.name, f.data));
  }
  return { files: out, over: files.length - out.length };
}

/** Whether two lists hold the same files. */
export const sameCard = (a: readonly CardFile[] = [], b: readonly CardFile[] = []): boolean => a.length === b.length && a.every((f) => b.some((g) => g.name === f.name && g.text === f.text && g.data === f.data));

/** Reads the files of a card out of a project that may come from anywhere. Throws an Error when it is no such list. */
export function readCard(data: unknown): CardFile[] {
  if (!Array.isArray(data) || data.length > CARD_ROOM.files) throw new Error('structure');
  const seen = new Set<string>();
  let all = 0;
  return data.map((f: unknown): CardFile => {
    const { name, text, data: packed } = (f ?? {}) as Partial<CardFile>;
    if (!isCardPath(name) || seen.has(name.toUpperCase()) || (text === undefined) === (packed === undefined)) throw new Error('structure');
    seen.add(name.toUpperCase());
    if (text !== undefined ? typeof text !== 'string' : typeof packed !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(packed) || packed.length % 4 !== 0) throw new Error('structure');
    // A letter takes up to three bytes, so the length is looked at after it was packed.
    if ((all += text !== undefined ? new TextEncoder().encode(text).length : (packed!.length / 4) * 3) > CARD_ROOM.bytes + 3 * CARD_ROOM.files) throw new Error('structure');
    return text !== undefined ? { name, text } : { name, data: packed! };
  });
}

