import type { Target } from '@coff/canvas';
import { createContext, memo, useContext, useMemo, type ReactNode } from 'react';
import type { Named } from '../assistant/names.ts';
import { boardFor, putProgram } from '../assistant/chat-desk.ts';
import { blocksOf, hiddenHost, wholeProgram, type Block, type Span } from '../assistant/words.ts';
import { highlight } from '../highlight.ts';
import { useApp, useText } from '../store.ts';
import { fill } from '../texts-assistant.ts';
import { C } from '../texts-chat.ts';
import { LINKS } from '../texts-links.ts';
import { nameOf } from '@coff/project';
import { Button, CopyButton } from './Button.tsx';

/** What the words of an answer can do with the desk. */
export interface Around {
  /** Finds what stands on the desk in a sentence. */
  find: (words: string) => Named[];
  /** Marks things in the drawing. An empty list takes the marks away. */
  onShow: (targets: Target[]) => void;
  /** What is picked on the desk. */
  picked: string | undefined;
}
export const ChatDesk = createContext<Around>({ find: (words) => [words], onShow: () => undefined, picked: undefined });

/** An answer of the model. It is read as text, so nothing in it can become a part of the page by itself. */
export const ChatWords = memo(function ChatWords({ text, live }: { text: string; live: boolean }) {
  const blocks = useMemo(() => blocksOf(text, live), [text, live]);
  return (
    <div className="chat-words">
      <Blocks blocks={blocks} />
    </div>
  );
});

function Blocks({ blocks }: { blocks: Block[] }): ReactNode {
  return blocks.map((b, i) => {
    if (b.kind === 'text') return <p key={i}><Spans spans={b.spans} /></p>;
    if (b.kind === 'head') return <h3 key={i}><Spans spans={b.spans} /></h3>;
    if (b.kind === 'code') return <Program key={i} lang={b.lang} words={b.text} open={b.open} />;
    if (b.kind === 'table')
      return (
        <div key={i} className="chat-table" tabIndex={0}>
          <table>
            <thead>
              <tr>
                {b.head.map((c, k) => (
                  <th key={k}><Spans spans={c} /></th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, k) => (
                <tr key={k}>
                  {r.map((c, n) => (
                    <td key={n}><Spans spans={c} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
    const items = b.items.map((item, k) => (
      <li key={k}>
        <Blocks blocks={item} />
      </li>
    ));
    return b.first === undefined ? <ul key={i}>{items}</ul> : <ol key={i} start={b.first}>{items}</ol>;
  });
}

function Spans({ spans }: { spans: Span[] }): ReactNode {
  const text = useText();
  return spans.map((s, i) => {
    const words = s.to ? (
      <a href={s.to} target="_blank" rel="noopener noreferrer" title={text(fill(C.outside, s.to))}>
        {s.words}
        {hiddenHost(s) && <span className="chat-host"> ({hiddenHost(s)})</span>}
      </a>
    ) : s.code ? (
      <code><Names words={s.words} /></code>
    ) : (
      <Names words={s.words} />
    );
    return s.bold ? <strong key={i}>{words}</strong> : s.soft ? <em key={i}>{words}</em> : <span key={i}>{words}</span>;
  });
}

/** Names of parts light up in the drawing while the pointer or the keyboard is on them. */
export function Names({ words }: { words: string }): ReactNode {
  const text = useText();
  const { find, onShow } = useContext(ChatDesk);
  return useMemo(() => find(words), [find, words]).map((n, i) =>
    typeof n === 'string' ? (
      n
    ) : (
      <button key={i} type="button" className="ref" title={text(LINKS.show)} onPointerEnter={() => onShow(n.targets)} onPointerLeave={() => onShow([])} onFocus={() => onShow(n.targets)} onBlur={() => onShow([])} onClick={() => onShow([...n.targets])}>
        {n.words}
      </button>
    ),
  );
}

export function Code({ words, python }: { words: string; python: boolean }) {
  const pieces = useMemo(() => highlight(words, python), [words, python]);
  return (
    <code>
      {pieces.map(([w, ink], i) => (ink ? <span key={i} className={`ink-${ink}`}>{w}</span> : w))}
    </code>
  );
}

/** `whole` programs can go onto a board. */
export function Program({ lang, words, open = false }: { lang: string; words: string; open?: boolean }) {
  const text = useText();
  const { picked } = useContext(ChatDesk);
  // Asked again when the desk changes.
  useApp((s) => s.history.now);
  const language = open ? undefined : wholeProgram(lang, words);
  const board = language && boardFor(language, picked);
  const python = /^(python|py|micropython|upy)$/.test(lang);
  const colored = python || !lang || /^(c|cpp|c\+\+|cc|h|ino|arduino)$/.test(lang);
  return (
    <div className="chat-code">
      <pre tabIndex={0}>{colored ? <Code words={words} python={python} /> : <code>{words}</code>}</pre>
      {!open && words && (
        <div className="actions">
          <CopyButton label={text(C.copyCode)} words={() => words} />
          {language && board && <Button icon="code" label={text(C.putCode)} title={text(fill(C.putHint, text(nameOf(board.placed, board.item))))} onClick={() => putProgram(language, words, picked)} />}
        </div>
      )}
    </div>
  );
}
