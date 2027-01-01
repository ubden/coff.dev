import { memo, useContext, useLayoutEffect, useRef, useState } from 'react';
import { ALLOW_LM_STUDIO, allowOllama, systemHere } from '../assistant/connect.ts';
import { chat } from '../assistant/chat-desk.ts';
import { backOf, type Part, type Reply } from '../assistant/chat.ts';
import { detailsOf, touchedBy } from '../assistant/details.ts';
import { PROGRAMS } from '../assistant/settings.ts';
import { useSettings } from '../assistant/use.ts';
import { app, go, useApp, useText } from '../store.ts';
import { A, fill } from '../texts-assistant.ts';
import { C } from '../texts-chat.ts';
import { Command } from './AssistantModels.tsx';
import { Button } from './Button.tsx';
import { ChatCard } from './ChatCard.tsx';
import { ChatDesk, ChatWords, Code, Names } from './ChatWords.tsx';
import { Icon } from './Icon.tsx';

type ToolPart = Extract<Part, { kind: 'tool' }>;

/** One answer: its words, what was done for it, and the way back. `last`: nothing was asked after it. */
export const ChatReply = memo(function ChatReply({ reply, last, onOther }: { reply: Reply; last: boolean; onOther: () => void }) {
  const text = useText();
  const { parts, end, trouble } = reply;
  const cards = new Map(parts.flatMap((p) => (p.kind === 'card' ? [[p.id, p] as const] : [])));
  // A card says itself what became of it, unless the desk would not have it.
  const shown = parts.filter((p) => (p.kind === 'text' || p.kind === 'thinking' ? p.text.trim() : p.kind !== 'tool' || !cards.has(p.id) || (p.state === 'bad' && cards.get(p.id)!.answer !== 'gone')));
  return (
    <div className="chat-reply">
      {shown.map((p, i) => {
        if (p.kind === 'text') return <ChatWords key={i} text={p.text} live={!end && i === shown.length - 1} />;
        if (p.kind === 'tool') return <Did key={p.id} part={p} />;
        if (p.kind === 'card') return <ChatCard key={`card ${p.id}`} part={p} onOther={onOther} />;
        return (
          <details key={i} className="chat-did thought">
            <summary>
              <span>{text(C.thought)}</span>
            </summary>
            <p className="chat-thought">{p.text}</p>
          </details>
        );
      })}
      {trouble && <Trouble reply={reply} last={last} />}
      {last && (end === 'stopped' || end === 'rounds') && (
        <div className="chat-end">
          <span>{text(end === 'stopped' ? C.stopped : C.rounds)}</span>
          <Button icon="play" label={text(C.goOn)} onClick={() => void chat.again()} />
        </div>
      )}
      <Back reply={reply} />
    </div>
  );
});

/** Something the assistant did, in a line. It opens to what exactly. */
function Did({ part }: { part: ToolPart }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const items = useApp((s) => s.items);
  const { onShow } = useContext(ChatDesk);
  const [open, setOpen] = useState(false);
  const { state, line } = part;
  const details = state === 'runs' ? [] : detailsOf(part, items, lang);
  const icon = state === 'runs' ? 'pulse' : state === 'bad' ? 'warn' : part.name === 'write_circuit' || part.name === 'propose_repair' ? (details.some((d) => d.lines) || !details.length ? 'wire' : 'code') : part.name === 'write_chip' ? 'chip' : part.name === 'run_circuit' ? 'bolt' : 'good';
  const show = (yes: boolean) => {
    const there = new Set(app().history.now.items.map((p) => p.uid));
    const uids = touchedBy(part).filter((uid) => there.has(uid));
    if (uids.length) onShow(yes ? uids.map((uid) => ({ type: 'item', uid })) : []);
  };
  const head = (
    <>
      <Icon name={icon} size={16} />
      <span>{text(line)}</span>
    </>
  );
  if (!details.length) return <p className={`chat-did ${state}`}>{head}</p>;
  return (
    <details className={`chat-did ${state}`} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary onPointerEnter={() => show(true)} onPointerLeave={() => show(false)} onFocus={() => show(true)} onBlur={() => show(false)}>
        {head}
      </summary>
      {open &&
        details.map((d, i) => (
          <div key={i} className="chat-detail">
            {d.title && <h4>{text(d.title)}</h4>}
            {d.lines && (
              <ul>
                {d.lines.map((l, k) => (
                  <li key={k}><Names words={l} /></li>
                ))}
              </ul>
            )}
            {d.text !== undefined && <pre tabIndex={0}>{d.code ? <Code words={d.text} python={d.code === 'python'} /> : d.text}</pre>}
          </div>
        ))}
    </details>
  );
}

/** Takes back everything that an answer did. Asks before something else goes with it. */
function Back({ reply }: { reply: Reply }) {
  const text = useText();
  const back = useApp((s) => backOf(reply, s.history.now, s.id));
  const [asks, setAsks] = useState<boolean>();
  const said = useRef<HTMLParagraphElement>(null);
  const pressed = useRef(false);
  // The button is gone, so the cursor goes to the sentence at its place. A screen reader reads it then.
  useLayoutEffect(() => {
    if (pressed.current) said.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [back]);
  const take = () => {
    pressed.current = true;
    setAsks(undefined);
    chat.takeBack(reply.id);
  };
  if (!back) return null;
  if (back === 'done') return <p ref={said} className="chat-end quiet" tabIndex={-1}>{text(C.tookBack)}</p>;
  if (asks && back === 'mixed')
    return (
      <div className="chat-ask" role="alert">
        <p>{text(C.mixed)}</p>
        <div className="actions">
          <Button label={text(C.takeAll)} onClick={take} />
          <Button label={text(C.leaveIt)} autoFocus onClick={() => setAsks(false)} />
        </div>
      </div>
    );
  return (
    <div className="chat-end">
      <Button icon="undo" label={text(C.takeBack)} autoFocus={asks === false} onClick={() => (back === 'whole' ? take() : setAsks(true))} />
    </div>
  );
}

/** What went wrong, with the one thing that helps. */
function Trouble({ reply, last }: { reply: Reply; last: boolean }) {
  const text = useText();
  const { service, address } = useSettings();
  const { kind, text: says, detail } = reply.trouble!;
  const again = <Button look="main" icon="turn" label={text(C.again)} onClick={() => void chat.again()} />;
  const settings = <Button look="main" icon="to" label={text(C.toSettings)} onClick={() => go({ screen: 'assistant' })} />;
  const fresh = <Button look="main" icon="plus" label={text(C.fresh)} onClick={() => chat.fresh()} />;
  const ollama = service === 'local' && address.local !== PROGRAMS[1].address;
  const system = systemHere();
  return (
    <div className="chat-trouble" role="alert">
      <p>
        <Icon name="warn" />
        <span>{text(says)}</span>
      </p>
      {last && kind === 'cors' && (
        <>
          <p>{text(ollama ? { windows: A.allowOllamaWindows, mac: A.allowOllamaMac, linux: A.allowOllamaLinux }[system] : service === 'local' ? A.allowLmStudio : A.allowThere)}</p>
          <Command words={ollama ? allowOllama(system, location.origin) : service === 'local' ? ALLOW_LM_STUDIO : location.origin} />
        </>
      )}
      {detail && <p className="quiet chat-said">{text(fill(C.detail, detail))}</p>}
      {last && (
        <div className="actions">
          {kind === 'key' || kind === 'model' || kind === 'address' ? settings : kind === 'long' ? fresh : kind === 'refused' ? null : again}
          {(kind === 'key' || kind === 'model' || kind === 'address') && <Button icon="turn" label={text(C.again)} onClick={() => void chat.again()} />}
          {kind === 'other' && <Button icon="plus" label={text(C.fresh)} onClick={() => chat.fresh()} />}
        </div>
      )}
    </div>
  );
}
