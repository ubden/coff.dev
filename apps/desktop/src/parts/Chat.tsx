import type { Target } from '@coff/canvas';
import type { Role } from '@coff/assistant';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { chat, sendsTo, useChat, useMissing } from '../assistant/chat-desk.ts';
import { chatText, MOST_PHOTOS, type ChatState } from '../assistant/chat.ts';
import { finderOn } from '../assistant/names.ts';
import { addressOf, picturesIn } from '../assistant/photo.ts';
import { inCloud, isHere, isPaid, ROLES } from '../assistant/settings.ts';
import { useSettings } from '../assistant/use.ts';
import { routeHash, useApp, useText } from '../store.ts';
import { A, fill } from '../texts-assistant.ts';
import { C } from '../texts-chat.ts';
import { T } from '../texts.ts';
import { Button, CopyButton } from './Button.tsx';
import { ChatField, takePhotos } from './ChatField.tsx';
import { ChatReply } from './ChatReply.tsx';
import { ChatStart } from './ChatStart.tsx';
import { ChatDesk } from './ChatWords.tsx';
import { Icon } from './Icon.tsx';

const NAMES = { claude: 'Claude', openai: 'OpenAI' } as const;
/** Pixels from the end in which somebody still reads the end. */
const LOW = 48;

/** The conversation beside the desk. `onShow` marks things in the drawing, `onBuilt` is called when something new stands there. */
export function Chat({ picked, onShow, onBuilt }: { picked: string | undefined; onShow: (targets: Target[]) => void; onBuilt: () => void }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const project = useApp((s) => s.history.now);
  const items = useApp((s) => s.items);
  const now = useChat((s) => s);
  const { entries, busy, card } = now;
  const missing = useMissing();
  const paper = useRef<HTMLDivElement>(null);
  const low = useRef(true);
  const [below, setBelow] = useState(false);
  const [says, setSays] = useState<string>();
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);

  // Whoever scrolled up stays there. Everybody else follows the text.
  useLayoutEffect(() => {
    const p = paper.current;
    if (!p) return;
    if (low.current) p.scrollTop = p.scrollHeight;
    setBelow(!low.current && p.scrollHeight - p.scrollTop - p.clientHeight > LOW);
  }, [entries, card]);
  // The end stays in sight when the panel gets smaller.
  useEffect(() => {
    const p = paper.current!;
    const size = new ResizeObserver(() => low.current && (p.scrollTop = p.scrollHeight));
    size.observe(p);
    return () => size.disconnect();
  }, []);
  // A button can be gone once it was pressed. The cursor stays in the conversation then.
  const inside = useRef(false);
  useLayoutEffect(() => {
    if (inside.current && document.activeElement === document.body) paper.current?.focus({ preventScroll: true });
  });
  const toEnd = () => {
    low.current = true;
    setBelow(false);
    paper.current?.scrollTo({ top: paper.current.scrollHeight });
  };

  // New parts can stand outside of what is shown.
  const count = project.items.length;
  const before = useRef(count);
  useEffect(() => {
    if (busy && count > before.current) onBuilt();
    before.current = count;
  }, [count]);

  const show = useRef(onShow);
  show.current = onShow;
  const mark = useCallback((targets: Target[]) => show.current(targets), []);
  const find = useMemo(() => finderOn(project, items, lang), [project, items, lang]);
  const around = useMemo(() => ({ find, onShow: mark, picked }), [find, mark, picked]);
  const other = useCallback(() => chat.now.card !== undefined && chat.show(true), []);

  const add = async (files: File[]) => {
    if (!files.length) return;
    const came = await takePhotos(files);
    setSays(came === 'none' ? text(C.noPicture) : came === 'many' ? text(fill(C.manyPhotos, String(MOST_PHOTOS))) : undefined);
  };
  const photo = () => {
    if (!chat.now.draft.trim()) chat.suggest(text(C.photoText), 'build');
    picker.current?.click();
  };
  const begun = entries.length > 0;
  const asks = card === undefined ? undefined : entries.flatMap((e) => (e.kind === 'reply' ? e.parts : [])).find((p) => p.kind === 'card' && p.id === card);
  const files = (e: React.DragEvent) => e.dataTransfer.types.includes('Files');
  return (
    <section
      className="chat"
      aria-label={text(C.title)}
      onFocus={() => (inside.current = true)}
      onBlur={() => (inside.current = false)}
      onDragOver={(e) => files(e) && (e.preventDefault(), e.stopPropagation(), setOver(true))}
      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && setOver(false)}
      onDrop={(e) => {
        if (!files(e)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(false);
        const pictures = picturesIn(e.dataTransfer.files);
        if (pictures.length) void add(pictures);
        else setSays(text(C.noPicture));
      }}
    >
      <Head now={now} begun={begun} />
      <div
        ref={paper}
        className="chat-paper"
        role="log"
        aria-live="off"
        aria-label={text(C.log)}
        tabIndex={0}
        onScroll={(e) => {
          const p = e.currentTarget;
          low.current = p.scrollHeight - p.scrollTop - p.clientHeight < LOW;
          if (low.current) setBelow(false);
        }}
      >
        {!begun && <ChatStart project={project} items={items} onPhoto={photo} />}
        <ChatDesk value={around}>
          {entries.map((e, i) =>
            e.kind === 'question' ? (
              <div key={e.id} className="chat-question">
                <span className="unseen">{`${text(C.you)}: `}</span>
                {e.photos.length > 0 && (
                  <div className="chat-photos">
                    {e.photos.map((p, k) => (
                      <img key={k} src={addressOf(p)} alt={text(C.photo)} />
                    ))}
                  </div>
                )}
                {e.text}
              </div>
            ) : e.kind === 'line' ? (
              <p key={e.id} className="chat-line">
                <span>{text(fill(C.newRole, text(A[e.role])))}</span>
              </p>
            ) : (
              <ChatReply key={e.id} reply={e} last={i === entries.length - 1} onOther={other} />
            ),
          )}
        </ChatDesk>
        <Doing now={now} />
        {!busy && <Tokens usage={now.usage} />}
      </div>
      {below && (
        <button type="button" className="chat-down" onClick={toEnd}>
          <Icon name="back" size={16} />
          {text(card === undefined ? C.down : C.waitsForYou)}
        </button>
      )}
      <div className="chat-foot">
        <Goes sentTo={now.sentTo} missing={!!missing} />
        <ChatField asks={asks?.kind === 'card' ? asks.card.kind : undefined} off={!!missing} onSend={toEnd} says={says} onSays={setSays} picker={picker} onFiles={(f) => void add(f)} />
      </div>
      {over && <div className="chat-drop">{text(C.dropHere)}</div>}
    </section>
  );
}

/** Who answers, and as what. */
function Head({ now, begun }: { now: ChatState; begun: boolean }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { service, model } = useSettings();
  const close = () => {
    chat.show(false);
    // The cursor goes where the chat can be opened again.
    document.querySelector<HTMLElement>('.chat-toggle')?.focus();
  };
  return (
    <header className="chat-head">
      <select aria-label={text(C.role)} title={text(C.role)} value={now.role} onChange={(e) => chat.turnTo(e.target.value as Role)}>
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {text(A[r])}
          </option>
        ))}
      </select>
      <a href={routeHash({ screen: 'assistant' })} title={text(C.settings)}>
        {model[service] || (isPaid(service) ? NAMES[service as 'claude' | 'openai'] : text(A.model))}
      </a>
      {begun && <CopyButton plain label={text(C.copyAll)} words={() => chatText(now.entries, lang, { you: C.you, assistant: C.title, roles: A })} />}
      {begun && <Button look="plain" icon="plus" label={text(C.fresh)} onClick={() => chat.fresh()} />}
      <Button look="plain" icon="close" label={text(T.close)} onClick={close} />
    </header>
  );
}

function Tokens({ usage: { fresh, cached, answered } }: { usage: ChatState['usage'] }) {
  const text = useText();
  const lang = useApp((s) => s.lang);
  const { service } = useSettings();
  const all = fresh + cached + answered;
  if (!all) return null;
  const n = (x: number) => x.toLocaleString(lang === 'tr' ? 'tr-TR' : 'en-US');
  const whole = [fresh, cached, answered].reduce((t, x) => t.replace('{}', n(x)), text(C.tokensOf));
  return (
    <details className="chat-tokens">
      <summary>{text(all < 10_000 ? C.tokens : C.manyTokens).replace('{}', n(all < 10_000 ? all : Math.round(all / (all < 100_000 ? 100 : 1000)) / (all < 100_000 ? 10 : 1)))}</summary>
      {whole} {isPaid(service) && text(C.tokensPaid)}
    </details>
  );
}

/** One sentence about where the next question goes. It is gone once the person has sent one there. */
function Goes({ sentTo, missing }: { sentTo: string | undefined; missing: boolean }) {
  const text = useText();
  const { service, address, model } = useSettings();
  if (missing || sentTo === sendsTo()) return null;
  const to = address[service];
  // Nobody knows what a program at another address does with it, even on this computer.
  const away = service === 'other' || !isHere(to);
  return <p className="chat-goes">{text(isPaid(service) ? fill(C.goesTo, NAMES[service as 'claude' | 'openai']) : away ? fill(C.goesThere, URL.canParse(to) ? new URL(to).host : to) : inCloud(model[service]) ? fill(C.goesTo, 'Ollama') : C.staysHere)}</p>;
}

/** What goes on right now, for the eye and for a screen reader. */
function Doing({ now: { entries, busy, card, wait } }: { now: ChatState }) {
  const text = useText();
  const last = entries.at(-1);
  const part = last?.kind === 'reply' ? last.parts.at(-1) : undefined;
  const words = !last || last.kind !== 'reply' ? '' : card !== undefined ? text(C.waitsForYou) : !busy ? (last.end === 'done' ? text(C.ready) : last.end === 'stopped' ? text(C.stopped) : last.end === 'rounds' ? text(C.rounds) : '') : wait !== undefined ? text(fill(C.waits, String(Math.ceil(wait)))) : part?.kind === 'tool' && part.state === 'runs' ? text(part.line) : part?.kind === 'text' ? text(C.writes) : text(C.thinks);
  // A tool that runs has its own line, and a text that grows says enough.
  const shown = busy && card === undefined && !(part?.kind === 'text' && wait === undefined) && !(part?.kind === 'tool' && part.state === 'runs');
  return (
    <>
      {shown && (
        <p className="chat-doing" aria-hidden="true">
          <i />
          {words}
        </p>
      )}
      <p className="unseen" role="status">{words}</p>
    </>
  );
}
