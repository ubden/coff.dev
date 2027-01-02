import { useEffect, useRef } from 'react';
import { follow } from '../assistant/follow-desk.ts';
import { settings, WAYS, waySettings } from '../assistant/settings.ts';
import { useKeys, useLock, useSettings } from '../assistant/use.ts';
import { KeyWay } from '../parts/AssistantKey.tsx';
import { LocalWay } from '../parts/AssistantLocal.tsx';
import { Closed, LockBox } from '../parts/AssistantLock.tsx';
import { Behaviour, Writing } from '../parts/AssistantModels.tsx';
import { ProgramWay } from '../parts/AssistantProgram.tsx';
import { Icon, type IconName } from '../parts/Icon.tsx';
import { useText } from '../store.ts';
import '../style-assistant.css';
import { A, WAY } from '../texts-assistant.ts';

const ICON = { key: 'key', local: 'chip', program: 'code' } as const satisfies Record<(typeof WAYS)[number], IconName>;

/** Everything around the assistant that needs no model: the switch, the three ways, and the lock. */
export function AssistantScreen() {
  const text = useText();
  const { on } = useSettings();
  const locked = useLock();
  const head = useRef<HTMLHeadingElement>(null);
  const before = useRef(locked);
  useEffect(() => {
    // Whoever locks it does not want a file that goes on by itself either.
    if (locked) follow.stop();
    // The button of the lock went with the rest of the page.
    if (before.current !== locked && before.current !== 'asking') head.current?.focus();
    before.current = locked;
  }, [locked]);

  if (locked)
    return (
      <div className="page assistant">
        <header className="page-head">
          <h1 ref={head} tabIndex={-1}>{text(A.title)}</h1>
        </header>
        <Closed />
      </div>
    );
  return (
    <div className="page assistant">
      <header className="page-head">
        <h1 ref={head} tabIndex={-1}>{text(A.title)}</h1>
      </header>
      <p className="lead">{text(A.lead)}</p>
      <button type="button" role="switch" aria-checked={on} className="assistant-switch" onClick={() => settings.change({ on: !on })}>
        <i />
        <span>
          <strong>{text(A.use)}</strong>
          <small>{text(on ? A.isOn : A.isOff)}</small>
        </span>
      </button>
      {on ? (
        <Ways />
      ) : (
        <section className="assistant-later">
          <h2>{text(A.waysLater)}</h2>
          <ul>
            {WAYS.map((w) => (
              <li key={w}>
                <Icon name={ICON[w]} />
                <span>
                  <strong>{text(WAY[w].name)}</strong> {text(WAY[w].text)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <LockBox />
    </div>
  );
}

function Ways() {
  const text = useText();
  const now = useSettings();
  const marks = useKeys();
  const { way, model, service } = now;
  const [paid, home] = [service === 'openai' ? 'openai' : 'claude', service === 'other' ? 'other' : 'local'] as const;
  const state = { key: marks[paid] && model[paid], local: model[home], program: '' };
  return (
    <>
      <h2>{text(A.ways)}</h2>
      <div className="assistant-ways" role="group" aria-label={text(A.ways)}>
        {WAYS.map((w) => (
          <button key={w} type="button" aria-pressed={way === w} onClick={() => settings.change(waySettings(w, now))}>
            <Icon name={ICON[w]} size={22} />
            <strong>{text(WAY[w].name)}</strong>
            <span>{text(WAY[w].text)}</span>
            {state[w] && <em>{state[w]}</em>}
          </button>
        ))}
      </div>
      <div className="assistant-way">
        {way === 'key' ? <KeyWay /> : way === 'local' ? <LocalWay /> : <ProgramWay />}
        {way !== 'program' && (
          <>
            <Behaviour />
            <Writing />
          </>
        )}
      </div>
    </>
  );
}
