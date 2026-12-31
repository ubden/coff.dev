import { useEffect, useRef, useState } from 'react';
import { follow } from '../assistant/follow-desk.ts';
import { useFollowing } from '../assistant/use.ts';
import { useApp, useText } from '../store.ts';
import '../style-assistant.css';
import { F, fill } from '../texts-follow.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** Milliseconds for which the desk says that it was renewed. */
const SAID = 4000;

/** Stands in the head of the desk while it is tied to a file. `onFilled`: an empty desk got its first parts out of the file. */
export function FollowMark({ onFilled }: { onFilled: () => void }) {
  const text = useText();
  const now = useFollowing();
  const count = useApp((s) => s.history.now.items.length);
  const [renewed, setRenewed] = useState(false);
  const before = useRef(count);
  const said = useRef<HTMLDivElement>(null);
  const taken = now?.taken ?? 0;

  useEffect(() => {
    if (!taken) return setRenewed(false);
    setRenewed(true);
    if (!before.current) onFilled();
    const over = setTimeout(() => setRenewed(false), SAID);
    return () => clearTimeout(over);
  }, [taken]);
  useEffect(() => void (before.current = count), [count]);

  if (!now) return null;
  const { state } = now;
  // What was pressed is gone afterwards. The cursor stays in the head of the desk.
  const stop = () => {
    follow.stop();
    document.querySelector<HTMLElement>('.toolbar .button')?.focus();
  };
  const settle = (what: () => Promise<void>) => {
    said.current?.focus();
    void what();
  };
  const words = state !== 'calm' ? F[state] : renewed ? F.renewed : null;
  return (
    <div className="follow">
      <span className={`follow-name ${state === 'calm' ? '' : 'caution'}`} title={now.path ?? text(fill(F.mark, now.name))}>
        <Icon name={state === 'calm' ? 'open' : 'warn'} />
        <b>{now.name}</b>
      </span>
      <Button look="plain" icon="close" label={text(fill(F.unfollowNamed, now.name))} onClick={stop} />
      {/* Always there, because a screen reader only speaks about what changes inside of it. */}
      <div ref={said} className={words ? 'follow-said' : ''} role="status" tabIndex={-1}>
        {words && <span>{text(words)}</span>}
        {state === 'both' && (
          <>
            <div className="actions">
              <Button label={text(F.keepDesk)} onClick={() => settle(() => follow.keepDesk())} />
              <Button label={text(F.takeFile)} onClick={() => settle(() => follow.takeFile())} />
            </div>
            <span className="quiet">{text(F.bothText)}</span>
          </>
        )}
      </div>
    </div>
  );
}
