import { FILE_ROOM, kindOf, wrongName, type ProgramFile } from '@coff/project';
import { withMore, withText, type OpenFile } from '../program.ts';
import { app, edit, say } from '../store.ts';
import { FILES } from '../texts-files.ts';
import { T } from '../texts.ts';

/** Puts files from the computer next to a program and gives the one to open. While nothing was written yet, one of them becomes the program itself. */
export function bringFiles(uid: string, all: readonly ProgramFile[], untouched: boolean, python: boolean): OpenFile {
  const now = app().history.now;
  // Nobody would ever see a file of the other language again.
  const files = all.filter((f) => !(python ? ['sketch', 'source', 'header'] : ['python']).includes(kindOf(f.name)));
  const top = files.filter((f) => !f.name.includes('/') && kindOf(f.name) === (python ? 'python' : 'sketch') && f.name !== 'boot.py');
  const main = untouched ? (python ? (top.find((f) => f.name === 'main.py') ?? (files.length === 1 ? top[0] : undefined)) : (top.find((f) => /\bvoid\s+setup\s*\(/.test(f.text)) ?? top[0])) : undefined;
  const rest = files.filter((f) => f !== main && !(python && f.name === 'main.py'));
  const board = now.items.find((i) => i.uid === uid);
  if ((board?.files?.length ?? 0) + rest.length > FILE_ROOM.files) return void say(FILES.tooMany);
  if (main || rest.length) edit(withMore(main ? withText(now, uid, undefined, main.text) : now, uid, rest));
  const left = all.filter((f) => !files.includes(f));
  const why = left[0] && wrongName(left[0].name, python ? 'python' : 'arduino', []);
  const other = python && files.find((f) => f !== main && f.name === 'main.py');
  const before = (board?.files ?? []).filter((f) => rest.some((n) => n.name === f.name && n.text !== f.text));
  const { id } = app();
  if (why) {
    const names = `${left.slice(0, 5).map((f) => f.name).join(', ')}: `;
    say({ tr: names + why.tr, en: names + why.en });
  } else if (other) {
    say(FILES.mainThere, { label: FILES.mainTake, run: () => (say(null), app().id === id && edit(withText(app().history.now, uid, undefined, other.text))) });
  } else if (before.length) {
    const names = before.slice(0, 5).map((f) => f.name).join(', ');
    say({ tr: FILES.replaced.tr + names, en: FILES.replaced.en + names }, { label: T.undo, run: () => (say(null), app().id === id && edit(withMore(app().history.now, uid, before))) });
  }
  return main ? undefined : rest[0]?.name;
}
