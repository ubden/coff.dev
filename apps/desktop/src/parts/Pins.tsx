import { LIMITS, limitOf, type Item, type LimitName, type Pin, type Prop, type PropValues } from '@coff/catalog';
import { Fragment } from 'react';
import { useApp, useText } from '../store.ts';
import { FUNCTION_HELP, PIN_KIND, T } from '../texts.ts';
import { Icon } from './Icon.tsx';
import { Linked } from './Linked.tsx';

export function useNumber(): (n: number) => string {
  const lang = useApp((s) => s.lang);
  return (n) => n.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { maximumFractionDigits: 3 });
}

/** A share as the language writes it: %25 or 25%. */
export function usePercent(): (share: number) => string {
  const lang = useApp((s) => s.lang);
  return (share) => share.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US', { style: 'percent' });
}

/** A number with its unit. Memory is written the way it stands on the box. */
export function useAmount(): (value: number, unit: string) => string {
  const number = useNumber();
  return (value, unit) => {
    if (unit !== 'KB' || value < 1024) return `${number(value)} ${unit}`;
    return value < 1024 ** 2 ? `${number(value / 1024)} MB` : `${number(value / 1024 ** 2)} GB`;
  };
}

/** Everything about one pin: first what it is for, then the technical part. */
export function PinFacts({ item, pin, uid }: { item: Item; pin: Pin; uid: string }) {
  const text = useText();
  const number = useNumber();
  const known = (pin.functions ?? []).flatMap((f) => {
    const help = FUNCTION_HELP.find(([re]) => re.test(f))?.[1];
    return help ? [{ f, help }] : [];
  });
  const plain = [...new Map(known.map((k) => [k.help.en, k])).values()];
  const io = pin.kind === 'io' || pin.kind === 'input' || pin.kind === 'output';
  const limits = (io ? ['logicVolts', 'ioVoltsMax', 'ioMilliampsSafe', 'ioMilliampsUp', 'ioMilliampsMax', ...(known.some((k) => k.f.startsWith('ADC')) ? ['adcVoltsMax'] : [])] : pin.kind === 'rail' ? ['railMilliampsMax'] : pin.kind === 'supply' ? ['supplyVoltsMin', 'supplyVoltsMax'] : []) as LimitName[];
  return (
    <>
      <p className="lead">
        {text(PIN_KIND[pin.kind])}
        {pin.volts !== undefined && ` · ${number(pin.volts)} V`}
        {pin.adjustable && ` · ${text(T.adjustable)}`}
      </p>
      {pin.notes?.map((n) => (
        <p key={n.text.en} className={`note ${n.level}`}>
          <Icon name={n.level === 'danger' ? 'danger' : n.level === 'caution' ? 'warn' : 'info'} />
          <span>
            <Linked words={n.text} uid={uid} />
          </span>
        </p>
      ))}
      {plain.length > 0 && (
        <ul className="jobs">
          {plain.map(({ f, help }) => (
            <li key={f}>
              <code>{f}</code> {text(help)}
            </li>
          ))}
        </ul>
      )}
      <details>
        <summary>{text(T.details)}</summary>
        {!!pin.functions?.length && <p className="tags">{pin.functions.map((f) => <code key={f}>{f}</code>)}</p>}
        <LimitTable item={item} only={limits} pin={pin} />
      </details>
    </>
  );
}

export function LimitTable({ item, only, pin, props }: { item: Item; only?: LimitName[]; pin?: Pin; props?: PropValues | undefined }) {
  const text = useText();
  const amount = useAmount();
  const rows = (only ?? (Object.keys(LIMITS) as LimitName[])).flatMap((name) => {
    const limit = limitOf(item, name, { ...(pin && { pin }), props });
    return limit ? [{ name, limit, info: LIMITS[name] }] : [];
  });
  if (!rows.length) return null;
  return (
    <dl className="limits">
      {rows.map(({ name, limit, info }) => {
        const source = item.sources.find((s) => s.id === limit.source);
        return (
          <Fragment key={name}>
            <dt title={text(info.plain)}>{text(info.label)}</dt>
            <dd>
              <strong>{amount(limit.value, info.unit)}</strong>
              {limit.when && <span>{text(limit.when)}</span>}
              {source && (
                <a href={source.url} target="_blank" rel="noreferrer" title={source.title}>
                  {limit.where ?? source.title}
                </a>
              )}
            </dd>
          </Fragment>
        );
      })}
    </dl>
  );
}

export function PropFields({ props, values, onChange }: { props: Record<string, Prop>; values: PropValues; onChange: (name: string, value: string | number) => void }) {
  const text = useText();
  return (
    <div className="fields">
      {Object.entries(props).map(([name, p]) => (
        <label key={name}>
          <span>
            {text(p.label)}
            {p.type === 'number' && ` (${p.unit})`}
          </span>
          {p.type === 'choice' ? (
            <select value={String(values[name] ?? p.default)} onChange={(e) => onChange(name, e.target.value)}>
              {p.options.map((o) => (
                <option key={o.value} value={o.value}>
                  {text(o.label)}
                </option>
              ))}
            </select>
          ) : (
            <input
              key={`${name}${values[name] ?? p.default}`}
              type="number"
              min={p.min}
              max={p.max}
              step="any"
              defaultValue={Number(values[name] ?? p.default)}
              onBlur={(e) => {
                const now = Number(values[name] ?? p.default);
                const typed = e.target.valueAsNumber;
                const next = Number.isFinite(typed) ? Math.max(p.min, Math.min(p.max, typed)) : now;
                e.target.value = String(next);
                if (next !== now) onChange(name, next);
              }}
              onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
            />
          )}
        </label>
      ))}
    </div>
  );
}
