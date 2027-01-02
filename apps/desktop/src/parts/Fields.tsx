import '../style-feel.css';
import type { AllHands } from '@coff/project';
import { useId, useRef } from 'react';
import { LASTING } from '../grasp.ts';
import { fieldsOf, withField } from '../power.ts';
import { useText } from '../store.ts';
import { FEEL } from '../texts-feel.ts';

/** Milliseconds a field is touched at least, so that a slow program sees it. */
const LEAST = 100;

interface Press {
  since: number;
  /** It stays when the finger is gone. */
  keep: boolean;
}

/** The fields of a touch sensor. Several fingers on a screen reach several of them, and with Shift or after a lasting touch one stays. */
export function Fields({ title, buttons, uid, sense, hands, setHands }: { title: string; buttons: readonly string[]; uid: string; sense: string; hands: AllHands; setHands: (hands: AllHands) => void }) {
  const text = useText();
  const hint = useId();
  // Two fingers may come before the next drawing, and a timer comes long after this one.
  const now = useRef(hands);
  now.current = hands;
  const presses = useRef(new Map<number, Press>());
  const touch = (field: number, down: boolean) => setHands((now.current = withField(now.current, uid, sense, field, down)));
  const held = fieldsOf(hands.get(uid), sense);

  const down = (field: number, keep: boolean) => {
    if (fieldsOf(now.current.get(uid), sense).includes(field)) return touch(field, false);
    presses.current.set(field, { since: performance.now(), keep });
    touch(field, true);
  };
  const up = (field: number, finger = false) => {
    const press = presses.current.get(field);
    presses.current.delete(field);
    if (!press || press.keep) return;
    const lasted = performance.now() - press.since;
    if (!finger || lasted < LASTING) setTimeout(() => touch(field, false), Math.max(0, LEAST - lasted));
  };

  return (
    <div className="fields" role="group" aria-label={title} aria-describedby={hint}>
      <div className="remote">
        <span>{title}</span>
        {buttons.map((label, i) => (
          <button
            key={label}
            type="button"
            className={`press ${held.includes(i + 1) ? 'down' : ''}`}
            aria-pressed={held.includes(i + 1)}
            onPointerDown={(e) => e.button === 0 && down(i + 1, e.shiftKey)}
            onPointerUp={(e) => up(i + 1, e.pointerType === 'touch')}
            onPointerLeave={(e) => up(i + 1, e.pointerType === 'touch')}
            onPointerCancel={() => up(i + 1)}
            onContextMenu={(e) => e.preventDefault()}
            onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && down(i + 1, e.shiftKey)}
            onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && up(i + 1)}
            onBlur={() => up(i + 1)}
          >
            {label}
          </button>
        ))}
      </div>
      <p id={hint}>{text(FEEL.several)}</p>
      {held.length > 0 && (
        <button type="button" className="chip" onClick={() => held.forEach((field) => touch(field, false))}>
          {text(FEEL.lift)}
        </button>
      )}
    </div>
  );
}
