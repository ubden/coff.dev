import { Fault } from './expression.ts';
import { readHex, writeHex, type Image, type Mark } from './image.ts';

/**
 * How a compiled program is kept in a project: as Intel HEX, which every tool reads, with lines in front of it that
 * begin with `;` and hold what an ELF file knew besides: its name, its chip, the names of its functions and variables,
 * and which line of the source each place came from.
 */

/** So much of what is not the program itself is kept. */
const MOST = { names: 4000, lines: 20_000, eeprom: 4096, letters: 120 } as const;
const PLACES: readonly Mark['where'][] = ['flash', 'ram', 'eeprom'];
const KINDS: readonly Mark['kind'][] = ['function', 'data', 'place'];

const word = (text: string): string => text.replace(/\s+/g, '_').slice(0, MOST.letters);

export function writeSaved(image: Image, file: string): string {
  const out = [`; file ${file.replace(/\s+/g, ' ').slice(0, MOST.letters)}`];
  if (image.chip) out.push(`; chip ${word(image.chip)}`);
  for (const m of image.marks.slice(0, MOST.names)) out.push(`; name ${m.where} ${m.at.toString(16)} ${m.size} ${m.kind} ${word(m.name)}`);
  const files = new Map<string, string[]>();
  for (const l of image.lines.slice(0, MOST.lines)) {
    let list = files.get(l.file);
    if (!list) files.set(l.file, (list = []));
    list.push(`${l.at.toString(16)}:${l.line}`);
  }
  for (const [name, list] of files) out.push(`; lines ${list.join(' ')} ${word(name)}`);
  if (image.eeprom) out.push(`; eeprom ${Array.from(image.eeprom.subarray(0, MOST.eeprom), (b) => b.toString(16).padStart(2, '0')).join('')}`);
  return `${out.join('\n')}\n${writeHex(image.flash)}`;
}

/** Reads it back. Plain Intel HEX works as well. Throws a Fault for anything that is broken. */
export function readSaved(text: string): { image: Image; file: string } {
  const marks: Mark[] = [];
  const lines: Image['lines'] = [];
  let [file, chip, eeprom] = ['', undefined as string | undefined, undefined as Uint8Array | undefined];
  const rows = text.split('\n').map((row) => {
    if (row[0] !== ';') return row;
    const [, what = '', rest = ''] = /^(\w+)\s?(.*)$/.exec(row.slice(1).trim()) ?? [];
    if (what === 'file') file = rest.slice(0, MOST.letters);
    else if (what === 'chip') chip = word(rest);
    else if (what === 'eeprom' && /^(?:[\da-f]{2})+$/i.test(rest) && rest.length <= 2 * MOST.eeprom) eeprom = Uint8Array.from(rest.match(/../g)!, (b) => parseInt(b, 16));
    else if (what === 'name' && marks.length < MOST.names) {
      const [, where, at, size, kind, name] = /^(\w+) ([\da-f]{1,6}) (\d{1,6}) (\w+) (\S+)$/i.exec(rest) ?? [];
      const [place, sort] = [PLACES.find((p) => p === where), KINDS.find((k) => k === kind)];
      if (place && sort) marks.push({ where: place, at: parseInt(at!, 16), size: Number(size), kind: sort, name: word(name!) });
    } else if (what === 'lines') {
      const parts = rest.split(' ');
      const name = parts.pop() ?? '';
      for (const part of parts) {
        const [, at, line] = /^([\da-f]{1,6}):(\d{1,7})$/i.exec(part) ?? [];
        if (at && lines.length < MOST.lines) lines.push({ at: parseInt(at, 16), file: word(name), line: Number(line) });
      }
    }
    // The line stays empty, so that a mistake further down is told with its right number.
    return '';
  });
  if (!rows.some((r) => r.trim())) throw new Fault('Dosyanın içinde program yok.', 'There is no program in the file.');
  return { file, image: { ...readHex(rows.join('\n')), marks, lines: lines.sort((a, b) => a.at - b.at), ...(chip && { chip }), ...(eeprom && { eeprom }) } };
}
