import { senseOf } from '@coff/catalog';
import { nameOf } from '@coff/project';
import type { Feeler, Reading } from '@coff/robot';
import { useText } from '../store.ts';
import { F } from '../texts-floor.ts';
import { useNumber, usePercent } from './numbers.ts';
import type { RobotState } from './RobotView.tsx';

/** What the parts of a robot feel that are no eyes: warmth, gas, a card below it, a wall at its bumper. */
export function FeltRows({ project, fit, run, onPick }: Pick<RobotState, 'project' | 'fit' | 'run'> & { onPick: (uid: string) => void }) {
  const text = useText();
  const rows = (fit.feelers ?? []).flatMap((feeler) => {
    const reading = run?.noticed(feeler.uid);
    return reading && (reading.closed !== undefined || feeler.senses.some((s) => reading.sense?.[s] !== undefined)) ? [{ feeler, reading }] : [];
  });
  if (!rows.length) return null;
  return (
    <>
      <h3>{text(F.feels)}</h3>
      <ul className="robot-rows">
        {rows.map(({ feeler, reading }) => (
          <li key={feeler.uid}>
            <button type="button" onClick={() => onPick(feeler.uid)}>
              {text(nameOf(project.items.find((p) => p.uid === feeler.uid)!, feeler.item))}
            </button>
            <Felt feeler={feeler} reading={reading} />
          </li>
        ))}
      </ul>
    </>
  );
}

function Felt({ feeler: { item, senses, closes }, reading }: { feeler: Feeler; reading: Reading }) {
  const text = useText();
  const number = useNumber();
  const percent = usePercent();
  if (reading.closed !== undefined) return <b>{text(closes?.by === 'magnet' ? (reading.closed.length ? F.closed : F.open) : reading.closed.length ? F.pressed : F.loose)}</b>;
  const words = senses.flatMap((id) => {
    const value = reading.sense?.[id];
    if (value === undefined) return [];
    if (id === 'card') return [text(value ? F.seesCard : F.noCard)];
    if (id === 'touch') return [text(value ? F.pressed : F.loose)];
    const sense = item.senses?.find((s) => s.id === id);
    const { unit } = sense ? senseOf(sense) : { unit: id === 'celsius' ? '°C' : '' };
    return [unit === '%' ? percent(Math.round(value) / 100) : `${number(Math.round(value * 10) / 10 || 0)}${unit === '°' ? '' : ' '}${unit}`.trim()];
  });
  // A sensor for warmth, water and pressure has more to tell than fits into a row.
  return <b>{words.slice(0, 2).join(', ')}</b>;
}
