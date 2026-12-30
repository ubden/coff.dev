import { fromBytes, type Talk } from '@coff/sketch';
import { memo, useEffect, useRef, useState } from 'react';
import type { Run } from '../run.ts';
import { useText } from '../store.ts';
import '../style-talk.css';
import { TALK } from '../texts-talk.ts';
import { Button } from './Button.tsx';

/** How the terminal of this person is set up. */
interface Setup {
  /** What goes behind everything that is sent. */
  end: string;
  /** One letter or word for each quick button. */
  quick: string[];
}

const KEY = 'coff.phone-talk';
const COUNT = 6;
const LONGEST = 20;
/** Letters that nearly every robot car understands: forward, back, left, right, stop. */
const FIRST: Setup = { end: '', quick: ['F', 'B', 'L', 'R', 'S', ''] };
const ENDS = [
  ['', TALK.endNone],
  ['\n', TALK.endLine],
  ['\r\n', TALK.endBoth],
] as const;

function remembered(): Setup {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Setup> | null;
    const end = ENDS.some(([e]) => e === saved?.end) ? saved!.end! : FIRST.end;
    const quick = Array.isArray(saved?.quick) ? saved.quick : FIRST.quick;
    return { end, quick: Array.from({ length: COUNT }, (_, i) => String(quick[i] ?? '').slice(0, LONGEST)) };
  } catch {
    return FIRST;
  }
}
function remember(setup: Setup): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(setup));
  } catch {
    // Without a place to keep them the buttons still work until the window closes.
  }
}

/** The Bluetooth terminal of the phone. `uid`: only what belongs to this board or part. */
export function PhoneTalk({ run, uid }: { run: Run; uid?: string }) {
  const text = useText();
  const [setup, setSetup] = useState(remembered);
  const change = (part: Partial<Setup>) => {
    const next = { ...setup, ...part };
    setSetup(next);
    remember(next);
  };
  const talks = run.talks.filter((t) => uid === undefined || t.uid === uid);
  if (!talks.length) return null;
  return (
    <section className="now">
      <h3>{text(TALK.title)}</h3>
      {talks.map(({ uid, talk }, i) => (
        <Terminal key={`${uid} ${i}`} run={run} talk={talk} setup={setup} change={change} />
      ))}
    </section>
  );
}

/** One thing that the phone can reach, and the words once it is connected. */
function Terminal({ run, talk, setup, change }: { run: Run; talk: Talk; setup: Setup; change: (part: Partial<Setup>) => void }) {
  const text = useText();
  const [line, setLine] = useState('');
  const [changing, setChanging] = useState(false);
  const send = (words: string) => run.act(() => talk.send(words + setup.end));
  const quick = setup.quick.filter((q) => q);
  return (
    <div className="talk">
      <header>
        <strong>{fromBytes(talk.name())}</strong>
        <Button icon={talk.on ? 'close' : 'link'} look={talk.on ? 'soft' : 'main'} label={text(talk.on ? TALK.leave : TALK.connect)} aria-label={`${text(talk.on ? TALK.leave : TALK.connect)}: ${fromBytes(talk.name())}`} onClick={() => run.act(() => talk.connect(!talk.on))} />
      </header>
      {talk.on && (
        <>
          <Said talk={talk} version={talk.version} />
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!line && !setup.end) return;
              send(line);
              setLine('');
            }}
          >
            <input value={line} aria-label={text(TALK.words)} placeholder={text(TALK.words)} autoComplete="off" onChange={(e) => setLine(e.target.value)} />
            <button type="submit" className="button soft">
              <span>{text(TALK.send)}</span>
            </button>
          </form>
          <label className="talk-end">
            {text(TALK.end)}
            <select value={setup.end} onChange={(e) => change({ end: e.target.value })}>
              {ENDS.map(([end, name]) => (
                <option key={end} value={end}>
                  {text(name)}
                </option>
              ))}
            </select>
          </label>
          {changing ? (
            <>
              <p className="quiet">{text(TALK.hint)}</p>
              <div className="talk-quick" role="group" aria-label={text(TALK.change)}>
                {setup.quick.map((q, i) => (
                  <input key={i} value={q} maxLength={LONGEST} aria-label={`${text(TALK.button)} ${i + 1}`} autoComplete="off" onChange={(e) => change({ quick: setup.quick.map((old, n) => (n === i ? e.target.value : old)) })} />
                ))}
              </div>
            </>
          ) : (
            quick.length > 0 && (
              <div className="talk-quick" role="group" aria-label={text(TALK.quick)}>
                {quick.map((q, i) => (
                  <button key={i} type="button" className="press" title={q} onClick={() => send(q)}>
                    {q}
                  </button>
                ))}
              </div>
            )
          )}
          <Button label={text(changing ? TALK.done : TALK.change)} aria-expanded={changing} onClick={() => setChanging(!changing)} />
        </>
      )}
    </div>
  );
}

/** Lines that are shown at most. The older ones are far up and only cost time. */
const SHOWN = 60;
/** Words without the line end behind them. A sign stands for a line that is empty. */
const tidy = (words: string): string => words.replace(/\r\n?/g, '\n').replace(/\n$/, '') || '↵';

/** What was said, like messages on a phone. It is only drawn again when something new came. */
const Said = memo(function Said({ talk, version }: { talk: Talk; version: number }) {
  const text = useText();
  const paper = useRef<HTMLDivElement>(null);
  const low = useRef(true);
  useEffect(() => {
    const p = paper.current;
    if (p && low.current) p.scrollTop = p.scrollHeight;
  }, [version]);
  return (
    <div
      ref={paper}
      className="talk-paper"
      role="log"
      // A sensor that reports every second would keep a screen reader talking.
      aria-live="off"
      aria-label={text(TALK.said)}
      tabIndex={0}
      onScroll={(e) => {
        const p = e.currentTarget;
        low.current = p.scrollTop + p.clientHeight > p.scrollHeight - 24;
      }}
    >
      {talk.said.length ? (
        <ol>
          {talk.said.slice(-SHOWN).map(({ mine, words }, i) => (
            <li key={i} className={mine ? 'mine' : ''}>
              {mine && <span className="talk-unseen">{text(TALK.mine)} </span>}
              {tidy(mine ? words : fromBytes(words))}
            </li>
          ))}
        </ol>
      ) : (
        <p>{text(TALK.nothing)}</p>
      )}
    </div>
  );
});
