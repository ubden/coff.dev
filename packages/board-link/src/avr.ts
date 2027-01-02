import { checkSignature, type AvrBoard } from './avr-chips.ts';
import { Avr109, Stk500v1, Stk500v2, type AvrLoader } from './avr-loaders.ts';
import { address, differsAt, padded } from './bytes.ts';
import { Line, type Cable, type LineOptions, type Progress } from './line.ts';
import { BoardTrouble, t } from './trouble.ts';

export interface Work {
  progress?: Progress | undefined;
}

const makeLoader = (line: Line, { way }: AvrBoard): AvrLoader => (way === 'avr109' ? new Avr109(line) : way === 'stk500v2' ? new Stk500v2(line) : new Stk500v1(line));

/** Something talks on the line, but not the loader. */
const asleep = (board: AvrBoard): BoardTrouble =>
  new BoardTrouble(
    'asleep',
    t('Kart bir şeyler gönderiyor ama yükleyicisi yanıt vermiyor.', 'The board sends something, but its loader does not answer.'),
    board.way === 'avr109'
      ? t('Kartın reset düğmesine kısa aralıkla iki kez bas ve hemen yeniden dene. Yükleyici yaklaşık 8 saniye bekler.', 'Press the reset button of the board twice, quickly, and try again at once. The loader waits for about 8 seconds.')
      : t(`Takılı kartın gerçekten ${board.name} olduğuna bak. 0 ve 1 numaralı pinlerde bir şey varsa çıkar. Çipte yükleyici yoksa bu yoldan program yazılamaz.`, `Look whether the board is really a ${board.name}. If something is connected to the pins 0 and 1, take it off. A chip without a loader cannot be written this way.`),
  );

/** The line to the loader of a board, awake, with the chip that it says it is. */
export interface OpenAvr {
  line: Line;
  loader: AvrLoader;
  board: AvrBoard;
  chip: string;
}

/** Opens the line and wakes the loader. Tries each speed that this board may have. Throws when another chip sits on it. */
export async function openAvr(cable: Cable, board: AvrBoard, options: LineOptions = {}): Promise<OpenAvr> {
  const line = new Line(cable, options);
  await line.open(board.speeds[0]!);
  try {
    let trouble: unknown;
    for (const speed of board.speeds) {
      if (speed !== line.speed) await line.setSpeed(speed);
      const loader = makeLoader(line, board);
      try {
        await loader.enter();
      } catch (e) {
        if (!(e instanceof BoardTrouble) || e.kind !== 'silent') throw e;
        trouble = line.came ? asleep(board) : e;
        continue;
      }
      return { line, loader, board, chip: checkSignature(await loader.signature(), board) };
    }
    throw trouble;
  } catch (e) {
    await line.close();
    throw e;
  }
}

/** Writes a program and reads it back. The old one is gone from the first page on. */
export async function writeAvr({ loader, board, line }: OpenAvr, image: Uint8Array, { progress }: Work = {}): Promise<void> {
  const all = padded(image, board.page);
  let wrote = false;
  try {
    for (let at = 0; at < all.length; at += board.page) {
      line.guard();
      progress?.({ doing: 'write', done: at, all: all.length });
      wrote = true;
      await loader.write(at, all.subarray(at, at + board.page));
    }
    for (let at = 0; at < all.length; at += board.page) {
      line.guard();
      progress?.({ doing: 'check', done: at, all: all.length });
      const wanted = all.subarray(at, at + board.page);
      const k = differsAt(await loader.read(at, board.page), wanted);
      if (k >= 0)
        throw new BoardTrouble(
          'differs',
          t(`Karta yazılan program dosyadakiyle aynı değil. İlk fark ${address(at + k)} adresinde.`, `The program on the board is not the one in the file. The first difference is at ${address(at + k)}.`),
          t('Yeniden dene. Hep aynı yerde olursa çipin belleği eskimiş ya da bozulmuş olabilir.', 'Try again. If it is always the same place, the memory of the chip may be worn out or damaged.'),
        );
    }
    progress?.({ doing: 'check', done: all.length, all: all.length });
  } catch (e) {
    if (wrote && e instanceof BoardTrouble) e.half = true;
    throw e;
  }
}

/** Reads the program of a board, without the empty flash behind it. */
export async function readAvr({ loader, board, line }: OpenAvr, { progress }: Work = {}): Promise<Uint8Array> {
  const out = new Uint8Array(board.room);
  for (let at = 0; at < out.length; at += board.page) {
    line.guard();
    progress?.({ doing: 'read', done: at, all: out.length });
    out.set(await loader.read(at, board.page), at);
  }
  progress?.({ doing: 'read', done: out.length, all: out.length });
  let end = out.length;
  while (end && out[end - 1] === 0xff) end--;
  return out.subarray(0, end);
}

/** Starts the program of the board and lets go of the line. */
export async function leaveAvr({ loader, line }: OpenAvr): Promise<void> {
  line.tidy();
  // A board that started already does not answer any more. That is fine.
  await loader.leave().catch(() => undefined);
  await line.close();
}

/** Opening a port with 1200 and letting it go tells some boards to become their own loader. They leave the computer and come back as something else. */
export async function touch(cable: Cable, options: LineOptions = {}): Promise<void> {
  const line = new Line(cable, options);
  await line.open(1200);
  try {
    await line.signals({ dtr: false, rts: false });
    await line.rest(100);
  } catch (e) {
    // It may be gone already, which is what we want.
    if (!(e instanceof BoardTrouble) || e.kind !== 'gone') throw e;
  } finally {
    await line.close();
  }
}
