import '../style-chips.css';
import { controlSense, controlValue, type Item } from '@coff/catalog';
import type { AllHands, Placed } from '@coff/project';
import { OwnChip } from '@coff/sketch';
import { withHands } from '../power.ts';
import type { Run } from '../run.ts';
import { useApp, useText } from '../store.ts';
import { Icon } from './Icon.tsx';

/** Sliders, buttons and choices that a person gave their own chip. */
export function ChipControls({ hands, setHands, placed, item }: { hands: AllHands; setHands: (hands: AllHands) => void; placed: Placed; item: Item }) {
  const text = useText();
  const comma = useApp((s) => s.lang) === 'tr';
  const now = hands.get(placed.uid)?.sense;
  return item.own?.controls.map((c) => {
    const value = now?.[c.id] ?? controlValue(c, placed.props?.[c.id]);
    const set = (v: number) => setHands(withHands(hands, placed.uid, { sense: { ...now, [c.id]: v } }));
    if (c.type === 'switch')
      return (
        <button key={c.id} type="button" className={`press chip-press ${value ? 'down' : ''}`} aria-pressed={value > 0} onClick={() => set(value ? 0 : 1)}>
          {text(c.label)}
        </button>
      );
    if (c.type === 'choice')
      return (
        <label key={c.id} className="field">
          <span>{text(c.label)}</span>
          <select value={value} onChange={(e) => set(Number(e.target.value))}>
            {c.options.map((o) => (
              <option key={o.value} value={o.value}>
                {text(o.label)}
              </option>
            ))}
          </select>
        </label>
      );
    const { min, max, step, unit } = controlSense(c);
    // No more digits than the slider has steps for.
    const digits = Math.min(6, (String(step).split('.')[1] ?? '').length);
    const said = String(Number(value.toFixed(digits))).replace('.', comma ? ',' : '.');
    return (
      <label key={c.id} className="turn">
        <span>
          {text(c.label)}
          <b>{unit === '%' && comma ? `%${said}` : `${said}${unit === '°' || unit === '%' || !unit ? '' : ' '}${unit}`}</b>
        </span>
        <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => set(e.target.valueAsNumber)} />
      </label>
    );
  });
}

/** What a person has to know about the program of their chip while it runs. */
export function ChipTroubles({ run, uid }: { run: Run; uid: string }) {
  const text = useText();
  const device = run.device(uid);
  if (!(device instanceof OwnChip)) return null;
  const { problem } = device;
  return device.troubles.map((words, i) => (
    <p key={words.en} className={`note ${problem && !i ? 'caution' : ''}`}>
      <Icon name={problem && !i ? 'danger' : 'info'} />
      <span>{problem && !i ? `${text({ tr: 'Çipin', en: 'Chip:' })} ${text(words)}` : text(words)}</span>
    </p>
  ));
}
