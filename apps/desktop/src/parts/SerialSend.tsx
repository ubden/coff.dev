import '../style-serial.css';
import { Lines, type Controller, type Sent } from '@coff/sketch';
import { useState } from 'react';
import { SPEEDS } from '../link.ts';
import { hex, wordsOf } from '../signal.ts';
import { useText } from '../store.ts';
import { S } from '../texts-serial.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** What can follow a line, with the names that every serial monitor uses. */
const ENDS = { '': '', LF: '\n', CR: '\r', 'CR LF': '\r\n' } as const;
type EndName = keyof typeof ENDS;
/** What Ctrl+C sends in a terminal. */
const BREAK = '\x03';
/** The last choice holds for every board, as in the program from Arduino. */
let usual: EndName = 'LF';

/** Serial lines on which this board has written to other boards. */
export const sentLines = (controller: Controller | undefined): Sent[] => (controller?.bus instanceof Lines ? controller.bus.sent : []);

/** Bytes as words, or as numbers when they are no words. */
export function asText(bytes: string): string {
  const list = Array.from(bytes, (c) => c.charCodeAt(0) & 255);
  // The oldest letter may be cut in two.
  const from = list.findIndex((b) => (b & 0xc0) !== 0x80);
  return wordsOf(list.slice(Math.max(0, from))) ?? list.map((b, i) => hex(b) + (i % 16 === 15 ? '\n' : ' ')).join('');
}

/** Chooses between the line to the computer and those to other boards. */
export function LineChoice({ lines, value, onChoose, names }: { lines: readonly Sent[]; value: string; onChoose: (pin: string) => void; names: ReadonlyMap<string, string> }) {
  const text = useText();
  return (
    <select className="serial-line" aria-label={text(S.line)} title={text(S.line)} value={value} onChange={(e) => onChoose(e.target.value)}>
      <option value="">{text(S.usb)}</option>
      {lines.map(({ pin, to }) => (
        <option key={pin} value={pin}>
          {pin} → {to.map((uid) => names.get(uid)).join(', ')}
        </option>
      ))}
    </select>
  );
}

/** What a line between two boards is. */
export function LineWords({ line: { pin, to, baud }, names }: { line: Sent; names: ReadonlyMap<string, string> }) {
  const text = useText();
  return (
    <p className="serial-note">
      {text(S.between)
        .replace('{pin}', pin)
        .replace('{to}', to.map((uid) => names.get(uid)).join(', '))
        .replace('{baud}', String(baud))}
    </p>
  );
}

/** Writes to the program: the line, what ends it, and the speed of the monitor. */
export function SerialSend({ controller, terminal = false }: { controller: Controller; terminal?: boolean }) {
  const text = useText();
  const [line, setLine] = useState('');
  const [end, setEnd] = useState(usual);
  const [, chosen] = useState(0);
  // A board with USB of its own has no speed there: the number in Serial.begin means nothing.
  const { rate, window } = controller;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        controller.send(line, terminal ? '\n' : ENDS[end]);
        setLine('');
      }}
    >
      {rate !== undefined && window !== undefined && window !== rate && (
        <p className="serial-note" role="status">
          <Icon name="warn" size={16} />
          {text(S.apart).replace('{program}', String(rate)).replace('{window}', String(window))}
        </p>
      )}
      <input
        value={line}
        aria-label={text(T.monitorSend)}
        placeholder={text(T.monitorSend)}
        onChange={(e) => setLine(e.target.value)}
        onKeyDown={(e) => {
          // With words marked it copies them, as everywhere.
          if (!terminal || !e.ctrlKey || e.key !== 'c' || e.currentTarget.selectionStart !== e.currentTarget.selectionEnd) return;
          e.preventDefault();
          controller.send(BREAK, '');
        }}
      />
      {terminal && <Button label="Ctrl+C" title={text(S.break)} onClick={() => controller.send(BREAK, '')} />}
      {!terminal && (
        <span className="serial-how">
          <select aria-label={text(S.end)} title={text(S.end)} value={end} onChange={(e) => setEnd((usual = e.target.value as EndName))}>
            {(Object.keys(ENDS) as EndName[]).map((name) => (
              <option key={name} value={name}>
                {name || text(S.none)}
              </option>
            ))}
          </select>
          {rate !== undefined && (
            <select
              aria-label={text(S.speed)}
              title={text(S.speed)}
              value={window ?? ''}
              onChange={(e) => {
                controller.window = e.target.value ? Number(e.target.value) : undefined;
                chosen((n) => n + 1);
              }}
            >
              <option value="">{text(S.follow).replace('{}', String(rate))}</option>
              {SPEEDS.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          )}
        </span>
      )}
    </form>
  );
}
