import '../style-scope.css';
import { EDGES, MODES, type ScopeTrigger } from '@coff/project';
import { useState } from 'react';
import { useText } from '../store.ts';
import { O } from '../texts-meter.ts';
import { SCOPE } from '../texts-scope.ts';
import type { Channel } from './Meter.tsx';
import { NumberField } from './NumberField.tsx';

const ARROWS = { up: ['↗', O.rises], down: ['↘', O.falls], both: ['↕', SCOPE.both] } as const;
const HINTS = { auto: SCOPE.autoHint, normal: SCOPE.normalHint, single: SCOPE.singleHint } as const;

/** What the oscilloscope waits for, and what it does when that comes. */
export function TriggerBar({ trigger, channels, caught, waits, onChange }: { trigger: ScopeTrigger; channels: Channel[]; caught: boolean; waits: boolean; onChange: (trigger: ScopeTrigger) => void }) {
  const text = useText();
  const [more, setMore] = useState(false);
  const { pulse, hold, ...plain } = trigger;
  const all = more || !!pulse || !!hold;
  return (
    <div className="scope-bar trigger-bar" role="group" aria-label={text(O.trigger)}>
      {channels.length > 1 && (
        <div className="switch" role="group" aria-label={text(O.triggerLead)}>
          {channels.map((c) => (
            <button key={c.place} type="button" aria-pressed={trigger.place === c.place} onClick={() => onChange({ ...trigger, place: c.place })}>
              {c.letter}
            </button>
          ))}
        </div>
      )}
      <div className="switch" role="group">
        {EDGES.map((edge) => (
          <button key={edge} type="button" aria-pressed={trigger.edge === edge} aria-label={text(ARROWS[edge][1])} title={text(ARROWS[edge][1])} onClick={() => onChange({ ...trigger, edge })}>
            {ARROWS[edge][0]}
          </button>
        ))}
      </div>
      <div title={text(O.levelHint)}>
        <NumberField label={text(O.level)} unit="V" value={trigger.level} min={-100} max={100} onChange={(level) => onChange({ ...trigger, level })} />
      </div>
      <div className="switch" role="group" aria-label={text(SCOPE.mode)}>
        {MODES.map((mode) => (
          <button key={mode} type="button" aria-pressed={trigger.mode === mode} title={text(HINTS[mode])} onClick={() => onChange({ ...trigger, mode })}>
            {text(SCOPE[mode])}
          </button>
        ))}
      </div>
      {!all && (
        <button type="button" className="chip" aria-expanded={false} onClick={() => setMore(true)}>
          {text(SCOPE.more)}
        </button>
      )}
      {all && (
        <button type="button" className="chip" aria-pressed={!!pulse} title={text(SCOPE.pulseHint)} onClick={() => onChange(pulse ? { ...plain, ...(hold && { hold }) } : { ...trigger, pulse: { way: 'shorter', seconds: 0.001 } })}>
          {text(SCOPE.pulse)}
        </button>
      )}
      {pulse && (
        <>
          <div className="switch" role="group" aria-label={text(SCOPE.pulse)}>
            {(['shorter', 'longer'] as const).map((way) => (
              <button key={way} type="button" aria-pressed={pulse.way === way} onClick={() => onChange({ ...trigger, pulse: { ...pulse, way } })}>
                {text(SCOPE[way])}
              </button>
            ))}
          </div>
          <NumberField label={text(SCOPE.than)} unit="ms" value={Number((pulse.seconds * 1000).toPrecision(6))} min={1e-6} max={1e6} onChange={(ms) => onChange({ ...trigger, pulse: { ...pulse, seconds: ms / 1000 } })} />
        </>
      )}
      {all && (
        <div title={text(SCOPE.holdHint)}>
          <NumberField label={text(SCOPE.hold)} unit="ms" value={Number(((hold ?? 0) * 1000).toPrecision(6))} min={0} max={1e6} onChange={(ms) => onChange({ ...plain, ...(pulse && { pulse }), ...(ms > 0 && { hold: ms / 1000 }) })} />
        </div>
      )}
      <span className="says" role="status">
        {caught ? text(SCOPE.caught) : waits ? text(SCOPE.waits) : ''}
      </span>
    </div>
  );
}
