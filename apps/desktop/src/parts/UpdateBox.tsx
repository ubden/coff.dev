import type { Text } from '@coff/catalog';
import { useSyncExternalStore } from 'react';
import { installed } from '../shell.ts';
import { forgetRestart, keepForRestart, routeHash, useApp, useText } from '../store.ts';
import '../style-update.css';
import { UPDATE } from '../texts-update.ts';
import { newsIn, updates } from '../update.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

const fill = (text: Text, word: string): Text => ({ tr: text.tr.replace('{}', word), en: text.en.replace('{}', word) });
const useUpdates = () => useSyncExternalStore(updates.subscribe, () => updates.state);

/** Stands in the bar while a new version waits. */
export function UpdateFlag() {
  const text = useText();
  useUpdates();
  if (!updates.waiting) return null;
  return (
    <a className="update-flag" href={routeHash({ screen: 'about' })}>
      <Icon name="save" />
      {text(UPDATE.waiting)}
    </a>
  );
}

/** New versions on the page about the program. */
export function UpdateBox() {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { step, about, version, notes, share, wishes } = useUpdates();
  if (!installed()) return <p>{text(UPDATE.browser)}</p>;
  if (about?.store) return <p>{text(UPDATE.store)}</p>;

  const news = version ? newsIn(notes, lang) : [];
  const bad = step === 'no-answer' || step === 'empty' || step === 'no-file' || step === 'not-installed' || step === 'not-kept';
  const here = step === 'ready' || step === 'not-kept';
  const words = step === 'idle' ? null : UPDATE[step];
  return (
    <div className="update-box">
      {words && (
        <p role={bad ? 'alert' : 'status'} className={`note ${bad ? 'caution' : step === 'ready' || step === 'newest' ? 'good' : ''}`}>
          <Icon name={bad ? 'warn' : step === 'ready' || step === 'newest' ? 'good' : 'info'} />
          <span>{text(fill(words, version))}</span>
        </p>
      )}
      {step === 'fetching' && <progress aria-label={text(fill(UPDATE.fetching, version))} {...(share === undefined ? {} : { value: share })} />}
      <div className="actions">
        {here || step === 'not-installed' ? (
          <Button look="main" icon={here ? 'turn' : 'save'} label={text(step === 'ready' ? UPDATE.install : UPDATE.again)} onClick={() => void (here ? updates.install(keepForRestart, forgetRestart) : updates.check())} />
        ) : step === 'found' || step === 'no-file' ? (
          <Button look="main" icon="save" label={text(step === 'found' ? UPDATE.fetch : UPDATE.again)} onClick={() => void updates.fetch()} />
        ) : step === 'fetching' || step === 'installing' ? null : (
          <Button icon="turn" label={text(UPDATE.check)} disabled={step === 'checking'} onClick={() => void updates.check()} />
        )}
      </div>
      {news.length > 0 && (
        <section className="update-news">
          <h3>{text(UPDATE.news)}</h3>
          <ul>
            {news.map((line, i) => (
              <li key={i}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      <label>
        <input type="checkbox" checked={wishes.auto} onChange={(e) => updates.wish({ auto: e.target.checked })} />
        <span>
          {text(UPDATE.auto)} <small>{text(UPDATE.autoText)}</small>
        </span>
      </label>
      <label>
        <input type="checkbox" checked={wishes.preview} onChange={(e) => updates.wish({ preview: e.target.checked })} />
        <span>
          {text(UPDATE.preview)} <small>{text(UPDATE.previewText)}</small>
        </span>
      </label>
    </div>
  );
}
