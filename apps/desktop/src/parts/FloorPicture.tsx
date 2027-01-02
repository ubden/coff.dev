import type { Point } from '@coff/catalog';
import type { Stripe } from '@coff/project';
import { useEffect, useMemo, useRef, useState } from 'react';
import { readDots, trackFrom, type Dots } from '../floor/track.ts';
import { useText } from '../store.ts';
import { F } from '../texts-floor.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Range } from './FloorPanel.tsx';

/** Turns the dark lines of a picture into lines on the floor. */
export function FloorPicture({ size: [w, h], onPut, onClose }: { size: Point; onPut: (lines: Stripe[], instead: boolean) => void; onClose: () => void }) {
  const text = useText();
  const box = useRef<HTMLDialogElement>(null);
  const file = useRef<HTMLInputElement>(null);
  const [dots, setDots] = useState<Dots>();
  const [state, setState] = useState<'reading' | 'bad'>();
  const [dark, setDark] = useState(25);
  const [wide, setWide] = useState(20);
  const [own, setOwn] = useState(false);
  const [instead, setInstead] = useState(true);
  useEffect(() => box.current?.showModal(), []);
  const lines = useMemo(() => (dots ? trackFrom(dots, dark / 100, [w, h], own ? undefined : wide) : []), [dots, dark, wide, own, w, h]);
  const take = async (from: File | undefined) => {
    if (!from) return;
    setState('reading');
    try {
      setDots(await readDots(from));
      setState(undefined);
    } catch {
      setState('bad');
    }
  };
  return (
    <dialog ref={box} className="sheet floor-picture" aria-label={text(F.pictureTitle)} onClose={onClose} onClick={(e) => e.target === box.current && box.current.close()} onKeyDown={(e) => e.stopPropagation()}>
      <div className="sheet-body">
        <header>
          <h2>{text(F.pictureTitle)}</h2>
          <Button look="plain" icon="close" label={text(T.close)} onClick={() => box.current?.close()} />
        </header>
        <p className="quiet">{text(F.pictureHint)}</p>
        {dots && (
          <svg className="floor-found" viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
            <rect className="paper" width={w} height={h} />
            <g transform={`translate(0 ${h}) scale(1 -1)`}>
              {lines.map(({ points, closed, width }, i) => (
                <path key={i} className="line" d={`M${points.map((p) => p.join(' ')).join('L')}${closed ? 'Z' : ''}`} strokeWidth={width} />
              ))}
            </g>
          </svg>
        )}
        <p role="status" className={state === 'bad' ? 'floor-bad' : 'quiet'}>{text(state === 'reading' ? F.reading : state === 'bad' ? F.badPicture : dots ? (lines.length ? F.found : F.none) : { tr: '', en: '' }).replace('{}', String(lines.length))}</p>
        {dots && (
          <div className="floor-settings">
            <Range label={text(F.dark)} unit="%" min={5} max={70} step={1} value={dark} onChange={setDark} />
            {!own && <Range label={text(F.lineWide)} unit="mm" min={10} max={60} step={2} value={wide} onChange={setWide} />}
            <label className="tick">
              <input type="checkbox" checked={own} onChange={(e) => setOwn(e.target.checked)} />
              {text(F.asDrawn)}
            </label>
            <label className="tick">
              <input type="checkbox" checked={instead} onChange={(e) => setInstead(e.target.checked)} />
              {text(F.instead)}
            </label>
          </div>
        )}
        <div className="sheet-actions">
          <Button icon="picture" look={dots ? 'soft' : 'main'} label={text(dots ? F.other : F.choose)} onClick={() => file.current?.click()} />
          {dots && <Button look="main" label={text(F.put)} disabled={!lines.length} onClick={() => (onPut(lines, instead), box.current?.close())} />}
          <Button label={text(F.cancel)} onClick={() => box.current?.close()} />
        </div>
        <input
          ref={file}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/bmp,image/gif"
          aria-label={text(F.choose)}
          hidden
          onChange={(e) => {
            const [f] = e.target.files ?? [];
            e.target.value = '';
            void take(f);
          }}
        />
      </div>
    </dialog>
  );
}
