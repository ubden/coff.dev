import { aboutOn, bytesOf, closeEsp, kilobytes, leaveAvr, Line, openAvr, openEsp, partsOn, programsIn, readable, readAvr, readDrive, type AvrBoard, type Drive, type EspPort, type LineOptions, type Progress, type PythonFacts } from '@coff/board-link';
import type { Text } from '@coff/catalog';
import { RealBoard } from '../link.ts';
import { t } from '../texts.ts';
import type { Place } from './places.ts';

/** What is on a board, each line from what the board itself says. */
export interface Seen {
  rows: { label: Text; value: Text }[];
  /** Texts that stand in its program, or that it writes. */
  words: string[];
  /** Its program, so that nobody has to read it a second time. */
  image?: Uint8Array;
  /** The chip, when the board said it. */
  chip?: string;
  /** Bytes of its flash. */
  flash?: number | undefined;
}

const same = (words: string): Text => ({ tr: words, en: words });
const row = (tr: string, en: string, value: Text | string | undefined): Seen['rows'] => (value === undefined || value === '' ? [] : [{ label: t(tr, en), value: typeof value === 'string' ? same(value) : value }]);

/** A board may say anything about itself. Only signs that one can read are shown, and not too many of them. */
const plain = (words: string, most = 80): string => words.replace(/[^\p{L}\p{N}\p{P}\p{S} ]+/gu, ' ').trim().slice(0, most);

/** Milliseconds: the loader of an Uno waits for up to two seconds before the program begins. */
const LISTEN = 4000;
const QUESTION = bytesOf('\x02?\n');

/** Listens to the program of a board for a moment and asks it who it is, as the library CoffLink answers. */
export async function listenTo(place: Place, options: LineOptions, progress?: Progress): Promise<Seen> {
  const line = new Line(place.cable(), options);
  const board = new RealBoard();
  await line.open(115200);
  try {
    for (let n = 0; n < 8 && !board.hello; n++) {
      progress?.({ doing: 'connect', done: n, all: 8 });
      if (n > 3) await line.write(QUESTION);
      board.hear(await line.some(LISTEN / 8), n * 500);
    }
  } finally {
    await line.close();
  }
  const { hello, frames, text } = board;
  // At another speed everything that comes is noise.
  const clear = frames.signs >= 8 && frames.strange <= frames.signs * 0.05;
  return {
    rows: hello ? [...row('Kartın söylediği ad', 'The name it gives itself', plain(hello.board)), ...row('Kartın söylediği çip', 'The chip it names', plain(hello.chip)), ...row('CoffLink kütüphanesi', 'CoffLink library', plain(hello.library))] : [],
    words: clear ? text.split('\n').map((l) => plain(l)).filter(Boolean).slice(0, 8) : [],
  };
}

/** The chip and the program of an Arduino. */
export async function lookAvr(place: Place, board: AvrBoard, options: LineOptions, progress?: Progress): Promise<Seen> {
  const open = await openAvr(place.cable(), board, options);
  try {
    const image = await readAvr(open, { progress });
    const size = kilobytes(image.length);
    return { chip: open.chip, image, rows: [...row('Çip', 'Chip', open.chip), ...row('Program', 'Program', image.length ? t(`${size.tr}`, `${size.en}`) : t('yok, bellek boş', 'none, the memory is empty'))], words: readable(image) };
  } finally {
    await leaveAvr(open);
  }
}

const MEBI = 1024 * 1024;

/** The chip of an ESP32 or ESP8266, its flash and its program. */
export async function lookEsp(place: Place, port: EspPort, options: LineOptions): Promise<Seen> {
  const esp = await openEsp(place.cable(), { ...options, port });
  try {
    const { chip, revision, mac, flash } = esp.facts;
    const rows = [...row('Çip', 'Chip', chip.name), ...row('Çipin sürümü', 'Version of the chip', revision), ...row('MAC adresi', 'MAC address', mac), ...row('Bellek', 'Memory', flash ? `${flash / MEBI} MB` : undefined)];
    if (chip.name === 'ESP8266') return { chip: chip.name, flash, rows: [...rows, ...row('Program', 'Program', t('bu çip, programını okutmuyor', 'this chip does not let its program be read'))], words: [] };
    const parts = await partsOn(esp);
    const about = programsIn(parts).length ? await aboutOn(esp) : undefined;
    return {
      chip: chip.name,
      flash,
      rows: [
        ...rows,
        ...row('Program', 'Program', about ? plain(`${about.name} ${about.version}`) : programsIn(parts).length ? t('adını söylemiyor', 'does not say its name') : t('yok', 'none')),
        ...row('Derlendiği gün', 'Built on', about && plain(about.built)),
        ...row('ESP-IDF sürümü', 'Version of ESP-IDF', about && plain(about.idf)),
        ...row('Bellek bölümleri', 'Parts of the memory', parts.map((p) => plain(p.label, 16)).filter(Boolean).slice(0, 16).join(', ')),
      ],
      words: [],
    };
  } finally {
    await closeEsp(esp, port);
  }
}

/** A board that answers in Python. */
export function seenPython({ kind, version, platform, machine, free, room }: PythonFacts): Seen {
  const [left, all] = [free, room].map((n) => (n === undefined ? undefined : kilobytes(n)));
  const name = /^circuitpython$/i.test(kind) ? 'CircuitPython' : 'MicroPython';
  return {
    rows: [...row('Kart', 'Board', plain(machine ?? platform)), ...row('Python', 'Python', plain(`${name} ${version}`)), ...row('Boş yer', 'Free space', left && all ? t(`${left.tr}, toplam ${all.tr}`, `${left.en} of ${all.en}`) : t('kart söylemiyor', 'the board does not say'))],
    words: [],
  };
}

/** A board that shows itself as a drive. */
export function seenDrive(drive: Drive): Seen | undefined {
  const facts = readDrive(drive.info);
  return facts && { ...(facts.chip && { chip: facts.chip }), rows: [...row('Kart', 'Board', plain(facts.name)), ...row('Çip', 'Chip', facts.chip), ...row('Yükleyici sürümü', 'Version of its loader', facts.loader && plain(facts.loader)), ...row('Sürücü', 'Drive', drive.path)], words: [] };
}
