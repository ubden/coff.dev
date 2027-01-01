import { useEffect, useRef } from 'react';
import { chat, useChat, useChatReady } from '../assistant/chat-desk.ts';
import { useApp, useText } from '../store.ts';
import '../style-chat.css';
import { C } from '../texts-chat.ts';
import { Icon } from './Icon.tsx';

/** Whether the chat stands beside the desk now. */
export const useChatting = (): boolean => {
  const ready = useChatReady();
  return useChat((s) => s.open) && ready;
};

/** What the key A does. Without the assistant there is no such key. */
export const toggleChat = (): void => chat.show(!chat.now.open);

/** Pixels below which the chat takes the place of everything but the drawing. The same number stands in style-chat.css. */
const SMALL = 900;

/** What the desk does when the chat opens or closes: there is less or more room for the drawing, and on a small screen for one thing below it. `side`: what else is open. */
export function useChatRoom(width: number, chatting: boolean, side: string | null, onCloseSide: () => void, onRoom: () => void): void {
  const was = useRef(chatting);
  // A tablet that is turned can lose the room for both.
  const small = width < SMALL;
  useEffect(() => {
    if (was.current !== chatting) onRoom();
    was.current = chatting;
    if (chatting && side && small) onCloseSide();
  }, [chatting, small]);
  const before = useRef(side);
  useEffect(() => {
    if (before.current === side) return;
    before.current = side;
    if (!chatting) return;
    if (side && window.innerWidth < SMALL) chat.show(false);
    else onRoom();
  }, [side]);
}

/** The button in the head of the desk. It is only there when the assistant is on. */
export function ChatToggle() {
  const text = useText();
  const ready = useChatReady();
  const open = useChat((s) => s.open);
  const id = useApp((s) => s.id);
  // What is being built belongs to the circuit that was open.
  useEffect(() => chat.moved(), [id]);
  if (!ready) return null;
  return (
    <button type="button" className="toggle chat-toggle" aria-pressed={open} title={text(C.toggleHint)} onClick={toggleChat}>
      <Icon name="talk" />
      {text(C.title)}
    </button>
  );
}
