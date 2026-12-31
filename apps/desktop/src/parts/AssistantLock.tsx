import { useState, type FormEvent } from 'react';
import { lock, SHORTEST } from '../assistant/lock.ts';
import { useLock } from '../assistant/use.ts';
import { useText } from '../store.ts';
import { A, fill } from '../texts-assistant.ts';
import { Hint, Outside } from './AssistantModels.tsx';
import { Icon } from './Icon.tsx';

const HOW = 'https://github.com/ubden/coff.dev/blob/main/docs/assistant.md';

/** Switches the assistant off and puts a password in front of it. */
export function LockBox() {
  const text = useText();
  const [[first, second], setTyped] = useState(['', '']);
  const [problem, setProblem] = useState<'passwordShort' | 'passwordsDiffer' | 'lockFailed' | null>(null);
  const [busy, setBusy] = useState(false);
  const change = (next: [string, string]) => (setTyped(next), setProblem(null));

  const close = async (e: FormEvent) => {
    e.preventDefault();
    if (first.length < SHORTEST) return setProblem('passwordShort');
    if (first !== second) return setProblem('passwordsDiffer');
    setBusy(true);
    // Afterwards this box is gone, if all went well.
    if (!(await lock.close(first).catch(() => false))) (setProblem('lockFailed'), setBusy(false));
  };

  return (
    <details className="assistant-lock">
      <summary>{text(A.lockTitle)}</summary>
      <p>{text(A.lockText)}</p>
      <form className="assistant-form row" onSubmit={(e) => void close(e)}>
        <label>
          <span>{text(A.password)}</span>
          <input type="password" autoComplete="new-password" value={first} onChange={(e) => change([e.target.value, second])} />
        </label>
        <label>
          <span>{text(A.passwordAgain)}</span>
          <input type="password" autoComplete="new-password" value={second} onChange={(e) => change([first, e.target.value])} />
        </label>
        <button type="submit" className="button soft" disabled={busy || !first}>
          <span>{text(A.lock)}</span>
        </button>
      </form>
      {problem && <Hint level="caution">{text(fill(A[problem], String(SHORTEST)))}</Hint>}
      <p className="quiet">{text(A.lockLimit)}</p>
      <Outside to={HOW} label={text(A.lockHow)} />
    </details>
  );
}

/** All that is left of the assistant while it is locked. */
export function Closed() {
  const text = useText();
  const locked = useLock();
  const [typed, setTyped] = useState('');
  const [state, setState] = useState<'idle' | 'busy' | 'wrong'>('idle');
  const open = async (e: FormEvent) => {
    e.preventDefault();
    setState('busy');
    if (!(await lock.open(typed).catch(() => false))) (setState('wrong'), setTyped(''));
  };
  if (locked === null || locked === 'asking') return null;
  return (
    <>
      <p className="note">
        <Icon name="lock" />
        <span>{text(locked === 'password' ? A.lockedPassword : locked === 'address' ? A.lockedAddress : A.lockedComputer)}</span>
      </p>
      {locked === 'password' && (
        <form className="assistant-form row" onSubmit={(e) => void open(e)}>
          <label>
            <span>{text(A.password)}</span>
            <input type="password" autoComplete="current-password" value={typed} onChange={(e) => (setTyped(e.target.value), setState('idle'))} />
          </label>
          <button type="submit" className="button soft" disabled={state === 'busy' || !typed}>
            <span>{text(A.unlock)}</span>
          </button>
        </form>
      )}
      {state === 'wrong' && <Hint level="caution">{text(A.passwordWrong)}</Hint>}
    </>
  );
}
