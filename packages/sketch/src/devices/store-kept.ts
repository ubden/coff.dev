import type { Item } from '@coff/catalog';
import { cardBytes, fitCard, type CardFile } from '@coff/project';
import { runsSketches } from '../board.ts';
import { wipe } from '../lasting.ts';
import { fromBytes } from '../lex.ts';
import { eepromOf } from '../libraries/tools-eeprom.ts';
import type { World } from '../machine.ts';
import { diskAt, diskOf } from '../python/disk.ts';
import { piecesOf } from '../python/modules/rp2.ts';
import type { Rig } from '../rig.ts';
import type { ClockState } from './bus-clock.ts';
import { W25q } from './bus-memory.ts';
import type { Device } from './device.ts';
import { Disk, flashOf, stock, type Kept } from './store-files.ts';

// What a program saves, as files of the project, so that it is there again after the project was closed. The names say where it lay:
// `eeprom/ATmega328P`, `values.json`, `littlefs/log.csv`, `fat/LOG.CSV`, `python/log.csv`, `memory/000000`, `clock.json`.

type Board = Pick<World, 'net' | 'uid' | 'chip'>;
type Loose = { name: string; data: Uint8Array };

const PIECE = 4096;
const words = (text: string): Uint8Array => new TextEncoder().encode(text);
const place = (at: number): string => at.toString(16).padStart(6, '0');

const KEEPERS: Partial<Record<string, 'card' | 'memory' | 'clock'>> = { 'sd-card': 'card', w25q: 'memory', '24lc256': 'memory', fram: 'memory', ds1307: 'clock', ds3231: 'clock', pcf8523: 'clock', pcf8563: 'clock' };

/** What a part or a board keeps without power. Undefined: nothing, and nobody is asked about it. */
export function keepsWhat(item: Item): 'card' | 'board' | 'memory' | 'clock' | undefined {
  if (runsSketches(item)) return 'board';
  return KEEPERS[item.works?.as ?? ''];
}

/** All bytes up to the last one that is not empty. Nothing at all: nobody has written into it. */
function trimmed(bytes: ArrayLike<number>, empty = 255): Uint8Array | undefined {
  let end = bytes.length;
  while (end && bytes[end - 1] === empty) end--;
  return end ? Uint8Array.from({ length: end }, (_, i) => bytes[i]!) : undefined;
}

/** Empty places of a new chip: the last one is a good guess, a program begins at the front. */
function* pieces(cells: Uint8Array): Iterable<Loose> {
  for (let at = 0; at < cells.length; at += PIECE) {
    const bytes = cells.slice(at, at + PIECE);
    if (cells.length < PIECE || bytes.some((b) => b !== bytes[0]) || (bytes[0] !== 0 && bytes[0] !== 255)) yield { name: `memory/${place(at)}`, data: bytes };
  }
}

export interface Saved {
  kept?: CardFile[];
  /** The files on a memory card. */
  stored?: CardFile[];
  /** So many of them are too much for a project. */
  over: number;
}

const filed = (files: Loose[], key: 'kept' | 'stored'): Saved => {
  const { files: fit, over } = fitCard(files);
  return { ...(fit.length || key === 'stored' ? { [key]: fit } : {}), over };
};

const onCard = (files: Disk): Saved => filed(files.list().map(({ path }) => ({ name: fromBytes(path.slice(1)), data: files.read(path)! })), 'stored');

/** The files of the memory card in the slot of a board. */
function cardIn(rig: Rig, uid: string): Disk | undefined {
  const files: unknown = rig.wiring.slot(uid)?.files;
  return files instanceof Disk ? files : undefined;
}

/** What this part or this board has saved by now. Undefined: nothing of it lasts. */
export function savedBy(rig: Rig, uid: string): Saved | undefined {
  const device = rig.wiring.part(uid) as (Device & { files?: unknown; cells?: Uint8Array; save?: () => ClockState | undefined }) | undefined;
  if (!device) {
    const [own, files] = [savedOnBoard(rig, uid), cardIn(rig, uid)];
    if (!own || !files) return own;
    const card = onCard(files);
    return { ...own, ...card, over: own.over + card.over };
  }
  if (device.files instanceof Disk) return onCard(device.files);
  const out: Loose[] = [];
  const state = device.save?.();
  if (state) out.push({ name: 'clock.json', data: words(JSON.stringify({ ...state, at: Math.floor(rig.wiring.clock()) })) });
  if (device instanceof W25q) {
    for (const [n, bytes] of [...device.pieces].sort(([a], [b]) => a - b)) if (trimmed(bytes)) out.push({ name: `memory/${place(n * PIECE)}`, data: bytes });
  } else if (device.cells) out.push(...pieces(device.cells));
  return state || device.cells ? filed(out, 'kept') : undefined;
}

function savedOnBoard({ net, controllers }: Rig, uid: string): Saved | undefined {
  const c = controllers.find((one) => one.uid === uid);
  if (!c) return undefined;
  const out: Loose[] = [];
  const eeprom = trimmed(eepromOf(c));
  if (eeprom) out.push({ name: `eeprom/${c.chip.model}`, data: eeprom });
  const { groups, disk, format, parked } = flashOf(c);
  if (groups.size) out.push({ name: 'values.json', data: words(JSON.stringify(Object.fromEntries([...groups].map(([group, all]) => [group, Object.fromEntries(all)])))) });
  if (disk && format) for (const { path } of disk.list()) out.push({ name: `${format}/${fromBytes(path.slice(1))}`, data: disk.read(path)! });
  // Its program did not open them this time. They are still there.
  else if (parked) for (const f of parked.files) out.push({ name: `${parked.format}/${f.name}`, data: f.data });
  const own = diskAt(net, uid);
  for (const { name } of own?.list() ?? []) if (!own!.isGiven(name)) out.push({ name: `python/${name}`, data: own!.read(name)! });
  for (const [n, bytes] of piecesOf(c)) if (trimmed(bytes)) out.push({ name: `flash/${place(n * PIECE)}`, data: bytes });
  return filed(out, 'kept');
}

/** The files in a folder, with their names in it. */
const under = (kept: readonly CardFile[], folder: string): Loose[] => kept.flatMap((f) => (f.name.startsWith(`${folder}/`) ? [{ name: f.name.slice(folder.length + 1), data: cardBytes(f) }] : []));

const parsed = (kept: readonly CardFile[], name: string): unknown => {
  try {
    return JSON.parse(kept.find((f) => f.name === name)?.text ?? 'null');
  } catch {
    return null;
  }
};
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

const TYPES = ['I8', 'U8', 'I16', 'U16', 'I32', 'U32', 'I64', 'U64', 'STR', 'BLOB'];
const isKept = (v: unknown): v is Kept =>
  isObject(v) && TYPES.includes(v.type as string) && typeof v.text === 'string' && (v.type === 'STR' ? typeof v.value === 'string' : v.type === 'BLOB' ? Array.isArray(v.value) && v.value.every((n) => Number.isInteger(n)) : typeof v.value === 'number');

/** Puts on a board what the project kept for it. What it knew before is gone. */
export function stockBoard(board: Board, kept: readonly CardFile[] = []): void {
  wipe(board.net, board.uid);
  const [eeprom] = under(kept, 'eeprom').filter((f) => f.name === board.chip.model);
  if (eeprom) {
    const cells = eepromOf(board);
    eeprom.data.forEach((b, i) => i < cells.length && (cells[i] = b));
  }
  const flash = flashOf(board);
  const values = parsed(kept, 'values.json');
  if (isObject(values)) for (const [group, all] of Object.entries(values)) if (isObject(all)) flash.groups.set(group, new Map(Object.entries(all).filter((e): e is [string, Kept] => isKept(e[1]))));
  for (const format of ['littlefs', 'spiffs', 'fat'] as const) {
    const files = under(kept, format);
    if (files.length) flash.parked = { format, files };
  }
  const python = under(kept, 'python');
  const disk = python.length ? diskOf(board) : undefined;
  for (const { name, data } of python) {
    const parts = name.split('/');
    for (let i = 1; i < parts.length; i++) disk!.addFolder(parts.slice(0, i).join('/'));
    disk!.write(name, data);
  }
  for (const { name, data } of under(kept, 'flash')) piecesOf(board).set(Number.parseInt(name, 16) / PIECE, Uint8Array.from({ length: PIECE }, (_, i) => data[i] ?? 255));
}

/** Puts into a memory chip or a clock what the project kept for it. `clock`: seconds since 1970. */
export function stockPart(device: Device, kept: readonly CardFile[], clock: number): void {
  const part = device as Device & { cells?: Uint8Array; load?: (s: ClockState, away: number) => void };
  const state = parsed(kept, 'clock.json');
  if (part.load && isObject(state) && [state.seconds, state.day, state.at].every((n) => Number.isFinite(n)) && Array.isArray(state.memory) && Array.isArray(state.flags)) part.load(state as unknown as ClockState, clock - (state.at as number));
  for (const { name, data } of under(kept, 'memory')) {
    const at = Number.parseInt(name, 16);
    if (!(at >= 0)) continue;
    if (device instanceof W25q) device.putPiece(at / PIECE, data);
    else if (part.cells && at < part.cells.length) part.cells.set(data.subarray(0, part.cells.length - at), at);
  }
}

/** Throws away what a part or a board has saved, as if it were new. A board starts again. */
export function emptyIn(rig: Rig, uid: string): void {
  const device = rig.wiring.part(uid) as (Device & { files?: unknown; cells?: Uint8Array; forget?(): void }) | undefined;
  if (!device) {
    wipe(rig.net, uid);
    cardIn(rig, uid)?.clear();
    rig.controllers.find((c) => c.uid === uid)?.reset();
    return;
  }
  if (device.files instanceof Disk) device.files.clear();
  device.forget?.();
  if (device instanceof W25q) device.clear();
  else device.cells?.fill(device.site.item.works?.as === 'fram' ? 0 : 255);
  device.version++;
}

/** Puts that back after all: what it kept in its own memory, and the files of its card. */
export function fillIn(rig: Rig, uid: string, { kept = [], stored = [] }: Pick<Saved, 'kept' | 'stored'>): void {
  emptyIn(rig, uid);
  const device = rig.wiring.part(uid);
  if (!device) {
    const board = rig.controllers.find((c) => c.uid === uid);
    if (!board) return;
    stockBoard(board, kept);
    const slot = rig.wiring.slot(uid);
    if (slot) stock(slot, stored);
    board.reset();
    return;
  }
  stock(device, stored);
  stockPart(device, kept, rig.wiring.clock());
  device.version++;
}
