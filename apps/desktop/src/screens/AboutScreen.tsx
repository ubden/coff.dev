import { licences } from 'virtual:licences';
import { useSyncExternalStore } from 'react';
import { UpdateBox } from '../parts/UpdateBox.tsx';
import { useText } from '../store.ts';
import { UPDATE } from '../texts-update.ts';
import { T } from '../texts.ts';
import { updates } from '../update.ts';
import manifest from '../../package.json';

export function AboutScreen() {
  const text = useText();
  const about = useSyncExternalStore(updates.subscribe, () => updates.state.about);
  return (
    <div className="page about">
      <header className="page-head">
        <h1>Coff.dev</h1>
      </header>
      <p className="lead">{text(T.aboutText)}</p>
      <dl className="facts">
        <dt>{text(T.version)}</dt>
        <dd>
          {about?.version ?? manifest.version} {!about && <em>{text(T.devVersion)}</em>}
        </dd>
        <dt>{text(UPDATE.title)}</dt>
        <dd>
          <UpdateBox />
        </dd>
        <dt>{text(T.licence)}</dt>
        <dd>{text(T.licenceText)}</dd>
        <dt>{text(T.website)}</dt>
        <dd>
          <a href="https://coff.dev" target="_blank" rel="noreferrer">
            coff.dev
          </a>
        </dd>
        <dt>{text(T.support)}</dt>
        <dd>
          <a href="mailto:support@ubden.com">support@ubden.com</a>
        </dd>
      </dl>
      <p className="maker">Ubden®</p>
      <p>{text(T.privacy)}</p>
      <p className="quiet">{text(T.trademarks)}</p>
      <h2>{text(T.thanks)}</h2>
      <div className="licences">
        {licences.map((l) => (
          <details key={l.name}>
            <summary>
              <strong>{l.name}</strong> <span>{l.version}</span> <code>{l.licence}</code>
            </summary>
            <a href={l.url} target="_blank" rel="noreferrer">
              {l.url}
            </a>
            <pre>{l.text}</pre>
          </details>
        ))}
      </div>
    </div>
  );
}
