import type { Lang, Text } from '@coff/catalog';
import type { Project } from '@coff/project';
import { ask } from './client.ts';
import { deskTools, type Answer, type Card, type Desk, type DeskTool, type Outcome } from './desk.ts';
import type { Call, Message, PersonMessage, Photo, Reach, Result, Turn, Usage } from './messages.ts';
import { systemOf, TOOLS_OF, type Role } from './roles.ts';
import { misfit } from './schema.ts';
import { Trouble } from './trouble.ts';
import { Wrong } from './wrong.ts';

/** Questions to the model for one message of the person. */
export const ROUNDS = 40;
/** How often a turn that came to nothing is asked for again. */
const RETRIES = 2;

/** Words that mean nothing but yes. Everything else that is typed below a card is a wish for something different. */
const YES = /^\s*(evet|olur|tamam|yap|yes|ok|okay|sure)[\s.!]*$/i;
export const isYes = (words: string): boolean => YES.test(words);
/** How the note of the program in front of a message begins. */
const DESK = '<desk>';

/** Why an answer ended. */
export type End = 'done' | 'stopped' | 'rounds' | 'trouble';

/** What happens during an answer, in this order: pieces of text and tools, and one `end` at last. Plain data, except for a `Trouble`. */
export type Happening =
  | { type: 'text'; text: string }
  /** A summary of what the model thinks. */
  | { type: 'thinking'; text: string }
  /** What was shown since the last tool that was done, or since the beginning, does not count: the model does not know of it any more. */
  | { type: 'dropped' }
  /** The model writes the input of a tool, or the tool works. Comes once for each call. */
  | { type: 'tool'; id: string; name: string; line: Text }
  /** `input` is what the model wrote, `text` what the tool told it. Both are for whoever wants to look closer. */
  | { type: 'done'; id: string; name: string; line: Text; bad: boolean; input: unknown; text: string }
  /** The person has to say yes or no: `answer` of the conversation. */
  | { type: 'card'; id: string; card: Card }
  /** The service asked to wait. */
  | { type: 'wait'; seconds: number }
  /** All tokens of the conversation so far. */
  | { type: 'usage'; usage: Usage }
  | { type: 'trouble'; trouble: Trouble }
  /** `before`: the circuit as it was before this answer, if the answer changed it. Putting it back takes the whole answer back. */
  | { type: 'end'; why: End; before?: Project };

export interface ConversationOptions {
  role: Role;
  desk: Desk;
  /** Asked before every question, so that a new model or key counts at once. */
  reach: () => Reach | Promise<Reach>;
  onEvent: (event: Happening) => void;
  /** An older conversation of the same role that goes on. */
  messages?: readonly Message[];
  fetch?: typeof fetch;
}

export interface SayOptions {
  photos?: Photo[];
  /** Nothing is built before the person said yes to a plan. Only for the role `build`. */
  plan?: boolean;
  /** Sentences for the model about what happened outside of the conversation. */
  notes?: readonly string[];
}

/** Texts of the desk that go into a note are cut and cannot end the block they stand in. */
const quoted = (words: string): string => JSON.stringify(words.replace(/[<>]/g, ' ').slice(0, 40));

/** What stands on the desk, for the model. Everything else it reads with its tools. */
export function deskNote(project: Project, lang: Lang, before?: Project): string {
  const { items, wires } = project;
  const names = items.slice(0, 30).map((p) => `${quoted(p.uid)} (${quoted(p.item).slice(1, -1)})`);
  const stands = items.length ? `${items.length} parts and ${wires.length} wires: ${names.join(', ')}${items.length > names.length ? ' and more' : ''}.${items.some((p) => p.code?.trim()) ? ' There is a program.' : ''}` : 'The desk is empty.';
  return `${before === undefined ? stands : before === project ? 'The circuit is as you last saw it.' : `The person changed the circuit since you last saw it. ${stands}`} The person uses Coff.dev in ${lang === 'tr' ? 'Turkish' : 'English'}.`;
}

/** A conversation with one role. Its system text and its list of tools stay the same from the first message to the last, and its history only grows. */
export class Conversation {
  readonly role: Role;
  /** Plain data that can be stored and handed to a new conversation of the same role. */
  readonly messages: Message[];
  readonly usage: Usage = { fresh: 0, cached: 0, answered: 0 };
  private readonly options: ConversationOptions;
  private readonly system: string;
  private readonly tools: readonly DeskTool[];
  private halt: AbortController | undefined;
  private waiting: ((answer: Answer) => void) | undefined;
  /** Whether a plan still has to be accepted before anything is built. */
  private planned = true;
  /** The circuit as the model knows it. */
  private seen: Project | undefined;
  private unfinished = false;

  constructor(options: ConversationOptions) {
    this.options = options;
    this.role = options.role;
    this.messages = [...(options.messages ?? [])];
    this.system = systemOf(options.role);
    const all = deskTools(options.desk);
    this.tools = TOOLS_OF[options.role].map((name) => all[name]);
  }

  /** An answer is on its way. */
  get busy(): boolean {
    return this.halt !== undefined;
  }

  /** The person says something. Resolves when the answer is over; it never rejects. While a card is open the words are the answer to it. */
  async say(text: string, { photos, plan = false, notes: more = [] }: SayOptions = {}): Promise<End> {
    if (this.answer({ yes: isYes(text), words: text })) return 'done';
    if (this.halt) throw new Error('an answer is on its way');
    if (this.role === 'build') this.planned = !plan;
    const project = this.options.desk.project();
    const notes = [deskNote(project, this.options.desk.lang, this.seen)];
    notes.push(...more);
    if (this.unfinished) notes.push('The person stopped your last answer before it was finished.');
    if (!this.planned) notes.push('The person wants a plan first: show it with show_plan and wait for the answer. Until then nothing can be built.');
    this.seen = project;
    this.unfinished = false;
    return this.go({ from: 'person', text, note: `${DESK}\n${notes.join('\n')}\n</desk>`, ...(photos?.length && { photos }) });
  }

  /** Goes on where the last answer broke off: after a trouble, a stop or the last round. */
  async again(): Promise<End> {
    if (this.halt) throw new Error('an answer is on its way');
    if (!this.messages.length) return 'done';
    return this.go(this.messages.at(-1)!.from === 'model' ? { from: 'person', text: '', note: 'Please go on.' } : undefined);
  }

  /** What the person says to the open card. False: there is none. */
  answer(answer: Answer): boolean {
    const { waiting } = this;
    this.waiting = undefined;
    waiting?.(answer);
    return waiting !== undefined;
  }

  /** Stops at once, whatever is going on. The history stays one that can be sent. */
  stop(): void {
    this.halt?.abort();
  }

  private async go(message: PersonMessage | undefined): Promise<End> {
    const { desk, onEvent } = this.options;
    const before = desk.project();
    let changed = false;
    const { signal } = (this.halt = new AbortController());
    if (message) this.messages.push(message);
    let end: End = 'rounds';
    let retries = 0;
    let nudged = false;
    try {
      for (let round = 0; round < ROUNDS; round++) {
        const turn = await this.ask(signal);
        const { stop, message: said } = turn;
        // Neither of these counts: no word of it stays, and no tool of it runs.
        if (stop === 'refused' || stop === 'broken') {
          onEvent({ type: 'dropped' });
          if (stop === 'broken' && retries++ < RETRIES) continue;
          throw stop === 'refused' ? new Trouble('refused', { detail: turn.why }) : new Trouble('other');
        }
        if (stop === 'full') throw new Trouble('long');
        if (stop === 'pause') {
          this.messages.push(said);
          continue;
        }
        if (said.calls.length) {
          const { results, touched } = await this.use(said.calls, stop === 'tools', signal);
          changed ||= touched;
          // Both at once: calls without their results are a history that nobody takes.
          this.messages.push(said, { from: 'tools', results });
          if (signal.aborted) throw new Trouble('stopped');
          // Whoever writes too much again and again is not helped by one more try.
          if (stop !== 'tools' && retries++ >= RETRIES) throw new Trouble('cut');
          continue;
        }
        if (said.text.trim()) this.messages.push(said);
        else if (stop === 'done' && !nudged && this.messages.at(-1)?.from === 'tools') {
          // Some answers end without a word after the last tool.
          nudged = true;
          this.messages.push({ from: 'person', text: '', note: 'Please continue.' });
          continue;
        }
        if (stop !== 'done') throw new Trouble('cut');
        end = 'done';
        break;
      }
    } catch (e) {
      const trouble = e instanceof Trouble ? e : new Trouble('other', { detail: (e as Error).message });
      end = trouble.kind === 'stopped' ? 'stopped' : 'trouble';
      if (trouble.kind === 'refused') this.forget();
      if (end === 'stopped') this.unfinished = true;
      else onEvent({ type: 'trouble', trouble });
    }
    this.halt = undefined;
    this.waiting = undefined;
    onEvent({ type: 'end', why: end, ...(changed ? { before } : {}) });
    return end;
  }

  /** Takes the last question out with all that came after it. A question that was refused once makes the model refuse the ones after it too. */
  private forget(): void {
    this.messages.length = Math.max(0, this.messages.findLastIndex((m) => m.from === 'person' && m.note?.startsWith(DESK)));
    this.seen = undefined;
  }

  private async ask(signal: AbortSignal): Promise<Turn> {
    const { onEvent, reach, fetch } = this.options;
    const lines = new Map(this.tools.map((t) => [t.name as string, t.busy]));
    let shown = false;
    const show = (event: Happening) => {
      shown = true;
      onEvent(event);
    };
    const turn = await ask(await reach(), { system: this.system, tools: this.tools, messages: this.messages }, {
      signal,
      fetch,
      onText: (text) => show({ type: 'text', text }),
      onThinking: (text) => show({ type: 'thinking', text }),
      onTool: ({ id, name }) => show({ type: 'tool', id, name, line: lines.get(name) ?? { tr: 'Bir araç arıyor', en: 'Looking for a tool' } }),
      onWait: (seconds) => onEvent({ type: 'wait', seconds }),
    }).catch((e: unknown) => {
      // Whoever stopped it may still read what came until then.
      if (shown && !signal.aborted) onEvent({ type: 'dropped' });
      throw e;
    });
    for (const key of ['fresh', 'cached', 'answered'] as const) this.usage[key] += turn.usage[key];
    onEvent({ type: 'usage', usage: { ...this.usage } });
    return turn;
  }

  /** Runs the tools of a turn, one after the other, and gives a result for each of them, whatever happens. `whole`: the turn was not cut. */
  private async use(calls: readonly Call[], whole: boolean, signal: AbortSignal): Promise<{ results: Result[]; touched: boolean }> {
    const { onEvent } = this.options;
    const results: Result[] = [];
    let touched = false;
    for (const call of calls) {
      const { id, name } = call;
      let result: Outcome & { bad?: boolean };
      try {
        if (signal.aborted) throw new Trouble('stopped');
        if (!whole) throw new Wrong('Your answer was too long and was cut off, so this was not carried out. Do it in smaller steps.');
        result = await this.run(call, signal);
        touched ||= !!result.changed;
      } catch (e) {
        const stopped = signal.aborted || (e instanceof Trouble && e.kind === 'stopped');
        const text = stopped ? 'The person stopped this.' : e instanceof Wrong ? e.message : `This did not work: ${(e as Error).message}`;
        const line = stopped ? { tr: 'Durduruldu', en: 'Stopped' } : e instanceof Wrong ? e.line : undefined;
        result = { text, line: line ?? { tr: 'Olmadı, başka bir yol deniyor', en: 'That did not work, trying another way' }, bad: true };
      }
      results.push({ id, name, text: result.text, ...(result.photos && { photos: result.photos }), ...(result.bad && { bad: true }) });
      onEvent({ type: 'done', id, name, line: result.line, bad: !!result.bad, input: call.input, text: result.text });
    }
    return { results, touched };
  }

  private async run({ id, name, input, broken }: Call, signal: AbortSignal): Promise<Outcome> {
    const tool = this.tools.find((t) => t.name === name);
    if (!tool) throw new Wrong(`There is no tool "${name}" in this conversation. There is: ${this.tools.map((t) => t.name).join(', ')}`);
    if (broken !== undefined) throw new Wrong(JSON.stringify({ INVALID_JSON: broken }));
    const wrong = misfit(input, tool.inputSchema);
    if (wrong) throw new Wrong(`${wrong}. Nothing was done.`);
    if ((name === 'write_circuit' || name === 'write_chip') && !this.planned) throw new Wrong('Nothing was changed. The person has not said yes to a plan yet: show one with show_plan and wait for the answer.');
    const show = (card: Card) =>
      new Promise<Answer>((yes, no) => {
        if (signal.aborted) return no(new Trouble('stopped'));
        signal.addEventListener('abort', () => no(new Trouble('stopped')), { once: true });
        this.waiting = yes;
        this.options.onEvent({ type: 'card', id, card });
      });
    const outcome = await tool.run(input as Record<string, unknown>, { signal, show, seen: this.seen });
    // A no counts too when nobody had asked for a plan.
    if (name === 'show_plan') this.planned = !!outcome.agreed;
    if (outcome.saw) this.seen = outcome.saw;
    return outcome;
  }
}
