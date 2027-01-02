import '../style-serial.css';
import { Lines, type Controller, type Sent } from '@coff/sketch';
import { useRef, useState } from 'react';
import { SPEEDS } from '../link.ts';
import type { Run } from '../run.ts';
import { hex, wordsOf } from '../signal.ts';
import { useText } from '../store.ts';
import { S } from '../texts-serial.ts';
import { T } from '../texts.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** What can follow a line, with the names that every serial monitor uses. */
const ENDS = { '': '', LF: '\n', CR: '\r', 'CR LF': '\r\n' } as const;
type EndName = keyof typeof ENDS;
/** What Ctrl+C sends in a terminal, and Ctrl+D. */
const BREAK = '\x03';
const AGAIN = '\x04';
/** The last lines that were sent, for the arrow keys. */
const sent: string[] = [];
const KEPT = 50;
/** The last choice holds for every board, as in the program from Arduino. */
let usual: EndName = 'LF';

/** Serial lines on which this board has written, besides the one to the computer. */
export const sentLines = (controller: Controller | undefined): Sent[] => (controller?.bus instanceof Lines ? controller.bus.sent : []);

/** Bytes as words, or as numbers when they are no words. */
export function asText(bytes: string): string {
  const list = Array.from(bytes, (c) => c.charCodeAt(0) & 255);
  // The oldest letter may be cut in two.
  const from = list.findIndex((b) => (b & 0xc0) !== 0x80);
  return wordsOf(list.slice(Math.max(0, from))) ?? list.map((b, i) => hex(b) + (i % 16 === 15 ? '\n' : ' ')).join('');
}

/** Chooses between the line to the computer and the others. */
export function LineChoice({ lines, value, onChoose, names }: { lines: readonly Sent[]; value: string; onChoose: (pin: string) => void; names: ReadonlyMap<string, string> }) {
  const text = useText();
  return (
    <select className="serial-line" aria-label={text(S.line)} title={text(S.line)} value={value} onChange={(e) => onChoose(e.target.value)}>
      <option value="">{text(S.usb)}</option>
      {lines.map(({ pin, to }) => (
        <option key={pin} value={pin}>
          {to.length ? `${pin} → ${to.map((uid) => names.get(uid)).join(', ')}` : pin}
        </option>
      ))}
    </select>
  );
}

/** What a line between a board and something else is. */
export function LineWords({ line: { pin, to, baud, into }, names }: { line: Sent; names: ReadonlyMap<string, string> }) {
  const text = useText();
  return (
    <p className="serial-note">
      {[to.length ? S.between : S.alone, into ? S.into : S.watch]
        .map(text)
        .join(' ')
        .replace('{pin}', pin)
        .replace('{to}', to.map((uid) => names.get(uid)).join(', '))
        .replace('{baud}', String(baud))
        .replace('{into}', into ?? '')}
    </p>
  );
}

/**
 * Writes to the program: the line, what ends it, and the speed of the monitor.
 * `python`: the board has a prompt of its own. `waits`: that prompt waits for a line now. `over`: writes to this line in place of the one to the computer.
 */
export function SerialSend({ controller, run, terminal = false, python = false, waits = false, over }: { controller: Controller; run?: Run | undefined; terminal?: boolean; python?: boolean; waits?: boolean; over?: Sent | undefined }) {
  const text = useText();
  const [line, setLine] = useState('');
  /** Place in `sent` that the arrow keys have reached, counted from the newest. */
  const [back, setBack] = useState(0);
  // A board that stood still because of a mistake goes on with what comes now.
  const give = (words: string, ending: string) => (over ? controller.sendOver(over.pin, words, ending) : controller.send(words, ending));
  const tell = (words: string, ending: string) => (run ? run.act(() => give(words, ending)) : give(words, ending));
  /** Words that the line could go on with, after Tab. */
  const [choices, setChoices] = useState<readonly string[]>([]);
  /** The line for which the board had nothing to add. Then the key goes on to the next button. */
  const plain = useRef('');
  const complete = (): boolean => {
    const found = line.trim() && line !== plain.current ? controller.goesOn(line) : undefined;
    if (!found) return false;
    if (found.line === line && !found.choices.length) plain.current = line;
    else setLine(found.line);
    setChoices(found.choices);
    return true;
  };
  const look = (to: number) => {
    setBack(to);
    setChoices([]);
    setLine(to ? sent[sent.length - to]! : '');
  };
  const [end, setEnd] = useState(usual);
  const [, chosen] = useState(0);
  // A board with USB of its own has no speed there: the number in Serial.begin means nothing.
  const { rate, window } = controller;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        tell(line, terminal ? '\n' : ENDS[end]);
        if (line && sent.at(-1) !== line) sent.push(line);
        if (sent.length > KEPT) sent.shift();
        look(0);
      }}
    >
      {!over && rate !== undefined && window !== undefined && window !== rate && (
        <p className="serial-note" role="status">
          <Icon name="warn" size={16} />
          {text(S.apart).replace('{program}', String(rate)).replace('{window}', String(window))}
        </p>
      )}
      {choices.length > 0 && (
        <p className="serial-choice" role="status">
          {choices.join('  ')}
        </p>
      )}
      <input
        value={line}
        autoCapitalize={python ? 'off' : undefined}
        spellCheck={python ? false : undefined}
        aria-label={text(T.monitorSend)}
        placeholder={text(waits ? S.prompt : T.monitorSend)}
        onChange={(e) => (setLine(e.target.value), setChoices([]))}
        onKeyDown={(e) => {
          const { selectionStart, selectionEnd } = e.currentTarget;
          const to = e.key === 'ArrowUp' ? Math.min(sent.length, back + 1) : e.key === 'ArrowDown' ? Math.max(0, back - 1) : back;
          if (to !== back) look(to);
          // With words marked it copies them, as everywhere.
          else if ((terminal || python) && e.ctrlKey && e.key === 'c' && selectionStart === selectionEnd) tell(BREAK, '');
          else if (python && e.ctrlKey && e.key === 'd' && !line) tell(AGAIN, '');
          else if (!python || e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.altKey || !complete()) return;
          e.preventDefault();
        }}
      />
      {(terminal || python) && <Button label="Ctrl+C" title={text(python ? S.breakPython : S.break)} onClick={() => tell(BREAK, '')} />}
      {!terminal && (
        <span className="serial-how">
          <select aria-label={text(S.end)} title={text(S.end)} value={end} onChange={(e) => setEnd((usual = e.target.value as EndName))}>
            {(Object.keys(ENDS) as EndName[]).map((name) => (
              <option key={name} value={name}>
                {name || text(S.none)}
              </option>
            ))}
          </select>
          {!over && rate !== undefined && (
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
