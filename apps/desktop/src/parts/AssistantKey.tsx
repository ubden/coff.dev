import { useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { keys } from '../assistant/keys.ts';
import { settings, type Service } from '../assistant/settings.ts';
import { useKeys, useSettings } from '../assistant/use.ts';
import { useText } from '../store.ts';
import { A, fill } from '../texts-assistant.ts';
import { Hint, ModelChoice, NowAsk, Outside, Trouble, useModels, type Asked } from './AssistantModels.tsx';
import { Button } from './Button.tsx';

const PAID = {
  claude: { name: 'Claude', page: 'https://platform.claude.com/keys/api-keys', how: A.getClaude },
  openai: { name: 'OpenAI', page: 'https://platform.openai.com/api-keys', how: A.getOpenai },
} as const;
type Paid = keyof typeof PAID;

/** Claude or OpenAI with a key of the person's own. */
export function KeyWay() {
  const text = useText();
  const { service: chosen } = useSettings();
  const service: Paid = chosen === 'openai' ? 'openai' : 'claude';
  return (
    <>
      <div className="switch" role="group" aria-label={text(A.service)}>
        {(Object.keys(PAID) as Paid[]).map((s) => (
          <button key={s} type="button" aria-pressed={service === s} onClick={() => settings.change({ service: s })}>
            {PAID[s].name}
          </button>
        ))}
      </div>
      <PaidService key={service} service={service} />
      <section className="assistant-part">
        <h2>{text(A.leaves)}</h2>
        <p>{text(A.leavesPaid)}</p>
      </section>
    </>
  );
}

function PaidService({ service }: { service: Paid }) {
  const text = useText();
  const { address } = useSettings();
  const mark = useKeys()[service];
  const { step, list, trouble, ask } = useModels(service);
  const again = async () => void ask(address[service], await keys.get(service));
  return (
    <ol className="assistant-steps">
      {!mark && (
        <li>
          <h2>{text(A.getKey)}</h2>
          <p>{text(PAID[service].how)}</p>
          <Outside to={PAID[service].page} label={text(A.keyPage)} />
        </li>
      )}
      <li>
        <h2>{text(mark ? A.hasKey : A.pasteKey)}</h2>
        <KeyField service={service} step={step} onTry={(key) => ask(address[service], key)} />
        {trouble && <Trouble trouble={trouble} />}
        {step === 'here' && !list.length && <Hint level="caution">{text(A.noModels)}</Hint>}
        <div role="status">{step === 'here' && list.length > 0 && <Hint level="good">{text(A.keyWorks)}</Hint>}</div>
      </li>
      {mark && (
        <>
          <li>
            <h2>{text(A.chooseModel)}</h2>
            <ModelChoice service={service} list={list} note={A.modelNote} {...(step !== 'asking' && { onFetch: () => void again() })} />
          </li>
          <NowAsk />
        </>
      )}
    </ol>
  );
}

/** With one of these the key itself was right. */
const RIGHT: ReadonlySet<Asked['step'] | undefined> = new Set<Asked['step']>(['here', 'money', 'busy']);

/**
 * Takes a key, tries it and puts it away. A key that is there is never shown again.
 * `onTry` says what came out; undefined means that nobody waits for it any more.
 */
export function KeyField({ service, step, maybe = false, onTry }: { service: Service; step: Asked['step']; maybe?: boolean; onTry: (key: string) => Promise<Asked['step'] | undefined> }) {
  const text = useText();
  const mark = useKeys()[service];
  const [typed, setTyped] = useState('');
  const [keep, setKeep] = useState(false);
  const [problem, setProblem] = useState<'notKept' | 'notGone' | null>(null);
  const held = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const pressed = useRef(false);
  // What was pressed is gone when the key comes or goes, so the cursor goes to what stands there now.
  useLayoutEffect(() => {
    if (pressed.current) (held.current ?? field.current)?.focus();
    pressed.current = false;
  }, [!mark]);

  const take = async (e: FormEvent) => {
    e.preventDefault();
    const key = typed.trim();
    if (!key || step === 'asking') return;
    setProblem(null);
    if (!RIGHT.has(await onTry(key))) return;
    pressed.current = true;
    if (!(await keys.set(service, key, keep))) setProblem('notKept');
    setTyped('');
  };

  const remove = () => {
    pressed.current = true;
    void keys.remove(service).then((gone) => setProblem(gone ? null : 'notGone'));
  };

  return (
    <>
      {mark ? (
        <div ref={held} className="assistant-key" tabIndex={-1}>
          <p>{text(fill(mark.kept ? A.keyKept : A.keyHeld, mark.tail))}</p>
          <Button icon="trash" label={text(A.removeKey)} onClick={remove} />
        </div>
      ) : (
        <form className="assistant-form" onSubmit={(e) => void take(e)}>
          <label>
            <span>{text(maybe ? A.keyMaybe : A.key)}</span>
            {/* The browser should not offer to remember it in its own way. */}
            <input ref={field} type="password" autoComplete="off" spellCheck={false} data-1p-ignore data-lpignore="true" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </label>
          {keys.canKeep ? (
            <label className="assistant-check">
              <input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} />
              <span>
                {text(A.keep)} <small>{text(A.keepNot)}</small>
              </span>
            </label>
          ) : (
            <p className="quiet">{text(A.cannotKeep)}</p>
          )}
          <button type="submit" className="button main" disabled={!typed.trim() || step === 'asking'}>
            <span>{text(step === 'asking' ? A.trying : A.tryKey)}</span>
          </button>
        </form>
      )}
      {problem && <Hint level="caution">{text(A[problem])}</Hint>}
      {!maybe && (
        <details className="assistant-more">
          <summary>{text(A.howSafe)}</summary>
          <p>{text(A.howSafeText)}</p>
          <p>{text(A.lostKey)}</p>
        </details>
      )}
    </>
  );
}
