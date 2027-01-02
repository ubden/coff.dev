import { fitsText, type Prop } from '@coff/catalog';
import { useId, useState } from 'react';
import { useText } from '../store.ts';

/** A setting that is written, such as the name of a network. What does not fit is said at once and changes nothing. */
export function TextProp({ prop, value, onChange }: { prop: Extract<Prop, { type: 'text' }>; value: string; onChange: (value: string) => void }) {
  const text = useText();
  const id = useId();
  const [typed, setTyped] = useState(value);
  const fits = fitsText(prop, typed);
  const done = () => fits && typed !== value && onChange(typed);
  return (
    <>
      <input type="text" value={typed} spellCheck={false} autoComplete="off" autoCapitalize="off" aria-invalid={!fits} aria-describedby={prop.hint ? id : undefined} onChange={(e) => setTyped(e.target.value)} onBlur={done} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
      {prop.hint && (
        <small id={id} className={fits ? 'quiet' : 'bad'}>
          {text(prop.hint)}
        </small>
      )}
    </>
  );
}
