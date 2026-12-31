import type { Fault, Item, Lang } from '@coff/catalog';
import { emptyProject, type Lesson, type Project } from '@coff/project';
import { readdirSync, readFileSync } from 'node:fs';
import { Shelf } from '../../cli/src/shelf.ts';
import type { Desk, Reach, Speaks } from '../src/index.ts';

/** What a model answers, whichever service it stands for. */
export interface Line {
  thinks?: string;
  says?: string;
  calls?: { name: string; input: object | string }[];
  /** In place of the usual end. */
  stop?: string;
  tokens?: { fresh?: number; cached?: number; answered?: number };
}

export const REACH: Record<Speaks, Reach> = {
  claude: { service: 'claude', address: '', key: 'test-key', model: 'claude-opus-5-6', effort: 'medium' },
  openai: { service: 'openai', address: '', key: 'test-key', model: 'gpt-6.3-astra', effort: 'medium' },
  chat: { service: 'local', address: 'http://localhost:11434/v1', model: 'qwen', effort: 'medium' },
};

let count = 0;
/** Pieces of a text, as a model writes it. */
const pieces = (text: string): string[] => text.match(/[\s\S]{1,7}/gu) ?? [];
const raw = (input: object | string) => (typeof input === 'string' ? input : JSON.stringify(input));
const lines = (events: { type: string }[]) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join('');

/** The streams of the three protocols, written after their documentation. */
export const STREAM: Record<Speaks, (line: Line) => string> = {
  claude({ thinks, says, calls = [], stop, tokens = {} }) {
    const blocks: { start: object; deltas: object[] }[] = [];
    if (thinks !== undefined) blocks.push({ start: { type: 'thinking', thinking: '', signature: '' }, deltas: [...pieces(thinks).map((thinking) => ({ type: 'thinking_delta', thinking })), { type: 'signature_delta', signature: `sig-${thinks.length}==` }] });
    if (says !== undefined) blocks.push({ start: { type: 'text', text: '' }, deltas: pieces(says).map((text) => ({ type: 'text_delta', text })) });
    for (const { name, input } of calls) blocks.push({ start: { type: 'tool_use', id: `toolu_${++count}`, name, input: {} }, deltas: ['', ...pieces(raw(input))].map((partial_json) => ({ type: 'input_json_delta', partial_json })) });
    return lines([
      { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: 'claude-opus-5-6', content: [], stop_reason: null, usage: { input_tokens: tokens.fresh ?? 10, cache_read_input_tokens: tokens.cached ?? 0, cache_creation_input_tokens: 0, output_tokens: 1 } } },
      { type: 'ping' },
      ...blocks.flatMap(({ start, deltas }, index) => [{ type: 'content_block_start', index, content_block: start }, ...deltas.map((delta) => ({ type: 'content_block_delta', index, delta })), { type: 'content_block_stop', index }]),
      { type: 'message_delta', delta: { stop_reason: stop ?? (calls.length ? 'tool_use' : 'end_turn'), stop_sequence: null }, usage: { output_tokens: tokens.answered ?? 5 } },
      { type: 'message_stop' },
    ] as { type: string }[]);
  },
  openai({ thinks, says, calls = [], stop, tokens = {} }) {
    const output: Record<string, unknown>[] = [];
    const events: object[] = [{ type: 'response.created', response: { id: 'resp_1', status: 'in_progress', output: [] } }];
    const put = (item: Record<string, unknown>, middle: object[]) => {
      events.push({ type: 'response.output_item.added', output_index: output.length, item: { ...item, status: 'in_progress' } }, ...middle.map((e) => ({ output_index: output.length, ...e })), { type: 'response.output_item.done', output_index: output.length, item });
      output.push(item);
    };
    if (thinks !== undefined) put({ id: `rs_${++count}`, type: 'reasoning', summary: [{ type: 'summary_text', text: thinks }], encrypted_content: `locked-${thinks.length}` }, pieces(thinks).map((delta) => ({ type: 'response.reasoning_summary_text.delta', summary_index: 0, delta })));
    if (says !== undefined) put({ id: `msg_${++count}`, type: 'message', role: 'assistant', status: 'completed', content: [{ type: 'output_text', text: says, annotations: [] }] }, pieces(says).map((delta) => ({ type: 'response.output_text.delta', content_index: 0, delta })));
    for (const { name, input } of calls) put({ id: `fc_${++count}`, type: 'function_call', call_id: `call_${count}`, name, arguments: raw(input) }, pieces(raw(input)).map((delta) => ({ type: 'response.function_call_arguments.delta', delta })));
    const [fresh, cached] = [tokens.fresh ?? 10, tokens.cached ?? 0];
    const usage = { input_tokens: fresh + cached, input_tokens_details: { cached_tokens: cached }, output_tokens: tokens.answered ?? 5, output_tokens_details: { reasoning_tokens: 0 } };
    events.push(stop ? { type: 'response.incomplete', response: { id: 'resp_1', model: 'gpt-6.3-astra', status: 'incomplete', incomplete_details: { reason: stop }, output, usage } } : { type: 'response.completed', response: { id: 'resp_1', model: 'gpt-6.3-astra', status: 'completed', output, usage } });
    return lines(events as { type: string }[]);
  },
  chat({ thinks, says, calls = [], stop, tokens = {} }) {
    const part = (delta: object, finish_reason: string | null = null) => ({ id: 'chatcmpl-1', object: 'chat.completion.chunk', model: 'qwen', choices: [{ index: 0, delta, finish_reason }] });
    const [fresh, cached] = [tokens.fresh ?? 10, tokens.cached ?? 0];
    return [
      part({ role: 'assistant', content: '' }),
      ...pieces(thinks ?? '').map((reasoning) => part({ reasoning, content: '' })),
      ...pieces(says ?? '').map((content) => part({ content })),
      ...calls.flatMap(({ name, input }, index) => [part({ tool_calls: [{ index, id: `call_${++count}`, type: 'function', function: { name, arguments: '' } }] }), ...pieces(raw(input)).map((a) => part({ tool_calls: [{ index, function: { arguments: a } }] }))]),
      part({}, stop ?? (calls.length ? 'tool_calls' : 'stop')),
      { id: 'chatcmpl-1', object: 'chat.completion.chunk', model: 'qwen', choices: [], usage: { prompt_tokens: fresh + cached, prompt_tokens_details: { cached_tokens: cached }, completion_tokens: tokens.answered ?? 5 } },
    ].map((e) => `data: ${JSON.stringify(e)}\n\n`).join('') + 'data: [DONE]\n\n';
  },
};

/** An answer that comes in pieces of `size` bytes. `open`: it never ends. */
export function reply(text: string, { size = 1 << 20, open = false, signal }: { size?: number; open?: boolean; signal?: AbortSignal | null | undefined } = {}): Response {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      signal?.addEventListener('abort', () => c.error(new DOMException('Aborted', 'AbortError')));
    },
    pull(c) {
      if (at < bytes.length) c.enqueue(bytes.slice(at, (at += size)));
      else if (!open) c.close();
      else return new Promise<void>(() => undefined);
      return undefined;
    },
  });
  return new Response(body as unknown as BodyInit, { headers: { 'content-type': 'text/event-stream' } });
}

export const failure = (status: number, body: unknown, headers: Record<string, string> = {}): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

export interface Asked {
  url: string;
  init: RequestInit;
  headers: Record<string, string>;
  body: any;
}

/** Answers in place of a service, and remembers what it was asked. Never goes to the network. */
export class StandIn {
  readonly asked: Asked[] = [];
  private readonly answers: ((asked: Asked) => Response | Promise<Response>)[] = [];

  /** The next answers, in this order. */
  then(...answers: (Response | Error | ((asked: Asked) => Response | Promise<Response>))[]): this {
    for (const a of answers)
      this.answers.push(
        typeof a === 'function'
          ? a
          : () => {
              if (a instanceof Error) throw a;
              return a;
            },
      );
    return this;
  }

  readonly fetch = (async (url: string, init: RequestInit = {}) => {
    const asked = { url, init, headers: { ...(init.headers as Record<string, string>) }, body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined };
    this.asked.push(asked);
    const next = this.answers.shift();
    if (!next) throw new Error('the stand-in has no more answers');
    return next(asked);
  }) as typeof fetch;
}

/** A stand-in that lets a model say these lines, one for each question. */
export const model = (speaks: Speaks, ...said: Line[]): StandIn => new StandIn().then(...said.map((l) => ({ init }: Asked) => reply(STREAM[speaks](l), { signal: init.signal })));

const shelf = new Shelf();
const lessons = (): Lesson[] => readdirSync(shelf.file('content/lessons')).filter((f) => f.endsWith('.json')).map((f) => JSON.parse(readFileSync(shelf.file('content/lessons', f), 'utf8')) as Lesson);

/** A desk with the real catalogue, as the page would hand it in. */
export class TestDesk implements Desk {
  readonly lang: Lang;
  now: Project = emptyProject('');
  labels: { tr: string; en: string }[] = [];
  readonly parts = shelf.all;

  constructor(lang: Lang = 'en', project?: Project) {
    this.lang = lang;
    if (project) this.now = project;
  }

  project() {
    return this.now;
  }
  change(project: Project, label: { tr: string; en: string }) {
    this.now = project;
    this.labels.push(label);
  }
  item = async (id: string): Promise<Item | undefined> => shelf.get(id);
  examples = async () => lessons().map(({ id, title, summary, project }) => ({ id, title, summary, parts: project.items.map((p) => p.item) }));
  example = async (id: string) => lessons().find((l) => l.id === id);
  faults = async () => JSON.parse(readFileSync(shelf.file('content/faults.json'), 'utf8')) as Fault[];
}
