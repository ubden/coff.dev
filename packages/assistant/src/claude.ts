import { inputOf, type Call, type Hooks, type Message, type Photo, type Reader, type Stop, type Way } from './messages.ts';
import { OTHER_KEY, Trouble } from './trouble.ts';

type Block = Record<string, unknown> & { type: string };

/** Tokens of an answer at most, thinking included. Every model of today can write that many. */
const LONGEST = 64_000;

const image = ({ type, data }: Photo): Block => ({ type: 'image', source: { type: 'base64', media_type: type, data } });
const text = (words: string): Block => ({ type: 'text', text: words });
const texts = (...words: (string | undefined)[]): Block[] => words.filter((w) => w?.trim()).map((w) => text(w!));

function write(m: Message): { role: 'user' | 'assistant'; content: unknown[] } {
  if (m.from === 'person') return { role: 'user', content: [...(m.photos ?? []).map(image), ...texts(m.note, m.text)] };
  // Nothing but results in this message: a text behind them teaches the model to stop early.
  if (m.from === 'tools') return { role: 'user', content: m.results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: [text(r.text || '-'), ...(r.photos ?? []).map(image)], ...(r.bad && { is_error: true }) })) };
  if (m.raw.speaks === 'claude') return { role: 'assistant', content: m.raw.blocks };
  return { role: 'assistant', content: [...texts(m.text), ...m.calls.map(({ id, name, input }) => ({ type: 'tool_use', id, name, input }))] };
}

const STOPS: Record<string, Stop> = {
  end_turn: 'done',
  stop_sequence: 'done',
  tool_use: 'tools',
  max_tokens: 'long',
  model_context_window_exceeded: 'full',
  pause_turn: 'pause',
  schema_enforcement_failed: 'broken',
  refusal: 'refused',
};

/** Another model took over in the middle of the answer. What the first one began counts no more, except for its text. */
function afterFallback(blocks: Block[]): Block[] {
  const last = blocks.findLastIndex((b) => b.type === 'fallback');
  if (last < 0) return blocks;
  return blocks.filter((b, i) => i >= last || b.type === 'fallback' || b.type === 'text');
}

function read({ onText, onThinking, onTool }: Hooks): Reader {
  const blocks: Block[] = [];
  const inputs = new Map<number, string>();
  const calls = new Map<Block, Call>();
  const usage = { fresh: 0, cached: 0, answered: 0 };
  let [reason, model, ended] = [undefined as string | undefined, '', false];
  let why: string | undefined;
  const count = (u: Record<string, number | null> | undefined) => {
    if (!u) return;
    if (u.input_tokens != null) usage.fresh = u.input_tokens + (u.cache_creation_input_tokens ?? 0);
    if (u.cache_read_input_tokens != null) usage.cached = u.cache_read_input_tokens;
    if (u.output_tokens != null) usage.answered = u.output_tokens;
  };
  return {
    take(event) {
      const e = event as { type: string; index: number; message?: any; content_block?: any; delta?: any; usage?: any };
      const block = blocks[e.index];
      switch (e.type) {
        case 'message_start':
          model = e.message?.model ?? '';
          return count(e.message?.usage);
        case 'content_block_start':
          if (!e.content_block) return;
          blocks[e.index] = { ...e.content_block };
          // Another model goes on from here.
          if (e.content_block.type === 'fallback') model = e.content_block.to?.model ?? model;
          if (e.content_block.type === 'text' && e.content_block.text) onText?.(e.content_block.text);
          if (e.content_block.type === 'tool_use') {
            inputs.set(e.index, '');
            onTool?.({ id: e.content_block.id, name: e.content_block.name });
          }
          return;
        case 'content_block_delta':
          if (!block) return;
          switch (e.delta?.type) {
            case 'text_delta':
              block.text = `${(block.text as string | undefined) ?? ''}${e.delta.text}`;
              return onText?.(e.delta.text);
            case 'thinking_delta':
              block.thinking = `${(block.thinking as string | undefined) ?? ''}${e.delta.thinking}`;
              // An empty piece only says that the line is alive.
              return e.delta.thinking ? onThinking?.(e.delta.thinking) : undefined;
            case 'signature_delta':
              block.signature = e.delta.signature;
              return;
            case 'input_json_delta':
              inputs.set(e.index, `${inputs.get(e.index) ?? ''}${e.delta.partial_json}`);
              return;
            case 'citations_delta':
              block.citations = [...((block.citations as unknown[] | null | undefined) ?? []), e.delta.citation];
          }
          return;
        case 'content_block_stop':
          if (block?.type === 'tool_use') {
            const raw = inputs.get(e.index);
            const given = raw ? inputOf(raw) : { input: block.input ?? {} };
            block.input = given.input;
            calls.set(block, { id: block.id as string, name: block.name as string, ...given });
          }
          return;
        case 'message_delta':
          reason = e.delta?.stop_reason ?? reason;
          why = e.delta?.stop_details?.explanation ?? why;
          return count(e.usage);
        case 'message_stop':
          ended = true;
      }
    },
    end() {
      if (!ended || !reason) throw new Trouble('cut');
      // The service takes no text without a letter back, and no call that was never finished: it would have no result.
      const kept = afterFallback(blocks.filter((b) => b && !(b.type === 'text' && !b.text) && !(b.type === 'tool_use' && !calls.has(b))));
      return {
        message: {
          from: 'model',
          text: kept.flatMap((b) => (b.type === 'text' ? (b.text as string) : [])).join(''),
          calls: kept.flatMap((b) => calls.get(b) ?? []),
          raw: { speaks: 'claude', blocks: kept },
        },
        stop: STOPS[reason] ?? 'other',
        usage,
        model,
        why,
      };
    },
  };
}

/** The Messages API of Anthropic. */
export const claude: Way = {
  path: '/messages',
  headers: (key) => ({
    'content-type': 'application/json',
    'x-api-key': key ?? '',
    'anthropic-version': '2026-10-21',
    'anthropic-beta': 'server-side-fallback-2026-07-01',
    // The key is the person's own and stays on this computer, so asking from a page is all right.
    'anthropic-dangerous-direct-browser-access': 'true',
  }),
  body: ({ model, effort }, { system, tools, messages, once }) => ({
    model,
    max_tokens: LONGEST,
    stream: true,
    thinking: { type: 'adaptive', display: 'summarized' },
    output_config: { effort },
    // A question that the model may not answer goes to another one instead of failing.
    fallbacks: 'default',
    // The first mark moves with the end of the conversation, the second one keeps the part that never changes.
    ...(!once && { cache_control: { type: 'ephemeral' } }),
    system: [{ type: 'text', text: system, ...(!once && { cache_control: { type: 'ephemeral' } }) }],
    tools: tools.map(({ name, description, inputSchema }) => ({ name, description, input_schema: inputSchema, eager_input_streaming: true })),
    messages: messages.map(write).filter((m) => m.content.length),
  }),
  read,
  trouble(status, { type, message, details }) {
    if (status === 401 || type === 'authentication_error')
      return message.startsWith('CORS requests are not allowed')
        ? { kind: 'cors', text: { tr: 'Anahtarın sahibi olan kuruluş, bir sayfadan soru sorulmasına izin vermiyor. Başka bir kuruluşun anahtarını kullan.', en: 'The organization this key belongs to does not allow questions from a page. Use a key of another organization.' } }
        : 'key';
    if (/data retention/i.test(message)) return { kind: 'model', text: { tr: 'Bu model, kuruluşunun veri saklama ayarıyla çalışmıyor. Ayarlardan başka bir model seç.', en: 'This model does not work with the data retention of your organization. Choose another one in the settings.' } };
    if (/thinking.{0,60}(block|signature)|signature/i.test(message)) return OTHER_KEY;
    if (status === 402 || type === 'billing_error' || details?.error_code === 'enforced_spend_limit_reached' || /credit balance|usage limits/i.test(message)) return 'money';
    if (status === 403 || type === 'permission_error') return 'key';
    if (status === 404 || type === 'not_found_error') return 'model';
    if (status === 429 || type === 'rate_limit_error') return 'busy';
    if (status === 413 || type === 'request_too_large' || /prompt is too long|context window/i.test(message)) return 'long';
    if (status >= 500 || type === 'overloaded_error' || type === 'api_error' || type === 'timeout_error') return 'overloaded';
    return 'other';
  },
  model(entry) {
    // Older models think in another way, which is not asked for here.
    const thinks = (entry.capabilities as { thinking?: { types?: { adaptive?: { supported?: boolean } } } } | null | undefined)?.thinking?.types?.adaptive?.supported;
    if (thinks === false) return undefined;
    return { id: String(entry.id), name: String(entry.display_name ?? entry.id), ...(typeof entry.max_input_tokens === 'number' && { reads: entry.max_input_tokens }) };
  },
};
