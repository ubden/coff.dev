import '../style-trigger.css';
import type { Trigger } from '@coff/project';
import { useText } from '../store.ts';
import { O } from '../texts-meter.ts';
import type { Channel } from './Meter.tsx';
import { NumberField } from './NumberField.tsx';

/** What the oscilloscope waits for. `place`: the red lead it looks at. `once`: the time stops then. */
export interface Watch extends Trigger {
  place: number;
  once: boolean;
}

export function TriggerBar({ watch, channels, caught, onChange }: { watch: Watch; channels: Channel[]; caught: boolean; onChange: (watch: Watch) => void }) {
  const text = useText();
  return (
    <div className="trigger-bar" role="group" aria-label={text(O.trigger)}>
      {channels.length > 1 && (
        <div className="switch" role="group" aria-label={text(O.triggerLead)}>
          {channels.map((c) => (
            <button key={c.place} type="button" aria-pressed={watch.place === c.place} onClick={() => onChange({ ...watch, place: c.place })}>
              {c.letter}
            </button>
          ))}
        </div>
      )}
      <div className="switch" role="group">
        {[false, true].map((falls) => (
          <button key={String(falls)} type="button" aria-pressed={watch.falls === falls} aria-label={text(falls ? O.falls : O.rises)} title={text(falls ? O.falls : O.rises)} onClick={() => onChange({ ...watch, falls })}>
            {falls ? '↘' : '↗'}
          </button>
        ))}
      </div>
      <div title={text(O.levelHint)}>
        <NumberField label={text(O.level)} unit="V" value={watch.level} min={-100} max={100} onChange={(level) => onChange({ ...watch, level })} />
      </div>
      <button type="button" className="chip" aria-pressed={watch.once} title={text(O.onceHint)} onClick={() => onChange({ ...watch, once: !watch.once })}>
        {text(O.once)}
      </button>
      {watch.once && <span aria-live="polite">{text(caught ? O.caught : O.waits)}</span>}
    </div>
  );
}
