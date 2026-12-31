import type { Text } from '@coff/catalog';
import { askChat, useChatReady } from '../assistant/chat-desk.ts';
import { useText } from '../store.ts';
import '../style-chat.css';
import { C } from '../texts-chat.ts';
import { Icon } from './Icon.tsx';

/** Leads from a mistake to the assistant, with the question already in the field. Without the assistant there is nothing here. */
export function ChatAsk({ about }: { about: Text }) {
  const text = useText();
  if (!useChatReady()) return null;
  return (
    <button
      type="button"
      className="chat-about"
      onClick={(e) => {
        e.stopPropagation();
        askChat(text(about), 'find');
      }}
    >
      <Icon name="talk" size={15} />
      {text(C.askAbout)}
    </button>
  );
}
