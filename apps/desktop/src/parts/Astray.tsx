import { useEffect } from 'react';
import { backToFile, fileIsEmpty, intoFile, lostNow, useFile } from '../host/host-desk.ts';
import { host } from '../host/host.ts';
import { useApp, useText } from '../store.ts';
import '../style-assistant.css';
import { fill } from '../texts-follow.ts';
import { HOST } from '../texts-host.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** Stands in the head of the desk inside of an editor, as long as what is drawn there does not go into the file. `onFilled`: it is in the file now. */
export function Astray({ onFilled }: { onFilled: () => void }) {
  const text = useText();
  const id = useApp((s) => s.id);
  // Into an empty file goes whatever was opened.
  const into = () => void intoFile().then(onFilled);
  const open = useFile() === 'open';
  useEffect(() => void (open && fileIsEmpty() && into()), [id, open]);
  const lost = lostNow();
  return (
    <div className="follow">
      <div className="follow-said" role="status">
        <span>
          <Icon name="warn" /> {text(open ? fill(HOST.astray, host!.name) : lost.length ? fill(HOST.lost, lost.join(', ')) : HOST.noCircuit)}
        </span>
        {open && (
          <div className="actions">
            <Button label={text(HOST.into)} onClick={into} />
            <Button label={text(HOST.back)} onClick={() => void backToFile()} />
          </div>
        )}
      </div>
    </div>
  );
}
