import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type RefObject } from 'react';
import { chat, useChat } from '../assistant/chat-desk.ts';
import { MOST_PHOTOS } from '../assistant/chat.ts';
import { addressOf, photoOf, picturesIn } from '../assistant/photo.ts';
import { settings } from '../assistant/settings.ts';
import { useText } from '../store.ts';
import { C, COMMANDS } from '../texts-chat.ts';
import { Button } from './Button.tsx';
import { Icon } from './Icon.tsx';

/** Pictures on their way into the field. Says in the end what became of them. */
export async function takePhotos(files: readonly File[]): Promise<'read' | 'many' | 'none'> {
  const { PHOTO_SIDE } = await import('@coff/assistant');
  const side = PHOTO_SIDE[settings.now.service];
  // One after the other: a phone has no room for four big pictures at once.
  const photos = [];
  for (const file of files.slice(0, MOST_PHOTOS)) {
    try {
      photos.push(await photoOf(file, side));
    } catch {
      return 'none';
    }
  }
  return chat.addPhotos(photos) || files.length > MOST_PHOTOS ? 'many' : 'read';
}

interface Props {
  /** A card waits for an answer. */
  asks: 'plan' | 'repair' | 'load' | undefined;
  /** Something is missing before anything can be sent. */
  off: boolean;
  onSend: () => void;
  /** A word about what was typed or added. */
  says: string | undefined;
  onSays: (words: string | undefined) => void;
  picker: RefObject<HTMLInputElement | null>;
  onFiles: (files: File[]) => void;
}

/** Where the person writes. Enter sends, Shift and Enter begin a new line. */
export function ChatField({ asks, off, onSend, says, onSays, picker, onFiles }: Props) {
  const text = useText();
  const list = useId();
  const { draft, photos, busy, role, focus } = useChat((s) => s);
  const field = useRef<HTMLTextAreaElement>(null);
  const [choice, setChoice] = useState(0);
  /** The list was closed for this word. */
  const [closed, setClosed] = useState<string>();

  const word = /^\/\p{L}*$/u.test(draft) && draft !== closed ? draft.toLocaleLowerCase('tr') : undefined;
  const offers = word === undefined ? [] : COMMANDS.filter((c) => [c.word.tr, c.word.en].some((w) => w.startsWith(word)));
  const at = Math.min(choice, offers.length - 1);

  useEffect(() => (focus ? field.current?.focus({ preventScroll: true }) : undefined), [focus]);
  useEffect(() => setChoice(0), [word]);
  // As high as what is written in it. Newer browsers do that by themselves.
  useLayoutEffect(() => {
    const f = field.current;
    if (!f || CSS.supports('field-sizing', 'content')) return;
    f.style.height = 'auto';
    f.style.height = `${f.scrollHeight + 2}px`;
  }, [draft]);

  const accept = (i: number) => {
    chat.write(`${text(offers[i]!.word)} `);
    onSays(undefined);
    field.current?.focus();
  };
  const send = () => {
    if (off) return;
    if (!asks && /^\s*\/plan(la)?\s*$/i.test(draft) && !photos.length) onSays(text(C.planWords));
    else onSays(undefined);
    onSend();
    void chat.send();
  };
  const stop = (e: MouseEvent) => {
    chat.stop();
    // The button is of no use now. Whoever pressed it with a key goes on in the field; on a phone that would only open the keyboard.
    if (!e.detail) field.current?.focus();
  };
  const key = (e: KeyboardEvent) => {
    // Enter ends a word in some languages.
    if (e.nativeEvent.isComposing) return;
    if (offers.length) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) return (e.preventDefault(), setChoice((at + step + offers.length) % offers.length));
      if (e.key === 'Tab' || e.key === 'Enter') return (e.preventDefault(), accept(at));
      if (e.key === 'Escape') return (e.preventDefault(), e.stopPropagation(), setClosed(draft));
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) return (e.preventDefault(), send());
    if (e.key === 'Escape') field.current?.blur();
  };
  return (
    <div className="chat-field">
      {offers.length > 0 && (
        <ul id={list} className="chat-commands" role="listbox" aria-label={text(C.commands)}>
          {offers.map((c, i) => (
            <li key={c.word.en} id={`${list}${i}`} role="option" aria-selected={i === at} onPointerDown={(e) => (e.preventDefault(), accept(i))} onPointerMove={() => i !== at && setChoice(i)}>
              <strong>{text(c.word)}</strong>
              <span>{text(c.says)}</span>
            </li>
          ))}
        </ul>
      )}
      {photos.length > 0 && (
        <ul className="chat-photos">
          {photos.map((p, i) => (
            <li key={i}>
              <img src={addressOf(p)} alt={text(C.photo)} />
              <Button look="plain" icon="close" label={text(C.dropPhoto)} onClick={() => chat.dropPhoto(p)} />
            </li>
          ))}
        </ul>
      )}
      {says && <p className="chat-says" role="status">{says}</p>}
      <div className="chat-write">
        <textarea
          ref={field}
          rows={1}
          value={draft}
          aria-label={text(C.write)}
          placeholder={text(asks === 'plan' ? C.hintCard : asks === 'repair' ? C.hintRepair : asks === 'load' ? C.hintLoad : C.hint[role])}
          aria-autocomplete="list"
          {...(offers.length && { 'aria-controls': list, 'aria-activedescendant': `${list}${at}` })}
          onChange={(e) => (chat.write(e.target.value), setClosed(undefined), says && onSays(undefined))}
          onKeyDown={key}
          onPaste={(e) => {
            const files = picturesIn(e.clipboardData.files);
            // Some programs put a picture of the text next to the text.
            if (!files.length || e.clipboardData.getData('text/plain')) return;
            e.preventDefault();
            onFiles(files);
          }}
        />
        <input ref={picker} type="file" accept="image/*" multiple hidden onChange={(e) => (onFiles(picturesIn(e.target.files)), (e.target.value = ''))} />
        <Button look="plain" icon="picture" label={text(C.addPhoto)} disabled={!!asks} onClick={() => picker.current?.click()} />
        {busy && !(asks && draft.trim()) ? (
          <button type="button" className="chat-go stop" aria-label={text(C.stop)} title={text(C.stop)} onClick={stop}>
            <Icon name="stop" />
          </button>
        ) : (
          <button type="button" className="chat-go" aria-label={text(C.send)} title={text(C.send)} disabled={off || (!draft.trim() && !photos.length)} onClick={send}>
            <Icon name="to" />
          </button>
        )}
      </div>
    </div>
  );
}
