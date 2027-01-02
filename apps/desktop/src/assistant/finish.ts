import type { Reach } from '@coff/assistant';
import type { Text } from '@coff/catalog';
import { tellCircuit } from '@coff/project';
import { runsLinux, type Language } from '@coff/sketch';
import type { GhostWriter } from '../code/cm-ghost.ts';
import type { Place } from '../code/types.ts';
import { app, say } from '../store.ts';
import { GHOST } from '../texts-ghost.ts';
import { chatReady, reach } from './chat-desk.ts';
import { settings } from './settings.ts';

/** What a model would write next in a program, see code/cm-ghost.ts. */

/** When a model may write on: never while there is none to ask. */
const when = () => (chatReady() ? settings.now.write : 'off');

const LANGUAGES: Partial<Record<Language, string>> = {
  arduino: 'a sketch in Arduino C++',
  python: 'a program in MicroPython',
  assembly: 'a program in assembly',
};

const languageOf = ({ item, language }: Place, source: string): string | undefined =>
  runsLinux(item) ? 'a program in Python 3' : language === 'arduino' && /\bapp_main\b/.test(source) ? 'a program in C for ESP-IDF' : LANGUAGES[language];

/** The last answers. A step back and the same key again need no second question. */
const known = new Map<string, string>();
const KEPT = 20;

async function nextWords(place: Place, source: string, at: number, signal: AbortSignal): Promise<string> {
  const [{ ask, finishQuestion, readFinish, Trouble }, to] = await Promise.all([import('@coff/assistant'), reach()]);
  const { project, items, item, file } = place;
  const key = [to.service, to.address, to.model, file ?? '', at, source].join('\n');
  const before = known.get(key);
  if (before !== undefined) return before;
  // The program stands in the question anyway, and the circuit without it is short.
  const bare = { ...project, items: project.items.map(({ code: _, files: __, ...p }) => p) };
  const half = {
    board: `The board: ${item.name}. The program: ${languageOf(place, source)}${file ? `, in its file ${file}` : ''}.`,
    before: source.slice(0, at),
    after: source.slice(at),
    // Without its title, and without the empty question at its end.
    desk: tellCircuit(bare, items, app().lang).replace(/^[\s\S]*?\n(?=## )/, '').replace(/\n## [^\n]*\n$/, ''),
  };
  // Who writes waits. Nobody thinks long about the next line.
  const quick: Reach = { ...to, effort: 'low' };
  const turn = await ask(quick, finishQuestion(half), { signal });
  if (turn.stop === 'refused') throw new Trouble('refused');
  const words = readFinish(turn.message.text, half.before, half.after);
  known.set(key, words);
  if (known.size > KEPT) known.delete(known.keys().next().value!);
  return words;
}

/** What the editor of one program asks. */
export const ghostWriter = (place: () => Place): GhostWriter => ({
  next: (source, at, signal) => nextWords(place(), source, at, signal),
  when,
  fails: (why) => say((why as { text?: Text }).text ?? GHOST.failed),
  nothing: () => say(GHOST.nothing),
});
