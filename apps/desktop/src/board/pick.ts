import { address, avrImage, BoardTrouble, checkMicrobit, checkUf2, ESP_CHIPS, kilobytes, kindOfBin, planEsp, readAbout, readHex, readParts, span, vanishes, type EspFile, type EspKind, type EspPlan, type Uf2, type Way } from '@coff/board-link';
import type { Text } from '@coff/catalog';
import { t } from '../texts.ts';

/** A chosen program, looked at and ready to go. */
export type Picked = { names: string[]; says: Text[]; warns: Text[] } & (
  | { kind: 'avr'; image: Uint8Array }
  /** `at`: places that the person typed in, by the name of the file. */
  | { kind: 'esp'; files: EspFile[]; at: Readonly<Record<string, number>> }
  | { kind: 'uf2'; data: Uint8Array; file: Uf2 }
  | { kind: 'microbit'; data: Uint8Array; versions: string[] }
);

export const PICK_ROOM = { files: 8, bytes: 34_000_000 } as const;

/** Ends of names that a board takes. */
export const endsFor = (way: Way): string => (way.kind === 'avr' ? '.hex' : way.kind === 'esp' ? '.bin' : way.kind === 'drive' ? way.takes : '');

const KINDS: Readonly<Record<EspKind, Text>> = {
  whole: t('her şey bir arada', 'everything in one'),
  firmware: t('her şey bir arada', 'everything in one'),
  loader: t('başlatıcı', 'the part that starts the board'),
  table: t('bellek bölümleri', 'the table of the memory'),
  turns: t('hangi programın çalışacağı', 'which program starts'),
  program: t('program', 'the program'),
  copy: t('bir kartın yedeği', 'a copy from a board'),
  unknown: t('bilinmeyen bir dosya', 'an unknown file'),
};

/** What a file with a wrong end is, and what to do. */
function wrongEnd(name: string, ends: string): BoardTrouble {
  const said = /\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase() ?? '';
  if (['.ino', '.cpp', '.c', '.h', '.py'].includes(said)) return new BoardTrouble('file', t(`"${name}" programın yazısı. Kart onu böyle çalıştıramaz.`, `"${name}" is the text of a program. The board cannot run it like this.`), t(`Önce Arduino IDE'de ${ends} dosyasını oluştur. Nasıl yapıldığı hemen aşağıda yazıyor.`, `First make the ${ends} file in the Arduino IDE. How to do that is written right below.`));
  return new BoardTrouble('file', t(`Bu kart ${ends} dosyası ister. "${name}" öyle bir dosya değil.`, `This board takes a ${ends} file. "${name}" is none.`), t('Kartın için yapılmış dosyayı seç.', 'Choose the file that was made for your board.'));
}

export const tooBig = (name: string): BoardTrouble => new BoardTrouble('file', t(`"${name}" çok büyük. Hiçbir kartın programı bu kadar yer tutmaz.`, `"${name}" is too big. No board has a program of this size.`));

/** Looks at files that the person chose. Throws a trouble that says what is wrong with them. */
export function readPicked(files: readonly EspFile[], way: Way): Picked {
  const [first] = files;
  if (!first) throw new BoardTrouble('file', t('Dosya seçilmedi.', 'No file was chosen.'));
  if (files.length > PICK_ROOM.files) throw new BoardTrouble('file', t(`En çok ${PICK_ROOM.files} dosya seçebilirsin.`, `You can choose ${PICK_ROOM.files} files at most.`));
  const big = files.find((f) => f.data.length > PICK_ROOM.bytes);
  if (big) throw tooBig(big.name);
  const ends = endsFor(way);
  const odd = files.find((f) => !f.name.toLowerCase().endsWith(ends));
  if (odd) throw wrongEnd(odd.name, ends);
  const empty = files.find((f) => !f.data.length);
  if (empty) throw new BoardTrouble('file', t(`"${empty.name}" boş, içinde hiçbir şey yok.`, `"${empty.name}" is empty, nothing is in it.`), t('Dosyayı yeniden oluştur ya da yeniden indir.', 'Make the file again, or download it again.'));
  if (way.kind !== 'esp' && files.length > 1) throw new BoardTrouble('file', t('Bu kart tek bir dosya ister.', 'This board takes one file only.'));
  const names = files.map((f) => f.name);
  const room = (bytes: number): Text => {
    const n = kilobytes(bytes);
    return t(`${n.tr} yer tutuyor`, `takes ${n.en}`);
  };

  if (way.kind === 'avr') {
    const image = avrImage(readHex(new TextDecoder().decode(first.data)), way.board, first.name);
    return { kind: 'avr', names, image, says: [t(`${way.board.chip} için`, `for the ${way.board.chip}`), room(image.length)], warns: [] };
  }
  if (way.kind === 'esp') {
    const all = [...files];
    // Each file has one place, and it goes by its name.
    if (new Set(names).size !== names.length) throw new BoardTrouble('file', t('İki dosyanın adı aynı.', 'Two of the files have the same name.'));
    const chip = ESP_CHIPS.find((c) => c.name === way.chip)!;
    const about = all.flatMap(({ data }) => readAbout(data) ?? readAbout(data.subarray(programAt(data))) ?? [])[0];
    return {
      kind: 'esp',
      names,
      files: all,
      at: {},
      says: [...(all.length === 1 ? [KINDS[kindOfBin(first, chip)]] : []), ...(about?.name ? [t(`adı ${about.name}${about.version ? ` ${about.version}` : ''}`, `called ${about.name}${about.version ? ` ${about.version}` : ''}`)] : []), room(all.reduce((n, f) => n + f.data.length, 0))],
      warns: [],
    };
  }
  if (way.kind === 'drive' && way.takes === '.uf2') {
    const file = checkUf2(first.data, way.chip);
    return { kind: 'uf2', names, data: first.data, file, says: [file.chips.length ? t(`${file.chips.join(', ')} için`, `for the ${file.chips.join(', ')}`) : t('hangi çip için olduğunu söylemiyor', 'does not say for which chip'), room(file.bytes)], warns: vanishes(file, way.chip) ? [t('Bu program yalnızca çalışma belleğine yazılır. Elektrik kesilince kaybolur.', 'This program only goes into the working memory. It is gone when the power goes.')] : [] };
  }
  if (way.kind === 'drive') {
    const { versions, bytes } = checkMicrobit(new TextDecoder().decode(first.data));
    return { kind: 'microbit', names, data: first.data, versions, says: [...(versions.length ? [t(`micro:bit ${versions.join(' ve ')} için`, `for the micro:bit ${versions.join(' and ')}`)] : []), room(bytes)], warns: [] };
  }
  throw new BoardTrouble('unable', t('Coff.dev bu karta henüz program yazamıyor.', 'Coff.dev cannot write programs to this board yet.'));
}

/** Where the program lies in a file that holds everything. */
function programAt(data: Uint8Array): number {
  for (const base of [0, 0x1000, 0x2000]) {
    const program = readParts(data.subarray(0x8000 - base, 0x8c00 - base)).find((p) => p.type === 0);
    if (program) return program.at - base;
  }
  return 0;
}

/** The plan for the files of an ESP32, or what stands in its way. */
export function planFor(picked: Extract<Picked, { kind: 'esp' }>, chip: string): { plan?: EspPlan; trouble?: BoardTrouble } {
  try {
    return { plan: planEsp(picked.files, ESP_CHIPS.find((c) => c.name === chip)!, { at: picked.at }) };
  } catch (e) {
    if (e instanceof BoardTrouble) return { trouble: e };
    throw e;
  }
}

/** Each file and where it goes, for a table. */
export const placesIn = (picked: Extract<Picked, { kind: 'esp' }>, chip: string): { name: string; kind: Text; at: string }[] => {
  const known = ESP_CHIPS.find((c) => c.name === chip)!;
  return picked.files.map((f) => {
    let at = picked.at[f.name];
    try {
      at ??= planEsp([f], known).pieces[0]!.at;
    } catch {
      // It has no usual place. The person types one.
    }
    return { name: f.name, kind: KINDS[kindOfBin(f, known)], at: at === undefined ? '' : address(at) };
  });
};

/** Bytes of the flash that a plan writes over. */
export const reachOf = (plan: EspPlan): number => span(plan).size;
