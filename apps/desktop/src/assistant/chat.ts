import type * as Package from '@coff/assistant';
import type { Answer, Card, Conversation, Desk, End, Happening, Photo, Reach, Role, TroubleKind, Usage } from '@coff/assistant';
import { readCommand } from '@coff/assistant/commands';
import type { Lang, Text } from '@coff/catalog';
import type { Project } from '@coff/project';

/** One thing in an answer, in the order in which it came. */
export type Part =
  | { kind: 'text'; text: string }
  /** A summary of what the model thinks. */
  | { kind: 'thinking'; text: string }
  /** `input`: what the model wrote. `told`: what the tool answered. */
  | { kind: 'tool'; id: string; name: string; line: Text; state: 'runs' | 'done' | 'bad'; input?: unknown; told?: string }
  /** `on`: the circuit the card was made for. `gone`: the answer ended before the person said anything. */
  | { kind: 'card'; id: string; card: Card; on: Project; answer?: Answer | 'gone' };

export interface Problem {
  kind: TroubleKind;
  text: Text;
  wait: number | undefined;
  /** The words of the service, in its own language. */
  detail: string | undefined;
}

export interface Question {
  kind: 'question';
  id: number;
  text: string;
  photos: readonly Photo[];
}

export interface Reply {
  kind: 'reply';
  id: number;
  parts: readonly Part[];
  /** Undefined while it is on its way. */
  end?: End;
  trouble?: Problem;
  /** Project it worked on. */
  place: string;
  /** The circuit before the first and after the last change of this answer. */
  before?: Project;
  after?: Project;
  /** The person changed something in between, which would be lost too. */
  mixed?: boolean;
  /** The person took it back. */
  back?: boolean;
}

/** A new conversation begins here. What stands above is not known to the model any more. */
export interface Line {
  kind: 'line';
  id: number;
  role: Role;
}

export type Entry = Question | Reply | Line;

export interface ChatState {
  open: boolean;
  role: Role;
  entries: readonly Entry[];
  busy: boolean;
  /** The card that waits for the person. */
  card: string | undefined;
  /** Seconds the service wants to be left alone. */
  wait: number | undefined;
  usage: Usage;
  draft: string;
  photos: readonly Photo[];
  /** Counts up when the field should take the cursor. */
  focus: number;
  /** Whom the last question went to, as `to` of the parts named it. */
  sentTo: string | undefined;
}

/** What the chat needs from the page. */
export interface ChatParts {
  /** The package and the desk with its catalogue. They come with the first question. */
  load: () => Promise<Pick<typeof Package, 'Conversation' | 'isYes'> & { desk: Desk }>;
  /** The circuit on the desk now. */
  project: () => Project;
  /** Puts back what was there before an answer. */
  restore: (project: Project) => void;
  reach: () => Promise<Reach>;
  /** The role that a new chat begins with. */
  role: () => Role;
  /** The project that is open. */
  place: () => string;
  /** Who gets the questions. */
  to: () => string;
  /** Opens the window for real boards, after the person said yes to it. */
  board?: (card: Extract<Card, { kind: 'load' }>) => void;
  fetch?: typeof fetch;
}

const NOTHING: Usage = { fresh: 0, cached: 0, answered: 0 };
/** Pictures in one message. More of them cost much and help little. */
export const MOST_PHOTOS = 4;
/** Milliseconds in which pieces of a text are collected before the page draws them. */
const DRAW = 40;

/** How an answer can be taken back. `mixed`: something else would be lost too. Undefined: it changed nothing, or this is another project. */
export function backOf(reply: Reply, project: Project, place: string): 'whole' | 'mixed' | 'done' | undefined {
  if (!reply.before || !reply.end || reply.place !== place) return undefined;
  if (project === reply.before || (reply.back && project !== reply.after)) return 'done';
  return !reply.mixed && project === reply.after ? 'whole' : 'mixed';
}

/** The conversation beside the desk. It lives as long as the window, and nothing of it is written to a disk. */
export class Chat {
  now: ChatState;
  private readonly parts: ChatParts;
  private readonly listeners = new Set<() => void>();
  private talk: Conversation | undefined;
  /** Sentences the model reads with the next question. */
  private notes: string[] = [];
  /** The last text that the program put into the field. */
  private filled = '';
  /** The person picked the role for the empty chat. */
  private chosen = false;
  private count = 0;
  /** Letters that are not drawn yet. */
  private late: { kind: 'text' | 'thinking'; text: string } | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** A question that has not reached the conversation yet. */
  private unsaid: ((talk: Conversation) => Promise<End>) | undefined;

  constructor(parts: ChatParts) {
    this.parts = parts;
    this.now = { open: false, role: parts.role(), entries: [], busy: false, card: undefined, wait: undefined, usage: NOTHING, draft: '', photos: [], focus: 0, sentTo: undefined };
  }

  subscribe = (l: () => void): (() => void) => {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  };

  private set(next: Partial<ChatState>): void {
    this.now = { ...this.now, ...next };
    for (const l of this.listeners) l();
  }

  /** The person has asked something since the last line. */
  get begun(): boolean {
    return this.now.entries.findLastIndex((e) => e.kind === 'question') > this.now.entries.findLastIndex((e) => e.kind === 'line');
  }

  show(open: boolean): void {
    if (open && !this.now.entries.length && !this.now.open && !this.chosen) this.set({ role: this.parts.role() });
    this.set({ open, ...(open && { focus: this.now.focus + 1 }) });
  }

  write(draft: string): void {
    this.set({ draft });
  }

  /** Puts a question into the field. Only the person can send it. */
  suggest(text: string, role: Role, command = ''): void {
    const { draft, role: is } = this.now;
    if (!this.begun && !this.now.busy) {
      this.chosen = true;
      this.set({ role });
    }
    const words = this.begun && is !== role && command ? `${command} ${text}` : text;
    const kept = draft.trim() && draft !== this.filled ? `${draft.trimEnd()}\n` : '';
    this.filled = kept + words;
    this.set({ open: true, draft: this.filled, focus: this.now.focus + 1 });
  }

  /** Says how many found no place. */
  addPhotos(photos: readonly Photo[]): number {
    const all = [...this.now.photos, ...photos];
    this.set({ photos: all.slice(0, MOST_PHOTOS), focus: this.now.focus + 1 });
    return Math.max(0, all.length - MOST_PHOTOS);
  }

  dropPhoto(photo: Photo): void {
    this.set({ photos: this.now.photos.filter((p) => p !== photo) });
  }

  /** Another role has other tools and another text, so it begins a new conversation. */
  turnTo(role: Role): void {
    this.chosen = true;
    if (role === this.now.role) return;
    const begun = this.begun;
    this.leave();
    this.set({ role, ...(begun && { entries: [...this.now.entries, { kind: 'line', id: ++this.count, role }] }) });
  }

  /** An empty chat. */
  fresh(): void {
    this.leave();
    this.set({ entries: [], sentTo: undefined, focus: this.now.focus + 1 });
  }

  private leave(): void {
    this.stop();
    this.settle('stopped');
    this.talk = undefined;
    this.unsaid = undefined;
    this.notes = [];
    this.set({ usage: NOTHING });
  }

  /**
   * Sends what stands in the field. `empty`: there is nothing to send, or only a command: that one is carried out.
   * While a card is open, the words are the answer to it.
   */
  async send(): Promise<'sent' | 'empty' | 'busy'> {
    const { draft, photos, card, busy } = this.now;
    if (card !== undefined) {
      const { isYes } = await this.parts.load();
      if (!draft.trim()) return 'empty';
      this.set({ draft: '' });
      this.answer({ yes: isYes(draft), words: draft.trim() });
      return 'sent';
    }
    if (busy) return 'busy';
    const command = readCommand(draft);
    const text = command ? command.text : draft.trim();
    if (command) this.turnTo(command.role);
    if ((!text || text === '/') && !photos.length) {
      // A plan is a wish for one message, so it stays in the field until there are words.
      if (command && !command.plan) this.set({ draft: '' });
      return 'empty';
    }
    const notes = this.notes;
    this.notes = [];
    this.set({ draft: '', photos: [], sentTo: this.parts.to(), entries: [...this.now.entries, { kind: 'question', id: ++this.count, text: draft.trim(), photos }] });
    this.unsaid = (talk) => talk.say(text, { photos: [...photos], plan: command?.plan ?? false, notes });
    await this.run();
    return 'sent';
  }

  /** Goes on after a trouble, a stop or too many steps. */
  async again(): Promise<void> {
    if (this.now.busy) return;
    this.set({ sentTo: this.parts.to() });
    await this.run();
  }

  answer(answer: Answer): void {
    const { card } = this.now;
    if (card === undefined) return;
    this.draw();
    const shown = this.reply?.parts.find((p) => p.kind === 'card' && p.id === card);
    this.change((parts) => parts.map((p) => (p.kind === 'card' && p.id === card ? { ...p, answer } : p)));
    this.set({ card: undefined });
    this.talk?.answer(answer);
    if (answer.yes && shown?.kind === 'card' && shown.card.kind === 'load') this.parts.board?.(shown.card);
  }

  stop(): void {
    if (!this.now.busy) return;
    // Before the package is there, nobody can hear it.
    if (this.talk?.busy) this.talk.stop();
    else this.settle('stopped');
  }

  /** Another project was opened. What is being built belongs to the one before. */
  moved(): void {
    const reply = this.reply;
    if (this.now.busy && reply && reply.place !== this.parts.place()) this.stop();
  }

  /** Takes everything back that an answer changed. */
  takeBack(id: number): void {
    const reply = this.now.entries.find((e): e is Reply => e.kind === 'reply' && e.id === id);
    if (!reply?.before || this.now.busy || reply.place !== this.parts.place()) return;
    this.parts.restore(reply.before);
    this.notes.push('The person took your last changes back. The circuit is as it was before them.');
    this.set({ entries: this.now.entries.map((e) => (e.id === id ? { ...e, back: true } : e)) });
  }

  private get reply(): Reply | undefined {
    const last = this.now.entries.at(-1);
    return last?.kind === 'reply' && !last.end ? last : undefined;
  }

  private change(parts: (parts: readonly Part[]) => readonly Part[], more: Partial<Reply> = {}): void {
    const { reply } = this;
    if (reply) this.set({ entries: [...this.now.entries.slice(0, -1), { ...reply, parts: parts(reply.parts), ...more }] });
  }

  /** Asks what has not been asked yet, or goes on where the last answer broke off. */
  private async run(): Promise<void> {
    const before = this.now.entries.at(-1);
    // An answer that never began is replaced by the next try.
    const kept = before?.kind === 'reply' && !before.parts.length ? this.now.entries.slice(0, -1) : this.now.entries;
    const reply: Reply = { kind: 'reply', id: ++this.count, parts: [], place: this.parts.place() };
    this.set({ busy: true, entries: [...kept, reply] });
    const runs = () => this.now.busy && this.reply?.id === reply.id;
    try {
      const { Conversation: Talk, desk } = await this.parts.load();
      if (!runs()) return;
      if (!this.talk) {
        const made: Conversation = new Talk({ role: this.now.role, desk: this.deskFor(desk, () => made), reach: this.parts.reach, onEvent: (e) => this.talk === made && this.hear(e), ...(this.parts.fetch && { fetch: this.parts.fetch }) });
        this.talk = made;
      }
      const go = this.unsaid ?? ((talk: Conversation) => talk.again());
      this.unsaid = undefined;
      const end = await go(this.talk);
      // There was nothing to go on with.
      if (runs()) this.settle(end);
    } catch (e) {
      // Only the program itself fails like this: a file of it did not arrive.
      if (runs()) this.settle('trouble', { kind: 'network', text: { tr: 'Sohbet açılamadı. İnternete bağlı mısın? Sonra yeniden dene.', en: 'The chat could not open. Are you online? Then try again.' }, wait: undefined, detail: (e as Error).message });
    }
  }

  /** The desk for one conversation. It writes down what the answer changes, and keeps its hands off another project. */
  private deskFor(desk: Desk, talk: () => Conversation): Desk {
    const { place } = this.parts;
    return Object.create(desk, {
      change: {
        value: (project: Project, label: Text) => {
          const { reply } = this;
          if (!reply || this.talk !== talk()) throw new Error('this conversation is over');
          if (reply.place !== place()) {
            this.stop();
            throw new Error('the person opened another circuit');
          }
          const was = desk.project();
          const mixed = !!reply.mixed || (!!reply.before && was !== reply.after);
          desk.change(project, label);
          this.change((parts) => parts, { before: reply.before ?? was, after: desk.project(), mixed });
        },
      },
    }) as Desk;
  }

  private hear(event: Happening): void {
    if (event.type === 'text' || event.type === 'thinking') {
      if (this.late && this.late.kind !== event.type) this.draw();
      this.late = { kind: event.type, text: (this.late?.text ?? '') + event.text };
      this.timer ??= setTimeout(() => this.draw(), DRAW);
      return;
    }
    this.draw();
    switch (event.type) {
      case 'dropped':
        return this.change((parts) => parts.slice(0, parts.findLastIndex((p) => p.kind === 'tool' && p.state !== 'runs') + 1));
      case 'tool':
        return this.change((parts) => [...parts, { kind: 'tool', id: event.id, name: event.name, line: event.line, state: 'runs' }]);
      case 'done': {
        const done: Part = { kind: 'tool', id: event.id, name: event.name, line: event.line, state: event.bad ? 'bad' : 'done', input: event.input, told: event.text };
        // Calls of a turn that was cut can come without having been announced.
        return this.change((parts) => (parts.some((p) => p.kind === 'tool' && p.id === event.id) ? parts : [...parts, done]).map((p) => (p.kind === 'tool' && p.id === event.id ? done : p)));
      }
      case 'card':
        this.change((parts) => [...parts, { kind: 'card', id: event.id, card: event.card, on: this.parts.project() }]);
        return this.set({ card: event.id });
      case 'wait':
        return this.set({ wait: event.seconds });
      case 'usage':
        return this.set({ usage: event.usage, wait: undefined });
      case 'trouble': {
        const { kind, text, wait, detail } = event.trouble;
        return this.change((parts) => parts, { trouble: { kind, text, wait, detail } });
      }
      case 'end':
        return this.settle(event.why);
    }
  }

  /** Draws the letters that came since the last time. */
  private draw(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    const { late } = this;
    this.late = undefined;
    if (!late) return;
    this.change((parts) => {
      const last = parts.at(-1);
      return last?.kind === late.kind ? [...parts.slice(0, -1), { ...last, text: last.text + late.text }] : [...parts, late];
    });
    if (this.now.wait !== undefined) this.set({ wait: undefined });
  }

  private settle(end: End, trouble?: Problem): void {
    this.draw();
    const { reply } = this;
    if (reply) {
      // Tools that were announced and never ran are not worth a line.
      const parts = reply.parts.filter((p) => p.kind !== 'tool' || p.state !== 'runs').map((p) => (p.kind === 'card' && !p.answer ? { ...p, answer: 'gone' as const } : p));
      this.change(() => parts, { end, ...(trouble && { trouble }) });
      // A question that was refused is gone for the model too. The words go back into the field, to be said in another way.
      const asked = this.now.entries.at(-2);
      if (reply.trouble?.kind === 'refused' && asked?.kind === 'question' && !this.now.draft.trim()) this.set({ draft: asked.text, photos: asked.photos });
    }
    if (this.now.busy) this.set({ busy: false, card: undefined, wait: undefined });
  }
}

/** The conversation as plain text, for the clipboard. */
export function chatText(entries: readonly Entry[], lang: Lang, words: { you: Text; assistant: Text; roles: Record<Role, Text> }): string {
  const one = (p: Part): string => {
    if (p.kind === 'text') return p.text.trim();
    if (p.kind === 'tool') return `- ${p.line[lang]}`;
    if (p.kind === 'thinking') return '';
    const { card } = p;
    return card.kind === 'plan' ? [card.title, ...card.steps.map((s, i) => `${i + 1}. ${s.title}${s.why ? ` (${s.why})` : ''}`)].filter(Boolean).join('\n') : `${card.title}: ${card.why}`;
  };
  const said = entries.map((e) => {
    if (e.kind === 'line') return `--- ${words.roles[e.role][lang]} ---`;
    if (e.kind === 'question') return `${words.you[lang]}: ${e.text}`;
    // Lines of what was done stand close together.
    const text = e.parts.reduce((all, p, i) => {
      const next = one(p);
      return !next ? all : !all ? next : `${all}${p.kind === 'tool' && e.parts[i - 1]?.kind === 'tool' ? '\n' : '\n\n'}${next}`;
    }, '');
    return `${words.assistant[lang]}: ${text || (e.trouble?.text[lang] ?? '')}`;
  });
  return said.join('\n\n');
}
