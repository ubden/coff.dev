import type { Text } from '@coff/catalog';
import { nameOf, withWire, type End, type Items, type Project } from '@coff/project';
import { useId, useState } from 'react';
import { edit, useText } from '../store.ts';
import { D } from '../texts-desk.ts';
import { Button } from './Button.tsx';

/** A wire from a pin without the mouse: the part and the pin it goes to are chosen from lists. */
export function PinWire({ project, items, from, names }: { project: Project; items: Items; from: End; names: ReadonlyMap<string, string> }) {
  const text = useText();
  const id = useId();
  const others = project.items.filter((p) => items.get(p.item)?.pins.length && (p.uid !== from[0] || items.get(p.item)!.pins.length > 1));
  const [to, setTo] = useState<string>();
  const [pin, setPin] = useState<string>();
  const [told, setTold] = useState<Text>();
  const target = others.find((p) => p.uid === to) ?? others.find((p) => p.uid !== from[0]) ?? others[0];
  const item = target && items.get(target.item);
  if (!target || !item) return null;
  const pins = item.pins.filter((p) => target.uid !== from[0] || p.id !== from[1]);
  const goal = pins.find((p) => p.id === pin) ?? pins[0]!;
  return (
    <details className="pin-wire">
      <summary>{text(D.wireTo)}</summary>
      <form
        className="fields"
        onSubmit={(e) => {
          e.preventDefault();
          const next = withWire(project, items, from, [target.uid, goal.id]);
          if (next !== project) edit(next);
          const name = `${names.get(target.uid) ?? text(nameOf(target, item))} ${goal.id}`;
          setTold(next === project ? D.joinedAlready : { tr: D.joined.tr.replace('{}', name), en: D.joined.en.replace('{}', name) });
        }}
      >
        <label htmlFor={`${id}part`}>
          <span>{text(D.toPart)}</span>
          <select id={`${id}part`} value={target.uid} onChange={(e) => (setTo(e.target.value), setPin(undefined), setTold(undefined))}>
            {others.map((p) => (
              <option key={p.uid} value={p.uid}>
                {names.get(p.uid) ?? text(nameOf(p, items.get(p.item)!))}
              </option>
            ))}
          </select>
        </label>
        <label htmlFor={`${id}pin`}>
          <span>{text(D.toPin)}</span>
          <select id={`${id}pin`} value={goal.id} onChange={(e) => (setPin(e.target.value), setTold(undefined))}>
            {pins.map((p) => (
              <option key={p.id}>{p.id}</option>
            ))}
          </select>
        </label>
        <Button type="submit" icon="wire" label={text(D.join)} />
        <p role="status" className="quiet">
          {told && text(told)}
        </p>
      </form>
    </details>
  );
}
