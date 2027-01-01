import { FILE_ROOM, kindOf, type ProgramFile } from '@coff/project';
import { withMore, withText, type OpenFile } from '../program.ts';
import { app, edit, say } from '../store.ts';
import { FILES } from '../texts-files.ts';

/** Puts files from the computer next to a program and gives the one to open. While nothing was written yet, one of them becomes the program itself. */
export function bringFiles(uid: string, files: readonly ProgramFile[], untouched: boolean, python: boolean): OpenFile {
  const now = app().history.now;
  const top = files.filter((f) => !f.name.includes('/') && kindOf(f.name) === (python ? 'python' : 'sketch') && f.name !== 'boot.py');
  const main = untouched ? (python ? (top.find((f) => f.name === 'main.py') ?? (files.length === 1 ? top[0] : undefined)) : (top.find((f) => /\bvoid\s+setup\s*\(/.test(f.text)) ?? top[0])) : undefined;
  const rest = files.filter((f) => f !== main && !(python && f.name === 'main.py'));
  const board = now.items.find((i) => i.uid === uid);
  if ((board?.files?.length ?? 0) + rest.length > FILE_ROOM.files) return void say(FILES.tooMany);
  edit(withMore(main ? withText(now, uid, undefined, main.text) : now, uid, rest));
  return main ? undefined : rest[0]?.name;
}
