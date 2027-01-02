import { drawSheet, sheetCanvas, sheetPage, sheetSvg, WIRE_TONES, type Ground } from '@coff/canvas';
import { partsList, seatList, tellCircuit, toCsv, wireList, type Items, type Project } from '@coff/project';
import { useEffect, useMemo, useRef, useState } from 'react';
import { measuredOf } from '../assistant/measured.ts';
import { fileName } from '../files.ts';
import { handOver } from '../save.ts';
import { app, useApp, useText } from '../store.ts';
import { T, WIRE_COLOR } from '../texts.ts';
import { Button, CopyButton } from './Button.tsx';
import { FolderBox } from './FolderBox.tsx';
import { TakeOut, usePageFilm } from './TakeOut.tsx';

const GROUNDS = [
  ['dark', T.groundDark],
  ['white', T.groundWhite],
  ['none', T.groundNone],
] as const;

/** The circuit as a picture, as lists and on paper. */
export function SheetDialog({ project, items, onClose }: { project: Project; items: Items; onClose: () => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const box = useRef<HTMLDialogElement>(null);
  const [ground, setGround] = useState<Ground>(() => (app().look === 'dark' ? 'dark' : 'white'));
  const [shown, setShown] = useState('');
  const [paper, setPaper] = useState('');
  const title = project.name || text(T.untitled);
  const name = fileName(title);

  useEffect(() => box.current?.showModal(), []);
  const sheet = useMemo(() => drawSheet(project, items, { lang, ground }), [project, items, lang, ground]);
  useEffect(() => setShown(sheetCanvas(sheet, 1800).toDataURL()), [sheet]);

  const parts = useMemo(() => partsList(project, items, lang), [project, items, lang]);
  const wires = useMemo(() => wireList(project, items, lang), [project, items, lang]);

  const seats = useMemo(() => seatList(project, items, lang), [project, items, lang]);

  // Paper is white, whatever is chosen for the picture.
  useEffect(() => {
    if (!paper) return;
    const done = () => setPaper('');
    window.addEventListener('afterprint', done, { once: true });
    void document
      .querySelector<HTMLImageElement>('.sheet-picture')
      ?.decode()
      .then(() => window.print())
      .catch(done);
    return () => window.removeEventListener('afterprint', done);
  }, [paper]);

  const png = () => sheetCanvas(sheet).toBlob((blob) => blob && handOver(blob, `${name}.png`), 'image/png');
  const svg = () => handOver(new Blob([sheetSvg(sheet)], { type: 'image/svg+xml' }), `${name}.svg`);
  const { choice, film } = usePageFilm();
  const page = async () => handOver(new Blob([sheetPage(project, items, { lang, look: ground === 'dark' ? 'dark' : 'light', title, brand: 'Coff.dev', film: await film() })], { type: 'text/html' }), `${name}.html`);
  const csv = (what: string, rows: (string | number)[][]) => handOver(new Blob([toCsv(rows, lang)], { type: 'text/csv' }), `${name} - ${what}.csv`);
  const partsFile = () =>
    csv(text(T.partsListWord), [
      [T.count, T.name, T.value, T.brand, T.model, T.document].map(text),
      ...parts.map((p) => [p.count, p.name, p.value, p.brand, p.model, p.link]),
    ]);
  const seatsFile = () =>
    csv(text(T.seatListWord), [
      [T.part, T.holes, T.breadboard].map(text),
      ...seats.map((s) => [s.name, s.holes, s.board]),
    ]);
  const wiresFile = () =>
    csv(text(T.wireListWord), [
      [T.from, T.to, T.color].map(text),
      ...wires.map((w) => [w.from, w.to, text(WIRE_COLOR[w.color])]),
    ]);

  return (
    <dialog ref={box} className="sheet" aria-label={text(T.takeOut)} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()}>
      <div className="sheet-body">
        <header>
          <h2>{title}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        <figure className={`sheet-frame ${ground}`}>{(paper || shown) && <img className="sheet-picture" src={paper || shown} alt={text(T.drawing)} />}</figure>
        <div className="sheet-actions">
          <div className="switch" role="group" aria-label={text(T.groundWord)}>
            {GROUNDS.map(([id, label]) => (
              <button key={id} type="button" aria-pressed={ground === id} onClick={() => setGround(id)}>
                {text(label)}
              </button>
            ))}
          </div>
          <Button look="main" icon="save" label={text(T.savePng)} onClick={png} />
          <Button icon="save" label={text(T.saveSvg)} onClick={svg} />
          <Button icon="save" label={text(T.savePage)} onClick={() => void page()} />
          <Button icon="print" label={text(T.print)} onClick={() => setPaper(sheetCanvas(drawSheet(project, items, { lang, ground: 'white' }), 4000).toDataURL())} />
        </div>
        <p className="quiet sheet-note">{text(T.savePageText)}</p>
        {choice}
        <section>
          <div className="sheet-title">
            <h3>{text(T.partsListWord)}</h3>
            <Button icon="save" label={text(T.saveCsv)} onClick={partsFile} />
          </div>
          <table>
            <thead>
              <tr>{[T.count, T.name, T.value, T.brand].map((h) => <th key={h.en}>{text(h)}</th>)}</tr>
            </thead>
            <tbody>
              {parts.map((p, i) => (
                <tr key={i}>
                  <td>{p.count}</td>
                  <td>{p.name}</td>
                  <td>{p.value}</td>
                  <td>{p.brand}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        {seats.length > 0 && (
          <section>
            <div className="sheet-title">
              <h3>{text(T.seatListWord)}</h3>
              <Button icon="save" label={text(T.saveCsv)} onClick={seatsFile} />
            </div>
            <table>
              <thead>
                <tr>{[T.part, T.holes].map((h) => <th key={h.en}>{text(h)}</th>)}</tr>
              </thead>
              <tbody>
                {seats.map((s) => (
                  <tr key={s.name}>
                    <td>{s.name}</td>
                    <td>{s.holes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        {wires.length > 0 && (
          <section>
            <div className="sheet-title">
              <h3>{text(T.wireListWord)}</h3>
              <Button icon="save" label={text(T.saveCsv)} onClick={wiresFile} />
            </div>
            <table>
              <thead>
                <tr>{[T.from, T.to, T.color].map((h) => <th key={h.en}>{text(h)}</th>)}</tr>
              </thead>
              <tbody>
                {wires.map((w, i) => (
                  <tr key={i}>
                    <td>{w.from}</td>
                    <td>{w.to}</td>
                    <td>
                      <i className="wire-dot" style={{ background: WIRE_TONES[w.color] }} />
                      {text(WIRE_COLOR[w.color])}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
        <FolderBox project={project} items={items} title={title} onTied={() => box.current?.close()} />
        <TakeOut project={project} items={items} title={title} />
        <section className="sheet-ask">
          <div className="sheet-title">
            <h3>{text(T.askWithCircuit)}</h3>
            <CopyButton label={text(T.copyCircuit)} words={() => tellCircuit(project, items, lang, measuredOf(project, items, lang))} />
          </div>
          <p className="quiet">{text(T.askWithCircuitText)}</p>
        </section>
      </div>
    </dialog>
  );
}
