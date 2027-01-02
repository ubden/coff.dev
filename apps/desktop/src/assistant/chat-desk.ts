import type { Reach, Role } from '@coff/assistant';
import type { Item, Text } from '@coff/catalog';
import { nameOf, withLanguage, type Placed } from '@coff/project';
import { runsLinux, runsSketches, speaksPython } from '@coff/sketch';
import { useSyncExternalStore } from 'react';
import { openBoard } from '../board/door.ts';
import { app, edit, say } from '../store.ts';
import { C } from '../texts-chat.ts';
import { T } from '../texts.ts';
import { Chat, type ChatState } from './chat.ts';
import { keys } from './keys.ts';
import { isOpen, lock } from './lock.ts';
import { isPaid, leaves, settings } from './settings.ts';
import { useAssistant, useKeys, useSettings } from './use.ts';

// Whoever does not use the assistant never loads this.
const load = async () => {
  const [assistant, { desk }] = await Promise.all([import('@coff/assistant'), import('./desk.ts')]);
  return { ...assistant, desk };
};

/** Whom to ask, and with which key. */
export const reach = async (): Promise<Reach> => {
  const { FIRST_MODEL, Trouble } = await load();
  // Asked before every question, whatever this window has in its memory.
  lock.look();
  if (!chatReady()) throw new Trouble('stopped');
  const { service, address, model, effort } = settings.now;
  // The key for this address, even if another window changes the address right now.
  return { service, address: address[service], key: await keys.get(service, address[service]), model: model[service] || FIRST_MODEL[service] || '', effort };
};

/** The conversation of this window. It stays when somebody goes to another page and comes back. */
export const chat = new Chat({
  load,
  project: () => app().history.now,
  restore: edit,
  reach,
  // On an empty desk there is no fault to find.
  role: () => (settings.now.role === 'find' && !app().history.now.items.length ? 'build' : settings.now.role),
  place: () => app().id,
  to: () => sendsTo(),
  board: ({ board: uid, what }) => openBoard({ uid, what }),
});

/** Whom a question goes to now. */
export const sendsTo = (): string => `${settings.now.service} ${settings.now.address[settings.now.service]} ${leaves(settings.now)}`;

/** There is a chat in this window: the assistant is on, and it answers here and not in another program. */
export const chatReady = (): boolean => isOpen(settings.now, lock.now) && settings.now.way !== 'program';

// Nothing goes on once the assistant was switched off or locked. Neither does an answer when another window chose somebody else to ask:
// the person saw where the question went, and the rest of it does not go anywhere else.
const watch = () => {
  if (!chatReady() || (chat.now.busy && chat.now.sentTo !== sendsTo())) chat.stop();
};
settings.subscribe(watch);
lock.subscribe(watch);

export function useChat<T>(select: (s: ChatState) => T): T {
  return useSyncExternalStore(chat.subscribe, () => select(chat.now));
}

/** The same as `chatReady`, for a part of the page. */
export const useChatReady = (): boolean => {
  const on = useAssistant();
  return useSettings().way !== 'program' && on;
};

/** What is still missing before the first question. */
export function useMissing(): 'key' | 'model' | undefined {
  const { service, model } = useSettings();
  const has = useKeys()[service];
  if (isPaid(service)) return has ? undefined : 'key';
  return model[service] ? undefined : 'model';
}

/** Opens the chat with a question in the field. The person sends it. */
export const askChat = (text: string, role: Role): void => chat.suggest(text, role, role === 'find' ? (app().lang === 'tr' ? '/hata' : '/fault') : '');

/** The board that takes a program of this language: the one that is picked, or else the first. */
export function boardFor(language: 'arduino' | 'python', picked: string | undefined): { placed: Placed; item: Item } | undefined {
  const { history, items } = app();
  const all = history.now.items.flatMap((placed) => {
    const item = items.get(placed.item);
    return item && runsSketches(item) && (language === 'arduino' ? !runsLinux(item) : speaksPython(item)) ? [{ placed, item }] : [];
  });
  return all.find((b) => b.placed.uid === picked) ?? all[0];
}

const without = ({ code: _, ...rest }: Placed): Placed => rest;

/** Puts a program from an answer on a board, as one step that can be taken back. */
export function putProgram(language: 'arduino' | 'python', code: string, picked: string | undefined): void {
  const board = boardFor(language, picked);
  if (!board) return;
  const { uid, code: old, language: spoke } = board.placed;
  const write = (words: string | undefined, speaks: NonNullable<Placed['language']> | 'arduino') => {
    const { now } = app().history;
    edit({ ...now, items: now.items.map((p) => (p.uid === uid ? withLanguage(words === undefined ? without(p) : { ...p, code: words }, speaks) : p)) });
  };
  write(code, language);
  const name = nameOf(board.placed, board.item);
  const said: Text = { tr: C.putDone.tr.replace('{}', name.tr), en: C.putDone.en.replace('{}', name.en) };
  say(said, { label: T.undo, run: () => (write(old, spoke ?? 'arduino'), say(null)) });
}
