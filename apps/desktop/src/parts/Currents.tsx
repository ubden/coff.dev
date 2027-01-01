import '../style-meter.css';
import { WIRE_TONES } from '@coff/canvas';
import type { Items, Project, Wire } from '@coff/project';
import { useRef, type ReactNode } from 'react';
import { ampsText, LEAST } from '../leads.ts';
import type { Run } from '../run.ts';
import { useText } from '../store.ts';
import { T } from '../texts.ts';
import { O } from '../texts-meter.ts';
import { Icon } from './Icon.tsx';
import { endName } from './Meter.tsx';
import { useNumber } from './numbers.ts';

/** The meter as an ammeter: what flows through these wires. */
export function Currents({ run, wires, project, items, onOff }: { run: Run; wires: Wire[]; project: Project; items: Items; onOff: (wire: string) => void }) {
  const text = useText();
  const number = useNumber();
  // The least and the most since the meter is there, or since the circuit changed.
  const seen = useRef({ mark: '', ends: new Map<string, { low: number; high: number }>() });
  const { setting } = run;
  if (seen.current.mark !== setting) seen.current = { mark: setting, ends: new Map() };
  for (const id of seen.current.ends.keys()) if (!wires.some((w) => w.id === id)) seen.current.ends.delete(id);

  const row = (w: Wire): { big: string; way: ReactNode; range: string } => {
    const amps = run.solved.wire(w.id);
    const size = Math.abs(amps);
    const old = seen.current.ends.get(w.id);
    const ends = { low: Math.min(old?.low ?? size, size), high: Math.max(old?.high ?? size, size) };
    if (run.solved.settled) seen.current.ends.set(w.id, ends);
    const [from, to] = (amps < 0 ? [w.to, w.from] : [w.from, w.to]).map((e) => endName(e, project, items, text));
    const swings = ends.high - ends.low > Math.max(1e-6, ends.high * 0.02);
    return { big: size < LEAST ? text(T.noCurrent) : ampsText(size, number), way: `${from} ${size < LEAST ? '–' : '→'} ${to}`, range: swings ? `${ampsText(ends.low, number)} – ${ampsText(ends.high, number)}` : '' };
  };
  const rows = wires.map((w) => ({ w, ...row(w) }));

  return (
    <>
      <div className="scope">
        <ul className="readings">
          {rows.map(({ w, big, way, range }) => (
            <li key={w.id} style={{ borderColor: WIRE_TONES[w.color] }}>
              <strong>{big}</strong>
              <span>{way}</span>
              {range && <span>{range}</span>}
            </li>
          ))}
        </ul>
        {!wires.length && <p>{text(O.ampsEmpty)}</p>}
      </div>
      <ul className="leads">
        {rows.map(({ w, way }) => (
          <li key={w.id} className="wave words">
            <i style={{ background: WIRE_TONES[w.color] }} />
            <span>
              <b>{way}</b>
            </span>
            <button type="button" className="button plain" aria-label={`${text(O.ampsOff)}: ${way}`} title={text(O.ampsOff)} onClick={() => onOff(w.id)}>
              <Icon name="close" size={14} />
            </button>
          </li>
        ))}
        {wires.length > 0 && <li className="note">{text(O.ampsNote)}</li>}
      </ul>
    </>
  );
}
