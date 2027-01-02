import { SketchError } from './problem.ts';

// How the flash of an ESP32 is shared out: the tables that come with the Arduino core, and one that a person writes as partitions.csv.
// The rules are those of "Partition Tables" in the ESP-IDF Programming Guide.

export interface Partition {
  name: string;
  type: 'app' | 'data' | 'other';
  /** The number of a type that is neither app nor data: 0x40. */
  number?: number;
  /** In small letters: ota_0, nvs, spiffs. */
  sub: string;
  at: number;
  size: number;
}

export const PARTITIONS_FILE = 'partitions.csv';

const K = 1024;
/** The table itself lies at 0x8000, and the first part behind it. */
const FIRST = 0x9000;
/** What the Arduino program writes at these places with every upload, whatever the table says. */
const OTA_DATA = 0xe000;
const PROGRAM = 0x10000;
const MOST = 95;
const LONGEST = 15;

type Rest = [name: string, type: 'app' | 'data', sub: string, kilobytes: number];
/** Sizes in KB: two programs or one, what comes behind them, and what the parts at the beginning always take. */
function share(app: number, two: boolean, ...rest: Rest[]): Partition[] {
  const parts: Partition[] = [
    { name: 'nvs', type: 'data', sub: 'nvs', at: FIRST, size: 20 * K },
    { name: 'otadata', type: 'data', sub: 'ota', at: OTA_DATA, size: 8 * K },
    { name: 'app0', type: 'app', sub: 'ota_0', at: PROGRAM, size: app * K },
  ];
  for (const [name, type, sub, size] of [...(two ? [['app1', 'app', 'ota_1', app] satisfies Rest] : []), ...rest]) parts.push({ name, type, sub, at: parts.at(-1)!.at + parts.at(-1)!.size, size: size * K });
  return parts;
}
const CRASH: Rest = ['coredump', 'data', 'coredump', 64];
const usual = (app: number, files: number, two: boolean): Partition[] => share(app, two, ...(files ? [['spiffs', 'data', 'spiffs', files] satisfies Rest] : []), CRASH);
/** For a board that shows itself to the computer as a drive: a small program of its own does that. */
const drive = (app: number, two: boolean, files: number): Partition[] => share(app, two, ['uf2', 'app', 'factory', 256], ['ffat', 'data', 'fat', files]);

/** The tables of the core that hold files for LittleFS and SPIFFS or none at all, and those for FAT that a board comes with. The names are those of boards.txt or of the tables. */
export const SCHEMES: Record<string, Partition[]> = {
  default: usual(1280, 1408, true),
  minimal: usual(1280, 640, false),
  no_ota: usual(2048, 1920, false),
  noota_3g: usual(1024, 2944, false),
  huge_app: usual(3072, 896, false),
  min_spiffs: usual(1920, 128, true),
  no_fs: usual(1984, 0, true),
  default_8MB: usual(3264, 1536, true),
  default_16MB: usual(6400, 3456, true),
  tinyuf2_noota: drive(2816, false, 960),
  tinyuf2_8MB: drive(2048, true, 3776),
  tinyuf2_16MB: drive(2048, true, 11_968),
  fatflash: share(2048, true, ['ffat', 'data', 'fat', 12_160], CRASH),
  app3M_fat9M_16MB: share(3072, true, ['ffat', 'data', 'fat', 10_112], CRASH),
  app3M_fat9M_fact512k_16MB: share(3072, true, ['ffat', 'data', 'fat', 9600], ['factory', 'app', 'factory', 512], CRASH),
};

/** Where the flash ends at least, for this table. */
export const reachOf = (table: readonly Partition[]): number => Math.max(...table.map((p) => p.at + p.size));

const DATA = ['ota', 'phy', 'nvs', 'coredump', 'nvs_keys', 'efuse', 'undefined', 'fat', 'spiffs', 'littlefs'];
const NUMBERS: Record<number, string> = { 0: 'ota', 1: 'phy', 2: 'nvs', 3: 'coredump', 4: 'nvs_keys', 5: 'efuse', 6: 'undefined', 0x81: 'fat', 0x82: 'spiffs', 0x83: 'littlefs' };
const hex = (n: number): string => `0x${n.toString(16)}`;

/** Reads a number as the tool of Espressif does: 4096, 0x1000, 4K, 1M. */
function numberIn(text: string): number | undefined {
  const m = /^(0x[\da-f]+|\d+)([km]?)$/i.exec(text);
  const n = m ? Number(m[1]) * (m[2] ? (m[2].toLowerCase() === 'k' ? K : K * K) : 1) : NaN;
  return Number.isSafeInteger(n) ? n : undefined;
}

/** Reads partitions.csv. Throws a SketchError that names the line when a board could not start with it. */
export function readPartitions(text: string, flash: number): Partition[] {
  const table: Partition[] = [];
  let end = FIRST;
  let line = 0;
  let words = '';
  const wrong = (tr: string, en: string): never => {
    throw new SketchError({ line: Math.max(1, line), col: 1, length: Math.max(1, words.length), file: PARTITIONS_FILE }, tr, en);
  };
  for (const row of text.replace(/\r\n?/g, '\n').split('\n')) {
    line++;
    words = row.trim();
    if (!words || words.startsWith('#')) continue;
    const [name = '', kind = '', sub = '', place = '', room = ''] = words.split(',').map((w) => w.trim());
    if (words.split(',').length < 5) wrong('Bu satırda beş bilgi olmalı: ad, tür, alt tür, başlangıç, boyut. Aralarına virgül koy; başlangıç boş kalabilir.', 'This line needs five things: name, type, subtype, offset, size. Put commas between them; the offset may stay empty.');
    if (!name || new TextEncoder().encode(name).length > LONGEST) wrong(`Ad en az 1, en çok ${LONGEST} harf olur.`, `A name has 1 to ${LONGEST} letters.`);
    if (table.some((p) => p.name === name)) wrong(`"${name}" adı iki kez geçiyor. Her bölümün adı farklı olmalı.`, `The name "${name}" is there twice. Each partition needs a name of its own.`);
    const typed = kind.toLowerCase();
    const type = typed === 'app' || numberIn(typed) === 0 ? 'app' : typed === 'data' || numberIn(typed) === 1 ? 'data' : (numberIn(typed) ?? 999) <= 254 ? 'other' : undefined;
    if (!type) return wrong(`"${kind}" türü yok. app ya da data yaz.`, `There is no type "${kind}". Write app or data.`);
    const asked = sub.toLowerCase();
    const given = numberIn(asked);
    const known =
      type === 'app' ? (/^(factory|test|ota_(\d|1[0-5]))$/.test(asked) ? asked : given === 0 ? 'factory' : given !== undefined && given >= 0x10 && given <= 0x1f ? `ota_${given - 16}` : given === 0x20 ? 'test' : undefined) : type === 'data' ? (DATA.includes(asked) ? asked : (NUMBERS[given ?? -1] ?? (asked ? undefined : 'undefined'))) : asked || '0';
    if (known === undefined) return wrong(`"${sub}" alt türü yok. app için factory ya da ota_0 … ota_15, data için ${DATA.filter((d) => d !== 'undefined').join(', ')} yazılır.`, `There is no subtype "${sub}". For app there are factory and ota_0 to ota_15, for data ${DATA.filter((d) => d !== 'undefined').join(', ')}.`);
    const step = type === 'app' ? PROGRAM : 0x1000;
    const size = numberIn(room);
    if (!size) return wrong(`"${room}" bir boyut değil. 0x140000, 1280K ya da 1M gibi yaz.`, `"${room}" is no size. Write it like 0x140000, 1280K or 1M.`);
    const at = place ? numberIn(place) : Math.ceil(end / step) * step;
    if (at === undefined) return wrong(`"${place}" bir başlangıç değil. 0x10000 gibi yaz ya da boş bırak.`, `"${place}" is no offset. Write it like 0x10000, or leave it empty.`);
    if (at % step) wrong(`"${name}" ${hex(at)} adresinde başlayamaz: ${type === 'app' ? 'program bölümleri 0x10000 adımlarında' : 'bölümler 0x1000 adımlarında'} başlar.`, `"${name}" cannot begin at ${hex(at)}: ${type === 'app' ? 'partitions for programs begin in steps of 0x10000' : 'partitions begin in steps of 0x1000'}.`);
    if (size % 0x1000) wrong(`"${name}" bölümünün boyutu 4 KB'ın (0x1000) katı olmalı.`, `The size of "${name}" has to be a multiple of 4 KB (0x1000).`);
    if (at < FIRST) wrong(`İlk 36 KB açılış programına ve bu tabloya aittir. "${name}" en erken ${hex(FIRST)} adresinde başlayabilir.`, `The first 36 KB belong to the boot program and to this table. "${name}" cannot begin before ${hex(FIRST)}.`);
    const over = table.find((p) => at < p.at + p.size && p.at < at + size);
    if (over) wrong(`"${name}" ile "${over.name}" aynı yeri kullanıyor. Başlangıçları boş bırakırsan bölümler arka arkaya dizilir.`, `"${name}" and "${over.name}" use the same place. Leave the offsets empty and the partitions follow each other.`);
    if (at + size > flash) wrong(`Tablo kartın belleğine sığmıyor: "${name}" ${hex(at + size)} adresinde bitiyor, kart ise ${flash / K / K} MB ile ayarlı, yani ${hex(flash)}. Gerçek kart açılışta durur. Kartta daha fazlası varsa ayarlarından "Flash bellek" değerini büyüt.`, `The table does not fit: "${name}" ends at ${hex(at + size)}, but the board is set to ${flash / K / K} MB of flash, which is ${hex(flash)}. A real board stops when it starts. If it has more, raise "Flash memory" in its options.`);
    if (type === 'data' && known === 'ota' && size !== 0x2000) wrong(`"${name}" bölümü (data, ota) tam 0x2000 bayt olmalı.`, `The partition "${name}" (data, ota) has to be exactly 0x2000 bytes.`);
    if (table.length >= MOST) wrong(`Bir tabloda en çok ${MOST} bölüm olur.`, `A table has at most ${MOST} partitions.`);
    table.push({ name, type, sub: known, at, size, ...(type === 'other' && { number: numberIn(typed)! }) });
    end = at + size;
  }
  words = '';
  line = 1;
  const program = table.find((p) => p.type === 'app' && p.at === PROGRAM);
  if (!program) wrong('Arduino programı her zaman 0x10000 adresine yükler, ama tabloda orada başlayan bir app bölümü yok. Şu satırı ekle: app0, app, ota_0, 0x10000, 0x140000,', 'The Arduino program always uploads to 0x10000, but no app partition of this table begins there. Add this line: app0, app, ota_0, 0x10000, 0x140000,');
  if (table.some((p) => p.type === 'app' && p.sub.startsWith('ota_')) && !table.some((p) => p.type === 'data' && p.sub === 'ota')) wrong('ota_0 gibi bölümler için bir de şu satır gerekir: otadata, data, ota, 0xe000, 0x2000,', 'Partitions such as ota_0 also need this line: otadata, data, ota, 0xe000, 0x2000,');
  return table;
}
