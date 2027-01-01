import { FEATURES, isFeatureName, LIMITS, pinCounts, RADIOS, titleOf, USB_SOCKETS, type Item, type LimitName } from '@coff/catalog';
import { useState } from 'react';
import { entries } from 'virtual:catalogue';
import { Button } from '../parts/Button.tsx';
import { useAmount } from '../parts/Pins.tsx';
import { useNumber } from '../parts/numbers.ts';
import { Thumb } from '../parts/Thumb.tsx';
import { go, routeHash, useApp, useBoards, useText } from '../store.ts';
import { COMPARE, FIT, T } from '../texts.ts';

const MOST = 4;
/** Shown when somebody opens the page without having chosen boards. */
export const FIRST_BOARDS = ['arduino/uno-r3', 'espressif/esp32-devkitc-v4', 'raspberry-pi/pico'];

interface Row {
  label: string;
  plain?: string;
  /** What stands in the cell. `null`: nobody has confirmed a value. */
  of: (item: Item) => string | null;
}

export function CompareScreen({ ids }: { ids: string[] }) {
  const text = useText();
  const number = useNumber();
  const amount = useAmount();
  const lang = useApp((s) => s.lang);
  const items = useApp((s) => s.items);
  useBoards();
  const [onlyDifferent, setOnlyDifferent] = useState(false);

  const boards = entries.filter((e) => e.kind === 'board').sort((a, b) => a.name.localeCompare(b.name, lang));
  const known = ids.filter((id) => boards.some((b) => b.id === id));
  const show = (next: string[]) => go({ screen: 'compare', ids: next });
  const cards = known.flatMap((id) => items.get(id) ?? []);

  const limit = (name: LimitName): Row => ({
    label: text(LIMITS[name].label),
    plain: text(LIMITS[name].plain),
    of: (i) => (i.limits[name] ? amount(i.limits[name].value, LIMITS[name].unit) : null),
  });
  const having = (i: Item, names: readonly string[], yes: boolean): string[] => (i.features ?? []).filter((f) => names.includes(f.what) === yes).map((f) => (isFeatureName(f.what) ? text(FEATURES[f.what]) : f.what));
  const list = (i: Item, words: string[]): string | null => (words.length ? words.join(', ') : i.features ? text(COMPARE.none) : null);
  const count = (label: string, plain: string, name: keyof ReturnType<typeof pinCounts>): Row => ({ label, plain, of: (i) => number(pinCounts(i)[name]) });

  const groups: { title: string; rows: Row[] }[] = [
    {
      title: text(COMPARE.program),
      rows: [
        { label: text(COMPARE.chip), of: (i) => i.chip ?? null },
        { label: text(COMPARE.radio), plain: text(COMPARE.radioPlain), of: (i) => list(i, having(i, RADIOS, true)) },
        limit('clockMegahertz'),
        { ...limit('flashKilobytes'), of: (i) => (i.limits.flashKilobytes ? amount(i.limits.flashKilobytes.value, 'KB') : i.limits.ramKilobytes ? text(COMPARE.card) : null) },
        limit('ramKilobytes'),
        limit('psramKilobytes'),
      ],
    },
    {
      title: text(T.pins),
      rows: [
        count(text(COMPARE.digital), text(COMPARE.digitalPlain), 'digital'),
        count(text(COMPARE.analog), text(COMPARE.analogPlain), 'analog'),
        count(text(COMPARE.pwm), text(COMPARE.pwmPlain), 'pwm'),
        count(text(COMPARE.touch), text(COMPARE.touchPlain), 'touch'),
        count(text(COMPARE.dac), text(COMPARE.dacPlain), 'dac'),
        limit('logicVolts'),
        limit('ioVoltsMax'),
        limit('ioMilliampsSafe'),
        { ...limit('adcVoltsMax'), of: (i) => (pinCounts(i).analog ? limit('adcVoltsMax').of(i) : text(COMPARE.none)) },
      ],
    },
    {
      title: text(COMPARE.around),
      rows: [
        { label: text(COMPARE.usb), of: (i) => list(i, having(i, USB_SOCKETS, true)) },
        { label: text(COMPARE.extras), of: (i) => list(i, having(i, [...RADIOS, ...USB_SOCKETS], false)) },
        { label: text(COMPARE.size), of: (i) => `${number(i.size[0])} × ${number(i.size[1])} mm` },
      ],
    },
  ];
  const shown = groups.map((g) => ({ ...g, rows: g.rows.filter((r) => !onlyDifferent || new Set(cards.map(r.of)).size > 1) })).filter((g) => g.rows.length);

  const options = (keep?: string) =>
    boards
      .filter((b) => b.id === keep || !known.includes(b.id))
      .map((b) => (
        <option key={b.id} value={b.id}>
          {text(titleOf(b))}
        </option>
      ));

  return (
    <div className="page wide">
      <header className="page-head">
        <h1>{text(COMPARE.all)}</h1>
        <label className="check">
          <input type="checkbox" checked={onlyDifferent} onChange={(e) => setOnlyDifferent(e.target.checked)} />
          {text(COMPARE.onlyDifferent)}
        </label>
      </header>
      <div className="compare" tabIndex={0} role="region" aria-label={text(COMPARE.all)}>
        <table>
          <thead>
            <tr>
              <td />
              {known.map((id, at) => (
                <th key={id} scope="col">
                  <a href={routeHash({ screen: 'item', id })} aria-label={boards.find((b) => b.id === id)?.name}>
                    <Thumb id={id} width={170} height={150} />
                  </a>
                  <span>
                    <select value={id} aria-label={text(COMPARE.change)} onChange={(e) => show(known.with(at, e.target.value))}>
                      {options(id)}
                    </select>
                    {known.length > 1 && <Button look="plain" icon="close" label={text(COMPARE.drop)} onClick={() => show(known.filter((k) => k !== id))} />}
                  </span>
                </th>
              ))}
              {known.length < MOST && (
                <th scope="col" className="more">
                  <select value="" aria-label={text(COMPARE.add)} onChange={(e) => show([...known, e.target.value])}>
                    <option value="" disabled>
                      {text(COMPARE.add)}
                    </option>
                    {options()}
                  </select>
                </th>
              )}
            </tr>
          </thead>
          {cards.length === known.length &&
            shown.map((g) => (
              <tbody key={g.title}>
                <tr>
                  <th scope="rowgroup" colSpan={known.length + 1} className="group">
                    {g.title}
                  </th>
                </tr>
                {g.rows.map((r) => (
                  <tr key={r.label}>
                    <th scope="row">
                      {r.label}
                      {r.plain && <small>{r.plain}</small>}
                    </th>
                    {cards.map((i) => {
                      const value = r.of(i);
                      return (
                        <td key={i.id} className={value === null ? 'quiet' : undefined}>
                          {value ?? text(FIT.unknown)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
        </table>
      </div>
      <p className="quiet">{text(COMPARE.note)}</p>
    </div>
  );
}
