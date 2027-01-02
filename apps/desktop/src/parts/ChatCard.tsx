import { useMemo } from 'react';
import { chat, useChat } from '../assistant/chat-desk.ts';
import type { Part } from '../assistant/chat.ts';
import { changesOf } from '../assistant/diff.ts';
import { useApp, useText } from '../store.ts';
import { fill } from '../texts-assistant.ts';
import { C } from '../texts-chat.ts';
import { Button } from './Button.tsx';
import { Names } from './ChatWords.tsx';
import { Icon } from './Icon.tsx';

type CardPart = Extract<Part, { kind: 'card' }>;

/** A plan, a repair or the way to a real board. The assistant waits for what the person says to it. */
export function ChatCard({ part, onOther }: { part: CardPart; onOther: () => void }) {
  const text = useText();
  const { card, answer } = part;
  const open = useChat((s) => s.card === part.id);
  const said = answer === 'gone' ? C.gone : answer && (answer.yes ? C.yes : C.no);
  return (
    <section className={`chat-card ${card.kind} ${open ? 'open' : ''}`} aria-label={text(C[card.kind])}>
      <p className="chat-card-kind">{text(C[card.kind])}</p>
      {card.title && <h3><Names words={card.title} /></h3>}
      {card.kind === 'plan' ? (
        <ol>
          {card.steps.map((s, i) => (
            <li key={i}>
              <strong>{s.title}</strong>
              {s.why && <p>{s.why}</p>}
              {!!s.parts?.length && <p className="quiet">{text(fill(C.planParts, s.parts.join(', ')))}</p>}
            </li>
          ))}
        </ol>
      ) : (
        <>
          <p><Names words={card.why} /></p>
          {card.kind === 'repair' && <Repair part={part} />}
          <Left card={card} />
          {card.kind === 'load' && <p className="quiet">{text(C.loadHint)}</p>}
        </>
      )}
      {open ? (
        <div className="actions">
          <Button look="main" icon="good" label={text({ plan: C.doIt, repair: C.apply, load: C.openLoad }[card.kind])} onClick={() => chat.answer({ yes: true })} />
          {card.kind === 'plan' && <Button label={text(C.change)} onClick={onOther} />}
          {card.kind !== 'plan' && <Button label={text(C.noThanks)} onClick={() => chat.answer({ yes: false })} />}
        </div>
      ) : (
        said && (
          <p className="chat-said">
            {text(said)}
            {answer !== 'gone' && !!answer?.words && !answer.yes && `: “${answer.words}”`}
          </p>
        )
      )}
    </section>
  );
}

/** What a repair would change, in words. */
function Repair({ part: { card, on } }: { part: CardPart }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const items = useApp((s) => s.items);
  const changes = useMemo(() => (card.kind === 'repair' ? changesOf(on, card.project, items, lang) : undefined), [card, on, items, lang]);
  if (card.kind !== 'repair' || !changes) return null;
  return (
    <>
      <ul className="chat-changes">
        {changes.lines.map((l, i) => (
          <li key={i} data-sign={l.sign}>
            <span><Names words={l.words} /></span>
          </li>
        ))}
      </ul>
      {changes.programs.map((p) => (
        <div key={p.name} className="chat-code">
          <p>{text(fill(C.program, p.name))}</p>
          <pre className="chat-diff" tabIndex={0}>
            {p.lines.map(([sign, words], i) => (
              <span key={i} data-sign={sign}>
                {sign !== ' ' && <span className="unseen">{`${text(sign === '-' ? C.goesAway : C.comes)}: `}</span>}
                {words || ' '}
                {'\n'}
              </span>
            ))}
          </pre>
        </div>
      ))}
    </>
  );
}

/** What the check finds wrong, now or after the repair. */
function Left({ card }: { card: Extract<CardPart['card'], { kind: 'repair' | 'load' }> }) {
  const text = useText();
  if (!card.left.length) return null;
  return (
    <div className="chat-left">
      <p>{text(card.kind === 'load' ? C.harm : C.left)}</p>
      <ul>
        {card.left.map((f, i) => (
          <li key={i}>
            <Icon name={f.level === 'danger' ? 'danger' : 'warn'} />
            {text(f.title)}
          </li>
        ))}
      </ul>
    </div>
  );
}
