import { BoardTrouble, type EspFile } from '@coff/board-link';
import { isPath } from '@coff/project';
import { t } from '../texts.ts';
import { PICK_ROOM, tooBig } from './pick.ts';

/** What `idf.py build` leaves in the folder `build`: several files, and a list that says where in the memory each belongs. */

const LIST = 'flasher_args.json';
/** The list is a page long. Something much bigger is another file. */
const LIST_ROOM = 100_000;

type Loose = Pick<File, 'name' | 'size' | 'arrayBuffer'> & { webkitRelativePath?: string };

const strange = (): BoardTrouble => new BoardTrouble('file', t(`"${LIST}" okunamadı. ESP-IDF'nin yazdığı liste böyle görünmüyor.`, `"${LIST}" cannot be read. The list that ESP-IDF writes looks different.`), t('"idf.py build" komutunu yeniden çalıştır.', 'Run "idf.py build" again.'));

/** Reads the list: names with the folders they lie in, and places in the memory. */
export function readList(words: string): { name: string; at: number }[] {
  let data: unknown;
  try {
    data = JSON.parse(words);
  } catch {
    throw strange();
  }
  const files = (data as { flash_files?: unknown } | null)?.flash_files;
  if (typeof files !== 'object' || files === null || Array.isArray(files)) throw strange();
  const all = Object.entries(files).map(([at, name]) => ({ name: name as unknown, at: /^0x[\da-f]{1,8}$/i.test(at) ? Number(at) : NaN }));
  if (!all.length || all.length > PICK_ROOM.files || !all.every((f): f is { name: string; at: number } => !Number.isNaN(f.at) && isPath(f.name)) || new Set(all.map((f) => f.name)).size !== all.length) throw strange();
  if (Object.values(data as object).some((part) => (part as { encrypted?: unknown } | null)?.encrypted === 'true'))
    throw new BoardTrouble('unable', t('Bu proje belleği şifreleyerek yazdırıyor. Coff.dev bunu yapamaz.', 'This project wants its memory encrypted. Coff.dev cannot write it like that.'), t('"idf.py flash" komutunu kullan.', 'Use the command "idf.py flash".'));
  return all;
}

/** Finds the list in a folder that a person picked, and reads the files that it names and nothing else. The folder of the whole project will do too. */
export async function readBuild(files: readonly Loose[]): Promise<{ files: EspFile[]; at: Record<string, number> }> {
  const paths = new Map(files.map((f) => [f.webkitRelativePath || f.name, f]));
  const list = [...paths.keys()].filter((p) => p === LIST || p.endsWith(`/${LIST}`)).sort((a, b) => a.split('/').length - b.split('/').length)[0];
  if (list === undefined) throw new BoardTrouble('file', t(`Bu klasörde "${LIST}" yok. ESP-IDF onu "idf.py build" ile build klasörüne yazar.`, `There is no "${LIST}" in this folder. ESP-IDF writes it into the folder build with "idf.py build".`), t('Programının klasöründeki build klasörünü seç.', 'Choose the folder build inside the folder of your program.'));
  if (paths.get(list)!.size > LIST_ROOM) throw strange();
  const named = readList(new TextDecoder().decode(await paths.get(list)!.arrayBuffer()));
  const folder = list.slice(0, -LIST.length);
  const lost = named.filter((f) => !paths.has(folder + f.name)).map((f) => f.name);
  if (lost.length) throw new BoardTrouble('file', t(`Klasörde şu dosyalar eksik: ${lost.join(', ')}.`, `These files are missing in the folder: ${lost.join(', ')}.`), t('"idf.py build" komutunu yeniden çalıştır ve sonuna kadar bekle.', 'Run "idf.py build" again and wait until it is done.'));
  const big = named.find((f) => paths.get(folder + f.name)!.size > PICK_ROOM.bytes);
  if (big) throw tooBig(big.name);
  return { files: await Promise.all(named.map(async ({ name }) => ({ name, data: new Uint8Array(await paths.get(folder + name)!.arrayBuffer()) }))), at: Object.fromEntries(named.map((f) => [f.name, f.at])) };
}

/** The name of a chip as `idf.py set-target` wants it: ESP32-S3 is esp32s3. */
export const targetOf = (chip: string): string => chip.toLowerCase().replaceAll('-', '');
