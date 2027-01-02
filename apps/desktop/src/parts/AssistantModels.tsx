import type { Model, TroubleKind, Trouble as WentWrong } from '@coff/assistant';
import type { Text } from '@coff/catalog';
import { useEffect, useRef, useState } from 'react';
import { chat, useMissing } from '../assistant/chat-desk.ts';
import { EFFORTS, inCloud, isHere, isPaid, leaves, ROLES, settings, WRITES, type Service } from '../assistant/settings.ts';
import { useSettings } from '../assistant/use.ts';
import { MOD } from '../files.ts';
import { go, useText } from '../store.ts';
import { A } from '../texts-assistant.ts';
import { GHOST } from '../texts-ghost.ts';
import { Button, CopyButton } from './Button.tsx';
import { Icon } from './Icon.tsx';

export interface Asked {
  step: 'idle' | 'asking' | 'here' | TroubleKind;
  list: Model[];
  trouble?: WentWrong;
}
const NOTHING: Asked = { step: 'idle', list: [] };

/** The models of one service. They are only asked for when the person wants it. */
export function useModels(service: Service): Asked & { ask: (address: string, key: string | undefined) => Promise<Asked['step'] | undefined> } {
  const [asked, setAsked] = useState(NOTHING);
  const turn = useRef(0);
  // An answer that comes after the person went on belongs to nobody.
  useEffect(() => () => void turn.current++, []);
  const ask = async (address: string, key: string | undefined) => {
    const mine = ++turn.current;
    setAsked({ step: 'asking', list: [] });
    // It comes only now, because most people never need it.
    const { FIRST_MODEL, models } = await import('@coff/assistant');
    const next = await models({ service, address, key }).then(
      (list): Asked => ({ step: 'here', list }),
      (trouble: WentWrong): Asked => ({ step: trouble.kind, list: [], trouble }),
    );
    if (mine !== turn.current) return undefined;
    setAsked(next);
    const known = (id: string | undefined) => next.list.find((m) => m.id === id);
    // Nobody should send something away without having picked that.
    const chosen = known(settings.now.model[service]) ?? known(FIRST_MODEL[service]) ?? next.list.find((m) => !inCloud(m.id)) ?? next.list[0];
    if (chosen) settings.set('model', service, chosen.id);
    return next.step;
  };
  return { ...asked, ask };
}

/** The choice of a model. Before the list was fetched it holds the one that was chosen the last time. */
export function ModelChoice({ service, list, note, onFetch }: { service: Service; list: readonly Model[]; note: Text; onFetch?: () => void }) {
  const text = useText();
  const chosen = useSettings().model[service];
  const shown = !chosen || list.some((m) => m.id === chosen) ? list : [{ id: chosen, name: chosen }, ...list];
  return (
    <div className="assistant-model">
      {shown.length > 0 && (
        <label>
          <span>{text(A.model)}</span>
          <select value={chosen} onChange={(e) => settings.set('model', service, e.target.value)}>
            {shown.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name === m.id ? m.id : `${m.name} (${m.id})`}
              </option>
            ))}
          </select>
        </label>
      )}
      {onFetch && !list.length && <Button icon="turn" label={text(A.getModels)} onClick={onFetch} />}
      {shown.length > 0 && <p className="quiet">{text(note)}</p>}
    </div>
  );
}

/** The last step. Whoever has set it up here looks for the chat next. */
export function NowAsk() {
  const text = useText();
  const missing = useMissing();
  const open = () => {
    go({ screen: 'desk' });
    chat.show(true);
  };
  if (missing) return null;
  return (
    <li>
      <h2>{text(A.nowAsk)}</h2>
      <p>{text(A.nowAskText)}</p>
      <div className="actions">
        <Button look="main" icon="talk" label={text(A.openChat)} onClick={open} />
      </div>
    </li>
  );
}

/** What a new conversation begins with, and how long the model may think. Models on a computer have no common word for the second one, so it is only there for the services. */
export function Behaviour() {
  const text = useText();
  const { role, effort, service } = useSettings();
  return (
    <section className="assistant-part">
      <h2>{text(A.behave)}</h2>
      <h3 id="assistant-role">{text(A.startsAs)}</h3>
      <div className="assistant-roles" role="group" aria-labelledby="assistant-role">
        {ROLES.map((r) => (
          <button key={r} type="button" aria-pressed={role === r} onClick={() => settings.change({ role: r })}>
            <strong>{text(A[r])}</strong>
            <span>{text(A[`${r}Text`])}</span>
          </button>
        ))}
      </div>
      {isPaid(service) && (
        <>
          <h3 id="assistant-effort">{text(A.effort)}</h3>
          <div className="switch" role="group" aria-labelledby="assistant-effort">
            {EFFORTS.map((e) => (
              <button key={e} type="button" aria-pressed={effort === e} onClick={() => settings.change({ effort: e })}>
                {text(A[e])}
              </button>
            ))}
          </div>
          <p className="quiet">{text(A.effortPaid)}</p>
        </>
      )}
    </section>
  );
}

const NAMES: Partial<Record<Service, string>> = { claude: 'Claude', openai: 'OpenAI' };

/** Grey words behind the cursor while somebody writes a program. Each of them is a question, so it says where that goes. */
export function Writing() {
  const text = useText();
  const now = useSettings();
  const { write, service, address, model } = now;
  const away = leaves(now);
  const to = NAMES[service] ?? (away && isHere(address[service]) ? 'Ollama Cloud' : URL.canParse(address[service]) ? new URL(address[service]).host : '');
  const note = !away ? GHOST.stays : { tr: (isPaid(service) ? GHOST.goesPaid : GHOST.goes).tr.replace('{}', to), en: (isPaid(service) ? GHOST.goesPaid : GHOST.goes).en.replace('{}', to) };
  return (
    <section className="assistant-part">
      <h2 id="assistant-write">{text(GHOST.title)}</h2>
      <p>{text(GHOST.text).replace('{}', MOD)}</p>
      <div className="switch" role="group" aria-labelledby="assistant-write">
        {WRITES.map((w) => (
          <button key={w} type="button" aria-pressed={write === w} onClick={() => settings.change({ write: w })}>
            {text(GHOST[w])}
          </button>
        ))}
      </div>
      {(isPaid(service) || model[service]) && address[service] && <p className="quiet">{text(note)}</p>}
    </section>
  );
}

/** Something to type in a terminal. */
export function Command({ words }: { words: string }) {
  const text = useText();
  return (
    <div className="assistant-command">
      <code>{words}</code>
      <CopyButton plain label={text(A.copy)} words={() => words} />
    </div>
  );
}

/** One that comes after something was pressed stands in a `status` that was there before, because a screen reader only speaks about what changes inside of it. */
export function Hint({ level = 'info', children }: { level?: 'info' | 'caution' | 'good'; children: string }) {
  return (
    <p className={`note ${level === 'info' ? '' : level}`} role={level === 'caution' ? 'alert' : undefined}>
      <Icon name={level === 'caution' ? 'warn' : level} />
      <span>{children}</span>
    </p>
  );
}

/** What went wrong with a service, and its own words about it if there are any. */
export function Trouble({ trouble }: { trouble: WentWrong }) {
  const text = useText();
  return (
    <>
      <Hint level="caution">{text(trouble.kind === 'key' ? A.keyWrong : trouble.text)}</Hint>
      {trouble.detail && <p className="quiet assistant-detail">{trouble.detail}</p>}
    </>
  );
}

/** Leads out of the program. */
export function Outside({ to, label }: { to: string; label: string }) {
  return (
    <a className="assistant-out" href={to} target="_blank" rel="noreferrer">
      {label}
      <Icon name="link" size={15} />
    </a>
  );
}
