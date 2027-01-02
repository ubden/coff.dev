import { FILE_ROOM, kindOf, withLanguage, wrongName, type ProgramFile } from '@coff/project';
import { ownAssembly, type Language } from '@coff/sketch';
import { withMore, withText, type OpenFile } from '../program.ts';
import { app, edit, say } from '../store.ts';
import { FILES } from '../texts-files.ts';
import { T } from '../texts.ts';

/** Puts files from the computer next to a program and gives the one to open. While nothing was written yet, one of them becomes the program itself. */
export function bringFiles(uid: string, all: readonly ProgramFile[], untouched: boolean, language: Language, chip = false): OpenFile {
  const now = app().history.now;
  const python = language === 'python';
  // Nobody would ever see a file of the other language again.
  const files = all.filter((f) => !(python ? ['sketch', 'source', 'header', 'assembly'] : ['python']).includes(kindOf(f.name)));
  const inAssembly = files.filter((f) => !f.name.includes('/') && /\.(s|asm)$/i.test(f.name));
  // Nothing but assembly on a board whose chip is built here: that is what its program is written in.
  if (untouched && chip && inAssembly.length && (language === 'assembly' || !files.some((f) => kindOf(f.name) === 'sketch'))) {
    const first = inAssembly.find((f) => /^\s*(main|reset)\s*:/im.test(f.text)) ?? inAssembly[0]!;
    edit(withMore({ ...now, items: now.items.map((i) => (i.uid === uid ? withLanguage({ ...i, code: ownAssembly(first.name, first.text) }, 'assembly') : i)) }, uid, files.filter((f) => f !== first)));
    return undefined;
  }
  const top = files.filter((f) => !f.name.includes('/') && kindOf(f.name) === (python ? 'python' : 'sketch') && f.name !== 'boot.py');
  const main = untouched ? (python ? (top.find((f) => f.name === 'main.py') ?? (files.length === 1 ? top[0] : undefined)) : (top.find((f) => /\bvoid\s+setup\s*\(/.test(f.text)) ?? top[0])) : undefined;
  const rest = files.filter((f) => f !== main && !(python && f.name === 'main.py'));
  const board = now.items.find((i) => i.uid === uid);
  if ((board?.files?.length ?? 0) + rest.length > FILE_ROOM.files) return void say(FILES.tooMany);
  if (main || rest.length) edit(withMore(main ? withText(now, uid, undefined, main.text) : now, uid, rest));
  const left = all.filter((f) => !files.includes(f));
  const why = left[0] && wrongName(left[0].name, language, []);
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
