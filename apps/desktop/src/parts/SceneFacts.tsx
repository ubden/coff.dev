import type { Sky } from '@coff/robot';
import type { SceneLife } from '@coff/robot';
import { useText } from '../store.ts';
import { S } from '../texts-scene.ts';
import { useNumber, usePercent } from './numbers.ts';

const unitOf = (unit: string) => (Object.hasOwn(S.units, unit) ? S.units[unit as keyof typeof S.units] : { tr: unit, en: unit });

const two = (n: number): string => String(n).padStart(2, '0');

/** The time of day as on a clock. */
export function clockOf({ hour }: Sky): string {
  const minutes = Math.floor(hour * 60 + 1e-6) % 1440;
  return `${two(Math.floor(minutes / 60))}:${two(minutes % 60)}`;
}

/** What goes on in the place, in the numbers that matter there. */
export function SceneFacts({ life }: { life: SceneLife }) {
  const text = useText();
  const number = useNumber();
  const percent = usePercent();
  const { model } = life;
  return (
    <dl className="gauges">
      {model.site.settings.some((s) => s.id === 'hour') && (
        <div>
          <dt>{text(S.hourNow)}</dt>
          <dd>{clockOf(model.sky)}</dd>
        </div>
      )}
      {model.facts().map(({ name, value, unit, digits = 0 }) => (
        <div key={name.en}>
          <dt>{text(name)}</dt>
          <dd>{typeof value !== 'number' ? text(value) : unit === '%' ? percent(Math.round(value) / 100) : `${number(Math.round(value * 10 ** digits) / 10 ** digits || 0)}${unit ? ` ${text(unitOf(unit))}` : ''}`}</dd>
        </div>
      ))}
    </dl>
  );
}
