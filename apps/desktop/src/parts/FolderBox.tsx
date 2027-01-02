import { BrokenChip, toFolder, zip, type Items, type Project } from '@coff/project';
import { useRef } from 'react';
import { readLoose } from '../arrive.ts';
import { useFollowing, useLock } from '../assistant/use.ts';
import { fileName } from '../files.ts';
import { folderName, looseIn } from '../folder.ts';
import { canWork, openFolder, workInFolder } from '../host/near-desk.ts';
import { host } from '../host/host.ts';
import { handOver } from '../save.ts';
import { ask, installed } from '../shell.ts';
import { app, openArrival, say, useText } from '../store.ts';
import { markSaved } from '../tabs.ts';
import { FILES } from '../texts-files.ts';
import { SHARE } from '../texts-share.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';

/** A file that goes on by itself is for nobody where the assistant is locked, and inside of an editor there is one already. */
const useWork = (): boolean => useLock() === null && !host && canWork();

const filesIn = (project: Project, items: Items) => [...toFolder(project, (id) => items.get(id))];
const folderCalled = (title: string) => fileName(title).replace(/^\.+/, '') || 'coff';

/** Hands over the folder of the open project as a .zip file. */
export function packFolder(project: Project, items: Items, title: string): void {
  const name = folderCalled(title);
  markSaved(app().id, project);
  handOver(new Blob([zip(new Map(filesIn(project, items).map(([f, t]) => [`${name}/${f}`, t])), new Date())], { type: 'application/zip' }), `${name}.zip`);
}

/** The project as a folder of plain files: for git, and for other programs. `onTied`: the desk lives in a folder from now on. */
export function FolderBox({ project, items, title, onTied }: { project: Project; items: Items; title: string; onTied: () => void }) {
  const text = useText();
  const [work, tied] = [useWork(), useFollowing()];
  const name = folderCalled(title);
  const save = () =>
    void ask<boolean>('save_folder', { name, project: project.name, files: filesIn(project, items) })
      .then((done) => done && (markSaved(app().id, project), say(FILES.folderSaved)))
      .catch((e: unknown) => say(e === 'busy' ? FILES.folderBusy : T.notWritten));
  return (
    <section>
      <div className="sheet-title">
        <h3>{text(FILES.folder)}</h3>
        <div className="folder-ways">
          {work && !tied && <Button icon="open" label={text(FILES.workIn)} onClick={() => void workInFolder(name).then((tied) => tied && onTied())} />}
          {installed() && <Button icon="save" label={text(FILES.saveFolder)} onClick={save} />}
          <Button icon="save" label={text(FILES.saveZip)} onClick={() => packFolder(project, items, title)} />
        </div>
      </div>
      <p className="quiet">{text(FILES.folderText)}</p>
      {work && !tied && <p className="quiet">{text(FILES.workInText)}</p>}
    </section>
  );
}

/** Opens such a folder, or one with a diagram.json. */
export function OpenFolder() {
  const text = useText();
  const work = useWork();
  const input = useRef<HTMLInputElement>(null);
  const take = async (files: FileList) => {
    try {
      await openArrival(readLoose(await looseIn(files), folderName(files)));
    } catch (e) {
      const why = (e as Error).message;
      say(e instanceof BrokenChip ? e.words() : why === 'structure' ? FILES.noFolder : why === 'too big' ? SHARE.tooBig : T.badFile);
    }
  };
  return (
    <>
      <Button look="soft" icon="open" label={text(FILES.openFolder)} onClick={() => input.current?.click()} />
      {work && <Button look="soft" icon="code" label={text(FILES.workIn)} title={text(FILES.workInText)} onClick={() => void openFolder()} />}
      <input ref={input} type="file" webkitdirectory="" hidden onChange={(e) => e.target.files?.length && void take(e.target.files).then(() => (e.target.value = ''))} />
    </>
  );
}
