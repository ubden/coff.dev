import type { Target } from '@coff/canvas';
import { useEffect, useRef, useState } from 'react';
import { lookAt, SECONDS, type Looked } from '../link-ask.ts';
import { JOB, tellLoose, tellPin, tellSim, type Beside as Row } from '../link-look.ts';
import type { LinkSource } from '../link.ts';
import { useApp, useText } from '../store.ts';
import { LINK } from '../texts-link.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** What differs comes first, then what nobody can tell. */
const ORDER = (r: Row): number => (r.same === false ? 0 : r.same === undefined ? 1 : 2);

/** Watches the real board for some seconds, runs the same program in the simulation and shows pin by pin where the two differ. */
export function Beside({ source, onShow }: { source: LinkSource; onShow: (targets: Target[]) => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const [looked, setLooked] = useState<Looked>();
  const [busy, setBusy] = useState(false);
  const going = useRef<AbortController>(undefined);
  useEffect(() => {
    setLooked(undefined);
    setBusy(false);
    return () => going.current?.abort();
  }, [source]);

  const { project, uid } = source.desk;
  if (!project.items.find((p) => p.uid === uid)?.code?.trim()) return null;
  const compare = async () => {
    const mine = (going.current = new AbortController());
    setBusy(true);
    const now = await lookAt(source, { compare: true, lang, signal: mine.signal });
    if (mine.signal.aborted) return;
    setLooked(now);
    setBusy(false);
  };
  const fill = (words: { tr: string; en: string }, ...with_: number[]) => with_.reduce<string>((all, n) => all.replace('{}', String(n)), text(words));
  const rows = [...(looked?.beside ?? [])].sort((a, b) => ORDER(a) - ORDER(b));
  const other = rows.filter((r) => r.same === false).length;
  const unsure = rows.filter((r) => r.same === undefined).length;
  return (
    <div className="link-beside">
      {busy ? (
        <p role="status">{fill(LINK.comparing, SECONDS)}</p>
      ) : (
        <Button icon="swap" label={text(looked ? LINK.compareAgain : LINK.compare)} title={text(LINK.compareHint)} onClick={() => void compare()} />
      )}
      {looked && !busy && (
        <>
          {looked.loose.map((l) => (
            <p key={l.pin} className="note danger" role="alert">
              <Icon name="danger" />
              <span>{text(tellLoose(l))}</span>
            </p>
          ))}
          {!looked.rows.length ? (
            <p>{text(LINK.compareNone)}</p>
          ) : looked.trouble !== undefined ? (
            <p>
              {text(LINK.compareFailed)} {looked.trouble}
            </p>
          ) : (
            <>
              <p role="status">
                {rows.length > unsure && <strong>{other ? fill(LINK.compareDiffers, rows.length - unsure, other) : fill(LINK.compareSame, rows.length - unsure)} </strong>}
                {unsure > 0 && fill(LINK.compareOpen, unsure)}
              </p>
              <table>
                <thead>
                  <tr>
                    <th>{text(LINK.comparePin)}</th>
                    <th>{text(LINK.compareReal)}</th>
                    <th>{text(LINK.compareSim)}</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.pin} className={r.same === undefined ? 'open' : r.same ? '' : 'other'}>
                      <th>
                        <button type="button" onClick={() => onShow([{ type: 'pin', uid, pin: r.pin }])}>
                          {r.label}
                        </button>{' '}
                        <span className="quiet">{text(JOB[r.does])}</span>
                      </th>
                      <td>{tellPin(r, lang)}</td>
                      <td>{tellSim(r, lang) ?? '–'}</td>
                      <td title={text(r.same === undefined ? LINK.compareUnsure : r.same ? LINK.compareAlike : LINK.compareOther)}>
                        <Icon name={r.same === undefined ? 'unknown' : r.same ? 'good' : 'warn'} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="quiet">{text(LINK.compareInputs)}</p>
            </>
          )}
        </>
      )}
    </div>
  );
}
