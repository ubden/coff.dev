import '../style-meter.css';
import type { End, Items, Ohms, Project } from '@coff/project';
import type { ReactNode } from 'react';
import type { Run } from '../run.ts';
import { useText } from '../store.ts';
import { T } from '../texts.ts';
import { O } from '../texts-meter.ts';
import { useAnswer } from './answer.ts';
import { Icon } from './Icon.tsx';
import { endName, type Channel } from './Meter.tsx';
import { useNumber } from './numbers.ts';

/** Less than this counts as a wire. Real meters beep there. */
const JOINED = 30;

interface Props {
  run: Run;
  channels: Channel[];
  black: End | null;
  project: Project;
  items: Items;
  onOff: (end: End) => void;
  children: ReactNode;
}

/** The meter as an ohmmeter: what lies between each red lead and the black one while the power is off. */
export function Resistances({ run, channels, black, project, items, onOff, children }: Props) {
  const text = useText();
  const number = useNumber();
  const ends = channels.map((c) => c.end);
  const answers = useAnswer(ends.length ? JSON.stringify([run.setting, ends, black]) : '', () => run.ohms(ends, black));
  const none = !channels.length ? O.empty : answers?.every((a) => !a) ? O.second : undefined;

  const words = ({ ohms, opens }: Ohms): [string, string] => {
    if (opens !== undefined) return [text(O.opens).replace('{}', number(Number(opens.toPrecision(3)))), text(O.opensText)];
    if (ohms === Infinity) return [text(O.open), text(O.openText)];
    return [ohmsText(ohms, number), text(ohms < JOINED ? O.joined : O.resists)];
  };

  return (
    <>
      <div className="scope">
        <ul className="readings">
          {channels.map((c, i) => {
            const answer = answers?.[i];
            const [big, small] = answer ? words(answer) : ['', ''];
            return (
              big && (
                <li key={c.place} style={{ borderColor: c.color }}>
                  <strong>{big}</strong>
                  <span>
                    {c.letter} · {small}
                  </span>
                </li>
              )
            );
          })}
        </ul>
        {none && <p>{text(none)}</p>}
      </div>
      <ul className="leads">
        {channels.map((c) => (
          <li key={c.place} className="wave words">
            <i style={{ background: c.color }}>{c.letter}</i>
            <span>
              <b>{endName(c.end, project, items, text)}</b>
            </span>
            <button type="button" className="button plain" aria-label={`${text(T.leadOff)}: ${endName(c.end, project, items, text)}`} title={text(T.leadOff)} onClick={() => onOff(c.end)}>
              <Icon name="close" size={14} />
            </button>
          </li>
        ))}
        {children}
        {channels.length > 0 && <li className="note">{text(O.note)}</li>}
      </ul>
    </>
  );
}

/** Three digits with the word for thousands that fits. */
function ohmsText(ohms: number, number: (n: number) => string): string {
  const [size, letter] = ohms >= 999.5e3 ? [1e6, 'M'] : ohms >= 999.5 ? [1e3, 'k'] : [1, ''];
  const n = ohms / size;
  return `${number(n < 0.05 && !letter ? 0 : Number(n.toPrecision(3)))} ${letter}Ω`;
}
