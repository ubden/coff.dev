import { useEffect, useId, useState } from 'react';
import { readNumber } from '../number.ts';
import { useApp } from '../store.ts';

interface Props {
  label: string;
  unit?: string;
  value: number;
  min: number;
  max: number;
  whole?: boolean;
  /** Values that are used often, one click away. */
  quick?: number[];
  onChange: (value: number) => void;
}

/** A number the answer follows while it is typed. */
export function NumberField({ label, unit, value, min, max, whole = false, quick = [], onChange }: Props) {
  const comma = useApp((s) => s.lang) === 'tr';
  const write = (v: number) => String(v).replace('.', comma ? ',' : '.');
  const id = useId();
  const [typed, setTyped] = useState(write(value));
  useEffect(() => {
    // Only a change from outside replaces what stands there.
    if (readNumber(typed) !== value) setTyped(write(value));
  }, [value, comma]);
  const good = (v: number | undefined): v is number => v !== undefined && v >= min && v <= max && (!whole || Number.isInteger(v));
  return (
    <div className="field">
      <label htmlFor={id}>{unit ? `${label} (${unit})` : label}</label>
      <div className="number">
        <input
          id={id}
          type="text"
          inputMode="decimal"
          value={typed}
          aria-invalid={!good(readNumber(typed))}
          onChange={(e) => {
            setTyped(e.target.value);
            const v = readNumber(e.target.value);
            if (good(v)) onChange(v);
          }}
          onBlur={() => setTyped(write(value))}
        />
        {quick.map((q) => (
          <button key={q} type="button" className="chip" aria-pressed={value === q} onClick={() => (setTyped(write(q)), onChange(q))}>
            {write(q)}
          </button>
        ))}
      </div>
    </div>
  );
}
