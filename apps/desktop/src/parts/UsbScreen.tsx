import '../style-usb.css';
import { SCREEN, type UsbHost } from '@coff/sketch';
import { useEffect, useId, useRef } from 'react';
import { setRoom, useRoom } from '../code/cm-kept.ts';
import { useText } from '../store.ts';
import { USB } from '../texts-usb.ts';

/** The computer that a board writes to as a keyboard, and whose pointer it moves as a mouse. */
export function UsbScreen({ host }: { host: UsbHost }) {
  const text = useText();
  const { keys } = useRoom();
  const id = useId();
  const page = useRef<HTMLPreElement>(null);
  const layout = keys ?? 'us';
  useEffect(() => void (host.layout = layout), [host, layout]);
  useEffect(() => {
    const p = page.current;
    if (p) p.scrollTop = p.scrollHeight;
  }, [host.text]);
  const [x, y] = host.pointer;
  const fill = (words: string, ...values: (string | number)[]) => values.reduce<string>((s, v, i) => s.replace(values.length > 1 ? `{${i}}` : '{}', String(v)), words);
  const tuned = host.strokes.some((s) => s.media);
  return (
    <div className="usb-screen">
      {host.keyboard && (
        <pre className="usb-page" ref={page} tabIndex={0} aria-label={text(USB.page)}>
          {host.text ? (
            host.all ? <mark>{host.text}</mark> : <>{host.text.slice(0, host.caret)}<i className="usb-caret" aria-hidden />{host.text.slice(host.caret)}</>
          ) : (
            <em>{text(USB.empty)}</em>
          )}
        </pre>
      )}
      {host.mouse && (
        <figure>
          <svg viewBox={`0 0 ${SCREEN[0]} ${SCREEN[1]}`} role="img" aria-label={`${text(USB.screen)}. ${fill(text(USB.at), Math.round(x), Math.round(y))}`}>
            {host.lines.map((line, i) => (
              <polyline key={i} points={line.map((p) => p.join(',')).join(' ')} />
            ))}
            <path className="usb-arrow" d="M0 0 L0 62 L16 47 L27 72 L38 67 L27 43 L48 43 Z" transform={`translate(${x} ${y})`} />
          </svg>
          <figcaption>
            {fill(text(USB.clicks), host.clicks.left, host.clicks.right)}
            {host.wheel !== 0 && ` · ${fill(text(USB.wheel), host.wheel)}`}
          </figcaption>
        </figure>
      )}
      {host.strokes.length > 0 && (
        <ul aria-label={text(USB.strokes)}>
          {host.strokes.map((s, i) => (
            <li key={i}>
              <kbd>
                {text(s)}
                {s.times > 1 && <small>×{s.times}</small>}
              </kbd>
            </li>
          ))}
        </ul>
      )}
      {host.keyboard && (
        <div className="usb-state">
          {tuned && (
            <span>
              {text(USB.sound)}: {host.muted ? text(USB.muted) : `%${host.volume}`.replace(/^%(\d+)$/, text({ tr: '%$1', en: '$1%' }))} · {text(host.playing ? USB.playing : USB.stopped)}
            </span>
          )}
          <label htmlFor={id}>
            {text(USB.layout)}
            <select id={id} value={layout} onChange={(e) => setRoom({ keys: e.target.value as 'us' | 'tr' })}>
              <option value="us">{text(USB.us)}</option>
              <option value="tr">{text(USB.tr)}</option>
            </select>
          </label>
          <p>{text(USB.layoutHint)}</p>
        </div>
      )}
    </div>
  );
}
