import { titleOf } from '@coff/catalog';
import { useEffect, useId, useMemo, useRef, type ReactNode, type RefObject } from 'react';
import { known } from '../examples.ts';
import { CHOICES, FACETS, type Facet, type Found, type Listed } from '../find-lessons.ts';
import type { View } from '../lesson-pages.ts';
import { useApp, useText } from '../store.ts';
import { CHOICE, EX, FACET } from '../texts-examples.ts';
import { Icon } from './Icon.tsx';
import { PartPicker } from './PartPicker.tsx';

/** The name of a choice as a person reads it. */
export function useChoiceName(): (facet: Facet, value: string) => string {
  const text = useText();
  return (facet, value) => {
    if (facet !== 'part') return text((CHOICE[facet] as Record<string, { tr: string; en: string }>)[value]!);
    const entry = known.get(value);
    return entry ? text(titleOf(entry)) : value;
  };
}

/** All filters below each other. Pressed again a choice is taken back. */
export function ExampleFilters({ examples, counts, view, onPick }: { examples: readonly Listed[]; counts: Found['counts']; view: View; onPick: (facet: Facet, value: string | undefined) => void }) {
  const name = useChoiceName();
  const lang = useApp((s) => s.lang);
  const parts = useMemo(() => [...new Set(examples.flatMap((e) => e.parts))], [examples]);
  const boards = useMemo(() => new Set<string>(examples.map((e) => e.brain)), [examples]);
  const number = new Intl.NumberFormat(lang);
  // The field and the chosen part take each other's place, and the keyboard goes along.
  const partBox = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  const pickPart = (id: string | undefined) => ((moved.current = true), onPick('part', id));
  useEffect(() => {
    if (moved.current) partBox.current?.querySelector<HTMLElement>('button, input')?.focus();
    moved.current = false;
  }, [view.part]);

  const choice = (facet: Facet, value: string) => {
    const count = counts[facet].get(value) ?? 0;
    const on = view[facet] === value;
    return (
      <button key={value} type="button" aria-pressed={on} disabled={!count && !on} onClick={() => (facet === 'part' ? pickPart(undefined) : onPick(facet, on ? undefined : value))}>
        <span>{name(facet, value)}</span>
        {on ? <Icon name="close" size={14} /> : <em>{number.format(count)}</em>}
      </button>
    );
  };
  return (
    <>
      {FACETS.map((facet) => {
        const values = (CHOICES[facet] ?? []).filter((v) => facet !== 'board' || boards.has(v));
        const part = facet === 'part' ? view.part : undefined;
        return (
          <Group key={facet} facet={facet} {...(facet === 'part' && { box: partBox })}>
            {values.map((v) => choice(facet, v))}
            {part !== undefined && choice('part', part)}
            {facet === 'part' && part === undefined && <PartPicker parts={parts} counts={counts.part} onPick={pickPart} />}
          </Group>
        );
      })}
    </>
  );
}

function Group({ facet, box, children }: { facet: Facet; box?: RefObject<HTMLDivElement | null>; children: ReactNode }) {
  const text = useText();
  const id = useId();
  return (
    <div ref={box} role="group" aria-labelledby={id} className="facet">
      <h2 id={id}>{text(FACET[facet])}</h2>
      {children}
    </div>
  );
}

/** What is set, each to be taken away by itself. */
export function PickedFilters({ view, onPick, onClear }: { view: View; onPick: (facet: Facet, value: undefined) => void; onClear: () => void }) {
  const text = useText();
  const name = useChoiceName();
  return (
    <div className="chips picked">
      {FACETS.map((f) => {
        const value = view[f];
        if (value === undefined) return null;
        return (
          <button key={f} type="button" className="chip" aria-label={`${text(EX.without)}: ${name(f, value)}`} onClick={() => onPick(f, undefined)}>
            {name(f, value)}
            <Icon name="close" size={13} />
          </button>
        );
      })}
      <button type="button" className="text-button" onClick={onClear}>
        {text(EX.clear)}
      </button>
    </div>
  );
}
