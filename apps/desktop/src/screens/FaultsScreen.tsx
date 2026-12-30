import { findFaults } from '@coff/catalog';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useFaults } from '../content.ts';
import { Icon } from '../parts/Icon.tsx';
import { routeHash, useText } from '../store.ts';
import { STAGE, T } from '../texts.ts';

type Stage = keyof typeof STAGE;

export function FaultsScreen({ query: start }: { query: string }) {
  const text = useText();
  const faults = useFaults();
  const [query, setQuery] = useState(start);
  const [stage, setStage] = useState<Stage | null>(null);
  const later = useDeferredValue(query);
  const found = useMemo(() => findFaults(faults, later).filter((f) => !stage || f.stage === stage), [faults, later, stage]);
  // Keeps the search in the address, so that "back" returns to it.
  useEffect(() => history.replaceState(null, '', routeHash({ screen: 'faults', query: [...later].slice(0, 200).join('') })), [later]);

  return (
    <div className="page">
      <header className="page-head">
        <h1>{text(T.faults)}</h1>
      </header>
      <label className="paste">
        <Icon name="search" />
        <textarea rows={Math.min(6, Math.max(1, query.split('\n').length))} value={query} autoFocus spellCheck={false} placeholder={text(T.faultSearch)} aria-label={text(T.faultSearch)} onChange={(e) => setQuery(e.target.value)} />
      </label>
      <p className="quiet">{text(T.faultExample)}</p>
      <div className="chips">
        {([null, ...Object.keys(STAGE)] as (Stage | null)[]).map((s) => (
          <button key={s ?? 'all'} type="button" className="chip" aria-pressed={stage === s} onClick={() => setStage(s)}>
            {text(s ? STAGE[s] : T.all)}
          </button>
        ))}
      </div>
      <div className="faults">
        {found.map((f, i) => (
          <details key={f.id} open={later.trim() !== '' && i === 0}>
            <summary>
              <strong>{text(f.title)}</strong>
              <span>{text(STAGE[f.stage])}</span>
              {f.codes[0] && <code>{f.codes[0]}</code>}
            </summary>
            <h3>{text(T.whatHappened)}</h3>
            <p>{text(f.meaning)}</p>
            <h3>{text(T.whatToDo)}</h3>
            <ol>
              {f.fix.map((s) => (
                <li key={s.en}>{text(s)}</li>
              ))}
            </ol>
            <p className="quiet">
              {`${text(T.source)}: `}
              {f.sources.map((s, n) => (
                <span key={s.id}>
                  {n > 0 && ', '}
                  <a href={s.url} target="_blank" rel="noreferrer">
                    {s.title}
                  </a>
                </span>
              ))}
            </p>
          </details>
        ))}
        {faults.length > 0 && !found.length && <p className="quiet">{text(T.faultNone)}</p>}
      </div>
    </div>
  );
}
