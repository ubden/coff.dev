import type { Role } from './roles.ts';

/** What a command at the beginning of a message asks for. */
export interface Command {
  role: Role;
  /** A plan first, before anything is built. */
  plan: boolean;
  /** The message without the command. */
  text: string;
}

const build = { role: 'build', plan: false } as const;
const plan = { role: 'build', plan: true } as const;
const ask = { role: 'ask', plan: false } as const;
const teach = { role: 'teach', plan: false } as const;
const load = { role: 'load', plan: false } as const;
const find = { role: 'find', plan: false } as const;
/** Turkish and English work in both languages. */
const COMMANDS = new Map<string, Omit<Command, 'text'>>([['kur', build], ['build', build], ['plan', plan], ['planla', plan], ['sor', ask], ['ask', ask], ['öğret', teach], ['ogret', teach], ['teach', teach], ['yükle', load], ['yukle', load], ['load', load], ['bul', find], ['find', find], ['hata', find], ['fault', find]]);

/** Reads "/kur bir gece lambası". Undefined: there is no command that we know. */
export function readCommand(message: string): Command | undefined {
  const [, word, text] = /^\s*\/(\p{L}+)(?:\s+([\s\S]*))?$/u.exec(message) ?? [];
  // A capital I is an ı for one and an i for the other.
  const command = word === undefined ? undefined : (COMMANDS.get(word.normalize('NFC').toLocaleLowerCase('tr')) ?? COMMANDS.get(word.toLowerCase()));
  return command && { ...command, text: (text ?? '').trim() };
}
