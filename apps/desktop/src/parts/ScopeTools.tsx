import { stepFrom, VOLT_STEPS, type Measured, type Scope, type ScopeChannel } from '@coff/project';
import { useRef, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import type { Sizes } from '../scope-layout.ts';
import type { SetScope } from '../scope-state.ts';
import { hertzText, secondsText, tidy, voltsText } from '../scope-units.ts';
import { useText } from '../store.ts';
import { SCOPE } from '../texts-scope.ts';
import { Icon } from './Icon.tsx';
import { useNumber, usePercent } from './numbers.ts';

interface HandleProps {
  /** `x`: moves to the sides, `y`: up and down. */
  way: 'x' | 'y';
  value: number;
  min: number;
  max: number;
  step: number;
  label: string;
  says: string;
  look: string;
  color?: string;
  onMove: (value: number, done: boolean) => void;
  children?: ReactNode;
}

/** Something on the screen that a finger, a mouse or the arrow keys can move. */
export function Handle({ way, value, min, max, step, label, says, look, color, onMove, children }: HandleProps) {
  const held = useRef(false);
  const fit = (v: number) => Number(Math.max(min, Math.min(max, Math.round(v / step) * step)).toFixed(6));
  const at = ((Math.max(min, Math.min(max, value)) - min) / (max - min)) * 100;
  const from = (e: PointerEvent<HTMLElement>) => {
    const box = e.currentTarget.parentElement!.getBoundingClientRect();
    return fit(min + (way === 'x' ? (e.clientX - box.left) / box.width : (box.bottom - e.clientY) / box.height) * (max - min));
  };
  const keys = (e: KeyboardEvent) => {
    const by = { ArrowRight: 1, ArrowUp: 1, ArrowLeft: -1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
    if (by === undefined && e.key !== 'Home' && e.key !== 'End') return;
    e.preventDefault();
    e.stopPropagation();
    onMove(by === undefined ? (e.key === 'Home' ? min : max) : fit(value + by * step * (e.shiftKey ? 10 : 1)), true);
  };
  return (
    <div
      role="slider"
      tabIndex={0}
      className={`scope-handle ${way} ${look}`}
      style={{ [way === 'x' ? 'left' : 'bottom']: `${at}%`, ...(color && { ['--lead' as string]: color }) }}
      aria-orientation={way === 'x' ? 'horizontal' : 'vertical'}
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={says}
      title={label}
      onKeyDown={keys}
      onPointerDown={(e) => {
        if (e.button) return;
        held.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => held.current && onMove(from(e), false)}
      onPointerUp={(e) => {
        if (held.current) onMove(from(e), true);
        held.current = false;
      }}
      onPointerCancel={() => (held.current = false)}
    >
      {children}
    </div>
  );
}

/** Volts for a box, the place of the line, and for a channel what stands in front of it. */
export function LineSettings({ sizes, shown, unit, channel, onSizes, onChannel }: { sizes: Sizes; /** What the screen uses now. */ shown: Required<Sizes>; unit: string; channel?: ScopeChannel; onSizes: (sizes: Sizes) => void; onChannel?: (channel: Pick<ScopeChannel, 'ac' | 'turned'>) => void }) {
  const text = useText();
  const number = useNumber();
  const shift = (by: number) => onSizes({ ...sizes, shift: Math.max(-8, Math.min(8, Math.round((shown.shift + by) * 2) / 2)) });
  return (
    <div className="line-settings">
      <span>{text(SCOPE.box)}</span>
      <div className="stepper" role="group" aria-label={text(SCOPE.box)}>
        <button type="button" className="button plain" aria-label={text(SCOPE.boxLess)} title={text(SCOPE.boxLess)} onClick={() => onSizes({ ...sizes, div: stepFrom(VOLT_STEPS, shown.div, -1) })}>
          <Icon name="minus" size={15} />
        </button>
        <button
          type="button"
          className="chip"
          aria-pressed={sizes.div === undefined}
          title={text(SCOPE.boxAuto)}
          onClick={() => {
            const { div: _, ...rest } = sizes;
            onSizes(sizes.div === undefined ? { ...rest, div: stepFrom(VOLT_STEPS, shown.div * 0.999, 1) } : rest);
          }}
        >
          {voltsText(shown.div, number).replace('V', unit)}
        </button>
        <button type="button" className="button plain" aria-label={text(SCOPE.boxMore)} title={text(SCOPE.boxMore)} onClick={() => onSizes({ ...sizes, div: stepFrom(VOLT_STEPS, shown.div, 1) })}>
          <Icon name="plus" size={15} />
        </button>
      </div>
      <span>{text(SCOPE.place)}</span>
      <div className="stepper" role="group" aria-label={text(SCOPE.place)}>
        <button type="button" className="button plain" aria-label={text(SCOPE.placeDown)} title={text(SCOPE.placeDown)} onClick={() => shift(-0.5)}>
          <Icon name="down" size={15} />
        </button>
        <button type="button" className="chip" aria-pressed={!sizes.shift} title={text(SCOPE.placeMiddle)} onClick={() => onSizes({ ...(sizes.div !== undefined && { div: sizes.div }) })}>
          {number(Math.round(shown.shift * 10) / 10)}
        </button>
        <button type="button" className="button plain" aria-label={text(SCOPE.placeUp)} title={text(SCOPE.placeUp)} onClick={() => shift(0.5)}>
          <Icon name="up" size={15} />
        </button>
      </div>
      {onChannel && (
        <div className="ways">
          <button type="button" className="chip" aria-pressed={!!channel?.ac} title={text(SCOPE.acHint)} onClick={() => onChannel({ ...(!channel?.ac && { ac: true }), ...(channel?.turned && { turned: true }) })}>
            {text(SCOPE.ac)}
          </button>
          <button type="button" className="chip" aria-pressed={!!channel?.turned} title={text(SCOPE.turnedHint)} onClick={() => onChannel({ ...(channel?.ac && { ac: true }), ...(!channel?.turned && { turned: true }) })}>
            {text(SCOPE.turned)}
          </button>
        </div>
      )}
    </div>
  );
}

/** A line of the screen with its name, for the bars and the table. */
export interface Named {
  of: number | 'math';
  letter: string;
  name: string;
  color: string;
  unit: string;
  /** Volts at the bottom and at the top of the screen. */
  low: number;
  high: number;
}

/** What lies between the cursors, in words. */
export function CursorBar({ scope, span, lines, set }: { scope: Scope; span: number; lines: readonly Named[]; set: SetScope }) {
  const text = useText();
  const number = useNumber();
  const cursors = scope.cursors ?? {};
  const { times, volts } = cursors;
  const line = lines.find((l) => l.of === cursors.of) ?? lines[0];
  const apart = times && Math.abs(times[1] - times[0]) * span;
  const at = (boxes: number) => (line ? line.low + ((boxes + 4) / 8) * (line.high - line.low) : 0);
  const change = (next: NonNullable<Scope['cursors']>) => set({ cursors: next });
  const { times: _t, ...noTimes } = cursors;
  const { volts: _v, ...noVolts } = cursors;
  return (
    <div className="scope-bar" role="group" aria-label={text(SCOPE.cursors)}>
      <div className="switch" role="group">
        <button type="button" aria-pressed={!!times} onClick={() => change(times ? noTimes : { ...cursors, times: [0.3, 0.6] })}>
          {text(SCOPE.cursorTimes)}
        </button>
        <button type="button" aria-pressed={!!volts} onClick={() => change(volts ? noVolts : { ...cursors, volts: [0, 2] })}>
          {text(SCOPE.cursorVolts)}
        </button>
      </div>
      {apart !== undefined && (
        <p>
          <b>{text(SCOPE.between).replace('{}', secondsText(apart, number))}</b>
          {apart > 0 && <span>{hertzText(1 / apart, number)}</span>}
        </p>
      )}
      {volts && lines.length > 1 && (
        <div className="switch" role="group" aria-label={text(SCOPE.cursorOf)}>
          {lines.map((l) => (
            <button key={l.of} type="button" aria-pressed={l.of === line?.of} aria-label={l.name} title={l.name} onClick={() => change({ ...cursors, of: l.of })}>
              {l.letter}
            </button>
          ))}
        </div>
      )}
      {volts && line && (
        <p>
          <b>{text(SCOPE.between).replace('{}', voltsText(Math.abs(at(volts[1]) - at(volts[0])), number).replace('V', line.unit))}</b>
          <span>{[...volts].sort((a, b) => a - b).map((v) => `${tidy(at(v), number)} ${line.unit}`).join(' … ')}</span>
        </p>
      )}
    </div>
  );
}

/** The measured values of every line on the screen. */
export function ValueTable({ rows }: { rows: readonly (Named & { now: Measured | undefined })[] }) {
  const text = useText();
  const number = useNumber();
  const percent = usePercent();
  return (
    <div className="scope-values" tabIndex={0} role="region" aria-label={text(SCOPE.values)}>
      <table>
        <caption>{text(SCOPE.valuesNote)}</caption>
        <thead>
          <tr>
            <th scope="col">{text(SCOPE.channel)}</th>
            {[SCOPE.least, SCOPE.most, SCOPE.mean, SCOPE.rms, SCOPE.height, SCOPE.hertz, SCOPE.duty].map((w) => (
              <th key={w.en} scope="col">
                {text(w)}
              </th>
            ))}
            <th scope="col" title={text(SCOPE.riseHint)}>
              {text(SCOPE.rise)}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ of, letter, name, color, unit, now }) => (
            <tr key={of}>
              <th scope="row" title={name}>
                <i style={{ background: color }} />
                {letter}
              </th>
              {([now?.low, now?.high, now?.mean, now?.rms, now?.height] as const).map((v, i) => (
                <td key={i}>{v === undefined ? '–' : `${tidy(v, number)} ${unit}`}</td>
              ))}
              <td>{now?.hertz ? hertzText(now.hertz, number) : '–'}</td>
              <td>{now?.duty !== undefined ? percent(now.duty) : '–'}</td>
              <td>{now?.rise && now.rise > 1e-10 ? secondsText(now.rise, number) : '–'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
