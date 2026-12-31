import { lazy, Suspense, useSyncExternalStore } from 'react';
import { leaves } from '../assistant/settings.ts';
import { useLock, useSettings } from '../assistant/use.ts';
import { Report } from '../parts/Report.tsx';
import { UpdateBox } from '../parts/UpdateBox.tsx';
import { routeHash, useText } from '../store.ts';
import { F } from '../texts-follow.ts';
import { UPDATE } from '../texts-update.ts';
import { T } from '../texts.ts';
import { updates } from '../update.ts';
import manifest from '../../package.json';

const Licences = lazy(() => import('../parts/Licences.tsx'));

export function AboutScreen() {
  const text = useText();
  const assistant = useSettings();
  const { on } = assistant;
  const locked = useLock();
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
        <dt>{text(F.title)}</dt>
        <dd>
          {text(locked ? F.locked : on ? F.on : F.off)}{(!locked || locked === 'password') && <> · <a href={routeHash({ screen: 'assistant' })}>{text(locked ? F.unlock : F.openPage)}</a></>}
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
      {on && !locked && leaves(assistant) && <p>{text(F.privacy)}</p>}
      <p className="quiet">{text(T.trademarks)}</p>
      <Report about={about} />
      <h2>{text(T.thanks)}</h2>
      <Suspense>
        <Licences />
      </Suspense>
    </div>
  );
}
