import { BrokenChip, toFolder, zip, type Items, type Project } from '@coff/project';
import { useRef } from 'react';
import { readLoose } from '../arrive.ts';
import { fileName } from '../files.ts';
import { folderName, looseIn } from '../folder.ts';
import { handOver } from '../save.ts';
import { ask, installed } from '../shell.ts';
import { app, openArrival, say, useText } from '../store.ts';
import { markSaved } from '../tabs.ts';
import { FILES } from '../texts-files.ts';
import { SHARE } from '../texts-share.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';

/** The project as a folder of plain files: for git, and for other programs. */
export function FolderBox({ project, items, title }: { project: Project; items: Items; title: string }) {
  const text = useText();
  const name = fileName(title).replace(/^\.+/, '') || 'coff';
  const files = () => [...toFolder(project, (id) => items.get(id))];
  const pack = () => (markSaved(app().id, project), handOver(new Blob([zip(new Map(files().map(([f, t]) => [`${name}/${f}`, t])), new Date())], { type: 'application/zip' }), `${name}.zip`));
  const save = () =>
    void ask<boolean>('save_folder', { name, project: project.name, files: files() })
      .then((done) => done && (markSaved(app().id, project), say(FILES.folderSaved)))
      .catch((e: unknown) => say(e === 'busy' ? FILES.folderBusy : T.notWritten));
  return (
    <section>
      <div className="sheet-title">
        <h3>{text(FILES.folder)}</h3>
        <div className="folder-ways">
          {installed() && <Button icon="save" label={text(FILES.saveFolder)} onClick={save} />}
          <Button icon="save" label={text(FILES.saveZip)} onClick={pack} />
        </div>
      </div>
      <p className="quiet">{text(FILES.folderText)}</p>
    </section>
  );
}

/** Opens such a folder, or one with a diagram.json. */
export function OpenFolder() {
  const text = useText();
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
      <input ref={input} type="file" webkitdirectory="" hidden onChange={(e) => e.target.files?.length && void take(e.target.files).then(() => (e.target.value = ''))} />
    </>
  );
}
