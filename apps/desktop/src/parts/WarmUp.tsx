import '../style-feel.css';
import type { Item } from '@coff/catalog';
import type { AllHands, Placed } from '@coff/project';
import { withHands } from '../power.ts';
import type { Run } from '../run.ts';
import { useText } from '../store.ts';
import { FEEL } from '../texts-feel.ts';
import { Icon } from './Icon.tsx';

/** A sensor that was just switched on and does not know what it says yet. */
export function WarmUp({ run, hands, setHands, placed, item }: { run: Run; hands: AllHands; setHands: (hands: AllHands) => void; placed: Placed; item: Item }) {
  const text = useText();
  const left = Math.ceil(run.cold(placed.uid));
  if (!left) return null;
  const [minutes, seconds] = [Math.floor(left / 60), left % 60];
  const time = minutes ? text(FEEL.minutes).replace('{1}', String(minutes)).replace('{2}', String(seconds)) : text(FEEL.seconds).replace('{1}', String(seconds));
  return (
    <div className="note warm-up">
      <Icon name="warn" />
      <span>
        {text(item.works?.warms?.stirs ? FEEL.motion : FEEL.gas).replace('{1}', time)}
        <button type="button" className="chip" onClick={() => setHands(withHands(hands, placed.uid, { warm: true }))}>
          {text(FEEL.skip)}
        </button>
      </span>
    </div>
  );
}
