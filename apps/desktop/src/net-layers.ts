import { toBytes, type End, type PacketKind, type Seen } from '@coff/sketch';

/** One envelope of a packet: its header, or what is inside of the last one. */
export interface Layer {
  /** As the standards call it. Undefined: what people wanted to say. */
  name: string | undefined;
  from: number;
  size: number;
}

/** The envelopes of a frame, from the outside in. */
export function layersOf(frame: string): Layer[] {
  const at = (i: number): number => frame.charCodeAt(i);
  const out: Layer[] = [];
  let here = 0;
  const take = (name: string | undefined, size: number) => {
    const real = Math.min(size, frame.length - here);
    if (real > 0) out.push({ name, from: here, size: real });
    here += real;
  };
  take('WiFi', 24);
  // Only frames of data carry anything for the networks above. All others are rules of WiFi itself.
  if (((at(0) >> 2) & 3) !== 2) {
    take(undefined, frame.length);
    return out;
  }
  take('LLC', 8);
  const kind = (at(30) << 8) | at(31);
  if (kind === 0x0806) take('ARP', 28);
  else if (kind === 0x0800) {
    const ip = here;
    take('IP', (at(ip) & 15) * 4);
    // The later pieces of a long message have no header of their own.
    if (!(((at(ip + 6) << 8) | at(ip + 7)) & 0x1fff)) {
      if (at(ip + 9) === 6) take('TCP', (at(here + 12) >> 4) * 4);
      else if (at(ip + 9) === 17) take('UDP', 8);
    }
  }
  take(undefined, frame.length);
  return out;
}

const plain = (text: string): string => text.toLocaleLowerCase('tr').replace(/ı/g, 'i');

/** Packets that a person wants to see: of one kind, and with these words in their names, addresses or texts. */
export function sift(list: readonly Seen[], kind: PacketKind | null, words: string, name: (end: End) => string): readonly Seen[] {
  const wanted = plain(words.trim());
  if (!kind && !wanted) return list;
  const bytes = toBytes(words.trim());
  return list.filter((s) => {
    if (kind && s.kind !== kind) return false;
    if (!wanted) return true;
    const ends = [s.from, s.to].flatMap((e) => [name(e), e.ip, e.mac]);
    return [...ends, ...s.say()].some((x) => plain(x).includes(wanted)) || s.pack().includes(bytes);
  });
}

const hex = (n: number, digits: number): string => n.toString(16).toUpperCase().padStart(digits, '0');

/** Bytes in a row of the list. */
export const ACROSS = 16;
/** The bytes as people look at them: where they stand, their numbers, and the letters that they are. */
export function dump(frame: string, most: number): { at: string; bytes: string[]; letters: string }[] {
  const rows = [];
  for (let i = 0; i < Math.min(frame.length, most); i += ACROSS) {
    const part = frame.slice(i, Math.min(i + ACROSS, most));
    rows.push({ at: hex(i, 4), bytes: Array.from(part, (c) => hex(c.charCodeAt(0), 2)), letters: part.replace(/[^\x20-\x7e]/g, '·') });
  }
  return rows;
}
