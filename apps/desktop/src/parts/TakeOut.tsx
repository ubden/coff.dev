import '../style-share.css';
import type { PageFilm } from '@coff/canvas';
import { testFolder, toWokwi, unpackFilm, zip, type Items, type Project } from '@coff/project';
import { languageOf, runsSketches } from '@coff/sketch';
import { useMemo, useState, type ReactNode } from 'react';
import { fileName } from '../files.ts';
import { handOver } from '../save.ts';
import { useApp, useText } from '../store.ts';
import { FILM } from '../texts-films.ts';
import { SHARE } from '../texts-share.ts';
import { Button } from './Button.tsx';
import { useFilmFacts, useFilmList } from './Films.tsx';

const pack = (files: ReadonlyMap<string, string | Uint8Array>, name: string) => handOver(new Blob([zip(files, new Date())], { type: 'application/zip' }), `${name}.zip`);

/** The circuit for other tools: a folder that tests itself, and a project of Wokwi. */
export function TakeOut({ project, items, title }: { project: Project; items: Items; title: string }) {
  const text = useText();
  const name = fileName(title);
  const back = useMemo(() => toWokwi(project, items, runsSketches), [project, items]);
  const tests = () => pack(testFolder(project, (id) => items.get(id), { runs: runsSketches, languageOf }, []), `${name} - test`);
  return (
    <>
      <section>
        <div className="sheet-title">
          <h3>{text(SHARE.saveTests)}</h3>
          <Button icon="save" label={text(SHARE.saveZip)} onClick={tests} />
        </div>
        <p className="quiet">{text(SHARE.folderText)}</p>
      </section>
      <section>
        <div className="sheet-title">
          <h3>{text(SHARE.toWokwi)}</h3>
          <Button icon="save" label={text(SHARE.saveZip)} onClick={() => pack(back.files, `${name} - wokwi`)} />
        </div>
        <p className="quiet">
          {text(SHARE.toWokwiText)} {!back.notes.length && text(SHARE.allGoes)}
        </p>
        {back.notes.length > 0 && (
          <details>
            <summary>
              {text(SHARE.staysBehind)} ({back.notes.length})
            </summary>
            <ul className="share-notes">
              {back.notes.map((n, i) => (
                <li key={i}>{text(n)}</li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </>
  );
}

/** Which recording goes into the saved page. The newest one, unless somebody chooses. `film` reads it. */
export function usePageFilm(): { choice: ReactNode; film: () => Promise<PageFilm | undefined> } {
  const text = useText();
  const facts = useFilmFacts();
  const list = useFilmList(useApp((s) => s.id));
  const [chosen, setChosen] = useState<string | null>(null);
  const kept = list.find((f) => f.key === (chosen ?? list[0]?.key));
  return {
    choice: list.length ? (
      <label className="films-page">
        <span>{text(FILM.inPage)}</span>
        <select value={kept?.key ?? ''} onChange={(e) => setChosen(e.target.value)}>
          <option value="">{text(FILM.none)}</option>
          {list.map((f) => (
            <option key={f.key} value={f.key}>{`${f.name} · ${facts(f)}`}</option>
          ))}
        </select>
      </label>
    ) : (
      <p className="quiet sheet-note">{text(FILM.noneYet)}</p>
    ),
    film: async () => {
      const film = kept && (await unpackFilm(kept.packed));
      return film && { film, packed: kept.packed };
    },
  };
}
